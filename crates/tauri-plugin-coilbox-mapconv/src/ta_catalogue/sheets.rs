//! Writes the catalogue to a folder: a table, each picture, and a contact sheet
//! for each world. The pictures are Cavedog's, so the folder is the person's
//! own and never part of the repo.

use std::collections::{BTreeMap, HashSet};
use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use coilbox_ta::{Files, Frame, Palette};

use super::*;
use crate::project::write_png;
use crate::ta_marks::{file_name, join, Art, HALF};

/// How wide a contact sheet is, and the gap round each picture on it.
const SHEET: usize = 1600;
const GAP: usize = 8;

/// What a sheet is filled with. TA's scenery has light and dark parts, and its
/// shadows are half clear, so neither white nor black would show it all.
const BACKDROP: [u8; 3] = [112, 116, 104];

/// Where a picture is on its sheet, counting from 0.
struct Place {
    row: usize,
    column: usize,
    left: usize,
    top: usize,
}

/// Puts pictures in rows, in their order, and answers how high they all are.
fn arrange(sizes: &[(usize, usize)]) -> (Vec<Place>, usize) {
    let (mut row, mut column, mut left, mut top, mut tallest) = (0, 0, GAP, GAP, 0);
    let mut places = Vec::new();
    for &(width, height) in sizes {
        if column > 0 && left + width + GAP > SHEET {
            (row, column, left, top, tallest) = (row + 1, 0, GAP, top + tallest + GAP, 0);
        }
        places.push(Place {
            row,
            column,
            left,
            top,
        });
        column += 1;
        left += width + GAP;
        tallest = tallest.max(height);
    }
    (places, top + tallest + GAP)
}

fn write_art(path: &Path, art: &Art) -> Result<(), String> {
    let stride = art.width * 4;
    write_png(
        path,
        (art.width as u32, art.height as u32),
        png::ColorType::Rgba,
        png::BitDepth::Eight,
        |y, row| {
            row.copy_from_slice(&art.pixels[y as usize * stride..][..stride]);
            Ok(())
        },
    )
}

fn write_sheet(
    path: &Path,
    arts: &[&Art],
    places: &[Place],
    height: usize,
    blend: &Blend,
) -> Result<(), String> {
    let width = arts
        .iter()
        .map(|art| art.width + 2 * GAP)
        .fold(SHEET, usize::max);
    let mut pixels = BACKDROP.repeat(width * height);
    for (art, place) in arts.iter().zip(places) {
        for (at, pixel) in art.pixels.as_chunks::<4>().0.iter().enumerate() {
            let (x, y) = (place.left + at % art.width, place.top + at / art.width);
            let [red, green, blue, alpha] = *pixel;
            let under = &mut pixels[(y * width + x) * 3..][..3];
            // A picture is clear, solid or half see-through, and no other.
            let shown = match alpha {
                0 => None,
                HALF => blend.mix([red, green, blue], BACKDROP),
                _ => Some([red, green, blue]),
            };
            if let Some(shown) = shown {
                under.copy_from_slice(&shown);
            }
        }
    }
    write_png(
        path,
        (width as u32, height as u32),
        png::ColorType::Rgb,
        png::BitDepth::Eight,
        |y, row| {
            row.copy_from_slice(&pixels[y as usize * width * 3..][..width * 3]);
            Ok(())
        },
    )
}

/// One field of the table. A value from a game file can hold anything.
fn field(value: &str) -> String {
    let value = value.split_whitespace().collect::<Vec<_>>().join(" ");
    if value.contains([',', '"']) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value
    }
}

fn html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn lower(value: impl std::fmt::Debug) -> String {
    format!("{value:?}").to_lowercase()
}

/// Writes the catalogue of `folder`'s game to `out`, and answers it.
pub fn write(folder: &Path, out: &Path) -> Result<Survey, String> {
    let survey = survey(folder)?;
    let install = open(folder)?;
    let files = Files {
        install: &install,
        mission: None,
    };
    let palettes: BTreeMap<&str, (Palette, Blend)> = survey
        .worlds
        .keys()
        .filter_map(|world| Some((world.as_str(), colours(&files, world)?)))
        .collect();
    let mut taken = HashSet::new();
    let names: Vec<String> = survey
        .features
        .iter()
        .map(|used| {
            let name = file_name(&used.feature.name, &taken);
            taken.insert(name.clone());
            name
        })
        .collect();
    let groups = groups(&survey.features);
    let drawn = write_pictures(&survey, &names, &palettes, out)?;
    let sheets = write_worlds(&survey, &names, &groups, &drawn, &palettes, out)?;
    write_table(&survey, &names, &groups, &sheets, out)?;
    Ok(survey)
}

