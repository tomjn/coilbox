//! Asking the router to open the ports a host needs, so somebody outside the
//! house can reach a room that is running inside it.
//!
//! Two protocols, because home routers speak one, the other, both or neither:
//!
//! - NAT-PMP, and its successor PCP, which are a two datagram exchange with the
//!   default gateway on UDP 5351. `crab_nat` tries PCP first and falls back.
//! - UPnP-IGD, which is an SSDP multicast search followed by a SOAP call over
//!   HTTP. `igd-next` does both halves.
//!
//! # Which one is used when both work
//!
//! NAT-PMP wins. Not for speed: the reason is the lease. Both protocols take a
//! lease time, and a lease is the only thing standing between a host whose
//! machine is killed and a hole left open on their router forever. NAT-PMP
//! routers honour the lease they are given, because the protocol has no way to
//! express a permanent one. A good many consumer UPnP stacks refuse a finite
//! lease outright and answer `OnlyPermanentLeasesSupported`, at which point the
//! only mapping on offer is one that outlives the process that asked for it.
//!
//! So the order is NAT-PMP, then UPnP, and the fallback to a permanent UPnP
//! lease is taken only when the router leaves nothing else.
//!
//! # Two ports, not one
//!
//! A caller hands in every port it needs and a method has to open all of them or
//! none. Opening the lobby port and missing the engine's game port is worse than
//! opening neither: everybody gets into the room, the host presses start, and
//! the launch fails with nothing on screen to connect the two. So a partial
//! success is rolled back and the next method is tried from scratch.
//!
//! # Finding the gateway
//!
//! NAT-PMP is spoken to the default gateway, which [`crate::discovery`] reads
//! out of the OS's own interface list along with everything the beacon needs.
//! See [`gateway_candidates`] for the order, and for what is left to guess at
//! when the OS names no gateway at all.

use std::future::Future;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4};
use std::num::NonZeroU16;
use std::time::{Duration, SystemTime};

use crab_nat::{
    natpmp, pcp, GatewayAddress, InternetProtocol, MappingFailure, PortMapping, PortMappingOptions,
    TimeoutConfig,
};
use igd_next::aio::tokio::{search_gateway, Tokio};
use igd_next::aio::Gateway;
use igd_next::{AddPortError, PortMappingProtocol, RequestError, SearchOptions};
use serde::{Deserialize, Serialize};

use crate::discovery::LocalNet;

/// How long a mapping is asked to last.
///
/// An hour, renewed every half hour while the room runs. Short enough that a
/// host whose machine is killed leaves a hole open for under an hour rather
/// than until their next reboot, and long enough that renewal is a background
/// detail rather than a thing that fails visibly.
pub const LEASE_SECONDS: u32 = 3600;

/// How long to wait before the next renewal of a lease of `lease_seconds`.
///
/// Half the lease. After a failure an eighth of it, so three more tries fit in
/// the half that is left. Never less than a second, for a router that answers
/// with a lease too short to divide.
pub fn next_renewal(lease_seconds: u32, last_failed: bool) -> Duration {
    let parts = if last_failed { 8 } else { 2 };
    Duration::from_secs(u64::from(lease_seconds / parts).max(1))
}

/// How long to wait between tries once the lease has run out. Nobody new can
/// join until one works, so they come sooner than while it lasts.
const RETRY_ONCE_CLOSED: Duration = Duration::from_secs(60);

/// Whether a lease last `given` at that time is to be renewed `now`. `failed` is
/// when the last try since then failed.
///
/// By the time of day, because the clock a timer waits on stops while the
/// computer sleeps and the router's does not. A time of day that has been put
/// back says nothing about how long it has been, so that renews at once.
pub fn renewal_due(
    lease_seconds: u32,
    given: SystemTime,
    failed: Option<SystemTime>,
    now: SystemTime,
) -> bool {
    let since = |then| now.duration_since(then).unwrap_or(Duration::MAX);
    let Some(failed) = failed else {
        return since(given) >= next_renewal(lease_seconds, false);
    };
    let mut wait = next_renewal(lease_seconds, true);
    if since(given) >= Duration::from_secs(u64::from(lease_seconds)) {
        wait = wait.min(RETRY_ONCE_CLOSED);
    }
    since(failed) >= wait
}

/// How long the SSDP search for a UPnP gateway is given.
///
/// The crate's own default is ten seconds, which is ten seconds of a host
/// looking at a spinner on every network that has UPnP switched off. A router
/// that is going to answer answers in well under a second.
const SSDP_TIMEOUT: Duration = Duration::from_secs(3);

/// How patient the NAT-PMP and PCP datagrams are.
///
/// The RFC's own retry schedule starts at 250ms and doubles, which reaches
/// minutes. A gateway that speaks either protocol answers immediately, and every
/// address tried here may be a guess, so a guess must cost well under a second.
/// Up to two addresses are tried with two protocols each, and the whole thing
/// sits behind a button a host is watching.
const NAT_PMP_TIMEOUT: TimeoutConfig = TimeoutConfig {
    initial_timeout: Duration::from_millis(200),
    max_retries: 1,
    max_retry_timeout: Some(Duration::from_millis(400)),
};

/// Which transport a port carries. The lobby is TCP and the engine's game
/// traffic is UDP, and a router maps the two separately.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Transport {
    Tcp,
    Udp,
}

impl Transport {
    fn igd(self) -> PortMappingProtocol {
        match self {
            Transport::Tcp => PortMappingProtocol::TCP,
            Transport::Udp => PortMappingProtocol::UDP,
        }
    }

    fn crab(self) -> InternetProtocol {
        match self {
            Transport::Tcp => InternetProtocol::Tcp,
            Transport::Udp => InternetProtocol::Udp,
        }
    }

    /// What the host reads in the manual forwarding instructions.
    pub fn label(self) -> &'static str {
        match self {
            Transport::Tcp => "TCP",
            Transport::Udp => "UDP",
        }
    }
}

