-- Written by hand, as the editor makes no doors yet (issue #7510). Units on a pad in the middle
-- room open the door in front of them and shut the one behind.
return {
	schemaVersion = 1,
	runtimeVersion = 26,
	id = "doors",
	name = "Doors",
	description = "Two doors and a pad between them.",
	game = "Test Game",
	map = "Test Map",
	teams = {
		player = { team = 0, noCommander = true },
		others = { team = 1, noCommander = true },
	},
	zones = {
		{ id = "pad", name = "Pad", shape = "circle", center = { x = 960, z = 448 }, radius = 60 },
	},
	actors = {
		{ id = "first", unitDef = "aven_dervish", team = "player", pos = { x = 480, z = 448 }, facing = 0 },
		{ id = "second", unitDef = "aven_dervish", team = "player", pos = { x = 480, z = 380 }, facing = 0 },
		{ id = "third", unitDef = "aven_dervish", team = "player", pos = { x = 480, z = 520 }, facing = 0 },
	},
	-- The map has both of them open.
	doors = {
		{ id = "behind", door = "outer" },
		{ id = "ahead", door = "inner", starts = "shut" },
		{ id = "nowhere", door = "no-such-door" },
	},
	groups = {},
	prefabs = {},
	restrictions = {},
	vars = { through = 0 },
	triggers = {
		{
			id = "on-the-pad",
			enabled = true,
			["repeat"] = false,
			conditions = {
				op = "all",
				conditions = { { type = "units_in_zone", params = { zone = "pad", team = "player" } } },
			},
			actions = {
				{ type = "open_door", params = { door = "ahead" } },
				{ type = "shut_door", params = { door = "behind" } },
				{ type = "shut_door", params = { door = "nowhere" } },
			},
		},
		{
			id = "ahead-is-open",
			enabled = true,
			["repeat"] = false,
			conditions = { op = "all", conditions = { { type = "door_open", params = { door = "ahead" } } } },
			actions = { { type = "set_var", params = { name = "through", value = 1 } } },
		},
	},
	objectives = {},
	dialogue = {},
}
