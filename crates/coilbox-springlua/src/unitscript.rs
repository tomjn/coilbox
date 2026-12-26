//! Run a Recoil unit script for a fixed number of frames and report the pose
//! its pieces are in on each one.
//!
//! A unit script is not config: it returns nothing, calls `piece(...)` at the
//! top level and expects the engine to call it back later, from threads that
//! `Sleep`. So it cannot be evaluated and read off the way [`SpringLua`] reads
//! a `mapinfo.lua`. It has to be driven a frame at a time, with a scheduler
//! resuming its threads and an animation tick moving its pieces between them.
//!
//! That is what this module is. It shares the crate's Lua VM (mlua, Lua 5.1)
//! and nothing else: its own sandbox, its own globals, its own instruction cap.
//! It lives here rather than in a sibling crate because mlua is vendored once
//! and one place to keep the Lua version honest is worth more than the tidier
//! boundary.
//!
//! Where the pieces are and how they move is not here. That lives in
//! [`coilbox_unitpose`], because a compiled `.cob` animates the same model the
//! same way and the two runtimes agreeing is the whole point of a preview.
//!
//! What it is for: previewing a unit's own script in the builder's viewport.
//! It is not the engine and does not try to be. It moves pieces, hides them and
//! runs threads. Weapons, world state, terrain, damage and sound are absent, and
//! anything a script asks for that is not here is reported rather than faked.
//!
//! [`SpringLua`]: crate::SpringLua

use std::cell::{Cell, RefCell};
use std::collections::{BTreeSet, HashMap};
use std::rc::Rc;

use mlua::chunk::ChunkMode;
use mlua::thread::ThreadStatus;
use mlua::{FromLuaMulti, Function, Lua, LuaSerdeExt, MultiValue, Table, Thread, Value};
use serde::Serialize;

use crate::limits::{self, Copied, Limits};
use coilbox_unitpose::{axis_index, unitvalue, Model, Wait, TICK_MS};
pub use coilbox_unitpose::{EngineAction, Rest, ScriptEvent, Timeline, FPS, MAX_FRAMES};

/// Instructions one frame may execute before the run is abandoned.
///
/// Refilled at the start of each frame, so this is a per-frame budget rather
/// than a budget for the whole run: a script that loops without sleeping is
/// caught on the frame it does it, and a long run of well behaved frames is
/// never punished for its length. Generous enough that no plausible per-frame
/// script work comes close.
const FRAME_INSTRUCTIONS: i64 = 2_000_000;

/// Most threads that may exist at once. A script that starts a thread per frame
/// is a bug, and without a ceiling it is a hang.
const MAX_THREADS: usize = 256;

/// The frame the run is on, which the preview counts itself.
const GAME_FRAME: i32 = 134;

/// What one call-in that returns a piece answered.
///
/// Separate from [`Timeline`] because it is a different question. A timeline
/// says what a script did to the model. This says what a script told us about
/// it, which is a stronger thing: `QueryNanoPiece` returning `nano2` is the
/// script naming that piece's job rather than us inferring it from motion.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    /// Key in the script's `script` table, such as `QueryNanoPiece`.
    pub callin: String,
    /// The pieces it named, in call order and with repeats kept.
    ///
    /// Called more than once because a builder with several nozzles cycles
    /// them, so one call sees one of them. Order is kept because it is the
    /// cycle: the caller decides whether to care.
    pub pieces: Vec<String>,
    /// Why it named nothing. A script with no such call-in, one that threw, or
    /// one that answered with something that is not a piece of this unit.
    pub note: Option<String>,
}

/// Every probe of one script, plus whatever went wrong before any ran.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Probes {
    /// The unit's piece names, so a caller can check they are what it expected.
    pub pieces: Vec<String>,
    pub probes: Vec<Probe>,
    /// The script's own function names, empty when it could not be loaded at
    /// all. A caller working out how many weapons a unit has, with no unit
    /// definition to read it from, counts the numbered weapon functions here.
    pub functions: Vec<String>,
    /// Set when the script could not be loaded at all, in which case `probes`
    /// is empty. A script that loaded and then answered badly reports that on
    /// the probe itself instead.
    pub error: Option<String>,
}

/// A signal mask: a number to match bit by bit, or any other Lua value to match
/// by identity.
///
/// The engine takes either. Its `Signal` matches two numbers on a shared bit and
/// compares anything else with `==`, and its `SetSignalMask` stores whatever it
/// is given without looking at it. Games use both. flove hands each of its
/// shared animation libraries a fresh empty table, so one unit's walk cycle
/// cannot signal another's.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mask {
    Bits(u32),
    /// Anything that is not a number, by identity. Lua 5.1 keeps one copy of
    /// each string, so two equal strings are one pointer here, which is the
    /// `==` the engine would have done. Nil and the two booleans have no
    /// pointer of their own, so they take low numbers no real address can be.
    Other(usize),
}

impl Default for Mask {
    fn default() -> Self {
        Mask::Bits(0)
    }
}

impl Mask {
    fn of(value: &Value) -> Self {
        match value {
            Value::Integer(number) => Mask::Bits(*number as u32),
            Value::Number(number) => Mask::Bits(*number as u32),
            Value::Nil => Mask::Other(0),
            Value::Boolean(flag) => Mask::Other(1 + usize::from(*flag)),
            other => Mask::Other(other.to_pointer() as usize),
        }
    }

    /// Whether a thread carrying this mask dies when `signal` is raised. Two
    /// numbers need only share a bit. Anything else has to be the same thing.
    fn hit_by(self, signal: Mask) -> bool {
        match (self, signal) {
            (Mask::Bits(mine), Mask::Bits(signal)) => mine & signal != 0,
            (mine, signal) => mine == signal,
        }
    }
}

/// A rules parameter's value.
///
/// The engine keeps numbers and strings, and turns a string that is really a
/// number into one, so a script that stores `"4"` and adds to what it reads back
/// gets four rather than a type error.
#[derive(Debug, Clone)]
enum RuleValue {
    Number(f64),
    Text(String),
}

impl RuleValue {
    fn of(value: &Value) -> Self {
        match value {
            // The engine keeps a rules param number as a float, so this rounds
            // it through f32 the same way SetRulesParam does.
            Value::Integer(number) => RuleValue::Number(f64::from(*number as f32)),
            Value::Number(number) => RuleValue::Number(f64::from(*number as f32)),
            Value::Boolean(flag) => RuleValue::Number(f64::from(u8::from(*flag))),
            Value::String(text) => {
                let text = text.to_string_lossy();
                match text.parse::<f64>() {
                    Ok(number) => RuleValue::Number(number),
                    Err(_) => RuleValue::Text(text),
                }
            }
            // The engine takes a number, a string or a boolean and nothing else.
            _ => RuleValue::Number(0.0),
        }
    }

    fn to_value(&self, lua: &Lua) -> mlua::Result<Value> {
        match self {
            RuleValue::Number(number) => Ok(Value::Number(*number)),
            RuleValue::Text(text) => Ok(Value::String(lua.create_string(text)?)),
        }
    }
}

/// Set a rules parameter, and count its text as something the script has us
/// keep.
fn keep_rule(
    limits: &Limits,
    rules: &mut HashMap<String, RuleValue>,
    name: String,
    value: RuleValue,
) -> mlua::Result<()> {
    let size = |value: &RuleValue| match value {
        RuleValue::Number(_) => name.len(),
        RuleValue::Text(text) => name.len() + text.len(),
    };
    if let Some(old) = rules.get(&name) {
        limits.drop_kept(size(old));
    }
    limits.keep(size(&value))?;
    rules.insert(name, value);
    Ok(())
}

/// Everything the Lua-facing functions read or write. Shared with them through
/// an `Rc<RefCell<_>>`, so every borrow is short and none is held across a call
/// back into Lua.
///
/// The model is the shared one. What is here beside it is the part only a Lua
/// script has: coroutines it asked to start, and the signals it raised, both of
/// which the scheduler takes up after the call that made them returns.
#[derive(Debug, Default)]
struct Sim {
    model: Model,
    /// What the script may still use, which counts what is kept here too.
    limits: Rc<Limits>,
    /// Threads a running thread asked for, with the signal mask each is born
    /// with. Started as soon as the thread that asked yields.
    spawned: Vec<(Thread, Vec<Value>, Mask)>,
    /// The mask of the thread running now, as it stands at this moment. A
    /// thread started with `StartThread` is born carrying it, as the unit
    /// script framework hands it on, so a later `Signal` reaches the child too.
    current_mask: Mask,
    /// The thread the scheduler resumed last. A `StartThread` from any other
    /// is from a coroutine the script runs itself, which cannot hand the
    /// scheduler anything.
    driving: Option<Thread>,
    /// Signal masks the running thread raised while it was running.
    signalled: Vec<Mask>,
    /// The mask the running thread set for itself, if it did.
    mask: Option<Mask>,
    /// The frame being run, for a script that asks what time it is.
    frame: u32,
    /// What the script has told the engine about its unit, by the numbered id
    /// it told it under.
    ///
    /// A script sets a value and reads it back a moment later, and a preview
    /// that always answered zero would tell it nothing it said had happened.
    /// A factory does exactly that: it asks for its yard to open and then waits
    /// for the yard to be open, which never comes and never ends.
    values: HashMap<i32, i32>,
    /// Every unit value id the script has asked for, in the order it first asked
    /// and with the same exclusions the compiled runtime applies, so a caller
    /// offering controls for a script's unit values gets the same list either
    /// runtime produced it from.
    asked: Vec<coilbox_unitpose::AskedValue>,
    /// Rules parameters the script set, which it reads back for the same reason
    /// it reads back a unit value. The engine keeps a unit's on the unit and the
    /// game's on the game, so one name used for both is two values here too.
    unit_rules: HashMap<String, RuleValue>,
    team_rules: HashMap<String, RuleValue>,
    game_rules: HashMap<String, RuleValue>,
    /// How many lines the script has printed, so a script printing every frame
    /// does not bury everything else the run has to say.
    printed: usize,
    /// The scene the latest event brought, for a script asking where something
    /// is. Kept until the next event brings another.
    world: Option<coilbox_unitpose::World>,
}

/// One of the script's threads: a call-in the preview fired, or something a
/// `StartThread` started.
struct Runner {
    thread: Thread,
    /// Arguments for the first resume, taken when it happens.
    args: Vec<Value>,
    state: State,
    /// The mask set with `SetSignalMask`, which is what `Signal` kills by.
    mask: Mask,
    /// What started it, so an error can say which call-in was to blame.
    origin: String,
    /// When it last slept or began to wait, counted over the whole run, which
    /// decides the order the framework wakes it in.
    parked: u64,
}

/// Why a thread stopped running before it waited or finished.
enum Stop {
    /// Its own Lua threw.
    Lua(mlua::Error),
    /// The scheduler could not carry on with it, already put into words.
    Run(String),
}

enum State {
    /// Resume as soon as the scheduler gets to it.
    Ready,
    /// Resume once the frame counter reaches this.
    Sleeping(u32),
    /// Resume once this piece's animation on this axis finishes.
    Waiting {
        piece: usize,
        axis: usize,
        kind: Wait,
    },
    /// On the stack: resumed, or waiting for a thread it started to wait.
    Running,
    Dead,
}

/// Run `script` for `frames` frames, firing `events` as they come due, and
/// report the pose of every piece on every frame.
///
/// `pieces` is the unit's piece names: what `piece("name")` resolves against,
/// and the order the timeline's numbers are laid out in. A script naming a
/// piece the unit does not have fails here, exactly as it fails at load in the
/// engine, and says which name.
///
/// `values` seeds the unit value store before the first frame runs, so a
/// script asking what its own health is sees what the caller put there. A
/// script's own `SetUnitValue` still overrides it, as it would in the engine:
/// the seed only fills in what nobody has said yet.
///
/// Never returns an error. A script that will not compile, names a missing
/// piece, throws, or loops without sleeping comes back as a [`Timeline`] with
/// `error` set and whatever frames it managed. Failing is an outcome of running
/// a script, not a failure to run one.
pub fn run(
    script: &str,
    name: &str,
    unit: &Unit,
    events: &[ScriptEvent],
    frames: u32,
    values: &HashMap<i32, i32>,
) -> Timeline {
    match Run::start(script, name, unit, values) {
        Ok(mut run) => run.play(events, frames.min(MAX_FRAMES)),
        Err(error) => Timeline::failed(unit.pieces, error),
    }
}

/// Everything the preview knows about the unit a script is running on.
///
/// One thing rather than four arguments because they are one thing: what the
/// game said this unit is. Each was added when a script that read it stopped
/// without it, and the next one will be too.
pub struct Unit<'a> {
    /// The piece names, which is what `piece("name")` resolves against and the
    /// order the timeline's numbers are laid out in.
    pub pieces: &'a [String],
    /// The unit's own definition, for a script that reads one.
    pub def: Option<&'a serde_json::Value>,
    /// The library files the script pulls in, by the name it asks for.
    pub includes: &'a HashMap<String, String>,
    /// Where the pieces sit, for a script that asks where one of them is.
    pub rest: &'a [Rest],
}

impl<'a> Unit<'a> {
    /// A unit that is only its pieces, which is what a preview of a script on
    /// its own knows.
    pub fn new(pieces: &'a [String]) -> Self {
        // A borrow of an empty map, so the common case allocates nothing.
        static NONE: std::sync::OnceLock<HashMap<String, String>> = std::sync::OnceLock::new();
        Self {
            pieces,
            def: None,
            includes: NONE.get_or_init(HashMap::new),
            rest: &[],
        }
    }
}

/// How many times each probe calls its call-in.
///
/// Enough to walk a cycle of nozzles round and back. A builder with more emit
/// points than this reports the first sixteen rather than all of them, which is
/// a worse answer than the whole cycle and a much better one than one piece.
const PROBE_CALLS: usize = 16;

/// Ask a script which pieces it names, by calling the call-ins that return one.
///
/// This is not a run. Nothing is animated and no frames pass: each call-in is
/// called directly and its return value read, because these are the call-ins
/// the engine itself calls for an answer rather than for an effect.
///
/// That is also why they are safe to call this way. `QueryNanoPiece` is
/// commented out of `thread_wrap` in the unit script framework, so it may not
/// wait for anything and has to answer immediately, and the same holds for
/// `QueryWeapon` and `AimFromWeapon`. A call-in that blocks would hang here,
/// which is what the instruction budget is for.
///
/// Never returns an error. A script that will not load comes back with `error`
/// set, and one that loads but answers badly says so on the probe itself.
pub fn probe(script: &str, name: &str, unit: &Unit, callins: &[String]) -> Probes {
    let mut run = match Run::start(script, name, unit, &HashMap::new()) {
        Ok(run) => run,
        Err(error) => {
            return Probes {
                pieces: unit.pieces.to_vec(),
                probes: Vec::new(),
                functions: Vec::new(),
                error: Some(error),
            }
        }
    };
    let functions = run.functions.clone();
    Probes {
        pieces: unit.pieces.to_vec(),
        probes: callins.iter().map(|callin| run.probe(callin)).collect(),
        functions,
        error: None,
    }
}