/// One port a caller needs open.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortRequest {
    pub port: u16,
    pub transport: Transport,
    /// What the mapping is called in the router's own list, so a host who goes
    /// looking can tell what put it there.
    pub description: String,
    /// The port to ask for on the router, when players were already given one.
    /// Otherwise the same as `port`.
    #[serde(skip)]
    pub outside: Option<u16>,
}

impl PortRequest {
    fn external(&self) -> u16 {
        self.outside.unwrap_or(self.port)
    }
}

/// A port the router agreed to open.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Mapped {
    /// The port on this machine.
    pub port: u16,
    /// The port on the router. Asked to match, and only [`Method::NatPmp`] can
    /// answer with a different one.
    ///
    /// NAT-PMP and PCP both treat the port asked for as a suggestion. RFC 6886
    /// section 3.3 says a gateway "is not obliged to assign the port suggested",
    /// either for policy reasons or because it is already assigned to some other
    /// client. RFC 6887 section 11 goes further and tells a PCP client it "MUST
    /// be written assuming that it may never be assigned the external port it
    /// suggests". So a number that differs is an ordinary outcome rather than a
    /// rare accident, and every caller that advertises a port reads this field
    /// rather than the port it asked for.
    ///
    /// UPnP does not pick one. `try_upnp` calls `add_port` with a fixed
    /// external port, which answers `PortInUse` rather than substituting
    /// another, and `add_any_port` is never called.
    ///
    /// For a room hosted on a LAN a difference here changes nothing on its own,
    /// because the single address the room announces settles whether somebody
    /// outside can join before the port gets a say. The comment on the port
    /// field in `src/direct/HostRoomForm.tsx` has the rest (issue #2055).
    pub external_port: u16,
    pub transport: Transport,
}

/// Which protocol carried a mapping.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Method {
    /// NAT-PMP, or PCP, which `crab_nat` prefers and falls back from.
    NatPmp,
    /// UPnP-IGD.
    Upnp,
}

impl Method {
    /// What the host reads. Router settings pages use these names.
    pub fn label(self) -> &'static str {
        match self {
            Method::NatPmp => "NAT-PMP",
            Method::Upnp => "UPnP",
        }
    }
}

/// The order methods are tried in. See the module note on why NAT-PMP is first.
pub const ORDER: [Method; 2] = [Method::NatPmp, Method::Upnp];

/// What one method's attempt means for the run as a whole. Pure, so the rule
/// can be tested with no router in the room.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    /// Every port asked for is open. Stop here.
    Keep,
    /// Some ports opened and some did not. Hand back the ones that did and try
    /// the next method, because a room reachable on half its ports is worse
    /// than one reachable on none.
    Rollback,
    /// Nothing left to try.
    Fail,
}

/// Decide what to do after a method opened `opened` of `asked` ports.
pub fn next_step(asked: usize, opened: usize, more_methods: bool) -> Step {
    if asked > 0 && opened == asked {
        Step::Keep
    } else if more_methods {
        Step::Rollback
    } else {
        Step::Fail
    }
}

/// The addresses to try NAT-PMP against, best first.
///
/// The gateway the OS routes this interface through is the answer, and it comes
/// first. A UPnP search answers from the router as well, so it is next: the two
/// are normally one box, and when they are not it is still something that speaks
/// to routers.
///
/// Last come the two addresses a home router is usually at, the first and the
/// last host of this machine's own subnet. They are only reached when the OS
/// named no gateway, which is a machine with no default route, and a guess is
/// better than not asking. Because the subnet comes from the interface rather
/// than being assumed to be a /24, the guess is right on a /22 as well.
///
/// A guess that is wrong costs one timeout. It cannot cause a wrong mapping,
/// because a machine that is not a router does not answer on UDP 5351.
pub fn gateway_candidates(local: LocalNet, discovered: Option<Ipv4Addr>) -> Vec<Ipv4Addr> {
    let mut out: Vec<Ipv4Addr> = Vec::new();
    for candidate in local
        .gateway
        .into_iter()
        .chain(discovered)
        .chain(local.ends())
    {
        if candidate != local.addr && !out.contains(&candidate) {
            out.push(candidate);
        }
    }
    out
}

/// Whether an IPv4 address is one the rest of the internet can route to.
///
/// The interesting answer is "no" for a router's own external address: a router
/// whose internet side is 10.x or 100.64.x is behind another NAT, so a port
/// opened on it is not a port opened on the internet. That is carrier grade NAT,
/// and it is the single most common reason this whole feature cannot work.
///
/// `Ipv4Addr::is_global` says this in the standard library and is still
/// unstable, so the ranges are spelled out.
pub fn is_public_v4(ip: Ipv4Addr) -> bool {
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_unspecified()
        || ip.is_documentation()
        // 100.64.0.0/10, the carrier grade NAT range (RFC 6598).
        || (ip.octets()[0] == 100 && (64..128).contains(&ip.octets()[1]))
        // 0.0.0.0/8, "this network".
        || ip.octets()[0] == 0
        // 192.0.0.0/24, IETF protocol assignments.
        || ip.octets()[..3] == [192, 0, 0]
        // 198.18.0.0/15, benchmarking.
        || (ip.octets()[0] == 198 && (18..20).contains(&ip.octets()[1]))
        // 240.0.0.0/4, reserved, and 255.255.255.255 with it.
        || ip.octets()[0] >= 240)
}

/// The ports a method opened, and what it takes to give them back.
enum Held {
    NatPmp(Vec<PortMapping>),
    Upnp {
        gateway: Box<Gateway<Tokio>>,
    },
    /// Nothing to give back, because nothing was ever asked of a router. Only
    /// [`Open::for_test`] builds one.
    #[cfg(test)]
    Nothing,
}

/// A live set of mappings on somebody's router.
///
/// Held rather than fired and forgotten, because both halves of politeness need
/// it: renewing before the lease runs out while the room is up, and handing the
/// ports back when it comes down.
pub struct Open {
    pub method: Method,
    pub ports: Vec<Mapped>,
    /// The router's own address on the internet side, when it will say. `None`
    /// when it was not asked or would not answer.
    pub router_ip: Option<Ipv4Addr>,
    /// What was asked for, one for each of `ports`, to ask for it again.
    asked: Vec<PortRequest>,
    held: Held,
}

