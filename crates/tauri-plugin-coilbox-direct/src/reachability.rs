//! Putting the two halves together: open the ports, then go and look from
//! outside to see whether it made any difference.
//!
//! [`crate::portmap`] asks the router. [`crate::stun`] asks the internet. Only
//! the pair of them can tell a host the one thing they need, which is the
//! address to send a friend, and only the pair of them can tell the truth about
//! carrier grade NAT: a router happily reports a mapping it made on its own
//! internet side, and if that side is itself behind the ISP's NAT then the
//! mapping is real and useless.
//!
//! Neither half is a connection from outside, so neither settles whether
//! anybody can actually get in. That is issue #2119, and every route to a real
//! inbound connection was measured and ruled out in
//! `docs/superpowers/specs/2026-08-30-reachability-probe-design.md`. Read it
//! before reaching for a new signal to add here.
//!
//! # What is kept while a port is open
//!
//! One [`Ports`] for each open port, holding the live mapping and a task that
//! renews it. Who wants which port, and when it is handed back, is
//! [`crate::leases`]'s to know.

use std::future::Future;
use std::net::Ipv4Addr;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use serde::Serialize;
use tauri::async_runtime::JoinHandle;
use tokio::sync::Mutex;

use crate::discovery;
use crate::portmap::{
    self, is_public_v4, next_renewal, renewal_due, Around, Mapped, Method, NotOpened, Open,
    PortRequest, Transport,
};
use crate::stun;

/// Everything a host needs to know about whether anybody outside can reach them.
///
/// The facts, not the verdict. Whether a host is reachable is worked out once,
/// in `src/direct/reachability.ts`, so the panel, the hosting ladder and the
/// sharing rows cannot disagree about the same host. This struct used to carry a
/// second answer, an `open()` that asked only whether a mapping was made and so
/// said no about a machine already on the internet under its own address. It had
/// no caller, and a second answer that nothing compares to the first is how the
/// two drifted (issue #2090).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reachability {
    /// Which protocol opened the ports, or null when none did.
    pub method: Option<Method>,
    /// The ports that are open. Empty when nothing opened.
    pub ports: Vec<Mapped>,
    /// The ports that were asked for, so the manual forwarding instructions can
    /// name every one of them when the router refused.
    pub wanted: Vec<Mapped>,
    /// This machine on its own network, which is what the instructions tell the
    /// host to forward to, and the only address there is when nothing else
    /// worked.
    pub lan_address: Option<String>,
    /// What the internet sees, learned from STUN. Null when no STUN server could
    /// be reached, in which case the host is shown their local address and no
    /// guess.
    pub public_address: Option<String>,
    /// The address STUN saw is one this machine holds, so there is nothing in
    /// front of it to forward anything.
    ///
    /// Answered here because this is where the whole address list is. The
    /// reading side used to work it out by comparing [`Self::public_address`]
    /// against [`Self::lan_address`], which is the one address a room announces
    /// itself at and prefers a private one, so a VPS with a Docker bridge on it
    /// compared 209.35.91.246 against 172.17.0.1 and told a host with no router
    /// that their router had refused (issue #2111).
    ///
    /// A fact rather than a verdict. Whether that makes a host reachable is
    /// still worked out once, in `src/direct/reachability.ts` (issue #2090).
    pub public_address_is_local: bool,
    /// The router's own address on its internet side, when it would say.
    pub router_address: Option<String>,
    /// The router is behind another NAT, so an open port on it is not an open
    /// port on the internet. Carrier grade NAT, in one flag.
    pub double_nat: bool,
    /// The port a joiner dials, echoed back from the reflexive address, when the
    /// router preserved it. Null when it did not, or when STUN did not answer.
    pub confirmed_port: Option<u16>,
    /// Why nothing opened, in as much of the router's own words as there were.
    pub problem: Option<String>,
}

/// A live mapping and the task keeping it alive.
pub struct Ports {
    /// The mapping itself, shared with the renewal task. `None` once it has been
    /// handed back.
    open: Arc<Mutex<Option<Open>>>,
    renewal: JoinHandle<()>,
}