struct Run {
    lua: Lua,
    sim: Rc<RefCell<Sim>>,
    /// What the script may still use. The VM's hook counts down the
    /// instructions left in this frame.
    limits: Rc<Limits>,
    /// Set when something has gone wrong with the run itself rather than with
    /// one of its threads, which is the difference between stopping and
    /// carrying on. Reaching a limit is the other way a run stops.
    fatal: bool,
    /// Main-script source lines the VM's hook has seen executed, 1-indexed.
    /// Sorted by construction, since it fills from a `BTreeSet`.
    lines_run: Rc<RefCell<BTreeSet<u32>>>,
    script: Table,
    /// The script's own function names, read off the `script` table once the
    /// chunk's top level has run and it has whatever it is going to define.
    functions: Vec<String>,
    runners: Vec<Runner>,
    /// How many times a thread has slept or begun to wait so far.
    parks: u64,
    frame: u32,
    /// The heading each weapon was last told to aim at, in radians to the right
    /// of the unit's front, by weapon number. The engine rocks the unit away
    /// from the direction of fire, and the preview's shot goes where the last
    /// aim pointed (`Weapon.cpp:606-608`).
    aim_headings: HashMap<u32, f64>,
}

impl Run {
    /// Build the VM, install the unit script API and execute the chunk's top
    /// level, which is where its `piece(...)` calls and `script.X` definitions
    /// happen.
    ///
    /// `values` seeds the unit value store before anything else runs, so a
    /// script reading its own unit sees what the caller supplied unless it has
    /// already set that id itself.
    fn start(
        script: &str,
        name: &str,
        unit: &Unit,
        values: &HashMap<i32, i32>,
    ) -> Result<Self, String> {
        let limits = Rc::new(Limits::new(
            FRAME_INSTRUCTIONS,
            "this frame ran too long: a thread is looping without a Sleep",
        ));
        let mut model = Model::new(unit.pieces);
        model.place(unit.rest);
        let sim = Rc::new(RefCell::new(Sim {
            model,
            limits: Rc::clone(&limits),
            values: values.clone(),
            ..Sim::default()
        }));
        let lines_run = Rc::new(RefCell::new(BTreeSet::new()));
        let lua = sandbox(&sim, &lines_run, name, unit.def, unit.includes)
            .map_err(|e| format!("could not build the Lua sandbox: {e}"))?;
        let table: Table = lua
            .globals()
            .get("script")
            .map_err(|e| format!("could not read the script table: {e}"))?;

        // The game's libraries load before any unit exists, so they get a
        // frame's instructions of their own rather than the script's.
        game::load_libraries(&lua, &sim)
            .map_err(|e| format!("could not load the game's libraries: {e}"))?;
        limits.refill();
        limits.check().map_err(|e| describe(&e))?;

        let ran = lua
            .load(script)
            .set_name(name)
            .set_mode(ChunkMode::Text)
            .exec();
        limits.result(ran).map_err(|e| describe(&e))?;

        // The keys the top level defined, which is what a caller offering
        // "call any function" has to run the script once to learn. Sorted
        // because a Lua table's own order is not one, and a caller listing
        // these wants the same order every time.
        let mut functions: Vec<String> = table
            .pairs::<String, Value>()
            .filter_map(Result::ok)
            .map(|(name, _)| name)
            .collect();
        functions.sort();

        Ok(Self {
            lua,
            sim,
            limits,
            fatal: false,
            lines_run,
            script: table,
            functions,
            runners: Vec::new(),
            parks: 0,
            aim_headings: HashMap::new(),
            frame: 0,
        })
    }

    /// Call one call-in repeatedly and collect the pieces it named.
    ///
    /// Each call gets a fresh instruction budget, so a script doing real work
    /// per call is not cut off part way by whatever the call before it spent.
    ///
    /// A call that throws stops the probe rather than being retried: the first
    /// failure says why, and fifteen more copies of it say nothing.
    ///
    /// `callin` may name a numbered weapon call-in such as `AimFromWeapon1`,
    /// in which case a script that defines the plain `AimFromWeapon` is asked
    /// that instead, with the weapon number as its argument, the same rule
    /// `start_callin` applies when a run fires the call-in for real.
    fn probe(&mut self, callin: &str) -> Probe {
        let (target, args) = match numbered_weapon_callin(callin) {
            Some((stem, weapon)) if self.has_plain(stem) => {
                (stem.to_string(), vec![Value::Number(f64::from(weapon))])
            }
            _ => (callin.to_string(), Vec::new()),
        };
        let Ok(Some(function)) = self.script.get::<Option<Function>>(target.as_str()) else {
            return Probe {
                callin: callin.to_string(),
                pieces: Vec::new(),
                note: Some(format!("This script has no {callin} call-in.")),
            };
        };

        let mut pieces = Vec::new();
        let mut note = None;
        for _ in 0..PROBE_CALLS {
            self.limits.refill();
            match self
                .call_now(function.clone(), args.clone(), &target)
                .and_then(|values| Option::<i64>::from_lua_multi(values, &self.lua))
            {
                Ok(Some(index)) => {
                    match piece_index(&self.sim.borrow(), index) {
                        Ok(at) => pieces.push(self.sim.borrow().model.pieces[at].name.clone()),
                        // A number that is not a piece of this unit. Worth
                        // saying rather than dropping: it is usually a script
                        // written against a model this one is not.
                        Err(error) => {
                            note = Some(error.to_string());
                            break;
                        }
                    }
                }
                Ok(None) => {
                    note = Some(format!("{callin} answered with nothing."));
                    break;
                }
                Err(error) => {
                    note = Some(describe(&error));
                    break;
                }
            }
        }

        Probe {
            callin: callin.to_string(),
            pieces,
            note,
        }
    }

    fn play(&mut self, events: &[ScriptEvent], frames: u32) -> Timeline {
        let names = self
            .sim
            .borrow()
            .model
            .pieces
            .iter()
            .map(|piece| piece.name.clone())
            .collect();
        let mut timeline = Timeline::new(names, frames as usize);

        for frame in 0..frames {
            self.frame = frame;
            if let Err(error) = self.step(events) {
                timeline.error = Some(error);
                break;
            }
            self.sim.borrow().model.sample(&mut timeline);
        }

        self.sim.borrow().model.finish(&mut timeline);
        timeline.asked = std::mem::take(&mut self.sim.borrow_mut().asked);
        timeline.functions = self.functions.clone();
        timeline.lines_run = self.lines_run.borrow().iter().copied().collect();
        timeline
    }

    /// One frame: tick the animations, wake what they finished, fire what is
    /// due, then run every thread that can run.
    ///
    /// Animations tick before threads run, so a `Turn` issued this frame first
    /// moves on the next one. That is the engine's order, and it is what makes
    /// a `Sleep` cost time rather than nothing.
    fn step(&mut self, events: &[ScriptEvent]) -> Result<(), String> {
        self.limits.refill();
        self.fatal = false;
        {
            let mut sim = self.sim.borrow_mut();
            sim.frame = self.frame;
            sim.model.tick();
        }
        self.wake_finished()?;
        self.fire_due(events)?;
        self.run_threads()?;
        // After every coroutine, as the engine moves its passengers once every
        // script has ticked (`rts/Game/Game.cpp:1796-1798`).
        self.sim.borrow_mut().model.after_frame();
        // A call-in asked for an answer only notes its error, so a limit one
        // reached is still to be told.
        self.limits.check().map_err(|e| describe(&e))
    }

    /// Resume every thread waiting on an animation that is no longer running.
    ///
    /// This frame's tick is the engine's animation pass of the frame before,
    /// which resumes each waiter as its animation finishes
    /// (`UnitScriptEngine.cpp:131-163`, `LuaUnitScript.cpp:931-944`,
    /// `unit_script.lua:265-280`). So they run now, ahead of this frame's
    /// call-ins and sleepers, and on the frame before as far as a `Sleep` or
    /// `Spring.GetGameFrame` can tell.
    fn wake_finished(&mut self) -> Result<(), String> {
        // In the order the engine finishes animations, by piece, then turns
        // before moves, then axis (`UnitScript.cpp:199-226,287-298`), and on
        // each one the last to wait first (`unit_script.lua:265-280`).
        let mut finished: Vec<_> = {
            let sim = self.sim.borrow();
            self.runners
                .iter()
                .enumerate()
                .filter_map(|(index, runner)| match runner.state {
                    // A spin started on the axis a thread was waiting to finish
                    // turning wakes it, because the spin removed the turn it
                    // was waiting on.
                    State::Waiting { piece, axis, kind }
                        if !sim.model.animating(piece, axis, kind) =>
                    {
                        let kind = u8::from(matches!(kind, Wait::Move));
                        Some((piece, kind, axis, std::cmp::Reverse(runner.parked), index))
                    }
                    _ => None,
                })
                .collect()
        };
        finished.sort_unstable();
        if finished.is_empty() {
            return Ok(());
        }
        let frame = self.frame;
        self.frame = frame.saturating_sub(1);
        self.sim.borrow_mut().frame = self.frame;
        let mut result = Ok(());
        for (.., index) in finished {
            // One resumed before it may have signalled it.
            if matches!(self.runners[index].state, State::Waiting { .. }) {
                result = self.resume(index);
                if result.is_err() {
                    break;
                }
            }
        }
        self.frame = frame;
        self.sim.borrow_mut().frame = frame;
        result
    }

    fn fire_due(&mut self, events: &[ScriptEvent]) -> Result<(), String> {
        let frame = self.frame;
        // Where this call's own queued runners start, so an engine event can
        // give them their first tick ahead of itself. See
        // `tick_queued_call_ins`.
        let start = self.runners.len();
        for event in events.iter().filter(|event| event.frame == frame) {
            // Before the call-in, and whether or not the script has one, so
            // the scene is right for every thread from this frame on.
            if let Some(world) = &event.world {
                self.sim.borrow_mut().world = Some(world.clone());
            }
            self.sim.borrow_mut().model.see(event);
            if let Some(action) = event.engine {
                self.tick_queued_call_ins(start)?;
                if action == EngineAction::Fire {
                    let weapon = event.args.first().copied().unwrap_or(1.0) as u32;
                    self.fire(weapon)?;
                } else {
                    self.engine(action)?;
                }
                continue;
            }
            let args = event.args.iter().map(|arg| Value::Number(*arg)).collect();
            if !self.start_callin(&event.callin, args)? && !event.ambient {
                self.sim
                    .borrow_mut()
                    .model
                    .note(format!("This script has no {} call-in.", event.callin));
            }
        }
        // A factory waiting for its script to set build stance, which is what
        // starts a build (`Factory.cpp:138-151`). Checked before the spraying
        // block below, so the frame the stance is seen is also the first frame
        // that sprays.
        let awaiting_build = self.sim.borrow().model.awaiting_build;
        if awaiting_build {
            // A call-in queued later in this same frame, such as `Activate`
            // listed after `factory-build`, needs its first tick before the
            // stance check below, the way the engine-action path above does.
            self.tick_queued_call_ins(start)?;
            let stance = self
                .sim
                .borrow()
                .values
                .get(&unitvalue::INBUILDSTANCE)
                .copied()
                .unwrap_or(0);
            if stance != 0 {
                {
                    let mut sim = self.sim.borrow_mut();
                    sim.model.awaiting_build = false;
                    sim.model.building = true;
                    sim.model.spraying = true;
                    sim.model.build_start(frame, events);
                }
                let queued_at = self.runners.len();
                self.start_callin("StartBuilding", Vec::new())?;
                self.tick_queued_call_ins(queued_at)?;
            }
        }
        // After the frame's call-ins and before its threads, because the engine
        // updates builders before scripts tick (`rts/Game/Game.cpp:1782-1798`).
        let spraying = self.sim.borrow().model.spraying;
        if spraying {
            self.tick_queued_call_ins(start)?;
            let wants = self.sim.borrow().model.nano.wants_answer();
            let answer = if wants {
                let piece = self.query_nano_piece();
                let count = self.sim.borrow().model.pieces.len();
                Some(usize::try_from(piece).ok().filter(|index| *index < count))
            } else {
                None
            };
            self.sim.borrow_mut().model.spray(frame, answer);
        }
        Ok(())
    }

    /// Start a runner for a call-in by name, with these arguments, exactly as
    /// an event naming it would. `false` when the script defines no such
    /// call-in, so a caller can decide what that means to it.
    ///
    /// `callin` may be a numbered weapon call-in such as `AimWeapon1`, the
    /// name every event carries. The gadget calls a weapon's plain call-in
    /// first, with the weapon number prepended to its own arguments, and only
    /// dispatches to the numbered name when the plain one is missing
    /// (`LuaGadgets/Gadgets/unit_script.lua:739-765`), the same rule
    /// `numbered_callin` applies for `FireWeapon` and `Shot`. The gadget
    /// decides this once for every stem, keyed on whether the script defines
    /// a plain `AimWeapon` or `AimShield`. Here it is decided per call-in
    /// instead.
    fn start_callin(&mut self, callin: &str, args: Vec<Value>) -> Result<bool, String> {
        if let Some(("AimWeapon", weapon)) = numbered_weapon_callin(callin) {
            if let Some(heading) = args.first().and_then(|arg| match arg {
                Value::Number(n) => Some(*n),
                Value::Integer(n) => Some(*n as f64),
                _ => None,
            }) {
                self.aim_headings.insert(weapon, heading);
            }
        }
        let (callin, args) = match numbered_weapon_callin(callin) {
            Some((stem, weapon)) => self.weapon_callin(stem, weapon, args),
            None => (callin.to_string(), args),
        };
        let function: Option<Function> = self.script.get(callin.as_str()).ok().flatten();
        let Some(function) = function else {
            return Ok(false);
        };
        let thread = self
            .lua
            .create_thread(function)
            .map_err(|e| format!("could not start {callin}: {e}"))?;
        self.add_runner(thread, args, callin.clone(), Mask::default())?;
        Ok(true)
    }

    /// What the engine does to the stand-in itself: the air transport arm's
    /// attach and detach (`rts/Sim/Units/CommandAI/MobileCAI.cpp:1451-1453,2090-2091`).
    ///
    /// `fire_due` gives every runner it has queued so far this frame its
    /// first tick, with `tick_queued_call_ins`, before calling this. That is
    /// what makes `BeginTransport` and `TransportDrop` have run before this
    /// acts, the way the engine's own call to each runs its first tick inline
    /// before the next call (`LuaUnitScript.cpp:787-790,975`).
    fn engine(&mut self, action: EngineAction) -> Result<(), String> {
        if matches!(action, EngineAction::NanoStart | EngineAction::NanoStop) {
            self.sim.borrow_mut().model.spraying = action == EngineAction::NanoStart;
            return Ok(());
        }
        if action == EngineAction::FactoryBuild {
            self.sim.borrow_mut().model.awaiting_build = true;
            return Ok(());
        }
        if action == EngineAction::FactoryFinish {
            let (building, awaiting_build) = {
                let sim = self.sim.borrow();
                (sim.model.building, sim.model.awaiting_build)
            };
            if building {
                self.sim.borrow_mut().model.building = false;
                self.sim.borrow_mut().model.spraying = false;
                let queued_at = self.runners.len();
                self.start_callin("StopBuilding", Vec::new())?;
                self.tick_queued_call_ins(queued_at)?;
            } else if awaiting_build {
                self.sim.borrow_mut().model.awaiting_build = false;
                self.sim.borrow_mut().model.note(
                    "The script never set INBUILDSTANCE, so the factory never started building, as in the engine (Factory.cpp:149). Switch on Build stance under Unit values to see it build anyway."
                        .to_string(),
                );
            }
            return Ok(());
        }
        let stand_in = self
            .sim
            .borrow()
            .world
            .as_ref()
            .and_then(|world| world.stand_in);
        let Some(stand_in) = stand_in else {
            self.sim.borrow_mut().model.note(
                "The scenario has the engine carry the stand-in, and there is no stand-in in the scene.".to_string(),
            );
            return Ok(());
        };
        // Asked before the borrow below, because answering runs Lua.
        let piece = (action == EngineAction::Attach).then(|| self.query_transport(stand_in.id));
        let mut guard = self.sim.borrow_mut();
        let sim = &mut *guard;
        let Some(piece) = piece else {
            sim.model
                .drop_unit(sim.frame, stand_in.id, sim.world.as_ref());
            return Ok(());
        };
        let at = if piece < 0 {
            None
        } else {
            let Some(at) = usize::try_from(piece)
                .ok()
                .filter(|index| *index < sim.model.pieces.len())
            else {
                sim.model.no_such_piece("QueryTransport", piece + 1);
                return Ok(());
            };
            Some(at)
        };
        sim.model
            .attach_unit(sim.frame, stand_in.id, at, sim.world.as_ref());
        Ok(())
    }

