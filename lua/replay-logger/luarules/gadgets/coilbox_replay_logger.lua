-- Coilbox replay logger: records what happened in a replay as it plays back.
--
-- Coilbox generates a game that depends on the game a replay was recorded on,
-- puts this one file in it, points a scratch copy of the replay at that game and
-- plays it headless. Change it in the coilbox repository under
-- lua/replay-logger/. Nothing installs it into a game anybody plays.
--
-- The one rule: this gadget never changes the simulation. A replay is a stream
-- of orders, so the match is simulated again, and anything that perturbs it
-- produces a record of a game nobody played. The synced half calls only
-- functions that read, draws no random numbers, and hands each finished line to
-- the unsynced half, which is the only half allowed to open a file. Coilbox
-- compares the game over line with the replay's own trailer after every run and
-- throws the run away when they disagree.
--
-- The output is one JSON object per line, flushed as it is written, so a run
-- that is interrupted leaves a file that reads up to the line where it stopped.
-- Every line has a "kind". A reader skips a kind it does not know and ignores a
-- field it does not know, which is what lets a later version add both.
--
--   header               format, game, gameVersion, gameShortName, map,
--                        engine, mapSizeX, mapSizeZ, gaiaTeam, positionFrames,
--                        unitDefs, damageFrames, gridWidth, gridHeight
--   unit_def             id, name, humanName, iconType, metalCost, energyCost, mobile,
--                        builder, builds, armed, and the numbers under
--                        DEF_NUMBERS and DEF_PARAMS
--   game_start           frame
--   unit_created         frame, unit, def, team, x, y, z, startUnit, builder
--   unit_finished        frame, unit, def, team, x, y, z, startUnit
--   unit_destroyed       frame, unit, def, team, x, y, z, startUnit, attacker,
--                        attackerDef, attackerTeam, weapon
--   unit_given           frame, unit, def, team, x, y, z, startUnit, from,
--                        captured
--   resource_transfer    frame, team, from, resource, amount
--   start_unit_position  frame, unit, team, x, z
--   start_unit_replaced  frame, unit, by, team, x, z
--   damage               frame, team, target, at, origin, off
--   unit_damage          frame, unit, def, team, dealt, taken
--   unit_type_damage     frame, pairs
--   game_over            frame, winners, teams, dying
--
-- The game over line is the last one. The engine is told to quit as soon as it
-- is on disk.
--
-- "def" is a unit def id as this run's engine numbered them. "builder" and the
-- four attacker fields are left out when the engine names none. Each entry of
-- "teams" is that team's last statistics sample as Spring.GetTeamStatsHistory
-- reports it, plus "samples", the number of samples the team has.
--
-- "dying" lists the units with a unit_destroyed line that the engine still
-- held when the game ended, in id order. The engine counts a unit in its
-- team's unitsDied only when it removes the unit, after any death animation,
-- so these units have a line but are not in the totals.
--
-- "startUnit" is true on a unit its team started with, and left out on every
-- other unit. The engine has no idea of a commander: UnitDefs.isCommander
-- always answers false, the engine spawns nothing, and the start unit a side
-- declares is a name the game is free to ignore. So this is the one thing the
-- engine can say whatever the game: a unit created for a team other than Gaia,
-- by no builder, on the frame that team's first unit was created. A team whose
-- first unit was given to it has none.
--
-- "start_unit_replaced" says a start unit was swapped for another unit, which
-- is how some games upgrade one: their Lua creates the new unit and destroys
-- the old. The engine reports that as one unit created and another destroyed
-- and ties the two together nowhere, so this is the rule, and it names no game
-- and no unit. "unit" was a start unit that a Lua script destroyed, with no
-- attacker (the engine gives weapon id -21 for Spring.DestroyUnit). "by" is a
-- unit created for the same team, by no builder, in the old one's place as it
-- was created, on the same frame or the one before. In its place means exactly
-- the same x and z. For a building, which a game snaps to the build grid, it
-- means no further on each axis than half the new building's footprint or one
-- build square, whichever is less. When two units could each be the successor,
-- it is the one made by the gadget that destroyed the old unit, if only one
-- was, and otherwise nothing is written.
-- From then on "by" is a start unit: its later lines carry "startUnit" and its
-- positions are written. "x" and "z" are where "by" was when the line was
-- written.
--
-- "unit_given" is written once a unit has changed team, for a gift and a
-- capture alike. "team" is the team it now belongs to and "from" the one it
-- left. "captured" is true when the engine counted it as a capture, and left
-- out for a gift.
--
-- "resource_transfer" is metal or energy one team handed another: a player's
-- share, an AI's share, a team giving everything away, or what a game's Lua
-- sent instead of a share it refused. "team" is the team that received it and
-- "from" the one that gave it. "resource" is "metal" or "energy". "amount" is
-- what moved, to a tenth. "frame" is when it was asked for, or for what a
-- game sent itself, the frame before the one it was seen in. The engine's own
-- sharing of a full store among allies is never written. What a game sent
-- itself is written only when, in that stretch, one team sent that resource
-- and one other team received it.
--
-- "unit_def" is one of the engine's unit definitions, one line for each, in id
-- order, straight after the header. Every "def" on a later line is an "id"
-- here, so the log names its own units and needs no installed game to be read.
-- The header's "unitDefs" is how many there are, so a reader can tell a whole
-- list from one a stopped run cut short.
-- It is the engine's own list for this match, with the match's mod options and
-- map applied. The unsynced half writes it, from a table that only reads.
-- "name" is the definition's key. "humanName" is left out when the definition
-- gives none. "iconType" is the name of the map icon the engine draws the unit
-- with in this match, which a mod option or a game's tweak can change from what
-- the game's own files say. The engine gives "default" to a unit that names no
-- type. "mobile", "builder", "builds" (it has a build menu) and "armed"
-- (it has a weapon) are left out when false, and a number other than a cost is
-- left out when zero. "incomeEnergy", "incomeMetal" and "metalExtractorMult"
-- are the customParams income_energy, income_metal and metal_extractor_mult,
-- which a game declares when its own Lua pays the income, as Zero-K does. Each
-- is left out when the definition has no such number.
--
-- "start_unit_position" is where a living start unit was, every
-- "positionFrames" frames, left out when it has not moved since the last
-- position written for it. Its created line is the first position and its
-- destroyed line the last.
--
-- "damage" is the damage one team's units did to another's in one stretch of
-- "damageFrames" frames, added up on a grid of "gridWidth" by "gridHeight"
-- cells over the map. "frame" is the stretch's first frame. "team" is the
-- attacker's team, left out for damage with no attacker, and "target" the team
-- of the units hit. A team that hit its own units has a line with both the
-- same. "at" is where the units hit stood and "origin" where the attackers
-- stood, each a flat list of a cell and then the damage in it, the cell being
-- its row times "gridWidth" plus its column, from the north west corner.
-- "origin" is left out when there was no attacker. "off" is damage to a unit
-- that stood off the map, left out when there was none.
-- Damage is what the engine hands UnitDamaged, less whatever went past the
-- unit's last health, so a hit far larger than its target counts for what the
-- target had left. Paralysis and healing are not counted.
--
-- "unit_damage" is what one unit dealt and took while "team" held it. It is
-- written once the unit is dead, when it changes team, and at game over for
-- every unit still alive, and only for a unit with something to say. A unit can
-- have several: one for each team that held it, and another for an explosion
-- that lands after its first. "dealt" and "taken" are left out when nothing.
-- Each hit counts for at most the target's maximum health, whatever it had
-- left, so a weapon that overkills is not credited with its whole damage.
-- "taken" holds every hit. "dealt" leaves out a hit on the unit itself or on an
-- ally, and a hit with no attacker: water, or a shot that lands after the unit
-- that fired it has been removed. Paralysis and healing are not counted.
--
-- "unit_type_damage" is what each unit type of each team did to each unit type
-- of each other team over the whole match. It is written once, at game over,
-- before the last damage lines and the game over line. "pairs" is a flat list of six numbers for each
-- pair that did any damage or made any kill: the attacker's team and def, the
-- victim's team and def, the damage dealt and the number of kills. The pairs
-- are in order of those four ids. A hit counts by the rule "dealt" follows,
-- under the def and team its unit_damage line has, so for each team the damage
-- here adds up to the "dealt" of its unit_damage lines. A kill counts by the
-- same rule: a unit destroyed with an attacker that is not itself or an ally.

