-- The mission the headless harness gives withheld orders in (issue #7178).
--
-- Hand-written in the shape coilbox compiles to. The mission takes `attack` and
-- `move` from the player, and its own raiders are told to move. The probe then
-- gives the soldier each of them, every way a player can.
return {
	schemaVersion = 1,
	runtimeVersion = 1,
	id = "withheld",
	name = "Withheld",
	game = "Test Game",
	map = "Comet Catcher Redux",
	teams = {
		enemy = { team = 1, noCommander = true },
		player = { team = 0, noCommander = true },
	},
	zones = {},
	actors = {
		{ id = "soldier", unitDef = "armpw", team = "player", pos = { x = 1000, z = 1000 }, facing = 0 },
	},
	groups = {
		{
			id = "raiders",
			team = "enemy",
			units = { { def = "corak", count = 1 } },
			pos = { x = 3200, z = 3200 },
			orders = { { kind = "move", waypoints = { { x = 3200, z = 2200 } } } },
		},
	},
	prefabs = {},
	restrictions = { commands = { "attack", "move" } },
	vars = {},
	triggers = {},
	objectives = {},
	dialogue = {},
}