    /// Ask `QueryTransport` for the piece, straight away, as the engine's
    /// `RunQueryCallIn` does: the passenger's id in, a piece counted from one
    /// out, less one. A script with no `QueryTransport`, or one that fails or
    /// answers with no number, gets -1, the void
    /// (`rts/Sim/Units/Scripts/LuaUnitScript.cpp:505-519,535-550,794-797`).
    /// `fire_due` has already given `BeginTransport`'s queued runner its
    /// first tick when this frame has one, so this sees whatever it set.
    fn query_transport(&mut self, passenger: i32) -> i64 {
        let function: Option<Function> = self.script.get("QueryTransport").ok().flatten();
        let Some(function) = function else {
            self.sim.borrow_mut().model.note(
                "This script has no QueryTransport call-in, so the stand-in goes in the void, which is what the engine answers for it.".to_string(),
            );
            return -1;
        };
        match self
            .call_now(
                function,
                vec![Value::Number(f64::from(passenger))],
                "QueryTransport",
            )
            .and_then(|values| Option::<f64>::from_lua_multi(values, &self.lua))
        {
            Ok(Some(piece)) => piece as i64 - 1,
            Ok(None) => {
                self.sim.borrow_mut().model.note(
                    "QueryTransport answered with no piece, so the stand-in goes in the void, which is what the engine answers for it.".to_string(),
                );
                -1
            }
            Err(error) => {
                self.sim.borrow_mut().model.note(format!(
                    "QueryTransport failed, so the stand-in goes in the void, which is what the engine answers for it: {}",
                    describe(&error)
                ));
                -1
            }
        }
    }

    /// A weapon fires: `FireWeapon`, then `Shot`, then `QueryWeapon` for the
    /// muzzle, each call-in's first tick run inline
    /// (`Weapon.cpp:509-511,590-595`, `LuaUnitScript.cpp:878-883,1018`).
    fn fire(&mut self, weapon: u32) -> Result<(), String> {
        let queued_at = self.runners.len();
        let (callin, args) = self.numbered_callin("FireWeapon", weapon);
        self.start_callin(&callin, args)?;
        self.tick_queued_call_ins(queued_at)?;
        let queued_at = self.runners.len();
        let (callin, args) = self.numbered_callin("Shot", weapon);
        self.start_callin(&callin, args)?;
        self.tick_queued_call_ins(queued_at)?;
        let piece = self.weapon_piece(weapon);
        let mut sim = self.sim.borrow_mut();
        let frame = sim.frame;
        sim.model.shot(frame, weapon, piece);
        drop(sim);
        self.rock_unit(weapon)
    }

    /// After a shot the engine rocks the unit away from the direction of fire,
    /// if the script defines `RockUnit` (`Weapon.cpp:606-608`). The Lua call is
    /// handed the opposite of the shot in the unit's own space, as x and z
    /// (`LuaUnitScript.cpp:686-691`). The shot goes where the weapon last
    /// aimed, which is `(sin heading, cos heading)` for a heading counted from
    /// the front towards +x, so the rock is its negative. A weapon never told
    /// to aim fires straight ahead.
    fn rock_unit(&mut self, weapon: u32) -> Result<(), String> {
        let heading = self.aim_headings.get(&weapon).copied().unwrap_or(0.0);
        let queued_at = self.runners.len();
        let args = vec![Value::Number(-heading.sin()), Value::Number(-heading.cos())];
        self.start_callin("RockUnit", args)?;
        self.tick_queued_call_ins(queued_at)
    }

    /// What `QueryWeapon` names, or the `AimFromWeapon` piece when that names
    /// none of this unit's pieces (`Weapon.cpp:235-260`).
    fn weapon_piece(&mut self, weapon: u32) -> Option<usize> {
        let count = self.sim.borrow().model.pieces.len();
        let valid = |piece: i64| usize::try_from(piece).ok().filter(|index| *index < count);
        let (callin, args) = self.numbered_callin("QueryWeapon", weapon);
        valid(self.ask_piece(&callin, args)).or_else(|| {
            let (callin, args) = self.numbered_callin("AimFromWeapon", weapon);
            valid(self.ask_piece(&callin, args))
        })
    }

    /// The call-in a weapon's stem fires, with no arguments of its own beyond
    /// the weapon number: the plain name with the weapon number as its one
    /// argument when the script defines it, else the older `<Stem><n>` name
    /// with none.
    fn numbered_callin(&self, stem: &str, weapon: u32) -> (String, Vec<Value>) {
        self.weapon_callin(stem, weapon, Vec::new())
    }

    /// The call-in a weapon's stem fires, with `args` besides the weapon
    /// number: the plain name with the weapon number prepended to `args` when
    /// the script defines it, else the older `<Stem><n>` name with `args`
    /// unchanged. The gadget calls the plain name first, counting the weapon
    /// from one, and only builds a dispatcher over the numbered names when the
    /// plain one is missing and `AimWeapon1` exists
    /// (`LuaGadgets/Gadgets/unit_script.lua:739-765`). The gadget decides this
    /// once for every stem, keyed on `AimWeapon` or `AimShield`, where this
    /// function decides it per call-in.
    fn weapon_callin(&self, stem: &str, weapon: u32, args: Vec<Value>) -> (String, Vec<Value>) {
        if self.has_plain(stem) {
            let mut full = vec![Value::Number(f64::from(weapon))];
            full.extend(args);
            (stem.to_string(), full)
        } else {
            (format!("{stem}{weapon}"), args)
        }
    }

    /// Whether the script defines a call-in under this exact name, with no
    /// weapon number attached.
    fn has_plain(&self, stem: &str) -> bool {
        self.script
            .get::<Option<Function>>(stem)
            .ok()
            .flatten()
            .is_some()
    }

    /// Ask a call-in that answers with a piece, as `RunQueryCallIn` does: a
    /// piece counted from one out, less one, or -1 when it is missing, fails
    /// or answers nothing (`LuaUnitScript.cpp:505-519`).
    fn ask_piece(&mut self, callin: &str, args: Vec<Value>) -> i64 {
        let function: Option<Function> = self.script.get(callin).ok().flatten();
        let Some(function) = function else { return -1 };
        match self
            .call_now(function, args, callin)
            .and_then(|values| Option::<f64>::from_lua_multi(values, &self.lua))
        {
            Ok(Some(piece)) => piece as i64 - 1,
            Ok(None) => -1,
            Err(error) => {
                self.sim
                    .borrow_mut()
                    .model
                    .note(format!("{callin} failed: {}", describe(&error)));
                -1
            }
        }
    }

    /// Ask `QueryNanoPiece` straight away, as the engine's `RunQueryCallIn`
    /// does: a piece counted from one out, less one. A script with no
    /// `QueryNanoPiece`, or one that fails or answers with no number, gets -1,
    /// which names no piece (`rts/Sim/Units/Scripts/LuaUnitScript.cpp:505-519,836-840`).
    fn query_nano_piece(&mut self) -> i64 {
        let function: Option<Function> = self.script.get("QueryNanoPiece").ok().flatten();
        let Some(function) = function else {
            self.sim.borrow_mut().model.note(
                "This script has no QueryNanoPiece call-in, so no nano sprays, which is what the engine does.".to_string(),
            );
            return -1;
        };
        match self
            .call_now(function, Vec::new(), "QueryNanoPiece")
            .and_then(|values| Option::<f64>::from_lua_multi(values, &self.lua))
        {
            Ok(Some(piece)) => piece as i64 - 1,
            Ok(None) => {
                self.sim.borrow_mut().model.note(
                    "QueryNanoPiece answered with no piece, so no nano sprays from it.".to_string(),
                );
                -1
            }
            Err(error) => {
                self.sim.borrow_mut().model.note(format!(
                    "QueryNanoPiece failed, so no nano sprays from it: {}",
                    describe(&error)
                ));
                -1
            }
        }
    }

    fn add_runner(
        &mut self,
        thread: Thread,
        args: Vec<Value>,
        origin: String,
        mask: Mask,
    ) -> Result<(), String> {
        if self.runners.iter().filter(|r| !r.is_dead()).count() >= MAX_THREADS {
            // The ceiling is what stops a script that starts a thread per frame
            // from hanging, so carrying on past it is the hang it prevents.
            self.fatal = true;
            return Err(format!(
                "this script has more than {MAX_THREADS} threads running at once"
            ));
        }
        self.runners.push(Runner {
            thread,
            args,
            state: State::Ready,
            mask,
            origin,
            parked: 0,
        });
        Ok(())
    }

    /// Resume every ready thread, then anything they started or woke, until
    /// nothing is left that can run this frame.
    fn run_threads(&mut self) -> Result<(), String> {
        // A thread that yields ready again, on a wait that is already satisfied,
        // would spin here forever without a ceiling. Every pass has to make
        // progress or stop. Well clear of the thread ceiling, so a script that
        // trips both is told about the threads, which is the truer answer.
        for _ in 0..MAX_THREADS * 4 {
            let Some(index) = self.next_ready() else {
                return Ok(());
            };
            self.resume(index)?;
        }
        Err("this frame's threads never settled: one is waiting on itself".to_string())
    }

    /// The framework wakes the frame's sleepers before the engine makes the
    /// frame's call-ins (`Game.cpp:1777-1785`), the last to fall asleep first
    /// (`unit_script.lua:812-836`).
    fn next_ready(&self) -> Option<usize> {
        (0..self.runners.len())
            .filter(|&index| matches!(self.runners[index].state, State::Sleeping(frame) if frame <= self.frame))
            .max_by_key(|&index| self.runners[index].parked)
            .or_else(|| {
                self.runners
                    .iter()
                    .position(|runner| matches!(runner.state, State::Ready))
            })
    }

    /// Give a first tick to every call-in runner this frame's `fire_due` has
    /// queued so far, from `start` to wherever the runner list now ends, in
    /// the order they were queued, then leave them exactly as `run_threads`
    /// would find them next.
    ///
    /// The engine runs a call-in's first tick inline before moving on to the
    /// next thing on the same frame (`LuaUnitScript.cpp:787-790,975`), which is what
    /// makes `BeginTransport` run before `AttachUnit(QueryTransport(...))`
    /// and `TransportDrop` run before the landing detach
    /// (`MobileCAI.cpp:1451-1453,2090-2091`). Here `add_runner` only adds a
    /// runner to the list, so this ticks it early to match.
    ///
    /// `resume` runs a thread until it yields or finishes, and `read_yield`
    /// never answers `Ready`, so the later pass in `run_threads` only
    /// continues it.
    fn tick_queued_call_ins(&mut self, start: usize) -> Result<(), String> {
        let end = self.runners.len();
        for index in start..end {
            if matches!(self.runners[index].state, State::Ready) {
                self.resume(index)?;
            }
        }
        Ok(())
    }

    /// Resume one thread, and decide what its failing means.
    ///
    /// A thread that throws takes itself down and nothing else. That is what
    /// the engine does: `CLuaUnitScript` logs the error and the unit carries
    /// on, because a unit is several threads and one of them being wrong is not
    /// the others being wrong. Beyond All Reason's commander runs a smoke
    /// thread, an idle thread and a walk thread at once, so a preview that
    /// stopped at the first bad line would show none of the unit for the sake
    /// of one part of it.
    ///
    /// The exception is running out of instructions, which is not this thread
    /// being wrong but the run being unable to continue: the budget is spent
    /// for the whole frame, so every thread after it would fail too and the
    /// preview would fill with notes about threads that were fine.
    fn resume(&mut self, index: usize) -> Result<(), String> {
        match self.step_thread(index) {
            Ok(()) => Ok(()),
            Err(error) if self.fatal || self.limits.is_hit() => Err(error),
            Err(error) => {
                self.runners[index].state = State::Dead;
                self.sim.borrow_mut().model.note(format!(
                    "{error}. That thread stopped and the rest of the unit carried on."
                ));
                Ok(())
            }
        }
    }

    fn step_thread(&mut self, index: usize) -> Result<(), String> {
        self.drive(index).map(|_| ()).map_err(|stop| match stop {
            Stop::Lua(error) => format!("{}: {}", self.runners[index].origin, describe(&error)),
            Stop::Run(error) => error,
        })
    }

    /// Run one thread until it waits or finishes, and hand back what it
    /// returned if it finished.
    ///
    /// A `StartThread` yields to here, and the new thread runs at once, until
    /// it first waits, before this one carries on. That is what the engine
    /// does (`unit_script.lua:384-405`). Signals, a mask and threads the new
    /// thread starts in that first run are its own, because each resume takes
    /// up only what happened while it ran.
    fn drive(&mut self, index: usize) -> Result<Option<MultiValue>, Stop> {
        let mut args = std::mem::take(&mut self.runners[index].args);
        // Running rather than ready, so nothing resumes it again while it is
        // still on the stack, and it still counts against the thread ceiling
        // while the threads it starts run.
        self.runners[index].state = State::Running;
        let thread = self.runners[index].thread.clone();
        loop {
            {
                let mut sim = self.sim.borrow_mut();
                sim.current_mask = self.runners[index].mask;
                sim.driving = Some(thread.clone());
            }
            let yielded =
                thread.resume::<MultiValue>(MultiValue::from_iter(std::mem::take(&mut args)));
            let yielded = self.limits.result(yielded).map_err(Stop::Lua)?;

            let first_started = self.runners.len();
            self.apply_side_effects(index).map_err(Stop::Run)?;
            for started in first_started..self.runners.len() {
                self.resume(started).map_err(Stop::Run)?;
            }

            if thread.status() != ThreadStatus::Resumable {
                self.runners[index].state = State::Dead;
                return Ok(Some(yielded));
            }
            if matches!(yielded.front(), Some(Value::String(kind)) if kind == "start") {
                continue;
            }
            self.runners[index].state = self.read_yield(index, yielded).map_err(Stop::Run)?;
            self.parks += 1;
            self.runners[index].parked = self.parks;
            return Ok(None);
        }
    }

    /// Call a call-in the engine wants an answer from, straight through as the
    /// engine does, and return what it returned.
    ///
    /// It runs as a thread here only so that a `StartThread` in it can start
    /// the new thread at once, as it does in the engine. A converted call-in
    /// whose BOS may wait does exactly that and answers what the thread
    /// returned before it first waited. The call-in itself may not wait: the
    /// engine calls it outside any thread, where `Sleep` and the waits raise
    /// an error (`unit_script.lua:372-373`).
    fn call_now(
        &mut self,
        function: Function,
        args: Vec<Value>,
        origin: &str,
    ) -> mlua::Result<MultiValue> {
        let thread = self.lua.create_thread(function)?;
        self.add_runner(thread, args, origin.to_string(), Mask::default())
            .map_err(mlua::Error::RuntimeError)?;
        let index = self.runners.len() - 1;
        match self.drive(index) {
            Ok(Some(values)) => Ok(values),
            Ok(None) => {
                self.runners[index].state = State::Dead;
                Err(mlua::Error::RuntimeError(format!(
                    "{origin} waited, and only a thread may wait"
                )))
            }
            Err(stop) => {
                self.runners[index].state = State::Dead;
                Err(match stop {
                    Stop::Lua(error) => error,
                    Stop::Run(error) => mlua::Error::RuntimeError(error),
                })
            }
        }
    }

