//! `VFS` reads files under its own folder only, wherever the links in it lead.
#![cfg(unix)]

use std::collections::BTreeMap;
use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};

use coilbox_springlua::{stays_inside, SpringLua};
use serde_json::{json, Value};

/// A `map` folder with a file and a folder of its own, beside an `other` one.
fn folders() -> (tempfile::TempDir, PathBuf, PathBuf) {
    let tmp = tempfile::tempdir().unwrap();
    let (map, other) = (tmp.path().join("map"), tmp.path().join("other"));
    fs::create_dir_all(map.join("own")).unwrap();
    fs::create_dir_all(other.join("deeper")).unwrap();
    fs::write(map.join("own/a.lua"), "return 'own'").unwrap();
    fs::write(other.join("b.lua"), "return 'other'").unwrap();
    fs::write(other.join("deeper/c.lua"), "return 'other'").unwrap();
    (tmp, map, other)
}

fn run(root: &Path, src: &str) -> Value {
    let lua = SpringLua::new(root).unwrap();
    lua.eval_value_raw(src, "test").unwrap()
}

/// The error `VFS.Include` gives for `name`.
fn include_error(root: &Path, name: &str) -> String {
    let lua = SpringLua::new(root).unwrap();
    lua.include_value(name).unwrap_err().to_string()
}

#[test]
fn include_refuses_a_link_out() {
    let (_tmp, map, other) = folders();
    symlink(&other, map.join("out")).unwrap();
    symlink(other.join("b.lua"), map.join("b.lua")).unwrap();
    // The last two are not there, which gets the same answer.
    for name in [
        "b.lua",
        "out/b.lua",
        "OUT/deeper/c.lua",
        "out/no.lua",
        "out/no/no.lua",
    ] {
        let said = include_error(&map, name);
        assert!(said.contains("path escapes VFS root"), "{name}: {said}");
    }
}

#[test]
fn load_file_gives_nil_for_a_link_out() {
    let (_tmp, map, other) = folders();
    symlink(&other, map.join("out")).unwrap();
    symlink(other.join("b.lua"), map.join("b.lua")).unwrap();
    let src = "return { VFS.LoadFile('b.lua') == nil, VFS.LoadFile('out/b.lua') == nil,
        VFS.LoadFile('own/a.lua') }";
    assert_eq!(run(&map, src), json!([true, true, "return 'own'"]));
}

#[test]
fn file_exists_is_false_for_a_link_out() {
    let (_tmp, map, other) = folders();
    symlink(&other, map.join("out")).unwrap();
    symlink(other.join("b.lua"), map.join("b.lua")).unwrap();
    let src = "return { VFS.FileExists('b.lua'), VFS.FileExists('out/b.lua'),
        VFS.FileExists('own/a.lua') }";
    assert_eq!(run(&map, src), json!([false, false, true]));
}

#[test]
fn dir_list_leaves_a_link_out_alone() {
    let (_tmp, map, other) = folders();
    symlink(&other, map.join("out")).unwrap();
    symlink(other.join("b.lua"), map.join("b.lua")).unwrap();
    let src = "return { all = VFS.DirList('', '*', nil, true), top = #VFS.DirList(''),
        out = #VFS.DirList('out', '*', nil, true), deeper = #VFS.DirList('out/deeper') }";
    assert_eq!(
        run(&map, src),
        json!({ "all": ["own/a.lua"], "top": 0, "out": 0, "deeper": 0 })
    );
}

#[test]
fn sub_dirs_leaves_a_link_out_alone() {
    let (_tmp, map, other) = folders();
    symlink(&other, map.join("out")).unwrap();
    let src = "return { all = VFS.SubDirs('', '*', nil, true), top = VFS.SubDirs(''),
        out = #VFS.SubDirs('out') }";
    assert_eq!(
        run(&map, src),
        json!({ "all": ["own/"], "top": ["own/"], "out": 0 })
    );
}

/// The folder may be a link itself, or be under one.
#[test]
fn a_linked_root_is_read() {
    let (tmp, map, _) = folders();
    symlink(&map, tmp.path().join("linked")).unwrap();
    symlink(tmp.path(), tmp.path().join("above")).unwrap();
    let src = "return { VFS.Include('own/a.lua'), VFS.LoadFile('own/a.lua'),
        VFS.FileExists('own/a.lua'), VFS.DirList('own')[1], VFS.SubDirs('')[1] }";
    for root in ["linked", "above/map"] {
        assert_eq!(
            run(&tmp.path().join(root), src),
            json!(["own", "return 'own'", true, "own/a.lua", "own/"]),
            "{root}"
        );
    }
}

