-- The map scripts/point-overlays-headless.sh plays its match on. It has two
-- point overlays and no ground of its own: it uses Tumult's, which it depends
-- on. Tumult has no mapinfo.lua, so what a match needs of its Tumult.smd is
-- repeated here.

return {
	name = "Coilbox overlay fixture",
	version = "1",
	description = "Tumult with two point overlays, for the point overlay test.",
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
}
