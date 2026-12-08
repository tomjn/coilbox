//! What a track holds, as whole numbers in the file's own units.
//!
//! Positions, offsets and heights are position steps. Velocities are velocity
//! steps. Angles are 65,536ths of a turn. Health and build progress are
//! 0 to 65,535. A [`crate::Quantiser`] converts to and from real values.
//!
//! Every key has an absolute frame. The file stores offsets from a window's
//! first frame, and the reader adds the window's start back.
//!
//! A reference to another unit or projectile is a serial number in a
//! [`crate::Track`] that is being written. In a [`crate::Window`] that has
//! been read it is an index in the window's own list, because that is what the
//! file stores. [`crate::Window::units`] and [`crate::Window::projectiles`]
//! give the serial for an index.

/// A unit's rotation in the smallest three form.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Rotation {
    /// Which component of `(x, y, z, w)` is dropped, 0 to 3.
    pub dropped: u8,
    /// The other three, in order, as signed whole numbers.
    pub kept: [i16; 3],
}

/// Anything with a frame.
pub trait Keyed {
    fn frame(&self) -> u32;
    fn set_frame(&mut self, frame: u32);
}

macro_rules! keyed {
    ($($t:ty),*) => {$(
        impl Keyed for $t {
            fn frame(&self) -> u32 { self.frame }
            fn set_frame(&mut self, frame: u32) { self.frame = frame; }
        }
    )*};
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransformKey {
    pub frame: u32,
    pub position: [i32; 3],
    pub rotation: Rotation,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StatusKey {
    pub frame: u32,
    /// As a fraction of the unit's maximum at that frame, 65,535 for full.
    pub health: u16,
    /// 65,535 for complete.
    pub build_progress: u16,
    /// See [`status_flag`].
    pub flags: u8,
    /// Its shield's charge as a fraction of the shield's full power, 65,535
    /// for full. 0 for a unit with no shield.
    pub shield: u16,
    /// How many shots its stockpile holds. 0 for a unit that does not
    /// stockpile.
    pub stockpile: u16,
    /// Every unit rules parameter the unit had a number for at this frame,
    /// in rising order of index. A parameter it has no number for yet is not
    /// in the list, which is not the same as one that is 0.
    pub params: Vec<UnitParam>,
    /// Every ally team that had the unit in line of sight or on radar at this
    /// frame, in rising order of ally team (issue #5631). Empty for a unit no
    /// ally team could see, and for every unit of a track recorded without
    /// sight.
    pub sight: Vec<Sight>,
}

/// One ally team's sight of a unit on a [`StatusKey`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Sight {
    pub ally_team: u8,
    /// See [`sight_flag`]. Never 0: an ally team that sees nothing of the
    /// unit is not in the list.
    pub flags: u8,
}

/// The bits of a [`Sight`]'s flags.
pub mod sight_flag {
    /// The ally team has the unit in line of sight.
    pub const LOS: u8 = 1;
    /// The ally team has the unit on radar.
    pub const RADAR: u8 = 2;
}

/// One unit rules parameter's number on a [`StatusKey`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UnitParam {
    /// Its index in [`Info::unit_params`].
    pub index: u8,
    /// The bits of the float. [`UnitParam::value`] gives the number.
    pub bits: u32,
}

impl UnitParam {
    pub fn new(index: u8, value: f32) -> Self {
        // Nothing and minus nothing are one value, and have to compare as one.
        let value = if value == 0.0 { 0.0 } else { value };
        Self {
            index,
            bits: value.to_bits(),
        }
    }

    pub fn value(&self) -> f32 {
        f32::from_bits(self.bits)
    }
}