#[test]
fn a_link_that_stays_inside_is_followed() {
    let (_tmp, map, _) = folders();
    symlink("own", map.join("again")).unwrap();
    symlink(map.join("own/a.lua"), map.join("a.lua")).unwrap();
    let src = "return { include = VFS.Include('again/a.lua'), load = VFS.LoadFile('a.lua'),
        exists = VFS.FileExists('again/a.lua'), files = VFS.DirList('', '*', nil, true),
        dirs = VFS.SubDirs('') }";
    assert_eq!(
        run(&map, src),
        json!({
            "include": "own",
            "load": "return 'own'",
            "exists": true,
            "files": ["a.lua", "again/a.lua", "own/a.lua"],
            "dirs": ["again/", "own/"],
        })
    );
}

#[test]
fn a_link_to_nothing_is_not_there() {
    let (_tmp, map, other) = folders();
    symlink("own/no.lua", map.join("inside.lua")).unwrap();
    symlink(other.join("no.lua"), map.join("outside.lua")).unwrap();
    let src = "return { VFS.FileExists('inside.lua'), VFS.FileExists('outside.lua'),
        VFS.LoadFile('inside.lua') == nil, VFS.LoadFile('outside.lua') == nil,
        #VFS.DirList('') }";
    assert_eq!(run(&map, src), json!([false, false, true, true, 0]));
    // The answer is the one for a link to a file that is there.
    let said = include_error(&map, "outside.lua");
    assert!(said.contains("path escapes VFS root"), "{said}");
}

/// Two links make twice as many folders at each level, so following them would
/// go on until the VM's time is up.
#[test]
fn a_link_to_a_folder_above_is_listed_once() {
    let (_tmp, map, _) = folders();
    symlink(&map, map.join("own/up")).unwrap();
    symlink("..", map.join("own/up2")).unwrap();
    symlink("itself", map.join("itself")).unwrap();
    let src = "return { all = VFS.DirList('', '*', nil, true), dirs = VFS.SubDirs(''),
        own = VFS.DirList('own', '*', nil, true), up = VFS.DirList('own/up', '*', nil, true),
        read = VFS.Include('own/up/own/a.lua') }";
    assert_eq!(
        run(&map, src),
        json!({
            "all": ["own/a.lua"],
            "dirs": ["own/"],
            "own": ["own/a.lua"],
            "up": ["own/up/own/a.lua"],
            "read": "own",
        })
    );
}

#[test]
fn text_handed_in_is_read_from_a_folder_that_is_not_there() {
    let (tmp, map, other) = folders();
    symlink(&other, map.join("out")).unwrap();
    symlink(&map, tmp.path().join("linked")).unwrap();
    let src = "return { VFS.Include('new/deeper/x.lua'), VFS.LoadFile('New/Deeper/X.lua'),
        VFS.FileExists('new/deeper/x.lua'), VFS.FileExists('out/x.lua') }";
    for root in ["map", "linked", "not-there"] {
        let root = tmp.path().join(root);
        let files = ["new/deeper/x.lua", "out/x.lua"].map(|name| (root.join(name), "return 1"));
        let files: BTreeMap<_, _> = files.into_iter().map(|(p, t)| (p, t.into())).collect();
        let lua = SpringLua::with_files(&root, files).unwrap();
        // Nothing is there for a link to be in when the folder is not.
        let out = root.ends_with("not-there");
        assert_eq!(
            lua.eval_value_raw(src, "test").unwrap(),
            json!([1, "return 1", true, out]),
            "{}",
            root.display()
        );
    }
}

#[test]
fn a_path_to_write_is_inside_unless_a_link_leads_it_out() {
    let (_tmp, map, other) = folders();
    symlink(&other, map.join("out")).unwrap();
    symlink(other.join("new.lua"), map.join("new.lua")).unwrap();
    symlink("own", map.join("again")).unwrap();
    for name in ["", "own/a.lua", "own/new/new.lua", "again/new.lua"] {
        assert!(stays_inside(&map, &map.join(name)), "{name}");
    }
    for name in ["out", "out/b.lua", "out/new/new.lua", "new.lua"] {
        assert!(!stays_inside(&map, &map.join(name)), "{name}");
    }
}
