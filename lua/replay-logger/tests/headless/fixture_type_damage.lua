-- One unit type that hits another and is hit back, then kills it.
-- scripts/replay-logger-headless.sh plays this in a real engine and
-- check_fixture.lua reads what the logger made of it.
--
-- Each team gets one unit, far apart and holding fire, so nothing but this
-- gadget does damage. The damage is the engine's own Spring.AddUnitDamage,
-- naming the other unit as the attacker, which is what the engine hands
-- UnitDamaged and UnitDestroyed for a shot.

function gadget:GetInfo()
	return {
		name = "Coilbox logger fixture, unit type damage",
		desc = "One unit type hits and kills another",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 0,
		enabled = true,
	}
end

local CREATE_FRAME = 10
local HIT_FRAME = 60
local KILL_FRAME = 90
local END_FRAME = 150

-- Each well under any unit's health, so neither hit kills.
local HIT = 10
local HIT_BACK = 5
-- Far over any unit's health.
local KILL = 1000000

if gadgetHandler:IsSyncedCode() then
	local units = {}

	-- The first two unit types that walk, in id order, so a run does not depend
	-- on which units a version of the game has.
	local function walkers()
		local found = {}
		local id = 1
		while UnitDefs[id] and #found < 2 do
			local def = UnitDefs[id]
			if (def.speed or 0) > 0 and not def.canFly then
				found[#found + 1] = def.name
			end
			id = id + 1
		end
		return found[1], found[2]
	end

	local function create(name, x, z, team)
		local unitID = Spring.CreateUnit(name, x, Spring.GetGroundHeight(x, z), z, "south", team)
		-- So how the match goes does not depend on combat.
		Spring.GiveOrderToUnit(unitID, CMD.FIRE_STATE, { 0 }, 0)
		return unitID
	end

	function gadget:GameFrame(frame)
		if frame == CREATE_FRAME then
			local first, second = walkers()
			if not (first and second) then
				Spring.Echo("FIXTURE no two unit types walk")
				return
			end
			units[0] = create(first, Game.mapSizeX / 4, Game.mapSizeZ / 4, 0)
			units[1] = create(second, Game.mapSizeX * 3 / 4, Game.mapSizeZ * 3 / 4, 1)
			Spring.Echo("FIXTURE created " .. first .. " to kill " .. second)
		elseif frame == HIT_FRAME and units[1] then
			Spring.AddUnitDamage(units[1], HIT, 0, units[0])
			Spring.AddUnitDamage(units[0], HIT_BACK, 0, units[1])
		elseif frame == KILL_FRAME and units[1] then
			Spring.AddUnitDamage(units[1], KILL, 0, units[0])
		elseif frame == END_FRAME then
			Spring.Echo("FIXTURE done " .. frame)
			Spring.GameOver({ 0 })
		end
	end
else
	local started = Spring.GetTimer()

	-- Ends the engine a little after the match so that it writes its replay. A
	-- match that never starts is ended by the clock instead.
	function gadget:Update()
		if Spring.GetGameFrame() >= END_FRAME + 45 or Spring.DiffTimers(Spring.GetTimer(), started) > 300 then
			Spring.SendCommands("quitforce")
		end
	end
end
