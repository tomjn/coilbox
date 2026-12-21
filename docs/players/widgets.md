# Add and update widgets

Some widget authors publish their widget at an address and keep it up to date there. You can add a widget from its address, and coilbox then tells you when the author changes it. You find all of this on the Widgets page, under Library.

## Add a widget from its address

1. Go to Library > Widgets and press Add widget.
2. Paste the widget's address into the Address box.
3. Press Add from address.
4. Check which games it is for, then press Add widget.

The address must start with `https://`. It can be a gist's own address, such as `https://gist.github.com/someone/abc123`, the GitHub page of the widget's file, such as `https://github.com/someone/widgets/blob/main/unit_ranges.lua`, or an address that points at the `.lua` file itself. Widget authors give it on their page, or in the first line of the file.

If the file names a different address, coilbox does not add it and shows the address the file names. Paste that one instead. It is where the author keeps the latest version.

To add a widget listed on the [Coilbox hub](hub.md), press Import into Coilbox on its page. Coilbox opens Add a widget with the widget's title, author, games and address filled in. Nothing is downloaded until you press Add from address. Then press Add widget, as above.

A widget you add from a file on your computer is checked for updates too, as long as the file names its address.

A widget that names its address also has a Show on hub button, which lists it on the Coilbox hub for other players. See [Listing it on the hub](../developers/updatable-widgets.md#listing-it-on-the-hub).

## When a widget has an update

Coilbox checks for updates when it starts and when you open the Widgets page. A widget with a newer version at its address shows Update available. Press Update to replace it with the new version.

Coilbox keeps a backup of the old file first. When the update is done it shows where the backup is, with a button to open it.

If coilbox could not check a widget, it shows Update check failed. Press it to see why, for example because the address could not be reached or no longer holds a widget.

### If you have edited the widget

A widget you have changed since coilbox added or updated it shows Edited. Updating it replaces your changes, so coilbox asks you first and lists the files you edited. Press Update anyway to go ahead. Your edited file is in the backup.

### If the new version gives orders to units

Coilbox also asks you first when the new version gives orders to your units and the old one did not. Some lobbies do not allow widgets that do this.

## Update widgets automatically

Each widget that coilbox can update has an Auto-update switch in its row. It is off until you turn it on, including for widgets you added before the switch existed.

With it on, coilbox updates the widget as soon as it finds a new version. The row then says "Updated automatically on" with the date and time, until you next update it yourself. Coilbox still keeps a backup, but does not show a notice for it.

Auto-update never replaces a widget you have edited, or takes a new version that starts giving orders to units. In those cases the widget waits with Update available until you press Update and agree.

## Coilbox's save widget

Coilbox has its own widget that makes Ctrl+Shift+F8 save the game. Most games do nothing when you press that key. With the widget, the key saves the game, named after the map, the date and the time. Typing /savegame in the game's chat does the same.

Add it from Play > Save games with Add save keybind Ctrl + Shift + F8. It goes into the content folder of your preferred engine. A game that does not load widgets you add yourself will not load it either. See [Load a saved game](singleplayer.md#load-a-saved-game).