/// The bits of a [`StatusKey`]'s flags.
pub mod status_flag {
    /// The unit is switched on.
    pub const ON: u8 = 1;
    /// The unit is cloaked.
    pub const CLOAKED: u8 = 2;
    /// The unit is paralysed.
    pub const STUNNED: u8 = 4;
    /// A transport is carrying the unit.
    pub const CARRIED: u8 = 8;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TargetKey {
    pub frame: u32,
    /// 0 nothing, 1 a unit, 2 a feature, 4 a projectile, 16 building or
    /// repairing a unit, 17 reclaiming a unit, 18 reclaiming a feature,
    /// 19 resurrecting a feature, 20 capturing a unit, 128 a position,
    /// 129 terraforming at a position.
    pub kind: u8,
    /// A unit, projectile or feature, by the numbering in the module note.
    /// Features are always an index in the features list. 0 when the kind has
    /// none.
    pub reference: u32,
    /// For builder work, the build power in use, 255 for full. 0 for a weapon.
    pub build_power: u8,
    /// Used when `kind` is 128 or more, otherwise 0.
    pub position: [i32; 3],
}

/// One weapon's target over time, or the builder work when `weapon` is 0.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TargetTrack {
    /// The weapon number from 1, or 0 for builder work.
    pub weapon: u8,
    pub keys: Vec<TargetKey>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PoseKey {
    pub frame: u32,
    /// Turn about x, y and z in 65,536ths of a turn. Not reduced to one turn.
    /// In a written track a window shifts them by whole turns.
    pub angles: [i32; 3],
    /// Offset from the piece's rest position, in position steps.
    pub offsets: [i32; 3],
}

/// One aiming piece of one unit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PoseTrack {
    /// An index into the posed piece names of the unit's definition.
    pub piece: u16,
    pub keys: Vec<PoseKey>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QueueItem {
    pub unit_def: u16,
    pub x: i32,
    pub z: i32,
    /// 0 to 3.
    pub facing: u8,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QueueKey {
    pub frame: u32,
    pub items: Vec<QueueItem>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectileKey {
    pub frame: u32,
    pub position: [i32; 3],
    pub velocity: [i32; 3],
}

/// A unit's team from `frame` on, until its next key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TeamKey {
    pub frame: u32,
    pub team: u8,
}

/// One number of a team's, or of the game's, at one frame: what a team holds,
/// its storage, a rules parameter. The number is a 32 bit float, which is what
/// the engine holds, kept as its bits so that two keys compare exactly.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ValueKey {
    pub frame: u32,
    /// The bits of the float. [`ValueKey::value`] gives the number.
    pub bits: u32,
}

impl ValueKey {
    pub fn new(frame: u32, value: f32) -> Self {
        // Nothing and minus nothing are one value, and have to compare as one.
        let value = if value == 0.0 { 0.0 } else { value };
        Self {
            frame,
            bits: value.to_bits(),
        }
    }

    pub fn value(&self) -> f32 {
        f32::from_bits(self.bits)
    }
}

/// What a [`ValueTrack`] holds, as the file's code for it.
pub mod value_code {
    /// What the team holds of a resource. The eight that follow are in the
    /// order `Spring.GetTeamResources` answers in.
    pub const HELD: u16 = 0;
    pub const STORAGE: u16 = 1;
    pub const PULL: u16 = 2;
    pub const INCOME: u16 = 3;
    pub const EXPENSE: u16 = 4;
    /// The share level, a fraction from 0 to 1.
    pub const SHARE: u16 = 5;
    pub const SENT: u16 = 6;
    pub const RECEIVED: u16 = 7;
    pub const EXCESS: u16 = 8;
    /// Added to one of the nine above for energy. Metal adds nothing.
    pub const ENERGY: u16 = 16;
    /// A rules parameter: this plus its index in the info chunk's team
    /// parameter names, or in its game parameter names for [`super::NO_TEAM`].
    pub const PARAMETER: u16 = 256;
}

/// The team of a [`ValueTrack`] that belongs to the game and to no team.
pub const NO_TEAM: u8 = 255;

/// One number of one team over time, or of the game when `team` is
/// [`NO_TEAM`]. It runs in a straight line between keys.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValueTrack {
    pub team: u8,
    /// See [`value_code`].
    pub code: u16,
    pub keys: Vec<ValueKey>,
}

impl ValueTrack {
    /// Whether the track is a rules parameter and not a resource. A resource
    /// with no track is 0, and a parameter with none was never set.
    pub fn is_parameter(&self) -> bool {
        self.code >= value_code::PARAMETER
    }
}

keyed!(
    TransformKey,
    StatusKey,
    TargetKey,
    PoseKey,
    QueueKey,
    ProjectileKey,
    ValueKey,
    TeamKey
);

/// One unit, over the whole match when written and over one window when read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Unit {
    /// The engine's unit id. The engine reuses these, so `serial` is what
    /// tells two units apart.
    pub engine_id: u16,
    /// Counts from 0 in order of first appearance in the match. A track
    /// being written must give each unit its own.
    pub serial: u32,
    pub unit_def: u16,
    /// The team at `first_frame`. [`Unit::teams`] has each change after it.
    pub team: u8,
    /// The first and last frame at which the unit exists.
    pub first_frame: u32,
    pub last_frame: u32,
    /// At least one key.
    pub transform: Vec<TransformKey>,
    /// At least one key.
    pub status: Vec<StatusKey>,
    pub targets: Vec<TargetTrack>,
    pub poses: Vec<PoseTrack>,
    pub queue: Vec<QueueKey>,
    /// Each time the unit changed team after `first_frame`: given to an ally,
    /// or captured. A team holds until the next key. Empty for a unit that
    /// stayed on one team.
    pub teams: Vec<TeamKey>,
}

