# Updatable widgets and hub widget listings

A widget author keeps a single `.lua` file wherever they like, such as a gist, a GitHub repo or their own site. They add one comment line naming that address. Coilbox then offers updates whenever the file at that address changes, and the hub can list the widget without storing it.

This works for any Recoil game. Nothing in it is specific to Beyond All Reason, and it does not use BAR's widget hub manifest.

Tickets: coilbox milestone "Updatable widgets" (#5547 to #5554) and coilbox-hub milestone "Widget listings" (tomjn/coilbox-hub#710 to #713).

## Decisions

- Single file widgets only. A widget that includes other files is out of scope.
- The address goes in a comment line, not in `GetInfo()`. Coilbox and the hub can both read it without running Lua, and no game's widget handler ever sees it.
- Coilbox follows the latest file at the address. It offers each update. Each widget has its own auto-update switch, off by default.
- The hub stores no widget files and reviews no revisions. It shows that a widget exists, with its details, a link to the source and an "Import into Coilbox" link.
- Ownership of a hub widget listing is claimed with the request flow maps and games already use (`MapEdits::requestOwnership`). An owner can edit the listing and add an image.

## The header

```lua
-- @updateURL https://gist.github.com/someone/abc123
function widget:GetInfo()
  return { name = "Unit ranges", ... }
end
```

Rules, shared by coilbox and the hub:

- The line is `--` then optional spaces, then `@updateURL`, then spaces, then one address. Nothing else follows the address on that line except spaces.
- The line starts at `--`. An indented comment or one after code does not count. Spaces means the space character, not tabs.
- Only the first such line counts. A line with anything else after the address is not such a line, so a later one can count.
- The address must be `https`, written in lower case. When the first such line has another kind of address, the file has none.
- It may appear anywhere in the file, but authors are told to put it at the top.

The address should point at the file's latest version. For a gist, the address to give is the gist's own, `https://gist.github.com/{user}/{id}`. A raw gist address without a revision in it works too. For GitHub it is the file's page, or its raw address, on a branch rather than a commit.

A gist's own address is read as follows (#5564, tomjn/coilbox-hub#725):

- A trailing slash, a query and a `#file-...` anchor are dropped, from the header and from a pasted address, so both are compared and stored as `https://gist.github.com/{user}/{id}`.
- To read it, coilbox and the hub fetch `https://gist.github.com/{user}/{id}/raw`, which redirects to the gist's current file. It is not the gist API, so the API's rate limit does not apply.
- Every check below applies to what comes back. What `/raw` returns for a gist of several files was not checked. A file whose header does not name the gist address cannot be added from it.
- The answer names no file, so coilbox names an added file after the widget's `GetInfo()` name.

A GitHub file page, `https://github.com/{owner}/{repo}/blob/{ref}/{path}`, is an address in the same way (#5564). A query and a `#L...` anchor are dropped, and it is read from `https://github.com/{owner}/{repo}/raw/{ref}/{path}`, which redirects to the file.

## Coilbox

### Where a widget came from

Coilbox records a source for each widget file it knows the address of. It holds the content root and path, the address, and the sha256 of the bytes coilbox last wrote or last saw match the address. It also holds the ETag and the auto-update switch.

A record is made in three ways.

1. The player installs a widget from an address, by pasting it on the Widgets page or by following an "Import into Coilbox" link from the hub.
2. The player adds a `.lua` file from disk that carries the header. The existing add flow (`widget_add`) records it once the file is written.
3. A widget scan finds a header on a file coilbox has no record for. Coilbox records the address and the hash of the file as it is, so the first check can say whether the address holds something different.

A file without the header has no record and is never checked. A scan drops the record of a file whose header has gone. When the header names another address than the record, the scan starts the record again from the file, with auto-update off.

### Checking for updates

Coilbox checks when it starts and when the Widgets page opens. It does not poll on a timer.

1. It asks for the address with `If-None-Match` set to the stored ETag. A 304 means no update.
2. Otherwise it hashes the body. The same hash as recorded means no update, and coilbox stores the new ETag.
3. A different hash means an update is available.

The `version` and `date` fields in `GetInfo()` are not used. Authors set them rarely, and as free text that cannot be compared.

A body that is not a readable widget is not an update. That covers a body that is not UTF-8 text, has no `GetInfo()` the sandbox can read, or has no `@updateURL` header. The check also fails when the body is larger than 512 KiB, the hub's ceiling below, or when the address answers with an error or cannot be reached over `https`. The Widgets page says why the check failed. A header naming a different address is an update.

Check results are held in memory. Copies with the same address and ETag share one request, and each is compared with its own recorded hash. The ETag of a different file is not stored, because the next check would get a 304 and hide the update.

### Offering and applying updates

- The Widgets page marks each widget that has an update and offers "Update". The scan's widget name and description come from the new file.
- With auto-update on, coilbox applies the update when the check finds it, to the copies with the switch on. The switch is on the widget's row. The record holds when auto-update last wrote the file, and the row says so until another update replaces it.
- If the file on disk no longer matches the recorded hash, the player has edited it. Coilbox shows that, and the update always needs the player to confirm it, even with auto-update on. The old file goes to a backup first, as replacing a file in `widget_add` does today.
- If the new file gives orders and the old one did not (`gives_orders`), coilbox says so before updating. Auto-update stops and asks in that case. Beyond All Reason rooms can turn such widgets off.
- If the new file's header names a different address, the record follows it. This is how an author moves their widget. The auto-update switch stays as it was.

An update fetches the address again and writes what it gets over every scanned copy recorded from that address, in any content root. It does not use `widget_add`, which names files after what was picked and removes other widgets of the same name. A copy whose record already has the new hash is left alone, and a copy deleted from disk is not brought back. Each content root written to gets its own backup. Without the player's agreement to replace edits or to take a file that starts giving orders, nothing is written and the answer says which copies need it, which is how auto-update knows to stop.

### Installing from an address

The Widgets page has "Add from address" beside "Add from file". It fetches the address, checks it is a readable single file widget with a header naming that same address, then runs the same plan and add steps a file from disk goes through, conflicts included.

`coilbox://import?url=...` with a hub widget listing's address does the same, using the source address the listing holds.

## Hub

### A widget listing

A listing holds:

- the source address
- the games it is for, from the hub's game catalogue
- title and description
- author credit
- an optional image
- the owner, once someone's ownership request is approved
- the sha256, size and time of the last successful fetch, and the last fetch error

The page shows those, a link to the source, the widget's licence when `GetInfo()` names one, and "Import into Coilbox". The gallery lists widgets beside the other kinds and filters them by game.

### Adding a listing

Anyone signed in can add one with the address and the games it is for, from the hub's web form or from coilbox. The hub fetches the address and refuses the listing in these cases:

- the address is not `https`, or it resolves to a private or local network address
- the body is larger than 512 KiB, the hub's existing ceiling on a container (`Container::MAX_CONTAINER_BYTES`)
- the body is not UTF-8 text with a `GetInfo` function in it
- the file has no `@updateURL` header, or the header names a different address
- another listing already has that address

From coilbox, the title, description, author and licence come from the sandboxed `GetInfo()` read. From the web form, the hub fills each field it can find with a pattern match on `name = "..."` and the like, and the person adding it types the rest.

### Keeping it current

The hub fetches each listing's address again on a schedule, and when the owner asks. It updates the stored hash, size and fetch time. It does not change the title or description, which the owner edits. When the latest fetch failed, the page says the source could not be reached and since when. The listing stays up.

When the file's header names a new address, the listing switches to it once the new address passes the same checks. If another listing already has the new address, the listing keeps the old one and records the clash.

The schedule is not set in this spec. The first ticket should pick it from what the existing scheduled jobs on the hub use.

### Ownership

The listing page offers "Ask to own this widget" through the same request and moderation queue as maps and games. An approved owner can edit the title, description, credit and games, and add an image. They cannot change the source address. Moving the widget is done by changing the header in the file, as in coilbox.

## Out of scope

- Widgets made of more than one file, and zips.
- Hosting widget files on the hub.
- Reviewing or pinning a revision.
- Gadgets, and Lua that goes into a game archive.
- Reading BAR's widget hub or any other existing catalogue.