impl Open {
    /// An `Open` that holds nothing, so the report the frontend reads can be
    /// tested without a router in the room.
    #[cfg(test)]
    pub fn for_test(method: Method, ports: Vec<Mapped>, router_ip: Option<Ipv4Addr>) -> Open {
        let asked = ports
            .iter()
            .map(|p| PortRequest {
                port: p.port,
                transport: p.transport,
                description: String::new(),
                outside: None,
            })
            .collect();
        Open {
            method,
            ports,
            router_ip,
            asked,
            held: Held::Nothing,
        }
    }

    /// One `Open` for each port, so each can be renewed and handed back without
    /// the others.
    pub fn into_single_ports(self) -> Vec<(Mapped, Open)> {
        let held: Vec<Held> = match self.held {
            Held::NatPmp(mappings) => mappings
                .into_iter()
                .map(|mapping| Held::NatPmp(vec![mapping]))
                .collect(),
            Held::Upnp { gateway } => self
                .ports
                .iter()
                .map(|_| Held::Upnp {
                    gateway: gateway.clone(),
                })
                .collect(),
            #[cfg(test)]
            Held::Nothing => self.ports.iter().map(|_| Held::Nothing).collect(),
        };
        self.ports
            .into_iter()
            .zip(self.asked)
            .zip(held)
            .map(|((mapped, asked), held)| {
                let open = Open {
                    method: self.method,
                    ports: vec![mapped.clone()],
                    router_ip: self.router_ip,
                    asked: vec![asked],
                    held,
                };
                (mapped, open)
            })
            .collect()
    }

    /// How long the router will keep the ports open for without a renewal. UPnP
    /// does not say, so there it is what was asked for.
    pub fn lease_seconds(&self) -> u32 {
        match &self.held {
            Held::NatPmp(mappings) => mappings
                .iter()
                .map(PortMapping::lifetime)
                .min()
                .unwrap_or(LEASE_SECONDS),
            _ => LEASE_SECONDS,
        }
    }

    /// Push the lease out. Called as [`renewal_due`] says for as long as anything
    /// wants the port.
    pub(crate) async fn renew(&mut self) -> Result<(), NotOpened> {
        match &mut self.held {
            Held::NatPmp(mappings) => {
                for (mapping, port) in mappings.iter_mut().zip(&mut self.ports) {
                    mapping.renew().await.map_err(|e| {
                        if unanswered(&e) {
                            NotOpened::Unanswered(e.to_string())
                        } else {
                            NotOpened::Refused(e.to_string())
                        }
                    })?;
                    port.external_port = mapping.external_port().get();
                }
                Ok(())
            }
            Held::Upnp { gateway } => {
                let local = local_net()
                    .ok_or_else(|| NotOpened::Unanswered(NO_NETWORK.to_string()))?
                    .addr;
                renew_upnp(gateway, &self.asked, &self.ports, local).await
            }
            #[cfg(test)]
            Held::Nothing => Ok(()),
        }
    }

    /// Open the same ports on whatever router answers now, asking for the outside
    /// ports the players were given. For a router that has stopped answering
    /// where it was, so there is nothing to hand back there.
    ///
    /// On an error this is left as it was.
    pub(crate) async fn reopen(&mut self, around: &Around) -> Result<(), Refused> {
        let wanted: Vec<PortRequest> = self
            .asked
            .iter()
            .zip(&self.ports)
            .map(|(asked, port)| PortRequest {
                outside: Some(port.external_port),
                ..asked.clone()
            })
            .collect();
        // The same way as before first. The same router at another address may
        // have kept the port, and closing it later then takes one request.
        let order = match self.method {
            Method::NatPmp => [Method::NatPmp, Method::Upnp],
            Method::Upnp => [Method::Upnp, Method::NatPmp],
        };
        *self = open_on(around, &wanted, order).await?;
        Ok(())
    }

    /// Hand the ports back.
    ///
    /// Best effort on purpose. A router that has rebooted, or that has forgotten
    /// the mapping already, is not a failure the host can do anything about, and
    /// there is nothing left to retry against.
    pub async fn release(self) {
        match self.held {
            Held::NatPmp(mappings) => {
                for mapping in mappings {
                    let _ = mapping.try_drop().await;
                }
            }
            Held::Upnp { gateway } => {
                for port in self.ports {
                    let _ = gateway
                        .remove_port(port.transport.igd(), port.external_port)
                        .await;
                }
            }
            #[cfg(test)]
            Held::Nothing => {}
        }
    }
}

/// Why nothing could be opened, in as much of the router's own words as there
/// were.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Refused {
    /// What NAT-PMP and PCP said, or that nothing answered.
    pub nat_pmp: String,
    /// What UPnP said, or that nothing answered.
    pub upnp: String,
}

impl Refused {
    /// One sentence, for a host who is not going to read two.
    ///
    /// It says nothing opened rather than that a router refused, because this
    /// side never established that there is a router. A cloud instance behind
    /// its provider's one to one NAT gets exactly these two lines, and it has no
    /// gateway of its own for either request to have reached (issue #2114).
    pub fn summary(&self) -> String {
        format!(
            "Nothing opened the ports. NAT-PMP: {}. UPnP: {}.",
            self.nat_pmp, self.upnp
        )
    }
}

const NO_NETWORK: &str = "this machine is on no network";

/// This machine's network, and the UPnP router that answered a search on it or
/// why none did.
pub(crate) struct Around {
    local: LocalNet,
    gateway: Result<Gateway<Tokio>, String>,
}