-- Raised when a line gains or loses a field a reader depends on. Adding a kind
-- or an optional field does not raise it.
local FORMAT_VERSION = 1

local MESSAGE = "coilbox_replay_log"

-- Relative to the engine's write directory, which is the only place Lua may
-- open a file for writing.
local LOG_FILE = "coilbox-replay-events.jsonl"

local LOG_SECTION = "coilbox-replay-logger"

-- How many frames lie between two positions of a start unit. A path is drawn on
-- a map at the grain of the heat field, 256 cells on the map's longer side, so
-- two positions in a row should be no more than a few cells apart. The fastest
-- of three games' start units is Splinter Faction's commander, at 2 elmos a
-- frame (maxvelocity = 2). Metal Factions' is 1.57 and Beyond All Reason's
-- 1.25. The smaller of the two maps measured is Comet Catcher Prime, 8192 elmos
-- on its longer side, so 32 elmos a cell. Sixty frames is 120 elmos at 2 a
-- frame, which is 3.75 cells there. Gex's 150 frames would be 9.4. The largest
-- step measured over sixty frames was 94.2 elmos, a Metal Factions commander
-- at its full 1.57.
local POSITION_FRAMES = 60

-- How many frames after its successor was created a start unit may still be
-- destroyed and count as replaced by it. Metal Factions creates the new unit
-- and destroys the old one in the same call, so none. Splinter Faction
-- destroys the old one from GameFrame on the next frame, "to prevent upgraded
-- last-commanders inadvertently finishing the game", so one.
local SUCCESSOR_FRAMES = 1

-- The weapon id the engine reports for a unit Spring.DestroyUnit removed:
-- minus CSolidObject::DAMAGE_KILLED_LUA in rts/Sim/Objects/SolidObject.h.
local KILLED_BY_SCRIPT = -21

-- How many frames of damage one "damage" line adds up. The engine takes a
-- statistics sample every 15 seconds (TeamStatistics::statsPeriod), which is
-- what a replay's own totals are spaced at, and four of them are the minute
-- coilbox bins a map's picture by.
local DAMAGE_FRAMES = 450

-- Cells along the map's longer side. The grid is the one buildHeatField in
-- src/lib/heatField.ts makes for the same map, so a cell here is a cell there.
local GRID_RESOLUTION = 256

local function gridSide(world, longest)
	return math.max(1, math.floor(GRID_RESOLUTION * world / longest + 0.5))
end

local MAP_X = Game.mapSizeX or 0
local MAP_Z = Game.mapSizeZ or 0
local GRID_WIDTH = MAP_X > 0 and MAP_Z > 0 and gridSide(MAP_X, math.max(MAP_X, MAP_Z)) or 0
local GRID_HEIGHT = MAP_X > 0 and MAP_Z > 0 and gridSide(MAP_Z, math.max(MAP_X, MAP_Z)) or 0

function gadget:GetInfo()
	return {
		name = "Coilbox replay logger",
		desc = "Records unit events and the final totals of a replay to a file",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		-- Late, so a position is read after the game's own gadgets have had
		-- their turn at the same event.
		layer = 2000,
		enabled = true,
	}
end

--------------------------------------------------------------------------------
-- JSON, for the handful of shapes a line has.
--------------------------------------------------------------------------------

local ESCAPES = {
	['"'] = '\\"',
	["\\"] = "\\\\",
	["\n"] = "\\n",
	["\r"] = "\\r",
	["\t"] = "\\t",
}

local function quote(text)
	local escaped = tostring(text):gsub('[%c"\\]', function(char)
		return ESCAPES[char] or string.format("\\u%04x", char:byte())
	end)
	return '"' .. escaped .. '"'
end

-- The engine's totals are 32 bit floats and coilbox compares them with the
-- replay's own for equality, so a number has to read back as the same float.
-- The engine's string.format is its own and writes a fixed number of decimals
-- whatever letter it is given, fifteen at most. Fifteen decimals read back
-- exactly for any float larger than a few hundred millionths, and a total is
-- either nothing or far larger than that.
local function number(value)
	if value ~= value or value == math.huge or value == -math.huge then
		return "null"
	end
	if value == math.floor(value) and value > -1e15 and value < 1e15 then
		return string.format("%.0f", value)
	end
	return string.format("%.15f", value)
