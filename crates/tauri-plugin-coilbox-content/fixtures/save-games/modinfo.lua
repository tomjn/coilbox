-- The scratch game scripts/save-games-headless.sh plays its fixture match in.
-- It carries one gadget, fixture_save.lua, on top of @BASE@, the game under
-- test. @BASE@ is substituted by the test.

return {
	name = "Coilbox save fixture",
	shortname = "coilbox_save_fixture",
	game = "Coilbox save fixture",
	version = "scratch",
	description = "Plays a short match that saves itself, for the save game test.",
	modtype = 1,
	depend = { "@BASE@" },
}
