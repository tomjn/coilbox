//! Shared by the integration tests: a small deterministic generator of tracks
//! and a reader wrapper that records which byte ranges were read.

#![allow(dead_code)]

use coilbox_track::*;
use std::cell::RefCell;
use std::io::{Read, Seek, SeekFrom};
use std::rc::Rc;

/// xorshift64*. Deterministic, so a failing case can be replayed from its seed.
pub struct Rng(pub u64);

impl Rng {
    pub fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    /// A number in `0..n`.
    pub fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }

    /// A number in `lo..=hi`.
    pub fn range(&mut self, lo: i64, hi: i64) -> i64 {
        lo + self.below((hi - lo + 1) as u64) as i64
    }

    /// A number in `0.0..1.0`.
    pub fn unit(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
}

/// The byte ranges a reader has handed out, as start and end.
pub type ReadLog = Rc<RefCell<Vec<(u64, u64)>>>;

/// Wraps a reader and records every byte range it hands out.
pub struct Recording<R> {
    inner: R,
    pub reads: ReadLog,
}

impl<R: Read + Seek> Recording<R> {
    pub fn new(inner: R) -> (Self, ReadLog) {
        let reads = Rc::new(RefCell::new(Vec::new()));
        (
            Self {
                inner,
                reads: reads.clone(),
            },
            reads,
        )
    }
}

impl<R: Read + Seek> Read for Recording<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let at = self.inner.stream_position()?;
        let n = self.inner.read(buf)?;
        if n > 0 {
            self.reads.borrow_mut().push((at, at + n as u64));
        }
        Ok(n)
    }
}

impl<R: Read + Seek> Seek for Recording<R> {
    fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
        self.inner.seek(pos)
    }
}

pub fn settings(first: u32, last: u32, window_length: u32) -> Settings {
    Settings {
        first_frame: first,
        last_frame: last,
        window_length,
        ..Settings::default()
    }
}

fn walk(rng: &mut Rng, v: i32, spread: i64) -> i32 {
    (v as i64 + rng.range(-spread, spread)) as i32
}

fn random_rotation(rng: &mut Rng, q: &Quantiser) -> Rotation {
    let v = [
        rng.unit() - 0.5,
        rng.unit() - 0.5,
        rng.unit() - 0.5,
        rng.unit() - 0.5,
    ];
    q.rotation(v)
}

/// A rotation a little way from `from`. Thinned keys sit within a tolerance of
/// each other, so real turns between keys are small. A blend that restarts at
/// a window edge only matches the whole curve to within rounding for small
/// turns.
fn nearby_rotation(rng: &mut Rng, q: &Quantiser, from: &Rotation) -> Rotation {
    let mut v = q.rotation_value(from);
    for c in &mut v {
        *c += (rng.unit() - 0.5) * 0.06;
    }
    q.rotation(v)
}

/// Strictly increasing frames inside `first..=last`, a random gap apart.
fn frames(rng: &mut Rng, first: u32, last: u32, max_gap: u32) -> Vec<u32> {
    let mut out = vec![first];
    let mut f = first;
    loop {
        f += 1 + rng.below(max_gap as u64) as u32;
        if f > last {
            break;
        }
        out.push(f);
    }
    out
}

/// A unit type for each of [`random_track`]'s three definitions. Every number
/// of every type differs, so a number read from the wrong column shows.
pub fn unit_types() -> Vec<UnitType> {
    (0..3u16)
        .map(|i| {
            let mut t = UnitType {
                engine_id: 10 + i,
                mobile: i == 1,
                builder: i == 0,
                builds: i == 0,
                armed: i != 2,
                icon_type: ["commander", "kbot", "energy"][i as usize].into(),
                ..UnitType::default()
            };
            for (n, number) in UNIT_TYPE_NUMBERS.iter().enumerate() {
                (number.set)(&mut t, 1000.0 * f32::from(i) + n as f32 + 0.25);
            }
            t
        })
        .collect()
}

