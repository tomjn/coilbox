-- The scratch game scripts/mission-doors-headless.sh plays its match in. It is @BASE@ with the
-- mission runtime, the mission beside this file and probe.lua. @BASE@ is substituted by the test.

return {
	name = "Coilbox mission doors fixture game",
	shortname = "coilbox_mission_doors_fixture",
	game = "Coilbox mission doors fixture game",
	version = "scratch",
	description = "Plays a mission that opens and shuts doors, for the mission doors test.",
	modtype = 1,
	depend = { "@BASE@" },
}
