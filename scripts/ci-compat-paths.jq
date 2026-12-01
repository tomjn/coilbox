# The folder of every workspace crate tauri-plugin-coilbox-compat depends on,
# itself included, from `cargo metadata --no-deps` output, relative to the
# workspace root and ending in `/`.
(.workspace_root + "/") as $root
| (.packages | map({key: .name, value: .}) | from_entries) as $p
| def closure($n; $seen):
    if ($seen | index($n)) then $seen
    else reduce ($p[$n].dependencies[] | select(.path) | .name) as $d
      ($seen + [$n]; closure($d; .))
    end;
closure("tauri-plugin-coilbox-compat"; [])[]
| $p[.].manifest_path | ltrimstr($root) | rtrimstr("Cargo.toml")
