use std::fs;
use std::path::PathBuf;

use image::{Rgba, RgbaImage};
use serde_json::json;

use super::*;
use crate::test_dir::temp_dir;

fn picture(folder: &Path, name: &str, size: (u32, u32), pixel: [u8; 4]) -> PathBuf {
    let path = folder.join(name);
    RgbaImage::from_pixel(size.0, size.1, Rgba(pixel))
        .save(&path)
        .unwrap();
    path
}

fn names(project: &Path) -> Vec<String> {
    let mut names: Vec<_> = fs::read_dir(project.join(FOLDER))
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

/// The name of a copy without its folder.
fn name_of(added: &Added) -> String {
    added.picture.strip_prefix(".patches/").unwrap().to_string()
}

#[test]
fn a_picture_added_twice_is_copied_once() {
    let (project, from) = (temp_dir("patches"), temp_dir("patches-from"));
    let source = picture(&from, "My Photo.PNG", (30, 20), [1, 2, 3, 255]);
    let first = add(&project, &source, (1024, 1024)).unwrap();
    assert_eq!((first.width, first.height), (30, 20));
    assert!(is_own_name(&name_of(&first)));
    let copy = project.join(&first.picture);
    assert_eq!(fs::read(&copy).unwrap(), fs::read(&source).unwrap());
    let again = add(&project, &source, (1024, 1024)).unwrap();
    assert_eq!(again.picture, first.picture);
    assert_eq!(names(&project).len(), 1);

    // A copy that the author has painted over since is not written over.
    picture(&project, &first.picture, (30, 20), [9, 9, 9, 255]);
    let painted = fs::read(&copy).unwrap();
    let other = add(&project, &source, (1024, 1024)).unwrap();
    assert_ne!(other.picture, first.picture);
    assert!(is_own_name(&name_of(&other)));
    assert_eq!(fs::read(&copy).unwrap(), painted);
}

#[test]
fn a_picture_with_more_pixels_than_the_ground_is_refused() {
    let (project, from) = (temp_dir("patches"), temp_dir("patches-from"));
    let large = picture(&from, "large.png", (65, 33), [1, 2, 3, 255]);
    let e = add(&project, &large, (64, 32)).unwrap_err();
    assert!(e.contains("65 × 33px") && e.contains("64 × 32px"), "{e}");
    let long = picture(&from, "long.png", (128, 16), [1, 2, 3, 255]);
    assert!(add(&project, &long, (64, 32)).is_ok());

    fs::write(from.join("text.png"), "no picture").unwrap();
    fs::write(from.join("notes.txt"), "no picture").unwrap();
    let mut cut = fs::read(&large).unwrap();
    cut.truncate(cut.len() / 2);
    fs::write(from.join("cut.png"), cut).unwrap();
    for name in ["text.png", "notes.txt", "cut.png", "gone.png"] {
        assert!(
            add(&project, &from.join(name), (1024, 1024)).is_err(),
            "{name}"
        );
    }
    assert_eq!(names(&project).len(), 1);
}

#[test]
fn only_the_copies_that_nothing_names_are_deleted() {
    let (project, from) = (temp_dir("patches"), temp_dir("patches-from"));
    let copy = |n: u8| {
        let source = picture(&from, "a.png", (4, 4), [n, 0, 0, 255]);
        name_of(&add(&project, &source, (64, 64)).unwrap())
    };
    let (used, later, unused) = (copy(1), copy(2), copy(3));
    fs::write(project.join(".patches/mine.png"), "the author's").unwrap();
    let doc = project.join(map_doc::FILE_NAME);
    let all = names(&project);

    assert!(clean(&project, FOLDER).is_err());
    fs::write(&doc, "{ not JSON").unwrap();
    assert!(clean(&project, FOLDER).is_err());
    assert_eq!(names(&project), all);

    // A field that a later coilbox adds counts too.
    let text = json!({ "patches": [
        { "picture": format!(".patches/{used}"), "later": [format!(".patches/{later}")] },
    ]});
    fs::write(&doc, text.to_string()).unwrap();
    assert_eq!(clean(&project, FOLDER).unwrap(), [unused]);
    let mut want = vec![used, later, "mine.png".to_string()];
    want.sort();
    assert_eq!(names(&project), want);
    assert!(clean(&temp_dir("no-patches"), FOLDER).unwrap().is_empty());
}

#[test]
fn the_view_gets_a_large_picture_smaller_without_the_colour_of_clear_pixels() {
    let (project, cache) = (temp_dir("patches"), temp_dir("patches-cache"));
    // Every other pixel is clear and of a colour that is not to be seen.
    RgbaImage::from_fn(4096, 64, |x, _| {
        Rgba(if x % 2 == 0 {
            [200, 100, 50, 255]
        } else {
            [0, 255, 0, 0]
        })
    })
    .save(project.join("wide.png"))
    .unwrap();
    let seen = preview(&project, "wide.png", &cache).unwrap();
    assert_eq!((seen.width, seen.height), (4096, 64));
    let drawn = image::open(cache.join(&seen.file)).unwrap().into_rgba8();
    assert_eq!(drawn.dimensions(), (2048, 32));
    let [red, green, blue, alpha] = drawn.get_pixel(700, 10).0;
    assert!(alpha.abs_diff(128) <= 1, "{alpha}");
    for (found, want) in [(red, 200), (green, 100), (blue, 50)] {
        assert!(found.abs_diff(want) <= 3, "{found} is not {want}");
    }
    let again = preview(&project, "wide.png", &cache).unwrap();
    assert_eq!(again.file, seen.file);
    assert!(preview(&project, "../wide.png", &cache).is_err());
}