/// Search the network for a router. `None` on no network at all.
pub(crate) async fn look_around() -> Option<Around> {
    let local = local_net()?;
    // The SSDP search happens first whichever method wins, because it is also
    // the only thing here that learns the router's address without guessing,
    // and NAT-PMP wants that address. A network with UPnP switched off pays
    // `SSDP_TIMEOUT` for the answer "nothing there", once, when a host ticks a
    // box.
    let mut options = SearchOptions::default();
    options.timeout = Some(SSDP_TIMEOUT);
    options.single_search_timeout = Some(SSDP_TIMEOUT);
    let gateway = search_gateway(options)
        .await
        .map_err(|e| format!("no UPnP gateway answered ({e})"));
    Some(Around { local, gateway })
}

/// Open every port in `wanted`, or none of them.
pub async fn open(wanted: &[PortRequest]) -> Result<Open, Refused> {
    match look_around().await {
        Some(around) => open_on(&around, wanted, ORDER).await,
        None => Err(Refused {
            nat_pmp: NO_NETWORK.to_string(),
            upnp: NO_NETWORK.to_string(),
        }),
    }
}

/// [`open`], on a network that has been searched.
///
/// Tries each method in `order` in turn, rolling back anything a method opened
/// before moving on, so the router is never left holding half a room's ports.
async fn open_on(
    around: &Around,
    wanted: &[PortRequest],
    order: [Method; 2],
) -> Result<Open, Refused> {
    let Around { local, gateway } = around;
    let discovered = match gateway {
        Ok(found) => match found.addr.ip() {
            IpAddr::V4(v4) => Some(v4),
            IpAddr::V6(_) => None,
        },
        Err(_) => None,
    };

    let mut nat_pmp_said = String::new();
    let mut upnp_said = String::new();

    for (index, method) in order.iter().enumerate() {
        let more_methods = index + 1 < order.len();
        let attempt = match method {
            Method::NatPmp => {
                try_nat_pmp(wanted, local.addr, &gateway_candidates(*local, discovered)).await
            }
            Method::Upnp => match gateway {
                Ok(found) => try_upnp(wanted, local.addr, found).await,
                Err(said) => Err(said.clone()),
            },
        };
        match attempt {
            Ok(open) => match next_step(wanted.len(), open.ports.len(), more_methods) {
                Step::Keep => return Ok(open),
                Step::Rollback | Step::Fail => {
                    let short = format!(
                        "opened {} of the {} ports asked for",
                        open.ports.len(),
                        wanted.len()
                    );
                    open.release().await;
                    match method {
                        Method::NatPmp => nat_pmp_said = short,
                        Method::Upnp => upnp_said = short,
                    }
                }
            },
            Err(e) => match method {
                Method::NatPmp => nat_pmp_said = e,
                Method::Upnp => upnp_said = e,
            },
        }
    }

    Err(Refused {
        nat_pmp: nat_pmp_said,
        upnp: upnp_said,
    })
}

/// Why a gateway address opened nothing.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum NotOpened {
    /// Nothing there answered, so another address may still be the router.
    Unanswered(String),
    /// Something there answered and said no.
    Refused(String),
}

impl NotOpened {
    pub(crate) fn said(self) -> String {
        match self {
            NotOpened::Unanswered(said) | NotOpened::Refused(said) => said,
        }
    }
}

/// Every port over NAT-PMP or PCP, against the first gateway address that
/// answers at all.
async fn try_nat_pmp(
    wanted: &[PortRequest],
    local: Ipv4Addr,
    candidates: &[Ipv4Addr],
) -> Result<Open, String> {
    first_to_answer(candidates, |candidate| {
        ask_nat_pmp(wanted, local, candidate)
    })
    .await
}

/// Ask each address in turn until one answers, and take its answer.
///
/// An address that refuses is the router saying no, which is an answer and not a
/// reason to go asking the neighbours.
async fn first_to_answer<T, F>(
    candidates: &[Ipv4Addr],
    ask: impl Fn(Ipv4Addr) -> F,
) -> Result<T, String>
where
    F: Future<Output = Result<T, NotOpened>>,
{
    // The first candidate's silence, not the last one's. Candidates are best
    // first, so a timeout from the router beats "no route to host" from an
    // address that was only ever a guess.
    let mut first: Option<String> = None;
    for candidate in candidates {
        match ask(*candidate).await {
            Ok(opened) => return Ok(opened),
            Err(NotOpened::Refused(said)) => return Err(said),
            Err(NotOpened::Unanswered(said)) => first = first.or(Some(said)),
        }
    }
    Err(first.unwrap_or_else(|| "nothing answered on UDP 5351".to_string()))
}

/// Every port over NAT-PMP or PCP, against one gateway address.
///
/// An address that does not open the first port is not asked for the rest.
async fn ask_nat_pmp(
    wanted: &[PortRequest],
    local: Ipv4Addr,
    candidate: Ipv4Addr,
) -> Result<Open, NotOpened> {
    let gateway = GatewayAddress::IpV4(candidate);
    let mut mappings: Vec<PortMapping> = Vec::new();
    let mut ports: Vec<Mapped> = Vec::new();

    for want in wanted {
        let attempt = match NonZeroU16::new(want.port) {
            Some(internal) => {
                let options = PortMappingOptions {
                    external_port: NonZeroU16::new(want.external()),
                    lifetime_seconds: Some(LEASE_SECONDS),
                    timeout_config: Some(NAT_PMP_TIMEOUT),
                };
                map_one(gateway, local, want.transport, internal, options).await
            }
            // No address can do this, so asking the next one is no use either.
            None => Err(NotOpened::Refused("port 0 cannot be mapped".to_string())),
        };
        match attempt {
            Ok(mapping) => {
                ports.push(Mapped {
                    port: want.port,
                    external_port: mapping.external_port().get(),
                    transport: want.transport,
                });
                mappings.push(mapping);
            }
            Err(e) if ports.is_empty() => return Err(e),
            // Some of the ports are open. The caller sees the count is short
            // and hands them back.
            Err(_) => break,
        }
    }

    let router_ip = natpmp::external_address(gateway, Some(NAT_PMP_TIMEOUT))
        .await
        .ok();
    Ok(Open {
        method: Method::NatPmp,
        asked: wanted[..ports.len()].to_vec(),
        ports,
        router_ip,
        held: Held::NatPmp(mappings),
    })
}

