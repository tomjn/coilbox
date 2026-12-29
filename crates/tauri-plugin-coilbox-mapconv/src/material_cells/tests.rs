use serde_json::Value;

use super::*;

fn shared<T: serde::de::DeserializeOwned>(name: &str) -> T {
    const CASES: &str = include_str!("../../../../shared/ground-materials.json");
    let all: Value = serde_json::from_str(CASES).unwrap();
    serde_json::from_value(all["cells"][name].clone()).unwrap()
}

#[test]
fn the_shared_hashes_are_right() {
    let cases: Vec<(i32, i32, u32, u32)> = shared("hashes");
    assert!(!cases.is_empty());
    for (x, y, seed, want) in cases {
        assert_eq!(hash(x, y, seed), want, "{x} {y} {seed}");
    }
}

#[test]
fn the_shared_cells_are_right() {
    let cases: Vec<(i32, i32, u32)> = shared("cells");
    assert!(!cases.is_empty());
    for (x, y, want) in cases {
        assert_eq!(cell_at(x, y), want, "{x} {y}");
    }
}

#[test]
fn neighbours_agree_on_the_corners_that_they_share() {
    for (x, y) in (-40..40).flat_map(|y| (-40..40).map(move |x| (x, y))) {
        let state = |x, y| cell_at(x, y) / CELLS;
        let rusty = |state: u32, corner: u32| (state >> corner) & 1;
        let own = state(x, y);
        let (east, south) = (state(x + 1, y), state(x, y + 1));
        assert_eq!(rusty(own, 1), rusty(east, 0), "{x} {y}");
        assert_eq!(rusty(own, 3), rusty(east, 2), "{x} {y}");
        assert_eq!(rusty(own, 2), rusty(south, 0), "{x} {y}");
        assert_eq!(rusty(own, 3), rusty(south, 1), "{x} {y}");
    }
}
