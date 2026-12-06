-- The fixture game's own playback adapter, which the recording run reads to
-- learn which rules parameters to keep (issue #5628). It names a unit rules
-- parameter that no game sets, which fixture_match.lua sets on one unit and
-- changes twice.
return {
	name = "Coilbox rewind fixture",
	unitParams = { "coilboxFixtureHeat" },
}