/// One mapping over PCP, then over NAT-PMP if PCP got nowhere.
///
/// `crab_nat`'s own combined call falls back to NAT-PMP on exactly one PCP
/// answer, the one where the router says "I speak the older version". A router
/// that ignores a PCP datagram it does not understand, rather than answering it,
/// never gets asked in NAT-PMP at all, and the crate's documentation says to
/// call NAT-PMP directly if that matters. This issue is about NAT-PMP, so it
/// matters.
async fn map_one(
    gateway: GatewayAddress,
    local: Ipv4Addr,
    transport: Transport,
    internal: NonZeroU16,
    options: PortMappingOptions,
) -> Result<PortMapping, NotOpened> {
    let combined = PortMapping::new(
        gateway,
        IpAddr::V4(local),
        transport.crab(),
        internal,
        options,
    )
    .await;
    let pcp_said = match combined {
        Ok(mapping) => return Ok(mapping),
        Err(said) => said,
    };
    natpmp::port_mapping(gateway, transport.crab(), internal, options)
        .await
        .map_err(|nat_pmp_said| not_opened(&pcp_said, &nat_pmp_said))
}

/// What two failed attempts at one address say about it: PCP's, then NAT-PMP's.
///
/// An answer to either is an answer. A timeout, a socket that failed and a reply
/// that is not valid in the protocol all say that no router answered.
fn not_opened(pcp_said: &MappingFailure, nat_pmp_said: &natpmp::Failure) -> NotOpened {
    let pcp_silent = unanswered(pcp_said);
    let nat_pmp_silent = nat_pmp_unanswered(nat_pmp_said);
    // Two protocols both reporting a timeout reads like two separate failures
    // and is one, so one sentence says it.
    let said = if timed_out(pcp_said) && matches!(nat_pmp_said, natpmp::Failure::Timeout) {
        "nothing answered on UDP 5351".to_string()
    } else {
        format!("{pcp_said}, then {nat_pmp_said}")
    };
    if pcp_silent && nat_pmp_silent {
        NotOpened::Unanswered(said)
    } else {
        NotOpened::Refused(said)
    }
}

/// Whether a failure says that no router answered.
fn unanswered(said: &MappingFailure) -> bool {
    match said {
        MappingFailure::Pcp(said) => matches!(
            said,
            pcp::Failure::Timeout
                | pcp::Failure::Socket(_)
                | pcp::Failure::InvalidResponse(_)
                | pcp::Failure::Nonce
        ),
        MappingFailure::NatPmp(said) => nat_pmp_unanswered(said),
    }
}

fn nat_pmp_unanswered(said: &natpmp::Failure) -> bool {
    matches!(
        said,
        natpmp::Failure::Timeout | natpmp::Failure::Socket(_) | natpmp::Failure::InvalidResponse(_)
    )
}

/// Whether a combined attempt got no answer in time.
fn timed_out(failure: &MappingFailure) -> bool {
    matches!(
        failure,
        MappingFailure::Pcp(pcp::Failure::Timeout)
            | MappingFailure::NatPmp(natpmp::Failure::Timeout)
    )
}

/// Every port over UPnP-IGD, against the gateway SSDP found.
async fn try_upnp(
    wanted: &[PortRequest],
    local: Ipv4Addr,
    gateway: &Gateway<Tokio>,
) -> Result<Open, String> {
    let mut ports: Vec<Mapped> = Vec::new();
    let mut refused: Option<String> = None;

    for want in wanted {
        let protocol = want.transport.igd();
        match add_upnp_port(
            gateway,
            protocol,
            want.external(),
            local,
            want.port,
            &want.description,
        )
        .await
        {
            Ok(()) => {
                ports.push(Mapped {
                    port: want.port,
                    external_port: want.external(),
                    transport: want.transport,
                });
            }
            Err(e) => {
                refused = Some(e.to_string());
                break;
            }
        }
    }

    if ports.is_empty() {
        return Err(refused.unwrap_or_else(|| "the router opened nothing".to_string()));
    }

    let router_ip = match gateway.get_external_ip().await {
        Ok(IpAddr::V4(v4)) => Some(v4),
        _ => None,
    };
    Ok(Open {
        method: Method::Upnp,
        asked: wanted[..ports.len()].to_vec(),
        ports,
        router_ip,
        held: Held::Upnp {
            gateway: Box::new(gateway.clone()),
        },
    })
}

/// Ask for every UPnP mapping again, which is how a lease is renewed.
async fn renew_upnp(
    gateway: &Gateway<Tokio>,
    asked: &[PortRequest],
    mapped: &[Mapped],
    local: Ipv4Addr,
) -> Result<(), NotOpened> {
    for (want, port) in asked.iter().zip(mapped) {
        add_upnp_port(
            gateway,
            port.transport.igd(),
            port.external_port,
            local,
            port.port,
            &want.description,
        )
        .await
        .map_err(|e| match &e {
            // Only a fault in the router's own words is an answer. Another
            // device can hold the router's old address.
            AddPortError::RequestError(said) if !matches!(said, RequestError::ErrorCode(..)) => {
                NotOpened::Unanswered(e.to_string())
            }
            _ => NotOpened::Refused(e.to_string()),
        })?;
    }
    Ok(())
}

/// One UPnP mapping, falling back to a permanent lease only if the router will
/// take no other kind.
///
/// A permanent lease is the thing this feature is least happy about: it outlives
/// the process that asked for it, so a host whose machine is killed leaves a
/// hole open until somebody removes it by hand. It is taken anyway because the
/// alternative on those routers is no mapping at all, and a mapping the room
/// hands back on stop covers every case except a kill.
async fn add_upnp_port(
    gateway: &Gateway<Tokio>,
    protocol: PortMappingProtocol,
    external: u16,
    local: Ipv4Addr,
    internal: u16,
    description: &str,
) -> Result<(), AddPortError> {
    let addr = SocketAddr::V4(SocketAddrV4::new(local, internal));
    match gateway
        .add_port(protocol, external, addr, LEASE_SECONDS, description)
        .await
    {
        Err(AddPortError::OnlyPermanentLeasesSupported) => {
            gateway
                .add_port(protocol, external, addr, 0, description)
                .await
        }
        other => other,
    }
}

