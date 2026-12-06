-- The scratch game the Zero-K unit states fixture plays in (issue #5694). It
-- carries one gadget, unit_states.lua, and takes everything else from @BASE@,
-- the Zero-K version the test was told to use. Its short name is Zero-K's, so
-- the analysis chooses the Zero-K adapter coilbox ships, as it would for a
-- real Zero-K match.

return {
	name = "Coilbox Zero-K unit states fixture",
	shortname = "ZK",
	game = "Coilbox Zero-K unit states fixture",
	version = "scratch",
	description = "Plays a short scripted Zero-K fight for the rewind recorder to record.",
	modtype = 1,
	depend = { "@BASE@" },
}
