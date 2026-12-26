-- The mission the headless harness reloads mid-game (issue #4147).
--
-- Hand-written in the shape coilbox compiles to, because it is not a scenario
-- anybody plays: it exists to hold one of each thing `/luarules reload` used to
-- lose. An invulnerable actor, an ordinary one, a var, two objectives and a
-- trigger that fires once and settles one of them. The human on team 0 gets the
-- runtime's anchor.
--
-- It also has a player's factory with one icon greyed, unlocked long after the
-- reload, and two reveals: one that ends after the reload and one with no end
-- (issue #6844).
return {
	schemaVersion = 1,
	runtimeVersion = 1,
	id = "reload",
	name = "Reload",
	game = "Test Game",
	map = "Comet Catcher Redux",
	teams = {
		enemy = { team = 1, noCommander = true },
		player = { team = 0 },
	},
	zones = {
		{ id = "brief", shape = "circle", center = { x = 1000, z = 3200 }, radius = 200 },
		{ id = "lasting", shape = "circle", center = { x = 3200, z = 1000 }, radius = 200 },
	},
	actors = {
		{
			id = "hero",
			unitDef = "armpw",
			team = "enemy",
			pos = { x = 2000, z = 2000 },
			facing = 0,
			state = { invulnerable = true },
		},
		{
			id = "grunt",
			unitDef = "armpw",
			team = "enemy",
			pos = { x = 2200, z = 2000 },
			facing = 0,
		},
		{
			id = "factory",
			unitDef = "corlab",
			team = "player",
			pos = { x = 2000, z = 2200 },
			facing = 0,
			state = { invulnerable = true },
		},
	},
	groups = {},
	prefabs = {},
	restrictions = { buildable = { mode = "deny", units = { "corak" } } },
	vars = { counter = 5 },
	triggers = {
		{
			id = "tally",
			enabled = true,
			["repeat"] = false,
			conditions = {
				op = "all",
				conditions = {
					{ type = "time_elapsed", params = { seconds = 1 } },
				},
			},
			actions = {
				{ type = "add_var", params = { name = "counter", value = 1 } },
				{ type = "complete_objective", params = { objective = "first" } },
				{ type = "reveal_area", params = { zone = "brief", team = "player", seconds = 10 } },
				{ type = "reveal_area", params = { zone = "lasting", team = "player" } },
			},
		},
		{
			id = "unlock",
			enabled = true,
			["repeat"] = false,
			conditions = {
				op = "all",
				conditions = {
					{ type = "time_elapsed", params = { seconds = 12 } },
				},
			},
			actions = {
				{ type = "unlock_unit", params = { unitDef = "corak", team = "player" } },
			},
		},
	},
	objectives = {
		{ id = "first", kind = "primary", text = "Happens once.", hidden = false },
		{ id = "second", kind = "primary", text = "Never happens.", hidden = false },
	},
	dialogue = {},
}
