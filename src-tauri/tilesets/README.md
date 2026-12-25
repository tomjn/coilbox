# Terrain tile sets that ship with Coilbox

Each folder in here is a [terrain tile set](../../docs/reference/terrain-tiles.md) that every player gets. Coilbox reads them and never writes to them.

There is none yet. Coilbox's own set, `coilbox-temperate`, goes here once it has a licence. Do not add its files before `LICENCE` in `src/mapconv/ownTiles/set.ts` names one, because this repository is public. `scripts/check-bundled-tiles.ts` stops a release build that has the files without a licence, or a licence without the files.

To see the set in a development build before that, run `bun run tiles:own`. A development build also looks in `dist/own-tiles`.