    /// Take up what the resumed thread asked for while it was running: threads
    /// to start, signals to raise, a mask of its own.
    ///
    /// A signal kills every other thread carrying that mask. Not the thread that
    /// raised it: `Signal(SIG)` followed by `SetSignalMask(SIG)` is the standard
    /// way a call-in stops the last copy of itself, and it has to survive its
    /// own signal for that to work.
    fn apply_side_effects(&mut self, index: usize) -> Result<(), String> {
        let (spawned, signalled, mask) = {
            let mut sim = self.sim.borrow_mut();
            (
                std::mem::take(&mut sim.spawned),
                std::mem::take(&mut sim.signalled),
                sim.mask.take(),
            )
        };
        for signal in signalled {
            // Each one looks at every thread the run has had.
            self.limits.check().map_err(|e| describe(&e))?;
            for (other, runner) in self.runners.iter_mut().enumerate() {
                // A thread still on the stack is running, and the engine's
                // `Signal` only stops threads that are waiting
                // (`unit_script.lua:421-440`).
                if other != index
                    && !matches!(runner.state, State::Running)
                    && runner.mask.hit_by(signal)
                {
                    runner.state = State::Dead;
                }
            }
        }
        if let Some(mask) = mask {
            self.runners[index].mask = mask;
        }
        for (thread, args, mask) in spawned {
            let origin = self.runners[index].origin.clone();
            self.add_runner(thread, args, origin, mask)?;
        }
        Ok(())
    }

    /// What a yield from the API's Lua wrappers means. Anything else is a
    /// script calling `coroutine.yield` itself, which the engine has no answer
    /// for either. Treat it as a sleep of one frame so it cannot hang.
    fn read_yield(&self, index: usize, yielded: MultiValue) -> Result<State, String> {
        let mut values = yielded.into_iter();
        let kind = match values.next() {
            Some(Value::String(kind)) => kind.to_string_lossy(),
            _ => return Ok(State::Sleeping(self.frame + 1)),
        };
        match kind.as_str() {
            "sleep" => {
                // The engine's own rule, from the unit script gadget: a frame is
                // 33ms, the division floors, and a sleep is never shorter than
                // one frame. `Sleep(50)` is one frame, not two.
                let ms = number(values.next()).max(0.0);
                let frames = (ms / TICK_MS).floor().max(1.0) as u32;
                Ok(State::Sleeping(self.frame + frames))
            }
            "turn" | "move" => {
                let piece = number(values.next()) as i64;
                let axis = number(values.next()) as i64;
                let origin = &self.runners[index].origin;
                let named = piece;
                let piece = usize::try_from(piece - 1)
                    .ok()
                    .filter(|piece| *piece < self.sim.borrow().model.pieces.len())
                    .ok_or_else(|| format!("{origin}: waited on {named}, which is not a piece"))?;
                let axis = axis_index(axis).ok_or_else(|| {
                    format!("{origin}: waited on axis {axis}, which is not an axis")
                })?;
                Ok(State::Waiting {
                    piece,
                    axis,
                    kind: if kind == "turn" {
                        Wait::Turn
                    } else {
                        Wait::Move
                    },
                })
            }
            _ => Ok(State::Sleeping(self.frame + 1)),
        }
    }
}

/// The stems the gadget dispatches by weapon number, counted from one
/// (`LuaGadgets/Gadgets/unit_script.lua:739-765`). An event or probe request
/// naming one of these with a number on the end means the numbered call-in a
/// script written the old way would define, and the plain call-in the gadget
/// actually calls when the script defines it. The gadget decides this once
/// for every stem, keyed on `AimWeapon` or `AimShield`, where the functions
/// above decide it per call-in.
const NUMBERED_WEAPON_STEMS: &[&str] = &[
    "AimWeapon",
    "AimFromWeapon",
    "QueryWeapon",
    "FireWeapon",
    "Shot",
    "EndBurst",
    "BlockShot",
    "TargetWeight",
];

/// Split a numbered weapon call-in into its stem and weapon number, such as
/// `AimWeapon1` into `("AimWeapon", 1)`. `None` for anything else, including a
/// stem with no number stuck on it.
fn numbered_weapon_callin(callin: &str) -> Option<(&'static str, u32)> {
    for stem in NUMBERED_WEAPON_STEMS {
        let Some(rest) = callin.strip_prefix(stem) else {
            continue;
        };
        if let Ok(weapon) = rest.parse::<u32>() {
            return Some((stem, weapon));
        }
    }
    None
}

impl Runner {
    fn is_dead(&self) -> bool {
        matches!(self.state, State::Dead)
    }
}

/// A number a yield carried, whichever of Lua's two number shapes it arrived in.
fn number(value: Option<Value>) -> f64 {
    match value {
        Some(Value::Integer(number)) => number as f64,
        Some(Value::Number(number)) => number,
        _ => 0.0,
    }
}

/// Turn an mlua error into something worth putting in front of a user: the
/// message and the line, without the Rust-side callback wrapping.
fn describe(error: &mlua::Error) -> String {
    let text = match error {
        mlua::Error::CallbackError { cause, .. } => describe(cause),
        mlua::Error::RuntimeError(message) | mlua::Error::SyntaxError { message, .. } => {
            message.clone()
        }
        other => other.to_string(),
    };
    let said = text.split("\nstack traceback:").next().unwrap_or(&text);
    limits::shortened(said.trim().to_string())
}

/// Build the VM and install everything a unit script expects to find.
fn sandbox(
    sim: &Rc<RefCell<Sim>>,
    lines_run: &Rc<RefCell<BTreeSet<u32>>>,
    main_chunk_name: &str,
    unit_def: Option<&serde_json::Value>,
    includes: &HashMap<String, String>,
) -> mlua::Result<Lua> {
    let limits = Rc::clone(&sim.borrow().limits);
    let lua = limits::vm(&limits)?;

    // A global hook rather than a plain one, because Lua counts instructions per
    // thread and every call-in is a thread. Set before any of them exist, since
    // only threads made afterwards pick it up.
    //
    // The same hook also watches every line, which is a different question from
    // the instruction budget: coverage for the Script tab's dimming, not a cap
    // on how long a frame may run. An `include`d file's lines are not main
    // script lines, so only a line whose chunk is named exactly what the main
    // script was loaded under counts.
    let seen = Rc::clone(lines_run);
    let main_chunk_name = main_chunk_name.to_string();
    lua.set_global_hook(limits::triggers().every_line(), move |_lua, debug| {
        if debug.event() == mlua::debug::DebugEvent::Line {
            if debug.source().source.as_deref() == Some(main_chunk_name.as_str()) {
                if let Some(line) = debug.current_line() {
                    seen.borrow_mut().insert(line as u32);
                }
            }
            return Ok(mlua::VmState::Continue);
        }
        limits.ran().map(|()| mlua::VmState::Continue)
    })?;

    let globals = lua.globals();
    globals.set("x_axis", 1)?;
    globals.set("y_axis", 2)?;
    globals.set("z_axis", 3)?;
    globals.set("script", lua.create_table()?)?;
    globals.set("Spring", lua.create_table()?)?;
    globals.set("SFX", sfx_table(&lua)?)?;
    // The table a game's gadgets share. Zero-K's `scripts/constants.lua` fills
    // it with the helpers nearly every one of its unit scripts calls, and reads
    // it on its first line. Empty here, since the preview runs no gadgets, so
    // what is in it is what the script's own libraries put there.
    globals.set("GG", lua.create_table()?)?;

    install_pieces(&lua, sim)?;
    install_motion(&lua, sim)?;
    install_threading(&lua, sim)?;
    install_stubs(&lua, sim)?;
    install_announcements(&lua, sim)?;
    install_bits(&lua)?;
    install_random(&lua)?;
    install_unit_value(&lua, sim)?;
    install_include(&lua, sim, includes)?;
    bootstrap(&lua)?;
    install_unit_script_table(&lua)?;
    install_unit_def(&lua, sim, unit_def)?;
    // Last, because it hands a script the `UnitScript` table the line above
    // builds and the `unitDefID` the one before it sets.
    install_spring(&lua, sim, unit_def)?;
    game::install(&lua, sim, includes)?;
    Ok(lua)
}

/// The same API again, under the table a script may reach it through.
///
/// The unit script framework puts every call-out in the script's own
/// environment and also in a `UnitScript` table, and a game picks whichever it
/// prefers. Beyond All Reason's scripts use both in the same file:
/// `coralab.lua` calls `Turn` bare and `UnitScript.Turn` a few lines later.
/// Without the table those scripts fail on the first line that uses it.
///
/// Built from the globals rather than beside them, so the two can never come to
/// mean different things.
fn install_unit_script_table(lua: &Lua) -> mlua::Result<()> {
    let globals = lua.globals();
    let table = lua.create_table()?;
    for name in [
        "Turn",
        "Move",
        "Spin",
        "StopSpin",
        "Show",
        "Hide",
        "Explode",
        "EmitSfx",
        "Sleep",
        "WaitForTurn",
        "WaitForMove",
        "Scale",
        "WaitForScale",
        "IsInTurn",
        "IsInMove",
        "IsInScale",
        "StartThread",
        "Signal",
        "SetSignalMask",
        "SetUnitValue",
        "GetUnitValue",
        "PlaySoundFile",
        "AttachUnit",
        "DropUnit",
        "ShowFlare",
        "GetPieceRotation",
    ] {
        let held: Value = globals.get(name)?;
        table.set(name, held)?;
    }
    // The framework's own helper, which a script converted from BOS uses to
    // give its SetMaxReloadTime what the engine gives a COB one. The preview
    // has no weapons to time, so the longest reload is none, which is also
    // what the compiled runtime tells a `.cob`.
    table.set(
        "GetLongestReloadTime",
        lua.create_function(|_, _: MultiValue| Ok(0))?,
    )?;
    globals.set("UnitScript", table)
}

