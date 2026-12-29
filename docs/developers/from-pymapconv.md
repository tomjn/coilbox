# Coming from PyMapConv

If you make maps with PyMapConv, this page says where each of its options is in coilbox's Mapping tools. Most have a field of their own on the Compile page. A few are done another way, and a few have no match, which the tables say plainly.

Coilbox compiles with SpringMapConvNG, not PyMapConv, and it comes with coilbox. You do not need Python, nvdxt, Compressonator or ImageMagick.

The question mark beside a field on the Compile page explains it, and names the option that SpringMapConvNG has for it. Some of those options have the same letter as another one in PyMapConv: `-z` is the type map there, and the specular map in PyMapConv.

The Compile page and its parts are described in [Compile and decompile maps](mapping-tools.md). To follow a map from start to finish, read [Make a map from start to finish](make-a-map.md).

PyMapConv needs a texture and a heightmap from another program. In coilbox you can also make both on the 3D view, or change the ones you have. Your own files stay as they are. [Shape and paint the ground of a map](sculpt-and-paint.md) shows how.

## Command line options

| PyMapConv | In coilbox |
| --- | --- |
| `-o`, `--outfile`, the map name | Output name in the panel's Output section is the file name of the `.smf` and `.smt`. A new project takes it from Map name. The name players see is Name in Map info, which you fill in yourself. |
| `-t`, `--intex`, the texture | Main texture in Ground texture, or Texture when you start a new project from image files. Each side must be a multiple of 1024 pixels, as in PyMapConv. You can paint on it with the Paint tool, or start from a blank map with no texture of your own. |
| `-a`, `--heightmap`, as a 16 bit PNG at the map's size | Heightmap in Terrain. You can change its heights with the Sculpt, Ramp and Path tools, or start from a blank map with no heightmap of your own. |
| `-a`, `--heightmap`, as a 16 bit `.raw` file | Heightmap in Terrain takes `.raw` and `.r16` files of 16 bit values, low byte first. |
| `-a`, `--heightmap`, at the full size of the texture | Heightmap in Terrain takes an image larger than the map needs and shrinks it. Coilbox writes the shrunk copy as `coilbox-height.png` and leaves your file alone. |
| `--highresheightmapfilter` | Shrink with, under Heightmap, shows when the heightmap needs shrinking. It offers Nearest, Bilinear, Lanczos, Median and Flat steps. Flat steps is PyMapConv's histogram filter. |
| `-m`, `--metalmap` | Metal map in the panel's Metal section. Red is the metal, as in PyMapConv. You can also place spots with the Metal tool, which draws its own metal map. |
| `--normalizemetal` | Even out in the Metal tool, with Within set to how far from the median counts, in %. It evens out the spots you have placed, not the pixels of a metal map, so take the spots from your metal map first. |
| `-x`, `--maxheight` | Max height in Terrain. |
| `-n`, `--minheight` | Min height in Terrain. The Sea level slider under them moves both at once. |
| `-g`, `--geoventfile`, the vent picture | Vent mark in the Features tool's panel. Pure white is left out, as in PyMapConv, so the same pictures work. PyMapConv uses its own `geovent.bmp` when you give none. Coilbox draws no mark until you pick a picture. |
| `-k`, `--featureplacement`, the feature placement file | Import features in the Features tool, with What to import set to PyMapConv placement file. |
| `-j`, `--featurelist` and `-f`, `--featuremap` | Import features in the Features tool, with What to import set to PyMapConv feature map. Pick the feature map and the feature list. Red picks a line of the list, green 255 is a geothermal vent and green 200 to 215 is one of the engine's trees. |
| Blue in the feature map, as grass | Use the blue channel as the grass map, when you import a feature map. Coilbox writes it as `coilbox-grass.png` and puts it in Vegetation map. |
| `-r`, `--grassmap` | Vegetation map in Source maps. Brighter means denser grass. |
| `-y`, `--typemap` | Type map in Source maps. Set what each type does in the Terrain types section. |
| `-p`, `--minimap` | Minimap in Ground texture. It must be 1024 by 1024 pixels. With no minimap, coilbox makes one from the texture, as PyMapConv does. Make from the 3D view makes one from the stage instead, with its light, water and features. |
| `-l`, `--mapnormals`, the whole map normals | Normal map for the whole map in Ground detail. Write ground detail converts it to DDS. This works on every platform, not only Windows. |
| `-z`, `--specular` | Specular map in Ground detail. Write ground detail converts it to DDS. |
| `--specularscale` | Make smaller, beside Specular map: Full size, Half or Quarter. PyMapConv takes any whole number. Coilbox offers only these three. |
| `-w`, `--splatdistribution` | Detail distribution in Ground detail. Write ground detail converts it to DDS. Without one, coilbox draws a distribution from the heightmap. |
| `--splatdistributionscale` | Make smaller, beside Detail distribution: Full size, Half or Quarter. |
| `-q`, `--numthreads` | No match. The compiler chooses for itself. |
| `-u`, `--linux` and `-v`, `--nvdxt_options` | No match. Coilbox needs no outside DDS compressor. How the ground texture is packed is set by Compression type and the other fields in Compression tuning. |
| `-c`, `--dirty`, keep the temporary folder | No match. Coilbox keeps the files it makes in the project or output folder, with names that start with `coilbox-`. |
| `-d`, `--decompile` | The Decompile page, under Mapping tools. |
| `-s`, `--skiptexture` | Take on the Decompile page, set to Everything but the ground picture. |

## The lobby pictures

| PyMapConv | In coilbox |
| --- | --- |
| `<name>.jpg`, the minimap for lobbies | Compile writes it beside the `.smf`, from the minimap the map uses. |
| `<name>.png`, a small copy for lobbies | Compile writes it beside the `.smf`, 128 by 128 pixels. |

## Helper scripts

| PyMapConv script | In coilbox |
| --- | --- |
| `tree_placer_springrts.py`, which places trees from an image | From image in the Features tool. Red, green and blue each place a feature you choose, with a chance for each. Low alpha marks vents adds a vent at each see-through patch. |
| `springboard_model_lua_to_set_lua_feature_dumper.py`, which converts a SpringBoard file | Import features in the Features tool, with What to import set to SpringBoard model.lua. Coilbox turns the angles as PyMapConv's script does. |
| `springrts_smf_minimapper.py` and `dds_to_jpg.py`, which pull minimaps out of a folder of maps | Pick a folder of maps… on the Decompile page, with Take set to The minimap only. Each map gets a `minimap.png` and nothing else, so there are no lobby pictures and no DDS to convert. |
| `fast_decompiler.py`, which decompiles a folder of maps | Pick a folder of maps… on the Decompile page. Take Everything, or Everything but the ground picture as the script does. Each map is added to Projects. |

## Things coilbox does that PyMapConv does not

These have no PyMapConv option, so you may not look for them:

- Raise, lower and paint the ground on the 3D view, and lay rock, sand and a sea bed by the shape of the land. See [What lies on top of what](mapping-tools.md#what-lies-on-top-of-what).
- Place metal spots, start boxes and features on the 3D view, with symmetry.
- Write `mapinfo.lua`, `mapoptions.lua`, start boxes and the Zero-K metal layout from the panel.
- Place points for a game to use, such as oil wells. See [Points](mapping-tools.md#points).
- See slope, passable ground, terrain types and grass as layers on the map.
- Test play the map in one click, and publish it to the hub.
