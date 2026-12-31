-- Proves what a mission does with the doors of an indoor map (issue #7510): it
-- puts them into their first state before its units are placed, opens and shuts
-- them, asks whether one is open, and says once why one does not move. A reload
-- leaves them as they are. Run it with:
--
--   luajit lua/mission-runtime/tests/door_test.lua
--
-- The map's own gadget is a stub here. The real one is tested in
-- lua/indoor-walls/tests/doors_test.lua.

local support = dofile((arg[0]:match("^(.*)/[^/]+$") or ".") .. "/support.lua")
local check, load, logged = support.check, support.load, support.logged
local missionFiles, compiled = support.missionFiles, support.compiled

local function trigger(id, conditions, actions, more)
	local out = {
		id = id,
		enabled = true,
		conditions = { op = "all", conditions = conditions },
		actions = actions,
	}
	for key, value in pairs(more or {}) do
		out[key] = value
	end
	return out
end
local function at(seconds)
	return { type = "time_elapsed", params = { seconds = seconds } }
end
local function mark(id)
	return { type = "probe", params = { mark = id } }
end

local MISSION = compiled({
	runtimeVersion = 26,
	teams = { player = { team = 0 } },
	actors = {
		{ id = "hero", unitDef = "armcom", team = "player", pos = { x = 50, z = 50 } },
	},
	doors = {
		{ id = "gate", door = "map-1", starts = "shut" },
		{ id = "field", door = "map-2" },
		{ id = "wreck", door = "map-3" },
		{ id = "gone", door = "map-9", starts = "open" },
	},
	triggers = {
		trigger("opens", { at(1) }, { { type = "open_door", params = { door = "gate" } } }),
		trigger("is open", { { type = "door_open", params = { door = "gate" } } }, { mark("open"), { type = "enable_trigger", params = { trigger = "later" } } }),
		-- Enabled once the door stands open already.
		trigger("later", { { type = "door_open", params = { door = "gate" } } }, { mark("later") }, { enabled = false }),
		trigger("is shut", { { type = "door_open", params = { door = "gate" }, negate = true }, at(3) }, { mark("shut") }),
		trigger("field is open", { { type = "door_open", params = { door = "field" } } }, { mark("field") }),
		trigger("wreck is open", { { type = "door_open", params = { door = "wreck" } } }, { mark("wreck") }),
		trigger("gone is open", { { type = "door_open", params = { door = "gone" } } }, { mark("gone") }),
		trigger("shuts", { at(2) }, {
			{ type = "shut_door", params = { door = "gate", ifBlocked = "crush" } },
			{ type = "shut_door", params = { door = "field", as = "barrier" } },
			{ type = "shut_door", params = { door = "wreck" } },
			{ type = "shut_door", params = { door = "wreck" } },
			{ type = "shut_door", params = { door = "nobody" } },
		}),
	},
})

--- A map with doors. An order takes effect at once, which the real gadget only
-- does for `now`.
local function newMap(options)
	options = options or {}
	local map = { orders = {}, states = { ["map-1"] = "open", ["map-2"] = "barrier", ["map-3"] = "broken" } }
	map.gaia = { CoilboxWalls = function(what, id, to, how)
		local is = map.states[id]
		if what == "doorIs" then
			return is and { state = is } or nil
		end
		assert(what == "moveDoor")
		map.orders[#map.orders + 1] = {
			id = id, to = to, now = how and how.now, blocked = how and how.blocked, units = map.units(),
		}
		if not is or is == "broken" or options.fixed then
			return false
		end
		map.set(id, to)
		return true
	end }
	function map.set(id, to)
		map.states[id] = to
		map.engine.rulesParams["coilbox_door_" .. id] = to
	end
	function map.units()
		return #map.engine.alive()
	end
	return map
end

local function started(map, options)
	options = options or {}
	options.gaia = map and map.gaia
	local engine = load({ coilbox_mission = "demo" }, missionFiles(MISSION), options)
	if map then
		map.engine = engine
		for id, is in pairs(map.states) do
			engine.rulesParams["coilbox_door_" .. id] = is
		end
	end
	engine.env:Initialize()
	local fired = {}
	engine.GG.CoilboxMission.triggers:addAction("probe", function(params)
		fired[params.mark] = true
	end)
	if not options.survivors then
		engine.env:GameStart()
	end
	return engine, fired
end
local function run(engine, from, to)
	for frame = from, to do
		engine.env:GameFrame(frame)
	end
end
local function count(engine, needle)
	local found = 0
	for _, line in ipairs(engine.logs) do
		found = found + (line:find(needle, 1, true) and 1 or 0)
	end
	return found
end

local map = newMap()
local engine, fired = started(map)
local first = map.orders[1]
check("a door starts as the mission says", map.states["map-1"] == "shut")
check("at once, and before any unit is placed", first.id == "map-1" and first.now == true and first.units == 0)
check("a door with no first state is left as the map has it",
	#map.orders == 2 and map.orders[2].id == "map-9", tostring(#map.orders))
check("one that the map does not have is logged at Error",
	logged(engine, "error: door gone (map-9 in the map) does not move: the map has no such door"))

run(engine, 1, 29)
check("a shut door does not hold door_open", not fired.open)
check("and neither does a barrier", not fired.field)
check("a broken door is open", fired.wreck)
check("a door that the map does not have is not", not fired.gone)

run(engine, 30, 45)
check("open_door opens it", map.states["map-1"] == "open")
check("and door_open holds", fired.open)
check("also for a trigger that is enabled when it is open already", fired.later)

run(engine, 46, 90)
local shut, field = map.orders[4], map.orders[5]
check("shut_door shuts it", shut.id == "map-1" and shut.to == "shut")
check("and crushes what is in the way when told to", shut.blocked == "crush" and not shut.now)
check("a barrier is one when asked for", field.id == "map-2" and field.to == "barrier")
check("and what is in the way is waited for when nothing is said", field.blocked == "wait")
check("a negated door_open holds once it is shut", fired.shut)
check("a broken door says once that it does not move",
	count(engine, "door wreck (map-3 in the map) does not move: it is broken") == 1)
check("a name that the mission does not have is reported", logged(engine, "the mission has no door named nobody"))

-- `/luarules reload`: the map keeps its doors, and the mission does not start
-- them again.
local orders = #map.orders
map.set("map-1", "open")
local again, after = started(map, { frame = 100, survivors = engine })
run(again, 101, 130)
check("a reload moves no door", #map.orders == orders, tostring(#map.orders))
check("and what fired before it does not fire again", not after.open)

-- A map whose ground cannot change.
local fixed = newMap({ fixed = true })
local still = started(fixed)
run(still, 1, 60)
check("a map that cannot be deformed is named as the reason, once",
	count(still, "door gate (map-1 in the map) does not move: the ground of this map cannot change") == 1)

-- A map with no doors of coilbox at all: the mission goes on.
local bare, bareFired = started(nil)
run(bare, 1, 90)
check("a map without the gadget says so and the mission goes on",
	count(bare, "door gate (map-1 in the map) does not move: the map has no such door") == 1
		and bareFired.shut and not bareFired.open)
check("and nothing broke", count(bare, "failed") == 0)

support.report()
