-- Zero-K's playback adapter (issue #5628).
--
-- For now it only names the unit rules parameters the recorder keeps. It
-- switches off no gadget or widget, because nobody has played a Zero-K track
-- back to see what fights one. Until somebody does, a playback runs every one
-- of the game's files, as it did with no adapter.
--
-- The names were read from the rapid package of Zero-K v1.14.10.3. Each is a
-- number the game's gadgets set on a unit:
--
-- - slowState: how slowed it is, as the slow damage it has taken over its
--   health (unit_timeslow.lua). 0 is not slowed.
-- - on_fire: 1 while it burns and 0 once it stops (unit_is_on_fire.lua).
-- - disarmed: 1 while its weapons are disabled and 0 after
--   (unit_boolean_disable.lua).
-- - cloak_shield: its area cloak. 2 on, 1 asked for but not working, such as
--   while the unit is switched off, and 0 off (unit_cloak_shield.lua).
--
-- There is no version range. Zero-K v1.14.8.0 sets the same four, and a name a
-- version does not set is never written.
--
-- the_zero_k_adapter_records_its_fixture_match_s_unit_states puts a unit in
-- each of the four states with Zero-K's own weapons and checks that the track
-- holds each one out of 0 and back to 0 (issue #5694).

return {
	name = "Zero-K",
	shortname = "ZK",

	unitParams = { "slowState", "on_fire", "disarmed", "cloak_shield" },
}
