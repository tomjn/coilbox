-- Proves the three conditions on a placed feature (issue #5846): reclaimed fires
-- on a reclaim and not on a destruction, destroyed the other way round, and gone
-- on either, on a resurrection, and for a feature that was never placed. A reload
-- keeps both which feature each placed one is and how the gone ones went. Run it
-- with:
--
--   luajit lua/mission-runtime/tests/feature_trigger_test.lua
--
-- This directory is not part of the runtime a game vendors. Only luarules/,
-- luaui/ and missions/ are installed into a game.

local support = dofile((arg[0]:match("^(.*)/[^/]+$") or ".") .. "/support.lua")
local check, load, logged = support.check, support.load, support.logged
local missionFiles, compiled = support.missionFiles, support.compiled

local FEATURES = {
	{ id = "eaten", featureDef = "rock1", pos = { x = 100, z = 100 }, heading = 0 },
	{ id = "blown", featureDef = "rock1", pos = { x = 200, z = 200 }, heading = 0 },
	{ id = "raised", featureDef = "rock1", pos = { x = 300, z = 300 }, heading = 0 },
	{ id = "standing", featureDef = "rock1", pos = { x = 400, z = 400 }, heading = 0 },
	{ id = "hard-only", featureDef = "rock1", pos = { x = 500, z = 500 }, heading = 0,
		difficulty = { atLeast = "hard" } },
}

--- A fire-once trigger on one condition, which marks itself when it fires.
local function on(condition, feature)
	local id = condition .. ":" .. feature
	return {
		id = id,
		enabled = true,
		conditions = { op = "all", conditions = { { type = condition, params = { feature = feature } } } },
		actions = { { type = "probe", params = { mark = id } } },
	}
end

local triggers = {}
for _, condition in ipairs({ "feature_reclaimed", "feature_destroyed", "feature_gone" }) do
	for _, feature in ipairs({ "eaten", "blown", "raised", "standing", "hard-only" }) do
		triggers[#triggers + 1] = on(condition, feature)
	end
end

-- Holds only once both have gone their ways, so it can carry a reclaim from
-- before a reload to a destruction after it.
triggers[#triggers + 1] = {
	id = "both",
	enabled = true,
	conditions = { op = "all", conditions = {
		{ type = "feature_reclaimed", params = { feature = "eaten" } },
		{ type = "feature_destroyed", params = { feature = "blown" } },
	} },
	actions = { { type = "probe", params = { mark = "both" } } },
}

local MISSION = compiled({
	runtimeVersion = 24,
	teams = { player = { team = 0 } },
	actors = {
		{ id = "hero", unitDef = "armcom", team = "player", pos = { x = 50, z = 50 } },
	},
	features = FEATURES,
	triggers = triggers,
})

local OPTIONS = { featureDefs = { rock1 = true } }

--- The engine feature placed at a position.
local function featureAt(engine, x)
	for featureID, feature in ipairs(engine.features) do
		if feature.x == x then
			return featureID
		end
	end
	return nil
end

local function started()
	local engine = load({ coilbox_mission = "demo" }, missionFiles(MISSION), OPTIONS)
	engine.env:Initialize()
	engine.env:GameStart()
	return engine
end

--- Watch what fires, as a lookup by trigger id.
local function watch(engine)
	local fired = {}
	engine.GG.CoilboxMission.triggers:addAction("probe", function(params)
		fired[params.mark] = true
	end)
	return fired
end

local engine = started()
local fired = watch(engine)
for f = 1, 15 do
	engine.env:GameFrame(f)
end

check("nothing fires while every placed feature stands",
	not fired["feature_gone:eaten"] and not fired["feature_reclaimed:eaten"]
		and not fired["feature_destroyed:blown"] and not fired["feature_gone:standing"])

engine.removeFeature(featureAt(engine, 100), "reclaimed")
engine.removeFeature(featureAt(engine, 200), "destroyed")
engine.removeFeature(featureAt(engine, 300), "resurrected")
for f = 16, 30 do
	engine.env:GameFrame(f)
end

check("a reclaimed feature fires feature_reclaimed", fired["feature_reclaimed:eaten"])
check("and not feature_destroyed", not fired["feature_destroyed:eaten"])
check("a destroyed feature fires feature_destroyed, even half reclaimed", fired["feature_destroyed:blown"])
check("and not feature_reclaimed", not fired["feature_reclaimed:blown"])
check("both are gone", fired["feature_gone:eaten"] and fired["feature_gone:blown"])
check("a feature the difficulty left out is gone, heard on the next feature event",
	fired["feature_gone:hard-only"])
check("but was neither reclaimed nor destroyed",
	not fired["feature_reclaimed:hard-only"] and not fired["feature_destroyed:hard-only"])
check("a resurrected wreck is gone", fired["feature_gone:raised"])
check("and was neither reclaimed nor destroyed",
	not fired["feature_reclaimed:raised"] and not fired["feature_destroyed:raised"])
check("a feature still standing fires nothing",
	not fired["feature_gone:standing"] and not fired["feature_reclaimed:standing"]
		and not fired["feature_destroyed:standing"])
check("how each went is logged", logged(engine, "feature eaten was reclaimed")
	and logged(engine, "feature blown was destroyed") and logged(engine, "feature raised was resurrected"))
check("and kept where a reload reads it",
	engine.rulesParams.coilbox_mission_feature_eaten == "reclaimed"
		and engine.rulesParams.coilbox_mission_feature_standing == featureAt(engine, 400))

-- A feature nobody placed going takes nothing with it.
local stray = engine.env.Spring.CreateFeature(engine.env.FeatureDefNames.rock1.id, 600, 0, 600, 0, -1)
engine.removeFeature(stray, "reclaimed")
check("a feature the mission did not place is not one of its features",
	not logged(engine, "feature nil"))

-- An event wakes the trigger on the frame the feature goes, not the next poll.
local quick = started()
local quickFired = watch(quick)
quick.env:GameFrame(1)
quick.removeFeature(featureAt(quick, 100), "reclaimed")
check("the trigger fires in the frame the feature goes", quickFired["feature_reclaimed:eaten"])

-- A reload in between: the engine keeps the features and the rules params.
local before = started()
local beforeFired = watch(before)
for f = 1, 15 do
	before.env:GameFrame(f)
end
before.removeFeature(featureAt(before, 100), "reclaimed")
local after = load({ coilbox_mission = "demo" }, missionFiles(MISSION), {
	featureDefs = OPTIONS.featureDefs,
	frame = 20,
	survivors = before,
})
after.env:Initialize()
local afterFired = watch(after)
for f = 21, 40 do
	after.env:GameFrame(f)
end
check("a reload does not call a standing feature gone", not afterFired["feature_gone:standing"])
check("the reclaim alone did not fire the trigger needing both", not beforeFired.both and beforeFired["feature_reclaimed:eaten"])
after.removeFeature(featureAt(after, 200), "destroyed")
after.env:GameFrame(41)
check("a feature destroyed after a reload is destroyed", afterFired["feature_destroyed:blown"])
check("and a feature reclaimed before the reload is still reclaimed after it", afterFired["both"])

support.report()