/// Writes every frame to `pictures`, and to `drawn` each feature's picture with
/// its shadow under it, as TA draws it. Answers the second.
fn write_pictures(
    survey: &Survey,
    names: &[String],
    palettes: &BTreeMap<&str, (Palette, Blend)>,
    out: &Path,
) -> Result<Vec<Option<Art>>, String> {
    for inside in ["pictures", "drawn"] {
        let inside = out.join(inside);
        std::fs::create_dir_all(&inside)
            .map_err(|e| format!("could not make {}: {e}", inside.display()))?;
    }
    let mut drawn = Vec::new();
    for (used, file) in survey.features.iter().zip(names) {
        let Described { def, look, .. } = &used.feature;
        let Some((palette, blend)) = palettes.get(used.main_world()) else {
            drawn.push(None);
            continue;
        };
        let kinds = [
            (&look.shadow, def.shadtrans, ".shadow"),
            (&look.picture, def.animtrans, ""),
        ];
        let solid = |half: bool| if half { HALF } else { 255 };
        let art = |layers: &[(Frame, u8)]| join(file.clone(), layers, (palette, blend));
        for (frames, half, kind) in kinds {
            for (number, frame) in frames.iter().enumerate() {
                let Some(frame) = frame else {
                    continue;
                };
                // No feature's file name has a dot, so these can't clash.
                let number = match number {
                    0 => String::new(),
                    number => format!(".{number}"),
                };
                if let Some(art) = art(&[(frame.clone(), solid(half))]) {
                    write_art(
                        &out.join(format!("pictures/{file}{kind}{number}.png")),
                        &art,
                    )?;
                }
            }
        }
        let layers: Vec<(Frame, u8)> = kinds
            .iter()
            .filter_map(|(frames, half, _)| Some((frames.first()?.as_ref()?.clone(), solid(*half))))
            .collect();
        let art = art(&layers);
        if let Some(art) = &art {
            write_art(&out.join(format!("drawn/{file}.png")), art)?;
        }
        drawn.push(art);
    }
    Ok(drawn)
}

/// Writes each world's contact sheet, as a page with names and as a picture
/// without. Answers each feature's row and column on the pictures it is on.
fn write_worlds(
    survey: &Survey,
    names: &[String],
    groups: &[Option<usize>],
    drawn: &[Option<Art>],
    palettes: &BTreeMap<&str, (Palette, Blend)>,
    out: &Path,
) -> Result<Vec<Vec<String>>, String> {
    let mut on = vec![Vec::new(); survey.features.len()];
    for (world, maps) in &survey.worlds {
        let mut here: Vec<(usize, Count)> = survey
            .features
            .iter()
            .enumerate()
            .filter_map(|(at, used)| Some((at, *used.worlds.get(world)?)))
            .collect();
        if here.is_empty() {
            continue;
        }
        here.sort_by_key(|(_, count)| std::cmp::Reverse(count.placed));
        let shown: Vec<(usize, &Art)> = here
            .iter()
            .filter_map(|(at, _)| Some((*at, drawn[*at].as_ref()?)))
            .collect();
        let sizes: Vec<_> = shown
            .iter()
            .map(|(_, art)| (art.width, art.height))
            .collect();
        let (places, height) = arrange(&sizes);
        for ((at, _), place) in shown.iter().zip(&places) {
            on[*at].push(format!("{world} {}:{}", place.row + 1, place.column + 1));
        }
        let file = file_name(world, &HashSet::new());
        let arts: Vec<_> = shown.iter().map(|(_, art)| *art).collect();
        if let Some((_, blend)) = palettes.get(world.as_str()) {
            let path = out.join(format!("{file}.png"));
            write_sheet(&path, &arts, &places, height, blend)?;
        }

        let mut page = format!(
            "<!doctype html><meta charset=\"utf-8\"><title>{0}</title><style>\
             body{{font:13px sans-serif;background:#707468;color:#fff}}\
             main{{display:flex;flex-wrap:wrap;gap:8px;align-items:end}}\
             figure{{margin:0;padding:6px;background:#0003}}img{{display:block}}</style>\
             <h1>{0}</h1><p>{maps} maps, {1} features, {2} placed</p><main>",
            html(world),
            here.len(),
            here.iter().map(|(_, count)| count.placed).sum::<usize>(),
        );
        for (at, count) in &here {
            let feature = &survey.features[*at].feature;
            let Described { def, look, .. } = feature;
            let picture = if drawn[*at].is_some() {
                format!("<img src=\"drawn/{}.png\">", names[*at])
            } else if look.model.is_empty() {
                "no picture<br>".to_string()
            } else {
                format!("3D model {}<br>", html(&look.model))
            };
            let mut about = vec![
                format!("{} placed on {} maps", count.placed, count.maps),
                format!("{} by {} cells", def.footprint.0, def.footprint.1),
                format!("height {}", def.height),
                lower(feature.kind),
            ];
            about.extend(feature.shape().map(lower));
            if look.picture.len() > 1 {
                about.push(format!("{} frames", look.picture.len()));
            }
            if let Some(first) = groups[*at].filter(|first| first != at) {
                about.push(format!("like {}", survey.features[first].feature.name));
            }
            about.extend(look.problems.iter().cloned());
            let _ = write!(
                page,
                "<figure>{picture}<b>{}</b><br>{}</figure>",
                html(&feature.name),
                html(&about.join("\n")).replace('\n', "<br>")
            );
        }
        std::fs::write(out.join(format!("{file}.html")), page).map_err(|e| e.to_string())?;
    }
    Ok(on)
}