/// This machine's address on the network it is actually on, with the subnet and
/// the gateway that go with it.
///
/// The same enumeration the beacon uses, so a host announcing one address on the
/// LAN is not mapping a different one on the router.
fn local_net() -> Option<LocalNet> {
    crate::discovery::local_nets()
        .into_iter()
        .find(|net| !net.addr.is_loopback())
}

/// A UPnP router on loopback for tests, that keeps a list of open ports and can
/// be told to refuse some or to stop working.
#[cfg(test)]
pub(crate) mod stand_in {
    use super::*;
    use std::sync::{Arc, Mutex, MutexGuard};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// The address a test's mappings point at.
    pub const LOCAL: Ipv4Addr = Ipv4Addr::new(192, 168, 1, 45);

    const SERVICE: &str = "urn:schemas-upnp-org:service:WANIPConnection:1";

    /// Every port as "UDP 8452".
    #[derive(Default)]
    struct Seen {
        open: Vec<String>,
        asked: Vec<String>,
        names: Vec<String>,
        closed: Vec<String>,
        refuse: Vec<u16>,
        failing: bool,
    }

    pub struct Router {
        pub gateway: Gateway<Tokio>,
        seen: Arc<Mutex<Seen>>,
        serving: tokio::task::JoinHandle<()>,
    }

    fn field(request: &str, name: &str) -> Option<String> {
        let (_, rest) = request.split_once(&format!("<{name}>"))?;
        Some(rest.split_once("</")?.0.to_string())
    }

