# Terrain tile sets that ship with Coilbox

`coilbox-temperate` is a [terrain tile set](../../docs/reference/terrain-tiles.md) that every player gets. Coilbox reads it and never writes to it.

`bun run tiles:own --bundle` makes these files, so do not edit them by hand. `scripts/check-bundled-tiles.ts` stops a release build when they are not the ones the script makes. See [Coilbox's own terrain tiles](../../docs/developers/own-terrain-tiles.md).
