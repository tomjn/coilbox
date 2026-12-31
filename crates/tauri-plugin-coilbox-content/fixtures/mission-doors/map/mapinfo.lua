-- The map scripts/mission-doors-headless.sh plays its match on: Tumult with three rooms in its
-- north west corner. probe.lua makes their ground. Everything else is as Compile writes it for a
-- map with rooms, but for the pieces, which are not needed to walk through a door.

return {
	name = "Coilbox mission doors fixture",
	version = "1",
	description = "Tumult with three rooms and two doors, for the mission doors test.",
	mapfile = "maps/Tumult.smf",
	modtype = 3,
	depend = { "Tumult" },
	gravity = 70,
	maphardness = 380,
	tidalstrength = 1,
	maxmetal = 1.31,
	extractorradius = 80,
	teams = {
		[0] = { startpos = { x = 2537, z = 918 } },
		[1] = { startpos = { x = 4631, z = 6250 } },
	},
	terrainTypes = {
		[254] = {
			name = "Coilbox barrier",
			hardness = 1000000000,
			moveSpeeds = { tank = 0, kbot = 0, hover = 0, ship = 0 },
		},
	},
}
