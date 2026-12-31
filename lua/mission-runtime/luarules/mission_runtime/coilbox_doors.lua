-- Coilbox mission runtime: the doors of an indoor map (issue #7510).
--
-- A map that coilbox drew rooms on brings its own gadget for its doors, in
-- LuaGaia. That one moves the leaves and the ground, and owns the state of each
-- door. This module asks it, and says so when it cannot: on a map without that
-- gadget, for a door the map does not have or has broken, and on a map whose
-- ground cannot change.
--
-- The scenario has names of its own for the doors it uses, in
-- `doors = { { id =, door =, starts = } }`, where `door` is the id in the map.
--
-- Nothing is kept here. The map's gadget holds the states across
-- `/luarules reload`, and the runtime does not run its start again, so a door
-- stays as the mission left it.

local M = {}

-- What the map's gadget keeps the state of a door in.
local STATE_PARAM = "coilbox_door_"

--- Ask the map. Nothing when it has no gadget that answers.
local function ask(...)
	local gaia = Script and Script.LuaGaia
	if gaia and gaia("CoilboxWalls") then
		return gaia.CoilboxWalls(...)
	end
	return nil
end

--- Register the actions and the condition. Answers a handle whose `start` puts
-- each door into the state the scenario starts it in, at once.
function M.register(engine, state)
	local doors = {}
	for _, door in ipairs(state.mission.doors or {}) do
		doors[door.id] = door.door
	end

	--- Move a door, or say once why it does not move.
	local function move(id, to, how)
		local door = doors[id]
		if door == nil then
			engine:report("door:" .. tostring(id), "warning",
				"the mission has no door named " .. tostring(id) .. ", ignoring it")
			return
		end
		if ask("moveDoor", door, to, how) then
			return
		end
		local is = ask("doorIs", door)
		local why
		if not is then
			why = "the map has no such door"
		elseif is.state == "broken" then
			why = "it is broken"
		else
			why = "the ground of this map cannot change"
		end
		engine:report("door:" .. id, "error", string.format(
			"door %s (%s in the map) does not move: %s", id, tostring(door), why))
	end

	engine:addAction("open_door", function(params)
		move(params.door, "open")
	end)

	engine:addAction("shut_door", function(params)
		move(params.door, params.as == "barrier" and "barrier" or "shut", {
			blocked = params.ifBlocked == "crush" and "crush" or "wait",
		})
	end)

	-- Polled, although a door changes at one moment: a trigger that is enabled
	-- after the door opened has to find it open, and no event is coming then. On
	-- its way a door is still what it was, until units can pass or no longer can.
	engine:addCondition("door_open", {
		test = function(params)
			local door = doors[params.door]
			local is = door ~= nil and Spring.GetGameRulesParam(STATE_PARAM .. door)
			return is == "open" or is == "broken"
		end,
	})

	local handle = {}

	--- Before the mission's units are placed, so nothing is in a doorway yet and
	-- no door has to look.
	function handle.start()
		for _, door in ipairs(state.mission.doors or {}) do
			if door.starts then
				move(door.id, door.starts, { now = true })
			end
		end
	end

	return handle
end

return M
