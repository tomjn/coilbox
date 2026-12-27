# Turn a Total Annihilation map into a Recoil map

Mapping tools can start a project from a map in your own copy of Total Annihilation or TA: Kingdoms. You get a map project with the ground, heights, start positions, metal and weather already filled in. You then finish it like any other map.

Coilbox includes no Total Annihilation files, so you need your own copy of the game. An imported map contains Cavedog's art. If you publish the map, you share that art too.

This guide imports one map, Coast to Coast from Total Annihilation. After that it lists [what comes across](#what-comes-across), [what is replaced](#what-is-replaced) and [what is lost](#what-is-lost).

Mapping tools is hidden until you turn it on. Open Settings, then General, and under Tools turn on Mapping tools.

## 1. Choose the map

1. Open Mapping tools > Projects.
2. Select Start a new project.
3. Under Start from, choose Total Annihilation or TA: Kingdoms map.
4. Under Folder of the installed game, pick where the game is. Coilbox remembers it for next time. On a Mac, if you have set up Open Annihilation in Settings, the field starts on the folder Open Annihilation uses.
5. Search for Coast to Coast in the list on the right and select it.

Each map in the list shows its minimap, name, size and number of players. Sizes are in map size units, and one unit is 512 pixels of ground. A TA: Kingdoms folder also lists the maps inside its `.kmp` mission archives.

### A downloaded map outside the game folder

You can also pick the folder of a map you downloaded as loose files. That is the folder with `maps` inside it, such as `Documents/Open Annihilation/Maps/archicrystal1`. Pick one map's folder, not the folder that holds them all.

Coilbox takes the map's own files first and everything else from your copy of the game. It looks for the game in the folder you last imported from, then in the one Open Annihilation uses. If the game is in neither, a second field appears for you to pick its folder.

![The Start a new project drawer with Total Annihilation or TA: Kingdoms map chosen and the folder of the installed game filled in. The search box on the right says coast, and Coast to Coast is ticked in the list of maps. The pictures of the maps are left blank here.](/screenshots/import-ta-map/01-choose-map.jpg)

The map's name goes into Map name. You can change it. Coilbox makes a folder of that name inside Location.

## 2. Choose how the map fits

Each side of a Recoil map must be a multiple of 1024 pixels. Many Total Annihilation maps are not, so coilbox has to change their size. Fit appears only for those maps, and each choice shows the size you will get.

- Pad makes the map larger, up to the next size that works. It adds ground at both ends of a side that needs it, by mirroring what is at the edge. No start position or metal is lost. This is chosen first.
- Crop makes the map smaller, down to the next size that works. Anything on the ground it cuts off is lost.

Choose Crop if you do not want mirrored ground around the map. Choose Pad if a start position or metal is close to an edge. A map with a side shorter than 1024 pixels can only be padded.

Total Annihilation never showed the last 32 pixels on the right of a map, or the last 128 at the bottom. Crop takes those first, and Pad does not mirror them. If they are all that is over, coilbox removes them and Fit does not appear.

Hills at the top of a map can have a strip with no art, which Total Annihilation never showed. coilbox fills it by mirroring the ground next to it.

A map's width times its height must be less than 4,096, because coilbox cannot compile a ground picture of 1,073,741,824 pixels or more. So 64 by 62 works and 64 by 64 does not. If Pad makes the map too large, choose Crop.

If either side would be more than 64 map size units, the drawer warns you that the map may run out of memory. Metal Factions runs out of memory while loading a map of about 38 by 38 or more, so you get a warning from there up too. Both warnings say how much memory the ground picture takes. You can still create the project.

![The fields of the drawer with Coast to Coast as the Map name. Fit offers Crop, 6 by 2 and Pad, 8 by 4, and Pad is chosen.](/screenshots/import-ta-map/02-fit.jpg)

## 3. Keep or replace the trees and rocks

The map keeps the original trees, rocks and buildings of Total Annihilation or TA: Kingdoms, so there is usually nothing to choose here. You can also put features from one of your installed games in their place.

Recoil uses 3D models, and most of the scenery in both games is flat pictures. Coilbox makes a model from each picture in your own copy of the game. From the angle the original camera had, the model looks the same as the picture, pixel for pixel. From the north you see sides the picture never showed. Coilbox puts the front's picture there again, turned round and at the same size.

Wrecks, heaps of wreckage and dragon's teeth are already 3D models in Total Annihilation, so coilbox converts them as they are. So are the walls, wrecks and stone units of TA: Kingdoms. Total Annihilation's own light is painted on its wrecks and teeth, so they look silver and black as they did there, whichever game plays the map. All of this goes in the map, so any game shows it.

To change something:

1. Under Trees and rocks, select Change. The list shows each kind, such as Trees, Shrubs or Rocks, with the picture of its most common feature and how many the map has.
2. If you want a game's features, choose the game in Features from. Pick the game the map is for, because the map will need that game to show its features.
3. Choose what replaces it: TA's own, Features, Grass or None. With Features, you pick the game's features to use, and coilbox mixes the types you pick.
4. To thin a kind out, lower its Share (%). At 50, about half of them stay.

Every kind starts as TA's own where coilbox can make it. If it cannot make all of a kind, for example because a file is missing from your copy of the game, the drawer lists that kind without you selecting Change. If it can make none of a kind, foliage starts as Grass and any other kind as None. TA: Kingdoms does not say what kind its wrecks and stone units are, so they are both under Other. None of a game's features are on the map until you choose them.

A line under Trees and rocks says how many features at the map's edges are left out, if there are any. The count beside Create project shows how many features and grass cells you will get. You need no game installed to keep Total Annihilation's own.

![Trees and rocks after selecting Change. Features from says Beyond All Reason. The list has 101 Trees and 66 Foliage, each with its picture, set to TA's own and a share of 100. Beside Create project it says 167 features, 0 grass cells.](/screenshots/import-ta-map/03-trees-and-rocks.jpg)

## 4. Create the project

Select Create project. A bar shows the progress while coilbox reads the map and writes the ground. The map then opens on the Compile page.

If a start position, metal spot or vent was outside the map after fitting, a message says how many were left out.

![Coast to Coast on the Compile page straight after the import. The sea runs down the middle with sandy land, trees and hills on both sides, numbered start markers and a ring around each metal spot.](/screenshots/import-ta-map/04-compile-page.jpg)

## 5. Check it and play it

1. Open Map info. The name, the description and version 1.0 are filled in. Change them if you want to.
2. Turn the view and look at the coast and the hills. North faces of steep hills can look streaked, because Total Annihilation's camera hardly saw them and there is little art to put there.
3. Turn on the Metal layer and check the spots suit your game.
4. Select the problems count in the action bar to see what may be wrong with the map. For Coast to Coast it says that some starts are cut off from the others, because the sea is between them. That is how the map was made.
5. Open Water and Sky and light, and change the colours if you want to.
6. Select the arrow beside Test play. Choose a game, then select Test play. If you put a game's features on the map, choose that game.

![Coast to Coast in a match in Beyond All Reason. A small base stands on the sand beside Total Annihilation's own trees, three ships are on the sea behind it, and the other coast is in the distance.](/screenshots/import-ta-map/05-in-game.jpg)

An import does not write ground detail. The detail coilbox generates can put a repeating pattern over Total Annihilation's low ground. To try it anyway, select Write > Write ground detail in the action bar. You can use Write once the map has been compiled, which Test play also does.

From here the steps are the same as for any other map. [Make a map from start to finish](make-a-map.md) covers symmetry, start boxes, packaging and publishing. [Compile and decompile maps](mapping-tools.md) describes every part of the Compile page.

## What comes across

- The ground picture. Total Annihilation painted it for a tilted camera, so coilbox moves the art to line up with the hills. The speckle that Total Annihilation drew its colours with is kept.
- The heights. Slopes are smoothed and cliffs stay steep. Min height and Max height follow the original sea level, so water sits where it did before. On some maps the land at the water's edge was a little below sea level, which did not show in Total Annihilation. Where Recoil's water would discolour that land, coilbox raises it just above the water. On maps of reefs it does the same with the white foam round their tips.
- Start positions.
- Metal deposits, as metal spots with the amounts they had in Total Annihilation. A map whose bare ground is rich in metal gets metal all over instead of spots. So does a map with no deposits, at the small amount its bare ground gave in Total Annihilation. In TA: Kingdoms, sacred stones become metal spots, and a stronger stone gives more metal. The carved disc of each stone is on the ground, and it stays with its spot when you move it. The star on it glows and fades in a match as it did in the game. The 3D view on the Compile page shows it at its brightest.
- Geothermal vents.
- The pictures Total Annihilation draws on the ground at each deposit and vent, copied from your own game into the project's `marks` folder. They stay with their metal spot or vent when you move it. One that you move into the sea is tinted by the water, as a unit is. Core Contingency's own underwater deposits are painted in the colours of the sea, so they look as they did in the game. A spot made from several touching deposits keeps the picture of each.
- The metal, vents and scenery that some Total Annihilation maps keep in their `.ota` file, such as 31 of the deposits on Lava Run. You get those of the match with the first set of start positions.
- Trees, rocks, buildings, wrecks and the rest of the scenery you left as TA's own, as 3D models at the same places. Some maps list one thing on top of another. Total Annihilation shows only one of them, and so does the import. They keep their size, metal, energy and health, and block units where they did. Floating dragon's teeth float. A tree hit by a weapon that starts fires burns with Total Annihilation's own flames and smoke, and then becomes its burnt picture. It can set fire to the trees within three of Total Annihilation's 16 pixel cells, once, as in that game. Any other weapon destroys it at once. A tree that is destroyed or reclaimed leaves the mark it did in Total Annihilation. Low plants and heaps of wreckage are drawn on the ground, so they follow any slope. Gas plants sway. Most trees from TA: Kingdoms cannot be reclaimed, because in that game a reclaimed tree is still there.
- Scars, smudges, holes and the twigs a dead tree leaves, painted into the ground picture. Units cannot reclaim them.
- The walls, wrecks and stone units of TA: Kingdoms, as 3D models in the same way.
- Gravity, tidal strength and wind. Wind is divided by 200 to suit Recoil.
- Areas units cannot move through: the empty space on some Total Annihilation maps, and the cliffs marked impassable in TA: Kingdoms. In the new map, empty space is still ground that you can see. It is not a hole.
- Lava, and the white cloud on maps such as Temblorian Mist, which only aircraft can cross. Tanks, bots, hovercraft and ships cannot go in, nothing can be built there, and a unit that is dropped in still dies. To turn it into a sea for ships, pick another [world in Sky and light](mapping-tools.md#the-panel).
- Damage from acid. Units can wade, hover and sail in it, and it hurts them, as it did in Total Annihilation.

With Pad, the mirrored ground gets copies of trees and rocks. It does not get copies of starts, metal spots or vents.

You can cut pieces out of an imported map and use them in other maps. See [Cut a tile from a map](make-a-tile-set.md#cut-a-tile-from-a-map). The trees and rocks come along, and burn without flames on the other map. The pieces contain Cavedog's art too.

## What is replaced

- Any kind of scenery you set to Features or Grass.
- Water looks as Total Annihilation painted it, light shallows and all. The painting on the sea floor is the sea, so it stays. Recoil's own water goes over it and tints units in the water, as Total Annihilation does. The import adjusts the floor to keep its painted colours under that tint, and turns off Recoil's waves, reflection and foam. It also puts a shader file in the project's `shaders` folder that holds the surface still, because Recoil has no setting for that. If you change Water on the Compile page, the colour of the sea changes too. A map with nothing below sea level has no water.
- Lava keeps its painted art in the same way. The project also gets a lava settings file and a gadget, so Beyond All Reason shows that art and not its own lava or green acid. You can remove the settings file under Files on the Compile page, and the game then draws its acid.
- Metal ground shines a little in the sun, which Total Annihilation did not do. It is the ground of Core Prime, also on a map that mixes it with other ground. The import writes it to `shinemap.png` in the project, and you can change or clear that under Shine map in [Source maps](mapping-tools.md#the-panel). A map you imported with an older coilbox has no shine until you import it again.
- Light comes from the west and shades the ground softly, because Total Annihilation painted sunlight and shadow into the art.
- The sky and clouds suit the map's world, such as amber cloud in a dark olive sky over lava and a black one over a moon. Core Prime gets a picture of black space with stars and a violet sun, which is `maps/space.dds` in the project. A TA: Kingdoms map gets the sky of its kingdom: Aramon, Taros, Veruna or Zhon. If it has lava, it gets the lava sky. If the map does not name a world coilbox knows, it gets a black sky when most of its art is near black, as a map of space is, and the blue sky of the green world when it is not.
- There is no fog, because neither game had any. To add some, turn No fog off in Sky and light, and set Fog start and Fog end to values from 0 to 1, where 1 is as far as the engine draws.

## What is lost

- Mission scripts. A campaign map comes across as a plain map, without its units or objectives.
- Anything outside the map after fitting, such as a metal spot on ground that Crop cut off.
- Trees and rocks you set to None, and those a lower Share (%) takes away.
