//! Who wants which port open on the router.
//!
//! Three things in coilbox need ports, and they overlap. A hosting form asks for
//! them to find out whether players can get in, a direct room listens on one and
//! plays on another, and a battle hosted on a lobby server plays on one. Each
//! port here is opened once, remembers who wants it, and is closed when the last
//! of them lets go. So a form can be opened beside a running battle, and be
//! refused, without the battle losing its port (issue #6765).

use std::future::Future;

use serde::Deserialize;

use crate::portmap::{self, Mapped, Open, PortRequest, Refused};
use crate::reachability::{self, Opened, Ports, Reachability};
use crate::stun;

/// Something that wants ports open.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Owner {
    /// A hosting form that has not hosted yet.
    Form,
    /// The direct room this client runs.
    Room,
    /// The battle this client hosts on a lobby server.
    Battle,
}

/// One open port and everybody who wants it.
struct Lease {
    ports: Ports,
    mapped: Mapped,
    owners: Vec<Owner>,
}

impl Lease {
    fn is_one_of(&self, wanted: &[PortRequest]) -> bool {
        wanted
            .iter()
            .any(|w| w.port == self.mapped.port && w.transport == self.mapped.transport)
    }
}

#[cfg(test)]
pub(crate) type Slot = std::sync::Arc<tokio::sync::Mutex<Option<Open>>>;

/// Every port this client has open, and what each owner was last told.
#[derive(Default)]
pub struct Leases {
    held: Vec<Lease>,
    reports: Vec<(Owner, Reachability)>,
}

impl Leases {
    pub fn is_empty(&self) -> bool {
        self.held.is_empty()
    }

    /// What `owner` was told about its ports, or `None` when it has none open.
    pub fn report(&self, owner: Owner) -> Option<Reachability> {
        self.held
            .iter()
            .any(|lease| lease.owners.contains(&owner))
            .then(|| self.reports.iter().find(|(o, _)| *o == owner))
            .flatten()
            .map(|(_, report)| report.clone())
    }

    /// Open every port in `wanted` for a hosting form, or none of them, in place
    /// of the ones it had.
    ///
    /// Only ever touches the form's own ports. One that a room or a battle
    /// already has open is shared rather than opened again, and stays theirs
    /// whatever the router says to the form.
    pub async fn open(&mut self, wanted: Vec<PortRequest>) -> Reachability {
        self.open_with(
            wanted,
            |missing| async move { portmap::open(&missing).await },
            stun::public_address,
        )
        .await
    }

    /// [`Self::open`], with the router and the internet as parameters so a test
    /// can stand in for both.
    async fn open_with<A, S>(
        &mut self,
        wanted: Vec<PortRequest>,
        ask: impl FnOnce(Vec<PortRequest>) -> A,
        look: impl FnOnce(Option<u16>) -> S,
    ) -> Reachability
    where
        A: Future<Output = Result<Open, Refused>>,
        S: Future<Output = Option<stun::Reflexive>>,
    {
        self.let_go(Owner::Form, |lease| !lease.is_one_of(&wanted))
            .await;

        // A port that is open already is asked for again, because a router that
        // has restarted since has forgotten it.
        let mut problem = None;
        for lease in self.held.iter().filter(|l| l.is_one_of(&wanted)) {
            if let Err(e) = lease.ports.renew().await {
                problem = Some(e);
                break;
            }
        }

        let missing: Vec<PortRequest> = wanted
            .iter()
            .filter(|w| !self.held.iter().any(|l| l.is_one_of(&[(*w).clone()])))
            .cloned()
            .collect();
        if problem.is_none() && !missing.is_empty() {
            match ask(missing).await {
                Ok(open) => {
                    for (mapped, open) in open.into_single_ports() {
                        self.held.push(Lease {
                            ports: Ports::holding(open),
                            mapped,
                            owners: Vec::new(),
                        });
                    }
                }
                Err(refused) => problem = Some(refused.summary()),
            }
        }

        // Asked whether the ports opened or not. A host whose router refused
        // still needs their public address, because the manual forwarding
        // instructions are no use without it.
        let reflexive = look(reachability::udp_port(&wanted)).await;

        let mut opened = None;
        if problem.is_none() {
            let mut mine = Vec::new();
            for lease in self.held.iter_mut().filter(|l| l.is_one_of(&wanted)) {
                if !lease.owners.contains(&Owner::Form) {
                    lease.owners.push(Owner::Form);
                }
                if let Some(now) = lease.ports.mapped().await {
                    lease.mapped = now;
                }
                mine.push(lease);
            }
            if let Some(first) = mine.first() {
                opened = Some(Opened {
                    method: first.ports.method,
                    router_ip: first.ports.router_ip,
                    ports: mine.iter().map(|l| l.mapped.clone()).collect(),
                });
            }
        } else {
            // All of them or none, so a refusal leaves the form with nothing.
            self.let_go(Owner::Form, |_| true).await;
        }

        let report = reachability::describe(opened, &wanted, reflexive, problem);
        self.remember(Owner::Form, report.clone());
        report
    }