impl Unit {
    /// The team the unit was on at `frame`.
    pub fn team_at(&self, frame: u32) -> u8 {
        let upto = self.teams.partition_point(|k| k.frame <= frame);
        match upto {
            0 => self.team,
            n => self.teams[n - 1].team,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Projectile {
    /// Counts from 0 in order of first appearance in the match.
    pub serial: u32,
    /// 65,535 for a projectile with no weapon, which is debris.
    pub weapon_def: u16,
    pub team: u8,
    /// The unit that fired it.
    pub shooter: Option<u32>,
    pub first_frame: u32,
    pub last_frame: u32,
    /// At least one key.
    pub keys: Vec<ProjectileKey>,
}

/// A feature, listed once for the whole match.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Feature {
    pub engine_id: u16,
    pub feature_def: u16,
    /// 255 for none.
    pub team: u8,
    /// Bit 0: it was there before the first frame. Bit 1: it was still there
    /// after the last frame.
    pub flags: u8,
    pub first_frame: u32,
    pub last_frame: u32,
    pub position: [i32; 3],
    pub rotation: Rotation,
    /// The whole metal it held when the recorder first saw it, rounded. For a
    /// wreck that is its worth before any reclaim. A track from a recorder
    /// before version 8 has none.
    pub metal: Option<u32>,
}

impl Feature {
    /// A feature exists at frame `f` when `first <= f <= last`.
    pub fn exists_at(&self, frame: u32) -> bool {
        self.first_frame <= frame && frame <= self.last_frame
    }
}

/// One change to one heightmap corner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TerrainRow {
    pub frame: u32,
    /// Heightmap corners, which are 8 elmos apart.
    pub x: u16,
    pub z: u16,
    /// In position steps.
    pub before: i32,
    pub after: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Team {
    pub id: u8,
    pub ally_team: u8,
    /// Bit 0 is set for an AI team. Bit 1 is set for the Gaia team, which
    /// a track thinned before #3967 never sets.
    pub flags: u8,
    pub colour: [u8; 3],
    pub side: String,
    pub leader: String,
}

/// The posed pieces of one unit definition, by name.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PosedPieces {
    /// An index in `unit_defs`.
    pub unit_def: u16,
    pub pieces: Vec<String>,
}

/// What the engine said about one unit definition in the recorded match, with
/// the match's mod options applied (issue #5634). Each number is the engine's
/// 32 bit float, and 0 where the definition has none of it: no shield, no
/// weapon, no radar.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct UnitType {
    /// The id the engine gave the definition in the recorded match. It is the
    /// `def` on the event log's lines from the same run, and means nothing in
    /// another build of the game.
    pub engine_id: u16,
    /// It moves: its speed is above 0. A building does not.
    pub mobile: bool,
    /// The definition says it builds.
    pub builder: bool,
    /// It has a build menu.
    pub builds: bool,
    /// It has a weapon, a shield included.
    pub armed: bool,
    /// It can fly: the engine's `canFly`. A track from before recorder
    /// version 9 says no for every unit type.
    pub flies: bool,
    /// The map icon the engine draws it with. The engine gives `default` to a
    /// definition that names none.
    pub icon_type: String,
    pub metal_cost: f32,
    pub energy_cost: f32,
    /// The engine's `buildTime`: a builder whose `workerTime` is 1 takes this
    /// many seconds.
    pub build_time: f32,
    pub health: f32,
    /// Its largest shield's radius in elmos and full power.
    pub shield_radius: f32,
    pub shield_power: f32,
    /// How near an enemy must be to uncloak it, in elmos.
    pub decloak_distance: f32,
    /// Its longest weapon's range in elmos.
    pub max_weapon_range: f32,
    pub sight_distance: f32,
    pub radar_distance: f32,
    pub sonar_distance: f32,
    pub radar_distance_jam: f32,
    pub sonar_distance_jam: f32,
    pub seismic_distance: f32,
    pub transport_capacity: f32,
    pub metal_make: f32,
    pub energy_make: f32,
    pub makes_metal: f32,
    pub extracts_metal: f32,
    pub wind_generator: f32,
    pub tidal_generator: f32,
    pub metal_upkeep: f32,
    pub energy_upkeep: f32,
    pub metal_storage: f32,
    pub energy_storage: f32,
    /// The definition's `customParams.income_energy`, `income_metal` and
    /// `metal_extractor_mult`, which a game declares when its own Lua pays the
    /// income, as Zero-K does.
    pub income_energy: f32,
    pub income_metal: f32,
    pub metal_extractor_mult: f32,
}