/// The unit's own definition, under the two names a script reads it by.
///
/// A unit script is allowed to read its own definition, and BAR's do:
/// `coralab.lua` decides which of two animations it has from
/// `UnitDefs[unitDefID].customParams.litelab`. Without them the script does not
/// lose a branch, it throws on the line and the unit does not animate at all,
/// which is why an empty `UnitDefs` would not do either: indexing the missing
/// entry throws on the same line.
///
/// Keys resolve without regard to case. The definition coilbox reads comes back
/// through a game's own def scripts, which lowercase every key on the way out,
/// while the engine builds its `UnitDefs` from its own structures and keeps the
/// case. So a script asking for `customParams` is asking for the thing stored
/// as `customparams`, and matching loosely is the closest true answer available
/// rather than a guess.
///
/// A field the definition does not declare reads as nothing, which is what the
/// engine answers. Standing in an empty table instead would make every absent
/// field read as present and flip the branch it was being asked about, which is
/// the whole thing this is meant to avoid. The one exception is `customParams`,
/// because every definition the engine builds carries one whether the game
/// declared it or not.
///
/// A unit with no definition behind it, one built out of parts or opened from a
/// file, gets an empty one and a note the first time the script reads anything
/// off it. That is the honest shape: the script runs, and whoever is watching
/// is told that a branch may have gone the way it did for want of an answer.
///
/// The rest of the engine's tables are built from the same definition, laid out
/// the way the engine lays them out rather than the way a def file does.
/// `UnitDefNames` holds this unit under its own name. `WeaponDefs` and
/// `WeaponDefNames` hold the weapons the definition declares, named
/// `<unit>_<weapon>`, with the def file's `weapontype` as `type` and its `name`
/// as `description`, and each of the unit's weapons carries its `weaponDef`
/// number. Zero-K's commanders read all three as they load. Another unit's
/// definition, or a weapon this one does not declare, reads as an empty one
/// with a note, the same as a unit with no definition at all.
fn install_unit_def(
    lua: &Lua,
    sim: &Rc<RefCell<Sim>>,
    unit_def: Option<&serde_json::Value>,
) -> mlua::Result<()> {
    let globals = lua.globals();
    let def: Value = match unit_def {
        Some(json) => lua.to_value(&with_engine_speed(json))?,
        None => Value::Table(lua.create_table()?),
    };

    // Said once, from Lua, so it fires when the script actually reads the
    // definition rather than on every unit that has none.
    let state = Rc::clone(sim);
    globals.set(
        "__nodef",
        lua.create_function(move |_, key: String| {
            state.borrow_mut().model.note(format!(
                "This script reads {key} off its own unit definition, which the preview does not have for this unit, so it read an empty one."
            ));
            Ok(())
        })?,
    )?;
    let state = Rc::clone(sim);
    globals.set(
        "__note",
        lua.create_function(move |_, message: String| {
            state.borrow_mut().model.note(message);
            Ok(())
        })?,
    )?;
    globals.set("__rawdef", def)?;
    globals.set("__hasdef", unit_def.is_some())?;

    lua.load(
        r#"
        local note = __note
        local function insensitive(value, missing)
          if type(value) ~= 'table' then return value end
          local out, lower = {}, {}
          for key, held in pairs(value) do
            local wrapped = insensitive(held, missing)
            -- A table the game numbered with gaps, such as a commander's
            -- weapons in slots 1 and 5, arrives with its numbers as strings,
            -- because that is how JSON keeps them. The engine keeps numbers,
            -- and a script asks for weapons[1].
            local at = key
            local number = type(key) == 'string' and tonumber(key)
            if number and tostring(number) == key then at = number end
            out[at] = wrapped
            if type(at) == 'string' then lower[string.lower(at)] = wrapped end
          end
          return setmetatable(out, {
            __index = function(_, key)
              if type(key) ~= 'string' then return nil end
              local hit = lower[string.lower(key)]
              -- Nothing, the way the engine answers for a field a definition
              -- does not declare. Standing in an empty table instead would make
              -- every absent key read as present, which is the branch-flipping
              -- this is meant to avoid.
              if hit == nil and missing then missing(key) end
              return hit
            end,
          })
        end
        local missing = (not __hasdef) and __nodef or nil
        -- Every UnitDef the engine builds carries a customParams table, empty
        -- or not, so a script reading one on a unit that declares none is
        -- reading an empty table rather than failing.
        if type(__rawdef) == 'table' then
          local has = false
          for key in pairs(__rawdef) do
            if type(key) == 'string' and string.lower(key) == 'customparams' then has = true end
          end
          if not has then __rawdef.customParams = {} end
        end

        -- A key off the raw definition, whatever case the def file used.
        local function field(t, name)
          if type(t) ~= 'table' then return nil end
          for key, value in pairs(t) do
            if type(key) == 'string' and string.lower(key) == name then return value end
          end
        end
        local raw = __rawdef
        local unitName = field(raw, 'unitname')
        if type(unitName) ~= 'string' then unitName = nil end

        -- The engine's names for what a def file calls `unitname` and `name`.
        if unitName and type(raw) == 'table' then
          raw.humanName = field(raw, 'name')
          for key in pairs(raw) do
            if type(key) == 'string' and string.lower(key) == 'name' then raw[key] = nil end
          end
          raw.name = unitName
        end

        -- Another unit's definition, or a weapon this one does not declare. The
        -- engine has it and the preview does not, so it reads as empty, once.
        local function elsewhere(what)
          return setmetatable({}, {
            __index = function(names, name)
              if type(name) ~= 'string' then return nil end
              note('This script reads ' .. what .. ' ' .. name .. ', which the preview does not have because it only has this unit\'s own definition, so it read an empty one.')
              local empty = insensitive({ customParams = {} })
              rawset(names, name, empty)
              return empty
            end,
          })
        end

        WeaponDefs, WeaponDefNames = {}, elsewhere('the weapon')
        local weaponIDs = {}
        local weapondefs = field(raw, 'weapondefs')
        if type(weapondefs) == 'table' then
          local keys = {}
          for key in pairs(weapondefs) do
            if type(key) == 'string' then keys[#keys + 1] = key end
          end
          -- Sorted so that a weapon has the same number every run.
          table.sort(keys)
          for _, key in ipairs(keys) do
            local def = weapondefs[key]
            if type(def) == 'table' then
              local id = #WeaponDefs + 1
              local full = string.lower(unitName and (unitName .. '_' .. key) or key)
              local copy = {}
              for k, v in pairs(def) do copy[k] = v end
              copy.description = field(def, 'name')
              for k in pairs(def) do
                if type(k) == 'string' and string.lower(k) == 'name' then copy[k] = nil end
              end
              -- Cannon is the engine's default for a def with no weaponType.
              copy.id, copy.name, copy.type = id, full, field(def, 'weapontype') or 'Cannon'
              if field(def, 'customparams') == nil then copy.customParams = {} end
              local wrapped = insensitive(copy)
              WeaponDefs[id] = wrapped
              rawset(WeaponDefNames, full, wrapped)
              weaponIDs[full] = id
              weaponIDs[string.lower(key)] = id
            end
          end
        end

        -- Each of the unit's weapons names its definition, `corcom4_fakelaser`
        -- once the game's def scripts have run or `def = "FAKELASER"` before,
        -- and the engine hands a script the number instead. It also packs the
        -- slots, as `UnitDef::ParseWeaponsTable` does: an empty slot among the
        -- first four is skipped, the first empty one after that ends the list,
        -- and each weapon takes the next number. The engine pads a skipped slot
        -- with NOWEAPON only when the game defines one, and neither Zero-K nor
        -- the engine's base content does.
        local MAX_WEAPONS_PER_UNIT = 32 -- GlobalConstants.h
        local weaponsKey, weapons
        for key, value in pairs(type(raw) == 'table' and raw or {}) do
          if type(key) == 'string' and string.lower(key) == 'weapons' then
            weaponsKey, weapons = key, value
          end
        end
        -- A weapon's aim direction, which a definition writes as three numbers
        -- in a string or a table. Forward when it says nothing, and normalised,
        -- both as the engine does. A direction with no length is left as it is,
        -- since there is nothing to point it at.
        local function direction(value)
          local x, y, z
          if type(value) == 'string' then
            x, y, z = value:match('([^%s,]+)[%s,]+([^%s,]+)[%s,]+([^%s,]+)')
          elseif type(value) == 'table' then
            x, y, z = value[1], value[2], value[3]
          end
          x, y, z = tonumber(x), tonumber(y), tonumber(z)
          if not (x and y and z) then return 0, 0, 1 end
          local length = math.sqrt(x * x + y * y + z * z)
          if length > 1e-4 then return x / length, y / length, z / length end
          return x, y, z
        end

        if type(weapons) == 'table' then
          local packed = {}
          for slot = 1, MAX_WEAPONS_PER_UNIT do
            local weapon = weapons[slot] or weapons[tostring(slot)]
            local named = type(weapon) == 'string' and weapon
              or field(weapon, 'name') or field(weapon, 'def')
            if type(named) ~= 'string' or named == '' then
              if slot > 4 then break end
            else
              if type(weapon) ~= 'table' then weapon = { name = named } end
              local id = weaponIDs[string.lower(named)]
              if not id then
                -- A definition from outside this unit, which the engine finds
                -- and the preview cannot. The script still gets a number, and
                -- the number leads to a table with the name in it.
                note('This unit\'s weapon ' .. named .. ' is not in its own definition, so the preview cannot say what it is.')
                id = #WeaponDefs + 1
                WeaponDefs[id] = insensitive({ id = id, name = string.lower(named), customParams = {} })
              end
              -- What the engine builds, rather than what the file wrote. It
              -- reads `slaveTo`, `maxAngleDif` and `mainDir` and gives a script
              -- `slavedTo`, the cosine of half that arc, and the direction as
              -- three numbers, keeping none of the file's own keys. flove's
              -- weapon mounts read `slavedTo` and `mainDirZ`, and both were
              -- missing here, which stopped the thread that sets up the rest of
              -- the unit's animations.
              -- Read into locals first. `field` returns nothing at all when it
              -- finds nothing, and `tonumber()` with no argument is an error
              -- rather than a nil.
              local slaveTo = field(weapon, 'slaveto')
              local arc = field(weapon, 'maxangledif')
              local mainDir = field(weapon, 'maindir')
              local dirX, dirY, dirZ = direction(mainDir)
              packed[#packed + 1] = {
                weaponDef = id,
                slavedTo = tonumber(slaveTo) or 0,
                maxAngleDif = math.cos(math.rad((tonumber(arc) or 360) * 0.5)),
                mainDirX = dirX,
                mainDirY = dirY,
                mainDirZ = dirZ,
              }
            end
          end
          raw[weaponsKey] = packed
        end

        unitDefID = 1
        UnitDefs = { insensitive(__rawdef, missing) }
        UnitDefNames = elsewhere('the unit')
        if unitName then rawset(UnitDefNames, string.lower(unitName), UnitDefs[1]) end
        -- Zero-K puts `local UnitDef = UnitDefs[unitDefID]` at the top of every
        -- unit script, from its `gamedata/unit_script_header.lua`, and its
        -- scripts read `UnitDef` without declaring it.
        UnitDef = UnitDefs[1]
        __rawdef, __hasdef, __nodef, __note = nil, nil, nil, nil
        "#,
    )
    .set_name("unitscript:unitdef")
    .exec()?;

    // The unit's own id, which every script passes to everything it asks. The
    // framework puts it in the environment and without it a script concatenating
    // it into a message fails on the concatenation rather than on the message.
    // The same number the compiled runtime answers `MY_ID` with.
    globals.set("unitID", unitvalue::UNIT_ID)
}

/// The `SFX` constants a script names when it explodes or emits. Only the names
/// matter here: the preview neither explodes nor emits, so the values are the
/// engine's and are never read back.
///
/// All of them, from `LuaConstSFX::PushEntries`, rather than the explode flags
/// alone. The emit ids are numbers a script does arithmetic on: Beyond All
/// Reason's commander asks for `SFX.CEG + 3`, and a missing name there is not a
/// lost effect, it is adding three to nothing.
fn sfx_table(lua: &Lua) -> mlua::Result<Table> {
    let sfx = lua.create_table()?;
    for (name, value) in [
        // Piece flags for Explode.
        ("SHATTER", 1),
        ("EXPLODE", 2),
        ("EXPLODE_ON_HIT", 2),
        ("FALL", 0),
        ("SMOKE", 8),
        ("FIRE", 16),
        ("NONE", 32),
        ("NO_CEG_TRAIL", 64),
        ("NO_HEATCLOUD", 128),
        ("RECURSIVE", 16384),
        // Effect ids for EmitSfx.
        ("VTOL", 0),
        ("WAKE", 2),
        ("REVERSE_WAKE", 4),
        ("WHITE_SMOKE", 257),
        ("BLACK_SMOKE", 258),
        ("BUBBLE", 259),
        ("CEG", 1024),
        ("FIRE_WEAPON", 2048),
        ("DETONATE_WEAPON", 4096),
        ("GLOBAL", 16384),
    ] {
        sfx.set(name, value)?;
    }
    Ok(sfx)
}

/// Whether a unit id a script passed is the preview's one unit.
fn is_the_unit(unit: &Value) -> bool {
    let id = f64::from(unitvalue::UNIT_ID);
    match unit {
        Value::Integer(number) => *number as f64 == id,
        Value::Number(number) => *number == id,
        _ => false,
    }
}

/// What a script gets when it asks the engine about its unit.
///
/// A unit script is allowed to ask, and Beyond All Reason's do: its shared
/// library opens with `while Spring.GetUnitIsBeingBuilt(unitID) do Sleep(400)`,
/// and its commander divides its walk cycle by `Spring.GetUnitVelocity`. Absent
/// calls are not a lost branch, they are a script that stops on the line.
///
/// Three kinds of answer, and which kind each one is matters more than the
/// number:
///
///  - what the run genuinely knows. The frame it is on, and which definition
///    the unit has. These are answers.
///  - what a finished unit doing what the scenario says would say. Full health,
///    not being built, not cloaked, moving at the speed it was built for. These
///    are answers too, and they agree with the compiled runtime, which is
///    already asked the same things by number.
///  - what needs a world. Where the unit is, where its pieces are, what is
///    nearest to it. These answer nothing useful and say so, because a script
///    handed zero for its position quietly concludes it is at sea level.
///
/// The calls that only do something, with nothing to answer, are noted the way
/// the sound calls are: the effect is missing from the preview either way, and
/// what matters is that the script keeps running and somebody is told.
fn install_spring(
    lua: &Lua,
    sim: &Rc<RefCell<Sim>>,
    unit_def: Option<&serde_json::Value>,
) -> mlua::Result<()> {
    let spring: Table = lua.globals().get("Spring")?;

    // The same table again, under the name a script may reach it through.
    // Beyond All Reason writes `Spring.UnitScript.EmitSfx` and SplinterFaction
    // writes `Spring.UnitScript.Spin`, both meaning the call-outs they already
    // have in scope.
    spring.set("UnitScript", lua.globals().get::<Table>("UnitScript")?)?;

    // Full health, in whatever the definition counts health in, so a script
    // reading the pair back gets a unit that has taken no damage.
    let health = def_number(unit_def, "health").unwrap_or(100.0);
    // Elmos per frame, which is what the engine's velocity is in. A definition
    // gives it either way round: `speed` counts per second, and the older
    // `maxvelocity` counts per frame, which is the one the engine falls back to
    // and the only one flove's units write. Reading past it left a mushroom
    // walking at one elmo a frame rather than twenty. A unit with no definition
    // behind it gets one elmo a frame, the same as the compiled runtime answers
    // when it is asked for `CURRENT_SPEED` without one.
    let speed = def_number(unit_def, "speed")
        .map(|per_second| per_second / f64::from(FPS))
        .or_else(|| def_number(unit_def, "maxvelocity").map(f64::abs))
        .unwrap_or(1.0);

    spring.set(
        "GetUnitHealth",
        lua.create_function(move |_, _: MultiValue| {
            // health, maxHealth, paralyzeDamage, captureProgress, buildProgress
            Ok((health, health, 0.0, 0.0, 1.0))
        })?,
    )?;

    // Elmos a second, which is what the engine reports here: it holds the speed
    // per frame and multiplies by the frame rate on the way out. Scripts divide
    // it back down to decide how fast to play a walk cycle, so a zero would
    // leave one standing still or dividing by nothing. flove's mushrooms do
    // exactly that division.
    let top_speed = speed * f64::from(FPS);
    spring.set(
        "GetUnitMoveTypeData",
        lua.create_function(move |lua, _: MultiValue| {
            let data = lua.create_table()?;
            data.set("maxSpeed", top_speed)?;
            data.set("maxWantedSpeed", top_speed)?;
            // Standing at the origin with nowhere to be, which is the unit the
            // preview has.
            data.set("goalx", 0.0)?;
            data.set("goaly", 0.0)?;
            data.set("goalz", 0.0)?;
            data.set("progressState", "done")?;
            Ok(data)
        })?,
    )?;
    spring.set(
        "GetUnitIsBeingBuilt",
        // beingBuilt, buildProgress. A preview shows a finished unit, and a
        // script waiting to be finished is a script waiting forever otherwise.
        lua.create_function(|_, _: MultiValue| Ok((false, 1.0)))?,
    )?;
    spring.set(
        "GetUnitIsStunned",
        // stunnedOrBeingBuilt, stunned, beingBuilt, for a finished unit nothing
        // has paralysed. Zero-K's turrets wait on the first before they aim.
        lua.create_function(|_, _: MultiValue| Ok((false, false, false)))?,
    )?;

    // The unit's command buttons, which a preview has none of. Zero-K's
    // commanders look up their manual fire button when they are created and
    // carry on without it when there is none.
    spring.set(
        "FindUnitCmdDesc",
        lua.create_function(|_, _: MultiValue| Ok(Value::Nil))?,
    )?;
    spring.set(
        "GetUnitCmdDescs",
        lua.create_function(|lua, _: MultiValue| lua.create_table())?,
    )?;
    let state = Rc::clone(sim);
    spring.set(
        "GetUnitVelocity",
        // The fourth is the speed itself, which is the one that matters: a
        // walking script divides its cycle by it, so nothing there is a unit
        // that never takes a step. A driven unit moves along its heading at
        // the drive's speed, in elmos a frame as the engine's `speed` is.
        lua.create_function(move |_, _: MultiValue| {
            let drive = state.borrow().world.as_ref().and_then(|world| world.drive);
            Ok(match drive {
                Some(drive) => {
                    let angle = f64::from(drive.heading) * std::f64::consts::PI / 32768.0;
                    let (sin, cos) = angle.sin_cos();
                    // A reversing unit moves against its heading, but the
                    // fourth is still the size of the velocity.
                    let along = if drive.reversing {
                        -drive.speed
                    } else {
                        drive.speed
                    };
                    (along * sin, 0.0, along * cos, drive.speed)
                }
                None => (0.0, 0.0, speed, speed),
            })
        })?,
    )?;
    spring.set(
        "GetUnitIsCloaked",
        lua.create_function(|_, _: MultiValue| Ok(false))?,
    )?;
    spring.set(
        "GetUnitDefID",
        // The one the sandbox filed the definition under, so that
        // `UnitDefs[Spring.GetUnitDefID(unitID)]` is this unit's own.
        lua.create_function(|lua, _: MultiValue| lua.globals().get::<i64>("unitDefID"))?,
    )?;

    let state = Rc::clone(sim);
    spring.set(
        "GetGameFrame",
        lua.create_function(move |_, _: MultiValue| Ok(state.borrow().frame))?,
    )?;

    // A unit sitting there with nothing asked of it. The keys are the engine's
    // own, so a script reading one it does not set finds nothing rather than
    // finding a table that is not the shape it expected.
    spring.set(
        "GetUnitStates",
        lua.create_function(|lua, _: MultiValue| {
            let states = lua.create_table()?;
            states.set("firestate", 2)?;
            states.set("movestate", 1)?;
            states.set("autorepairlevel", -1)?;
            states.set("repeat", false)?;
            states.set("cloak", false)?;
            states.set("active", true)?;
            states.set("trajectory", false)?;
            Ok(states)
        })?,
    )?;

    // The unit itself stands at the origin, which is where the viewport draws
    // it, unless a drive has moved it. The stand-in is where the scene the
    // latest event brought puts it, and any other id is a unit that does not
    // exist, which the engine answers with nothing. Once a script has held the
    // stand-in, it is where the runtime carried it.
    let state = Rc::clone(sim);
    spring.set(
        "GetUnitPosition",
        lua.create_function(move |_, (id, _): (Option<i64>, MultiValue)| {
            let mut sim = state.borrow_mut();
            let asked = id.unwrap_or(i64::from(unitvalue::UNIT_ID));
            let Some(world) = sim.world.clone() else {
                sim.model.note(
                    "GetUnitPosition answers the origin in the preview, which is where the unit stands because there is nowhere else to stand.".to_string(),
                );
                return Ok((Some(0.0), Some(0.0), Some(0.0)));
            };
            let awaiting_build = sim.model.awaiting_build;
            Ok(match unitvalue::who(asked, &world) {
                unitvalue::Who::Own(_) => {
                    let [x, y, z] = world.drive.map_or([0.0; 3], |drive| drive.pos);
                    (Some(x), Some(y), Some(z))
                }
                // The buildee does not exist until the script reaches build
                // stance, so it answers as for a unit that is not there, the
                // way `unitvalue::world` already does.
                unitvalue::Who::StandIn(_) if awaiting_build => (None, None, None),
                unitvalue::Who::StandIn(stand_in) => {
                    match sim.model.passenger.at().or(stand_in.pos) {
                        Some([x, y, z]) => (Some(x), Some(y), Some(z)),
                        None => {
                            sim.model.note(
                                "This script asks where the stand-in is on a frame this scenario puts it nowhere, so it read nothing.".to_string(),
                            );
                            (None, None, None)
                        }
                    }
                }
                unitvalue::Who::Nobody => (None, None, None),
            })
        })?,
    )?;

    // A unit's size, which a transport reads to know how far to lower what it
    // is carrying.
    let state = Rc::clone(sim);
    spring.set(
        "GetUnitHeight",
        lua.create_function(move |_, (id, _): (Option<i64>, MultiValue)| {
            Ok(unit_size(&state, "GetUnitHeight", id).map(|(_, height)| height))
        })?,
    )?;
    let state = Rc::clone(sim);
    spring.set(
        "GetUnitRadius",
        lua.create_function(move |_, (id, _): (Option<i64>, MultiValue)| {
            Ok(unit_size(&state, "GetUnitRadius", id).map(|(radius, _)| radius))
        })?,
    )?;

    let state = Rc::clone(sim);
    spring.set(
        "GetUnitPiecePosition",
        lua.create_function(move |_, (_unit, piece): (Value, Option<i64>)| {
            let mut sim = state.borrow_mut();
            let at = piece_position(&mut sim, piece);
            Ok((at[0], at[1], at[2]))
        })?,
    )?;

    let state = Rc::clone(sim);
    spring.set(
        "GetUnitPiecePosDir",
        lua.create_function(move |_, (_unit, piece): (Value, Option<i64>)| {
            let mut sim = state.borrow_mut();
            let at = piece_position(&mut sim, piece);
            // Then a direction, which is forward: the preview does not compose
            // the rotations that would turn it.
            Ok((at[0], at[1], at[2], 0.0, 0.0, 1.0))
        })?,
    )?;

    // One piece's place in the model, in the engine's shape
    // (`GetSolidObjectPieceInfoHelper` in `rts/Lua/LuaSyncedRead.cpp`). Zero-K's
    // commanders walk the tree with it to find where each bone sits. The
    // preview knows each piece's parent and offset, and not its bounds or
    // whether it has any faces, so those read as a point and as not empty.
    let state = Rc::clone(sim);
    spring.set(
        "GetUnitPieceInfo",
        lua.create_function(move |lua, (_unit, piece): (Value, Option<i64>)| {
            let mut sim = state.borrow_mut();
            let Some(index) = piece
                .and_then(|number| usize::try_from(number - 1).ok())
                .filter(|index| *index < sim.model.pieces.len())
            else {
                return Ok(Value::Nil);
            };
            if sim.model.piece_position(index).is_none() {
                sim.model.note(
                    "This script asks how its pieces hang together, and the preview was not told, so every piece reads as a root at the origin.".to_string(),
                );
            }
            let pieces = &sim.model.pieces;
            let this = &pieces[index];
            let info = lua.create_table()?;
            info.set("name", this.name.as_str())?;
            info.set(
                "parent",
                this.rest
                    .parent
                    .and_then(|parent| pieces.get(parent))
                    .map_or("[null]", |parent| parent.name.as_str()),
            )?;
            info.set(
                "children",
                lua.create_sequence_from(
                    pieces
                        .iter()
                        .filter(|other| other.rest.parent == Some(index))
                        .map(|other| other.name.as_str()),
                )?,
            )?;
            info.set("isEmpty", false)?;
            info.set("min", lua.create_sequence_from([0.0; 3])?)?;
            info.set("max", lua.create_sequence_from([0.0; 3])?)?;
            info.set("offset", lua.create_sequence_from(this.rest.position)?)?;
            Ok(Value::Table(info))
        })?,
    )?;

    // Every piece by name, numbered as `piece()` numbers them. The engine's own
    // map is where those numbers come from: the unit script framework builds its
    // piece table out of this callout and `piece(name)` reads it, so the two
    // cannot disagree.
    //
    // Games use it to ask whether a piece exists before animating it, which is
    // how one walk cycle is shared between units built from different models.
    // flove does exactly that with its mushrooms.
    let state = Rc::clone(sim);
    spring.set(
        "GetUnitPieceMap",
        lua.create_function(move |lua, _: MultiValue| {
            let sim = state.borrow();
            let map = lua.create_table()?;
            let mut numbered: Vec<(String, i64)> = Vec::with_capacity(sim.model.pieces.len());
            for (index, piece) in sim.model.pieces.iter().enumerate() {
                let number = index as i64 + 1;
                map.set(piece.name.as_str(), number)?;
                numbered.push((piece.name.to_lowercase(), number));
            }
            // Ignoring case on the way in, exactly as `piece()` does and for the
            // same reason: a unit opened out of a game carries lower case names,
            // while the game's own script asks for the spelling its model file
            // uses. A name the unit does not have still reads as nothing, so
            // `if pieces[name]` stays a real question.
            let meta = lua.create_table()?;
            meta.set(
                "__index",
                lua.create_function(move |_, (_, key): (Value, Value)| {
                    let Value::String(key) = key else {
                        return Ok(Value::Nil);
                    };
                    let key = key.to_string_lossy().to_lowercase();
                    Ok(numbered
                        .iter()
                        .find(|(name, _)| *name == key)
                        .map_or(Value::Nil, |(_, number)| Value::Integer(*number)))
                })?,
            )?;
            map.set_metatable(Some(meta))?;
            Ok(map)
        })?,
    )?;

    let state = Rc::clone(sim);
    spring.set(
        "GetUnitNearestEnemy",
        lua.create_function(move |_, _: MultiValue| {
            state.borrow_mut().model.note(
                "GetUnitNearestEnemy answers nothing in the preview, where the unit is on its own."
                    .to_string(),
            );
            Ok(Value::Nil)
        })?,
    )?;

    let state = Rc::clone(sim);
    spring.set(
        "GetUnitWeaponState",
        lua.create_function(move |_, _: MultiValue| {
            state.borrow_mut().model.note(
                "GetUnitWeaponState answers zero in the preview, which has no weapons to keep the state of.".to_string(),
            );
            Ok(0)
        })?,
    )?;

    for name in [
        "SpawnCEG",
        "SetUnitNanoPieces",
        "SetUnitCloak",
        "SetUnitArmored",
        "DestroyUnit",
        // The world outside the model, which a preview has none of. Answering
        // nothing is also what the engine does when it cannot make a unit, so a
        // script that checks what `CreateUnit` gave it back reads a failure
        // rather than something that is not there.
        "CreateUnit",
        "SetUnitCollisionVolumeData",
        "SetUnitPieceCollisionVolumeData",
        "InsertUnitCmdDesc",
        "RemoveUnitCmdDesc",
        "EditUnitCmdDesc",
        "SetUnitVelocity",
    ] {
        let state = Rc::clone(sim);
        let label = name.to_string();
        spring.set(
            name,
            lua.create_function(move |_, _: MultiValue| {
                state
                    .borrow_mut()
                    .model
                    .note(format!("Spring.{label} does nothing in the preview."));
                Ok(())
            })?,
        )?;
    }

    // The same call as the framework's own `PlaySoundFile`, so a converted
    // script's `Spring.PlaySoundFile` is recorded the same way.
    spring.set(
        "PlaySoundFile",
        lua.globals().get::<Value>("PlaySoundFile")?,
    )?;

    // One unit on its own, which is the team the preview has.
    spring.set(
        "GetUnitTeam",
        lua.create_function(|_, _: MultiValue| Ok(0))?,
    )?;

    spring.set(
        "GetUnitAllyTeam",
        lua.create_function(|_, _: MultiValue| Ok(0))?,
    )?;

    // Only the preview's own unit exists.
    spring.set(
        "ValidUnitID",
        lua.create_function(|_, unit: Value| Ok(is_the_unit(&unit)))?,
    )?;

    // One allyteam holding one team. The engine answers nothing for an
    // allyteam that does not exist.
    spring.set(
        "GetTeamList",
        lua.create_function(|lua, ally: Option<i64>| match ally.unwrap_or(0) {
            0 => Ok(Value::Table(lua.create_sequence_from([0])?)),
            _ => Ok(Value::Nil),
        })?,
    )?;

    // The team's id, which is the first thing the engine answers, or nothing
    // for a team that does not exist.
    spring.set(
        "GetTeamInfo",
        lua.create_function(|_, team: Option<i64>| Ok((team == Some(0)).then_some(0)))?,
    )?;

    // Rules parameters, kept rather than dropped for the reason `SetUnitValue`
    // is kept: a script stores one and reads it back a moment later, and a
    // preview that always answered nothing would tell it nothing it did had
    // happened. An unset one still reads as nothing, as the engine leaves it.
    let state = Rc::clone(sim);
    spring.set(
        "SetUnitRulesParam",
        lua.create_function(move |_, (unit, name, value): (Value, String, Value)| {
            // Any other unit does not exist here, and the engine ignores a set
            // on a unit that does not exist.
            if is_the_unit(&unit) {
                let sim = &mut *state.borrow_mut();
                keep_rule(
                    &sim.limits,
                    &mut sim.unit_rules,
                    name,
                    RuleValue::of(&value),
                )?;
            }
            Ok(())
        })?,
    )?;

    // The engine's GetRulesParam answers no values at all for a parameter
    // nobody set, not an explicit nil, so passing the answer straight to
    // tonumber() without a `select("#", ...)` check first raises an error.
    let state = Rc::clone(sim);
    spring.set(
        "GetUnitRulesParam",
        lua.create_function(move |lua, (unit, name): (Value, String)| {
            let sim = state.borrow();
            match sim.unit_rules.get(&name) {
                Some(value) if is_the_unit(&unit) => {
                    Ok(MultiValue::from_iter([value.to_value(lua)?]))
                }
                _ => Ok(MultiValue::new()),
            }
        })?,
    )?;

    // The one team's, which is team 0.
    let state = Rc::clone(sim);
    spring.set(
        "SetTeamRulesParam",
        lua.create_function(
            move |_, (team, name, value): (Option<i64>, String, Value)| {
                if team == Some(0) {
                    let sim = &mut *state.borrow_mut();
                    keep_rule(
                        &sim.limits,
                        &mut sim.team_rules,
                        name,
                        RuleValue::of(&value),
                    )?;
                }
                Ok(())
            },
        )?,
    )?;

    let state = Rc::clone(sim);
    spring.set(
        "GetTeamRulesParam",
        lua.create_function(move |lua, (team, name): (Option<i64>, String)| {
            let sim = state.borrow();
            match sim.team_rules.get(&name) {
                Some(value) if team == Some(0) => Ok(MultiValue::from_iter([value.to_value(lua)?])),
                _ => Ok(MultiValue::new()),
            }
        })?,
    )?;

    // The game's own, which take no unit and live in their own store.
    let state = Rc::clone(sim);
    spring.set(
        "SetGameRulesParam",
        lua.create_function(move |_, (name, value): (String, Value)| {
            let sim = &mut *state.borrow_mut();
            keep_rule(
                &sim.limits,
                &mut sim.game_rules,
                name,
                RuleValue::of(&value),
            )?;
            Ok(())
        })?,
    )?;

    let state = Rc::clone(sim);
    spring.set(
        "GetGameRulesParam",
        lua.create_function(move |lua, name: String| {
            let sim = state.borrow();
            match sim.game_rules.get(&name) {
                Some(value) => Ok(MultiValue::from_iter([value.to_value(lua)?])),
                None => Ok(MultiValue::new()),
            }
        })?,
    )?;

    // The ground the viewport draws, flat at 0 when the scene has none, as the
    // compiled runtime answers `GROUND_HEIGHT`.
    let state = Rc::clone(sim);
    spring.set(
        "GetGroundHeight",
        lua.create_function(move |_, (x, z): (f64, f64)| {
            let ground = state.borrow().world.as_ref().and_then(|world| world.ground);
            Ok(ground.map_or(0.0, |ground| ground.height(x, z)))
        })?,
    )?;

    // The engine's heading, 65536 to a circle: where a drive has turned the
    // unit, and straight ahead otherwise.
    let state = Rc::clone(sim);
    spring.set(
        "GetUnitHeading",
        lua.create_function(move |_, _: MultiValue| {
            Ok(unitvalue::heading(state.borrow().world.as_ref()))
        })?,
    )?;

    // A unit with no orders.
    spring.set(
        "GetUnitCommands",
        lua.create_function(|lua, _: MultiValue| lua.create_table())?,
    )?;
    spring.set(
        "GetUnitCurrentCommand",
        lua.create_function(|_, _: MultiValue| Ok(Value::Nil))?,
    )?;

    // The same store `SetUnitValue` writes, under the name Zero-K's builders
    // use for `COB.INBUILDSTANCE`.
    let set_value: Function = lua.globals().get("SetUnitValue")?;
    spring.set(
        "SetUnitCOBValue",
        lua.create_function(move |_, (_unit, id, value): (Value, Value, Value)| {
            set_value.call::<()>((id, value))
        })?,
    )?;

    // Moving the unit itself, which only a drive does in the preview. Each
    // `MoveCtrl` call is noted and answers nothing.
    let state = Rc::clone(sim);
    let move_ctrl = lua.create_table()?;
    let meta = lua.create_table()?;
    meta.set(
        "__index",
        lua.create_function(move |lua, (_, name): (Value, String)| {
            let state = Rc::clone(&state);
            lua.create_function(move |_, _: MultiValue| {
                state.borrow_mut().model.note(format!(
                    "Spring.MoveCtrl.{name} does nothing in the preview."
                ));
                Ok(())
            })
        })?,
    )?;
    move_ctrl.set_metatable(Some(meta))?;
    spring.set("MoveCtrl", move_ctrl)?;

    // A match with no options changed. The engine hands back only the options
    // the lobby set, so this is the game played as it ships.
    spring.set(
        "GetModOptions",
        lua.create_function(|lua, _: MultiValue| lua.create_table())?,
    )?;

    install_echo(lua, sim, &spring)
}

/// `Spring.Echo`, into the run's own notes.
///
/// It is the most used call in Beyond All Reason's scripts by a distance, and
/// it is a script saying what it thinks it is doing. Worth showing rather than
/// swallowing, since a preview that could not otherwise be stepped through is
/// exactly where that is useful.
///
/// Capped, because a script printing every frame would leave no room for
/// anything else the run has to say.
fn install_echo(lua: &Lua, sim: &Rc<RefCell<Sim>>, spring: &Table) -> mlua::Result<()> {
    /// Lines from the script kept before the rest are dropped.
    const MAX_PRINTS: usize = 12;

    let state = Rc::clone(sim);
    let echo = lua.create_function(move |_, args: MultiValue| {
        let (printed, limits) = {
            let mut sim = state.borrow_mut();
            sim.printed += 1;
            (sim.printed, Rc::clone(&sim.limits))
        };
        match printed.cmp(&MAX_PRINTS) {
            std::cmp::Ordering::Greater => {}
            std::cmp::Ordering::Equal => state
                .borrow_mut()
                .model
                .note("The script printed more than this and the rest was dropped.".to_string()),
            std::cmp::Ordering::Less => {
                let mut copied = Copied::new(&limits);
                let mut line = Vec::new();
                for value in &args {
                    line.push(match value {
                        Value::String(text) => {
                            copied.add(text.as_bytes().len())?;
                            text.to_string_lossy()
                        }
                        // A table can have a `__tostring` of its own, which
                        // may call back in here, so the run is not borrowed.
                        other => match other.to_string() {
                            Ok(text) => {
                                copied.add(text.len())?;
                                text
                            }
                            Err(error) => {
                                limits.caught(&error)?;
                                other.type_name().to_string()
                            }
                        },
                    });
                }
                let text = line.join(" ");
                state
                    .borrow_mut()
                    .model
                    .note(format!("The script said: {text}"));
            }
        }
        Ok(())
    })?;
    spring.set("Echo", echo)
}

/// Where one piece is, for a script that asks.
///
/// The piece is numbered the way `piece()` hands them back, which is from one.
/// A number that is not a piece of this unit, or a unit nobody said the shape
/// of, comes back as the origin with a note: a script deciding something from a
/// position it was quietly handed zero for decides it wrongly and silently.
fn piece_position(sim: &mut Sim, piece: Option<i64>) -> [f64; 3] {
    let index = piece.and_then(|number| usize::try_from(number - 1).ok());
    match index.and_then(|index| sim.model.piece_position(index)) {
        Some(at) => {
            sim.model.note(
                "Where a piece is comes from the model as it stands, so a piece on an arm that has turned is reported where it would be if the arm had not.".to_string(),
            );
            at
        }
        None => {
            sim.model.note(
                "This script asks where one of its pieces is, and the preview was not told where this unit's pieces sit, so it answered the origin.".to_string(),
            );
            [0.0; 3]
        }
    }
}

/// A unit's radius and height from the scene the latest event brought, or
/// nothing for a unit that does not exist, which is what the engine answers.
fn unit_size(sim: &Rc<RefCell<Sim>>, asked_by: &str, id: Option<i64>) -> Option<(f64, f64)> {
    let mut sim = sim.borrow_mut();
    let Some(world) = sim.world.clone() else {
        sim.model.note(format!(
            "{asked_by} has nothing to answer with, because the preview was not told how big anything is."
        ));
        return None;
    };
    let awaiting_build = sim.model.awaiting_build;
    match unitvalue::who(id.unwrap_or(i64::from(unitvalue::UNIT_ID)), &world) {
        unitvalue::Who::Own(own) => Some((own.radius, own.height)),
        // The buildee does not exist until the script reaches build stance,
        // so it answers as for a unit that is not there, the way
        // `unitvalue::world` already does.
        unitvalue::Who::StandIn(_) if awaiting_build => None,
        unitvalue::Who::StandIn(stand_in) => Some((stand_in.radius, stand_in.height)),
        unitvalue::Who::Nobody => None,
    }
}

/// One number off the unit's definition, whatever case the game filed it under.
///
/// The definitions come back through a game's own def scripts, which lowercase
/// every key on the way out, so a lookup that cared about case would find
/// nothing in most games and everything in the rest.
/// The definition with `speed` filled in from `maxvelocity` where it gives only
/// the older key, as the engine fills it (`rts/Sim/Units/UnitDef.cpp:442-443`).
/// The engine's `UnitDefs[id].speed` is always there, in elmos per second, and
/// Splinter Faction's walkers time their stride off it, so a definition read
/// straight from a def file left them doing arithmetic on nothing.
fn with_engine_speed(json: &serde_json::Value) -> serde_json::Value {
    let mut out = json.clone();
    if def_number(Some(json), "speed").is_none() {
        if let (Some(per_frame), Some(fields)) =
            (def_number(Some(json), "maxvelocity"), out.as_object_mut())
        {
            fields.insert(
                "speed".to_owned(),
                serde_json::json!(per_frame.abs() * f64::from(FPS)),
            );
        }
    }
    out
}

fn def_number(unit_def: Option<&serde_json::Value>, key: &str) -> Option<f64> {
    unit_def?
        .as_object()?
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(key))
        .and_then(|(_, value)| value.as_f64())
}