    /// The form has hosted, so its ports are now `to`'s, open throughout.
    ///
    /// They replace whatever `to` had, because there is one room and one hosted
    /// battle at a time and the new one is the one with ports.
    pub async fn hand_over(&mut self, to: Owner) {
        if to == Owner::Form {
            return;
        }
        let report = self.report(Owner::Form);
        for lease in &mut self.held {
            lease.owners.retain(|o| *o != to);
            for owner in &mut lease.owners {
                if *owner == Owner::Form {
                    *owner = to;
                }
            }
        }
        self.forget_reports(&[Owner::Form, to]);
        if let Some(report) = report {
            self.remember(to, report);
        }
        self.close_unwanted().await;
    }

    /// `owner` needs its ports no longer. Says whether it had any.
    pub async fn release(&mut self, owner: Owner) -> bool {
        self.forget_reports(&[owner]);
        self.let_go(owner, |_| true).await
    }

    /// Close every port, whoever wants it.
    pub async fn release_all(&mut self) {
        self.reports.clear();
        for lease in self.held.drain(..) {
            lease.ports.release().await;
        }
    }

    /// Take `owner` off the ports `from` picks. Says whether it was on any.
    async fn let_go(&mut self, owner: Owner, from: impl Fn(&Lease) -> bool) -> bool {
        let mut had = false;
        for lease in &mut self.held {
            if lease.owners.contains(&owner) && from(lease) {
                lease.owners.retain(|o| *o != owner);
                had = true;
            }
        }
        self.close_unwanted().await;
        had
    }

    async fn close_unwanted(&mut self) {
        let (unwanted, held) = std::mem::take(&mut self.held)
            .into_iter()
            .partition(|lease| lease.owners.is_empty());
        self.held = held;
        let unwanted: Vec<Lease> = unwanted;
        for lease in unwanted {
            lease.ports.release().await;
        }
    }

    fn remember(&mut self, owner: Owner, report: Reachability) {
        self.forget_reports(&[owner]);
        self.reports.push((owner, report));
    }

    fn forget_reports(&mut self, owners: &[Owner]) {
        self.reports.retain(|(o, _)| !owners.contains(o));
    }

