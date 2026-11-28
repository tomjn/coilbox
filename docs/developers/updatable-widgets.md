# Updatable widgets

Add one comment line to your widget naming the address where its latest version lives. Coilbox then tells players who have it when the file at that address changes, and offers to update it. This works for a widget for any Recoil game.

```lua
-- @updateURL https://gist.github.com/someone/abc123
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

For a gist, give the gist's own address, the one in your browser's address bar when you look at it:

```lua
-- @updateURL https://gist.github.com/someone/abc123
```

Coilbox gets the gist's latest file from it. Keep the widget as the only file in the gist. A trailing slash, a `#file-...` ending or a `?` query makes no difference, in the line or in the address a player pastes.

The raw address of a file in a gist also works, with no revision in it, such as `https://gist.githubusercontent.com/someone/abc123/raw/unit_ranges.lua`. Whichever you choose, the line and the address players paste have to be the same one.

Anywhere else, give the address of the raw file, not of a web page about it, and make sure it always serves the latest version. If the address has a commit or revision in it, it serves that version forever and players never see an update.

For a file in a GitHub repository, give the address of the file's page on a branch, the one in your browser's address bar when you look at it:

```lua
-- @updateURL https://github.com/someone/widgets/blob/main/unit_ranges.lua
```

A `?` query or a `#L...` ending, which GitHub adds when you pick lines, makes no difference. The raw address, `https://raw.githubusercontent.com/someone/widgets/main/unit_ranges.lua`, also works. Do not use an address with a commit hash in place of `main`.

Any other `https` host works too, as long as the address serves the file itself.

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

## Listing it on the hub

The [Coilbox hub](https://hub.coilbox.org) can list your widget so players can find it and add it. The hub keeps no copy of the file. Coilbox installs it from your address.

The file must carry the `@updateURL` line, naming the address you list. The hub reads the file when you add it, then once a day to check it is still there. If you [move your widget](#moving-your-widget-to-a-new-address), the listing follows. The hub refuses a file larger than 512 KiB, and an address that another listing already has.

Each listing has a title and an author, and can have a description and a licence. They start as the `name`, `author`, `desc` and `license` fields of `GetInfo()`, and you can change them before you save.

You can add a listing in coilbox or on the hub.

### From coilbox

1. Go to Library > Widgets.
2. Press Show on hub on your widget's row. Only a widget with the `@updateURL` line has the button.
3. Sign in to the hub if coilbox asks you to.
4. Check the details and tick the games the widget is for.
5. Press Send to hub.

Coilbox then links to the new listing. If the hub refuses it, coilbox shows why. If another listing already has the address, coilbox links to that one.

### On the hub

1. Sign in, then open [Add a widget](https://hub.coilbox.org/widgets/new).
2. Enter the file's address and tick the games it is for.
3. Press Read the widget.
4. Check the details, then press Save the listing.