impl Ports {
    /// Keep `open` open until [`Self::release`].
    pub(crate) fn holding(open: Open) -> Ports {
        let open = Arc::new(Mutex::new(Some(open)));
        let renewal = tauri::async_runtime::spawn(renew_loop(Arc::clone(&open)));
        Ports { open, renewal }
    }

    /// The slot [`Self::release`] empties, so a test can watch it happen.
    #[cfg(test)]
    pub(crate) fn slot(&self) -> Arc<Mutex<Option<Open>>> {
        Arc::clone(&self.open)
    }

    /// Ask the router for the port again now, rather than when it is next due.
    pub(crate) async fn renew(&self) -> Result<(), NotOpened> {
        match self.open.lock().await.as_mut() {
            Some(open) => open.renew().await,
            None => Ok(()),
        }
    }

    /// The port as the router last gave it.
    pub(crate) async fn now(&self) -> Option<Given> {
        let held = self.open.lock().await;
        let open = held.as_ref()?;
        Some(Given {
            method: open.method,
            router_ip: open.router_ip,
            mapped: open.ports.first()?.clone(),
        })
    }

    /// Hand the port back to the router and stop renewing it.
    pub async fn release(self) {
        self.renewal.abort();
        let open = self.open.lock().await.take();
        if let Some(open) = open {
            open.release().await;
        }
    }
}

/// One port as the router last gave it.
pub(crate) struct Given {
    pub method: Method,
    pub router_ip: Option<Ipv4Addr>,
    pub mapped: Mapped,
}

/// The ports that opened, and what opened them.
pub(crate) struct Opened {
    pub method: Method,
    pub router_ip: Option<Ipv4Addr>,
    pub ports: Vec<Mapped>,
}

/// The first UDP port asked for. The STUN request goes out of it, so a reply
/// naming that port is the mapping confirming itself.
pub(crate) fn udp_port(wanted: &[PortRequest]) -> Option<u16> {
    wanted
        .iter()
        .find(|w| w.transport == Transport::Udp)
        .map(|w| w.port)
}

/// What asking for `wanted` came to.
///
/// A router that refuses is an outcome a host has to read, not an error, so
/// `problem` goes in the report beside every port number the manual instructions
/// need.
pub(crate) fn describe(
    opened: Option<Opened>,
    wanted: &[PortRequest],
    reflexive: Option<stun::Reflexive>,
    problem: Option<String>,
) -> Reachability {
    let asked: Vec<Mapped> = wanted
        .iter()
        .map(|w| Mapped {
            port: w.port,
            external_port: w.port,
            transport: w.transport,
        })
        .collect();
    // One enumeration, two questions: which address a room announces itself at,
    // and whether the address STUN comes back with is one of them.
    let local = discovery::local_addrs();
    report(opened.as_ref(), &asked, &local, reflexive, problem)
}

/// Assemble what the host reads. Pure, given the answers.
///
/// `local` is every address this machine holds, not the one chosen to announce a
/// room at, because two different questions are asked of it here. See
/// [`Reachability::public_address_is_local`].
fn report(
    open: Option<&Opened>,
    asked: &[Mapped],
    local: &[Ipv4Addr],
    reflexive: Option<stun::Reflexive>,
    problem: Option<String>,
) -> Reachability {
    let router_ip = open.and_then(|o| o.router_ip);
    // Carrier grade NAT: the router made a mapping on an address that is itself
    // behind somebody else's NAT, so it opened a door onto a corridor.
    let double_nat = router_ip.is_some_and(|ip| !is_public_v4(ip));
    let confirmed_port = reflexive
        .filter(|r| asked.iter().any(|a| a.port == r.port))
        .map(|r| r.port);
    Reachability {
        method: open.map(|o| o.method),
        ports: open.map(|o| o.ports.clone()).unwrap_or_default(),
        wanted: asked.to_vec(),
        lan_address: discovery::lan_address_of(local),
        public_address: reflexive.map(|r| r.ip.to_string()),
        public_address_is_local: reflexive.is_some_and(|r| local.contains(&r.ip)),
        router_address: router_ip.map(|ip| ip.to_string()),
        double_nat,
        confirmed_port,
        problem,
    }
}

/// How often the time of day is read while a port is open, so this is the
/// longest a port that closed while the computer slept waits after it wakes.
const LOOK_EVERY: Duration = Duration::from_secs(10);