    /// Leases on ports already open, wanted by `owner`, with the slot each one
    /// empties as it is handed back.
    #[cfg(test)]
    pub(crate) fn holding(open: Open, owner: Owner) -> (Leases, Vec<Slot>) {
        let mut leases = Leases::default();
        let mut slots = Vec::new();
        for (mapped, open) in open.into_single_ports() {
            let ports = Ports::holding(open);
            slots.push(ports.slot());
            leases.held.push(Lease {
                ports,
                mapped,
                owners: vec![owner],
            });
        }
        (leases, slots)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::portmap::stand_in::Router;
    use crate::portmap::Transport::{self, Tcp, Udp};

    fn port(port: u16, transport: Transport) -> PortRequest {
        PortRequest {
            port,
            transport,
            description: "Coilbox".to_string(),
        }
    }
    fn room() -> Vec<PortRequest> {
        vec![port(8200, Tcp), port(8452, Udp)]
    }
    fn game(number: u16) -> Vec<PortRequest> {
        vec![port(number, Udp)]
    }

    /// Ask the stand-in router for a form's ports, with nobody on the internet
    /// to say what they look like from there.
    async fn ask(leases: &mut Leases, router: &Router, wanted: Vec<PortRequest>) -> Reachability {
        leases
            .open_with(
                wanted,
                |missing| async move { router.open(&missing).await },
                |_| async { None },
            )
            .await
    }

    /// A battle on a lobby server, hosted through a form, with UDP 8452 open.
    async fn hosting(router: &Router) -> Leases {
        let mut leases = Leases::default();
        ask(&mut leases, router, game(8452)).await;
        leases.hand_over(Owner::Battle).await;
        leases
    }

    /// The first half of issue #6765, and the way a refusal used to undo it.
    #[tokio::test]
    async fn a_refusal_to_a_form_never_closes_the_battles_port() {
        let router = Router::start().await;
        let mut leases = hosting(&router).await;
        router.refuse(&[8500]);
        let report = ask(&mut leases, &router, game(8500)).await;
        assert!(report.method.is_none());
        assert!(report.problem.is_some());
        assert_eq!(router.now_open(), ["UDP 8452"]);
        leases.release(Owner::Form).await;
        assert_eq!(router.now_open(), ["UDP 8452"]);
        assert_eq!(router.closed(), Vec::<String>::new());
    }

    /// The other half: nothing is hosted, so nothing may be left open.
    #[tokio::test]
    async fn a_form_opened_and_closed_leaves_nothing_open() {
        let router = Router::start().await;
        let mut leases = Leases::default();
        ask(&mut leases, &router, room()).await;
        assert_eq!(router.now_open(), ["TCP 8200", "UDP 8452"]);
        assert!(leases.release(Owner::Form).await);
        assert_eq!(router.now_open(), Vec::<String>::new());
        assert!(leases.is_empty());
    }

    #[tokio::test]
    async fn a_battle_that_ended_leaves_nothing_for_a_form_to_keep() {
        let router = Router::start().await;
        let mut leases = hosting(&router).await;
        assert!(leases.release(Owner::Battle).await);
        ask(&mut leases, &router, game(8500)).await;
        leases.release(Owner::Form).await;
        assert_eq!(router.now_open(), Vec::<String>::new());
    }

    #[tokio::test]
    async fn hosting_never_closes_the_port_in_between() {
        let router = Router::start().await;
        let mut leases = hosting(&router).await;
        assert_eq!(router.now_open(), ["UDP 8452"]);
        assert_eq!(router.closed(), Vec::<String>::new());
        assert!(leases.report(Owner::Battle).is_some());
        assert!(leases.report(Owner::Form).is_none());
        // The form goes away after it has hosted.
        leases.release(Owner::Form).await;
        assert_eq!(router.now_open(), ["UDP 8452"]);
    }

    /// Issue #7091: stopping the room used to close the battle's port too.
    #[tokio::test]
    async fn a_port_two_owners_want_closes_with_the_last_of_them() {
        let router = Router::start().await;
        let mut leases = Leases::default();
        ask(&mut leases, &router, room()).await;
        leases.hand_over(Owner::Room).await;
        let report = ask(&mut leases, &router, game(8452)).await;
        assert_eq!(report.ports.len(), 1, "the form is told about its own port");
        leases.hand_over(Owner::Battle).await;

        leases.release(Owner::Room).await;
        assert_eq!(router.now_open(), ["UDP 8452"]);
        assert_eq!(router.closed(), ["TCP 8200"]);
        leases.release(Owner::Battle).await;
        assert_eq!(router.now_open(), Vec::<String>::new());
    }

    #[tokio::test]
    async fn a_form_that_moves_port_closes_only_its_old_one() {
        let router = Router::start().await;
        let mut leases = hosting(&router).await;
        ask(&mut leases, &router, game(8500)).await;
        ask(&mut leases, &router, game(8600)).await;
        assert_eq!(router.now_open(), ["UDP 8452", "UDP 8600"]);
        assert_eq!(router.closed(), ["UDP 8500"]);
    }

    /// Half a room's ports is worse than none, so the shared one is let go too.
    #[tokio::test]
    async fn a_room_refused_one_port_gets_neither() {
        let router = Router::start().await;
        let mut leases = hosting(&router).await;
        router.refuse(&[8200]);
        let report = ask(&mut leases, &router, room()).await;
        assert!(report.ports.is_empty());
        assert_eq!(report.wanted.len(), 2);
        leases.hand_over(Owner::Room).await;
        assert!(leases.report(Owner::Room).is_none());
        leases.release(Owner::Battle).await;
        assert_eq!(router.now_open(), Vec::<String>::new());
    }

    /// A router that has gone quiet is not a reason to give the battle's port up.
    /// It may be restarting, and the renewal tries again.
    #[tokio::test]
    async fn a_router_that_stops_answering_costs_the_battle_nothing() {
        let router = Router::start().await;
        let mut leases = hosting(&router).await;
        router.fail(true);
        let report = ask(&mut leases, &router, game(8452)).await;
        assert!(report.problem.is_some());
        router.fail(false);
        assert_eq!(router.now_open(), ["UDP 8452"]);
        assert!(leases.report(Owner::Battle).is_some());
    }

    /// The next battle's ports replace the last one's.
    #[tokio::test]
    async fn hosting_again_closes_the_last_battles_port() {
        let router = Router::start().await;
        let mut leases = hosting(&router).await;
        ask(&mut leases, &router, game(8500)).await;
        leases.hand_over(Owner::Battle).await;
        assert_eq!(router.now_open(), ["UDP 8500"]);
        // A relayed battle asks for none.
        leases.hand_over(Owner::Battle).await;
        assert_eq!(router.now_open(), Vec::<String>::new());
    }

    /// Every port is renewed, whoever wants it, and a refusal of one does not
    /// stop the rest (issue #7053).
    #[tokio::test]
    async fn a_port_the_router_will_not_renew_leaves_the_others_renewed() {
        let router = Router::start().await;
        let mut leases = Leases::default();
        ask(&mut leases, &router, room()).await;
        leases.hand_over(Owner::Room).await;
        router.refuse(&[8200]);
        router.forget_asked();
        let mut renewed = Vec::new();
        for lease in &leases.held {
            renewed.push(lease.ports.renew().await.is_ok());
        }
        assert_eq!(renewed, [false, true]);
        assert_eq!(router.asked(), ["TCP 8200", "UDP 8452"]);
    }

    #[tokio::test]
    async fn quitting_closes_every_owners_ports() {
        let router = Router::start().await;
        let mut leases = hosting(&router).await;
        ask(&mut leases, &router, game(8500)).await;
        leases.release_all().await;
        assert_eq!(router.now_open(), Vec::<String>::new());
    }
}
