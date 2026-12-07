-- The fixture match for scripts/rewind-headless.sh.
--
-- It plays on top of the base game's own start, so the two commanders and the
-- map's features are whatever the game and the map make of them. On top of that
-- it creates one unit of its own at a fixed place, orders it to a fixed place,
-- destroys a second one of its own, and ends the match at a fixed frame. Before
-- the second one is destroyed it is cloaked, then stunned, then carried by the
-- first, one after another (issue #5627). It also creates a shield generator,
-- whose charge it lowers to half, and an air scout, whose stockpile it gives
-- one shot (issue #5676). It sets a made-up unit rules parameter on the shield
-- generator and changes it twice, which the fixture game's own adapter names
-- (issue #5628). Team 0 has a radar post whose radar reaches the shield
-- generator, which stands out of team 0's sight (issue #5753). Every
-- number the script asserts about the first unit comes from the engine's own
-- report in this file, and none from the track under test.
--
-- The unit reports its position as `FIXTURE unit` lines, one for every 30th
-- frame. The script reads them back out of the engine's log.

function gadget:GetInfo()
	return {
		name = "Coilbox rewind fixture match",
		desc = "Creates one moving unit and ends the match at a fixed frame",
		author = "coilbox",
		date = "2026",
		license = "MIT or GNU GPL, v2 or later",
		layer = 2000,
		enabled = true,
	}
end

local UNIT = "fedak"
local TEAM = 0
local VICTIM_TEAM = 1
-- How far south of the moving unit the other team's unit starts, in elmos.
local VICTIM_OFFSET = 160
-- A unit with a shield and a unit whose weapon stockpiles. They are the other
-- team's, because the check of the moving unit's position takes the first of
-- team 0's units in the track. Team 0's radar post is made after the moving
-- unit, so it is not the first.
local SHIELD_UNIT = "smallshieldgenerator"
local STOCKPILE_UNIT = "airscoutxl"
-- How far west of the centre they stand, in elmos, clear of the moving unit's
-- path east and outside the shield's 250 elmo radius from it. The shield
-- generator stands further west, beyond the moving unit's 800 elmo sight.
local WEST = 320
local SHIELD_WEST = 1000
-- Team 0's radar post. No Splinter Faction unit has radar, so the fixture gives
-- one to a unit of a type already in the match. A shield generator switches
-- itself on when built, which the engine needs before a unit's radar works.
-- It stands north of the other team's units and has no sight of its own.
local RADAR_UNIT = "smallshieldgenerator"
local RADAR_NORTH = 320
local RADAR_RADIUS = 2000
-- The frames at which the fixture reports team 0's sight of the shield
-- generator. The recorder samples both.
local RADAR_REPORT_FRAMES = { [90] = true, [330] = true }
-- Frames. The order is given long after every start gadget has finished, and
-- the unit has stopped moving well before the match ends.
local CREATE_FRAME = 10
local ORDER_FRAME = 40
local DESTROY_FRAME = 300
-- When the second unit is cloaked, stunned and carried, and when each ends.
-- It is carried only after the first unit's last checked position, at frame
-- 270, so that carrying it cannot move the first unit before then.
local CLOAK_FRAME, DECLOAK_FRAME = 60, 120
local STUN_FRAME, UNSTUN_FRAME = 150, 200
local CARRY_FRAME, DROP_FRAME = 275, 295
-- When the shield's charge is lowered and the stockpile filled.
local SHIELD_FRAME, STOCKPILE_FRAME = 60, 60
-- The shield's charge after it is lowered, as a fraction of its full power.
local SHIELD_FRACTION = 0.5
-- The made-up unit rules parameter, and the frame and value of each time it is
-- set. Every frame is one the recorder samples on.
local PARAM = "coilboxFixtureHeat"
local PARAM_STEPS = { { 60, 1 }, { 120, 2.5 }, { 180, 0 } }
local END_FRAME = 360
local REPORT_EVERY = 30
-- How far east of the map's centre the unit is sent, in elmos.
local DISTANCE = 320

if gadgetHandler:IsSyncedCode() then
	local unitID, victimID, shieldID, stockpileID, radarID
	local start = {}

	function gadget:GameFrame(frame)
		if frame == CREATE_FRAME then
			-- The centre of the map, on the grid the engine builds on.
			start.x = 16 * math.floor(Game.mapSizeX / 32)
			start.z = 16 * math.floor(Game.mapSizeZ / 32)
			start.y = Spring.GetGroundHeight(start.x, start.z)
			unitID = Spring.CreateUnit(UNIT, start.x, start.y, start.z, "east", TEAM)
			-- A unit of the other team, to be destroyed. The replay analysis
			-- run expects a match in which something dies.
			victimID = Spring.CreateUnit(UNIT, start.x, start.y, start.z + VICTIM_OFFSET, "east", VICTIM_TEAM)
			-- Hold fire, so that how the match goes does not depend on combat.
			Spring.GiveOrderToUnit(unitID, CMD.FIRE_STATE, { 0 }, 0)
			Spring.GiveOrderToUnit(victimID, CMD.FIRE_STATE, { 0 }, 0)
			Spring.Echo(string.format("FIXTURE created %s as %s and %s", UNIT, tostring(unitID), tostring(victimID)))
			shieldID = Spring.CreateUnit(SHIELD_UNIT, start.x - SHIELD_WEST, start.y, start.z, "east", VICTIM_TEAM)
			radarID = Spring.CreateUnit(RADAR_UNIT, start.x - WEST, start.y, start.z - RADAR_NORTH, "east", TEAM)
			if radarID then
				local radius = Spring.SetUnitSensorRadius(radarID, "radar", RADAR_RADIUS)
				Spring.Echo(string.format("FIXTURE radar post %s with radius %d", tostring(radarID), radius))
			end
			stockpileID = Spring.CreateUnit(STOCKPILE_UNIT, start.x - WEST, start.y, start.z + VICTIM_OFFSET, "east", VICTIM_TEAM)
			Spring.GiveOrderToUnit(stockpileID, CMD.FIRE_STATE, { 0 }, 0)
		elseif frame == ORDER_FRAME and unitID then
			Spring.GiveOrderToUnit(unitID, CMD.MOVE, { start.x + DISTANCE, start.y, start.z }, 0)
		end

		if victimID then
			if frame == CLOAK_FRAME then
				-- Splinter Faction's decloak ruleset charges a cloaked unit
				-- energy unless an area cloaker covers it, and says so with this
				-- parameter. Without it the team's economy would change.
				Spring.SetUnitRulesParam(victimID, "areacloaked", 1)
				Spring.SetUnitCloak(victimID, true)
				Spring.Echo("FIXTURE cloaked " .. tostring(victimID) .. " at frame " .. frame)
			elseif frame == DECLOAK_FRAME then
				Spring.SetUnitCloak(victimID, false)
				Spring.SetUnitRulesParam(victimID, "areacloaked", 0)
			elseif frame == STUN_FRAME then
				-- Paralysis above its maximum health stuns it whatever the game
				-- measures paralysis against.
				local _, maxHealth = Spring.GetUnitHealth(victimID)
				Spring.SetUnitHealth(victimID, { paralyze = 10 * maxHealth })
				Spring.Echo("FIXTURE stunned " .. tostring(victimID) .. " at frame " .. frame)
			elseif frame == UNSTUN_FRAME then
				Spring.SetUnitHealth(victimID, { paralyze = -1 })
			elseif frame == CARRY_FRAME and unitID then
				-- The first unit is no transport, so the engine attaches it by
				-- force. Piece 1 is the model's root.
				Spring.UnitAttach(unitID, victimID, 1)
				Spring.Echo("FIXTURE carried " .. tostring(victimID) .. " at frame " .. frame)
			elseif frame == DROP_FRAME then
				Spring.UnitDetach(victimID)
			end
		end

		if frame == SHIELD_FRAME and shieldID then
			-- Sets the charge as a hit would leave it. The shield then
			-- regenerates 25 power a second towards its full 1200, so it is
			-- still below full when the match ends.
			local power = WeaponDefs[UnitDefs[Spring.GetUnitDefID(shieldID)].shieldWeaponDef].shieldPower
			Spring.SetUnitShieldState(shieldID, true, power * SHIELD_FRACTION)
			local _, charge = Spring.GetUnitShieldState(shieldID)
			Spring.Echo(string.format("FIXTURE shield %s at %.1f of %.1f at frame %d", tostring(shieldID), charge, power, frame))
		end
		for _, step in ipairs(PARAM_STEPS) do
			if frame == step[1] and shieldID then
				Spring.SetUnitRulesParam(shieldID, PARAM, step[2])
				Spring.Echo(string.format("FIXTURE param %s %s %g at frame %d", tostring(shieldID), PARAM, step[2], frame))
			end
		end
		if frame == STOCKPILE_FRAME and stockpileID then
			Spring.SetUnitStockpile(stockpileID, 1)
			-- Nothing when the unit has no weapon that stockpiles.
			local shots = Spring.GetUnitStockpile(stockpileID)
			if shots then
				Spring.Echo(string.format("FIXTURE stockpile %s holds %d at frame %d", tostring(stockpileID), shots, frame))
			end
		end

		-- The engine's own report of whether team 0 has the shield generator in
		-- line of sight and on radar.
		if RADAR_REPORT_FRAMES[frame] and shieldID then
			local state = Spring.GetUnitLosState(shieldID, Spring.GetUnitAllyTeam(radarID or unitID)) or {}
			Spring.Echo(string.format(
				"FIXTURE sight of %s at frame %d los %s radar %s",
				tostring(shieldID), frame, tostring(state.los == true), tostring(state.radar == true)
			))
		end

		if frame == DESTROY_FRAME and victimID then
			Spring.DestroyUnit(victimID, false, false)
			Spring.Echo("FIXTURE destroyed " .. tostring(victimID) .. " at frame " .. frame)
		end

		if unitID and Spring.ValidUnitID(unitID) and frame % REPORT_EVERY == 0 then
			local x, y, z = Spring.GetUnitPosition(unitID)
			Spring.Echo(string.format("FIXTURE unit %d %s %d %.3f %.3f %.3f", frame, UNIT, TEAM, x, y, z))
		end

		if frame == END_FRAME then
			Spring.Echo("FIXTURE done " .. frame)
			Spring.GameOver({ 0 })
		end
	end
else
	local started = Spring.GetTimer()

	-- Ends the engine a little after the match so that it writes its replay. A
	-- match that never starts is ended by the clock instead, so a broken game
	-- cannot hang the script.
	function gadget:Update()
		if Spring.GetGameFrame() >= END_FRAME + 45 or Spring.DiffTimers(Spring.GetTimer(), started) > 300 then
			Spring.SendCommands("quitforce")
		end
	end
end
