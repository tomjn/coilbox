-- Proves the features a mission places (issue #5841): each is created at game
-- start with Spring.CreateFeature, at the position and heading the scenario
-- gave, on no team. A feature type the game does not have is logged and the
-- mission goes on. Run it with:
--
--   luajit lua/mission-runtime/tests/feature_test.lua
--
-- This directory is not part of the runtime a game vendors. Only luarules/,
-- luaui/ and missions/ are installed into a game.

local support = dofile((arg[0]:match("^(.*)/[^/]+$") or ".") .. "/support.lua")
local check, load, logged = support.check, support.load, support.logged
local missionFiles, compiled = support.missionFiles, support.compiled

local PI = math.pi

local MISSION = compiled({
	runtimeVersion = 22,
	teams = { player = { team = 0 } },
	actors = {
		{ id = "hero", unitDef = "armcom", team = "player", pos = { x = 100, z = 200 } },
	},
	features = {
		{ id = "north", featureDef = "rock1", pos = { x = 500, z = 600 }, heading = 0 },
		{ id = "east", featureDef = "rock1", pos = { x = 700, z = 800 }, heading = PI / 2 },
		{ id = "west", featureDef = "tree", pos = { x = 900, z = 1000 }, heading = -PI / 2 },
		{ id = "south", featureDef = "rock1", pos = { x = 1100, z = 1200 }, heading = PI },
		{ id = "spun", featureDef = "rock1", pos = { x = 1300, z = 1400 }, heading = 2 * PI + PI / 2 },
		{ id = "mixed", featureDef = "Tree", pos = { x = 1500, z = 1600 }, heading = 3 * PI / 2 },
		{ id = "missing", featureDef = "dragon_egg", pos = { x = 1700, z = 1800 }, heading = 0 },
		{ id = "hard-only", featureDef = "rock1", pos = { x = 1900, z = 2000 }, heading = 0,
			difficulty = { atLeast = "hard" } },
	},
})

local function started(options, mission, modOptions)
	local engine = load(modOptions or { coilbox_mission = "demo" }, missionFiles(mission or MISSION), options)
	engine.env:Initialize()
	engine.env:GameStart()
	return engine
end

--- The feature created at a position, which is how a test finds one.
local function featureAt(engine, x, z)
	for _, feature in ipairs(engine.features) do
		if feature.x == x and feature.z == z then
			return feature
		end
	end
	return nil
end

local engine = started({ featureDefs = { rock1 = true, tree = true } })

local east = featureAt(engine, 700, 800)
check("a feature is created with Spring.CreateFeature", east ~= nil and east.def == "rock1")
check("with the def id the engine gave that type",
	east and east.defID == engine.env.FeatureDefNames.rock1.id)
check("at the heading it was given, as the engine's 16 bits", east and east.heading == 16384)
check("on no team", east and east.team == -1)
check("on the ground under it", east and east.y == engine.env.Spring.GetGroundHeight(700, 800))

check("heading 0 faces +z", featureAt(engine, 500, 600).heading == 0)
check("a negative angle turns the other way", featureAt(engine, 900, 1000).heading == -16384)
check("half a turn is -32768, the engine's short for 32768",featureAt(engine, 1100, 1200).heading == -32768)
check("an angle past a full turn lands in the same place as without it",
	featureAt(engine, 1300, 1400).heading == 16384)
check("three quarters of a turn is a quarter back the other way",
	featureAt(engine, 1500, 1600).heading == -16384)
check("a type written in capitals finds the lowercased def", featureAt(engine, 1500, 1600).def == "tree")

check("a feature type the game does not have is not placed", featureAt(engine, 1700, 1800) == nil)
check("and is logged as a problem", logged(engine, "dragon_egg"))
check("without stopping the mission", engine.GG.CoilboxMission.units.hero ~= nil)
check("the other features were placed", logged(engine, "placed 6 of 7 features"))

check("a feature outside the difficulty is not placed", featureAt(engine, 1900, 2000) == nil)
local hard = started({ featureDefs = { rock1 = true, tree = true } }, MISSION,
	{ coilbox_mission = "demo", coilbox_difficulty = "hard" })
check("and is placed at that difficulty", featureAt(hard, 1900, 2000) ~= nil)

local refused = started({ featureDefs = { rock1 = true, tree = true }, featureRefuses = { rock1 = true } })
check("a feature the engine will not place is logged", logged(refused, "refused to place feature north"))
check("and the rest still are", featureAt(refused, 900, 1000) ~= nil)

local plain = started({}, compiled({
	teams = { player = { team = 0 } },
	actors = { { id = "hero", unitDef = "armcom", team = "player", pos = { x = 100, z = 200 } } },
}))
check("a mission with no features places none", #plain.features == 0)
check("and says nothing about them", not logged(plain, "features"))

support.report()
