-- A short scripted Zero-K fight for the Zero-K adapter's check (issue #5694).
--
-- Zero-K's own gadgets put units in the four states the adapter records, from
-- real weapons rather than from this file:
--
-- - Moderators slow a Minotaur, which sets its `slowState`.
-- - Pyros set a second Minotaur on fire, which sets its `on_fire`.
-- - Racketeers disarm a third, which sets its `disarmed`.
-- - An Iris cloaks the attackers, which sets its own `cloak_shield`.
--
-- The attackers then stop, so each state wears off, and the Iris is switched
-- off. The match ends at a fixed frame. Every 30th frame the gadget writes what
-- the engine holds of each parameter as `FIXTURE state` lines, so a test can
-- check the track against the engine's own report.

function gadget:GetInfo()
	return {
		name = "Coilbox Zero-K unit states fixture",
		desc = "Slows, burns, disarms and area cloaks units and ends the match",
		author = "coilbox",
		date = "2026",
		license = "MIT or GNU GPL, v2 or later",
		layer = 2000,
		enabled = true,
	}
end

local TEAM = 0
local TARGET_TEAM = 1
-- Each group of attackers, and the parameter its target shows.
-- Pyros stop early, as three of them burned a Minotaur to death before its
-- fire went out.
local GROUPS = {
	{ unit = "jumpskirm", count = 3, param = "slowState" },
	{ unit = "jumpraid", count = 3, param = "on_fire", stop = 150 },
	{ unit = "shieldarty", count = 3, param = "disarmed" },
}
local TARGET = "tankassault"
local CLOAKER = "cloakjammer"
-- Elmos between the attackers and their targets, inside every attacker's range,
-- and between one group and the next.
local GAP = 200
local SPACING = 300
local CREATE_FRAME = 30
local ATTACK_FRAME = 60
-- Long enough for each state to take hold, then long enough for each to wear
-- off: a Pyro's fire burns for 450 frames.
local STOP_FRAME = 900
local CLOAKER_OFF_FRAME = 1200
local DESTROY_FRAME = 1700
local END_FRAME = 1800
local REPORT_EVERY = 30

if gadgetHandler:IsSyncedCode() then
	local targets = {}
	local attackers = {}
	local cloakerID

	local function report(frame)
		for i, group in ipairs(GROUPS) do
			local id = targets[i]
			if id and Spring.ValidUnitID(id) then
				-- The brackets turn no value, for a parameter never set, into nil.
				Spring.Echo(string.format("FIXTURE state %d %s %d %s %s", frame, TARGET, id, group.param,
					tostring((Spring.GetUnitRulesParam(id, group.param)))))
			end
		end
		if cloakerID and Spring.ValidUnitID(cloakerID) then
			Spring.Echo(string.format("FIXTURE state %d %s %d cloak_shield %s", frame, CLOAKER, cloakerID,
				tostring((Spring.GetUnitRulesParam(cloakerID, "cloak_shield")))))
		end
	end

	local function stop(ids)
		for _, id in ipairs(ids) do
			if Spring.ValidUnitID(id) then
				Spring.GiveOrderToUnit(id, CMD.FIRE_STATE, { 0 }, 0)
				Spring.GiveOrderToUnit(id, CMD.STOP, {}, 0)
			end
		end
	end

	function gadget:GameFrame(frame)
		for i, group in ipairs(GROUPS) do
			if frame == group.stop and attackers[i] then
				stop(attackers[i])
				Spring.Echo("FIXTURE stopped the " .. group.unit .. " group at frame " .. frame)
			end
		end
		if frame == CREATE_FRAME then
			local x = 16 * math.floor(Game.mapSizeX / 32)
			local z = 16 * math.floor(Game.mapSizeZ / 32) - SPACING
			-- Upkeep for the Iris, whatever the start gave the team.
			Spring.SetTeamResource(TEAM, "es", 100000)
			Spring.SetTeamResource(TEAM, "e", 100000)
			for i, group in ipairs(GROUPS) do
				local gz = z + (i - 1) * SPACING
				local targetID = Spring.CreateUnit(TARGET, x + GAP, Spring.GetGroundHeight(x + GAP, gz), gz, "west", TARGET_TEAM)
				-- Hold fire, so the targets do not kill their attackers.
				Spring.GiveOrderToUnit(targetID, CMD.FIRE_STATE, { 0 }, 0)
				targets[i] = targetID
				attackers[i] = {}
				for n = 1, group.count do
					local az = gz + (n - 2) * 40
					attackers[i][n] = Spring.CreateUnit(group.unit, x, Spring.GetGroundHeight(x, az), az, "east", TEAM)
				end
			end
			cloakerID = Spring.CreateUnit(CLOAKER, x - 60, Spring.GetGroundHeight(x - 60, z + SPACING), z + SPACING, "east", TEAM)
			Spring.Echo(string.format("FIXTURE created %d targets and the Iris %s", #targets, tostring(cloakerID)))
		elseif frame == ATTACK_FRAME then
			for i, group in ipairs(attackers) do
				for _, id in ipairs(group) do
					Spring.GiveOrderToUnit(id, CMD.ATTACK, { targets[i] }, 0)
				end
			end
		elseif frame == STOP_FRAME then
			for _, group in ipairs(attackers) do
				stop(group)
			end
			Spring.Echo("FIXTURE stopped at frame " .. frame)
		elseif frame == CLOAKER_OFF_FRAME and cloakerID then
			-- Zero-K's own command for the area cloak, which sets
			-- cloak_shield to 0. The Iris has no on and off switch.
			Spring.GiveOrderToUnit(cloakerID, Spring.Utilities.CMD.CLOAK_SHIELD, { 0 }, 0)
			Spring.Echo("FIXTURE switched the Iris off at frame " .. frame)
		elseif frame == DESTROY_FRAME and targets[1] and Spring.ValidUnitID(targets[1]) then
			-- The replay analysis expects a match in which something dies.
			Spring.DestroyUnit(targets[1], false, false)
			Spring.Echo("FIXTURE destroyed " .. tostring(targets[1]) .. " at frame " .. frame)
		end

		if frame > CREATE_FRAME and frame % REPORT_EVERY == 0 then
			report(frame)
		end

		if frame == END_FRAME then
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
