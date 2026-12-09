# Skins

A skin changes how Coilbox looks. It can change the colours, the layout and the home page, put a title screen in place of the home page, play music and draw moving scenes behind the app. Other players make skins and share them on the [Coilbox hub](hub.md). You find yours in Settings > Skins.

## What a skin can and cannot do

A skin can:

- change Coilbox's colours, title and logos
- restyle Coilbox with its own CSS
- hide pages and settings, apart from Settings > Skins
- rearrange the home page, or replace it with a title screen
- draw pictures and moving scenes, and play music and sound
- add its own pages to the sidebar

The install drawer says which of these a skin does before you install it.

A skin cannot:

- read your files
- read your logins
- change which servers Coilbox uses
- run Coilbox's commands, such as starting a download or a game
- send requests to the internet

A skin that draws scenes does it with scripts, in what Coilbox calls panels. A panel can still let a server know that Coilbox is open, and from which internet address. It cannot send the server anything else. A panel can also play sound before you click anything.

A skin can cover or hide any part of Coilbox. That is why you try a skin before you keep it.

## Add a skin

However you add a skin, Coilbox shows you what it contains and asks before installing it. After you install it, press Try on its row in Settings > Skins to see it.

### From the hub

1. Open the skin's page on the [Coilbox hub](https://hub.coilbox.org) and press Import into Coilbox.
2. Coilbox opens Settings > Skins with the skin's details. Press Get from GitHub.
3. Read the install drawer, then press Install.

### From a GitHub repo

1. Go to Settings > Skins.
2. Type the skin's repo into the GitHub repo box, as `owner/name`, such as `someone/night-watch`. The repo's address on GitHub works too.
3. Press Add from GitHub.
4. Read the install drawer, then press Install.

You can also paste the repo's address, such as `https://github.com/someone/night-watch`, into Settings > Import.

### From a zip file

1. Go to Settings > Skins and press Add a skin.
2. Pick the skin's zip file.
3. Read the install drawer, then press Install.

## What the install drawer tells you

The drawer shows the skin's name, its author, its licence and where it came from.

Under What it contains, it lists what the skin does:

- Changes colours and layout. Every skin does this.
- Restyles Coilbox with its own CSS.
- Runs scripts in panels.
- Plays sound. A skin with panels always says this, because a panel can make sound without a sound file.

Under What it cannot do, it lists what no skin can do. A skin with panels also says that a panel can tell a server that Coilbox is open, and from which address.

The drawer can also say:

- "GitHub gave no checksum for this file, so the download was not checked." Coilbox could not confirm the download is the file the author published.
- "Coilbox ignores these settings in skin.json:", followed by the settings a skin is not allowed to use. The skin still works without them.
- "Coilbox will not install this skin", followed by the reasons. This happens when a skin tries to use a file from outside its own package, such as a picture on the internet. There is no Install button.

## Try a skin, then keep it

1. Press Try on the skin's row in Settings > Skins.
2. Coilbox reloads with the skin, and a bar at the bottom of the window says Trying, with the skin's name.
3. Press Keep to go on using it, or Go back to return to the look you had.

If you quit Coilbox without pressing Keep, it starts again with the look you had before. So if a skin covers the bar or makes Coilbox hard to use, quit Coilbox and start it again.

Standard Coilbox, in the same list, is Coilbox with no skin.

If a skin cannot be used, the bar says "This skin could not be used" and has only Go back. Settings > Skins says why.

## Updates

Coilbox checks for a newer version of each skin you added from GitHub or the hub. It checks when it starts and when you open Settings > Skins. A skin with a newer version says "Version" and the version's name, then "is out", and has an Update button.

Press Update to install it. If the new version does something the old one did not, such as running scripts for the first time, Coilbox shows the install drawer again with the new parts marked New. If the skin is the one you are using, the new version goes on trial with the Keep and Go back bar, as when you first tried it.

A skin you added from a zip file is not updated. Add the new zip to get a newer version.

### Update skins automatically

Each skin from GitHub has an Auto-update switch in its row. It is off until you turn it on.

With it on, Coilbox installs each new version as soon as it finds one. It still waits for you, with an Update button, when:

- the new version does something you have not agreed to, such as playing sound for the first time
- you tried that version before and went back without keeping it

## Remove a skin

Press the bin button on the skin's row, then Remove skin. If you were using it, Coilbox reloads without it. A skin that came with your copy of Coilbox has no Remove button.

## Show all of Coilbox

Some games come with their own copy of Coilbox that hides the parts the game does not use. On one of those, Settings > Skins can have a Show all of Coilbox switch. It appears once there is a skin to choose, either because the game came with more than one or because you added one.

Turn it on and Coilbox reloads with the hidden pages, settings, games and servers back. Turn it off to go back to the game's own selection. Anything the skin you are using hides stays hidden. The game's servers, updates and the rest of its setup do not change.

If Settings > Skins is missing altogether, the game's copy of Coilbox does not allow skins.
