# Updatable widgets

Add one comment line to your widget naming the address where its latest version lives. Coilbox then tells players who have it when the file at that address changes, and offers to update it. This works for a widget for any Recoil game.

```lua
-- @updateURL https://gist.githubusercontent.com/someone/abc123/raw/unit_ranges.lua
function widget:GetInfo()
  return {
    name = "Unit ranges",
    desc = "Draws the range of the selected units",
    author = "someone",
    layer = 0,
    enabled = true,
  }
end
```

The game never sees the line. To Lua it is a comment, and the widget handler does not read it.

Only widgets that are one `.lua` file can be updated. A widget that loads other files, or comes as a zip or a folder, is not supported. Players can still add one from disk, but coilbox does not check it for updates.

## The line

Write it exactly like this, as the first line of the file:

```lua
-- @updateURL https://example.com/widgets/my_widget.lua
```

Coilbox only reads the line when all of these are true:

- It starts at the very beginning of the line with `--`. An indented comment, or a comment after code, does not count.
- `@updateURL` is spelled with that capitalisation and comes straight after `--` and any spaces.
- There is at least one space between `@updateURL` and the address.
- The address starts with `https://`, in lower case. An `http://` address does not work.
- Nothing but spaces follows the address on that line.
- It uses spaces, not tabs.

The first line that fits this pattern is the one coilbox uses, wherever it is in the file. A line with more text after the address does not fit, so coilbox moves on to the next. Put the line at the top so it is easy to find. A byte order mark at the start of the file does no harm.

The file at the address must carry the same line, naming that same address. Coilbox refuses to add a widget from an address when the file there names a different one.

## Which address to give

Give the address of the raw file, not of a web page about it, and make sure it always serves the latest version. If the address has a commit or revision in it, it serves that version forever and players never see an update.

For a gist, use the raw address with no revision in it:

```lua
-- @updateURL https://gist.githubusercontent.com/someone/abc123/raw/unit_ranges.lua
```

Clicking Raw on a gist gives an address with a long revision id between `raw/` and the file name, such as `raw/3f2a9c.../unit_ranges.lua`. Remove that part.

For a file in a GitHub repository, use the raw address on a branch:

```lua
-- @updateURL https://raw.githubusercontent.com/someone/widgets/main/unit_ranges.lua
```

Do not use an address with a commit hash in place of `main`, and do not use the `github.com/.../blob/...` address, which is a web page.

Any other `https` host works too, as long as it serves the file itself.

## What coilbox checks

Coilbox checks each widget's address when it starts and when the player opens the Widgets page. It does not check on a timer.

It compares the whole file with the one the player has. Any change to the file is an update, so there is nothing to bump. The `version` and `date` fields in `GetInfo()` are not used.

A check fails, and the player sees "Update check failed", when:

- the address cannot be reached over `https`, including any redirect it sends
- the address answers with an error status
- the file is larger than 512 KiB
- the file is not text
- coilbox cannot read `GetInfo()` from the file
- the file has no `@updateURL` line

If your new version starts giving orders to units and the old one did not, coilbox asks the player before updating. Some lobbies turn such widgets off.

## Moving your widget to a new address

Change the address in the line, then publish the new file at both the old and the new address:

```lua
-- @updateURL https://raw.githubusercontent.com/someone/widgets/main/unit_ranges.lua
```

Players with the old address get the new file as an update, and from then on coilbox checks the new address. Keep the file at the old address until you expect most players to have updated. A player who has not run coilbox since you moved it only finds out from the old address.
