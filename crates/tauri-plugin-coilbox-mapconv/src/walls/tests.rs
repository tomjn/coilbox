use serde::Deserialize;
use serde_json::Value;

use super::*;

const SIDE: u32 = 512;

fn heights(at: impl Fn(f64, f64) -> f64) -> Vec<f64> {
    let count = SIDE as usize / 8 + 1;
    let place = |n: usize| ((n % count * 8) as f64, (n / count * 8) as f64);
    (0..count * count)
        .map(place)
        .map(|(x, z)| at(x, z))
        .collect()
}

#[test]
fn the_shared_walls_are_right() {
    const CASES: &str = include_str!("../../../../shared/ground-materials.json");
    #[derive(Deserialize)]
    struct Case {
        name: String,
        faces: Vec<[f64; 3]>,
        places: Vec<(f64, f64, bool)>,
    }
    let all: Value = serde_json::from_str(CASES).unwrap();
    let cases: Vec<Case> = serde_json::from_value(all["walls"]["cases"].clone()).unwrap();
    assert!(!cases.is_empty());
    for Case {
        name,
        faces,
        places,
    } in cases
    {
        let height = |x: f64, z: f64| {
            let faces = faces
                .iter()
                .map(|[east, south, at]| east * x + south * z + at);
            faces.fold(100.0, f64::min).max(0.0)
        };
        let heights = heights(height);
        let walls = Walls::new(&heights, (SIDE, SIDE)).unwrap();
        for (x, z, want) in places {
            assert_eq!(walls.is_slanted(x, z), want, "{name} {x} {z}");
        }
    }
}

/// Turned ribs beside others look worse on such ground than ribs that all lie one way.
#[test]
fn a_round_hill_has_no_slanted_walls() {
    let height = |x: f64, z: f64| {
        let far = ((x - 256.0) * (x - 256.0) + (z - 256.0) * (z - 256.0)).sqrt();
        600.0 - far * 1.2
    };
    let heights = heights(height);
    let walls = Walls::new(&heights, (SIDE, SIDE)).unwrap();
    // At the edge of the map the heights stay level past it.
    let inside = |at: &u32| (48..SIDE - 48).contains(at);
    let places = (0..SIDE * SIDE).map(|n| (n % SIDE, n / SIDE));
    let places = places.filter(|(x, z)| inside(x) && inside(z));
    let slanted = places.filter(|&(x, z)| walls.is_slanted(x.into(), z.into()));
    assert_eq!(slanted.count(), 0);
}

#[test]
fn a_map_without_its_heights_has_no_walls() {
    assert!(Walls::new(&[], (SIDE, SIDE)).is_none());
    assert!(Walls::of(&[0; 7], (0.0, 1.0), (SIDE, SIDE)).is_none());
}