fn install_pieces(lua: &Lua, sim: &Rc<RefCell<Sim>>) -> mlua::Result<()> {
    let state = Rc::clone(sim);
    let piece = lua.create_function(move |_, names: MultiValue| {
        let sim = state.borrow();
        let mut out = Vec::with_capacity(names.len());
        for value in names {
            let Value::String(name) = value else {
                return Err(mlua::Error::RuntimeError(
                    "piece() takes piece names as strings".into(),
                ));
            };
            let name = name.to_string_lossy();
            // Exactly first, then ignoring case. The engine matches exactly and
            // only ever sees one spelling, the one its model file carries. A
            // unit opened out of a game here has two: the file's own name, and
            // the lower case one coilbox gives its pieces so that a generated
            // script's locals are valid Lua identifiers. A game's own script
            // names the first and a generated script names the second, and both
            // mean this piece. flove is where this showed: its models name a
            // piece `Trunk` and its unit definitions ask for `Trunk`, so every
            // animation raised against a piece list holding `trunk`.
            let index = sim
                .model
                .pieces
                .iter()
                .position(|piece| piece.name == name)
                .or_else(|| {
                    sim.model
                        .pieces
                        .iter()
                        .position(|piece| piece.name.eq_ignore_ascii_case(&name))
                });
            let Some(index) = index else {
                return Err(mlua::Error::RuntimeError(format!(
                    "this unit has no piece called \"{name}\""
                )));
            };
            // Lua numbers pieces from one, as the engine's own callouts do.
            out.push(Value::Integer(index as i64 + 1));
        }
        Ok(MultiValue::from_iter(out))
    })?;
    lua.globals().set("piece", piece)?;
    Ok(())
}

