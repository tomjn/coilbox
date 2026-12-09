local featureplacer = {
	-- The gadget also places units from these. Neither list is read.
	unitlist = {
		{ name = "fixture_unit", x = 50, z = 60, rot = 0, team = 0 },
	},
	buildinglist = {},
	objectlist = {
		{ name = "Fixture_Rock", x = 600, z = 700, rot = 16384 },
		{ name = "treetype0", x = 800, z = 900, rot = -16384 },
		{ name = "fixture_rock", x = 1000, z = 1100 },
	},
}

return featureplacer
