-- The scratch game scripts/point-overlays-headless.sh plays its match in. It is
-- @BASE@ with the point overlay gadget, fixture_probe.lua and decoy.lua.
-- @BASE@ is substituted by the test.

return {
	name = "Coilbox overlay fixture game",
	shortname = "coilbox_overlay_fixture",
	game = "Coilbox overlay fixture game",
	version = "scratch",
	description = "Plays a short match that reads the map's point overlays, for the point overlay test.",
	modtype = 1,
	depend = { "@BASE@" },
}