/// A track with a few units that live for the whole match (the anchors, which
/// everything else may target), units that come and go, projectiles, and
/// terrain. `windows` is the number of windows and `window_length` their
/// length. The last window is cut short so the partial window is covered.
pub fn random_track(seed: u64, windows: u32, window_length: u32, units: usize) -> Track {
    let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
    // The states of issue #5627 come from a generator of their own, so the
    // tracks made before them, and the fixture the Lua reader is checked
    // against, keep every other value.
    let mut states = Rng(seed.wrapping_mul(0xD1B5_4A32_D192_ED03) | 1);
    let first = 100;
    let last = first + (windows - 1) * window_length + window_length / 3 + 1;
    let settings = settings(first, last, window_length);
    let q = Quantiser::new(
        settings.position_shift,
        settings.velocity_shift,
        settings.rotation_bits,
    )
    .unwrap();
    let mut track = Track::new(settings);
    track.info.engine_version = "test engine".into();
    track.info.game = "test game 1".into();
    track.info.map = "test map".into();
    track.info.writer = "coilbox-track tests".into();
    track.info.unit_defs = vec!["armcom".into(), "armpw".into(), "armsolar".into()];
    track.info.unit_footprints = vec![[32, 32], [32, 48], [80, 64]];
    track.info.unit_types = unit_types();
    track.info.weapon_defs = vec!["laser".into(), "missile".into()];
    track.info.feature_defs = vec!["rock".into()];
    track.info.posed_pieces = vec![PosedPieces {
        unit_def: 1,
        pieces: vec!["turret".into(), "barrel".into(), "arm".into()],
    }];
    track.info.teams = vec![Team {
        id: 0,
        ally_team: 0,
        flags: 0,
        colour: [255, 0, 0],
        side: "arm".into(),
        leader: "Leader".into(),
    }];
    track.info.map_size = [4096, 4096];

    for i in 0..5 {
        track.features.push(Feature {
            engine_id: i,
            feature_def: 0,
            team: if i == 0 { 255 } else { 0 },
            flags: 0,
            first_frame: first,
            last_frame: last,
            position: [i as i32 * 800, 100, 400],
            rotation: random_rotation(&mut rng, &q),
            metal: Some(i as u32 * 25),
        });
    }

    // Serials 0 to 2 are the anchors. Targets only ever name an anchor, so a
    // reference never points at a unit that is missing from the window.
    for serial in 0..units as u32 {
        let (f0, f1) = if serial < 3 {
            (first, last)
        } else {
            let a = first + rng.below((last - first) as u64) as u32;
            let b = a + rng.below((last - a) as u64 + 1) as u32;
            (a, b)
        };
        let mut unit = Unit {
            engine_id: serial as u16 + 7000,
            serial,
            unit_def: (serial % 3) as u16,
            team: 0,
            first_frame: f0,
            last_frame: f1,
            transform: vec![],
            status: vec![],
            targets: vec![],
            poses: vec![],
            queue: vec![],
            teams: vec![],
        };
        let mut pos = [
            rng.range(0, 30000) as i32,
            rng.range(0, 3000) as i32,
            rng.range(0, 30000) as i32,
        ];
        let mut rotation = random_rotation(&mut rng, &q);
        for f in frames(&mut rng, f0, f1, 60) {
            rotation = nearby_rotation(&mut rng, &q, &rotation);
            // Mostly small moves, now and then a jump too big for 16 bits.
            let spread = if rng.below(20) == 0 { 90_000 } else { 400 };
            for p in &mut pos {
                *p = walk(&mut rng, *p, spread).clamp(-1_000_000, 1_000_000);
            }
            unit.transform.push(TransformKey {
                frame: f,
                position: pos,
                rotation,
            });
        }
        let mut health = 40_000u16;
        for f in frames(&mut rng, f0, f1, 120) {
            health = (health as i64 + rng.range(-9000, 9000)).clamp(0, 65535) as u16;
            unit.status.push(StatusKey {
                frame: f,
                health,
                build_progress: rng.range(0, 65535) as u16,
                flags: rng.below(2) as u8 | (states.below(8) as u8) << 1,
                shield: states.range(0, 65535) as u16,
                stockpile: states.below(3) as u16,
                params: Vec::new(),
                sight: Vec::new(),
            });
        }
        for weapon in 0..=2u8 {
            if rng.below(3) == 0 {
                continue;
            }
            let mut keys = vec![];
            for f in frames(&mut rng, f0, f1, 200) {
                let kind = [0u8, 1, 2, 4, 16, 128, 129][rng.below(7) as usize];
                let reference = match kind {
                    1 | 16 => rng.below(3) as u32,
                    2 => rng.below(5) as u32,
                    4 => 0,
                    _ => 0,
                };
                keys.push(TargetKey {
                    frame: f,
                    kind,
                    reference,
                    build_power: if weapon == 0 { rng.below(256) as u8 } else { 0 },
                    position: if kind >= 128 {
                        [
                            rng.range(0, 30000) as i32,
                            rng.range(0, 3000) as i32,
                            rng.range(0, 30000) as i32,
                        ]
                    } else {
                        [0; 3]
                    },
                });
            }
            unit.targets.push(TargetTrack { weapon, keys });
        }
        if unit.unit_def == 1 {
            for piece in 0..3u16 {
                let mut keys = vec![];
                let mut angles = [0i32; 3];
                let mut offsets = [0i32; 3];
                let spin = rng.below(2) == 0;
                for f in frames(&mut rng, f0, f1, 20) {
                    for a in &mut angles {
                        // A spinning piece gains many turns over the match.
                        *a += if spin {
                            rng.range(1000, 40_000) as i32
                        } else {
                            rng.range(-2000, 2000) as i32
                        };
                    }
                    for o in &mut offsets {
                        *o = walk(&mut rng, *o, 30);
                    }
                    keys.push(PoseKey {
                        frame: f,
                        angles,
                        offsets,
                    });
                }
                unit.poses.push(PoseTrack { piece, keys });
            }
        }
        for f in frames(&mut rng, f0, f1, 300) {
            let n = rng.below(3) as usize;
            unit.queue.push(QueueKey {
                frame: f,
                items: (0..n)
                    .map(|_| QueueItem {
                        unit_def: rng.below(3) as u16,
                        x: rng.range(0, 30000) as i32,
                        z: rng.range(0, 30000) as i32,
                        facing: rng.below(4) as u8,
                    })
                    .collect(),
            });
        }
        track.units.push(unit);
    }

    for serial in 0..(units as u32 * 2) {
        let (f0, f1) = if serial == 0 {
            (first, last)
        } else {
            let a = first + rng.below((last - first) as u64) as u32;
            (a, a + rng.below(((last - a) as u64).min(90) + 1) as u32)
        };
        let mut pos = [
            rng.range(0, 30000) as i32,
            rng.range(0, 3000) as i32,
            rng.range(0, 30000) as i32,
        ];
        let mut keys = vec![];
        let mut fs = frames(&mut rng, f0, f1, 25);
        if *fs.last().unwrap() != f1 {
            fs.push(f1);
        }
        for f in fs {
            let vel = [
                rng.range(-5000, 5000) as i32,
                rng.range(-5000, 5000) as i32,
                rng.range(-5000, 5000) as i32,
            ];
            for p in &mut pos {
                *p = walk(&mut rng, *p, 900);
            }
            keys.push(ProjectileKey {
                frame: f,
                position: pos,
                velocity: vel,
            });
        }
        track.projectiles.push(Projectile {
            serial,
            weapon_def: if serial % 4 == 3 {
                65535
            } else {
                (serial % 2) as u16
            },
            team: 0,
            shooter: if serial % 3 == 0 {
                Some(serial % units as u32)
            } else {
                None
            },
            first_frame: f0,
            last_frame: f1,
            keys,
        });
    }

    // A few points that change several times, so rule 3 has work to do.
    let span = last - first;
    for _ in 0..200u32 {
        let x = rng.below(6) as u16;
        let z = rng.below(6) as u16;
        track.terrain.push(TerrainRow {
            frame: first + rng.below(span as u64 + 1) as u32,
            x,
            z,
            before: 800 + (x as i32 + z as i32) * 8,
            after: 800 + rng.range(-600, 600) as i32,
        });
    }

    // Team resources and rules parameters. They come last, so that everything
    // above is what the same seed made before a track had them.
    // A track with them is from recorder version 4 or later, which is how a
    // reader knows a resource with no track is 0 and not unrecorded.
    track.settings.recorder_version = 4;
    track.settings.value_tolerance = 0.5;
    track.settings.value_fraction = 1.0 / 1024.0;
    track.info.team_params = vec!["supplyUsed".into(), "researchPoints".into()];
    track.info.game_params = vec!["wave".into()];
    let energy = value_code::ENERGY;
    let parameter = value_code::PARAMETER;
    let walked = |rng: &mut Rng, from: u32, to: u32, start: f32, spread: i64| {
        let mut value = start;
        frames(rng, from, to, 40)
            .into_iter()
            .map(|f| {
                // Sixteenths, so a float holds every value exactly.
                value = (value + rng.range(-spread, spread) as f32 / 16.0).max(0.0);
                ValueKey::new(f, value)
            })
            .collect::<Vec<_>>()
    };
    let second_window = first + window_length;
    let third_window = (first + 2 * window_length).min(last);
    let values = [
        // What team 0 holds, over the whole match.
        (0, value_code::HELD, first, last, 1000.0, 400),
        (0, energy + value_code::HELD, first, last, 5000.0, 4000),
        (0, value_code::INCOME, first, last, 9.0, 8),
        (0, energy + value_code::EXPENSE, first, last, 23.0, 30),
        // Nothing until part way through the second window, so the first
        // window has no track for it.
        (
            0,
            value_code::EXCESS,
            second_window + window_length / 2,
            last,
            3.0,
            40,
        ),
        // A rules parameter from the first frame, one that is first set part
        // way through the second window, and one of the game's that is first
        // set on the edge between two windows.
        (0, parameter, first, last, 3.0, 16),
        (
            0,
            parameter + 1,
            second_window + window_length / 3,
            last,
            216.0,
            64,
        ),
        (NO_TEAM, parameter, third_window, last, 1.0, 16),
    ];
    for (team, code, from, to, start, spread) in values {
        // A match of one window ends before some of these would start.
        let from = from.min(last);
        let mut keys = walked(&mut rng, from, to, start, spread);
        if code == value_code::EXCESS && from > first + 1 {
            // A resource is 0 from the first frame until it is something.
            keys.insert(0, ValueKey::new(first, 0.0));
            keys.insert(1, ValueKey::new(from - 1, 0.0));
        }
        track.values.push(ValueTrack { team, code, keys });
    }
    // Storage and the share level stand still and then change once.
    for (code, before, after) in [
        (value_code::STORAGE, 1000.0, 1100.0),
        (energy + value_code::SHARE, 0.99, 0.5),
    ] {
        track.values.push(ValueTrack {
            team: 0,
            code,
            keys: [
                (first, before),
                (second_window + 99, before),
                (second_window + 100, after),
            ]
            .into_iter()
            .filter(|(frame, _)| *frame <= last)
            .map(|(frame, value)| ValueKey::new(frame, value))
            .collect(),
        });
    }
    // Team 0 sends metal to a second team from part way through the second
    // window, and the second team receives it. Nothing here draws from the
    // generator, so everything above is what the same seed made before.
    track.info.teams.push(Team {
        id: 1,
        ally_team: 0,
        flags: 0,
        colour: [0, 0, 255],
        side: "arm".into(),
        leader: "Friend".into(),
    });
    for (team, code, after) in [
        (0, value_code::SENT, 18.5),
        (1, value_code::RECEIVED, 18.5),
        (1, value_code::STORAGE, 1000.0),
    ] {
        let from = (second_window + 50).min(last);
        let keys: Vec<ValueKey> = [(first, 0.0), (from, after)]
            .into_iter()
            .filter(|(frame, _)| *frame <= last)
            .map(|(frame, value)| {
                ValueKey::new(
                    frame,
                    if code == value_code::STORAGE {
                        after
                    } else {
                        value
                    },
                )
            })
            .collect();
        track.values.push(ValueTrack { team, code, keys });
    }
    track
}

/// Gives the first unit of a random track with four status keys a made-up
/// parameter from its second key on, sets a second one from its third key and
/// changes the first again from its fourth. Gives the unit's serial and the
/// frames of those three keys.
pub fn with_unit_params(track: &mut Track) -> (u32, [u32; 3]) {
    track.info.unit_params = vec!["slowState".into(), "on_fire".into()];
    let unit = track
        .units
        .iter_mut()
        .find(|u| u.status.len() >= 4)
        .expect("a unit with four status keys");
    let serial = unit.serial;
    let status = &mut unit.status;
    let at = [status[1].frame, status[2].frame, status[3].frame];
    for k in status.iter_mut() {
        k.params = if k.frame >= at[2] {
            vec![UnitParam::new(0, 0.0), UnitParam::new(1, 1.0)]
        } else if k.frame >= at[1] {
            vec![UnitParam::new(0, 0.5), UnitParam::new(1, 1.0)]
        } else if k.frame >= at[0] {
            vec![UnitParam::new(1, 1.0)]
        } else {
            vec![]
        };
    }
    (serial, at)
}