/// One number of a [`UnitType`]: its column in the info chunk, the name the
/// engine's Lua gives it, and the field.
pub struct UnitTypeNumber {
    pub column: u16,
    pub name: &'static str,
    pub get: fn(&UnitType) -> f32,
    pub set: fn(&mut UnitType, f32),
}

macro_rules! unit_type_numbers {
    ($($column:literal $name:literal $field:ident),* $(,)?) => {
        /// Every number of a [`UnitType`], in the order of its columns.
        pub const UNIT_TYPE_NUMBERS: &[UnitTypeNumber] = &[$(UnitTypeNumber {
            column: $column,
            name: $name,
            get: |t| t.$field,
            set: |t, v| t.$field = v,
        }),*];
    };
}

unit_type_numbers! {
    191 "metalCost" metal_cost,
    192 "energyCost" energy_cost,
    193 "buildTime" build_time,
    194 "health" health,
    195 "shieldRadius" shield_radius,
    196 "shieldPower" shield_power,
    197 "decloakDistance" decloak_distance,
    198 "maxWeaponRange" max_weapon_range,
    199 "sightDistance" sight_distance,
    200 "radarDistance" radar_distance,
    201 "sonarDistance" sonar_distance,
    202 "radarDistanceJam" radar_distance_jam,
    203 "sonarDistanceJam" sonar_distance_jam,
    204 "seismicDistance" seismic_distance,
    205 "transportCapacity" transport_capacity,
    206 "metalMake" metal_make,
    207 "energyMake" energy_make,
    208 "makesMetal" makes_metal,
    209 "extractsMetal" extracts_metal,
    210 "windGenerator" wind_generator,
    211 "tidalGenerator" tidal_generator,
    212 "metalUpkeep" metal_upkeep,
    213 "energyUpkeep" energy_upkeep,
    214 "metalStorage" metal_storage,
    215 "energyStorage" energy_storage,
    216 "incomeEnergy" income_energy,
    217 "incomeMetal" income_metal,
    218 "metalExtractorMult" metal_extractor_mult,
}

/// The bits of a [`UnitType`]'s flags column.
pub mod unit_type_flag {
    pub const MOBILE: u8 = 1;
    pub const BUILDER: u8 = 2;
    pub const BUILDS: u8 = 4;
    pub const ARMED: u8 = 8;
    pub const FLIES: u8 = 16;
}

/// Names, teams and the map. Every other part of the file refers to a
/// definition by its index in these lists, counting from 0.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Info {
    pub engine_version: String,
    /// The game's name and version.
    pub game: String,
    pub map: String,
    /// The name and version of the program that wrote the file.
    pub writer: String,
    pub unit_defs: Vec<String>,
    /// Each unit definition's footprint in elmos, in the order of `unit_defs`:
    /// its size across the unit, then along the way it faces. Empty in a track
    /// written before recorder version 3, which has none.
    pub unit_footprints: Vec<[u16; 2]>,
    /// What the engine said about each unit definition, in the order of
    /// `unit_defs`. Empty in a track written before recorder version 6, which
    /// has none.
    pub unit_types: Vec<UnitType>,
    pub weapon_defs: Vec<String>,
    pub feature_defs: Vec<String>,
    pub posed_pieces: Vec<PosedPieces>,
    pub teams: Vec<Team>,
    /// The map's size along x and z in elmos.
    pub map_size: [u32; 2],
    /// The names of the team rules parameters the track holds. A
    /// [`ValueTrack`] names one by its index here. Empty in a track written
    /// before recorder version 4, and for a game whose adapter names none.
    pub team_params: Vec<String>,
    /// The names of the game rules parameters the track holds.
    pub game_params: Vec<String>,
    /// The names of the unit rules parameters the track holds. A
    /// [`UnitParam`] names one by its index here. Empty in a track written
    /// before recorder version 10, and for a game whose adapter names none.
    pub unit_params: Vec<String>,
}