/// The piece a script named, as an index into the unit's own list. One less
/// than the number `piece()` handed out.
fn piece_index(sim: &Sim, piece: i64) -> mlua::Result<usize> {
    usize::try_from(piece - 1)
        .ok()
        .filter(|index| *index < sim.model.pieces.len())
        .ok_or_else(|| mlua::Error::RuntimeError(format!("{piece} is not a piece of this unit")))
}

/// Read a piece and axis off the front of a motion call's arguments.
fn target(sim: &Sim, piece: i64, axis: i64) -> mlua::Result<(usize, usize)> {
    let axis = axis_index(axis).ok_or_else(|| {
        mlua::Error::RuntimeError(format!(
            "{axis} is not an axis: use x_axis, y_axis or z_axis"
        ))
    })?;
    Ok((piece_index(sim, piece)?, axis))
}

fn install_motion(lua: &Lua, sim: &Rc<RefCell<Sim>>) -> mlua::Result<()> {
    let globals = lua.globals();

    // Turn(piece, axis, destination, speed). Radians, and radians per second.
    // No speed, or a speed of zero, is the engine's `TurnNow`, which puts the
    // piece there at once and deliberately leaves any turn already running to
    // carry on from where it lands.
    let state = Rc::clone(sim);
    globals.set(
        "Turn",
        lua.create_function(
            move |_, (piece, axis, dest, speed): (i64, i64, f64, Option<f64>)| {
                let mut sim = state.borrow_mut();
                let (index, axis) = target(&sim, piece, axis)?;
                sim.model.turn(index, axis, dest, speed.unwrap_or(0.0));
                Ok(())
            },
        )?,
    )?;

    // Move(piece, axis, destination, speed). Elmos, and elmos per second. The
    // destination is measured from where the piece was built, which is what a
    // pose of zero means here and why the viewport adds these to the rest pose.
    let state = Rc::clone(sim);
    globals.set(
        "Move",
        lua.create_function(
            move |_, (piece, axis, dest, speed): (i64, i64, f64, Option<f64>)| {
                let mut sim = state.borrow_mut();
                let (index, axis) = target(&sim, piece, axis)?;
                sim.model.r#move(index, axis, dest, speed.unwrap_or(0.0));
                Ok(())
            },
        )?,
    )?;

    // GetPieceRotation(piece), where the piece has turned to so far, in the
    // same radians Turn takes. Zero-K's walkers read their thighs back.
    let state = Rc::clone(sim);
    globals.set(
        "GetPieceRotation",
        lua.create_function(move |_, piece: i64| {
            let sim = state.borrow();
            let [x, y, z] = sim.model.pieces[piece_index(&sim, piece)?].rot;
            Ok((x, y, z))
        })?,
    )?;

    // Scale(piece, scale, speed), which Recoil added. The preview draws no
    // scaling, as the compiled runtime does not, so it says so and goes on.
    let state = Rc::clone(sim);
    globals.set(
        "Scale",
        lua.create_function(move |_, _: MultiValue| {
            state
                .borrow_mut()
                .model
                .note("Scaling a piece does nothing in the preview.".to_string());
            Ok(())
        })?,
    )?;

    // Spin(piece, axis, speed, accel). A spin replaces a turn on the same axis,
    // as it does in the engine: one animation per axis.
    let state = Rc::clone(sim);
    globals.set(
        "Spin",
        lua.create_function(
            move |_, (piece, axis, speed, accel): (i64, i64, f64, Option<f64>)| {
                let mut sim = state.borrow_mut();
                let (index, axis) = target(&sim, piece, axis)?;
                sim.model.spin(index, axis, speed, accel.unwrap_or(0.0));
                Ok(())
            },
        )?,
    )?;

    // StopSpin(piece, axis, decel). No deceleration stops it dead.
    let state = Rc::clone(sim);
    globals.set(
        "StopSpin",
        lua.create_function(move |_, (piece, axis, decel): (i64, i64, Option<f64>)| {
            let mut sim = state.borrow_mut();
            let (index, axis) = target(&sim, piece, axis)?;
            sim.model.stop_spin(index, axis, decel.unwrap_or(0.0));
            Ok(())
        })?,
    )?;

    for (name, hide) in [("Hide", true), ("Show", false)] {
        let state = Rc::clone(sim);
        globals.set(
            name,
            lua.create_function(move |_, piece: i64| {
                let mut sim = state.borrow_mut();
                let index = piece_index(&sim, piece)?;
                sim.model.set_hidden(index, hide);
                Ok(())
            })?,
        )?;
    }

    // `Spring.UnitScript.ShowFlare(piece)`, which draws a muzzle flame at the
    // piece rather than showing it (`LuaUnitScript.cpp:185-186,1512-1520`).
    let state = Rc::clone(sim);
    globals.set(
        "ShowFlare",
        lua.create_function(move |_, piece: i64| {
            let mut sim = state.borrow_mut();
            let index = piece_index(&sim, piece)?;
            let frame = sim.frame;
            sim.limits.keep(0)?;
            sim.model.show_flare(frame, index);
            Ok(())
        })?,
    )?;

    Ok(())
}

fn install_threading(lua: &Lua, sim: &Rc<RefCell<Sim>>) -> mlua::Result<()> {
    let globals = lua.globals();

    // The scheduler starts the thread, so this only records it with the mask it
    // is born with. `StartThread` itself is Lua, because only Lua can make the
    // coroutine and yield to the scheduler. The answer is whether it may yield:
    // from a coroutine the script resumes itself, a yield would go to the
    // script, so the new thread starts once the scheduler's thread next yields,
    // later in the same frame.
    let state = Rc::clone(sim);
    globals.set(
        "__spawn",
        lua.create_function(move |lua, (thread, args): (Thread, MultiValue)| {
            let mut sim = state.borrow_mut();
            let mask = sim.current_mask;
            if sim.spawned.len() >= MAX_THREADS {
                return Err(mlua::Error::RuntimeError(format!(
                    "this script starts more than {MAX_THREADS} threads at once"
                )));
            }
            sim.spawned.push((thread, args.into_iter().collect(), mask));
            Ok(sim.driving.as_ref() == Some(&lua.current_thread()))
        })?,
    )?;

    // Whether there is anything to wait for. The engine asks this before
    // suspending, so a wait on an axis that is not moving costs nothing at all
    // rather than costing a frame.
    let state = Rc::clone(sim);
    globals.set(
        "__needswait",
        lua.create_function(move |_, (piece, axis, kind): (i64, i64, String)| {
            let sim = state.borrow();
            let (index, axis) = target(&sim, piece, axis)?;
            let kind = if kind == "turn" {
                Wait::Turn
            } else {
                Wait::Move
            };
            Ok(sim.model.animating(index, axis, kind))
        })?,
    )?;

    let state = Rc::clone(sim);
    globals.set(
        "Signal",
        lua.create_function(move |_, mask: Value| {
            state.borrow_mut().signalled.push(Mask::of(&mask));
            Ok(())
        })?,
    )?;

    let state = Rc::clone(sim);
    globals.set(
        "SetSignalMask",
        lua.create_function(move |_, mask: Value| {
            let mut sim = state.borrow_mut();
            let mask = Mask::of(&mask);
            sim.mask = Some(mask);
            sim.current_mask = mask;
            Ok(())
        })?,
    )?;

    Ok(())
}

/// The calls a preview cannot honour but must not fail on. Each one is noted
/// the first time it is used, so the panel can say what it left out rather
/// than pretending it did it.
fn install_stubs(lua: &Lua, sim: &Rc<RefCell<Sim>>) -> mlua::Result<()> {
    let globals = lua.globals();
    let name = "ChangeHeading";
    let state = Rc::clone(sim);
    let label = name.to_string();
    globals.set(
        name,
        lua.create_function(move |_, _: MultiValue| {
            state
                .borrow_mut()
                .model
                .note(format!("{label} does nothing in the preview."));
            Ok(())
        })?,
    )?;

    Ok(())
}

/// `SFX_GLOBAL` (`rts/Sim/Units/Scripts/CobDefines.h:20`), which the engine ORs
/// into a generator it looked up by name.
const SFX_GLOBAL: i32 = 16384;

