//! Who wants which port open on the router.
//!
//! Three things in coilbox need ports, and they overlap. A hosting form asks for
//! them to find out whether players can get in, a direct room listens on one and
//! plays on another, and a battle hosted on a lobby server plays on one. Each
//! port here is opened once, remembers who wants it, and is closed when the last
//! of them lets go. So a form can be opened beside a running battle, and be
//! refused, without the battle losing its port (issue #6765).

use std::future::Future;

use serde::{Deserialize, Serialize};

use crate::portmap::{self, Mapped, Open, PortRequest, Refused, Transport};
use crate::reachability::{self, Opened, Ports, Reachability};
use crate::stun;

/// Something that wants ports open.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Owner {
    /// A hosting form that has not hosted yet, by its own id. One can still be
    /// hosting after it was closed, while another is open.
    Form(String),
    /// The direct room this client runs.
    Room,
    /// The battle this client hosts on a lobby server.
    Battle,
    /// The game still running from a battle that another has taken the place of,
    /// or from a room that has been stopped.
    Game,
}

/// What becomes of the ports an owner had when a form hands it new ones.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Previous {
    /// Nothing uses them any more.
    Close,
    /// The game of the last battle is still running on them.
    KeepForGame,
    /// They stay the owner's too, for when it is not known what hosting came to.
    Keep,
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
    /// The forms that are hosting right now, and what each will hand its ports
    /// to. A window that reloads meanwhile finds out here.
    hosting: Vec<(String, Owner)>,
}

impl Leases {
    pub fn is_empty(&self) -> bool {
        self.held.is_empty()
    }

    pub fn has_any(&self, owner: &Owner) -> bool {
        self.held.iter().any(|lease| lease.owners.contains(owner))
    }

    /// What `owner` was told about its ports, or `None` when it has none open.
    pub fn report(&self, owner: &Owner) -> Option<Reachability> {
        self.has_any(owner).then(|| self.report_of(owner)).flatten()
    }

    /// The last report `owner` was given, whatever it holds now.
    fn report_of(&self, owner: &Owner) -> Option<Reachability> {
        self.reports
            .iter()
            .find(|(o, _)| o == owner)
            .map(|(_, report)| report.clone())
    }

