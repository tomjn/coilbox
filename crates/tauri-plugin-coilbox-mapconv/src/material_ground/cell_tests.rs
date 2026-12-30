//! Materials whose picture is a grid of cells.

use super::*;

/// A picture of 16 by 16 cells of 32 pixels, with the colours that `at` answers for the number
/// of a cell and the column and row in it.
fn atlas(at: impl Fn(u32, u32, u32) -> [u8; 3]) -> RgbImage {
    RgbImage::from_fn(512, 512, |x, y| {
        Rgb(at(y / 32 * CELLS + x / 32, x % 32, y % 32))
    })
}

/// Another colour in each pixel.
fn detailed() -> RgbImage {
    atlas(|cell, x, y| [cell as u8, x as u8 * 8, y as u8 * 8])
}

/// The one colour of a cell.
fn flat(cell: u32) -> [u8; 3] {
    [cell as u8, 255 - cell as u8, 70]
}

fn with_cells(folder: &Path, tile_size: f64, angle: f64) -> GroundMaterials {
    let mut all = materials(folder, tile_size, angle);
    all.list[0].cells = Some(16.0);
    all
}

#[test]
fn a_picture_with_cells_at_its_own_size_is_copied_pixel_by_pixel() {
    let own = detailed();
    let folder = project(&own);
    let out = run(&folder, &with_cells(&folder, 512.0, 0.0)).unwrap();
    let ground = image::open(out.maintexture).unwrap().into_rgb8();
    is(&ground, |x, y| {
        let cell = cell_at(x as i32 / 32, y as i32 / 32);
        *own.get_pixel(cell % 16 * 32 + x % 32, cell / 16 * 32 + y % 32)
    });
}

#[test]
fn a_place_shows_the_cell_that_the_3d_view_shows() {
    const CASES: &str = include_str!("../../../../shared/ground-materials.json");
    let all: Value = serde_json::from_str(CASES).unwrap();
    let places = all["cells"]["places"].clone();
    let places: Vec<(f64, f64, f64, f64, i32, i32, u32)> = serde_json::from_value(places).unwrap();
    let own = atlas(|cell, _, _| flat(cell));
    let mut count = 0;
    for (tile_size, angle, x, z, column, row, cell) in places {
        assert_eq!(cell_at(column, row), cell);
        // A pixel of the map is only ever asked for at its middle.
        if x.fract() == 0.5 && z.fract() == 0.5 {
            let pattern = Pattern::new(own.clone(), tile_size, angle, (true, false, false));
            let found = pattern
                .at(x as u32, z as u32, None)
                .map(|part| part.round() as u8);
            assert_eq!(found, flat(cell), "{tile_size} {angle} {x} {z}");
            count += 1;
        }
    }
    assert!(count > 10, "{count}");
}

#[test]
fn no_pixel_has_a_colour_of_two_cells() {
    let own = atlas(|cell, _, _| flat(cell));
    let sizes = [(100.0, 0.0), (77.0, 33.0), (700.0, 0.0), (3000.0, -20.0)];
    for (tile_size, angle) in sizes {
        let pattern = Pattern::new(own.clone(), tile_size, angle, (true, false, false));
        for (x, y) in (0..200).flat_map(|y| (0..200).map(move |x| (x, y))) {
            let elmos = (f64::from(x) + 0.5, f64::from(y) + 0.5);
            let (sin, cos) = pattern.turn;
            let across = elmos.0 * cos + elmos.1 * sin;
            let down = elmos.1 * cos - elmos.0 * sin;
            let on = |elmos: f64| (elmos * 16.0 / tile_size).floor() as i32;
            let want = flat(cell_at(on(across), on(down))).map(f64::from);
            assert_eq!(pattern.at(x, y, None), want, "{tile_size} {angle} {x} {y}");
        }
    }
}

#[test]
fn a_cell_with_more_pixels_than_elmos_is_made_smaller_by_itself() {
    let own = atlas(|cell, x, _| if x < 16 { [0; 3] } else { flat(cell) });
    let pattern = Pattern::new(own, 256.0, 0.0, (true, false, false));
    assert_eq!(pattern.pixels.dimensions(), (256, 256));
    is(&pattern.pixels, |x, y| {
        let cell = y / 16 * 16 + x / 16;
        Rgb(if x % 16 < 8 { [0; 3] } else { flat(cell) })
    });
}

