-- The probe of the match for scripts/mission-doors-headless.sh (issue #7510).
--
-- It plays the player of the mission `doors`: it gives three bots their orders and reports what the
-- doors did. The first walks to the pad. The second stands in the doorway behind it when that door
-- should shut. The third sets off when it has shut.
--
-- Every line it writes starts with `FIXTURE`, and the test reads them back out of the engine's log.

function gadget:GetInfo()
	return {
		name = "Coilbox mission doors probe",
		desc = "Walks bots through the doors of a mission and reports",
		author = "coilbox",
		date = "2026",
		license = "MIT or GNU GPL, v2 or later",
		layer = 2000,
		enabled = true,
	}
end

-- Seconds of the engine's own clock before a match that never gets going is ended. This ends a hung
-- run and decides nothing.
local MATCH_LIMIT = 300

if gadgetHandler:IsSyncedCode() then
	local ROOMS = "mapconfig/coilbox_rooms.lua"
	local Z, PAD, OUTER, INNER = 448, 960, 736, 1184

	local function say(...)
		Spring.Echo("FIXTURE " .. string.format(...))
	end

	-- The ground that Compile makes: level floors, and 48 more inside a wall.
	function gadget:Initialize()
		local rooms = VFS.Include(ROOMS, {}, VFS.MAP)
		local function isSolid(x, z)
			local row = rooms.rows[math.floor(z / rooms.cell) + 1]
			local column = math.floor(x / rooms.cell)
			return row ~= nil and row:sub(column * 4 + 1, column * 4 + 1) == "s"
		end
		local function lay(set)
			for z = 0, rooms.down * rooms.cell, 8 do
				for x = 0, rooms.across * rooms.cell, 8 do
					local solid = isSolid(x - 1, z - 1) or isSolid(x + 1, z - 1) or isSolid(x - 1, z + 1) or isSolid(x + 1, z + 1)
					set(x, z, rooms.height + (solid and 48 or 0))
				end
			end
		end
		Spring.SetOriginalHeightMapFunc(lay, Spring.SetOriginalHeightMap)
		Spring.SetHeightMapFunc(lay, Spring.SetHeightMap)
	end

	local function door(id)
		local is = Script.LuaGaia.CoilboxWalls("doorIs", id)
		local x = id == "outer" and OUTER or INNER
		return ("%s%s, ground %.0f"):format(is.state, is.going and " going " .. is.going or "", Spring.GetGroundHeight(x, Z) - 200)
	end
	local function doors(when)
		say("%s: behind %s. ahead %s", when, door("outer"), door("inner"))
	end

	local units
	local function go(name, x)
		Spring.GiveOrderToUnit(units[name], CMD.MOVE, { x, 200, Z }, 0)
	end
	local function at(name)
		return (Spring.GetUnitPosition(units[name]))
	end

	-- What is waited for, one after another, with the most frames that each may take.
	local steps = {
		{ "the match has begun", 1, function() return true end, function()
			units = GG.CoilboxMission.units
			doors("at the start")
			go("first", 840)
			-- Past the doorway, and it is stopped in it. Units end their way a little before their goal.
			go("second", OUTER + 60)
		end },
		-- The first stops short of the pad.
		{ "the second stands in the doorway", 900, function()
			return math.abs(at("second") - OUTER) < 12
		end, function()
			Spring.GiveOrderToUnit(units.second, CMD.STOP, {}, 0)
			doors("before anyone is on the pad")
			go("first", PAD)
		end },
		{ "the door ahead has opened", 900, function()
			return door("inner") == "open, ground 0"
		end, function()
			go("first", 1400)
		end },
		{ "the first is in the last room", 900, function() return at("first") > INNER + 60 end, function()
			say("the mission saw it: through = %s", tostring(Spring.GetGameRulesParam("coilbox_mission_var_through")))
			doors("while the second is in the way")
			go("second", PAD)
		end },
		{ "the door behind has shut", 300, function() return door("outer") == "shut, ground 48" end, function()
			say("the second is %s", at("second") > OUTER + 20 and "past it" or "not past it")
			go("third", PAD)
		end },
		{ "the third had its time", 600, function(waited) return waited == 600 end, function()
			say("the third is %s", at("third") < OUTER - 10 and "still in the first room" or "past the shut door")
			doors("at the end")
			say("done")
			SendToUnsynced("coilbox_doors_done")
		end },
	}
	local step, waited = 1, 0

	function gadget:GameFrame(frame)
		if frame < 60 or not steps[step] then
			return
		end
		local name, most, isDone, act = unpack(steps[step])
		if isDone(waited) then
			say("%s", name)
			act()
			step, waited = step + 1, 0
		elseif waited >= most then
			say("gave up waiting until %s", name)
			doors("then")
			for unit in pairs(units) do
				say("%s is at %.0f with %d orders", unit, at(unit), Spring.GetUnitCommandCount(units[unit]))
			end
			step = #steps + 1
			SendToUnsynced("coilbox_doors_done")
		else
			waited = waited + 1
		end
	end
else
	local started = Spring.GetTimer()
	local done = false

	function gadget:Initialize()
		gadgetHandler:AddSyncAction("coilbox_doors_done", function()
			done = true
		end)
		Spring.SendCommands("setmaxspeed 100", "setminspeed 100")
	end

	function gadget:Update()
		if done == nil then
			return
		end
		local late = Spring.DiffTimers(Spring.GetTimer(), started) > MATCH_LIMIT
		if late then
			Spring.Echo("FIXTURE gave up at frame " .. Spring.GetGameFrame())
		end
		if late or done then
			done = nil
			Spring.SendCommands("quitforce")
		end
	end
end
