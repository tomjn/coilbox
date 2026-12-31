# Unit builder

Assemble a Recoil or Spring unit out of pre-textured parts, animate it from a preset, and write it into a game. No modelling, no UV work: every part in a pack shares one texture, so anything you build from them is already mapped.

The builder is a modding tool, so it is hidden until you turn on **Unit tools** in Settings > General. It then appears in the sidebar as **unit builder**, with **Models** for what you have built and **Lego parts** for what you can build from.

![The unit builder: a unit on a marked ground plane, tool buttons down the left, the piece tree and the selected piece's settings on the right, and the parts strip along the bottom.](/screenshots/lego-builder.png)

Three things to know before you spend an evening on this:

- A unit you export is on no builder's menu, so nothing in the game can build it until you add it in the workshop. See [making the game use the unit](#making-the-game-use-the-unit).
- A unit built from parts does not belong to a game yet, so the builder has no movement classes to offer it and exports it static. A unit opened from a game can be given one. See [movement](#movement).
- The engine draws a built unit much paler than the builder does. Nobody knows why yet ([issue #4175](https://github.com/tomjn/coilbox/issues/4175)).

## Build a unit

Go to **Units** and press **New unit**. **Blank** gives you an empty unit with one piece, `base`, which is the root everything else hangs off. A body plan, such as **Two legs** or **Wheels**, gives you a unit whose bones are already placed and moving. See [Start from a skeleton](#start-from-a-skeleton).

**Name it.** The name at the top left is what the unit is called in the overview. Under it is the export name, which is the base name of every file the export writes, and a Lua identifier, so it is lower case with underscores. It follows the title until you set it to something of its own.

**Add parts.** The **Inventory** tab of the strip along the bottom holds the parts and compound parts. Search it, narrow it by colourway, and click a part to add it. With a part selected in the unit, the new part is [joined](#joins) to a free face of it, in this order: top, front, back, left, right, bottom. The selected piece stays selected, so clicking more parts fills its other faces. Once every face has a part joined to it, the next goes on the face with the fewest. Collapse the strip with the chevron when you are done reaching for parts.

**Place a part on a face.** With nothing selected, or with a piece that has no faces such as `base` or a flare, clicking a part in the strip starts placing it. Hover a face of any part and a translucent copy shows where it will go. Click to add it there, joined to that face. While placing, `N` joins it by its next face and `T` turns it a quarter turn about the face. `Escape`, or clicking the same part in the strip again, stops. In a unit with no parts yet there is no face to hover, so click anywhere in the view to add the first part at the origin.

**Move it.** Drag the gizmo in the 3D view, or type numbers into the selected piece's Position, Rotation and Scale fields. `G`, `R` and `S` switch the gizmo between move, turn and scale. A move drag works differently for a joined part and a free one:

- A joined part slides along the face it is joined to and stays joined. It moves in steps of the part unit, counted from where it rests.
- A free part moves in steps of the part unit, measured on its parent's axes, so the Position fields read round numbers. It snaps to the corners, face centres and middles of nearby pieces. Snap one of its faces onto a face that points back at it and the two are joined, and the part now hangs off the piece it joined.
- Hold `Alt` while you drag to place a part freely, with no step and no snap. A joined part dragged with `Alt` is detached and stays where you drop it.
- Hold `V` while you drag to snap vertex to vertex instead. The nearest pair wins, one vertex of the piece you drag and one of any other, and the view names that piece. With no vertex in reach the piece moves freely. A piece with no part offers its origin. A vertex has no direction, so nothing is joined, and a joined part goes on sliding on its face. `Alt` and switching snapping off win over `V`.

The part unit is set by the pack, and is 0.25 for the bundled one. See [part unit](../reference/lego-parts-pack.md#part-unit). Turning steps by 15 degrees, and `Alt` turns that off too. A part from an imported model has no move step. The view names what a drag has snapped to, or the step it is moving in, while you do it.

**Resize a part.** Press `S` with one pack part selected and a plate appears on each face of its box, in place of the scale gizmo. Drag a plate and the part is swapped for the pack part of that size, in the same colourway, shape and material, as one undo step. A part is a fixed mesh, so the drag snaps to the nearest size the pack has with the same other two sides. The readout gives the size in elmos and part units, and says when it snapped. When the pack has nothing longer, nothing shorter or no other size on that axis, it says that instead. Many parts in the bundled pack have no other size along some axis. See [sizes in the bundled pack](../reference/lego-parts-pack.md#sizes-in-the-bundled-pack). `Alt` does nothing here. The uniform scale lock keeps the scale gizmo, which stretches the part instead.

The opposite face stays where it is, unless the part is joined, in which case it stays on its join. Parts joined to it follow their connectors, and other pieces hanging off it stay where they are. A [generated shape](#generated-shapes) resizes the same way, without the swap.

**Say what each piece is.** With a piece selected, the panel on the right sets:

- **Name.** Lower case and unique, because a unit script addresses pieces by name.
- **Hangs off.** Which piece carries it. Dragging a row onto another in the tree does the same thing. Changing it detaches a joined part, which stays where it is.
- **Turns about.** Where the piece's origin sits inside its part: middle, top, bottom, left, right, front or back. A piece of an imported model can also go back to the point it was imported with, under **As imported**, when that is none of the seven. The menu says **Custom** when the point is none of these. This is the point the piece turns about and the point its children hang from. A leg wants its top, not its middle. The button beside the menu puts the move handles on the point. Drag it, or click the piece to put it on the nearest vertex. The piece and everything hanging off it stay still. The three fields under the menu are the same point in the piece's own space, where 0, 0, 0 is the middle of a part or the point an imported piece came with. With symmetry on, a twin or a ring gets the same point. Saved poses and actions turn the piece about the new point.
- **Role.** What the piece is, so the animation presets know what to move.

**Split an imported piece.** A model made elsewhere often arrives as one piece, so its turret cannot turn. Select the piece and press **Split piece**. The view gives each group of triangles that is not joined to the rest a colour of its own, and a list beside it has them with the largest first. Pick groups by clicking them in the view or in the list, and click again to let one go. Point at a row in the list to see a box round its group. **Make a new piece** turns the picked groups into one new piece, as one undo step. At least one group has to stay behind.

The new piece hangs off the one it came from and nothing moves. It turns about its own middle, so put its [turning point](#build-a-unit) on the real joint next. The old piece keeps its name, its role and its children. Both keep their texture fixes, and a piece from a game can still only be used in that game. Something joined to a face of the old piece is detached where it stands if that face has moved. A duplicate of the piece does not change.

Triangles that share a corner position count as joined. A piece that is all one group says so, and has to be cut in a modelling program such as Blender.

**Merge imported pieces.** A hull that came in as thirty panels can be one piece. Select the pieces and press **Merge pieces**, which says how many it will take. Nothing moves, and it is one undo step. The piece in the **Merge into** menu keeps its name, its parent and its turning point. That is the piece you selected last until you choose another, or the root when it is one of them, because a unit cannot lose its root. Parts, generated shapes and empty pieces in the selection stay as they are.

Whatever hung off a merged piece hangs off the one that is left, in every loadout. Something joined to a face is detached where it stands if that face has moved. The other pieces go, so the panel lists the ones in use by the script, a pose, an action or a role, and those with settings of their own such as a weapon. It finds a script's pieces by their name here and by their name in the model file, but only where the script writes the name in a `piece(...)` call. It also lists the pieces that will now move with the merged one, because a script, a pose or an action moves the piece they hang from. If the pieces came from different compound parts, those compound parts can no longer be updated in this unit.

The panel says why when pieces cannot be merged:

- They draw with different textures. A model has one pair of textures.
- They come from different games. A merged piece can still only be used in the game its pieces came from.
- One is hidden, or one is only in this loadout and another is in all of them.

A merge also stops when a piece hanging off one of them would change shape. That happens when it is turned and would go under a piece scaled by different amounts on each axis. Merge into another piece instead.

**Add empty pieces** with the `+` above the piece tree. An empty piece has no geometry. It carries other pieces, and it is how flares, aim points and emit points are made. Empty pieces are real pieces in the exported model, not an editor convenience.

**Hide a piece** with the eye button on its row in the tree, to get it out of the way while you work on what is behind it. Hiding is editor-only: a hidden piece is still exported.

**Sit the unit on the ground** with the arrow button in the left-hand toolbar, which drops the whole unit so its lowest point is at ground level.

Everything saves itself shortly after your last edit. The Save button forces it, and the label beside it says whether there is anything outstanding.

### Keyboard shortcuts

Press `?` for the full sheet, or the keyboard button in the bottom right of the view. It is generated from the same table the handlers dispatch through, so it cannot fall out of step with what the keys actually do.

The ones worth learning first are `G`, `R` and `S` for the three gizmo modes, `F` to frame the selected piece, and `Alt` held down to place a piece freely.

### The piece actions

The buttons down the left of the 3D view act on the selected piece: duplicate, paste, [save as a compound part](#save-a-compound-part), delete. They are in the view rather than the sidebar because that is where the piece is.

Copy and paste go through the system clipboard, so they cross windows. Copy a leg in one unit, paste it into another. Anything on the clipboard that is not a piece is rejected with a reason. A pasted piece whose part is not in any installed pack still pastes: the names, the hierarchy and the transforms are real work, so they are kept and the missing geometry is reported rather than dropped.

### Look at the texture

For a unit opened from a model, **Show the texture** at the top of the Texture tab puts the texture, flat, where the 3D view was, with the model's triangles drawn over it. The triangles of the selected piece stand out, and hidden pieces are left out. It is for looking only. Close it with **Close**, `Escape` or anything that needs the 3D view.

| Channel | What it shows |
| --- | --- |
| Colour | Red, green and blue of the first texture. |
| Team colour | Alpha of the first texture, as grey. White is all team colour. |
| Glow | Red of the second texture, as grey. |
| Reflectivity | Green of the second texture, as grey. |

The wheel and a pinch zoom, and a drag pans. It opens on the picture itself. `0`, a double click or **Show everything** also takes in triangles that fall outside the picture, which are drawn over a dimmed repeat of it, as the engine repeats the texture there.

## Joins

A join holds a part to a face of the piece it hangs off. Move, turn or resize that piece and the part stays on its face.

A part is joined when you add it from the strip with a part selected, place it on a face, or drag one of its faces onto a face that points back at it. Units built before joins existed open unchanged, with every part free, until you do one of those.

Every part has six faces, named for the unit's directions: top, bottom, front, back, left and right, as in [Which way it faces](#which-way-it-faces). A pack can state a part's connectors instead, and those keep the names the pack gives them. See [connectors](../reference/lego-parts-pack.md#connectors) in the pack guide. **Connectors** in the piece panel gives one piece connectors of its own, clicked onto the model or added at its origin, each with a facing and an up direction. A piece with its own connectors joins only through those, not through its part's faces. A generated shape has connectors of its own, as [Connectors on a shape](#connectors-on-a-shape) describes.

**See a join.** A joined piece has a link mark on its row in the piece tree, and hovering the mark names both faces. With the piece selected, the view outlines the face it is joined by and the face it is joined to. **Show free faces**, in the piece panel, outlines the rest of its faces too. The outlines are drawn only in the builder and are never exported.

**Joined to**, in the piece panel, names the piece and face it is joined to and the face it is joined by, or reads **Free**. **Along** and **Up** move the part across the face, and **Twist** turns it about the face, in degrees.

**Detach** frees the part where it is. Changing **Hangs off**, turning the part, typing a new position or rotation, and dragging it with `Alt` all do the same. Changing its scale keeps the join.

**Scaling.** A joined part keeps its own size when the piece it is joined to is scaled, and stays on the scaled face. A free part still scales with the piece it hangs off. A joined part is not mirrored when the piece it is joined to is.

**Change part**, in the piece panel, swaps a piece's part for another shape or colour without rebuilding what hangs off it. The drawer has the parts search and filters, with the current shape's other colourways first. Joins carry across. A join keeps its face when the new part has a face of the same name, or moves to the face that points the same way. Parts joined to the piece follow the new part's faces. **Turns about** keeps its setting, and any of the piece's own connectors that fall outside the new part are removed and named under the button.

**Broken joins.** A join that names a face its part no longer has is broken, which a part swap can cause. The piece stays where it was, Joined to reads **Broken** in red, its tree mark is red, and the problem is listed above the viewport. Detach it, or drag it onto a face again.

**Corners.** The Indoor library's corner parts, with `mitre` in their names, are cut at one end, and a corner is one part and its mirror image. Place the first part. Click the same part again in the inventory with nothing selected, point at the cut end of the first, press `N` until the two cut ends meet, and click. The second part now runs the wrong way. Type `-1` in its **Scale** field and the corner closes. **Mirror** does not do this, as it moves the part to the other side of the unit.

**Copies.** Duplicate keeps the original's join. Mirroring a part, in place or as a copy, joins the copy to the face where its reflection sits, and so does a twin made in symmetry mode. When no face is there, the copy is free. A twin follows its partner: slide the partner along its face and the twin stays joined, drag the partner free and the twin goes free too. A pasted part lands free, keeping the joins inside what you copied.

**Symmetry round the axis.** The symmetry options next to the button switch a new piece from one mirrored twin to a ring of copies round the vertical axis of the root piece, from 2 to 12 of them. Place a leg and the others follow it at equal angles. Each copy keeps the original's role and is a compound part instance of its own, so a ring of legs is not a walker by itself. A piece on the axis waits until it is moved off it. Change the count and the selected ring gains or loses copies in one undo step. Break in the piece panel lets the ring go and leaves the pieces where they are.

## Generated shapes

A generated shape is a piece coilbox makes from a kind and a few numbers, rather than a part from the pack. It takes any size you type, so it gives you wheels, barrels, pipes and sloped noses at sizes the pack does not have.

### The kinds

There are six. Each has its numbers in the piece panel, in elmos.

| Kind | Numbers |
| --- | --- |
| Cylinder | Axis, Radius, Length, Sides |
| Tube | Axis, Radius, Length, Wall, Sides |
| Cone | Axis, Bottom radius, Top radius, Height, Sides |
| Sphere | Whole, Dome or Bowl, Radius X, Radius Y, Radius Z, Rings, Sides |
| Dome | A sphere set to Dome, so Radius Y reads Height |
| Wedge | High at back or High at front, Width, Depth, Height, Low end |

- Sides start at 12 and rings at 4. Fewer of either makes a lighter mesh.
- A cone with a top radius of 0 comes to a point, and one above 0 is a cut cone. A top as wide as the bottom is refused, with a line saying to add a cylinder.
- A tube keeps its wall when its radius changes, and the wall must stay below the radius.
- A sphere's three radii can differ, so it can be an oval. Bowl keeps the lower half.
- A wedge slopes from its full height at one end to Low end at the other. A low end of 0 is a pure wedge, and one equal to the height is a box.

A number the shape cannot take is refused with a line saying why, and the shape keeps what it had.

### Add a shape

Shapes are listed first in the inventory, before the pack's parts. **Shapes** among the category buttons lists them alone, and choosing a colourway hides them, since a shape has no panel of its own. The search matches a shape's name and its tags, so "round" finds the cylinder, tube, cone, sphere and dome, "pipe" finds the tube and "ramp" finds the wedge. Shapes go into **Recent** and **Favourites** like parts.

Click a shape to add it at its default size. It hangs off the selected piece, or the root when nothing is selected, at that piece's origin, and is selected. It does not join a face or lie along a bone the way a part does, so move it into place afterwards.

The Lego parts page shows a shape's kind, size, numbers and tags beside a preview you can turn.

A pack with no [swatches](../reference/lego-parts-pack.md#swatches) offers no shapes.

### Wheels

There is no Wheel entry among the shapes. Use a cylinder, a tube or a cone. When one has the Wheel role, or hangs anywhere under a piece that has it, coilbox turns it so its axle lies along x, which is the axis **Wheels turning** spins about. Its origin moves onto the axle without moving the shape. The same happens when you add one there, give a piece the Wheel role, or change its Axis. The bones of the **Wheels** and **Tracks** body plans carry the role, so a cylinder added to a wheel bone spins straight away.

If a wheel is later turned by hand so its axle is off x, the problems list warns under Skeleton, as in `"lwheel1" turns about x but "cylinder" has its axle along y.` A sphere is not turned, because it has no axle.

The built in Wheel compound part is a pack part, not a shape.

### Resize a shape

Press `S` with one shape selected and a plate appears on each face of its box, in place of the scale gizmo. Drag a plate to resize the shape. It steps by the pack's part unit, 0.25 elmo on the bundled pack, and the readout gives the size in elmos and units. Hold `Alt` to resize freely, down to 0.05 elmo.

- Dragging a round side sets the radius, so both sides across the axis change.
- A tube's radius stays above its wall, a cone's bottom radius above its top radius, and a wedge's height at or above its low end.
- The opposite face stays where it is, as when [resizing a part](#build-a-unit). A joined shape stays on its join.
- A symmetry twin follows, and a wheel stays on its axle.

The shape changes its numbers, not its scale, so its texture does not stretch.

### How a shape looks

A shape has no panel detail. It tiles a small swatch of plain surface from its colourway, mirrored at each edge, at the same texture density as the pack's parts. A bigger shape shows more tiles rather than a stretched one.

On the bundled atlas the team colour colourway is plain team colour, the same colour the team colour parts are drawn in. Tan is a grainy concrete, where the mirrored tiles show a repeating pattern. Grey is a flat light grey.

A shape takes the colourway most of the unit's parts and shapes use when it is added, or the pack's first one when the unit has none. Select the shape and choose another colourway under **Colourway** in the piece panel to change it. The choices are the swatches the base pack lists, drawn with the same colour chips as the parts browser's colourway switch, and the change is one undo step. **Change part** is not offered for a shape.

A cylinder, a tube or a cone can show a wheel hub on its flat ends instead. Tick **Hub on ends** in the piece panel. The hub is the [round panel](../reference/lego-parts-pack.md#round-panels) the pack draws for the shape's colourway, fitted to each end, so it stretches with the radius. On the bundled pack it is drawn at the parts' own density at a radius of 1.6 units, and it starts to look soft past 3.2 units. A tube's end ring shows the outer part of the hub. The choice is off for a new shape, and the side keeps its swatch either way.

A shape takes team colour only where the atlas's alpha channel says so, as a part does. The bundled atlas marks its whole team colour column, so its team colour parts and shapes show the player's colour in the builder, in thumbnails and in a game. Its tan and grey ones show none. An atlas pack can paint alpha into a swatch to give shapes team colour. See [swatches](../reference/lego-parts-pack.md#swatches).

### Connectors on a shape

A shape's connectors are worked out from its kind and size, so they move when it is resized. They join like a part's: you can place a part or a compound part on them and save joins to them.

- A cylinder or tube has one at the middle of each end and four round the side.
- A cone has one on its flat bottom, one on its top when it is cut, and none at a point.
- A dome or bowl has one at its base and one at its apex. A whole sphere has the same two, and four round its middle.
- A wedge has one on each flat face and one on the slope, facing out from it. A pure wedge has no low end face, so it has no connector there.

A connector on a round side sits where the side is met going straight out from the middle. A part slid along it by grid steps moves along the flat, so it leaves the curve. A join to a connector the shape no longer has, such as a wedge's low end once Low end is 0, is broken, as in [Joins](#joins).

### Exporting a shape

A shape is written into the `.s3o`, `.glb` and `.obj` with its UVs inside its swatch on the atlas, and the ends of one with **Hub on ends** inside its round panel. It counts in the footprint, the collision volume and the model's radius and height. A shape whose kind this version of coilbox cannot make, for example one saved by a newer version, stops the export, and the message names the piece.

A model with a shape cannot be turned back into a project. Opening an exported `.s3o` as a project matches each piece to a part from the installed packs. A shape is not a pack part, so the model is refused, and the message names the first piece that did not match. Keep the unit's project if you might want to change it.

## Compound parts

A compound part is an assembly you saved to use again, such as a leg, a turret or a cab. Build it once out of parts, save it, and drop it into the next unit. Earlier versions of coilbox called compound parts compounds, and later modules. Anything saved under either name loads unchanged.

Compound parts are the answer to "where do I get a leg from". The alternative is copying pieces out of somebody else's game, which is somebody else's work and somebody else's licence. A compound part is yours.

### Save a compound part

Select the top piece of the assembly and press **Save as a compound part** in the left-hand toolbar. Select several pieces to save them as one compound part, and they keep their places against each other. A small panel asks for three things:

- **Mounts on the unit by** is the connector that joins the compound part to a unit. It opens on the connector at the lowest point of the first piece, which is the bottom face of a leg or a turret. Choose another, or **No mount**.
- **Category** is one word or two. The list offers Chassis, Wheel, Leg, Turret, Arm and Detail, plus the categories you already use. A compound part with no category is Uncategorised.
- **Tags** are extra words to search by, separated by commas.

Press **Save** and the strip opens on your compound parts. The compound part takes the name of its top piece. It keeps every piece under the selection, their roles, how they sit against each other and the joins between them. It also keeps the animation presets that move its pieces, such as **Turret sweep** for a turret. The unit's [builder settings](#units-that-build) go with it only when a build preset does.

### Add a compound part to a unit

Click a compound part in the inventory to start placing it, the same way you [place a part on a face](#build-a-unit). Hover a connector of any part and a translucent copy of the whole compound part shows where it will go, with its mount on that connector. `N` moves the mount to the next connector of its piece, and `T` turns the compound part a quarter turn. `Escape`, or clicking the compound part again, stops. Click to add it. That is one undo step, and with symmetry on it adds the twin too.

Hold `Alt` and click a compound part to add it to the selected piece at once. It joins a free face by its mount, choosing the face the way a part from the strip does. If the selected piece has no free face, the mount lands on the piece's origin. In a unit with no parts yet there is nothing to hover, so a plain click adds the compound part at once too.

A compound part with no mount joins by whichever connector of its first piece faces back at the face you hover, and the view says it has no mount. With `Alt`, its first piece lands on the selected piece's origin. When the mount is on a piece deeper in the compound part, the compound part is placed with that connector on the face, but no join is saved.

Piece names are made unique as the compound part lands, because two pieces called `barrel` would be one piece too few for a script.

The compound part's presets are added to the unit's. A preset the unit already has keeps its settings. A notice says what was added, what the unit already had, and what was held back because a role is missing. A single leg's walk, for example, waits for a leg on the other side. With symmetry on, the twin is that leg, and the walk is added with it.

### Two of the same compound part

A unit can hold the same compound part more than once, and each copy animates on its own. Every piece remembers the compound part it came from and which copy it belongs to, so two build arms are two arms rather than one arm and a spare. A preset written for one build arm or one set of legs is written for each copy: each arm aims at the build target, and each set of legs walks in a thread of its own. The Animation panel says how many it found, as in "Aim while building, 2 build arms". All the copies share one set of preset settings ([issue #4315](https://github.com/tomjn/coilbox/issues/4315)).

A duplicate or a pasted copy of a whole compound part is another copy of it. A piece duplicated inside a compound part, such as a second barrel on the same turret, stays part of that copy. A piece dragged out of a compound part to hang off something else stops being part of it. Pieces that came from no compound part count as one copy between them, so a unit built without compound parts gets the script it always had.

### Swap a compound part

A piece that came from a compound part has a **Swap compound part** button under **Change part** in the piece panel. It lists the other compound parts, with those in the same category first, and has a search box. Pick one and it replaces the whole copy the piece belongs to, in one undo step.

- If the old compound part was joined to a face, the new one joins the same face by its own mount, with the same twist. If it was free, the new one takes its place.
- Pieces you hung on the old compound part move to the new piece with the same role. Any with no match go under the new compound part's top piece, and a notice names them.
- The new compound part's presets are added the same way as when you add a compound part. A preset that only the old compound part's pieces needed is removed, and the notice names it.
- Only the selected copy changes. Its mirror twin is a copy of its own and stays as it was.

### When a compound part changes

When a compound part you used has changed, coilbox offers to update the unit. It never updates a unit by itself. Open a unit, or save a compound part while a unit is open, and a banner above the view lists each copy made from an older version of its compound part, as in "turret uses an older Turret". **Update** replaces that copy with the current compound part the way Swap compound part does, in one undo step. If you have edited pieces of that copy, the row says how many the update resets. **Dismiss** hides the banner until a compound part changes again or you open another unit.

Only a change to a compound part's pieces, presets, mount or builder settings counts. A new name, category or tags does not. A built in compound part counts as changed when an app update changes it. A copy added before coilbox began recording compound part versions is never offered an update.

Delete a compound part and its copies stay in your units as they are. The piece panel then shows "Compound part missing" above Swap compound part. Pieces added by the **Weapon** and **Build arm** buttons are never offered an update.

### The inventory

The Inventory tab lists parts and compound parts in one place. The **All**, **Parts** and **Compound parts** buttons choose which kinds show, and one search box covers both. **Recent** lists what you last added to any unit, newest first, and keeps the last 24. **Favourites** lists the items you starred. Point at a tile and click its star, or focus one and press `F`, to mark it. Click the button again to see everything. Both lists belong to you, not to a unit, and an item that is no longer installed drops out of them. The Lego parts page has the same inventory without the add-to-unit step.

The tabs and filters stay on one row. When there is less room, the words turn into icons with tooltips and the kind buttons turn into a menu. When there is less still, the drawer's tabs become one menu and every filter but the search box moves into a **Filters** button. A dot on that button means a filter in it is on, and its tooltip names which. The buttons that hide the drawer and fill the window with it stay on the row. The widths where this happens are measured from the labels in the language you use ([`useRowLayout.ts`](https://github.com/tomjn/coilbox/blob/main/src/lego/pages/components/useRowLayout.ts)), so a new control or a longer label needs no number changed.

Everything is in one grid, under the headings Shapes, Parts, Built in compound parts and Saved compound parts. Each heading counts its section, as in "Parts 373", and says "Parts 12 of 373" while a search, a category or a list narrows it. A section with nothing to show is left out. The arrow keys move through every section as one list.

**All categories** lists every part, with each shape's colourways side by side. Choose a colourway in the category menu and the Parts section shows each shape once, in that colourway, so clicking a tile adds that colourway. A shape the colourway does not have is left out. The bundled pack's one mixed part spans two colourways, so it is listed under every colourway. The heading then counts the colourway, as in "Parts 125" for the bundled pack's 124 shapes and the mixed part. The Change part drawer narrows the same way.

Clicking a tile also opens it in the panel beside the grid, in place of whatever the panel showed before. A part shows its size, its colourways, its tags and where it came from in the source file. Click another colourway to show that part instead. In the builder, when the part is the one being placed, the new colourway is placed instead. A shape shows its kind and default size, with **Add** in the builder. A compound part shows its pieces and, when it was lifted from a game, the game and units it came from, with **Place** in the builder. The panel closes with its X or Escape. On the Lego parts page it stays in view while the grid scrolls.

With **Compound parts** chosen there is a category menu beside the search box. Search needs every term to appear in a compound part's name, category or tags. Click one of your own compound parts to rename it, change its category and tags, save it to a file, share it or delete it from the panel. The name, category and tags save when you press Enter or leave the field, and Escape gives up an edit. A compound part lifted from a game cannot be saved to a file.

### Built in compound parts

The Inventory lists a set of compound parts that come with the app, under a "Built in compound parts" heading above your own. There are nine: a wheel, an axle with two wheels, a turret with a barrel and a muzzle flare, a leg, a pair of legs, a build arm, a hull section, a long hull section and a deck plate. Each one has its roles, joins, mount, category and tags set, and carries the presets that drive it: **Wheels turning** for the wheels, **Walk, two legs** for the legs, **Turret sweep** and **Recoil on firing** for the turret, and **Aim while building** and **Nano from the nozzle** for the arm. The turret and the build arm are the same pieces the Weapon and Build arm buttons add.

With the indoor library, the list has 153 pieces of rooms and ships in place of those nine: wall bays, deck edges, hull sides, doors, props, floor plates, roof parts, the outside of ships, and what stands round metal spots and vents. [Change the library of indoor and starship parts](indoor-library.md#the-pieces) says where they come from.

A single leg is the front left one. Its walk needs a right leg too, so it is held back until the unit has one. The pair of legs brings the walk with it.

You cannot rename, relabel or delete a built in compound part. Its panel has **Make my own copy** instead, which saves a copy among your own compound parts with a new id and a name like "Wheel copy", and opens the copy in the panel. The copy is yours to change.

Built in compound parts are not files. The app builds them each time it loads the parts pack, from parts in the bundled pack, so they work with any atlas. Each has a fixed id starting `builtin.`, which stays the same between versions. If you replace the bundled pack with one that lacks a part a built in compound part uses, that compound part does not appear.

### Share a compound part as a file

Click a compound part and choose **Save to file** in the panel to write it to a `.coilbox-module.json` file, which you can send to someone else. Built in compound parts can be saved too. **Load from file**, beside the compound part list in the strip and at the top of the Lego parts page, adds a compound part from a file to your own.

- A compound part that uses parts no installed pack has still loads, and a warning lists the parts that are missing.
- If you already have a compound part with the same id, coilbox asks whether to **Replace** it or **Keep both**. Closing the question keeps both.
- A name you already use gets a number, as in "Turret 2".
- A saved built in compound part loads as a copy of your own.
- A file from a newer version of coilbox is refused.

The file holds the same text a copied piece puts on the clipboard, so you can also paste a file's contents into a unit.

## Loadouts

One chassis often becomes several units: the same hull with a cannon, with rockets or with a build arm. A unit can hold several named loadouts of one chassis, and you switch between them in the builder ([issue #3281](https://github.com/tomjn/coilbox/issues/3281)).

The **Loadouts** button is under the game picker in the unit's card. Its popover adds, duplicates, renames and deletes loadouts. Once a unit has two, a switch beside the button picks the one you are editing.

- **Add** makes a loadout of the bare chassis. It starts with the current loadout's presets, unit definition and build settings, but not its own pieces and not a script you took over, because that script names those pieces.
- **Duplicate** copies the current loadout, pieces included.
- **Delete** removes a loadout and its own pieces. Delete down to one and the unit has no loadouts again.

Each piece is either part of the chassis, which every loadout shares, or the current loadout's own. An edit to the chassis shows in every loadout. A compound part you add while the unit has loadouts goes into the current one. A part you add goes on the chassis. To change which a piece is, select it and pick **Every loadout** or **Only** the current loadout in the popover. Making a shared piece a loadout's own leaves a copy in every other loadout, so nothing disappears from one you are not looking at. A piece under a loadout's own piece goes with its parent.

Each loadout has its own presets, generated or hand written script, unit definition fields and build settings. Everything else belongs to the chassis.

### Exporting loadouts

A unit with loadouts exports each loadout as a unit of its own ([issue #3282](https://github.com/tomjn/coilbox/issues/3282)). The export drawer lists the loadouts with the unit name each will get, and a choice of **This loadout** or **All loadouts**. After **All loadouts**, anything that failed for a unit, such as its build picture, is listed under that unit. A unit without loadouts exports exactly as before.

The default unit name is the unit name and the loadout name joined by an underscore, lower case, with letters, digits and underscores only: **Light** on `armpw` is `armpw_light`. You can type a different name for any loadout in the drawer. Names are unique among the loadouts. A name that is already taken gets the smallest number after it, so a second `armpw_light` becomes `armpw_light2`.

Each loadout is written by the same export as any unit, so it has its own model (its pieces differ), script, unit definition and collision script. Each also has its own receipt for every game folder. A re-export of one loadout updates its own files and no other loadout's, and a hand edit to one loadout's definition survives a re-export without touching the others. Every loadout's in game name is the unit name and the loadout name, such as "Pawn Light". The texture atlas is shared and written once. The build picture is one picture for the unit, so each loadout gets a copy of it under its own name.

A unit exported before it had loadouts keeps its old files in the game. When you export a loadout into that folder, the old name goes into the same list, unless a loadout now exports under that name, in which case that loadout takes over the receipt. The drawer offers "Treat this file as coilbox's" for each loadout whose definition in the folder has no record of being written by coilbox.

Rename a loadout and export again, or delete one, and the old name goes into the list the drawer shows under "Left behind by a rename", with an offer to remove the files coilbox can prove it wrote. The workshop lists each exported loadout as its own unit.

Switching, adding, duplicating, renaming and deleting are each one undo step. Undo past a switch and you are back on the loadout you were editing, as it was.

### Upgrade chains

A loadout can be an upgrade of another ([issue #3286](https://github.com/tomjn/coilbox/issues/3286)). In the Loadouts popover, pick **From** a loadout under its name. The chain is saved with the project as `upgradesFrom` on the loadout entry, holding the id of the loadout before it.

A chain is a line. The popover greys out a loadout that would make a loop, and one that another loadout already upgrades from. A saved file that holds a loop or a branch still opens, and the problems list reports it. Deleting a loadout in the middle of a chain links the next one to the one before it.

The switch and the Compare loadouts drawer list loadouts in chain order, and a column says which loadout it is from. In the drawer, each cell also shows what changed from the loadout before: a stat's difference (`+50`), or a mount marked `added`, `removed` or `was <compound part>`. The chain is stored and shown only. Writing it into a game as morph or upgrade data is decided in [issue #3287](https://github.com/tomjn/coilbox/issues/3287), so an export does not carry it yet.

A loadout you are not looking at keeps its pieces as they were. If you deleted the chassis piece one of them hung off, it goes on the root piece when you switch back. If the chassis took its name meanwhile, it gets a number on the end.

### Mount points

A mount point marks a connector of a chassis piece as the place a compound part goes ([issue #3279](https://github.com/tomjn/coilbox/issues/3279)). Select the piece, pick a connector under **Mount points**, then name it and type the compound part categories that fit, separated by commas. Mount points show in the viewport as orange squares, and the panel and the piece tree say what sits on each.

A compound part can only be placed on a mount point if its category is in the list, ignoring case. A compound part with no category does not fit, and a mount with no categories takes nothing. Swapping a compound part on a mount follows the same rule, and a part from the strip is refused. The message names the categories the mount takes. A compound part placed on a mount joins the loadout you are editing. Pasting or adding without choosing a face never picks a mount point. Dragging a compound part onto a mount joins it by the same rule, and a compound part that does not fit, or a plain part, lands free where you drop it with the same message.

## Judging size

A unit built from small parts can look substantial and be a fraction of a real one, so the builder gives you two readings.

The **ground** is marked in elmos: fine lines every elmo near the origin, heavier lines every footprint step, which is the 16 elmos the engine reserves ground in. Translucent plates at the origin mark the 1x1, 2x2, 3x3 and 5x5 footprints, each with its size written on it, so "does this fit a 3 by 3" is something you can see.

The **reference unit**, the sun button in the bottom right, stands a real unit beside yours at its real size: Beyond All Reason's Armada solar collector, 43 elmos across and 29 tall. Anyone who plays these games has built hundreds of them. Its geometry is baked into coilbox rather than read out of an installed game, so it is there whatever you have installed. The same button can stand one of an installed game's units there instead, and that is the unit [the stats panel](#the-stats-panel) compares yours with. Attribution and licence are in `src/lego/reference/LICENCE.txt`.

The **measure tool**, the ruler button in the bottom right or `L`, reads a distance out. Click one point on the model or the ground and then another. The viewport draws the line and lists the distance and the offset along x, y and z. A point snaps to the same anchors and guides a drag does, and holding Alt places it freely. Hold `V` to snap to the nearest vertex of any piece instead, which also works while you drag the [turning point](#build-a-unit). Measurements stay until you press Clear. They are not saved with the unit or exported. `Escape` leaves the tool.

While you drag a piece, a readout shows how far it has moved on each axis and its size. The Pieces panel shows the selected piece's size under its position, rotation and scale.

Every figure is in elmos and in steps. A scene unit is an elmo, because the exporter writes each vertex's world position into the `.s3o` with no scale in between. A step is the pack's part unit, 0.25 elmo unless the pack states another, so 4 elmos reads as 16 steps. A pack with no unit shows elmos only. Distances are along the world axes, and a piece's size includes everything under it.

## Which way it faces

A blue arrow on the ground, labelled **front**, marks model `+z`: the direction `Spring.GetUnitVectors` calls `frontdir`, pinned by the headless engine run on [issue #565](https://github.com/tomjn/coilbox/issues/565). Model `+y` is up, and model `+x` is the unit's left, being the negative of `rightdir`, not its right.

Unlike the grid and the axes helper, this one has no toggle. Get a unit's facing wrong and the only way to find out used to be in a game, so it stays on rather than risking a builder forgetting to turn it back on.

## Roles and animation presets

An animation preset is a canned motion. It does not ask you to key anything: it asks which piece is the turret, which is the barrel, which is the front left thigh. That is what a **role** is, and it is why roles are a fixed list rather than free text.

Set a role on the selected piece in the Pieces panel. The roles are grouped: Body and Door under Structure, Turret, Barrel, Muzzle flare and Aim point under Weapon, Wheel, Track, Rudder, Wake point and Landing gear under Movement, a thigh, shin and foot for each leg, and three parts of a build arm.

Legs come in numbered pairs, with pair 1 at the front and the numbers going back along the body. A unit can have any number of pairs. The list always offers one pair more than the unit has, so to add a fourth pair, give a piece a role from pair 4.

Then open the **Animation** tab. Each preset says what it does and what it needs, and one it cannot use yet names the missing role rather than sitting greyed out with no explanation:

| Preset | Needs |
| --- | --- |
| Walk, two legs | A thigh and a shin on each side of one pair |
| Walk, four legs | A thigh on all four legs |
| Walk, any number of legs | A thigh and a shin on every leg, up to the last pair |
| Turret sweep | A turret, and a barrel if there is one |
| Wheels turning | At least one wheel |
| Rudder follows turns | At least one rudder |
| Front wheels steer | At least one wheel |
| Body rocks on starting and stopping | A body |
| Wake while moving | At least one wake point |
| Landing gear | At least one landing gear piece |
| Build arm | A build arm |
| Doors | At least one door |
| Hover and bob | A body |
| Aim point | An aim point |
| Recoil on firing | A barrel |
| Idle sway | A body |
| Body settles after a shot | A body |
| Turret looks around when idle | A turret |
| Wreck pose | A body |
| Break apart | Nothing |
| Aim while building | A build arm |
| Factory build cycle | A door |
| Nano from the nozzle | A nano emit point |

Applying one gives you sliders for its own parameters: stride time, thigh swing, sweep angle, kick distance and so on.

Three presets follow how the unit is moving, and play best under **Driving along a path**. They read the unit's speed, heading and direction while it runs, every 3 frames for the wheels and the body and every 6 for the steering.

- **Wheels turning** turns each wheel at the unit's speed divided by the wheel's radius, so a wheel rolls without slipping at every speed, slows as the unit brakes, and turns backwards when it backs up. The radius is half the width of the wheel's cylinder, tube or cone across its axle, times the scale it has in the unit. It takes the biggest such shape at or under the wheel piece. A wheel made from a part of the pack has no shape to measure, so it turns at the **Turns per second** rate unless you type a **Wheel radius**, which then applies to every wheel. The wheels read the speed while it runs rather than baking it in as the walks do, because the unit brakes after the engine's `StopMoving` and its wheels should slow with it.
- **Front wheels steer** swings the wheels ahead of the middle of the wheels with the unit's turning, up to the **Largest angle** slider, and straightens them when the turn ends. A unit with three axles steers the first, and a unit with one axle steers none. The two front wheels of a mirrored pair swing the same way, and the wheels swing the other way when the unit backs up.
- **Body rocks on starting and stopping** pitches the body back as the unit speeds up and forward as it brakes, then eases it level. **Lean at full power** is the angle for a unit speeding up at its whole acceleration, or braking at its whole brake rate, both from **Movement**, so a gentle unit rocks less than a sharp one. The lean follows the acceleration with a lag of about a third of a second.

Two presets add the small motions around a shot.

- **Body settles after a shot** defines the engine's `RockUnit`, which the engine calls after a weapon fires with the direction opposite the shot in the unit's own space. A shot straight ahead lifts the nose and a shot to one side tips the top the other way. The lean snaps to **Lean per shot** in two frames and eases level with a lag of **Settle time**. The 2.75 degree default is what Balanced Annihilation's `ROCKUNIT.H` turns the base by at full strength (500 of COB's 65536 angle units to a turn). A unit without this preset defines no `RockUnit`, so the engine makes no extra call on its shots. The preview calls `RockUnit` after each shot with the opposite of the weapon's last aim heading, as the engine does. Do not apply it with **Body rocks on starting and stopping**, which turns the same piece about the same axis.
- **Turret looks around when idle** turns each turret slowly between waypoints inside its yaw range after the unit has stood still, not aimed and not fired for **Idle time before looking**. A turret with no range looks **Turn either side** of straight ahead. The look starts from `Create`, so a unit that has never moved does it, and stops at the next `StartMoving`, `AimWeapon` or `Shot`. `StartMoving` also turns the turret back to centre.

**Recoil on firing** kicks each weapon's own barrel from its own `Shot` call-in. A flare beside the barrel, rather than under it, kicks with it.

**Idle sway** now starts from `Create` as well as `StopMoving`, so a unit that has not moved yet sways.

**Play** runs the script the presets generate, the same Lua an export writes, and shows what it does in the viewport. A mistake in the script shows up here rather than after export. Each run lasts 15 seconds and loops. Change a preset, one of its sliders or a role while a run is on screen, and the new script runs as soon as you stop editing.

**What happens to the unit**, under **Preview**, picks what the script is put through: moving, starting and stopping, standing still, switched on, building, hit and destroyed, aiming and firing, or being loaded into a transport. A scenario with something to aim at, build or carry puts a stand-in in the scene, a plain shape the script is told about, so an aim has a target you can check it against.

A weapon stops aiming when a moving target leaves its range or its arc, as it does in the engine. It checks on the first frame and every 15th frame after. A line in the Animation panel names the first weapon to stop, the frame and the reason, such as `Gun (weapon 1) stopped aiming on frame 30: the target is out of range.`

**Driving along a path** moves the whole unit. It drives straight ahead, round a right turn, round a circle, or through points you click on the ground after picking **Your own path**. It goes at the speed and turn rate under **Movement**, or one elmo a frame when the unit has none, and steers the way the engine steers a ground unit: it cuts corners and slows for tight turns. The script is told `StartMoving` when it sets off and `StopMoving` when it arrives, and `HEADING` and `CURRENT_SPEED` follow it on every frame. The engine sends `ChangeHeading` only to a Lua script, and only once a game lowers `minScriptChangeHeading`, so it is off unless you switch it on. A unit with a reverse speed backs up when the engine would, and the **Behind the unit** path shows it. It speeds up at the unit's acceleration and brakes at its brake rate, 0.5 elmos a frame squared each when the unit sets none. The camera button in the viewport stops the view following the unit. Aircraft are not covered.

A scenario the unit has nothing to do in is marked **Nothing to do** in the list. The line under the picker names the presets that would give it something, or says presets do not cover it. You can still pick it.

The scrubber under Play steps through the run one frame at a time. Marks under it show the frames where something happened, such as a shot, and clicking one jumps to that frame.

With several presets applied, the play button on a preset's own row plays that one alone, in the scenario that shows it off. The main button then reads **Play all** and goes back to all of them.

Nothing about playback is written to the unit, so stopping restores exactly what you built. Playback stays off if your system asks for reduced motion.

Presets are demonstrations of motion, not the motion itself in every case. A turret in a game points where the target is, and the sweep you see in the viewport is what that motion looks like.

### Poses

A pose is a stance you hold by hand, such as arms raised or doors open, kept under a name. Open **Poses** in the viewport controls and press **Pose the unit**. The unit is shown as the engine draws it, and the move and turn handles now change the pose. They do not change the piece, so leaving the mode puts the unit back as you built it. Scale falls back to move, and a joined piece can be turned but not moved off its face.

Type a name and press **Save** to keep the pose on the unit. Each pose in the list can be applied, overwritten with the pose you are holding, duplicated, renamed (edit the name) and deleted. Applying a pose starts from it, so you can adjust it and save the result as another pose or over the same one.

Undo and redo step through the pose you are holding first. When it has nothing left to step over, they undo the unit's own edits, such as a rename or delete in the pose list.

The Timeline tab uses the same mode. While it is paused it holds the action's pose on the playhead, and the pose is not saved with a name. **Key** writes what you changed into the action instead (see [Keying](#keying)). Pose mode's undo and redo work as above, and the pose list in the viewport controls still applies a saved pose to the held one, which can then be keyed.

A pose stores only the pieces you changed. For each piece it holds a turn in radians about x, y and z, in the order the engine applies a script's turns, and a move in elmos. These are the numbers a `Turn` and a `Move` take. A pose that names a piece you have since deleted keeps the entry, skips it when shown, and says how many pieces are gone.

### Actions

An action is a motion made of saved poses in time. In the **Animation** panel, press **New action** beside **Actions**, or **Edit keys** on an action in the list. The **Timeline** tab opens in the strip under the model, beside **Inventory** and **Script**. A unit opened whole from a game has no Inventory and keeps Timeline and Script. The settings button in the tab's header holds the action's name, the call-in that starts it (`Create`, `StartMoving`, `StopMoving`, `Activate`, `Deactivate`, `StartBuilding`, `StopBuilding`, a `Shot` call-in, or a function of its own name) and its blend in and out. Two actions cannot define the same function, and a looping one also defines its name with `Stop` after it. The later of the two is an error in the problems list and is left out of the script. The first key's time is from rest, or from the last key when the action loops.

#### The Timeline tab

The tab shows one action over time. The picker in its header chooses the action, and **New action** adds one. **Play** plays the action on the unit, alone and from rest, through `bakeAction`. The **Loop** switch is the action's own `loop`. The help icon holds the explanation, and which call-in stops a loop.

- Rows. There is one row for each piece the action moves, in the unit's piece order, with a diamond on each frame any of its channels has a key. The chevron opens a piece to one row for each of its channels, named like "Turn x". A diamond is a button that seeks to its frame. A pose key action shows through `actionTracks`, so every action appears without being changed, and an action read back from a script shows its tracks. A piece that a preset or another action also moves has a warning mark with the clash in its tooltip, from `actionClashes`.
- The ruler. `FrameScrubber.tsx` is the row the Animation panel scrubs a script run with: step buttons, a slider over the frames and a readout. The tab uses the same component as its ruler, and its width is the zoom. It runs to one second past the last key, or past where the last channel wraps back to its first key. Frames count from 0, and the readout gives the frame and the seconds. Dragging the ruler pauses and seeks. A diamond or a step puts the playhead on a frame and holds the unit in the pose there (see Keying below). Rows and the ruler are laid out by `timelineModel.ts` and placed with `markPercent` and the `mx-2` inset that `ScrubberMarks` uses, so a key and the playhead line up.
- Looping. A looping action's preview is the lead and one lap, and `ScriptTimeline.end` says what playback does after the last frame: `{ loopFrom }` repeats the lap, `"hold"` stays on the last frame, and no value loops the whole run as a scenario does. The ruler marks where the lap ends with a dashed line, and an outlined diamond after it shows where each channel wraps back to its first key. A frame of the lap past the end of the ruler is shown one lap earlier (`rulerFrame`).
- Whose run it is. `bakeAction` puts the action's id on the `ScriptTimeline` it returns. The tab and the Animation panel share the viewport, and a timeline with an `action` is the tab's. Starting a run in either replaces the other's, and the panel lets go of what it ran when the tab takes over. An edit to the action while it plays bakes it again and carries on from the frame it was on.
- Scripts that are not generated. A unit whose script is its own, or that plays a compiled script, gets a message that it runs its own script and a button to the Script tab, because a timeline would be a second writer over text you own. **Discard this script and use the presets** on the Script tab is the way back.

#### Keying

While the tab is showing and nothing plays, the tab is paused. The unit is in pose mode, held in the pose the action has on the playhead's frame, and the gizmo changes that pose as it does in [Poses](#poses). Play hands the viewport to a run of the action and lets the held pose go. Pause stops the run and holds the pose on the frame it stopped at, and so does a one shot action reaching its end. When the tab stops a run, its own `ScriptTimeline` stays the viewport's with nothing playing. That is how the Animation panel knows the tab has the viewport and lets go of a run it made, so an edit made on the tab does not start that run again. The tab asks the builder page for the held pose through `pose.onHold` and gets back what is held in `pose.offsets`. The pose draft is started with the `hold` action, which has no undo history, so pose mode's undo steps only what the gizmo did after it and then falls through to the document's.

- Key. The **Key** button writes a key on the playhead's frame for every channel whose held value differs from the action's value on that frame (`poseChanges`, to four places like the script). A key already on that frame is replaced, a channel with no track gets one, and nothing else changes. It is disabled when nothing differs, and while a blend in is under way, because the pieces are mid blend there and there is no key to write. `keyFromPose` is the one edit.
- A change that was not keyed is dropped when the playhead moves, when Play is pressed, and when an edit changes the pose under the playhead. The held pose is asked for again each time, so the change goes.
- The pose on a frame. `actionPoseAt` is the pose after that many frames of the action, so a key's diamond and the pose under it agree. It reads the frames of `bakeAction`, one earlier than the viewport shows on the same ruler frame while playing, because a bake frame is the state after that frame's call and step, and a key is reached before that frame's call. Frame 0 is the rest pose with any key that jumps on frame 0 applied. A paused tab and a playing one therefore differ by one step, a thirtieth of a second.
- Key values. Picking a key on a channel's row puts the playhead on it and shows its value in the header, in degrees for a turn and elmos for a move. Typing a value and leaving the field, or pressing Enter, is one edit, `setKeyValue`. A piece row's diamond only seeks, because it stands for several keys.
- Pose keys become tracks. The first timeline edit of a pose key action, a key or a typed value, converts it with `withTracks` in the same edit, so one undo puts the pose keys back. `convertToTracks` is the same step on its own. After it the action no longer follows its poses, and editing a pose changes only the actions that still have pose keys.
- Under a blend in the keys on the ruler are shifted from the action's own frames (`actionShift`), and the edit functions take ruler frames and store the action's.

#### Moving and deleting keys

- Drag. A key's diamond drags along its row and snaps to whole frames. A frame is `width / (frameCount - 1)` pixels, the gap `markPercent` places keys by. The tab holds the drag in the rows' own state (`Drag` in `TimelineTab.tsx`), never in the builder page's, so a drag redraws the rows and not the page. It captures the pointer, so the key can go past the end of the row. A diamond past the end is drawn on the end with its frame beside it, and the ruler grows on release, because it always runs one second past the last key. A drag ends in one edit. A click that has no movement seeks, as before, and the click that ends a drag does not.
- Piece rows. A diamond on a piece's row stands for the key every channel of that piece has on that frame, and moves or deletes them together. The refusal rule applies to the whole move, so a piece's keys never part.
- Landing. A key cannot land on a frame its channel already keys, or before frame 0. The key goes back where it was: the edit changes nothing. Dragged over such a frame the diamond is drawn in the destructive colour. A drag stops at frame 0, because `earliestMove` is the most negative offset, and the ruler has no room before it. Escape cancels a drag.
- Keyboard. With a key focused, Left and Right move it one frame and Delete or Backspace removes it. They are the same edits as the drag. The tab stops the event so the builder's own Delete, which removes the selected piece, does not also run. A key's button is replaced when its frame changes, so the tab puts focus back on the key that took its place, or after a delete on the neighbour. These keys work on a focused key only, so they are not in the shortcut list.
- The edits. `moveKeys(project, id, keys, by)` and `deleteKeys(project, id, keys)` in `src/lego/actions.ts` are one document edit each. `keys` are `KeyRef`s, a channel and a ruler frame, as `setKeyValue` takes them, and `by` is a whole number of frames. A pose key action becomes tracks in the same edit. `deleteKeys` removes a track whose last key goes. Under a blend in the ruler frame of a key is not its own frame (`actionShift`), and moving or deleting the first key changes the shift, so the tab works out where the key landed from the shift after the edit to keep the pick and the focus on it.
- Names. A key's button is named like "Turn x of arm, frame 12, 15 degrees", and a piece's like "Keys of arm on frame 12". The frame is the ruler's.

A looping action stops on the matching call-in (`StopMoving` for `StartMoving`, `Deactivate` for `Activate`, `StopBuilding` for `StartBuilding`) and the pieces return to rest. Any other trigger loops until it is started again. A function of its own gets a `<name>Stop` function. An action that does not loop plays once and holds its last pose.

The script writes each action as a thread. Each `Turn` and `Move` has the speed that reaches the key on time, worked out per axis as the distance divided by the seconds, and a `Sleep` waits for the key. Times are rounded to whole frames. A key whose pose was deleted is skipped and its time goes to the next key. Pieces a pose names that the unit no longer has are skipped. Each action has a signal of its own, written as a string, so presets and actions together are not limited by the bits of one number.

The preview plays an action by running this script, so what you see is what the game runs. Actions and presets that move the same piece fight, and the one called last wins. The panel and the problems list name those pieces, with both owners.

An action can ease in and out. Set a blend time on the action, or one for the unit under **Actions** in the Animation panel, in seconds. When an action starts over another, it reaches its first key over its blend in time from wherever the pieces are, instead of from rest. A looping action that stops returns to rest over its blend out time instead of at a fixed speed of 4. A unit where no action has a blend time is written exactly as before.

A unit that blends gives a piece two actions share to whichever started last: the other action's thread ends, and its stop no longer sends that piece home. The script keeps its own record of where each axis is, from the speed of the last call and `Spring.GetGameFrame`. It does not call `GetPieceRotation`, because the preview's script runtime has no such call. Only moves an action makes are recorded, so a blend does not start from where a preset left a piece.

#### Keys per piece and axis

An action holds either pose keys or tracks, never both. A track is one channel, a piece with `turn` or `move` and an axis, and its keys, each a whole frame and a value. A turn is in radians and a move in elmos, the numbers `Turn` and `Move` take. There is no easing, because the engine moves a piece at a constant speed between two calls. An action with tracks has `keys: []`. Nothing converts a pose key action on load, and a unit saved before tracks existed opens and exports as it did. The unit file's version does not change, because the field is additive. A build from before tracks reads an action with tracks as one with no keys.

`actionTracks` in `src/lego/actions.ts` lowers pose keys to tracks, and `withTracks` puts the result on the action. Every channel a pose moves gets a key on each key's frame, 0 where that pose leaves it alone. A frame is the running sum of each key's seconds, each rounded to whole frames as the script rounds it. A track has one key to a frame, so a key with no seconds of its own goes one frame after the key before it, and keys with no seconds on frame 0 are one pose, the last.

`planAction` turns tracks into the calls the thread makes, and it is the one place timing is decided. `emitActions` prints the plan as Lua and `bakeAction` plays it into a `ScriptTimeline`. Pose key actions go through `actionTracks` first, so there is one writer. The rules:

- A channel with a segment that starts on a frame gets one call there, to its next key's value at the speed that arrives on that key's frame. A channel whose value does not change gets no call.
- Calls on one frame are written with those that put a piece there first, then in piece order, turn before move, then x, y, z. One `Sleep` waits for the next frame that has calls.
- A channel's first key is reached from rest starting on frame 0. A key on frame 0 is a call with no speed.
- A looping action is as long as its last key frame over every channel. Each channel wraps from its last key to its first, arriving that many frames after its first key. The lead covers frames 0 to the length and the `while true do` body covers one lap. An action with one key frame has no lap. An action that does not loop ends after its last calls with no `Sleep`.
- With a blend in, every channel that moves blends to its value on the first key frame over the blend time, and the lead goes on from there. A channel keyed later than that is part way along its way from rest on that frame, so it blends to where that is and goes on to its first key.
- Signals, stop functions, the blend helpers and the start lines are as for pose keys.

For an action made of poses this writes the script it always wrote, except that two keys in a row that write no calls share one `Sleep`, and a looping action that cannot loop ends with a `Sleep` as before.

`bakeAction` plays the plan from rest, one frame at a time, as the engine and the Rust script runtime move a piece: at a constant speed, with a turn taking the shorter way round. The engine's step is `fmod(dest - cur + 3π, 2π) - π` (`UnitScript.cpp:142`), so one call for half a circle or more can go the other way round. `planAction` cuts such a turn into steps of at most a third of a circle (`turnSteps`), each ending on a whole frame, so the piece goes the way its keys say. The keys stay as they are. This covers the way from rest and the wrap of a loop as well. In the script each step but the last ends with the comment `-- on the way to the next key`. A turn with less than one frame for each third of a circle is written as one call, and the problems list says it has too few frames. The bake and the printed script agree on every frame to four places, which `actionTracks.test.ts` checks under luajit.

`normaliseTracks` drops keys that start no change and end no change, such as a repeat of the previous value at the end of an action that does not loop. The script does not write them, so a reader cannot bring them back. It keeps a key on the first frame, which a blend uses, and for a looping action a key on the last, which sets the lap.

A track whose piece was deleted stays in the document, is skipped when written and is counted in the problems list, as a pose naming a deleted piece is.

### Units that build

The engine asks a builder and a factory different questions, so they get different presets.

A builder is handed a heading and a pitch worked out from whatever it is building, recomputed every time. **Aim while building** turns the arm base to that heading and the arm to that pitch, waits for both, and swings them home when the job stops. A factory is handed nothing at all, because it builds inside itself and there is nothing to point at, so **Factory build cycle** opens its doors while it works and shuts them after.

**Nano from the nozzle** is not motion. It answers the engine's question about where the build spray comes out, taking each piece marked **Nano emit point** in turn. Those are usually empty pieces called `nano1`, `nano2` and so on, carrying no geometry: add them with the empty piece button. Without this the spray comes from the model's origin, which on a tall builder is somewhere around its feet.

**Build arm** used to sweep whenever the unit was switched on, which for a builder is nearly always. It now runs while the unit is actually building. If you applied it before this change, that is what altered.

The **Build arm** button above the piece list (the wrench) adds the whole arm in one step: a base, an arm on it, a nozzle on the arm and an empty nano point at the nozzle's end, each with its role set. It also applies **Aim while building** and **Nano from the nozzle**, and it is one undo step. It hangs off the selected piece, or the root when nothing is selected.

At the top of the Animation panel, under **What it builds with**, two lines say what the unit has become. The first names the kind and why. A builder that moves, with a movement class and a speed above zero, is a mobile builder. One that does not is a static builder. A static builder is a factory when the game's file for the unit has a yardmap, and the engine needs nothing else (`IsFactoryUnit` is a builder that cannot move and has a yardmap). The builder writes no yardmap, so a unit is a factory only after the workshop adds one to the exported file. The second line says what it builds, read from that file's `buildoptions`. The build list belongs to the workshop, so the line links to **Unit tweaks** rather than offering an editor.

Two things happen automatically for a unit with any build role on it.

Its definition is written as a builder, with `builder`, `workerTime`, `builddistance` and `canassist`. The three numbers go together because the engine reads a builder with no work rate as not a builder, so `builder = true` on its own clears itself. **What it builds with** at the top of the Animation panel sets the work rate and the reach.

Its script sets build stance. That one is written for every unit, builder or not. `CBuilder::StartBuild` refuses to begin until the unit says it is in stance, and a script is the only thing in the engine that can say so, so a builder whose script leaves it out queues a build and waits forever with nothing in the infolog to explain it.

### Units that fight

The **Weapon** button above the piece list (the crosshair) adds a weapon compound part in one step: a turret, a barrel pointing forward and an empty muzzle flare at the barrel's end, each with its role set. It also applies **Turret sweep** and **Recoil on firing**, and it is one undo step.

Every turret and aim point on the unit is listed under **Weapons** in the Animation panel, with a picker for what it fires. The picker offers the weapons in the workshop projects for the unit's game, then the game's own weapon table. Beside a pick it shows the weapon's range, damage and reload time. **Arc, degrees** narrows where it can fire, and **Facing, degrees right** turns that arc away from the front. Left empty, the arc is the engine's full circle.

The unit's game is the one it was opened from, or else the game it was exported into. A unit with neither has no weapons to offer, and the picker says so when it is opened.

On export, slot 1 of the definition's `weapons` table is the first turret or aim point with a weapon picked, slot 2 the next, and so on in piece order. A slot names a game weapon as the game keys it, in both `name` and `def`. A narrower arc adds `maxangledif` and `maindir`.

The generated script numbers its weapons the same way, so `AimWeapon2`, `AimFromWeapon2`, `QueryWeapon2` and `Shot2` are slot 2. Each weapon aims its own turret and barrel, fires from its own flare and kicks its own barrel on recoil. A barrel or flare belongs to the nearest turret or aim point above it in the piece tree, which is where the Weapon button puts them. One with no turret above it goes to the first weapon that has none. Until any weapon is picked, every turret and aim point is numbered, so the Aiming and firing scenario aims all of them. Each weapon has its own signal, so aiming one never cancels another's aim.

A weapon from a workshop project is a reference, not a copy. Each export reads it from the project again, so the weapon you edit in the workshop is the one the game gets, and writes it to `weapons/coilbox_<unit>_<key>.lua`. That is the file and the full name `<unit>_<key>` the workshop's own compile writes for an equipped weapon. If the project or the weapon is gone, export leaves that slot out and says so.

Splinter Faction, Balanced Annihilation 15.9.8 and Beyond All Reason all read `weapons/*.lua` through the engine's `gamedata/weapondefs.lua`, and all three also copy a unit's own `weapondefs` into the weapon table from their `gamedata/weapondefs_post.lua`. The builder uses the file rather than the unit definition, so a change you make to the weapon in the workshop reaches the game on the next export.

The weapon range button in the viewport's camera group, beside the collision and aim point buttons, draws each weapon on the ground. It is off until you turn it on. A turret that turns all the way round gets a ring at its range, and one with a narrower arc gets a wedge covering only that arc. A line drops from the piece the range is measured from to the middle of the ring. Each weapon has its own colour and a label such as `1 lightlaser, stated range 180`. The drawing follows the engine's own range and arc tests. A cannon's range in the engine depends on its shell speed and the map's gravity, so for a cannon the ring is its stated range ([issue #4274](https://github.com/tomjn/coilbox/issues/4274)).

The `weapons` table is one of the fields the build decides, so a re-export brings it up to date while nobody has edited it. Once you change the table in the file, export leaves it as you wrote it. See [What export writes](#what-export-writes) for the rule.

### The script behind the presets

The **Script** tab, in the strip along the bottom, shows the Lua the presets generate, ready to copy. The **Script** button at the top of the Animation panel opens it. It declares a local only for the pieces it actually uses. It is also the script the preview runs, so what plays in the viewport and what an export writes cannot drift apart.

The engine calls this the unit script, and it is written on export to `scripts/<unit>.lua`. Animation is most of what it does, which is why the builder puts it behind the Animation panel, but the same file is where a game's own `Create`, `Killed` and `AimWeapon` hooks would go. It is loaded by the unit script framework that games ship in `LuaGadgets/Gadgets/unit_script.lua`, which reads the file named by the unit definition's `script` key.

A unit with weapons gets one set of `AimWeapon`, `AimFromWeapon`, `QueryWeapon` and `Shot` for each weapon, numbered like the definition's weapon slots. See [Units that fight](#units-that-fight).

**Take ownership of this script** hands it to you, so you can edit it. From then on the Script tab is an editor, the text is stored on the unit, and an export writes exactly what you wrote. The presets stop generating it at that point. The Animation panel drops the preset list and plays your text in the same player.

You do not need to take ownership to see the unit run. The preview already plays the generated script, so ownership is only for changing it by hand.

A unit opened out of a game brings its own script with it. See [Opening a unit from a game](#opening-a-unit-from-a-game).

**Import** on the Script tab loads a `.lua` unit script from a file. To take the script of another unit in the same game, open it under Game units in the inventory and choose **Use its script**. A compiled unit's `.bos` is converted first, as it is when a unit is opened from a game, and the library files and unit definition the script reads come with it.

The script's piece names are matched to the unit's. A name that differs from one of the unit's pieces only in case is changed to the unit's spelling, because an `.s3o` keeps its piece names exactly and a script asking for `Arm` cannot find `arm`. Any other name the unit lacks is listed above the editor, and **Match pieces** renames each one to a piece you pick.

A simple script becomes actions, which you can then edit like any other. See [Actions](#actions). Where every piece that moves arrives as the next `Sleep` ends, the actions are pose keys and poses. Where pieces arrive on different frames, or the unit blends, they are tracks, one per piece and axis, with no poses. Everything in the script has to fit, or none of it is taken apart and it is kept as the unit's own script, exactly as written apart from the case changes. The unit also needs no presets applied and no compiled script, because either would keep playing beside the actions. What fits:

- `local` piece declarations, one name or several to a call, and `local` signal numbers or strings.
- A `local function` thread made of `Turn` and `Move` calls with number arguments and `Sleep`, with an optional `SetSignalMask` first and at most one `while true do` loop at the end.
- Pose keys, when each `Sleep` ends a key and every axis that moves has the speed that arrives exactly when the `Sleep` ends. That speed is the distance divided by the `Sleep` in whole frames (`floor(ms / 33)` of them, at 30 a second). The last key of a thread that does not loop has no `Sleep`, and its speeds have to agree on one time. A loop with no lead in, or a lead in that plays the same keys in the same times as the loop, which is how the builder writes one, is read this way.
- Tracks, for a thread that is not that shape. A call on frame s that goes to d at speed v makes a key on s that holds the channel's value there, and a key on the frame it arrives, `s + |d - value| / v × 30` rounded to a whole frame. The speed has to be the one the builder writes for that many frames, to four places, so a speed that does not come out of a whole number of frames does not fit. A channel's first call from rest on frame 0 only makes the key it arrives at. A call with no speed is a key on frame 0 and does not fit anywhere else. A call has to start after the channel's last one has arrived, and has to change the value, or the script does not fit.
- A loop read as tracks needs a lead in as long as the loop. Each channel's last call in the lead goes back to its first key, and that arrival is not a key of its own. If the loop waits after every channel's last key, its length comes from the `Sleep`s, and the end of the lap gets a key that holds the value of the first channel that ends where it began. Where no channel does, the script does not fit.
- A unit whose actions blend. The script carries the builder's blend helpers (`ACT_AT`, `ACT_OWNER`, `act_go`, `act_over` and the four calls built on them), exactly as written, and every `Turn` and `Move` in a thread and a stop function is an `ActTurn` or `ActMove`. Every action is read as tracks, never poses, because the blend takes the place of the first key's time. A blend in is a `BlendTurn` or `BlendMove` on frame 0 for every channel that moves, all over the same time, and the thread goes on from the frame the blend ends on. A blend out is the stop function sending every piece home with `BlendTurn` or `BlendMove` over one time, and the stop has to be exactly what the builder writes for those pieces, including the `ACT_OWNER` guard on a piece two actions share. A script that has the helpers and anything else, or helpers that have been changed, or `ActTurn` with no helpers, is kept as the unit's own.
- The first key frame of an action that blends in. For an action that does not loop the script does not record it, because two one shot actions with different first key frames and the same blend time write the same script. The reader picks the frame the blend ends on. That is where the ruler of the Timeline tab puts the first key under a blend in anyway, so the action's own frames and the ruler's are the same (`actionShift` is 0). A test covers it (`importBlend.test.ts`). A loop does show it. Its lead in is as long as its lap plus the frames the blend replaces, so the first key is on `blend frames - (lead in frames - lap frames)`, and a channel the blend left part way from rest has the key the lap goes back to as its first.
- The default blend. A time the script has that is the unit's own default (`actionBlend`) is left unset on the action, so it keeps following the default. Any other time is set on the action, which includes no blend on a unit that has a default. The script has no blend out for an action that does not loop, or a looping one with no stop function, so that takes the default. A script whose helpers are there but whose actions have no blend time to give them, such as a unit whose only blend is the blend out of an action that does not loop, is kept as the unit's own, because writing its actions would not write the helpers.
- A `script.` call-in that starts the thread with `StartThread`, alone or after a `Signal`. That call-in becomes the action's trigger. A call-in the engine does not make becomes the action's own function.
- For a looping thread started by `StartMoving`, `Activate`, `StartBuilding` or a function of its own, a stop call-in (`StopMoving`, `Deactivate`, `StopBuilding` or the function's name with `Stop` after it) that calls a `local function` of a `Signal` followed by `Turn` or `Move` calls back to 0.
- Any other call-in either empty or exactly what the builder writes for it, such as `Killed` exploding the root piece. A call-in left empty gets the builder's version.

A script the builder wrote from actions reads back to the same actions, and those write the same script again. The exception is a one shot action that blends in, which reads back with its first key on the frame the blend ends on, so its frames can differ from the original while its script does not. For tracks, "the same" means `normaliseTracks` of them, because the script has no calls for a key that starts no change and ends none. An action of one key is the old shape and so is read back as a pose key, which has the same track. Two things can change in a hand written script that fits. A stop sends pieces back to rest at the builder's speed, and a loop with no lead in reaches its first key from rest in that key's time, where the script took the loop's speed. The comment on a step is how the reader knows it is not a key. Take the comments out and each step reads as a key, with the same motion. An action of poses with such a turn reads back as tracks. A script with one call for half a circle or more stays the unit's own, because the game turns it the shorter way.

**Discard this script and use the presets** gives it back. The stored text goes and the unit is generated from its presets again. Undo brings the text back if that was a mistake, so copy it first if you want to keep it past this session. The case worth knowing about: a unit whose script was taken over and then emptied animates nothing and no preset can reach it, and this is the only way out short of editing files on disk.

## Start from a skeleton

A skeleton is the stick figure of a unit: where its joints are, what each joint is for and how it moves. A unit started from one walks, rolls or aims in the preview before it has a single part, and its parts go on joints that are already in place.

Press **New unit** and pick a body plan from the list under **Blank**. Set the size it should fit, as in [Size a skeleton](#size-a-skeleton), and press **Start**. **Back** returns to the list. The unit opens with an empty piece for each bone, each with its role set, and the plan's presets applied in the Animation panel. Then [hang parts on the bones](#hang-a-part-on-a-bone). A unit that already has pieces can be given a plan too. See [Fit a body plan to a unit you already have](#fit-a-body-plan-to-a-unit-you-already-have).

### The body plans

A plan is built only from the roles and presets that already exist, so it can do only what they can. The line under each plan in the list says what it is, and for a hovercraft, ship or aircraft what it will not do.

| Plan | Bones with a role | Presets it applies |
| --- | --- | --- |
| Two legs | A hip with the Body role, and a thigh, shin and foot on each side | Walk, two legs |
| Four legs | A body, and a thigh, shin and foot on each of four legs | Walk, four legs |
| Six legs | A body, and a thigh, shin and foot on each of six legs | Walk, any number of legs |
| Eight legs | A body, and a thigh, shin and foot on each of eight legs | Walk, any number of legs |
| Wheels | A body, and a wheel at each end of each axle | Wheels turning |
| Tracks | A body, and a run of road wheels on each track | Wheels turning |
| Turret building | A base with the Body role, a turret, a barrel and a muzzle flare | Turret sweep, Recoil on firing |
| Building | A base with the Body role | None |
| Hovercraft | A hull with the Body role | Hover and bob |
| Ship | A hull with the Body role, a turret, a barrel and a muzzle flare | Turret sweep, Recoil on firing |
| Aircraft | A body, a turret, a barrel and a muzzle flare | Turret sweep, Recoil on firing |

No plan sets a movement class, so every one exports as a unit that cannot move until you pick one under [Movement](#movement).

### Legs

Both leg plans have a leg length from hip to ankle, a stance width between the hips, and a body height, which places an empty `torso` bone above the hip where a turret goes. Each ankle is on the ground. The defaults are the medians of Splinter Faction's 23 two legged walkers: 18.8 leg length, 29.8 stance and 5.4 body height. Four legs uses the same legs and adds a body length of 27.7 between the front and back hips.

Six and eight legs use the same legs again, with the pairs spaced evenly along the body. Their **Gap between leg pairs** is the distance from one pair's hips to the next pair's. No six or eight legged model has been measured, so it starts at the four legged plan's 27.7.

### Gaits

**Walk, any number of legs** counts the unit's leg pairs from its roles and walks them in a wave. Each pair puts its feet down as the pair in front lifts, and the right leg of a pair is half a cycle behind the left. So steps run from the rear to the front along each side. This is the wave gait for a walker of any number of legs, as Song and Choi give it in "The optimally stable ranges of 2n-legged wave gaits" (IEEE Transactions on Systems, Man, and Cybernetics, 1990).

**Time on the ground** picks the gait:

| Legs | At half the cycle | Longer on the ground |
| --- | --- | --- |
| Two | The legs in opposition, as **Walk, two legs** | Both feet down for part of each step |
| Four | The trot, as **Walk, four legs** | The crawl at three quarters, one foot up at a time |
| Six | The tripod: front and rear left with the middle right, then the other three | Fewer feet up at a time, and one at a time from five sixths |
| Eight | Four at a time, alternating | Fewer feet up at a time, and one at a time from seven eighths |

It starts at the least time on the ground that keeps three feet down on average: half for six or more legs, and three quarters for four. Three quarters is where the range McGhee and Frank (1968) found the four legged crawl most stable over begins.

Legs come in pairs, so an odd number of legs is a pair with a leg missing. The Animation panel names the missing thigh and shin, as it does for any role a preset needs.

### Wheels and tracks

The wheeled plan has a body and a pair of wheels for each axle. Its proportions are the number of axles, the axle spacing, the track width between the left and right wheels' middles, and the wheel height, which is the height of a wheel's middle above the ground. The defaults are the median two axle vehicle in Splinter Faction: 2 axles, 19.6 apart, 28 wide, at 4.7.

The tracked plan has a body, a bone for each track and a run of road wheels hung off each track. Its proportions are the track length, the track width between the two tracks' middles, the track height and the number of road wheels a side. Splinter Faction has no tracked model with a separate track, so the defaults are the median Spring 1944 tank: 47.4 long, 18.3 wide, 8.8 high, with 6 road wheels a side. The road wheels are spread over 0.65 of the track's length, with their middles 0.34 of the track's height above the ground, both also Spring 1944 medians.

A wheel spins about the unit's left to right axis, so a part modelled with its axle along another axis turns end over end.

There is no role for a track, so a track bone has none. Hang the tread on it. The road wheels turn and the tread does not. A unit script cannot scroll a texture: the calls a Lua unit script has in Recoil move, turn, spin, scale, show, hide and explode pieces, and none of them reads or writes texture coordinates.

### Buildings

The turret building's proportions are the base height, which is the turret's joint above the ground, the turret height, which is the barrel's joint above the turret's, and the barrel length, from the barrel's joint to the flare. The defaults are the median of Splinter Faction's 13 static defences: 41, 13.7 and 41.1.

It has no aim point. A piece with the Aim point role carries a weapon of its own, so a turret and an aim point together are two weapons, and the script would aim a second weapon the unit does not have.

The plain building is the base alone, with no proportions and nothing to animate. No Splinter Faction building has a door piece, so add a door by hand with the Door role and **Doors**.

Neither plan has a width or a depth, because no bone sits at the edge of the base. A building's width and depth are its footprint, which comes from the parts hung on it. A building with no parts yet exports with a 1 by 1 footprint.

### Hovercraft, ships and aircraft

[Hovercraft, aircraft and ships](#hovercraft-aircraft-and-ships) says what each of these can be given today.

The hovercraft has a root on the ground and a hull at the gap above it. **Hover and bob** bobs and rocks the hull. A deck bone sits on top of the hull, a skirt bone on each side and a wake bone at the stern. The wake bone has the Wake point role and the plan applies **Wake while moving**. The deck is where a turret goes. Its proportions are the hull length, width and height, and the gap under the hull. Splinter Faction has no hover movement class, so the defaults are the median of Beyond All Reason's 20 hovercraft: 40.2 long, 31.1 wide, 14.9 high, 0.1 off the ground. Two of them dip just below the ground, so the gap starts at 0.

The ship is the turret building on a hull. The hull is the root, at the waterline. A wake bone with the Wake point role and a rudder bone with the Rudder role sit at the stern. Its proportions are the hull length, the deck height, which is the turret's joint above the hull's, the turret height and the barrel length. The defaults are the median of Splinter Faction's 10 ships: 89.2, 9.3, 5.8 and 14.3, with the gun's three from the 8 that carry a turret. No bone sits at the side of the hull, so the plan has no beam. It does not rock, so add **Hover and bob** with a small bob for a ship on a swell.

The aircraft is a body and a gun, with the barrel's joint on the turret's, which is how all 7 of Splinter Faction's aircraft with a gun carry it. Its proportions are how far the gun sits ahead of the body's joint, which is negative for a tail gun, how far above, and the barrel length. The defaults are the median of those 7: 5.1, 1.9 and 5.2. **Hover and bob** is not applied, because it keeps running after the aircraft lands.

### Describe it instead

**Describe it instead**, under the plan list, asks four questions in place of a plan:

- **How does it move?** Two legs, Four legs, Six legs, Eight legs, Wheels, Tracks, Hovers or Does not move.
- **How many weapons?** 0 or 1.
- **Does it build?** No or Yes.
- **How big?** The same size fields as for a plan.

The first answer picks the plan. A unit that does not move is the turret building with a weapon, and the plain building without one. A weapon adds a turret, a barrel and a muzzle flare, with **Turret sweep** and **Recoil on firing**. Building adds a build arm base, an arm, a nozzle and a nano emit point, with **Aim while building** and **Nano from the nozzle**. These hang off the torso of a walker, the body of a vehicle, the deck of a hovercraft and the base of a building. The gun takes the turret building's turret height and barrel length, and the nano point starts 17.1 elmos up, the median of 63 Splinter Faction models with a nano piece. The Skeleton tab lists these with the plan's own proportions.

The unit is named for the answers, such as "Wheels, gun, builds". The form has no ship or aircraft, because both plans always carry a gun. For a second weapon, use the **Weapon** button afterwards. See [Units that fight](#units-that-fight).

### Size a skeleton

After you pick a plan, **New unit** asks for **Footprint across** and **Footprint deep** in steps of 16 elmos, the step the engine reserves ground in, and a **Height** in elmos. The fields start at the plan's own size. Coilbox sets the proportions to fit, and keeps the size as the unit's target.

The size is the box the joints span, not the parts. The footprint check in the problems list measures the finished unit. Each plan fits the size its own way:

- Two legs: stance is the width and the length, since the plan has no body length. Leg length and body height share the height in the proportion they already have. A footprint that is not square gives the stance of the smaller side.
- Four legs: stance is the width and body length is the length. The height is shared as for two legs.
- Six and eight legs: stance is the width, and the gap between pairs times the pairs less one is the length. The height is shared as for two legs.
- Wheels: track width is the width, the axles' span (axle spacing times the axles less one) is the length, and wheel height is the height. The number of axles is kept.
- Tracks: track width, track length and track height.
- Turret building: base height and turret height share the height. No joint places the base's width and depth, so the target is the footprint.
- Building: no proportions, so the target is the whole size. Its default is 9 by 9 steps, the median of Splinter Faction's 23 buildings with no weapon, and 29.1 elmos tall, which is the reference solar collector's height because no building height has been measured.
- Hovercraft: hull width, hull length, and the gap under the hull and the hull height share the height.
- Ship: hull length, and deck height and turret height share the height. No joint places the beam, so the width is the target's. Its default is 6 steps, the median of Splinter Faction's ships.
- Aircraft: no joint places its width, length or height, so the target is the whole size. Its default is 4 by 4 steps and 14.5 elmos tall, the median of Splinter Faction's 17 aircraft.

A size that needs a proportion past its range holds that proportion to the range, so the size can come out different from the target. Where a height is shared and one part is held, the other takes what is left.

The Skeleton tab shows the size, as in "Size 3 by 5 steps (48 by 80 elmos), 40 elmos tall". When a proportion change takes it past the target it says which way, as in "Past the target in height." Type a new size under it and press **Fit** to fit the skeleton again, as one undo step.

The [reference unit](#judging-size) stands beside the largest ground plate. A unit sized wider than that plate moves it further out, so the two do not overlap.

### Change the proportions

The **Skeleton** tab in the side panel, after **Aim**, is there on any unit with a skeleton. It lists each of the plan's proportions with a number and a slider. While it is open, the view shows a handle on the joint each proportion moves most, such as the top of a leg or a foot. The number, the slider and the handle all change the same value. A drag shows the result as you go, and letting go is one undo step. A count, such as axles, has no handle. A number past the proportion's range is held to it, and the field says so, as in "Held to 5 to 40."

A bone is a piece like any other, so you can drag it by hand. It keeps your change until a proportion that places it changes, and then goes back to where the plan puts it.

Fewer axles or road wheels remove the bones no longer needed. A bare bone goes without asking. When one carries a part or has a piece hung on it, the panel names it and asks first, with **Remove** and **Keep**. A piece hung on a removed bone moves up to the bone's parent and stays where it was.

### Hang a part on a bone

Select a bone and click a part in the inventory. The part hangs off the bone and lies along it towards the next bone, with its near end on the joint, so a thigh hangs from the hip towards the knee and turns about the hip. The part keeps its own size and is not stretched to fit the bone. A bone with no bone below it, such as a foot, gets the part centred on its joint, unturned. Hold `Alt` as you click to put the part on the joint without turning it.

A bone has no faces, so nothing joins to it. With symmetry on, the twin bone on the other side gets the mirrored part.

To remove a skeleton, open the **Skeleton** tab, press **Remove skeleton** and confirm. Every piece, role and preset stays, the tab and the skeleton in the view go, and it is one undo step.

### See the skeleton

A unit with a skeleton shows it in the view: a line from each bone to its parent, a dot on each joint and the bone's role beside the dot. The bone button beside the collision button, or `K`, shows and hides it. It is on whenever a unit with a skeleton opens. It draws through the parts, a click passes through it to the part behind, and it is never exported.

A unit with no skeleton, such as one opened from a game, has the bone button too. It is off when the unit opens. Turned on, it draws the geometry skeleton, with the bone ends the in-game skeleton widget uses: a dot on every piece's origin, a thin line to the piece it hangs from, and a bone from the origin to the far end of the piece's own geometry. The far end is found from the box of the piece's own vertices. Take the axis the box is longest along. The bone ends at the middle of the box face on that axis that is farther from the origin, keeping the box's offset on the other two axes. If two axes are equally long, the one whose far face is farther from the origin wins, then z, y, x in that order. If both faces are equally far, the positive one wins. A piece with no geometry has a dot and no bone. It is fainter than a real skeleton's, and a piece's name shows only while you hover or select it. `boneEnd` in `src/lego/boneEnd.ts` holds the rule, and its test reads the cases of the widget's Lua test, so the two cannot drift. The widget draws more than the builder does. It extends the bone of a piece that reaches both ways from its origin to the other face as well, and it marks depth, movement and the piece under the cursor.

While the preview plays, the skeleton moves with the pieces, so a skeleton with no parts walks, rolls or aims on screen. The geometry skeleton does the same. The proportion handles hide until it stops.

### Skeleton checks

Three checks look for mistakes that look right in the view and go wrong in a game. They run on every unit, skeleton or not, and list under **Skeleton** in the problems above the viewport. Click one to select the piece.

- A foot or a wheel off the ground, as in `"lfoot" is 2 elmos above the ground.` It measures the lowest point of the piece and what hangs off it. A foot with no part is judged by its joint, the ankle. A wheel with no part is skipped, because its joint is the axle.
- A thigh, shin or build arm that turns about its middle, as in `"lthigh" turns about its middle, not its joint.` Set its **Turns about** to the end at the joint. Feet are not checked, because a part on a foot bone sits centred on the ankle.
- A side that does not match the other, as in `"rshin" does not mirror "lshin".` or `"lthigh" has no right side piece.` A pair is matched by the twin the plan saved, or else by the nearest piece with the mirrored role.

A piece is not listed when the piece it hangs off is, because one mistake moves everything below it.

### Fit a body plan to a unit you already have

A unit built without a plan, or opened from a game, can be given one by saying which of its pieces is each bone. Press **Fit a body plan**, the bone button beside **Test in game** at the top of the builder, and pick a plan.

The drawer on the left lists the plan's bones, with one highlighted. Select a piece in the view or the piece tree and it fills that bone, and the next unmatched bone is highlighted. Click a bone to highlight it again, or its cross to unmatch it. The view and the tree stay usable while the drawer is open.

- **Gun** and **Builds** add the same bones as [Describe it instead](#describe-it-instead). Gun is not offered for a plan that already has a turret.
- A plan with a count, such as **Axles**, asks for it first, because the count decides which bones there are.
- Opened with **Fit a body plan**, the drawer suggests pieces but never picks them. To have them picked, see [Propose a skeleton](#propose-a-skeleton). **Use suggestions** takes them all, and the **Use** button on a bone's row takes one. It suggests the unit's root for the root bone, the only piece with a bone's role, or a piece with the bone's name. It suggests a leg only from a role already set, never from a name.

Before you press **Fit**, the drawer lists each role it will replace, each preset it will hold back and what that preset needs, and each proportion it cannot measure. **Fit** is one undo step. It sets the role of each piece you picked, marks it as that bone and adds the plan's presets. A preset the unit already has keeps its settings. A bone with no role in the plan, such as a torso or a track, leaves its piece's role alone. Fitting replaces any skeleton the unit had.

Nothing moves. Each proportion is measured from where the picked pieces are, and one whose joints you did not pick is left out. The Skeleton tab then reads, for example, "Two legs, fitted to this unit's pieces" and lists each value or "Not measured". It has no sliders, handles or size fields, because changing a proportion would move pieces you placed.

Fitting differs from [opening a unit from a game](#opening-a-unit-from-a-game). Opening one proposes roles read from the unit's script, and never overwrites a role you set. Fitting is you saying what each piece is, so it replaces the role of every piece you pick. A walker opened from a game with its legs proposed and accepted arrives with roles such as "Front left thigh" on its leg pieces, so the drawer suggests each leg bone for you. A walker whose legs could not be worked out has none, and you pick them here.

#### Propose a skeleton

A unit with a Lua script can have its plan and picks worked out for you. Press **Propose a skeleton**, the button beside **Fit a body plan**. Coilbox reads the unit's roles from its script, as opening a unit from a game does, and opens the drawer on the plan they point to with the bones picked:

| What the script shows | Plan |
| --- | --- |
| Legs in pairs, one to four pairs | Two, Four, Six or Eight legs |
| Wheels in pairs across the unit, two to five pairs | Wheels, with an axle for each pair |
| No legs or wheels, a unit definition that does not move, and a turret | Turret building |
| No legs or wheels, a unit definition that does not move, and no turret | Building |

A turret on a walker or a wheeled unit adds **Gun**, and a build arm role adds **Builds**. Each leg bone takes its proposed piece, and the body takes the piece every leg, or every wheel, hangs from. Each wheel goes by its side and its place front to back. The turret, barrel, muzzle flare and build arm bones take the piece with that role. The root bone takes the unit's root, unless the legs or wheels hang straight from the root. Then the root is the body and the root bone is left unmatched.

Under each pick the drawer says why it was made, such as "Moved in StartMoving" or "The legs hang from it". Every pick can be changed or unmatched before **Fit**, as if you had made it.

Coilbox does not guess. The drawer also lists what reading the script found, such as a chain of pieces that was not taken for a leg. Where no plan fits, the drawer says why and opens on the plan list as it does without a proposal. That covers:

- more legs on one side than the other, or an odd number of legs
- more than four pairs of legs
- wheels that do not pair up across the unit
- wheels on the left that are not level with the wheels on the right
- two wheels on one side the same distance front to back
- fewer than two or more than five pairs of wheels
- a wheel on the unit's centre line
- a unit that moves but shows no legs or wheels, and a unit with no game definition to say whether it moves
- a script that could not be read or run

A bone two pieces were proposed for, or a body when the legs hang from different pieces, is left unmatched with a note saying so.

Opening a unit from a game offers the same thing. When the script proposed any roles, a **Propose a skeleton** checkbox appears under them, ticked, and the unit opens with the drawer proposed.

### What is stored with the unit

A unit started from a plan holds ordinary empty pieces, one per bone, with their roles set, and the plan's presets in its animations. Export, the script and the `.s3o` see nothing but pieces. The plans are part of coilbox, in `src/lego/bodyPlans.ts`, `src/lego/vehiclePlans.ts`, `src/lego/buildingPlans.ts` and `src/lego/hoverAirShipPlans.ts`. The unit file records two things more:

- `skeleton` on the unit, which names the plan and holds the current value of each proportion, the size in `target`, and `fitted` for a plan fitted to the unit's own pieces
- `bone` on each piece the plan made, which names its bone in the plan

A piece with no `bone` is free, and changing a proportion never moves it. A copy of a bone, by duplicate, paste, mirror or a ring, is free. A bone moved to hang off a different piece is free too, because the plan places a bone against its own parent. A unit made before skeletons existed has neither field and opens as it always has. A unit made from a plan that this version of coilbox does not have still opens, and keeps its record and its bones.

A skeleton is for a whole unit, and a [compound part](#compound-parts) is for a part of one, so they are kept separate. A compound part never carries a `bone`.

### Generated units

`generateUnit` in `src/lego/generate.ts` makes a unit from a seed, a body plan, a job (assault, artillery, scout, builder or anti-air) and a size (small, medium or large). It has no screen yet. It starts from the plan's skeleton with each length rolled in the job's range for it, times the plan's default and the job's factor for the size, and each count, such as axles, anywhere in its range. A length the job has no range for is rolled within 15% of the default. Then it hangs compound parts from the library on it: a chassis section on the first of the torso, deck, body, hull or base bones the plan has, or its root if it has none, scaled to a share of the unit's width that depends on the job, and the job's turret or build arm on the chassis's top face.

The jobs are data, in `src/lego/generatorJobs.json`. Adding a job means adding an entry there. Each entry has:

- `label`, the name in English. The five built in jobs are translated from the catalogue instead.
- `bulk`, the chassis's width as a share of the unit's, rolled between the two.
- `size`, a factor for each of `small`, `medium` and `large`, each above the one before.
- `proportions`, a range for each length the job shapes, by the body plan's name for it. The range multiplies the plan's default and the size factor. With `against`, it multiplies the value rolled for that other proportion instead, so `bodyLength` against `legLength` is the body's length over the leg's. A plan without the proportion ignores the rule.
- `slots`, the compound parts to hang, in order. The first is the one chassis. A slot has a compound part `category`, optional `tags` (compound parts carrying all of them are chosen from, or any of the category if none does), a `count` range, an optional `scale` range times the chassis's scale, and optional `roles` rules by piece role. A role rule has `stretch`, a range times the piece's length along its own y axis (a barrel's length), and `pitch`, the elevation range the piece is held to. Only a role that can be limited in pitch takes one.

An artillery unit gets a barrel two to three times the length, an anti-air unit a barrel held to aim between level and 85 degrees upward, and a scout a turret about half the size or none. The turret's aim script already turns its barrel to any elevation, and a pitch limit on the barrel makes it refuse targets outside that range, so the roles and presets needed no change. Every number in the file is a choice, not a measurement. `generatorJobs.test.ts` reads each job and checks that every category and tag it names is in the built in compound part library, that every role exists, and that every bulk, proportion, scale, stretch and pitch range has a minimum below its maximum. A `count` may be fixed, such as `[1, 1]`.

The same seed, plan, job and size, with the same parts pack, compound part library and ids, always give the same unit. Every choice rolls from its own random stream, seeded from the inputs and the name of the choice, so adding a choice later changes no other. The unit's notes say which inputs made it. `generated` on the unit holds the inputs and, for each slot such as `weapon.1`, the id of the compound part that filled it and of the instance its pieces share.

## Health, cost and stats

A built unit's health, metal cost, energy cost, build time and mass come from the **Worth** table in the Animation panel. There is no field for one unit's health or cost. The table works them out from what the unit is made of, so a bigger unit is worth more.

The table has a column for each of the five, and these rows:

- **Per unit** is what every unit gets, so a unit with hardly any parts is not free.
- **Per volume** is what each unit of a part's volume adds. A part's volume is its bounding box times its scale and the scale of every piece above it. A long beam is worth more than a short one, and moving a part changes nothing.
- One row for each shape of part the unit uses. A number in a shape's row replaces the per volume amount for parts of that shape. A blank one leaves it to the per volume row.

The totals sit above the table. Export writes them as `maxdamage`, `buildcostmetal`, `buildcostenergy`, `buildtime` and `mass`, the spellings Splinter Faction and Balanced Annihilation both use. A mass of 0 is left out, so the engine uses the metal cost instead.

A new unit starts on placeholder amounts that load in the engine and say nothing about any game's economy, and the section says so. The table is stored on each unit. **Save table** keeps it so other units can use it, and **Use saved table** replaces this unit's table with the saved one. A unit opened whole from a game has no parts to total, so it has no table.

### The stats panel

**Stats**, below Weapons, shows the unit's cost, health, speed, longest weapon range and damage per second. Beside them are the same numbers for the reference unit: pick one of a game's units with the reference button in the bottom right of the view. A number the unit does not have reads **None**.

The numbers are the ones the next export would write. A field changed by hand in the game's file shows the file's value instead, because that is the one export keeps. The panel changes nothing. Once the unit is exported into a game, each number links to its field in Unit tweaks.

### Where to change a number

The unit's file in the game, `units/<unit>.lua`, is the only place a built unit's stats are kept. The builder writes the fields the build decides: the worth table's totals, movement, the builder keys, the weapon slots and the rest listed under [What export writes](#what-export-writes). Unit tweaks can change any field, including those. Once a change from Unit tweaks is written into the file, export treats that field as set by hand and stops updating it.

## Opening a model file

**Open a model** takes a file from disk in any of these formats: `.s3o`, `.3do`, `.glb`, `.dae`, `.obj`, `.3ds`, `.lwo`, `.blend`, `.fbx` and `.stl`. The engine cannot load the last two, so coilbox reads them only from disk and never offers one from inside a game. Whatever the format, the export writes an `.s3o`.

`.dae`, `.obj`, `.3ds`, `.lwo`, `.blend`, `.fbx` and `.stl` files are read with Assimp, in a process started for that one file. A damaged file can stop that process without closing coilbox. The drawer then says why the file did not open, and the unit in the builder is untouched. The process is the unitsync worker run with `--read-model`, and `crates/tauri-plugin-coilbox-unitsync/src/readmodel.rs` starts it. It has 20 seconds, and on systems that enforce a memory limit it can use 2,600 MiB more than it starts with. The comments on the two limits say how they were measured. In a dev app, run `bun run sidecar:unitsync` after changing the reader.

A model with more than 64 levels of pieces, or one that would make an `.s3o` larger than 64 MiB, is refused.

### What an .fbx keeps

- Every object is a piece, with its own name, hanging from the object it hung from in the file. When several objects are at the top level, a root piece called `RootNode` is added to hold them.
- A piece's origin is the object's pivot, so a barrel with its pivot at the breech turns about the breech.
- A geometric offset, which 3ds Max uses to move a mesh without moving its object, moves that piece and nothing hanging from it.
- The model is in centimetres with y up, whatever unit and axes the file states.
- The texture is the first one a material in use gives for its colour. The file names a path on the machine that made it, so coilbox looks for the file name in the places it looks for any model's texture.

Animations are left out, and the drawer says how many. So are textures stored inside the file. The drawer names the texture that is missing, and saving it as a file beside the model lets coilbox find it. A Lua file beside the model is not read, because that file is for the engine.

`read_from_disk` in `crates/coilbox-assimp/src/disk.rs` reads both formats through Assimp. Assimp writes an object's pivot and offsets as extra nodes with `_$AssimpFbx$_` in the name, and the reader folds them back into the piece. Turning Assimp's `IMPORT_FBX_PRESERVE_PIVOTS` off removes those nodes, but it also gives the geometric offset to every child and puts the origin of a piece with a pivot in the wrong place. The version of Assimp coilbox builds does not apply the unit the file states, so the reader does.

### The texture of a .dae, .3ds, .lwo or .blend

A Lua file beside the model can name the texture, as it does for the engine, and that one is used. Otherwise a model picked off disk takes the first texture a material in use gives for its colour, found by file name. When the materials name more than one, the drawer says so. A picture packed into a `.blend` is not taken out, and the drawer says the file has pictures inside it.

A model in a game's folder, or opened from a game, is shown as the game draws it, so only the Lua file is used. The engine drops a model's materials when it loads it. An `.obj` names its textures in a separate `.mtl` file, which coilbox does not read.

### What an .stl keeps

An `.stl` holds only triangles. It opens as one piece called `base`, with every solid in the file joined into it, and the drawer says it has no texture mapping. A text `.stl` with no `endsolid` line at the end has been cut short and is refused.

### Correcting the size and direction

A model picked off disk can be corrected before it opens, because modelling tools do not agree on how long a unit is or which way is up. The drawer offers:

- **Scale.** The number of elmos in one of the file's units, with shortcuts for metres (8), centimetres (0.08), millimetres (0.008) and inches (0.2032). A metre is 8 elmos, the engine's own figure.
- **Up in the file.** Y or Z. Z turns the model a quarter turn about x.
- **Sit on the ground and centre.** Puts the lowest point on the ground and the middle of the model on the origin, by moving the root piece.

The drawer shows the model's size in elmos and its footprint in squares of 16 elmos. The defaults open the file as it was read, except that an `.fbx` starts at centimetres and an `.stl` starts with z up, because printing tools stand a model on z.

A `.dae` can state how long its unit is. The drawer shows it as **Unit in the file**, and the scale still starts at 1.

The correction is worked into the vertices and piece positions, so every piece opens with a scale of 1 and no rotation. The model's radius, height and middle point follow it. An `.s3o` coilbox exported, and a model opened out of a game, have no options.

## Opening a unit from a game

A model opened out of an installed game arrives as geometry with a modeller's names on it. Nothing in a model says which piece is the turret, so coilbox goes and asks the unit's own script, which is the thing that turns the turret.

Where that script is comes from the unit definition's `script` key, resolved the way the engine's unit script framework resolves it rather than as a path. A game that moved to Lua while keeping the old `.cob` names in its definitions still resolves.

Lua is offered as the unit's own script. Keep it and the unit animates the way it does in its game, and an export writes it back. The presets stop applying while it does, and the Script tab hands it back whenever you want them.

Opening the unit keeps the script as it is. Importing it, or using it from the inventory on another unit, reads a simple one back as actions, whether its pieces arrive together or on different frames. [The script behind the presets](#the-script-behind-the-presets) lists what fits.

A `.cob` is compiled, and coilbox writes Lua, so one of those is never taken on. It is disassembled and shown for reading instead, straight from the bytes, so nothing is copied out of the game and the file itself is untouched. The unit opens on the presets.

Alongside the script come proposals for what its pieces are for, in two groups, because they are different kinds of claim:

- **The script named these.** It hands the piece back when the engine asks. `QueryNanoPiece` answering `nano2` is the script saying what `nano2` is for.
- **These moved when the unit was asked to work.** Worked out from what turned and which way. A piece that turns horizontally when the unit is told to aim is a turret on nearly every unit ever shipped, and it is still a reading rather than a declaration.

Legs are proposed from the same run that finds wheels, the unit being told to move. Coilbox records which pieces turn about x during the stride and reads them against the piece tree:

- A chain of three turning pieces, each the child of the last, hanging off a piece that holds still, is a leg: thigh, shin and foot from the top down. The unit's root piece is never part of a leg, because it is the body.
- The side comes from where the thigh's joint sits in the unit at rest. +x is the unit's left, as the engine has it.
- A side's legs are numbered front to back, by the same position, as a body plan numbers its pairs. The first pair is the front pair, so a two legged walker's left thigh is proposed as "Front left thigh", as the two legged plan names it.
- A unit found to have legs has no wheels proposed, and a piece turning as part of a chain is never a wheel.

A chain of two, which could be a thigh and foot or a shin and foot, a chain of more than three, a leg that slides with `Move` rather than turns, a leg on the unit's centre line and two legs on one side level front to back each give a note saying so and no proposal. A wrong leg animates a unit inside out, which is worse than none. To give such a walker its legs, [fit a body plan](#fit-a-body-plan-to-a-unit-you-already-have).

The tests run this against Splinter Faction's Bear, which walks on two legs, its Flashpoint, which has wheels, and the builder's own four legged walk, because Splinter Faction ships no four legged walker. The strides are recorded from the real script runtime in `crates/coilbox-springlua/tests/fixtures/strides.json`, and `tests/strides.rs` checks the recording still matches. The Splinter Faction half of that check needs the game installed, so it is ignored in CI.

Nothing is applied until you accept the unit, every proposal is on screen before that, and a role already set by hand is never overwritten.

## What export writes

**Export** asks for a game folder, which is the folder holding `objects3d` and `unittextures`. For a game you are working on that is the `.sdd` directory. The folder is remembered on the unit, so exporting again after a change is one click.

It always writes:

- `objects3d/<unit>.s3o`, the model.
- `units/<unit>.lua`, a unit definition. Without one the engine has nothing to spawn.
- `language/en/coilbox.json`, but only for a game that names its units in a localisation file rather than in their definitions. See [Where the unit's name goes](#where-the-unit-s-name-goes).
- `weapons/coilbox_<unit>_<key>.lua` for each workshop weapon the unit fires, rewritten every export. See [Units that fight](#units-that-fight).
- `objects3d/coilbox/<unit>_dead.s3o` and `features/coilbox/<unit>_dead.lua`, the wreck. See [The wreck](#the-wreck).

It writes, if you leave the boxes ticked:

- `scripts/<unit>.lua`, the unit script the animations generate.
- The pack's atlas into `unittextures/`. Every unit built from a pack names the same texture, so this only needs doing once per game rather than once per unit. A library that has a second texture and a normal map, as Indoor has, gets those beside it. See [Glow, metal and relief](../reference/lego-parts-pack.md#glow-metal-and-relief).

- `unitpics/<unit>.png`, the build picture, but only once you have taken one with **Build picture**. See [The build picture](#the-build-picture).

It can also write a `.glb`, or an `.obj` with its `.mtl` and a copy of the atlas beside them. Neither is read by the engine. Both go into a `blender` folder alongside the game's own, for taking the unit into Blender to check it against the `.s3o` or finish it by hand.

To open the unit in Blender, use the `.glb` or `.obj`, not the `.s3o`. A unit of the first library has no second texture, and the S3O Kit add-on skips its material setup when the second texture name is empty, so an `.s3o` opened with it shows no texture. S3O Kit also draws a PNG atlas mirrored vertically, even though the file is right for the engine. See [the engine load checklist](#the-engine-load-checklist).

Generated shapes are written like parts. See [Exporting a shape](#exporting-a-shape).

**A re-export keeps your edits.** The script and the unit definition are meant to be edited, so export never overwrites a change you made to either, whether you made it in a text editor or through the workshop.

- The unit definition is updated field by field. Some fields come from the build: the name and description, the footprint, the collision volume, the worth table's totals, movement, the builder keys, the weapon slots and the wreck's name. Export rewrites one of those only while the file still holds the value the last export wrote. A field holding anything else was changed by hand and stays, and a field you deleted stays deleted. A change written in from Unit tweaks counts as a change by hand. A field the build has started writing is added, and one it has stopped writing is taken out. Every other field is written on the first export and then left alone. Comments and the order of the file are kept. The export drawer lists each field it changed and each one it kept.
- While the workshop has an edit in place on the unit that you have not accepted or undone, export leaves the unit definition alone and says so. Undo puts the workshop's backup back over the file, which would throw the export away.
- The script is replaced while it is still exactly the script the last export wrote. Once you change it, export leaves it alone.
- The texture is written once and then left alone, unless you tick **Replace textures already there**.

Export only updates a unit definition it has a record of writing into that folder. Each folder keeps its own record, so a unit exported into two games stays up to date in both. A file of the same name that coilbox did not write, such as one of the game's own units, is left alone. Only the models are overwritten every time, because they are the files the builder alone owns.

The one exception is coilbox's own scratch game, below, which is a throwaway and is always rewritten in full.

Export writes nothing about the game around the unit. It adds the unit to no other unit's `buildoptions`, and writes no side, category, armour class or yardmap. A weapon's own definition belongs to the game or to the workshop project it came from. [Making the game use the unit](#making-the-game-use-the-unit) covers those, in the workshop.

### The wreck

A built unit leaves a wreck when it dies. The definition names it as `corpse = "<unit>_dead"`, and export writes its model and its feature definition.

The wreck is shaped like the **Wreck pose** preset when that is applied, and like the unit at rest when it is not. A wreck runs no script, so the pose is baked into its model. It holds half the unit's metal cost and half its health, rounded down, which is what Splinter Faction gives its own wrecks. It blocks the ground where a building stood, but not where a unit drove.

Splinter Faction's death gadget drops a second wreck of its own when heat kills a unit, named by `customparams.corpse`. The builder writes that as an empty name, so a built unit there leaves only the one wreck. A heat kill's wreck then holds the feature file's half of the metal, not the gadget's full amount.

The **Break apart** preset writes how the unit comes apart when it dies. It breaks the unit along its connections, and along the piece tree for a unit with none. The engine hands `Killed` the damage taken lately and the unit's health, and the script works out `recentDamage / maxHealth`. A hit up to the light threshold (25% by default) throws off the weakest third of the unit's branches whole, with smoke. A hit up to the medium threshold (50%) cuts one level deeper, throws two thirds, and adds fire. Anything heavier cuts at every connection, throws every part with smoke, fire and an explosion on impact, and shatters the body. The weakest group is the smallest. **How much breaks off** scales those shares. The engine draws debris in the model's rest pose, so a thrown part does not keep a pose an animation left it in. Every grade returns wreck level 1, because the export writes one wreck and no heap, and a higher level would leave none.

The wreck's model is rewritten every export. Its feature file follows the script's rule: it is replaced while it is still what the last export wrote, and left alone once you edit it. The export drawer lists both, and says when it kept the feature file.

The engine's own `gamedata/featuredefs.lua` reads every file under `features/`, folders included. A game that replaces that file, or never reads `features/`, will not load the wreck. None of the six installed games checked when this was built does that. **Test in game** writes the wreck too, so a test match drops the same one.

### The build picture

A game's build menu shows a small picture of each unit. With no `buildpic` in the definition the engine looks for `unitpics/<unit>.dds`, then `.png`, `.pcx` and `.bmp`, and draws a blue square if it finds none. So the builder writes `unitpics/<unit>.png` and adds no key.

**Build picture** in the toolbar opens a drawer with a preview of the frame, a camera angle, a transparent or coloured background and a size in pixels. The size starts at 320, the size of the overview thumbnail. **Take picture** stores it on the unit, and every export after that writes it.

The picture is write once, like the script. If `unitpics/<unit>.png` is there already and coilbox did not write it, or you replaced it with a painted one, export leaves it and says so. Coilbox tells the two apart by the digest it recorded when it last wrote the file.

Export never takes a new picture on its own. When the unit changes after the picture was taken, the toolbar button shows a dot and the drawer offers **Update picture**. The drawer also reads the game's `unitpics` folder and says when most of its pictures are another size, or another format.

### Where the unit's name goes

Nearly every game reads a unit's name and its one-line description out of the unit definition, as `name` and `description`, and that is where export puts them.

Beyond All Reason does not. It builds every unit's label from `Spring.I18N('units.names.' .. unitDefName)`, keeps the answers in `language/en/units.json`, and never looks at the definition. A unit named in its definition there shows up in game as `units.names.mytank`.

So export opens that one file before it writes anything. A game that names its units in it gets a definition with no `name` and no `description`, and the words go to `language/en/coilbox.json` beside it instead. That is a file of coilbox's own, holding the names of the units coilbox put in the folder and nothing else. Beyond All Reason's `modules/i18n/i18n.lua` reads every `*.json` under `language/<code>/` and merges them, so a second file is read exactly as the first is.

**The game's own `units.json` is never written to.** Export reads it to answer one question. A name the game already declares is the game's, so a unit whose internal name the game already uses gets no name written for it at all.

The drawer says which of the two is about to happen before you press the button, because the wrong answer looks perfectly correct in coilbox and is wrong only in the game.

### Renaming a unit you have already exported

Every file above is named after the unit, so renaming the unit and exporting again writes a second set rather than moving the first. The old files stay where they are and the game reads them as another unit, which it will happily put on a build menu and spawn. If you renamed the model too, the old unit is broken as well: the engine drops a definition whose `objectname` no longer resolves, so it is in the game folder but never in the game.

Export does not delete anything. The game folder is yours and two units under two names is occasionally what somebody wanted. What it does is tell you: the export drawer lists what is still there under the old name, with a button that removes it. It keeps one list for each game folder. A folder that cannot be read, such as one on a drive that is not plugged in, is left out until it can be read again.

The button only offers files coilbox can prove it wrote, by checking each one against the digest recorded when it was written. A file you edited after exporting, and a file the game shipped under the same name, are both named and both left where they are. Delete those yourself if you want them gone.

In the workshop, a unit left behind this way is marked `stale` in the unit list, so a game with hundreds of units still shows you which one you did not mean to keep.

Its name in `language/<code>/coilbox.json` is not removed. That unit is still in the game until you clear it, and a leftover with a name reads better than a leftover called `units.names.mytank`. Exporting under the new name adds a key beside it rather than replacing one.

## The collision volume

The collision volume is the shape the engine hits, clicks and shoots at. It is not the model: a unit is selected, shot and blocked by its volume, whatever its geometry looks like.

A unit definition that names no volume gets the engine's own, a sphere around the whole model, which for anything longer than it is wide is a much bigger click target than the unit looks. So export always writes one. By default it is the unit's own bounding box, which is the tighter of the two and needs no decision from you.

The **Collision** tab beside Pieces and Animation shows what will be written, and lets you replace it. Pick a shape, then set its size and where it sits:

- **Size** is the volume's full width on each axis, not its radius. The engine halves it.
- **Offset** is measured from the unit's [aim point](#the-aim-point), which most units leave on the middle of their bounding box, so zero is centred on the unit.

Changing anything takes the volume over, and it is then saved with the unit. **Use the bounding box** hands it back, and the derived volume follows the geometry again as you build.

You do not have to type any of it. While the Collision tab is open the viewport's move and scale handles are on the volume rather than on a piece, so you can drag it to size and watch the numbers follow. There is no rotate handle, because a volume has no rotation: the engine measures it along the model's own axes. The per-piece fields further down the panel can borrow those handles for one piece's own box.

Two shapes cannot be stretched, and the engine says so rather than the panel: a sphere takes the largest of the three sizes for every axis, and a cylinder takes the larger of the two across it for both. The viewport draws what the engine will end up with rather than what was typed, so a sphere dragged out on one axis comes back round.

The box button in the viewport's camera group draws the volume as an orange wireframe, over the model, so you can keep an eye on it while building rather than only while setting it.

### Use each piece instead

A unit can be treated piece by piece rather than as one shape, and there are two switches for it because the engine asks the question twice:

- **Shoot at each piece** writes `usepiececollisionvolumes = true`. A shot is then tested against a box around every piece, so it can pass between a walker's legs or under a gantry rather than stopping at the shape above.
- **Click on each piece** writes `usepieceselectionvolumes = true`. The click target is then the pieces rather than the shape above. That is what a gantry or a spindly walker wants, because otherwise it is selectable from the empty air it encloses.

Neither switch turns the other on. The engine reads them in two functions, `ParseCollisionVolume` and `ParseSelectionVolume`, over the same boxes, and a unit shot at piece by piece while staying an easy click is a real combination rather than a mistake. Turning on the shooting one alone is what most units want, which is why the shape above stays the click target unless you say otherwise.

Turn either switch on and the viewport draws the boxes the engine will build, in yellow over the model. They are yellow rather than orange so they read apart from the unit's own volume, which is drawn at the same time and usually has them all inside it.

Those boxes start as a reading, because nothing declares them. No `.s3o` piece carries a collision volume and no unit definition can name one: the engine measures a box around each piece's own vertices as it loads the model. The only way to change one is `Spring.SetUnitPieceCollisionVolumeData` on a unit that is already alive, which makes it a unit script's job.

**Change one piece's box** at the bottom of the panel does it anyway. Pick a piece, and it opens on the box the engine measured for it. Change a number and that piece is yours: a different shape, a different size, a different place, or out of the hit test entirely so nothing stops there.

Selecting a piece while this panel is open moves the viewport's move and size handles onto that piece's box and draws it wide so it can be picked out of the crowd. There is one set of handles, so the unit's volume gives them up and dims while a piece has them. Deselect to put them back. Selecting the root leaves the handles on the volume, because opening a unit selects it. A piece nothing hits draws no box, so the handles stay on the volume.

Anything set here is written on export, as Lua, to `scripts/coilbox/<unit>_collision.lua` inside the game you export to. That file is coilbox's own and is rewritten every time, which is the whole reason it is a file of its own: `scripts/<unit>.lua` beside it, the animation script from [The script behind the presets](#the-script-behind-the-presets), is left alone once you edit it, so collision code inside it would be frozen at whatever it held when you took it over. The generated animation script pulls the collision file in with one `include` line. A script you took over before setting any of this has no such line and an export will never add one, so the panel says which line to add. **Show the file this writes** prints the Lua the next export would produce, so it can be read without going and finding it in the game folder.

The volume above still matters with either switch on. It is the sphere an explosion measures to decide whether the unit was caught at all. And with only the shooting switch on it is still the shape you click, because `ParseSelectionVolume` reads no shape of its own and falls back to the `collisionvolume` keys.

## The aim point

The aim point is the one point on the unit that another unit shoots at. A weapon does not fire at a model, it fires at a position, and the engine uses that same position as the unit's middle for range checks and for leading a moving target.

Left alone it is the middle of the model's bounding box. That is the wrong point whenever a long outlying piece drags the box off the body: a crane arm, an aircraft tail, a raised dish. The point ends up in the air beside the unit, or down in its legs, so shots aimed at it miss what a player is looking at.

The **Aim** tab beside Collision sets it. It opens on the measured middle, and typing anything takes it over. **Use the bounding box centre** hands it back, and it follows the geometry again as you build. The crosshair button in the viewport's camera group draws the point as a red dot, and opening the tab draws it whether or not that button is on.

You do not have to type it either. While the tab is open the viewport's move handles are on the point, so it can be dragged onto the body and the numbers follow. Move is all it gets: a point has no size to scale and nothing to rotate, so the other two tools stand down.

Two other numbers are measured from this point rather than from the model's origin, so both move with it, and the builder keeps both right:

- **The collision sphere.** The s3o header's radius is that sphere's radius and it is centred on the header's mid, so the radius is re-measured from wherever you put the point. Without that a unit gets a sphere that no longer covers it.
- **The collision volume's offsets.** `CollisionVolume::GetWorldSpacePos` adds them to the unit's `midPos`, which is this point. Move the point and the volume would slide off the geometry with it, so the offsets absorb the move: the shape in the viewport stays where you put it and only the numbers in the Collision tab change.

This is not which piece a weapon fires from. That is `AimFromWeapon` and `QueryWeapon` in the unit's script, which the builder writes for each weapon. See [Units that fight](#units-that-fight).

The header's mid is the only lever a model file has. `CUnit::PreInit` sets both the middle and the aim point from it with `SetMidAndAimPos(model->relMidPos, model->relMidPos, true)`, so setting one sets the other. Prising them apart needs `Spring.SetUnitMidAndAimPos` from a game's own Lua, which an exported unit cannot carry.

## Test in game

**Test in game** is the shortest honest route from a unit in the builder to a unit on a map. Everything else is a guess until the engine draws it.

Pick a game to build on and a map. Coilbox writes a scratch game of its own, `coilbox-lego-test.sdd`, into the content root's `games/` folder. It depends on the game you picked, which supplies the sides, the rules and everything else, and the scratch archive adds only your unit. Your install is not touched, and deleting that one folder undoes everything the flow has ever written.

Coilbox then rescans, so the engine picks the scratch game up, and **Launch with it as start unit** starts a one-player skirmish on the map you chose.

The match opens with the unit selected and its bones shown, so you can see how the skeleton sits in the model without pressing anything. The skeleton widget draws them, and before each launch coilbox installs it into the content root, or updates it when it is out of date. A game that ships `allowuserwidgets` off gets it turned on for this launch, which [the players' guide](../players/blueprints.md#games-that-switch-user-widgets-off) explains. A unit with a skeleton shows each plan bone with its role label. A unit with none still shows the bones the engine reads from its model, drawn without role labels. Press the **Bones** button at the right edge of the view, or run `/coilbox_skeleton`, to hide them. The same launch writes `LuaUI/Config/coilbox_skeletons/coilbox_lego_test.json`, where the widget finds the plan and a `coilbox_test_unit` entry holding the unit's definition name. If the widget cannot be installed or the file cannot be written, the drawer says so and the match starts without the bones. The test turning them on does not change the choice the widget keeps for other matches. Only the button or `/coilbox_skeleton` does that. When the match ends, coilbox removes the `coilbox_test_unit` entry again, so another game that shares the scratch game's short name does not select the unit.

A unit with legs, wheels or tracks, or a walk or roll preset, that has no movement class of its own is given one from the game you test in. It gets the first class the Movement section would offer it, with the speed and turn rate taken from that game's units, so a walker built with no game still walks. A class you picked is kept. The real export is not changed, and the builder's problems list warns that a unit like this exports as a building.

Once you are on the map, press Enter and type:

```
/cheat
/give <unit>
```

Cheats have to be on before `/give` does anything. You rarely need it, because the scratch game's gadget gives you one of the unit a second in. It goes on the nearest clear ground to your start position, so it does not land inside a commander the game puts there.

A game missing `LuaRules/draw.lua` or `LuaRules/main.lua` runs no gadgets at all, because the engine drops LuaRules without saying so when either file is missing. Empty Mod lacks `draw.lua`. Coilbox asks unitsync which of the two the game has, and the scratch game supplies a missing one that starts the engine's gadget handler.

You need an engine, at least one game and at least one map installed. The drawer says which of those is missing rather than failing at launch.

After an edit you quit and test again. [What the engine reloads in a running game](engine-reload.md) explains why only a script could be swapped into a running game.

### Check it loads

**Check it loads**, in the same drawer, plays the same scratch game with no window. It spawns the unit, runs it for 15 seconds of game time, the same stretch the animation preview plays, and lists what the engine said about it: a script that threw or did not compile, a piece the script names and the model lacks, a model file that is missing, a definition that did not parse, and a texture the model names that is not there. When the game itself fails to start with the unit in it, the drawer shows the engine's reason. A unit with a movement class is also ordered to drive towards a corner of the map, and the drawer says how far it got and on which class. One that does not move at all is listed as a problem.

It proves the unit loads and runs. It does not show how it looks.

Most errors in a headless log are not about your unit. A healthy Splinter Faction run logs 53, from widgets that need a screen and the game's own definitions, so the drawer counts those and leaves them in the log rather than listing them. **Show me the engine log** opens the whole thing.

The check needs `spring-headless` and the engine's base content, and the drawer says which is missing. It runs in a folder of its own under coilbox's cache, so nothing is written to your engine or your settings. The first check takes longer than the rest: on a Mac it took 42 seconds and then 11, because the engine scans every archive once and Splinter Faction builds files of its own on a first run.

### Launch sandbox with targets

**Launch sandbox with targets** starts a skirmish that is set up for trying the unit out. No cheats are needed.

- Your unit is at your start position, on the map's first start spot.
- Beside it is the game's own builder, the start unit of the game's first side. Your unit is on its build menu.
- Three copies of your unit stand 320 elmos away, towards the map's second start spot, on a team nobody plays. They hold fire and hold position. One that dies is replaced where it stood, so the match does not end when you have shot them all.
- The builder holds fire too, so its own weapons leave the targets to your unit. Change its fire state in game if you want it to fight.
- You start with a full bank, so the builder can build your unit straight away.

It runs on coilbox's mission runtime, the way the workshop's "Start with this unit on the map" does. The scratch game carries the runtime, a generated mission, a gadget that holds the targets still, and `download/coilbox_sandbox.tdf`, which puts your unit on the builder's menu. The engine reads that file while it loads the game's units, so nothing of the game's is changed or copied. All of it is in the same scratch folder, so deleting the folder still undoes everything.

Splinter Faction 0.1.89 has not taken the runtime's start guard ([the adoption contract](mission-runtime.md)), so a minute into the match it adds a commander to each team as well. The targets' one holds fire like the rest.

A map with no start positions has nowhere to put the targets, and the drawer says so. The builder can only place your unit where its definition allows. A unit that cannot move is written with a `maxslope` of 20, so it cannot be built on steeper ground than that.

The scratch game does not carry your unit's weapons yet, so it cannot fire at the targets ([issue #4264](https://github.com/tomjn/coilbox/issues/4264)).

### Reload into the sandbox

**Reload into the sandbox** puts your latest change into the sandbox that is already running, so you keep the map, the targets and the time you spent getting there. It shows only while a game started with Launch sandbox with targets is running, and says it is waiting until the engine has started.

- A changed script reloads. Every copy of your unit in the game, yours and the targets, starts running the new script straight away. Nothing has to be respawned.
- A texture that changed but kept its file name reloads, and every copy of your unit shows it straight away. A texture under a file name the game did not start with needs a relaunch.
- A changed unit definition or model needs a relaunch. The drawer says which one changed and offers **Relaunch**, which closes the game and starts a new sandbox.
- Renaming the unit needs a relaunch too. A running game only sees files that were there when it started.

When the model changed as well, the script and the texture wait for the relaunch, because a new script on the old model can move pieces the model does not have.

Coilbox reaches the running game through the engine's autohost interface, and the sandbox gadget reloads only the game's unit script framework. Reloading every gadget would restart the game's own as well, and Splinter Faction's then kills the targets' team because it has no commander. [What the engine reloads in a running game](engine-reload.md) has the detail.

## Making the game use the unit

Straight out of export, nothing lists the unit in any unit's `buildoptions`, so nothing can build it. `/cheat` and `/give` is the only way to get one onto a map.

To put the exported loadouts of a chassis on a factory's build menu, open Compare loadouts, pick a builder under Build menu, tick the loadouts and press Add. This records an `add` for each unit in the game's newest workshop project, in upgrade chain order, and starts a project for the game if it has none. Remove takes them off again. A loadout that has not been exported is listed and not offered.

### Built by

**Built by**, in the Animation panel, lists the builders of the unit's own game that build this unit. Pick one under **Add a builder**. This changes no file of the game. When coilbox launches the unit through a game it generates, such as **Test in game**, it writes `download/coilbox_build_list.tdf` into that game. The engine's base content reads every file under `download/` after all the unit files have loaded and before the game's `unitdefs_post.lua` runs. It adds the unit to the end of each builder's `buildoptions`. The game's own post processing still runs, because nothing replaces it.

Some games load their units with their own `gamedata/unitdefs.lua` and never read `download/`. Beyond All Reason and Zero-K do that. Spring 1944 replaces `download_builds.lua` with its own. Coilbox asks the game which kind it is before it launches. If the game will not read the list, the Test drawer says so under the launch buttons, and the unit can still be spawned with `/cheat` and `/give`. A campaign mission that launches with the unit says so on its briefing ([Units from the unit builder](campaigns.md#units-from-the-unit-builder)). A builder that is not in the game being tested is left off and named there too.

**Test in game** starts you as the unit itself, so to see the list, use **Launch sandbox with targets**. It starts you on the game's own start unit, or give yourself a factory from the list.

### In a conquest or a warpath

A conquest or a warpath run can begin with units from the builder, the same way a [campaign](campaigns.md#units-from-the-unit-builder) carries them. On the setup screen, under **Units from the builder**, press **Add unit** and pick from your saved units. The field only shows when you have saved a unit.

Each unit is copied when the conquest or run begins, so editing it in the builder afterwards changes nothing. A conquest keeps its copies under `conquest/units/<galaxy id>/` in coilbox's data folder, and a run under `runlite/units/<run id>/`. Abandoning the conquest, starting it again or deleting the run removes them, and the game coilbox wrote for them.

Every battle launches through a game coilbox writes at launch, `coilbox-lego-conquest-<galaxy id>.sdd` or `coilbox-lego-run-<run id>.sdd`. It depends on the exact game the conquest or run resolved for that battle, so a move to a newer version of the game rewrites it. A location that plays a scenario plays it on top of the same game. What was left out shows under the launch button, as it does in the Test drawer.

In a warpath the units join the build tree under their builders before the run is generated. So a reward can offer one, and the unit limit locks it until a reward unlocks it or its builder, as for any other unit that builder builds.

A shared challenge code does not carry the units. Somebody who imports it plays on the game's own units. Because the rewards of a warpath are drawn from its build tree, a run with builder units can offer different rewards from a run of the same code without them.

### Movement

A movement class names an entry in the game's own move definitions, and the engine drops a unit that can move but names a class that does not resolve. So the builder never writes a class it made up. **Movement**, in the Animation panel, offers the classes of the unit's own game, read out of that game's `gamedata/movedefs.lua`.

For now a unit belongs to a game only when it was opened from one. A unit built from parts has none, so Movement says so, offers nothing and the unit is exported static ([issue #3257](https://github.com/tomjn/coilbox/issues/3257)). Give it a movement class in Unit tweaks after export instead, as described below.

The build decides which classes fit. A piece in the Wheel role makes a vehicle, and a piece in a leg role makes a walker. The engine decides which kind a class is, from its `speedModClass` or else from its name, and the picker uses the same rule. When the game has no class of the build's kind, the picker offers the nearest kind it does have and labels each class with the kind it stands in for. Splinter Faction calls its walker classes `WALKERTANK`, so to the engine they are vehicles, and a walker there is offered the vehicle classes marked "no walker class". A unit with neither wheels nor legs is offered every class and starts as **Does not move**.

Picking a class fills in the speed, turn rate, reverse speed, acceleration and brake rate with the median of the game's own units on that class, or on classes of the same kind when none of its units use that one. Each field says where its number came from. Type over any of them to set your own. A reverse speed is only suggested from units that can reverse, and a brake rate only from units that state one, because the engine brakes a unit that states none at its acceleration.

With a class and a speed the definition is written with `canmove = true`, `movementclass` and `speed`, plus `turnrate`, `rSpeed`, `acceleration` and `brakeRate` when they are set. Without one it is written static, as `canmove = false`.

When the game's `movedefs.lua` cannot be read, the picker falls back on the classes the game's units use, and says it has not narrowed them.

### Hovercraft, aircraft and ships

The roles and presets were made for units that walk or roll. To the engine a hovercraft and a ship are ground units with a different movement class, so most of what works for a tank works for them. An aircraft is not a ground unit, and the builder cannot export one yet.

A unit with no wheels and no legs is offered every movement class its game has, so you can pick a hover or a ship class under Movement. A unit built from parts has no game yet, so it gets no classes at all ([issue #3257](https://github.com/tomjn/coilbox/issues/3257)).

Each of the three has a body plan to start from, built from the roles and presets below. See [Hovercraft, ships and aircraft](#hovercraft-ships-and-aircraft).

A hovercraft:

- Works today. The engine sends it `StartMoving` and `StopMoving` like a tank, so **Driving along a path** steers it as a game would. **Hover and bob** on the Body piece bobs and rocks the hull for the unit's whole life. **Wake while moving** emits a wake from the wake bone while it moves, which the engine draws fainter for a hovercraft than a ship. **Idle sway**, turrets and weapons work as on any unit.
- Does not work. It does not lean into turns ([issue #3359](https://github.com/tomjn/coilbox/issues/3359)).

An aircraft:

- Works today. **Hover and bob** suits a gunship holding position, but it keeps running after the aircraft lands. **Landing gear** stows on take off and lowers on landing, and the **Take off and land** scenario plays both. Give the gear pieces the Landing gear role, with each joint at the hinge. They turn about x, up to **Stowed angle** over **Stowing time**, which start at 105 degrees and 2.3 seconds, the legs of Balanced Annihilation's Dragonfly. The aircraft plan has no gear bones, so add them. Turrets and weapons work. The engine sends `StartMoving` when the aircraft's speed rises from zero and `StopMoving` when it falls to zero.
- Does not work. Movement offers only ground classes, so export writes a static unit or a ground unit ([issue #4370](https://github.com/tomjn/coilbox/issues/4370)). There is no rotor role or spin ([issue #3359](https://github.com/tomjn/coilbox/issues/3359)). Driving along a path is for ground units only. **Doors** swings open and shut for the whole flight, because the engine switches an aircraft on as it takes off and off once it has landed. Use **Landing gear** instead.
- By hand. In Unit tweaks, set `canFly`, `canMove`, `speed` and `cruiseAltitude`, and clear `movementClass`. Add `hoverAttack` for a gunship rather than a plane that makes strafing runs. The engine banks and pitches the whole aircraft itself, so the script should not. Take ownership of the script for rotors: `Spin` on `StartMoving` and `StopSpin` on `StopMoving`. A gunship is also sent `MoveRate` with 0, 1 or 2 as it speeds up, which a script can use to tilt rotors or wings. `Falling` and `Landed` are not for aircraft: they are for a unit dropped from a transport.

A ship:

- Works today. The engine sends it `StartMoving` and `StopMoving` like a tank, so Driving along a path, Idle sway, turrets and weapons all work. **Rudder follows turns** swings the rudder with the ship's turning, up to its **Largest angle** slider. It reads the heading every 6 frames, because the engine never sends a Lua script `ChangeHeading` for a turn it can make, and gives 0.5 degrees of rudder for each degree a second the ship turns. Play it under **Driving along a path**. **Wake while moving** emits a wake from each wake point every **Time between wakes**, which starts at 0.12 seconds, Balanced Annihilation's interval at full speed. It emits a reverse wake when the engine says the ship is backing up. The engine drops a wake emitted on land, so the script does not check. **Hover and bob** with a small bob reads as a ship rolling on the swell. The sea under **Ground** shows how the hull sits in the water.
- Does not work. The preview tells the script it is on land even on the sea ([issue #4367](https://github.com/tomjn/coilbox/issues/4367)).
- By hand. A ship floats with the model's origin at sea level unless its definition sets `waterline`, the depth in elmos it sits below the surface. The builder does not write it, so set it in Unit tweaks. A ship class in `movedefs.lua` can override it with `overrideUnitWaterline`. 

### Fit to the game

Below Movement, **Fit to the game** compares the unit with the game it belongs to and changes nothing. It has three rows:

- **Armour class.** The engine puts a unit in the class whose list in `armordefs.lua` names it, and in `default` otherwise. A built unit is in no list, so the row warns when the game has classes and this unit is in none.
- **Category.** A unit with no category cannot be targeted by any weapon, because the engine drops a target whose category does not overlap the weapon's `onlyTargetCategory`. The row warns on none, and on a category no unit in the game uses. It lists the categories of the game's similar units, meaning those on the same movement class, or the static ones for a unit that does not move.
- **Movement class.** The row warns when the unit moves and names no class, or names one the game does not declare. A flier is not checked.

Before the first export the rows read the definition the builder would write. After the unit is exported into the game and read back, they read the game's own entry, because that file is where a built unit's stats live. A warning on armour class or category then links to the unit in Unit tweaks, where both are changed. Like Movement, it needs the unit to have a game, so for now it checks only a unit opened from one.

The decisions the builder cannot make are made in **Unit tweaks**, under **workshop** in the sidebar. Pick the game you exported into and your unit is in the list, alongside the game's own:

- **Give it a movement class**, for a unit built from parts. The field is a picker, and what it offers is the classes this game's units already move on. Turn **Can move** on beside it. The page says so if only one of the two is set, because either half on its own is wrong.
- **Put it on a builder's menu.** Open the factory or the commander that should build it and add it to the roster. That is the answer to "which builder gains it as an option", and it is the same editor you would use to change any of the game's own build menus.
- **Change any other number.** Categories, armour class, and any number the builder set, such as health or cost. The unit edits exactly like a unit the game shipped.

The unit is in that list because `units/<unit>.lua` is a file in the game and the engine reads it like any other. What export adds is a note of where it wrote, so the workshop can mark the unit as yours and say which model it came out of, rather than leaving you to spot it among the game's own. A unit exported into several games is marked in each of them. Export the same unit again and it is still one unit, not two. Nothing is imported and there is no button to press.

If the unit is not in the list, unitsync has not re-read the game yet. The workshop shows the definition export wrote until it does.

A change in Unit tweaks stays in the workshop project until you write it into the game with **Write changes into the game**. See [Edit the game's own files](unit-tweaks.md#edit-the-game-s-own-files). From then on export treats each field it changed as set by hand and stops updating it. Until you accept or undo that write, export leaves the unit definition alone.

## The engine load checklist

**Result: all five proved.** The check is: export a unit into a `.sdd` working copy or use **Test in game**, get it onto a map with `/cheat` and `/give`, and confirm all five of:

1. The model renders at all. **Proved.**
2. Its orientation and handedness are right, so it faces the way it did in the builder and is not mirrored. **Proved.**
3. Textures land on the right geometry. **Proved**, after fixing [issue #4164](https://github.com/tomjn/coilbox/issues/4164) and [issue #4165](https://github.com/tomjn/coilbox/issues/4165).
4. The selection volume is sane, so clicking the unit selects it and the volume is neither a speck nor the size of the map. **Proved.**
5. The infolog has no Lua error from the unit script. **Proved.**

Three of them no longer need a machine that can draw. `spring-headless` runs a full simulation with no OpenGL context, and the engine's Lua tells you where it thinks every piece is, how big the unit is, and whether the unit script bound. An L-shaped probe unit, exported through the normal path and spawned twice at different facings, settled them:

- **Handedness.** Spring derives a piece's emit position from its first two vertices, so `Spring.GetUnitPiecePosDir` returns a point predictable from the file alone. Every piece landed where the file says, to four decimal places, at both facings. The transform from model space to world space is a rotation, determinant +1, not a reflection. Nothing mirrors the model, including a piece scaled `-1, 1, 1`.
- **Orientation.** Model `+z` is the unit's front, model `+y` is up, and model `+x` is the unit's left. The builder marks this on the ground: see [Which way it faces](#which-way-it-faces).
- **The selection volume.** `Spring.GetUnitRadius` and `GetUnitHeight` return the s3o header values exactly, and the engine's default collision volume is the smallest sphere containing the geometry. Sane, but a sphere is a generous click target for a long unit, so an export now writes a volume of its own: see [The collision volume](#the-collision-volume).
- **The infolog.** Nothing in it names the unit, its model or its script. `Spring.UnitScript.GetScriptEnv` returns an environment carrying exactly the call-ins the generated script declares, so the script loaded and bound rather than merely failing quietly.

The other two need pixels, so [issue #3316](https://github.com/tomjn/coilbox/issues/3316) ran a windowed `spring` on Splinter Faction 0.1.89. Its probe unit has three parts and is asymmetric on every axis: a hull from the red column of the atlas, a tower from the white and blue-grey column on the model's `+x` side at the back, and a turned cube from the stone column hung off the hull at the front on `-x`. The builder's own functions made it, from `newProject` through `buildS3o` to the plugin's `ExportModel` and `coilbox_s3o::write`, into the same scratch game **Test in game** writes. A gadget gave it with `/cheat` and `/give`, put the camera at three fixed points in the unit's model space, and took a screenshot with `screenshot png` from each. A throwaway page drew the builder's own scene, `syncScene` with `partMaterial`, from the same points.

![The probe unit from behind and to its right. 1: the builder viewport. 2: the engine with the unit as exported, plain white. 3: the engine with the atlas's alpha set to 0. 4: the builder with v flipped, which matches 3.](/screenshots/unit-builder-engine-textures.jpg)

- **The model renders.** All three pieces drew, in the places and at the sizes the builder shows, from all three points. The engine named the pieces `base, hull, nose, tower`. `bun run lego:reads3o` on the same file found the hierarchy and offsets as built, no triangle wound against its normal, and u from 0.1199 to 0.9990 and v from 0.3690 to 0.8866.
- **The texture failed twice at first.** The engine drew the whole unit in team colour, which was white here (panel 2). The pack's `atlas.png` has no alpha channel, and the engine reads a missing alpha as 1, which is all team colour: [issue #4164](https://github.com/tomjn/coilbox/issues/4164). With the alpha set to 0 the texture shows (panel 3), but every face samples the vertically mirrored part of its column. The builder with v flipped matches the engine from all three points (panel 4). The pack's UVs count v from the bottom of the image, as an `.obj` does, and the engine counts it from the top: [issue #4165](https://github.com/tomjn/coilbox/issues/4165). u is right, so every piece stays in its own colour.
- **The texture name.** The engine finds the `coilbox_`-prefixed atlas in `unittextures/` by the name in the `.s3o` header. `UnitDefs[id].model.textures.tex1` read `coilbox_atlas.png`, the infolog has no "could not load primary texture" warning, and replacing only that file changed what the engine drew.
- **The texture after the fixes.** An export now writes an atlas with no alpha channel into `unittextures/` with an alpha of 0, and writes a part's v as 1 - v. The bundled atlas itself stays opaque, because the builder draws from it and an alpha of 0 there drew every part black. The same probe, run the same way with the atlas written by the export's own code, draws every face as the builder does from all three points, with no team colour (panel 3 below). The builder's own view of the probe is pixel for pixel what it was before the change.
- **An imported unit's texture.** [Issue #4174](https://github.com/tomjn/coilbox/issues/4174) ran the same check on two units opened from Splinter Faction: the droppod `scavs/scavbeacondroppod.s3o`, painted with a PNG, and the beacon `scavs/scavbeacon.s3o`, painted with a DDS. The builder drew the beacon as the engine does, and the droppod with the mirror image of its texture on every face. The engine reads v = 0 as the top row of every texture except a `.dds`, which it flips on load. The builder now samples them the same way, and so does a `.3do`'s sheet, which is a PNG.
- **Lighting is not part of this check.** The engine draws the parts much paler than the builder does, the stone cube nearly white. Which pixels are sampled is right. Why they come out paler is not known yet: [issue #4175](https://github.com/tomjn/coilbox/issues/4175).

![The probe unit from behind and to its right. 1: the builder viewport. 2: the engine before the fixes, plain white. 3: the engine after them, matching 1.](/screenshots/unit-builder-engine-textures-fixed.jpg)

[Issue #4166](https://github.com/tomjn/coilbox/issues/4166) ran the Blender check that [issue #563](https://github.com/tomjn/coilbox/issues/563) closed without a result, on the probe unit with Blender 5.2.2 and S3O Kit 0.3.2. The hierarchy, offsets, header values and orientation match the file. The texture does not show: S3O Kit loads no material when the second texture name is empty, which the builder writes ([issue #4246](https://github.com/tomjn/coilbox/issues/4246)). A PNG atlas also draws mirrored vertically there, because S3O Kit takes v as the file gives it and Blender counts v from the bottom of an image, while the engine counts it from the top for a PNG. The file is right for the engine. For Blender, use the `.glb` or `.obj` export in the `blender` folder, or flip v on the image.

Two things about the windowed run itself. A fresh write directory makes Splinter Faction's `gui_initial_settings` widget apply its settings and reload the engine, and the one windowed reload tried here aborted in AppKit before the game started. A write directory whose `springsettings.cfg` already has `SFInitialSettingsVersion` set runs straight through. The window was on screen for every shot, so whether `screenshot` works from a hidden window is still unchecked.

The same run found the footprint was wrong: it was derived from the collision radius, so a unit longer than it is wide claimed far more ground than it stood on. Fixed in [issue #679](https://github.com/tomjn/coilbox/issues/679): the footprint now measures x and z off the model's own bounding box, each axis rounded up to its own step. Reverified headless on an asymmetric probe (48 by 6 elmos): the exported definition wrote `footprintx=3 footprintz=1`, and `UnitDefs[id].xsize/zsize` in a running engine read back `6` and `2`, a rectangle rather than the square the old code would have claimed.

Record any further outcome here, and on [issue #565](https://github.com/tomjn/coilbox/issues/565), rather than remembering it.

## Parts packs

The bundled pack is derived from KaiserJ's original v2 lego parts, released on the [Spring forums](https://springrts.com/phpbb/viewtopic.php?t=22283) with "do whatever the heck you'd like with these". Several packs can be installed for it at once and they share its atlas, so parts from all of them can sit in the same unit. A pack picker appears once there is more than one, in the strip's parts filters and at the top of the Lego parts page. The format, where extension packs go and how to build one are in [the parts pack guide](../reference/lego-parts-pack.md).

Coilbox ships two [parts libraries](../reference/lego-parts-pack.md#several-libraries), each with an atlas of its own: Lego blocks, and Indoor, which has [parts for bases and starships](indoor-library.md). So **New model** has a **Library** field above the game, and the Lego parts page has a **Library** menu at the top, which remembers your choice. A unit is built from one library and shows only that library's parts and compound parts. Adding or pasting something made from another library is refused, and the message names both.

A unit records the pack it was built against. Opening one whose pack is not installed still works: the pieces keep their names, hierarchy and transforms, and any piece whose part is missing draws nothing and is counted in the warnings above the viewport.
