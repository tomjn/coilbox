//! The rooms on the minimap that Compile makes.

use super::*;
use crate::minimap::WRITTEN_FILE;
use crate::room_ground::draw_on_minimap;

const GREY: Rgb<u8> = Rgb([90; 3]);
const ALL: [Style; 4] = [
    Style::Flagship,
    Style::Military,
    Style::Research,
    Style::Dim,
];

/// The rooms on a grey minimap of `side`, whose pixels are an elmo wide at 1024.
fn on_grey(rooms: &Rooms, side: u32) -> RgbImage {
    let mut picture = RgbImage::from_pixel(side, side, GREY);
    draw_on_minimap(rooms, (SIDE, SIDE), &mut picture);
    picture
}

fn colour_of(colour: [f64; 3]) -> Rgb<u8> {
    Rgb(colour.map(|part| part as u8))
}

/// `rooms` with a door from one place to the other, in a frame or without.
fn with_door(rooms: Rooms, (from, to): (Place, Place), clear: f64, framed: bool) -> Rooms {
    let quarters = rooms.state.len();
    let part = json!({ "name": "x", "x": 0, "z": 0 });
    let mut door = json!({
        "id": "door", "state": "open", "top": 57, "clear": clear,
        "x1": from.0, "z1": from.1, "x2": to.0, "z2": to.1,
    });
    if framed {
        door["leaf"] = json!([[0, 0], [1, 0], [1, 1], [0, 1]]);
        door["parts"] = json!({
            "leaf": part, "bar": part, "open": part, "shut": part, "broken": part,
        });
    }
    let walls = json!({ "roofed": vec![0; quarters], "ceiling": 57, "doors": [door] });
    Rooms {
        walls: Some(serde_json::from_value(walls).unwrap()),
        ..rooms
    }
}

fn minimap_of(folder: &Path) -> Vec<u8> {
    std::fs::read(folder.join(WRITTEN_FILE)).unwrap()
}

#[test]
fn a_map_without_rooms_keeps_its_minimap_to_the_byte() {
    let folder = project("minimap-no-rooms");
    run(&folder, opts(json!({})), None).unwrap();
    let bare = minimap_of(&folder);
    run(&folder, opts(json!({})), Some(empty())).unwrap();
    assert_eq!(minimap_of(&folder), bare);
    run(&folder, opts(json!({})), Some(boxed())).unwrap();
    assert_ne!(minimap_of(&folder), bare);
}

#[test]
fn a_minimap_of_the_authors_own_stays() {
    let folder = project("minimap-own");
    let own = folder.join("mine.png");
    RgbImage::from_pixel(1024, 1024, GREY).save(&own).unwrap();
    let before = std::fs::read(&own).unwrap();
    let given = opts(json!({ "minimap": "mine.png" }));
    let out = run(&folder, given, Some(boxed())).unwrap();
    assert_eq!(out.minimap.as_deref(), Some("mine.png"));
    assert_eq!(std::fs::read(&own).unwrap(), before);
    assert!(!folder.join(WRITTEN_FILE).exists());
}

#[test]
fn a_wall_has_its_line_on_the_solid_and_a_deck_on_the_floor() {
    let mut rooms = boxed();
    lay(&mut rooms, FLOOR, |x, z| x > 11.0 && z > 11.0);
    lay(&mut rooms, DROP, |x, z| x > 13.0 && z > 13.0);
    for style in ALL {
        rooms.style = style;
        let line = colour_of(style.marks().wall);
        let picture = on_grey(&rooms, SIDE);
        // The floor of the box starts at 192, and the drop at 832.
        assert_eq!(*picture.get_pixel(190, 256), line);
        assert_ne!(*picture.get_pixel(194, 256), line);
        assert_eq!(*picture.get_pixel(830, 900), line);
        assert_ne!(*picture.get_pixel(834, 900), line);
        // Nothing is on the land.
        assert_eq!(*picture.get_pixel(600, 600), GREY);
    }
}

/// How bright a colour is to the eye.
fn brightness(Rgb([red, green, blue]): Rgb<u8>) -> f64 {
    0.2126 * f64::from(red) + 0.7152 * f64::from(green) + 0.0722 * f64::from(blue)
}

#[test]
fn every_floor_is_brighter_than_solid_and_that_than_a_drop() {
    for style in ALL {
        for laid in [0, DARK, SECOND] {
            let mut rooms = empty();
            lay(&mut rooms, SOLID, |_, _| true);
            lay(&mut rooms, FLOOR, |x, _| x < 6.0);
            lay(&mut rooms, DROP, |x, _| x > 11.0);
            rooms.style = style;
            rooms.floors.fill(laid);
            let mut picture = drawn(&rooms);
            draw_on_minimap(&rooms, (SIDE, SIDE), &mut picture);
            let mean = |from: u32| {
                let places = (0..100).flat_map(|x| (400..600).map(move |y| (from + x, y)));
                let sum: f64 = places
                    .map(|(x, y)| brightness(*picture.get_pixel(x, y)))
                    .sum();
                sum / 20_000.0
            };
            let [floor, solid, drop] = [200, 500, 850].map(mean);
            assert!(
                floor > solid && solid > drop,
                "{style:?} {laid}: {floor} {solid} {drop}"
            );
        }
    }
}