/// Writes `catalogue.csv`, a row for each feature.
fn write_table(
    survey: &Survey,
    names: &[String],
    groups: &[Option<usize>],
    sheets: &[Vec<String>],
    out: &Path,
) -> Result<(), String> {
    let same = same_pictures(&survey.features);
    let name = |of: Option<usize>| {
        of.map_or_else(String::new, |of| survey.features[of].feature.name.clone())
    };
    let flag = |yes: bool| u8::from(yes).to_string();
    let mut table = String::new();
    for (at, used) in survey.features.iter().enumerate() {
        let Described { def, look, .. } = &used.feature;
        let total = used.total();
        let worlds = used.worlds.iter();
        let worlds: Vec<_> = worlds
            .map(|(world, count)| format!("{world} {} on {}", count.placed, count.maps))
            .collect();
        let mut row = vec![
            ("name", used.feature.name.clone()),
            ("tdf", def.tdf.clone()),
            ("category", def.category.clone()),
            ("description", def.description.clone()),
            ("kind", lower(used.feature.kind)),
            (
                "shape",
                used.feature.shape().map_or_else(String::new, lower),
            ),
            ("drawn_for", def.world.clone()),
            ("maps", total.maps.to_string()),
            ("placed", total.placed.to_string()),
            ("placed_on_maps_of", worlds.join("; ")),
            ("footprint_x", def.footprint.0.to_string()),
            ("footprint_z", def.footprint.1.to_string()),
            ("height", def.height.to_string()),
            ("blocking", flag(def.blocking)),
            ("reclaimable", flag(def.reclaimable)),
            ("indestructible", flag(def.indestructible)),
            ("metal", def.metal.to_string()),
            ("energy", def.energy.to_string()),
            ("damage", def.damage.to_string()),
            ("model", look.model.clone()),
            ("gaf", look.gaf.clone()),
        ];
        for (sequence, frames, half, first, columns) in [
            (
                &def.seqname,
                &look.picture,
                def.animtrans,
                used.feature.picture(),
                PICTURE,
            ),
            (
                &def.seqnameshad,
                &look.shadow,
                def.shadtrans,
                used.feature.shadow(),
                SHADOW,
            ),
        ] {
            let size =
                |side: fn(&Frame) -> i32| first.map_or_else(String::new, |f| side(f).to_string());
            row.extend(columns.into_iter().zip([
                sequence.clone(),
                frames.len().to_string(),
                flag(half),
                size(|frame| frame.width as i32),
                size(|frame| frame.height as i32),
                size(|frame| frame.anchor.0),
                size(|frame| frame.anchor.1),
            ]));
        }
        let size = groups
            .iter()
            .filter(|other| other.is_some() && **other == groups[at]);
        row.extend([
            ("animating", flag(def.animating)),
            ("file", names[at].clone()),
            ("same_picture_as", name(same[at])),
            ("group", name(groups[at])),
            ("group_size", size.count().to_string()),
            ("sheet_row_and_column", sheets[at].join("; ")),
            ("problems", look.problems.join("; ")),
        ]);
        let line = |values: Vec<String>| values.join(",") + "\n";
        if at == 0 {
            table += &line(row.iter().map(|(column, _)| column.to_string()).collect());
        }
        table += &line(row.iter().map(|(_, value)| field(value)).collect());
    }
    std::fs::write(out.join("catalogue.csv"), table).map_err(|e| e.to_string())
}

/// The table's columns for a picture, and for a shadow.
const PICTURE: [&str; 7] = [
    "sequence",
    "frames",
    "half_clear",
    "picture_width",
    "picture_height",
    "anchor_x",
    "anchor_y",
];
const SHADOW: [&str; 7] = [
    "shadow_sequence",
    "shadow_frames",
    "shadow_half_clear",
    "shadow_width",
    "shadow_height",
    "shadow_anchor_x",
    "shadow_anchor_y",
];

/// The folder in `COILBOX_TA_CATALOGUE_OUT`. The pictures must not get into the
/// repo, so of its folders only `docs/reports` will do, which git leaves out.
pub fn out_folder() -> PathBuf {
    let out = std::env::var("COILBOX_TA_CATALOGUE_OUT")
        .expect("COILBOX_TA_CATALOGUE_OUT has to name the folder to write to");
    let out = std::path::absolute(out).unwrap();
    assert!(allowed(&out), "{} is in the repo", out.display());
    std::fs::create_dir_all(&out).unwrap();
    out
}

fn allowed(out: &Path) -> bool {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .unwrap();
    let climbs = out.components().any(|part| part.as_os_str() == "..");
    !climbs && (!out.starts_with(repo) || out.starts_with(repo.join("docs/reports")))
}

#[test]
fn the_catalogue_is_not_written_into_the_repo() {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR"));
    assert!(!allowed(repo));
    assert!(!allowed(&repo.join("../../docs/reports/../../src")));
    assert!(allowed(
        &repo.ancestors().nth(2).unwrap().join("docs/reports/a")
    ));
    assert!(allowed(Path::new("/somewhere/else")));
}