/// Push the lease out for as long as the port is wanted.
///
/// A failed renewal is not reported, because there is nothing a host could
/// usefully do about it. It is tried again sooner instead.
async fn renew_loop(open: Arc<Mutex<Option<Open>>>) {
    let mut given = SystemTime::now();
    let mut failed = None;
    loop {
        let lease = match open.lock().await.as_ref() {
            Some(mapping) => mapping.lease_seconds(),
            None => return,
        };
        let now = SystemTime::now();
        if !renewal_due(lease, given, failed, now) {
            tokio::time::sleep(LOOK_EVERY.min(next_renewal(lease, failed.is_some()))).await;
            continue;
        }
        if renew_or_follow(&open, portmap::look_around()).await {
            (given, failed) = (now, None);
        } else {
            failed = Some(SystemTime::now());
        }
    }
}

/// Renew the port, or open it on the router that `search` finds when the one that
/// opened it answers no more. A router that restarts can come back at another
/// address (issue #7098). One that refuses is still there, so it is left alone.
///
/// Says whether the port is open now.
async fn renew_or_follow(
    open: &Arc<Mutex<Option<Open>>>,
    search: impl Future<Output = Option<Around>>,
) -> bool {
    let renewed = match open.lock().await.as_mut() {
        Some(mapping) => mapping.renew().await,
        None => return false,
    };
    match renewed {
        Ok(()) => return true,
        Err(NotOpened::Refused(_)) => return false,
        Err(NotOpened::Unanswered(_)) => {}
    }
    // Not while holding the port, because the search takes seconds and the port
    // may be handed back in them.
    let Some(around) = search.await else {
        return false;
    };
    let mut held = Arc::clone(open).lock_owned().await;
    // A task of its own, which `Ports::release` cannot abort. It waits for this
    // instead, and then closes the port on the router that has just opened it.
    tauri::async_runtime::spawn(async move {
        match held.as_mut() {
            Some(mapping) => mapping.reopen(&around).await.is_ok(),
            None => false,
        }
    })
    .await
    .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::portmap::stand_in::Router;
    use crate::portmap::Refused;

    fn asked() -> Vec<Mapped> {
        vec![
            Mapped {
                port: 8200,
                external_port: 8200,
                transport: Transport::Tcp,
            },
            Mapped {
                port: 8452,
                external_port: 8452,
                transport: Transport::Udp,
            },
        ]
    }

    fn refused() -> String {
        Refused {
            nat_pmp: "nothing answered on UDP 5351".to_string(),
            upnp: "no UPnP gateway answered".to_string(),
        }
        .summary()
    }

    fn opened(method: Method, ports: Vec<Mapped>, router_ip: Option<Ipv4Addr>) -> Opened {
        Opened {
            method,
            router_ip,
            ports,
        }
    }

    /// The failure most people meet. Both ports still have to reach the host,
    /// because the manual instructions are the way out and they need both
    /// numbers.
    #[test]
    fn a_refusal_still_names_every_port_the_host_has_to_forward() {
        let out = report(
            None,
            &asked(),
            &[Ipv4Addr::new(192, 168, 1, 45)],
            Some(stun::Reflexive {
                ip: Ipv4Addr::new(209, 35, 91, 246),
                port: 51234,
            }),
            Some(refused()),
        );
        assert_eq!(out.method, None);
        assert_eq!(out.wanted.len(), 2);
        assert_eq!(out.public_address.as_deref(), Some("209.35.91.246"));
        assert!(out.problem.unwrap().contains("NAT-PMP"));
    }

    /// STUN unreachable: the local address only, and no guess at a public one.
    #[test]
    fn with_no_stun_answer_there_is_no_public_address_at_all() {
        let out = report(
            None,
            &asked(),
            &[Ipv4Addr::new(192, 168, 1, 45)],
            None,
            Some(refused()),
        );
        assert_eq!(out.public_address, None);
        assert_eq!(out.confirmed_port, None);
        assert_eq!(out.lan_address.as_deref(), Some("192.168.1.45"));
    }

    /// A machine already on the internet: nothing answered the mapping request
    /// because there is no gateway to answer it, and the address STUN saw is one
    /// of this machine's own.
    ///
    /// The two fields hold the same string here because there is only one
    /// address to put in either of them. `isOnPublicAddress` in
    /// `src/direct/reachability.ts` used to be that comparison, which is why
    /// #2090 pinned the form. It reads `public_address_is_local` now, and the
    /// test below this one is the machine that has more than one address. What
    /// is left worth holding is that the sole address still reaches
    /// `lan_address`, since the share rows and the manual instructions read it.
    #[test]
    fn a_host_whose_only_address_is_public_reports_it_as_both() {
        let out = report(
            None,
            &asked(),
            &[Ipv4Addr::new(209, 35, 91, 246)],
            Some(stun::Reflexive {
                ip: Ipv4Addr::new(209, 35, 91, 246),
                port: 8452,
            }),
            Some(refused()),
        );
        assert_eq!(out.public_address.as_deref(), Some("209.35.91.246"));
        assert_eq!(out.lan_address, out.public_address);
        assert!(out.public_address_is_local);
        assert_eq!(out.method, None);
    }

    /// The same host with a Docker bridge on it, which is the ordinary VPS.
    ///
    /// `lan_address` is the bridge, because that is the address a room announces
    /// itself at and a private one is right for that. So the two strings differ
    /// and the reading side, which compared them, told this host their router
    /// had refused (issue #2111). The flag is what it reads now, and it is asked
    /// of the whole list.
    #[test]
    fn a_second_address_does_not_stop_a_host_being_on_their_public_one() {
        let out = report(
            None,
            &asked(),
            &[
                Ipv4Addr::new(172, 17, 0, 1),
                Ipv4Addr::new(209, 35, 91, 246),
            ],
            Some(stun::Reflexive {
                ip: Ipv4Addr::new(209, 35, 91, 246),
                port: 8452,
            }),
            Some(refused()),
        );
        assert!(out.public_address_is_local);
        assert_eq!(out.lan_address.as_deref(), Some("172.17.0.1"));
        assert_eq!(out.public_address.as_deref(), Some("209.35.91.246"));
    }

    /// The ordinary home connection, and the reason the flag cannot simply be
    /// "STUN answered". This host is behind a router and none of their addresses
    /// is the one the internet sees.
    #[test]
    fn a_host_behind_a_router_does_not_hold_the_address_the_internet_sees() {
        let out = report(
            None,
            &asked(),
            &[Ipv4Addr::new(192, 168, 1, 45)],
            Some(stun::Reflexive {
                ip: Ipv4Addr::new(209, 35, 91, 246),
                port: 51234,
            }),
            Some(refused()),
        );
        assert!(!out.public_address_is_local);
    }

    /// No STUN answer is not a match with anything, however many addresses this
    /// machine has.
    #[test]
    fn without_a_reflexive_address_nothing_is_claimed_about_it() {
        let out = report(
            None,
            &asked(),
            &[Ipv4Addr::new(209, 35, 91, 246)],
            None,
            Some(refused()),
        );
        assert!(!out.public_address_is_local);
    }

    /// The reflexive port matching a port we asked for is the mapping
    /// confirming itself, which no router's own answer can do.
    #[test]
    fn a_reflexive_port_we_asked_for_is_recorded_as_confirmation() {
        let out = report(
            None,
            &asked(),
            &[],
            Some(stun::Reflexive {
                ip: Ipv4Addr::new(209, 35, 91, 246),
                port: 8452,
            }),
            None,
        );
        assert_eq!(out.confirmed_port, Some(8452));
    }

    /// A port the router picked for itself is not confirmation, and is not
    /// reported as one.
    #[test]
    fn a_reflexive_port_we_did_not_ask_for_confirms_nothing() {
        let out = report(
            None,
            &asked(),
            &[],
            Some(stun::Reflexive {
                ip: Ipv4Addr::new(209, 35, 91, 246),
                port: 51234,
            }),
            None,
        );
        assert_eq!(out.confirmed_port, None);
    }

    /// Carrier grade NAT. The router says yes and means it, and nobody outside
    /// can reach the host anyway, so this must not read as success.
    #[test]
    fn a_mapping_behind_a_second_nat_is_not_reachable() {
        let open = opened(Method::Upnp, asked(), Some(Ipv4Addr::new(100, 88, 1, 2)));
        let out = report(
            Some(&open),
            &asked(),
            &[Ipv4Addr::new(192, 168, 1, 45)],
            Some(stun::Reflexive {
                ip: Ipv4Addr::new(209, 35, 91, 246),
                port: 8452,
            }),
            None,
        );
        assert_eq!(out.method, Some(Method::Upnp));
        assert!(out.double_nat);
    }

    #[test]
    fn a_mapping_on_a_public_router_address_is_reachable() {
        let open = opened(
            Method::NatPmp,
            asked(),
            Some(Ipv4Addr::new(209, 35, 91, 246)),
        );
        let out = report(Some(&open), &asked(), &[], None, None);
        assert!(!out.double_nat);
        assert_eq!(out.method, Some(Method::NatPmp));
    }

    /// A router that will not say what its own address is says nothing about
    /// whether it is behind another one, so this must not guess "double NAT".
    #[test]
    fn a_router_that_will_not_name_its_own_address_is_not_assumed_to_be_natted() {
        let open = opened(Method::NatPmp, asked(), None);
        let out = report(Some(&open), &asked(), &[], None, None);
        assert!(!out.double_nat);
        assert_eq!(out.method, Some(Method::NatPmp));
    }

    /// UDP 8452 open on `router`, which players were told is 9000 outside.
    async fn held_by(router: &Router) -> Arc<Mutex<Option<Open>>> {
        let wanted = [PortRequest {
            port: 8452,
            transport: Transport::Udp,
            description: "Coilbox game".to_string(),
            outside: Some(9000),
        }];
        let open = router.open(&wanted).await.expect("it opens");
        assert_eq!(router.now_open(), ["UDP 9000"]);
        Arc::new(Mutex::new(Some(open)))
    }

    /// Issue #7098: the router restarted and came back at another address.
    #[tokio::test]
    async fn a_port_follows_a_router_to_its_new_address() {
        let mut before = Router::start().await;
        let after = Router::start().await;
        let open = held_by(&before).await;
        before.stop().await;

        assert!(renew_or_follow(&open, async { Some(after.around()) }).await);
        assert_eq!(after.now_open(), ["UDP 9000"]);
        assert_eq!(after.names(), ["Coilbox game"]);

        // From here on the new one is asked, and gets the port back.
        after.forget_asked();
        assert!(renew_or_follow(&open, async { panic!("it answers") }).await);
        assert_eq!(after.asked(), ["UDP 9000"]);
        let ports = Ports {
            open,
            renewal: tauri::async_runtime::spawn(async {}),
        };
        ports.release().await;
        assert_eq!(after.now_open(), Vec::<String>::new());
    }

    /// It is where it was, so another search would find the same one.
    #[tokio::test]
    async fn a_router_that_refuses_is_not_searched_for() {
        let router = Router::start().await;
        let open = held_by(&router).await;
        router.fail(true);
        assert!(!renew_or_follow(&open, async { panic!("it answered") }).await);
    }

    /// The way back is looked for again later, with the port still known.
    #[tokio::test]
    async fn a_router_nobody_finds_leaves_the_port_to_the_next_try() {
        let mut before = Router::start().await;
        let after = Router::start().await;
        let open = held_by(&before).await;
        before.stop().await;
        assert!(!renew_or_follow(&open, async { None }).await);
        after.refuse(&[9000]);
        assert!(!renew_or_follow(&open, async { Some(after.around()) }).await);
        after.refuse(&[]);
        assert!(renew_or_follow(&open, async { Some(after.around()) }).await);
        assert_eq!(after.now_open(), ["UDP 9000"]);
    }

    #[tokio::test]
    async fn a_port_handed_back_during_the_search_is_not_opened_again() {
        let mut before = Router::start().await;
        let after = Router::start().await;
        let open = held_by(&before).await;
        before.stop().await;
        let slot = Arc::clone(&open);
        let search = async {
            slot.lock().await.take();
            Some(after.around())
        };
        assert!(!renew_or_follow(&open, search).await);
        assert_eq!(after.asked(), Vec::<String>::new());
    }
}