    /// What the router says to one request, as a status and a body.
    fn answer(seen: &mut Seen, request: &str) -> (&'static str, String) {
        let fault = |code: u16| {
            (
                "500 Internal Server Error",
                format!("<s:Fault><detail><UPnPError><errorCode>{code}</errorCode><errorDescription>no</errorDescription></UPnPError></detail></s:Fault>"),
            )
        };
        if seen.failing {
            return fault(501);
        }
        let (Some(port), Some(transport)) = (
            field(request, "NewExternalPort"),
            field(request, "NewProtocol"),
        ) else {
            return fault(401);
        };
        let key = format!("{transport} {port}");
        let action = if request.contains("DeletePortMapping") {
            seen.open.retain(|p| *p != key);
            seen.closed.push(key);
            "DeletePortMapping"
        } else {
            seen.asked.push(key.clone());
            seen.names
                .extend(field(request, "NewPortMappingDescription"));
            if seen.refuse.iter().any(|p| p.to_string() == port) {
                return fault(718);
            }
            if !seen.open.contains(&key) {
                seen.open.push(key);
            }
            "AddPortMapping"
        };
        (
            "200 OK",
            format!(r#"<u:{action}Response xmlns:u="{SERVICE}"/>"#),
        )
    }

    impl Router {
        pub async fn start() -> Router {
            let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
                .await
                .unwrap();
            let addr = listener.local_addr().unwrap();
            let seen = Arc::new(Mutex::new(Seen::default()));
            let served = Arc::clone(&seen);
            let serving = tokio::spawn(async move {
                while let Ok((mut socket, _)) = listener.accept().await {
                    let mut request = String::new();
                    let mut buf = [0u8; 4096];
                    while !request.contains("</s:Envelope>") {
                        let read = socket.read(&mut buf).await.unwrap();
                        assert_ne!(read, 0, "cut short: {request}");
                        request.push_str(&String::from_utf8_lossy(&buf[..read]));
                    }
                    let (status, said) = answer(&mut served.lock().unwrap(), &request);
                    let body = format!(
                        r#"<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>{said}</s:Body></s:Envelope>"#
                    );
                    let reply = format!(
                        "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    socket.write_all(reply.as_bytes()).await.unwrap();
                }
            });
            let takes = |action: &str, fields: &[&str]| {
                (
                    action.to_string(),
                    fields.iter().map(ToString::to_string).collect::<Vec<_>>(),
                )
            };
            let gateway = Gateway {
                addr,
                root_url: "/".to_string(),
                control_url: "/control".to_string(),
                control_schema_url: "/schema".to_string(),
                control_schema: [
                    takes(
                        "AddPortMapping",
                        &[
                            "NewExternalPort",
                            "NewProtocol",
                            "NewInternalPort",
                            "NewInternalClient",
                            "NewLeaseDuration",
                            "NewPortMappingDescription",
                        ],
                    ),
                    takes("DeletePortMapping", &["NewExternalPort", "NewProtocol"]),
                ]
                .into(),
                service_type: SERVICE.to_string(),
                provider: Tokio,
            };
            Router {
                gateway,
                seen,
                serving,
            }
        }

        /// Answer nothing any more, as a router that has gone from this address.
        pub async fn stop(&mut self) {
            self.serving.abort();
            let _ = (&mut self.serving).await;
        }

        /// What a search finds with this router on the network. Loopback only, so
        /// nothing asked through it can reach a real one.
        pub fn around(&self) -> Around {
            Around {
                local: LocalNet {
                    addr: Ipv4Addr::LOCALHOST,
                    prefix_len: 32,
                    gateway: None,
                },
                gateway: Ok(self.gateway.clone()),
            }
        }

        /// Every port or none, as [`super::open`] does over a real network.
        pub async fn open(&self, wanted: &[PortRequest]) -> Result<Open, Refused> {
            let refused = |upnp: String| Refused {
                nat_pmp: "not asked".to_string(),
                upnp,
            };
            let open = try_upnp(wanted, LOCAL, &self.gateway)
                .await
                .map_err(refused)?;
            if next_step(wanted.len(), open.ports.len(), false) == Step::Keep {
                return Ok(open);
            }
            open.release().await;
            Err(refused("opened some of them".to_string()))
        }

        fn seen(&self) -> MutexGuard<'_, Seen> {
            self.seen.lock().unwrap()
        }
        pub fn refuse(&self, ports: &[u16]) {
            self.seen().refuse = ports.to_vec();
        }
        pub fn fail(&self, failing: bool) {
            self.seen().failing = failing;
        }
        pub fn now_open(&self) -> Vec<String> {
            let mut open = self.seen().open.clone();
            open.sort();
            open
        }
        pub fn closed(&self) -> Vec<String> {
            self.seen().closed.clone()
        }
        pub fn asked(&self) -> Vec<String> {
            self.seen().asked.clone()
        }
        pub fn names(&self) -> Vec<String> {
            self.seen().names.clone()
        }
        pub fn forget_asked(&self) {
            let mut seen = self.seen();
            seen.asked.clear();
            seen.names.clear();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    /// A host reading the router's list has to be able to tell the room's port
    /// from the game's for as long as the room is up.
    #[tokio::test]
    async fn a_renewed_port_keeps_its_name_on_the_router() {
        let router = stand_in::Router::start().await;
        let local = stand_in::LOCAL;
        let wanted = [
            PortRequest {
                port: 8200,
                transport: Transport::Tcp,
                description: "Coilbox room".to_string(),
                outside: None,
            },
            PortRequest {
                port: 8452,
                transport: Transport::Udp,
                description: "Coilbox game".to_string(),
                outside: None,
            },
        ];
        let open = try_upnp(&wanted, local, &router.gateway).await.unwrap();
        assert_eq!(router.names(), ["Coilbox room", "Coilbox game"]);
        router.forget_asked();

        renew_upnp(&router.gateway, &open.asked, &open.ports, local)
            .await
            .unwrap();
        assert_eq!(router.names(), ["Coilbox room", "Coilbox game"]);
    }

    /// A router may give a shorter lease than the one asked for, and one failed
    /// renewal must leave time for others (issue #7053).
    #[test]
    fn a_renewal_comes_before_the_lease_ends_with_time_to_try_again() {
        for lease in [LEASE_SECONDS, 1200, 60, 8] {
            let ends = Duration::from_secs(u64::from(lease));
            let first = next_renewal(lease, false);
            let again = next_renewal(lease, true);
            assert!(again < first, "{lease}");
            assert!(first + again * 3 < ends, "{lease}");
        }
        assert_eq!(next_renewal(0, true), Duration::from_secs(1));
    }

    /// Issue #7098: a timer that had half an hour left when the computer went to
    /// sleep still has it on waking, and the router has closed the port.
    #[test]
    fn a_port_is_renewed_at_once_after_a_long_sleep() {
        let given = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000);
        let after = |minutes: u64| given + Duration::from_secs(minutes * 60);
        let due = |now| renewal_due(LEASE_SECONDS, given, None, now);
        assert!(!due(given));
        assert!(!due(after(29)));
        assert!(due(after(30)));
        assert!(due(after(600)));
        // The clock was put back, so how long it has been is not known.
        assert!(due(given - Duration::from_secs(1)));
    }

    #[test]
    fn a_failed_renewal_is_tried_again_sooner_once_the_port_has_closed() {
        let given = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000);
        let after = |seconds: u64| given + Duration::from_secs(seconds);
        let due = |failed, now| renewal_due(LEASE_SECONDS, given, Some(after(failed)), after(now));
        // An eighth of the lease while it lasts.
        assert!(!due(1800, 1800 + 449));
        assert!(due(1800, 1800 + 450));
        // Every minute after that.
        assert!(!due(4000, 4059));
        assert!(due(4000, 4060));
    }

    /// Ask three addresses that answer as told, and list the ones that were
    /// asked.
    async fn ask_in_turn(
        answers: [Result<(), NotOpened>; 3],
    ) -> (Result<(), String>, Vec<Ipv4Addr>) {
        let candidates = [1, 2, 3].map(|last| Ipv4Addr::new(192, 168, 1, last));
        let asked = Mutex::new(Vec::new());
        let said = first_to_answer(&candidates, |candidate| {
            asked.lock().unwrap().push(candidate);
            let answer = answers[usize::from(candidate.octets()[3]) - 1].clone();
            async move { answer }
        })
        .await;
        (said, asked.into_inner().unwrap())
    }

    #[tokio::test]
    async fn a_router_that_refuses_is_the_last_one_asked() {
        let (said, asked) = ask_in_turn([
            Err(NotOpened::Unanswered("silence".to_string())),
            Err(NotOpened::Refused("not authorized".to_string())),
            Ok(()),
        ])
        .await;
        assert_eq!(said, Err("not authorized".to_string()));
        assert_eq!(asked.len(), 2);
    }

    #[tokio::test]
    async fn an_address_that_does_not_answer_leads_to_the_next() {
        let silent = || Err(NotOpened::Unanswered("silence".to_string()));
        let (said, asked) = ask_in_turn([silent(), silent(), Ok(())]).await;
        assert_eq!(said, Ok(()));
        assert_eq!(asked.len(), 3);
    }

    #[test]
    fn only_an_answer_the_protocol_allows_counts_as_one() {
        let socket = || std::io::Error::from(std::io::ErrorKind::ConnectionRefused);
        let unanswered = |pcp, nat_pmp| {
            matches!(
                not_opened(&MappingFailure::Pcp(pcp), &nat_pmp),
                NotOpened::Unanswered(_)
            )
        };
        assert!(unanswered(pcp::Failure::Timeout, natpmp::Failure::Timeout));
        assert!(unanswered(
            pcp::Failure::Socket(socket()),
            natpmp::Failure::Socket(socket())
        ));
        // A malformed answer is not one from a router that speaks either.
        assert!(unanswered(
            pcp::Failure::Nonce,
            natpmp::Failure::InvalidResponse(natpmp::InvalidResponseKind::IncorrectByteCount(3))
        ));
        assert!(unanswered(
            pcp::Failure::InvalidResponse(pcp::InvalidResponseKind::UnknownVersion(9)),
            natpmp::Failure::Timeout
        ));
        // Either protocol answering is an answer.
        assert!(!unanswered(
            pcp::Failure::NotAuthorized(0),
            natpmp::Failure::Timeout
        ));
        assert!(!unanswered(
            pcp::Failure::Timeout,
            natpmp::Failure::NotAuthorized
        ));
    }

    /// Half a room's ports is the failure this exists to avoid: everybody gets
    /// into the room and the launch then fails with nothing to connect the two.
    #[test]
    fn a_method_that_opened_some_of_the_ports_is_rolled_back() {
        assert_eq!(next_step(2, 1, true), Step::Rollback);
        assert_eq!(next_step(2, 0, true), Step::Rollback);
    }

    #[test]
    fn a_method_that_opened_every_port_is_kept() {
        assert_eq!(next_step(2, 2, false), Step::Keep);
        assert_eq!(next_step(1, 1, true), Step::Keep);
    }

    /// The last method's partial success is still no use, so it is given back
    /// and the host is told nothing opened.
    #[test]
    fn the_last_method_failing_ends_the_run() {
        assert_eq!(next_step(2, 1, false), Step::Fail);
        assert_eq!(next_step(2, 0, false), Step::Fail);
    }

    /// Asking for nothing is not success. A caller with an empty list has a bug,
    /// and reporting "reachable" for it would hide it.
    #[test]
    fn opening_no_ports_at_all_is_not_a_success() {
        assert_eq!(next_step(0, 0, false), Step::Fail);
    }

    #[test]
    fn nat_pmp_is_tried_before_upnp() {
        assert_eq!(ORDER, [Method::NatPmp, Method::Upnp]);
    }

    /// The detail line under the headline, and the reason it names no router.
    ///
    /// A cloud instance whose public address the provider translates one to one
    /// produces exactly these two lines, because it has no gateway of its own
    /// for either request to have reached. Saying "your router did not" asserted
    /// a device this side never found (issue #2114).
    #[test]
    fn the_summary_says_nothing_opened_rather_than_that_a_router_refused() {
        let said = Refused {
            nat_pmp: "nothing answered on UDP 5351".to_string(),
            upnp: "no UPnP gateway answered".to_string(),
        }
        .summary();
        assert_eq!(
            said,
            "Nothing opened the ports. NAT-PMP: nothing answered on UDP 5351. UPnP: no UPnP gateway answered."
        );
    }

    fn on(addr: [u8; 4], prefix_len: u8, gateway: Option<[u8; 4]>) -> LocalNet {
        LocalNet {
            addr: Ipv4Addr::from(addr),
            prefix_len,
            gateway: gateway.map(Ipv4Addr::from),
        }
    }

    /// The router the OS routes through is the answer, so nothing else is tried
    /// before it and neither guess repeats it.
    #[test]
    fn the_gateway_the_os_names_is_asked_first() {
        assert_eq!(
            gateway_candidates(on([192, 168, 1, 45], 24, Some([192, 168, 1, 3])), None),
            vec![
                Ipv4Addr::new(192, 168, 1, 3),
                Ipv4Addr::new(192, 168, 1, 1),
                Ipv4Addr::new(192, 168, 1, 254)
            ]
        );
    }

    /// A gateway SSDP found is worth asking, and is not repeated when it is the
    /// same box the routing table named.
    #[test]
    fn a_discovered_gateway_is_not_repeated() {
        let found = Ipv4Addr::new(192, 168, 1, 1);
        assert_eq!(
            gateway_candidates(
                on([192, 168, 1, 45], 24, Some([192, 168, 1, 1])),
                Some(found)
            ),
            vec![found, Ipv4Addr::new(192, 168, 1, 254)]
        );
    }

    /// No default route at all, so both ends of the subnet are guessed, and the
    /// subnet is the one the interface is really on rather than an assumed /24.
    #[test]
    fn with_no_gateway_both_ends_of_the_real_subnet_are_guessed() {
        assert_eq!(
            gateway_candidates(on([10, 12, 5, 9], 22, None), None),
            vec![Ipv4Addr::new(10, 12, 4, 1), Ipv4Addr::new(10, 12, 7, 254)]
        );
    }

    /// Asking ourselves is a guaranteed timeout and never the right answer.
    #[test]
    fn this_machine_is_never_one_of_the_candidates() {
        assert_eq!(
            gateway_candidates(on([192, 168, 1, 1], 24, None), None),
            vec![Ipv4Addr::new(192, 168, 1, 254)]
        );
    }

    /// The whole point: a router whose own internet side is one of these is
    /// behind another NAT, so opening a port on it opens nothing.
    #[test]
    fn carrier_grade_and_private_router_addresses_are_not_public() {
        for ip in [
            Ipv4Addr::new(100, 64, 0, 1),
            Ipv4Addr::new(100, 127, 255, 254),
            Ipv4Addr::new(10, 1, 2, 3),
            Ipv4Addr::new(192, 168, 0, 1),
            Ipv4Addr::new(172, 16, 5, 5),
            Ipv4Addr::new(127, 0, 0, 1),
            Ipv4Addr::new(169, 254, 1, 1),
            Ipv4Addr::new(0, 0, 0, 0),
            Ipv4Addr::new(255, 255, 255, 255),
        ] {
            assert!(!is_public_v4(ip), "{ip} should not be public");
        }
    }

    /// The edges of 100.64.0.0/10, which are ordinary public addresses.
    #[test]
    fn addresses_either_side_of_the_carrier_grade_range_are_public() {
        for ip in [
            Ipv4Addr::new(100, 63, 255, 255),
            Ipv4Addr::new(100, 128, 0, 0),
            Ipv4Addr::new(209, 35, 91, 246),
            Ipv4Addr::new(8, 8, 8, 8),
        ] {
            assert!(is_public_v4(ip), "{ip} should be public");
        }
    }
}