#[test]
fn a_part_of_the_map_has_the_same_cells_as_the_whole() {
    let folder = project(&detailed());
    let all = with_cells(&folder, 700.0, 30.0);
    let ground = |corner, size: (u32, u32)| {
        let mut ground = Ground {
            size,
            map: (SIDE, SIDE),
            corner,
            channels: 3,
            pixels: vec![0; (size.0 * size.1 * 3) as usize].into(),
        };
        all.lay(&mut ground, &[], &Cancel::default()).unwrap();
        RgbImage::from_raw(size.0, size.1, ground.pixels.into_vec()).unwrap()
    };
    let whole = ground((0, 0), (SIDE, SIDE));
    is(&ground((3, 5), (256, 128)), |x, y| {
        *whole.get_pixel(x + 3 * 128, y + 5 * 128)
    });
}

#[test]
fn only_a_material_with_cells_says_so_in_its_key() {
    let key = |cells| {
        let mut all = materials(Path::new("/p"), 64.0, 0.0);
        all.list[0].cells = cells;
        serde_json::to_string(&all.list[0]).unwrap()
    };
    // As it was before there were cells, so that the ground of such a map is not drawn again.
    let before = r#"{"id":"clay","picture":".materials/m.png","tileSize":64.0,"angle":0.0"#;
    assert_eq!(key(None), format!("{before}}}"));
    assert_eq!(key(Some(16.0)), format!("{before},\"cells\":16.0}}"));
}

#[test]
fn cells_that_cannot_be_drawn_are_refused() {
    let refused = |(width, height), cells| {
        let folder = project(&picture(width, height));
        let mut all = materials(&folder, 64.0, 0.0);
        all.list[0].cells = Some(cells);
        run(&folder, &all).err()
    };
    for (cells, said) in [(16.5, "16.5"), (-1.0, "-1"), (0.0, "0"), (8.0, "8")] {
        let want = format!(
            "Ground material \"clay\": it has {said} cells along each side of its picture, and \
             can only have 16."
        );
        assert_eq!(refused((64, 64), cells), Some(want));
    }
    for (width, height) in [(64, 32), (50, 50)] {
        let want = format!(
            "Ground material \"clay\": .materials/m.png is {width} × {height}px, and cannot be \
             cut into 16 by 16 cells. It must be square, with sides that divide by 16."
        );
        assert_eq!(refused((width, height), 16.0), Some(want));
    }
    assert_eq!(refused((64, 64), 16.0), None);
}

#[test]
fn a_second_material_with_cells_is_refused_wherever_it_lies() {
    let folder = project(&picture(64, 64));
    let list = |second: f64| {
        json!([
            { "id": "clay", "picture": ".materials/m.png", "tileSize": 64, "angle": 0,
              "cells": 16 },
            { "id": "tin", "name": "Tin", "picture": ".materials/m.png", "tileSize": 64,
              "angle": 0, "cells": second },
        ])
    };
    // What goes wrong with `clay` as the cover, `shore` on the shore and `ramp` on a ramp.
    let run = |shore: Option<&str>, ramp: &str, second: f64| {
        let rules = json!({
            "slopes": { "on": false, "from": 30, "to": 40 },
            "shore": { "on": shore.is_some(), "material": shore, "land": 64, "water": 64,
                       "height": 16, "steepest": 20 },
            "seaBed": { "on": false, "from": 0, "to": 20 },
        });
        let ramp = json!({
            "id": "r", "kind": "ramp", "width": 100, "side": 0, "runIn": 0, "runOut": 0,
            "material": ramp,
            "from": { "x": 100, "z": 100, "height": 0 },
            "to": { "x": 500, "z": 100, "height": 9 },
        });
        let laid = json!({
            "folder": folder, "list": list(second), "cover": "clay", "rules": rules,
        });
        let raised = json!({
            "folder": folder, "patches": [], "materials": list(second), "landforms": [ramp],
        });
        let made = made(|made| {
            made.materials = Some(serde_json::from_value(laid).unwrap());
            made.patches = Some(serde_json::from_value(raised).unwrap());
        });
        prepare(tiles::opts(), made, &folder, &Cancel::default()).err()
    };
    let want = "Ground material \"Tin\": another material on the map has cells too, and only \
                one can.";
    assert_eq!(run(None, "clay", 16.0), None);
    assert_eq!(run(Some("clay"), "clay", 16.0), None);
    assert_eq!(run(Some("tin"), "clay", 16.0).as_deref(), Some(want));
    assert_eq!(run(None, "tin", 16.0).as_deref(), Some(want));
    let wrong = run(None, "tin", 9.0).unwrap();
    assert!(wrong.contains("\"Tin\": it has 9 cells"), "{wrong}");
}