/// What a script announces: effects, debris, sound, and carrying another unit.
///
/// Each is recorded on the frame it happens, for the scrubber to mark, and
/// none is drawn or played. Pieces come in counted from one, as `piece()`
/// hands them out, and the engine subtracts one
/// (`rts/Sim/Units/Scripts/LuaUnitScript.cpp:1422-1503`).
fn install_announcements(lua: &Lua, sim: &Rc<RefCell<Sim>>) -> mlua::Result<()> {
    let globals = lua.globals();

    let state = Rc::clone(sim);
    globals.set(
        "EmitSfx",
        lua.create_function(move |_, (piece, sfx): (i64, Value)| {
            let mut guard = state.borrow_mut();
            let sim = &mut *guard;
            let Some(at) = announced_piece(sim, "EmitSfx", piece) else {
                return Ok(());
            };
            let sfx = match sfx {
                Value::Integer(number) => number as i32,
                Value::Number(number) => number as i32,
                // A generator named rather than numbered, which the engine
                // looks up and marks global (`LuaUnitScript.cpp:1430`).
                Value::String(name) => {
                    sim.model.note(format!(
                        "EmitSfx names the effect {}, which is marked as a global effect because the preview has no list of effects to number it from.",
                        name.to_string_lossy()
                    ));
                    SFX_GLOBAL
                }
                _ => 0,
            };
            sim.limits.keep(0)?;
            sim.model.emit_sfx(sim.frame, at, sfx);
            Ok(())
        })?,
    )?;

    // Explode(piece, flags) throws debris and leaves the piece exactly as it
    // was. A script that wants the piece gone hides it itself.
    let state = Rc::clone(sim);
    globals.set(
        "Explode",
        lua.create_function(move |_, (piece, flags): (i64, Option<i64>)| {
            let mut guard = state.borrow_mut();
            let sim = &mut *guard;
            if let Some(at) = announced_piece(sim, "Explode", piece) {
                sim.limits.keep(0)?;
                sim.model.explode(sim.frame, at, flags.unwrap_or(0) as i32);
            }
            Ok(())
        })?,
    )?;

    // AttachUnit(piece, unit). The engine subtracts one from the piece, so
    // zero and below are the void (`LuaUnitScript.cpp:1445-1457`).
    let state = Rc::clone(sim);
    globals.set(
        "AttachUnit",
        lua.create_function(move |_, (piece, unit): (i64, i64)| {
            let mut guard = state.borrow_mut();
            let sim = &mut *guard;
            let at = if piece < 1 {
                None
            } else {
                let Some(at) = announced_piece(sim, "AttachUnit", piece) else {
                    return Ok(());
                };
                Some(at)
            };
            sim.limits.keep(0)?;
            sim.model
                .attach_unit(sim.frame, unit as i32, at, sim.world.as_ref());
            Ok(())
        })?,
    )?;

    let state = Rc::clone(sim);
    globals.set(
        "DropUnit",
        lua.create_function(move |_, unit: i64| {
            let mut guard = state.borrow_mut();
            let sim = &mut *guard;
            sim.limits.keep(0)?;
            sim.model
                .drop_unit(sim.frame, unit as i32, sim.world.as_ref());
            Ok(())
        })?,
    )?;

    // Answers nothing, as it did when it was a stub. Its name is the first
    // argument, whatever follows it.
    let state = Rc::clone(sim);
    globals.set(
        "PlaySoundFile",
        lua.create_function(move |_, (name, _rest): (Value, MultiValue)| {
            let mut guard = state.borrow_mut();
            let sim = &mut *guard;
            let name = match name {
                Value::String(name) => Some(name.to_string_lossy()),
                _ => None,
            };
            sim.limits.keep(name.as_ref().map_or(0, String::len))?;
            sim.model.play_sound(sim.frame, name);
            Ok(())
        })?,
    )?;

    Ok(())
}

/// The model piece a script's 1-based piece number names, or a note and none
/// when it names no piece of this unit, which the engine reports and ignores.
fn announced_piece(sim: &mut Sim, call: &str, piece: i64) -> Option<usize> {
    let index = usize::try_from(piece - 1)
        .ok()
        .filter(|index| *index < sim.model.pieces.len());
    if index.is_none() {
        sim.model.no_such_piece(call, piece);
    }
    index
}

/// The engine's bitwise functions, which Lua 5.1 has no operators for. Kept to
/// 24 bits as `LuaMathExtra.cpp` keeps them, because a Lua number holds whole
/// numbers exactly only that far.
fn install_bits(lua: &Lua) -> mlua::Result<()> {
    const MASK: u32 = 0x00FF_FFFF;
    let math: Table = lua.globals().get("math")?;
    let fold = |start: u32, op: fn(u32, u32) -> u32| {
        move |_: &Lua, args: MultiValue| {
            let mut result = start;
            for arg in args {
                let n = match arg {
                    Value::Integer(n) => n as i32 as u32,
                    Value::Number(n) => n as i32 as u32,
                    _ => {
                        return Err(mlua::Error::RuntimeError(
                            "the bit functions take numbers".into(),
                        ))
                    }
                };
                result = op(result, n);
            }
            Ok(result & MASK)
        }
    };
    math.set("bit_or", lua.create_function(fold(0, |a, b| a | b))?)?;
    math.set(
        "bit_and",
        lua.create_function(fold(u32::MAX, |a, b| a & b))?,
    )?;
    math.set("bit_xor", lua.create_function(fold(0, |a, b| a ^ b))?)?;
    math.set(
        "bit_inv",
        lua.create_function(|_, n: f64| Ok(!(n as i32 as u32) & MASK))?,
    )?;
    Ok(())
}

/// `math.random`, drawing from the same generator, seed and sequence as the
/// compiled runtime's `RAND`, so a script converted from BOS rolls the same
/// numbers in both previews and they can be compared. Deterministic for the
/// same reason the compiled one is: a preview that changed every time it was
/// played would be impossible to look at.
fn install_random(lua: &Lua) -> mlua::Result<()> {
    let state = Rc::new(Cell::new(0x2545_F491_4F6C_DD1D_u64));
    let next = {
        let state = Rc::clone(&state);
        move || {
            let mut x = state.get();
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            state.set(x);
            x
        }
    };
    let math: Table = lua.globals().get("math")?;
    math.set(
        "random",
        lua.create_function(move |_, (low, high): (Option<f64>, Option<f64>)| {
            let (low, high) = match (low, high) {
                (None, _) => return Ok(Value::Number((next() >> 11) as f64 / (1u64 << 53) as f64)),
                (Some(m), None) => (1, m as i64),
                (Some(m), Some(n)) => (m as i64, n as i64),
            };
            let span = (high - low + 1).max(1) as u64;
            Ok(Value::Integer(low + (next() % span) as i64))
        })?,
    )?;
    math.set(
        "randomseed",
        lua.create_function(move |_, seed: f64| {
            // Zero would leave the generator stuck at zero for good.
            state.set((seed as u64).max(1));
            Ok(())
        })?,
    )?;
    Ok(())
}

/// What a script tells the engine about its unit, and what it is told back.
///
/// A script sets a value and reads it back, and both go by the numbered ids in
/// [`unitvalue`]. Three things can happen to a read, in this order:
///
///  1. the script set it itself, so it gets what it set. A factory asks for its
///     yard to open and then waits for the yard to be open, and answering zero
///     there is a wait that never ends.
///  2. it is one of the questions a finished unit has an answer to, in which
///     case the answer is the one the compiled runtime gives, because the two
///     are being asked the same question by the same number.
///  3. it is about a world the preview has none of, so it is zero and a note.
///     Zero is not a neutral answer and pretending otherwise is how a script
///     ends up believing it is at sea level, so it is worth saying out loud.
fn install_unit_value(lua: &Lua, sim: &Rc<RefCell<Sim>>) -> mlua::Result<()> {
    let globals = lua.globals();

    let state = Rc::clone(sim);
    globals.set(
        "SetUnitValue",
        // A boolean or a number, because the engine takes either and Beyond All
        // Reason's commander writes `SetUnitValue(COB.INBUILDSTANCE, true)`.
        // Anything after it is the packed pair of coordinates the engine takes
        // for the handful of ids that are about where the unit is, which the
        // preview has nothing to say about anyway.
        lua.create_function(move |_, (id, value, _rest): (i64, Value, MultiValue)| {
            if unitvalue::removed_shared(id as i32) {
                state.borrow_mut().model.note(format!(
                    "This script sets shared value {id}, and the engine no longer keeps shared values, so the game ignores it."
                ));
                return Ok(());
            }
            let value = match value {
                Value::Boolean(set) => i32::from(set),
                Value::Integer(number) => number as i32,
                Value::Number(number) => number as i32,
                _ => 0,
            };
            let mut sim = state.borrow_mut();
            if sim.values.insert(id as i32, value).is_none() {
                sim.limits.keep(0)?;
            }
            Ok(())
        })?,
    )?;

    let state = Rc::clone(sim);
    globals.set(
        "GetUnitValue",
        lua.create_function(move |_, (id, p1, p2): (i64, Option<i64>, Option<i64>)| {
            let id = id as i32;
            let (p1, p2) = (p1.unwrap_or(0) as i32, p2.unwrap_or(0) as i32);
            // Noted before anything else answers, so a caller offering
            // controls for this script's unit values sees every id it read,
            // however the read was answered.
            {
                let mut sim = state.borrow_mut();
                let before = sim.asked.len();
                unitvalue::note_asked(&mut sim.asked, id);
                if sim.asked.len() > before {
                    sim.limits.keep(0)?;
                }
            }
            // First, because none of the maths is about the unit and none of it
            // can be set. A `.cob` asks for its arithmetic this way and a Lua
            // script has `math`, so this is mostly here so that the two
            // runtimes cannot answer the same id differently.
            let heading = unitvalue::heading(state.borrow().world.as_ref());
            if let Some(value) = unitvalue::arithmetic_facing(id, p1, p2, heading) {
                return Ok(value);
            }
            if unitvalue::removed_shared(id) {
                state.borrow_mut().model.note(format!(
                    "This script asks for shared value {id}, and the engine no longer keeps shared values, so it reads 0 in the game."
                ));
                return Ok(0);
            }
            let mut sim = state.borrow_mut();
            if id == GAME_FRAME {
                return Ok(sim.frame as i32);
            }
            // Where one of its own pieces is. Counted from 0, unlike every
            // other piece a Lua script names, because the engine hands this
            // argument to `GetUnitVal` untouched (`LuaUnitScript.cpp:1262-1286`).
            // The engine answers with its place in the world, once the unit
            // has turned, tilted to the ground and moved to wherever a drive
            // has taken it.
            if id == unitvalue::PIECE_XZ || id == unitvalue::PIECE_Y {
                let world = sim.world.as_ref();
                let at = usize::try_from(p1)
                    .ok()
                    .and_then(|index| sim.model.piece_position(index))
                    .map(|at| world.map_or(at, |world| world.place(at)));
                let Some(at) = at else {
                    sim.model.note(
                        "This script asks where one of its pieces is, and the preview was not told where this unit's pieces sit.".to_string(),
                    );
                    return Ok(0);
                };
                return Ok(if id == unitvalue::PIECE_Y {
                    (at[1] * 65536.0) as i32
                } else {
                    unitvalue::pack_xz(at[0], at[2])
                });
            }
            // Where a unit is and how big, from the scene the latest event
            // brought. Before the stored values, because a script cannot set
            // these.
            if let Some(answer) = unitvalue::world(
                id,
                p1,
                sim.world.as_ref(),
                sim.model.passenger.at(),
                sim.model.awaiting_build,
            ) {
                if let Some(note) = answer.note {
                    sim.model.note(note);
                }
                return Ok(answer.value);
            }
            if let Some(answer) = unitvalue::relation(id, p1, sim.world.as_ref(), &sim.model, sim.frame) {
                if let Some(note) = answer.note {
                    sim.model.note(note);
                }
                return Ok(answer.value);
            }
            // A driven unit's heading and speed are the move type's, whatever
            // the panel set.
            if let Some(value) = unitvalue::driven(id, p1, sim.world.as_ref()) {
                return Ok(value);
            }
            if let Some(value) = sim.values.get(&id) {
                return Ok(*value);
            }
            if let Some(value) = unitvalue::known(id) {
                return Ok(value);
            }
            sim.model.note(format!(
                "This script asks the world for value {id}, and the preview has no world to ask."
            ));
            Ok(0)
        })?,
    )?;

    // The names the engine puts in every unit script's environment, so a script
    // can ask for `COB.YARD_OPEN` rather than for 18.
    let cob = lua.create_table()?;
    for (name, id) in unitvalue::NAMES {
        cob.set(*name, *id)?;
    }
    globals.set("COB", cob)
}

/// `include`, over the library files the caller read out of the unit's game.
///
/// A game may keep half its animation in a shared library and have every unit
/// pull it in, which is Beyond All Reason's house style: `coralab.lua` opens
/// with `include("include/util.lua")` and then starts a thread on a function
/// that lives in it. Without the file the function is nil and the script stops
/// on the line that calls it.
///
/// The preview has no archive to read, so the files come in with the script,
/// read at import by whoever had the game open. `sources` is keyed by the name
/// the script asks for, folded the way the engine's VFS folds a path, because
/// that name is all a script ever says about a file.
///
/// What the framework does, from `MemoizedInclude` in
/// `LuaGadgets/Gadgets/unit_script.lua`, and what this does with it:
///
/// - the chunk runs in the unit's own environment, which here is the sandbox's
///   globals, so a library defining a global defines it for the script.
/// - what the chunk returns is what `include` returns, because a game
///   assigning `common = include("...")` needs the value rather than the
///   globals.
/// - a file that will not load is logged and answers nothing. That is a note
///   here, for the same reason the sound calls are notes: a preview that
///   stopped would say less than one that carries on and says what it skipped.
/// - a file that loads and then throws takes the caller down with it, which is
///   plain Lua and is what the framework does too.
fn install_include(
    lua: &Lua,
    sim: &Rc<RefCell<Sim>>,
    includes: &HashMap<String, String>,
) -> mlua::Result<()> {
    let sources: HashMap<String, String> = includes
        .iter()
        .map(|(name, text)| (fold_include(name), text.clone()))
        .collect();
    let state = Rc::clone(sim);
    lua.globals().set(
        "include",
        lua.create_function(move |lua, name: String| {
            let limits = Rc::clone(&state.borrow().limits);
            let _deeper = limits.enter()?;
            let Some(source) = sources.get(&fold_include(&name)) else {
                state.borrow_mut().model.note(format!(
                    "include(\"{name}\") read nothing: the preview does not have that file, so whatever it defines is missing."
                ));
                return Ok(MultiValue::new());
            };
            let chunk = lua
                .load(source.as_str())
                .set_name(&name)
                .set_mode(ChunkMode::Text)
                .into_function();
            match chunk {
                Ok(chunk) => chunk.call::<MultiValue>(()),
                Err(error) => {
                    limits.caught(&error)?;
                    state.borrow_mut().model.note(format!(
                        "include(\"{name}\") could not be loaded: {}",
                        describe(&error)
                    ));
                    Ok(MultiValue::new())
                }
            }
        })?,
    )
}

/// One name for a file, whatever the script spelled it as.
///
/// Case and separators both, because an archive's paths are folded that way and
/// a script written on Windows names a file with backslashes.
fn fold_include(name: &str) -> String {
    name.trim().replace('\\', "/").to_lowercase()
}

/// The Lua half of the API: the calls that suspend a thread.
///
/// These have to be Lua rather than Rust, because a Rust function cannot yield
/// across the C boundary in Lua 5.1. Each one hands the scheduler a kind and
/// its arguments, and the scheduler decides when the thread comes back.
fn bootstrap(lua: &Lua) -> mlua::Result<()> {
    lua.load(
        r#"
        function Sleep(ms) coroutine.yield("sleep", ms or 0) end
        function WaitForTurn(piece, axis)
            if __needswait(piece, axis, "turn") then coroutine.yield("turn", piece, axis) end
        end
        function WaitForMove(piece, axis)
            if __needswait(piece, axis, "move") then coroutine.yield("move", piece, axis) end
        end
        -- Nothing scales in the preview, so there is never a scale to wait for.
        function WaitForScale(piece) return false end
        function IsInTurn(piece, axis) return __needswait(piece, axis, "turn") end
        function IsInMove(piece, axis) return __needswait(piece, axis, "move") end
        function IsInScale(piece) return false end
        -- The engine runs the new thread at once, until it first waits, and
        -- only then returns (`unit_script.lua:384-405`). Yielding hands the
        -- scheduler the new thread to run before this one carries on.
        function StartThread(fn, ...)
            if __spawn(coroutine.create(fn), ...) then coroutine.yield("start") end
        end
        "#,
    )
    .set_name("unitscript:bootstrap")
    .exec()
}

#[path = "unitscript_game.rs"]
mod game;

#[cfg(test)]
#[path = "unitscript_tests.rs"]
mod tests;