    /// Open every port in `wanted` for one hosting form, or none of them, in place
    /// of the ones it had.
    ///
    /// Only ever touches that form's own ports. One that a room or a battle
    /// already has open is shared rather than opened again, and stays theirs
    /// whatever the router says to the form.
    pub async fn open(&mut self, form: &str, wanted: Vec<PortRequest>) -> Reachability {
        self.open_with(
            form,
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
        form: &str,
        wanted: Vec<PortRequest>,
        ask: impl FnOnce(Vec<PortRequest>) -> A,
        look: impl FnOnce(Option<u16>) -> S,
    ) -> Reachability
    where
        A: Future<Output = Result<Open, Refused>>,
        S: Future<Output = Option<stun::Reflexive>>,
    {
        let form = Owner::Form(form.to_string());
        self.let_go(&form, |lease| !lease.is_one_of(&wanted)).await;

        // A port that is open already is asked for again, because a router that
        // has restarted since has forgotten it.
        let mut problem = None;
        for lease in self.held.iter().filter(|l| l.is_one_of(&wanted)) {
            if let Err(e) = lease.ports.renew().await {
                problem = Some(e.said());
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
            let mut by = None;
            for lease in self.held.iter_mut().filter(|l| l.is_one_of(&wanted)) {
                if !lease.owners.contains(&form) {
                    lease.owners.push(form.clone());
                }
                if let Some(now) = lease.ports.now().await {
                    lease.mapped = now.mapped;
                    by.get_or_insert((now.method, now.router_ip));
                }
                mine.push(lease.mapped.clone());
            }
            if let Some((method, router_ip)) = by {
                opened = Some(Opened {
                    method,
                    router_ip,
                    ports: mine,
                });
            }
        } else {
            // All of them or none, so a refusal leaves the form with nothing.
            self.let_go(&form, |_| true).await;
        }

        let report = reachability::describe(opened, &wanted, reflexive, problem);
        self.remember(form, report.clone());
        report
    }

    /// The form has hosted, so its ports are now `to`'s, open throughout.
    ///
    /// They take the place of the ones `to` had, because there is one room and
    /// one hosted battle at a time. `previous` says what becomes of those.
    pub async fn hand_over(&mut self, form: &str, to: Owner, previous: Previous) {
        self.set_hosting(form, None);
        let form = Owner::Form(form.to_string());
        if previous != Previous::Keep {
            for lease in self.held.iter_mut().filter(|l| l.owners.contains(&to)) {
                lease.owners.retain(|o| *o != to);
                if previous == Previous::KeepForGame && !lease.owners.contains(&Owner::Game) {
                    lease.owners.push(Owner::Game);
                }
            }
        }
        for lease in self.held.iter_mut().filter(|l| l.owners.contains(&form)) {
            lease.owners.retain(|o| *o != form && *o != to);
            lease.owners.push(to.clone());
        }
        let report = self.report_of(&form);
        self.forget_report(&form);
        if let Some(report) = report {
            self.remember(to, report);
        }
        self.close_unwanted().await;
    }

    /// `form` has started hosting, or with `None` has stopped without.
    pub fn set_hosting(&mut self, form: &str, to: Option<Owner>) {
        self.hosting.retain(|(f, _)| f != form);
        if let Some(to) = to {
            self.hosting.push((form.to_string(), to));
        }
    }

    /// The forms that are hosting, after closing the ports of every other form.
    /// For a window that has loaded again, whose forms are all gone.
    pub async fn hosting_after_reload(&mut self) -> Vec<(String, Owner)> {
        let hosting = self.hosting.clone();
        let gone = |owner: &Owner| matches!(owner, Owner::Form(id) if !hosting.iter().any(|(f, _)| f == id));
        for lease in &mut self.held {
            lease.owners.retain(|owner| !gone(owner));
        }
        self.reports.retain(|(owner, _)| !gone(owner));
        self.close_unwanted().await;
        hosting
    }

    /// `owner` needs its ports no longer. Says whether it had any.
    pub async fn release(&mut self, owner: &Owner) -> bool {
        if let Owner::Form(id) = owner {
            self.set_hosting(id, None);
        }
        self.forget_report(owner);
        self.let_go(owner, |_| true).await
    }

    /// The room has stopped, so its ports close. With its game still `playing`
    /// the game's port is passed on to [`Owner::Game`], because the players come
    /// in through it. Nobody can join the room any more, so its own port closes.
    pub async fn room_stopped(&mut self, playing: bool) {
        if playing {
            for lease in &mut self.held {
                if lease.owners.contains(&Owner::Room)
                    && lease.mapped.transport == Transport::Udp
                    && !lease.owners.contains(&Owner::Game)
                {
                    lease.owners.push(Owner::Game);
                }
            }
        }
        self.release(&Owner::Room).await;
    }

    /// Close every port, whoever wants it.
    pub async fn release_all(&mut self) {
        self.reports.clear();
        for lease in self.held.drain(..) {
            lease.ports.release().await;
        }
    }

    /// Take `owner` off the ports `from` picks. Says whether it was on any.
    async fn let_go(&mut self, owner: &Owner, from: impl Fn(&Lease) -> bool) -> bool {
        let mut had = false;
        for lease in &mut self.held {
            if lease.owners.contains(owner) && from(lease) {
                lease.owners.retain(|o| o != owner);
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
        self.forget_report(&owner);
        self.reports.push((owner, report));
    }

    fn forget_report(&mut self, owner: &Owner) {
        self.reports.retain(|(o, _)| o != owner);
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
                owners: vec![owner.clone()],
            });
        }
        (leases, slots)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::portmap::stand_in::Router;
    use crate::portmap::Transport::{Tcp, Udp};

    fn port(port: u16, transport: Transport) -> PortRequest {
        PortRequest {
            port,
            transport,
            description: "Coilbox".to_string(),
            outside: None,
        }
    }
    fn room() -> Vec<PortRequest> {
        vec![port(8200, Tcp), port(8452, Udp)]
    }
    fn game(number: u16) -> Vec<PortRequest> {
        vec![port(number, Udp)]
    }

    const FORM: &str = "a form";
    fn form() -> Owner {
        Owner::Form(FORM.to_string())
    }

    /// Ask the stand-in router for a form's ports, with nobody on the internet
    /// to say what they look like from there.
    async fn ask(leases: &mut Leases, router: &Router, wanted: Vec<PortRequest>) -> Reachability {
        ask_from(FORM, leases, router, wanted).await
    }
    async fn ask_from(
        form: &str,
        leases: &mut Leases,
        router: &Router,
        wanted: Vec<PortRequest>,
    ) -> Reachability {
        leases
            .open_with(
                form,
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
        leases.hand_over(FORM, Owner::Battle, Previous::Close).await;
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
        leases.release(&form()).await;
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
        assert!(leases.release(&form()).await);
        assert_eq!(router.now_open(), Vec::<String>::new());
        assert!(leases.is_empty());
    }

    #[tokio::test]
    async fn a_battle_that_ended_leaves_nothing_for_a_form_to_keep() {
        let router = Router::start().await;
        let mut leases = hosting(&router).await;
        assert!(leases.release(&Owner::Battle).await);
        ask(&mut leases, &router, game(8500)).await;
        leases.release(&form()).await;
        assert_eq!(router.now_open(), Vec::<String>::new());
    }

    #[tokio::test]
    async fn hosting_never_closes_the_port_in_between() {
        let router = Router::start().await;
        let mut leases = hosting(&router).await;
        assert_eq!(router.now_open(), ["UDP 8452"]);
        assert_eq!(router.closed(), Vec::<String>::new());
        assert!(leases.report(&Owner::Battle).is_some());
        assert!(leases.report(&form()).is_none());
        // The form goes away after it has hosted.
        leases.release(&form()).await;
        assert_eq!(router.now_open(), ["UDP 8452"]);
    }

    /// Issue #7091: stopping the room used to close the battle's port too.
    #[tokio::test]
    async fn a_port_two_owners_want_closes_with_the_last_of_them() {
        let router = Router::start().await;
        let mut leases = Leases::default();
        ask(&mut leases, &router, room()).await;
        leases.hand_over(FORM, Owner::Room, Previous::Close).await;
        let report = ask(&mut leases, &router, game(8452)).await;
        assert_eq!(report.ports.len(), 1, "the form is told about its own port");
        leases.hand_over(FORM, Owner::Battle, Previous::Close).await;

        leases.release(&Owner::Room).await;
        assert_eq!(router.now_open(), ["UDP 8452"]);
        assert_eq!(router.closed(), ["TCP 8200"]);
        leases.release(&Owner::Battle).await;
        assert_eq!(router.now_open(), Vec::<String>::new());
    }

    /// A room whose ports a form opened.
    async fn in_a_room(router: &Router) -> Leases {
        let mut leases = Leases::default();
        ask(&mut leases, router, room()).await;
        leases.hand_over(FORM, Owner::Room, Previous::Close).await;
        leases
    }

    /// Issue #7097: the players of the game come in through its port.
    #[tokio::test]
    async fn a_room_stopped_during_its_game_keeps_the_games_port_until_it_ends() {
        let router = Router::start().await;
        let mut leases = in_a_room(&router).await;
        leases.room_stopped(true).await;
        assert_eq!(router.now_open(), ["UDP 8452"]);
        assert!(leases.has_any(&Owner::Game));
        // Stopped twice, the second time after the game was thought to be over.
        leases.room_stopped(false).await;
        assert_eq!(router.now_open(), ["UDP 8452"]);
        assert!(leases.release(&Owner::Game).await);
        assert_eq!(router.now_open(), Vec::<String>::new());
        assert_eq!(router.closed(), ["TCP 8200", "UDP 8452"]);
    }

    #[tokio::test]
    async fn a_room_stopped_with_no_game_running_leaves_nothing_open() {
        let router = Router::start().await;
        let mut leases = in_a_room(&router).await;
        leases.room_stopped(false).await;
        assert_eq!(router.now_open(), Vec::<String>::new());
    }

    /// The next room plays on the same port, so the end of the last one's game
    /// must not close it.
    #[tokio::test]
    async fn the_next_room_shares_the_port_of_the_last_ones_game() {
        let router = Router::start().await;
        let mut leases = in_a_room(&router).await;
        leases.room_stopped(true).await;
        ask(&mut leases, &router, room()).await;
        leases.hand_over(FORM, Owner::Room, Previous::Close).await;
        leases.release(&Owner::Game).await;
        assert_eq!(router.now_open(), ["TCP 8200", "UDP 8452"]);
        leases.room_stopped(false).await;
        assert_eq!(router.now_open(), Vec::<String>::new());
    }

    /// Nothing says the game has ended, so its port is left for quitting.
    #[tokio::test]
    async fn quitting_closes_the_port_of_a_stopped_rooms_game() {
        let router = Router::start().await;
        let mut leases = in_a_room(&router).await;
        leases.room_stopped(true).await;
        leases.release_all().await;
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
        leases.hand_over(FORM, Owner::Room, Previous::Close).await;
        assert!(leases.report(&Owner::Room).is_none());
        leases.release(&Owner::Battle).await;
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
        assert!(leases.report(&Owner::Battle).is_some());
    }

    /// The next battle's ports replace the last one's.
    #[tokio::test]
    async fn hosting_again_closes_the_last_battles_port() {
        let router = Router::start().await;
        let mut leases = hosting(&router).await;
        ask(&mut leases, &router, game(8500)).await;
        leases.hand_over(FORM, Owner::Battle, Previous::Close).await;
        assert_eq!(router.now_open(), ["UDP 8500"]);
        // A relayed battle asks for none.
        leases.hand_over(FORM, Owner::Battle, Previous::Close).await;
        assert_eq!(router.now_open(), Vec::<String>::new());
    }

    /// The last battle was left while its game ran, and its players are still
    /// coming in through the old port.
    #[tokio::test]
    async fn hosting_again_keeps_the_port_of_a_game_still_running() {
        let router = Router::start().await;
        let mut leases = hosting(&router).await;
        ask(&mut leases, &router, game(8500)).await;
        leases
            .hand_over(FORM, Owner::Battle, Previous::KeepForGame)
            .await;
        assert_eq!(router.now_open(), ["UDP 8452", "UDP 8500"]);
        // An Open Annihilation battle hands over no ports of its own.
        leases
            .hand_over(FORM, Owner::Battle, Previous::KeepForGame)
            .await;
        assert_eq!(router.closed(), Vec::<String>::new());
        leases.release(&Owner::Battle).await;
        assert_eq!(router.now_open(), ["UDP 8452", "UDP 8500"]);
        leases.release(&Owner::Game).await;
        assert_eq!(router.now_open(), Vec::<String>::new());
    }

    /// The first form was closed while it was hosting.
    #[tokio::test]
    async fn a_second_form_leaves_the_first_ones_port_alone() {
        let router = Router::start().await;
        let mut leases = Leases::default();
        ask_from("first", &mut leases, &router, game(8452)).await;
        leases.set_hosting("first", Some(Owner::Battle));
        ask_from("second", &mut leases, &router, game(8500)).await;
        assert_eq!(router.now_open(), ["UDP 8452", "UDP 8500"]);
        leases
            .hand_over("first", Owner::Battle, Previous::Close)
            .await;
        leases.release(&Owner::Form("second".to_string())).await;
        assert_eq!(router.now_open(), ["UDP 8452"]);
        assert_eq!(router.closed(), ["UDP 8500"]);
    }

    #[tokio::test]
    async fn a_reload_closes_the_forms_that_were_not_hosting() {
        let router = Router::start().await;
        let mut leases = Leases::default();
        ask_from("hosting", &mut leases, &router, game(8452)).await;
        leases.set_hosting("hosting", Some(Owner::Battle));
        ask_from("open", &mut leases, &router, game(8500)).await;
        ask_from("failed", &mut leases, &router, game(8600)).await;
        leases.set_hosting("failed", Some(Owner::Battle));
        leases.set_hosting("failed", None);

        let hosting = leases.hosting_after_reload().await;
        assert_eq!(hosting, [("hosting".to_string(), Owner::Battle)]);
        assert_eq!(router.now_open(), ["UDP 8452"]);
        leases
            .hand_over("hosting", Owner::Battle, Previous::Keep)
            .await;
        assert_eq!(router.closed().len(), 2);
        assert!(leases.report(&Owner::Battle).is_some());
        assert!(leases.hosting_after_reload().await.is_empty());
    }

    /// Whether the battle opened is not known after a reload, so the ports of the
    /// one before are not given up for it.
    #[tokio::test]
    async fn ports_can_join_the_ones_a_battle_has() {
        let router = Router::start().await;
        let mut leases = hosting(&router).await;
        ask(&mut leases, &router, game(8500)).await;
        leases.hand_over(FORM, Owner::Battle, Previous::Keep).await;
        assert_eq!(router.now_open(), ["UDP 8452", "UDP 8500"]);
        leases.release(&Owner::Battle).await;
        assert_eq!(router.now_open(), Vec::<String>::new());
    }

    /// Every port is renewed, whoever wants it, and a refusal of one does not
    /// stop the rest (issue #7053).
    #[tokio::test]
    async fn a_port_the_router_will_not_renew_leaves_the_others_renewed() {
        let router = Router::start().await;
        let mut leases = Leases::default();
        ask(&mut leases, &router, room()).await;
        leases.hand_over(FORM, Owner::Room, Previous::Close).await;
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