end

-- A tenth of an elmo is far finer than anything drawn on a map, and it keeps a
-- line short.
local function coordinate(value)
	return string.format("%.1f", value)
end

if gadgetHandler:IsSyncedCode() then
	----------------------------------------------------------------------------
	-- Synced: reads the simulation and never writes to it.
	----------------------------------------------------------------------------

	local GetGameFrame = Spring.GetGameFrame
	local GetUnitPosition = Spring.GetUnitPosition
	local GetUnitHealth = Spring.GetUnitHealth
	local GetTeamUnitStats = Spring.GetTeamUnitStats
	local AreTeamsAllied = Spring.AreTeamsAllied
	local GetUnitBuildFacing = Spring.GetUnitBuildFacing
	local GetUnitIsDead = Spring.GetUnitIsDead
	local GetTeamResources = Spring.GetTeamResources
	local GetTeamResourceStats = Spring.GetTeamResourceStats
	local GetTeamList = Spring.GetTeamList
	local floor = math.floor
	local abs = math.abs
	local min = math.min

	local GAIA = Spring.GetGaiaTeamID()

	-- A footprint is counted in squares of this many elmos.
	local SQUARE_SIZE = Game.squareSize
	-- One square of the build grid. Engines from before April 2023 do not report
	-- it, and it was already 16 there (BUILD_SQUARE_SIZE in GlobalConstants.h).
	local BUILD_SQUARE_SIZE = Game.buildSquareSize or 16

	-- This gadget's own environment, which is not the one being looked for below.
	local OWN_ENVIRONMENT = getfenv(1)

	-- Everything below is this gadget's own bookkeeping, held in Lua and never
	-- handed to the engine.

	-- team -> the frame its first unit was created on, or false for a team whose
	-- first unit was given to it.
	local firstFrame = {}
	-- Living start units: unit -> the team it belongs to now.
	local startTeam = {}
	-- The same units in the order they were created, so positions are written in
	-- an order that does not depend on how a table happens to be laid out.
	local startUnits = {}
	-- unit -> the last position written for it, as it was written.
	local lastPlace = {}
	-- team -> how many captures the engine had counted for it when last asked.
	local captures = {}
	-- A living start unit -> the units that could be its successor, in the order
	-- they were created, each as { unit, frame, by }. "by" is the gadget that
	-- created it, as callingGadget answers.
	local successors = {}
	-- The other way round: a unit that could be a successor -> the start unit.
	local successorOf = {}
	-- Start units a script destroyed on "vacatedFrame" with no successor yet,
	-- for a game that destroys the old unit before it creates the new one. Each
	-- is { unit, team, x, z }, or false once it has been replaced.
	local vacated = {}
	local vacatedFrame = -1

	local function send(line)
		SendToUnsynced(MESSAGE, line)
	end

	local function unitLine(kind, unitID, unitDefID, unitTeam)
		local x, y, z = GetUnitPosition(unitID)
		local line = '{"kind":"' .. kind .. '","frame":' .. number(GetGameFrame())
			.. ',"unit":' .. number(unitID)
			.. ',"def":' .. number(unitDefID)
			.. ',"team":' .. number(unitTeam)
			.. ',"x":' .. coordinate(x or 0)
			.. ',"y":' .. coordinate(y or 0)
			.. ',"z":' .. coordinate(z or 0)
		if startTeam[unitID] then
			line = line .. ',"startUnit":true'
		end
		return line
	end

	local function place(unitID)
		local x, _, z = GetUnitPosition(unitID)
		if not x then
			return nil
		end
		return '"x":' .. coordinate(x) .. ',"z":' .. coordinate(z)
	end

	-- Damage to a tenth, as a whole number when it is one.
	local function amount(value)
		local text = string.format("%.1f", value)
		if text:sub(-2) == ".0" then
			return text:sub(1, -3)
		end
		return text
	end

	----------------------------------------------------------------------------
	-- What each unit dealt and took.
	----------------------------------------------------------------------------

	-- The engine calls UnitDestroyed before it sets off the unit's death
	-- explosion, and names the dying unit as that explosion's attacker. The
	-- blast can land frames later (CGameHelper's waitingDamages). So a dead
	-- unit's line waits for the next frame, and a hit after that starts another.

	-- unit -> what is being added up for it and has not been written.
	local tallies = {}
	-- Every tally in the order it was started, so game over writes them in an
	-- order that does not depend on how a table happens to be laid out.
	local tallied = {}
	-- Tallies of dead units, to be written on the next frame.
	local dying = {}
	-- Units the engine has destroyed, until it hands out the id again.
	local dead = {}
	-- The same units in the order they died, so game over can walk them.
	local deadInOrder = {}

	local function tallyOf(unitID, unitDefID, unitTeam)
		local tally = tallies[unitID]
		if not tally then
			tally = { unit = unitID, def = unitDefID, team = unitTeam, dealt = 0, taken = 0 }
			tallies[unitID] = tally
			tallied[#tallied + 1] = tally
			if dead[unitID] then
				dying[#dying + 1] = tally
			end
		end
		return tally
	end

	local function writeTally(tally)
		if tally.written then
			return
		end
		tally.written = true
		if tallies[tally.unit] == tally then
			tallies[tally.unit] = nil
		end
		local line = '{"kind":"unit_damage","frame":' .. number(GetGameFrame())
			.. ',"unit":' .. number(tally.unit)
			.. ',"def":' .. number(tally.def)
			.. ',"team":' .. number(tally.team)
		if tally.dealt > 0 then
			line = line .. ',"dealt":' .. amount(tally.dealt)
		end
		if tally.taken > 0 then
			line = line .. ',"taken":' .. amount(tally.taken)
		end
		send(line .. "}")
	end

	local function writeHeld(unitID)
		local tally = tallies[unitID]
		if tally then
			writeTally(tally)
		end
	end

	-- What each unit type did to each other one: "team def team def" -> the
	-- pair, { team, def, targetTeam, targetDef, damage, kills, carry }. One
	-- pair adds up far more hits than one unit does, and a Lua number in the
	-- engine is a 32 bit float, so the damage is a compensated sum and "carry"
	-- is what the last addition lost.
	local typePairs = {}
	local pairList = {}

	local function pairOf(team, def, targetTeam, targetDef)
		local key = team .. " " .. def .. " " .. targetTeam .. " " .. targetDef
		local pair = typePairs[key]
		if not pair then
			pair = { team, def, targetTeam, targetDef, 0, 0, 0 }
			typePairs[key] = pair
			pairList[#pairList + 1] = pair
		end
		return pair
	end

	-- A hit or a kill that counts as dealt: one with an attacker that is
	-- neither the unit itself nor on its team or an allied one.
	local function byEnemy(unitID, unitTeam, attackerID, attackerTeam)
		return attackerID and attackerID ~= unitID and attackerTeam and attackerTeam ~= unitTeam
			and not AreTeamsAllied(attackerTeam, unitTeam)
	end

	local function recordHit(unitID, unitDefID, unitTeam, damage, attackerID, attackerDefID, attackerTeam)
		local target = tallyOf(unitID, unitDefID, unitTeam)
		target.taken = target.taken + damage
		if byEnemy(unitID, unitTeam, attackerID, attackerTeam) then
			local attacker = tallyOf(attackerID, attackerDefID, attackerTeam)
			attacker.dealt = attacker.dealt + damage
			local pair = pairOf(attacker.team, attacker.def, target.team, target.def)
			local add = damage - pair[7]
			local total = pair[5] + add
			pair[7] = (total - pair[5]) - add
			pair[5] = total
		end
	end

	local function writeTypeDamage()
		table.sort(pairList, function(a, b)
			for index = 1, 4 do
				if a[index] ~= b[index] then
					return a[index] < b[index]
				end
			end
			return false
		end)
		local parts = {}
		for index, pair in ipairs(pairList) do
			parts[index] = number(pair[1]) .. "," .. number(pair[2]) .. "," .. number(pair[3])
				.. "," .. number(pair[4]) .. "," .. amount(pair[5]) .. "," .. number(pair[6])
		end
		send('{"kind":"unit_type_damage","frame":' .. number(GetGameFrame())
			.. ',"pairs":[' .. table.concat(parts, ",") .. "]}")
	end

	function gadget:GameStart()
		send('{"kind":"game_start","frame":' .. number(GetGameFrame()) .. "}")
	end

	local function track(unitID, unitTeam)
		startTeam[unitID] = unitTeam
		startUnits[#startUnits + 1] = unitID
		lastPlace[unitID] = place(unitID)
	end

	-- "by" takes over from the start unit "unitID".
	local function replace(unitID, by, unitTeam, frame)
		track(by, unitTeam)
		local line = '{"kind":"start_unit_replaced","frame":' .. number(frame)
			.. ',"unit":' .. number(unitID)
			.. ',"by":' .. number(by)
			.. ',"team":' .. number(unitTeam)
		if lastPlace[by] then
			line = line .. "," .. lastPlace[by]
		end
		send(line .. "}")
	end

	-- How far from a start unit's place a new unit may stand on each axis and
	-- still be in that place. Unit morph code that snaps a new building to the
	-- grid moves it less than a build square, and by no more than half a square
	-- when the building's footprint is an odd number of build squares across,
	-- which half its footprint allows for at the smallest size. A unit that is
	-- not a building is not snapped, so it has to be exactly there.
	local function reach(unitID, unitDefID)
		local def = UnitDefs[unitDefID]
		if not (def and def.isBuilding) then
			return 0, 0
		end
		local xsize, zsize = def.xsize, def.zsize
		-- CUnit::PreInit turns a footprint with the unit's facing the same way.
		if (GetUnitBuildFacing(unitID) or 0) % 2 == 1 then
			xsize, zsize = zsize, xsize
		end
		return min(xsize * SQUARE_SIZE / 2, BUILD_SQUARE_SIZE), min(zsize * SQUARE_SIZE / 2, BUILD_SQUARE_SIZE)
	end

	-- The gadget whose code is running, which is what called the engine's
	-- CreateUnit or DestroyUnit when this is reached from a call-in they make. The
	-- engine runs both call-ins on the caller's Lua stack (CUnit::PostInit and
	-- CUnit::ForcedKillUnit), and a gadget handler gives each gadget an
	-- environment of its own, whose "gadget" is itself. The first such
	-- environment up the stack that is not this gadget's is the one. Nothing is
	-- changed by asking, so a replay plays the same. nil means no gadget, such as
	-- a unit a unit script made from a thread of its own.
	local function callingGadget()
		local level = 1
		while true do
			local ok, environment = pcall(getfenv, level)
			if ok then
				if environment ~= OWN_ENVIRONMENT and environment.gadget == environment then
					return environment
				end
			elseif string.find(environment, "invalid level", 1, true) then
				return nil
			end
			-- Any other refusal is a level lost to a tail call, with more above it.
			level = level + 1
		end
	end

	-- A unit made by no builder may be standing in for a start unit of its
	-- team. Either the start unit is still there, in the same place, and this
	-- is remembered until a script destroys it. Or a script destroyed it
	-- earlier on this frame in this place, and this takes over now.
	local function claim(unitID, unitDefID, unitTeam, frame)
		local x, _, z = GetUnitPosition(unitID)
		if not x then
			return
		end
		local reachX, reachZ = reach(unitID, unitDefID)

		local old, matches = nil, 0
		for index = 1, #startUnits do
			local startUnit = startUnits[index]
			if startTeam[startUnit] == unitTeam then
				local sx, _, sz = GetUnitPosition(startUnit)
				if sx and abs(sx - x) <= reachX and abs(sz - z) <= reachZ then
					old, matches = startUnit, matches + 1
				end
			end
		end
		if matches == 1 then
			local recent = {}
			for _, held in ipairs(successors[old] or {}) do
				if frame - held.frame <= SUCCESSOR_FRAMES then
					recent[#recent + 1] = held
				else
					successorOf[held.unit] = nil
				end
			end
			recent[#recent + 1] = { unit = unitID, frame = frame, by = callingGadget() }
			successors[old] = recent
			successorOf[unitID] = old
			return
		end
		if matches > 1 or vacatedFrame ~= frame then
			return
		end

		local slot
		matches = 0
		for index = 1, #vacated do
			local gone = vacated[index]
			if gone and gone.team == unitTeam and abs(gone.x - x) <= reachX and abs(gone.z - z) <= reachZ then
				slot, matches = index, matches + 1
			end
		end
		if matches == 1 then
			local gone = vacated[slot]
			vacated[slot] = false
			replace(gone.unit, unitID, unitTeam, frame)
		end
	end

	function gadget:UnitCreated(unitID, unitDefID, unitTeam, builderID)
		local frame = GetGameFrame()
		-- A new unit under the id of a dead one starts from nothing.
		writeHeld(unitID)
		dead[unitID] = nil
		if firstFrame[unitTeam] == nil then
			firstFrame[unitTeam] = frame
		end
		if not builderID and unitTeam ~= GAIA then
			if firstFrame[unitTeam] == frame then
				track(unitID, unitTeam)
			else
				claim(unitID, unitDefID, unitTeam, frame)
			end
		end

		local line = unitLine("unit_created", unitID, unitDefID, unitTeam)
		if builderID then
			line = line .. ',"builder":' .. number(builderID)
		end
		send(line .. "}")
	end

	function gadget:UnitFinished(unitID, unitDefID, unitTeam)
		send(unitLine("unit_finished", unitID, unitDefID, unitTeam) .. "}")
	end

	----------------------------------------------------------------------------
	-- Metal and energy one team hands another.
	----------------------------------------------------------------------------

	-- The engine's names for the two resources, by the letter it passes.
	local RESOURCE_NAMES = { m = "metal", e = "energy" }

	-- The request being held: { frame, from, to, resource, amount, level, sent }.
	local asked

	-- Each team's sent and received totals as GameFramePost last read them, less
	-- what has been written since: team -> resource -> { sent, received }. nil
	-- outside the stretch from GameFramePost to this gadget's next GameFrame.
	local counted
	local countedFrame

	local function totalsOf(teamID, resource)
		local _, _, _, received, sent = GetTeamResourceStats(teamID, resource)
		return sent or 0, received or 0
	end

	local function writeTransfer(frame, from, to, resource, moved)
		send('{"kind":"resource_transfer","frame":' .. number(frame)
			.. ',"team":' .. number(to)
			.. ',"from":' .. number(from)
			.. ',"resource":"' .. resource .. '"'
			.. ',"amount":' .. amount(moved) .. "}")
	end

	-- Writes what the held request moved, now that the engine has acted on it.
	-- Giving everything away counts in no total, so for that the store is read.
	local function settle()
		local held = asked
		if not held then
			return
		end
		asked = nil
		local sent = totalsOf(held.from, held.resource)
		if sent > held.sent then
			local moved = sent - held.sent
			writeTransfer(held.frame, held.from, held.to, held.resource, moved)
			if counted and counted[held.from] and counted[held.to] then
				counted[held.from][held.resource].sent = counted[held.from][held.resource].sent + moved
				counted[held.to][held.resource].received = counted[held.to][held.resource].received + moved
			end
		elseif (GetTeamResources(held.from, held.resource) or held.level) <= held.level - held.amount then
			writeTransfer(held.frame, held.from, held.to, held.resource, held.amount)
		end
	end

	-- Asked last, by the handlers of the games this was tried on, so once it is
	-- asked nothing refuses. The engine asks before it moves resources for a
	-- share order, an AI's share or a team giving everything away, so the
	-- request is held and settled the next time the engine calls the logger,
	-- when what moved can be read. Never refuses.
	function gadget:AllowResourceTransfer(oldTeam, newTeam, resourceType, resourceAmount)
		settle()
		local resource = RESOURCE_NAMES[tostring(resourceType):sub(1, 1)]
		if resource and resourceAmount and resourceAmount > 0 and oldTeam ~= newTeam then
			asked = {
				frame = GetGameFrame(),
				from = oldTeam,
				to = newTeam,
				resource = resource,
				amount = resourceAmount,
				level = GetTeamResources(oldTeam, resource) or 0,
				sent = (totalsOf(oldTeam, resource)),
			}
		end
		return true
	end

	-- What moved with nobody asked. A game that refuses a share can send part
	-- of it itself, as Splinter Faction does when the receiver has no room for
	-- it all, and from November 2025 the engine asks nothing about that. So
	-- the totals are read when a frame ends and again when the next one starts
	-- here. Between the two the engine has shared no full store among allies,
	-- which it does in the frame. When one team sent a resource and one other
	-- team received it, that is a line. Anything else cannot be paired and is
	-- not written. An engine from before February 2024 has no GameFramePost,
	-- and asked about the game's own sends too.
	local function unasked()
		if not counted then
			return
		end
		for _, resource in ipairs({ "metal", "energy" }) do
			local from, to, moved
			local senders, receivers = 0, 0
			for _, teamID in ipairs(GetTeamList()) do
				local before = counted[teamID] and counted[teamID][resource]
				if before then
					local sent, received = totalsOf(teamID, resource)
					if amount(sent - before.sent) ~= "0" and sent > before.sent then
						from, moved, senders = teamID, sent - before.sent, senders + 1
					end
					if amount(received - before.received) ~= "0" and received > before.received then
						to, receivers = teamID, receivers + 1
					end
				end
			end
			if senders == 1 and receivers == 1 and from ~= to then
				writeTransfer(countedFrame, from, to, resource, moved)
			end
		end
		counted = nil
	end

	function gadget:GameFramePost(frame)
		settle()
		counted = {}
		countedFrame = frame
		for _, teamID in ipairs(GetTeamList()) do
			counted[teamID] = {}
			for _, resource in ipairs({ "metal", "energy" }) do
				local sent, received = totalsOf(teamID, resource)
				counted[teamID][resource] = { sent = sent, received = received }
			end
		end
	end

	-- The engine calls UnitTaken before a unit changes team and UnitGiven after,
	-- for a gift and a capture alike, and tells neither apart. What differs is
	-- which of the new team's counters it raised, so that is what is read.
	function gadget:UnitGiven(unitID, unitDefID, newTeam, oldTeam)
		settle()
		writeHeld(unitID)
		if firstFrame[newTeam] == nil then
			firstFrame[newTeam] = false
		end
		if startTeam[unitID] then
			startTeam[unitID] = newTeam
		end

		local line = unitLine("unit_given", unitID, unitDefID, newTeam) .. ',"from":' .. number(oldTeam)
		local _, _, captured = GetTeamUnitStats(newTeam)
		if captured and captured ~= (captures[newTeam] or 0) then
			line = line .. ',"captured":true'
		end
		captures[newTeam] = captured or captures[newTeam]
		send(line .. "}")
	end

	function gadget:GameFrame(frame)
		settle()
		unasked()
		for index = 1, #dying do
			writeTally(dying[index])
		end
		dying = {}
		if frame % POSITION_FRAMES ~= 0 then
			return
		end
		for index = 1, #startUnits do
			local unitID = startUnits[index]
			local now = place(unitID)
			if now and now ~= lastPlace[unitID] then
				lastPlace[unitID] = now
				send('{"kind":"start_unit_position","frame":' .. number(frame)
					.. ',"unit":' .. number(unitID)
					.. ',"team":' .. number(startTeam[unitID])
					.. "," .. now .. "}")
			end
		end
	end

	local function forget(unitID)
		if not startTeam[unitID] then
			return
		end
		startTeam[unitID] = nil
		lastPlace[unitID] = nil
		successors[unitID] = nil
		for index = 1, #startUnits do
			if startUnits[index] == unitID then
				table.remove(startUnits, index)
				return
			end
		end
	end

	-- With several units that could be the successor, the one the destroying
	-- gadget made, as long as it made only one of them.
	local function chosen(recent)
		if #recent == 1 then
			return recent[1].unit
		end
		local destroyer = callingGadget()
		local unit
		for _, held in ipairs(recent) do
			if destroyer and held.by == destroyer then
				if unit then
					return nil
				end
				unit = held.unit
			end
		end
		return unit
	end

	-- A start unit a script destroyed with no attacker is replaced by its
	-- successor when it has one that is recent enough. Otherwise its place is
	-- kept for the rest of the frame, for a unit created there after it.
	local function vacate(unitID, frame)
		local recent = {}
		for _, held in ipairs(successors[unitID] or {}) do
			successorOf[held.unit] = nil
			if frame - held.frame <= SUCCESSOR_FRAMES then
				recent[#recent + 1] = held
			end
		end
		if #recent > 0 then
			local unit = chosen(recent)
			if unit then
				replace(unitID, unit, startTeam[unitID], frame)
			end
			return
		end
		local x, _, z = GetUnitPosition(unitID)
		if not x then
			return
		end
		if vacatedFrame ~= frame then
			vacated = {}
			vacatedFrame = frame
		end
		vacated[#vacated + 1] = { unit = unitID, team = startTeam[unitID], x = x, z = z }
	end

	function gadget:UnitDestroyed(unitID, unitDefID, unitTeam, attackerID, attackerDefID, attackerTeam, weaponDefID)
		if tallies[unitID] then
			dying[#dying + 1] = tallies[unitID]
		end
		dead[unitID] = true
		deadInOrder[#deadInOrder + 1] = unitID
		if attackerDefID and byEnemy(unitID, unitTeam, attackerID, attackerTeam) then
			local pair = pairOf(attackerTeam, attackerDefID, unitTeam, unitDefID)
			pair[6] = pair[6] + 1
		end

		-- A unit that could have been a successor and died first is not one.
		local old = successorOf[unitID]
		if old then
			successorOf[unitID] = nil
			for index, held in ipairs(successors[old] or {}) do
				if held.unit == unitID then
					table.remove(successors[old], index)
					break
				end
			end
		end
		if startTeam[unitID] and not attackerID and weaponDefID == KILLED_BY_SCRIPT then
			vacate(unitID, GetGameFrame())
		end

		local line = unitLine("unit_destroyed", unitID, unitDefID, unitTeam)
		forget(unitID)
		if attackerID then
			line = line .. ',"attacker":' .. number(attackerID)
		end
		if attackerDefID then
			line = line .. ',"attackerDef":' .. number(attackerDefID)
		end
		if attackerTeam then
			line = line .. ',"attackerTeam":' .. number(attackerTeam)
		end
		if weaponDefID then
			line = line .. ',"weapon":' .. number(weaponDefID)
		end
		send(line .. "}")
	end

	----------------------------------------------------------------------------
	-- Damage, added up and never written a hit at a time: one unit under fire
	-- is hit many times a second.
	----------------------------------------------------------------------------

	-- The stretch being added up, as its number counted from frame 0.
	local stretch = 0
	-- attacker team (or -1 for none) -> target team -> what is being added up.
	local sums = {}
	-- The same records in the order each was first needed, so they are written
	-- in an order that does not depend on how a table happens to be laid out.
	local written = {}

	local function cellOf(x, z)
		if GRID_WIDTH == 0 or not (x >= 0 and z >= 0 and x <= MAP_X and z <= MAP_Z) then
			return nil
		end
		local col = floor(x / MAP_X * GRID_WIDTH)
		local row = floor(z / MAP_Z * GRID_HEIGHT)
		if col > GRID_WIDTH - 1 then
			col = GRID_WIDTH - 1
		end
		if row > GRID_HEIGHT - 1 then
			row = GRID_HEIGHT - 1
		end
		return row * GRID_WIDTH + col
	end

	local function cellList(order, byCell)
		local parts = {}
		for index = 1, #order do
			local cell = order[index]
			parts[index] = number(cell) .. "," .. amount(byCell[cell])
		end
		return "[" .. table.concat(parts, ",") .. "]"
	end

	local function flushDamage()
		for index = 1, #written do
			local sum = written[index]
			local line = '{"kind":"damage","frame":' .. number(stretch * DAMAGE_FRAMES)
			if sum.team >= 0 then
				line = line .. ',"team":' .. number(sum.team)
			end
			line = line .. ',"target":' .. number(sum.target)
				.. ',"at":' .. cellList(sum.atOrder, sum.at)
			if sum.team >= 0 then
				line = line .. ',"origin":' .. cellList(sum.originOrder, sum.origin)
			end
			if sum.off > 0 then
				line = line .. ',"off":' .. amount(sum.off)
			end
			send(line .. "}")
		end
		sums = {}
		written = {}
	end

	local function add(order, byCell, cell, damage)
		local held = byCell[cell]
		if held then
			byCell[cell] = held + damage
		else
			byCell[cell] = damage
			order[#order + 1] = cell
		end
	end

	-- The engine passes the projectile and then the attacker's id, type and
	-- team. A game's gadget handler can pass them on in another order. Zero-K's
	-- puts the attacker first and the projectile last, and Evolution RTS and The
	-- Cursed leave the projectile out. So the logger looks at which of the two
	-- places holds a living unit of the type and team that follow it, and keeps
	-- the answer for the rest of the match. Until a hit settles it, a hit with
	-- no attacker in the engine's place has none at all, which is true in both
	-- orders, and any other is read in the engine's order.
	local GetUnitDefID = Spring.GetUnitDefID
	local GetUnitTeam = Spring.GetUnitTeam
	local attackerFirst

	local function isAttacker(id, defID, team)
		return id ~= nil and defID ~= nil and GetUnitDefID(id) == defID and GetUnitTeam(id) == team
	end

	function gadget:UnitDamaged(unitID, unitDefID, unitTeam, damage, paralyzer, weaponDefID, seventh, eighth, ninth,
		tenth)
		local attackerID, attackerDefID, attackerTeam = eighth, ninth, tenth
		if attackerFirst == nil then
			local engineOrder = isAttacker(eighth, ninth, tenth)
			local shifted = isAttacker(seventh, eighth, ninth)
			if engineOrder ~= shifted then
				attackerFirst = shifted
			elseif eighth == nil then
				attackerID, attackerDefID, attackerTeam = nil, nil, nil
			end
		end
		if attackerFirst then
			attackerID, attackerDefID, attackerTeam = seventh, eighth, ninth
		end
		if paralyzer or not (damage > 0) then
			return
		end
		local health, maxHealth = GetUnitHealth(unitID)
		recordHit(unitID, unitDefID, unitTeam, maxHealth and damage > maxHealth and maxHealth or damage,
			attackerID, attackerDefID, attackerTeam)

		-- The engine has already taken the damage off, so health below nothing
		-- is how far the hit went past what the unit had left.
		if health and health < 0 then
			damage = damage + health
			if not (damage > 0) then
				return
			end
		end

		local now = floor(GetGameFrame() / DAMAGE_FRAMES)
		if now ~= stretch then
			flushDamage()
			stretch = now
		end

		local team = attackerTeam or -1
		local byTarget = sums[team]
		if not byTarget then
			byTarget = {}
			sums[team] = byTarget
		end
		local sum = byTarget[unitTeam]
		if not sum then
			sum = { team = team, target = unitTeam, at = {}, atOrder = {}, origin = {}, originOrder = {}, off = 0 }
			byTarget[unitTeam] = sum
			written[#written + 1] = sum
		end

		local x, _, z = GetUnitPosition(unitID)
		local cell = x and cellOf(x, z)
		if cell then
			add(sum.atOrder, sum.at, cell, damage)
		else
			sum.off = sum.off + damage
		end
		if attackerID then
			local ax, _, az = GetUnitPosition(attackerID)
			local from = ax and cellOf(ax, az)
			if from then
				add(sum.originOrder, sum.origin, from, damage)
			end
		end
	end

	-- The engine's own field names, in the order its TeamStatistics declares
	-- them. A fixed list rather than a walk over the table, so the line is the
	-- same from run to run.
	local STAT_FIELDS = {
		"frame",
		"metalUsed", "energyUsed",
		"metalProduced", "energyProduced",
		"metalExcess", "energyExcess",
		"metalReceived", "energyReceived",
		"metalSent", "energySent",
		"damageDealt", "damageReceived",
		"unitsProduced", "unitsDied",
		"unitsReceived", "unitsSent",
		"unitsCaptured", "unitsOutCaptured",
		"unitsKilled",
	}

	local function teamLine(teamID)
		local samples = Spring.GetTeamStatsHistory(teamID)
		local parts = { '"team":' .. number(teamID), '"samples":' .. number(samples or 0) }
		local history = samples and samples > 0 and Spring.GetTeamStatsHistory(teamID, samples)
		local last = history and history[1]
		if last then
			for _, field in ipairs(STAT_FIELDS) do
				if last[field] ~= nil then
					parts[#parts + 1] = '"' .. field .. '":' .. number(last[field])
				end
			end
		end
		return "{" .. table.concat(parts, ",") .. "}"
	end

	function gadget:GameOver(winningAllyTeams)
		settle()
		for index = 1, #tallied do
			writeTally(tallied[index])
		end
		writeTypeDamage()
		flushDamage()

		local winners = {}
		for index, allyTeam in ipairs(winningAllyTeams or {}) do
			winners[index] = number(allyTeam)
		end

		local gaia = Spring.GetGaiaTeamID()
		local teams = {}
		for _, teamID in ipairs(Spring.GetTeamList()) do
			if teamID ~= gaia then
				teams[#teams + 1] = teamLine(teamID)
			end
		end

		local stillDying = {}
		local seen = {}
		for _, unitID in ipairs(deadInOrder) do
			if dead[unitID] and not seen[unitID] and GetUnitIsDead(unitID) then
				stillDying[#stillDying + 1] = unitID
			end
			seen[unitID] = true
		end
		table.sort(stillDying)
		for index, unitID in ipairs(stillDying) do
			stillDying[index] = number(unitID)
		end

		-- The second argument tells the unsynced half this was the last line.
		SendToUnsynced(MESSAGE, '{"kind":"game_over","frame":' .. number(GetGameFrame())
			.. ',"winners":[' .. table.concat(winners, ",") .. "]"
			.. ',"teams":[' .. table.concat(teams, ",") .. "]"
			.. ',"dying":[' .. table.concat(stillDying, ",") .. "]}", true)
	end
else
	----------------------------------------------------------------------------
	-- Unsynced: owns the file, and asks the server to play as fast as it can.
	----------------------------------------------------------------------------

	local file

	local function write(line)
		if not file then
			return
		end
		file:write(line, "\n")
		-- Every line, so a run that is killed leaves everything up to its last
		-- event on disk.
		file:flush()
	end

	-- What a unit definition makes, stores, senses and carries, under the
	-- engine's own names. They are what coilbox sorts a unit into a kind by.
	local DEF_NUMBERS = {
		"transportCapacity",
		"metalMake", "energyMake", "makesMetal", "extractsMetal",
		"windGenerator", "tidalGenerator",
		"metalUpkeep", "energyUpkeep",
		"metalStorage", "energyStorage",
		"radarDistance", "sonarDistance",
		"radarDistanceJam", "sonarDistanceJam", "seismicDistance",
	}

	-- Income a game pays from its own Lua, so the engine's numbers above are
	-- zero. Each is the name it is written under and the customParam it comes
	-- from, which the engine holds as a string.
	local DEF_PARAMS = {
		{ "incomeEnergy", "income_energy" },
		{ "incomeMetal", "income_metal" },
		{ "metalExtractorMult", "metal_extractor_mult" },
	}

	-- A definition's number to four decimal places with the trailing zeros
	-- gone, which is all a unit definition's numbers carry.
	local function stat(value)
		if type(value) ~= "number" or value ~= value or value == math.huge or value == -math.huge then
			return "0"
		end
		if value == math.floor(value) and value > -1e15 and value < 1e15 then
			return string.format("%.0f", value)
		end
		local text = string.format("%.4f", value):gsub("0+$", ""):gsub("%.$", "")
		if text == "-0" then
			return "0"
		end
		return text
	end

	local function defLine(id, def)
		local parts = {
			'{"kind":"unit_def","id":' .. number(id),
			'"name":' .. quote(def.name or ""),
		}
		local human = def.humanName
		if type(human) == "string" and human ~= "" and human ~= def.name then
			parts[#parts + 1] = '"humanName":' .. quote(human)
		end
		-- Only the unsynced half is told a definition's icon type, and the engine
		-- gives "default" to one that names none, so every unit in a real run has one.
		if type(def.iconType) == "string" and def.iconType ~= "" then
			parts[#parts + 1] = '"iconType":' .. quote(def.iconType)
		end
		parts[#parts + 1] = '"metalCost":' .. stat(def.metalCost)
		parts[#parts + 1] = '"energyCost":' .. stat(def.energyCost)
		if type(def.speed) == "number" and def.speed > 0 then
			parts[#parts + 1] = '"mobile":true'
		end
		if def.isBuilder then
			parts[#parts + 1] = '"builder":true'
		end
		if type(def.buildOptions) == "table" and #def.buildOptions > 0 then
			parts[#parts + 1] = '"builds":true'
		end
		if type(def.weapons) == "table" and #def.weapons > 0 then
			parts[#parts + 1] = '"armed":true'
		end
		local function add(key, value)
			local text = stat(value)
			if text ~= "0" then
				parts[#parts + 1] = '"' .. key .. '":' .. text
			end
		end
		for _, key in ipairs(DEF_NUMBERS) do
			add(key, def[key])
		end
		local params = def.customParams or {}
		for _, param in ipairs(DEF_PARAMS) do
			add(param[1], tonumber(params[param[2]]))
		end
		return table.concat(parts, ",") .. "}"
	end

	-- The engine numbers its definitions from 1 with no gaps.
	local function countUnitDefs()
		local count = 0
		while UnitDefs and UnitDefs[count + 1] do
			count = count + 1
		end
		return count
	end

	local function writeUnitDefs()
		for id = 1, countUnitDefs() do
			write(defLine(id, UnitDefs[id]))
		end
	end

	local function header()
		local engine = (Engine and Engine.versionFull) or (Engine and Engine.version) or Game.version
		return '{"kind":"header","format":' .. number(FORMAT_VERSION)
			.. ',"game":' .. quote(Game.gameName or "")
			.. ',"gameVersion":' .. quote(Game.gameVersion or "")
			.. ',"gameShortName":' .. quote(Game.gameShortName or "")
			.. ',"map":' .. quote(Game.mapName or "")
			.. ',"engine":' .. quote(engine or "")
			.. ',"mapSizeX":' .. number(Game.mapSizeX or 0)
			.. ',"mapSizeZ":' .. number(Game.mapSizeZ or 0)
			.. ',"gaiaTeam":' .. number(Spring.GetGaiaTeamID() or -1)
			.. ',"positionFrames":' .. number(POSITION_FRAMES)
			.. ',"unitDefs":' .. number(countUnitDefs())
			.. ',"damageFrames":' .. number(DAMAGE_FRAMES)
			.. ',"gridWidth":' .. number(GRID_WIDTH)
			.. ',"gridHeight":' .. number(GRID_HEIGHT)
			.. "}"
	end

	-- How fast to ask the server to play, as a multiple of real time. The server
	-- holds a replay to between its minimum and maximum speed and both are its
	-- own pacing, never part of the simulation: it takes the two commands from
	-- the local player and broadcasts neither. It slows itself down again when
	-- this machine cannot keep up, so the figure is a ceiling and not a target.
	-- Measured on a 769 second Splinter Faction match: about thirteen and a
	-- half minutes at the server's own speed, and thirteen seconds with this,
	-- which is sixty times real time and well under the ceiling.
	local SPEED = 100

	local function playFast()
		-- Maximum first: the server clamps a minimum to the maximum it has.
		Spring.SendCommands("setmaxspeed " .. SPEED, "setminspeed " .. SPEED)
	end

	function gadget:Initialize()
		local opened, reason = io.open(LOG_FILE, "w")
		if not opened then
			Spring.Log(LOG_SECTION, "error", "could not open " .. LOG_FILE .. ": " .. tostring(reason))
			gadgetHandler:RemoveGadget(self)
			return
		end
		file = opened
		write(header())
		writeUnitDefs()
		playFast()
	end

	-- Asked again once the game is running, because a server still loading may
	-- not have been listening the first time.
	function gadget:GameStart()
		playFast()
	end

	function gadget:RecvFromSynced(message, line, last)
		if message ~= MESSAGE then
			return false
		end
		write(line)
		if last then
			-- The totals the replay's trailer holds were taken at this moment, so
			-- there is nothing after it to check a run against. A headless
			-- engine does not stop at the end of a replay on its own.
			file:close()
			file = nil
			Spring.SendCommands("quitforce")
		end
		return true
	end

	function gadget:Shutdown()
		if file then
			file:close()
			file = nil
		end
	end
end