#[test]
fn a_door_has_a_stripe_on_each_side_that_a_small_minimap_still_shows() {
    // One pixel of 256 is 4 elmos here, and the strips of the frame are 20 from its middle.
    let straight = ((448.0, 512.0), (576.0, 512.0));
    for style in ALL {
        let rooms = Rooms {
            style,
            ..all_floor()
        };
        let stripe = colour_of(style.marks().door);
        let bare = on_grey(&rooms, SIDE);
        let door = on_grey(&with_door(rooms.clone(), straight, 96.0, true), SIDE);
        for z in [512 - 22, 512 + 22] {
            assert_eq!(*door.get_pixel(512, z), stripe);
            assert_eq!(*door.get_pixel(466, z), stripe);
            // Not on the posts, which are beside the way through.
            assert_eq!(door.get_pixel(460, z), bare.get_pixel(460, z));
        }
        assert_eq!(*door.get_pixel(512, 512), Rgb([16; 3]));
        // A way with no frame is no door.
        let open = on_grey(&with_door(rooms.clone(), straight, 96.0, false), SIDE);
        assert_eq!(open, bare);

        let small = image::imageops::thumbnail(&door, 256, 256);
        for z in [512 - 22, 512 + 22] {
            let own = brightness(*small.get_pixel(128, z / 4));
            let between = brightness(*small.get_pixel(128, 128));
            assert!(own > 3.0 * between, "{style:?}: {own} {between}");
        }
    }
}

#[test]
fn a_slanted_and_a_wide_door_have_their_stripes_too() {
    let stripe = colour_of(Style::Military.marks().door);
    let slanted = ((467.0, 467.0), (557.0, 557.0));
    let picture = on_grey(&with_door(all_floor(), slanted, 96.0, true), SIDE);
    // 22 elmos from the middle, across the line.
    assert_eq!(*picture.get_pixel(496, 527), stripe);
    assert_eq!(*picture.get_pixel(527, 496), stripe);
    assert_ne!(*picture.get_pixel(496, 496), stripe);
    // The frame of the widest door is deeper.
    let wide = ((332.0, 512.0), (692.0, 512.0));
    let picture = on_grey(&with_door(all_floor(), wide, 320.0, true), SIDE);
    assert_eq!(*picture.get_pixel(512, 512 + 62), stripe);
    assert_ne!(*picture.get_pixel(512, 512 + 22), stripe);
}

#[test]
fn metal_and_vents_have_marks_that_differ() {
    let mut rooms = all_floor();
    let spot = |x: f64, kind| Spot { x, z: 512.0, kind };
    rooms.spots = vec![spot(300.0, SpotKind::Poor), spot(700.0, SpotKind::Vent)];
    let marks = rooms.style.marks();
    let picture = on_grey(&rooms, SIDE);
    assert_eq!(*picture.get_pixel(300, 512), colour_of(marks.metal));
    assert_eq!(*picture.get_pixel(700, 512), colour_of(marks.vent));
    // The ring round it.
    assert_eq!(*picture.get_pixel(312, 512), Rgb([16; 3]));
}

#[test]
fn a_lamp_lights_its_floor() {
    let mut rooms = all_floor();
    let dark = on_grey(&rooms, SIDE);
    rooms.lights = vec![lamp((512.0, 512.0), 200.0)];
    let lit = on_grey(&rooms, SIDE);
    assert!(brightness(*lit.get_pixel(512, 512)) > brightness(*dark.get_pixel(512, 512)));
    assert_eq!(lit.get_pixel(100, 100), dark.get_pixel(100, 100));
}

#[test]
fn rooms_at_the_end_of_a_narrow_map_are_drawn() {
    // 1024 by 512 elmos, on a minimap that is square all the same.
    let mut rooms = all_floor();
    rooms.down = SQUARES / 2;
    rooms.state.truncate(SQUARES * SQUARES * 2);
    rooms.floors.truncate(SQUARES * SQUARES * 2);
    rooms.spots = vec![Spot {
        x: 1024.0,
        z: 512.0,
        kind: SpotKind::Vent,
    }];
    let mut picture = RgbImage::from_pixel(1024, 1024, GREY);
    draw_on_minimap(&rooms, (1024, 512), &mut picture);
    let vent = colour_of(rooms.style.marks().vent);
    assert_eq!(*picture.get_pixel(1023, 1023), vent);
}
