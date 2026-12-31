-- Shared scaffolding for the mission runtime's tests.
--
-- The gadget is loaded the way Spring's gadget handler loads it, as a chunk
-- whose environment is the gadget table, and the chunk's return value decides
-- whether the handler keeps it. So a stub environment is enough to run the
-- runtime outside the engine, which is what this builds.
--
-- The stub is not a simulation. It records what the runtime asked the engine to
-- do and plays back only the parts the runtime reacts to: a created unit fires
-- UnitCreated, a destroyed one fires UnitDestroyed. That is what makes claims
-- like "the game's commander is removed and the mission's is not" provable here.
--
-- This directory is not part of the runtime a game vendors. Only luarules/,
-- luaui/ and missions/ are installed into a game.

local M = {}

M.failures = 0

function M.check(name, ok, detail)
	if ok then
		print("ok   " .. name)
	else
		M.failures = M.failures + 1
		print("FAIL " .. name .. (detail and (": " .. detail) or ""))
	end
end

function M.report()
	if M.failures > 0 then
		print(M.failures .. " failed")
		os.exit(1)
	end
	print("all passed")
end

function M.root()
	return arg[0]:match("^(.*)/tests/[^/]+$") or "."
end

--- The payload of every message of one kind the synced half sent its unsynced
-- half, in the order it sent them.
function M.sent(engine, message)
	local payloads = {}
	for _, entry in ipairs(engine.sent) do
		if entry[1] == message then
			payloads[#payloads + 1] = entry[2]
		end
	end
	return payloads
end

function M.logged(engine, needle)
	for _, line in ipairs(engine.logs) do
		if line:find(needle, 1, true) then
			return true
		end
	end
	return false
end

--- Load a runtime module the way the gadget does, in the environment it hands
-- VFS.Include. A module that reads the engine sees the stub, not the real _G.
local function module(path)
	return function(env)
		local chunk = assert(loadfile(M.root() .. "/" .. path))
		setfenv(chunk, env)
		return chunk()
	end
end

--- A compiled mission read out of the scenario fixtures, at the path the runtime
-- expects. They are the same files coilbox emits, so a test that runs one is
-- running the real emitted shape.
function M.fixture(id)
	return dofile(M.root() .. "/../../src/scenario/fixtures/missions/" .. id .. "/mission.lua")
end

--- The files a working mission needs in the archive.
function M.missionFiles(mission)
	return {
		["missions/runtime.lua"] = module("missions/runtime.lua"),
		["luarules/mission_runtime/coilbox_difficulty.lua"] = module(
			"luarules/mission_runtime/coilbox_difficulty.lua"),
		["luarules/mission_runtime/coilbox_start.lua"] = module("luarules/mission_runtime/coilbox_start.lua"),
		["luarules/mission_runtime/coilbox_terraform.lua"] = module(
			"luarules/mission_runtime/coilbox_terraform.lua"),
		["luarules/mission_runtime/coilbox_bases.lua"] = module("luarules/mission_runtime/coilbox_bases.lua"),
		["luarules/mission_runtime/coilbox_triggers.lua"] = module("luarules/mission_runtime/coilbox_triggers.lua"),
		["luarules/mission_runtime/coilbox_unit_conditions.lua"] = module(
			"luarules/mission_runtime/coilbox_unit_conditions.lua"),
		["luarules/mission_runtime/coilbox_doors.lua"] = module("luarules/mission_runtime/coilbox_doors.lua"),
		["luarules/mission_runtime/coilbox_player_actions.lua"] = module(
			"luarules/mission_runtime/coilbox_player_actions.lua"),
		["luarules/mission_runtime/coilbox_zones.lua"] = module("luarules/mission_runtime/coilbox_zones.lua"),
		["luarules/mission_runtime/coilbox_vars.lua"] = module("luarules/mission_runtime/coilbox_vars.lua"),
		["luarules/mission_runtime/coilbox_groups.lua"] = module("luarules/mission_runtime/coilbox_groups.lua"),
		["luarules/mission_runtime/coilbox_economy.lua"] = module("luarules/mission_runtime/coilbox_economy.lua"),
		["luarules/mission_runtime/coilbox_call.lua"] = module("luarules/mission_runtime/coilbox_call.lua"),
		["luarules/mission_runtime/coilbox_objectives.lua"] = module(
			"luarules/mission_runtime/coilbox_objectives.lua"),
		["luarules/mission_runtime/coilbox_gameover.lua"] = module(
			"luarules/mission_runtime/coilbox_gameover.lua"),
		["luarules/mission_runtime/coilbox_dialogue.lua"] = module(
			"luarules/mission_runtime/coilbox_dialogue.lua"),
		["luarules/mission_runtime/coilbox_pause.lua"] = module("luarules/mission_runtime/coilbox_pause.lua"),
		["luarules/mission_runtime/coilbox_view.lua"] = module("luarules/mission_runtime/coilbox_view.lua"),
		["luarules/mission_runtime/coilbox_reveal.lua"] = module("luarules/mission_runtime/coilbox_reveal.lua"),
		["luarules/mission_runtime/coilbox_restrictions.lua"] = module(
			"luarules/mission_runtime/coilbox_restrictions.lua"),
		["luarules/mission_runtime/coilbox_orders.lua"] = module("luarules/mission_runtime/coilbox_orders.lua"),
		["luarules/mission_runtime/coilbox_extensions.lua"] = module(
			"luarules/mission_runtime/coilbox_extensions.lua"),
		["missions/demo/mission.lua"] = function()
			return mission
		end,
	}
end

--- A compiled mission with the fields every one carries, plus overrides.
function M.compiled(overrides)
	local mission = {
		schemaVersion = 1,
		runtimeVersion = 1,
		id = "demo",
		name = "Demo",
		map = "Test Map",
	}
	for key, value in pairs(overrides or {}) do
		mission[key] = value
	end
	return mission
end

--- A stand-in for the slice of the engine the gadget touches.
--
-- `options.synced` picks which half of the gadget is being loaded, `options.defs`
-- limits which unit defs exist so a scenario naming a missing one can be tested,
-- and `options.startPositions` is keyed by engine team number.
--
-- `options.defList` is an array of `{ name = , <def fields> }` created in that
-- order before anything else, for a test that cares which def id came first or
-- what a def does. Every other def moves and shoots, which is what nearly every
-- def in a game does. An entry's `builds` names the defs it can build, which is
-- what gives a unit of it a build menu.
--
-- `options.featureDefs` is the set of feature def names the game has, and
-- `options.featureRefuses` the set the engine places nothing for.
--
-- `options.players` is keyed by player id and says which team each one is on,
-- `options.allyTeams` is keyed by engine team number, and `options.allyTeamList`
-- is every ally team the game has. `options.aiTeams` is the set of engine teams
-- an AI plays, and `options.spectating` makes this client a spectator.
-- `options.replay` makes it a client watching a replay, and `options.noLuaUI`
-- leaves LuaUI without the global a line of dialogue is handed to.
--
-- `options.allowTransfer(unitID, newTeam, given)` is the game's own
-- `AllowUnitTransfer`, and a test that says nothing about it has a game that
-- allows every transfer.
--
-- `options.frame` is the game frame the gadget loads on. 0 unless a test says
-- otherwise, and more only for a runtime reloaded into a running game.
--
-- `options.survivors` is the engine a reload is reloading: its units, their
-- command descriptions and rules params, banks, game rules params and unit defs
-- carry over to the new one, which is everything the engine holds across
-- `/luarules reload`. What the gadget held in its own
-- variables does not, because the new engine is a new Lua state.
function M.newEngine(modOptions, files, options)
	options = options or {}

	local engine = {
		logs = {},
		reads = 0,
		GG = {},
		-- unitID -> { def, defID, team, x, y, z, facing, health, maxHealth, alive }
		units = {},
		order = {},
		nextUnitID = 1,
		nextDefID = 1,
		-- Engine team number -> { m = , e = }.
		resources = {},
		income = {},
		noSelect = {},
		-- Unit id -> the flag Spring.SetUnitNeutral last set.
		neutral = {},
		-- Engine team number -> { r, g, b }, from Spring.SetTeamColor.
		teamColors = {},
		-- Game rules params by name. The engine keeps one static table for every
		-- Lua handle, which is what makes them readable outside synced code.
		rulesParams = {},
		-- unitID -> name -> { value = , access = }, from Spring.SetUnitRulesParam.
		-- `access` is the table of who may read it, as the runtime passed it.
		unitRulesParams = {},
		-- Every SendToUnsynced call, as its argument list.
		sent = {},
		-- Every GiveOrderToUnit call, as { unitID, cmd, params, opts }. Orders are
		-- the whole of what the runtime does to a group, so they are recorded
		-- rather than acted on.
		orders = {},
		-- unitID -> true while it has something in its queue. Set by any order but a
		-- move state or a stop, and cleared by engine.idle, which stands for the unit
		-- having finished what it was told.
		busy = {},
		-- Every unit def a Pos2BuildPos call named, so a test can say which
		-- placements went through the build grid.
		snapped = {},
		-- Every Spring.GameOver call, as its list of winning ally teams.
		gameOver = {},
		-- What has been done to a unit to take it out of the game: the anchor is
		-- the only thing the runtime does this to.
		blocking = {},
		stealth = {},
		sonarStealth = {},
		sensors = {},
		resourcing = {},
		losMask = {},
		losState = {},
		noDraw = {},
		noMinimap = {},
		-- Every Spring.PlaySoundFile call, as { name, volume }.
		sounds = {},
		-- Every Spring.SetCameraTarget call, and every Spring.MarkerAddPoint one.
		camera = {},
		markers = {},
		-- Every call the unsynced half made into LuaUI, as { name, ... }.
		luaUI = {},
		-- unitID -> the unit's command descriptions, in the order the engine hands
		-- them to a player's build menu. A build command's id is the negative of
		-- the def it builds, which is what makes one a build command.
		cmdDescs = {},
		-- Every Spring.EditUnitCmdDesc call, as { unitID, index, changes }, so a
		-- test can say how many the runtime made rather than only what they left
		-- behind.
		edits = {},
		-- How many units have had their command descriptions read, so a test can
		-- say which units the runtime never asked about at all.
		cmdDescReads = 0,
		-- What this client's player has selected, as the unit ids in the order the
		-- engine would hand them over. A test sets it and runs Update.
		selected = {},
		-- Every Spring.SendLuaRulesMsg call the unsynced half made.
		luaRulesMsgs = {},
		-- Every console command sent through Spring.SendCommands.
		commands = {},
		-- Corner heights set through SetHeightMap, by "x,z". A corner nobody set
		-- has the height `options.ground` gives it.
		heights = {},
		-- What happened to the world, in order: { "ground", corners } for each
		-- SetHeightMapFunc call and { "unit", def, ground } for each unit created,
		-- with the ground under it then. That order is the claim a base's terrain
		-- makes: its ground is set before its buildings stand on it.
		events = {},
		-- What the unsynced half wrote through io.open, by path, as the whole of
		-- what the file last held. Nothing reaches the real disk.
		written = {},
		-- Every feature Spring.CreateFeature made, by id, as
		-- { def, defID, x, y, z, heading, team, reclaimLeft, resurrectProgress,
		-- gone }. One that has gone stays in the list with `gone` set, so ids
		-- are never reused.
		features = {},
	}

	local previous = options.survivors
	if previous then
		-- Copied, so what one reload does to the world is not there for the next
		-- test's reload to find. A unit's table is one level deep and a bank's is
		-- two numbers.
		for _, key in ipairs({ "units", "resources", "income", "rulesParams", "noSelect", "features" }) do
			engine[key] = {}
			for name, value in pairs(previous[key]) do
				if type(value) == "table" then
					local copy = {}
					for field, kept in pairs(value) do
						copy[field] = kept
					end
					value = copy
				end
				engine[key][name] = value
			end
		end
		for unitID, descs in pairs(previous.cmdDescs) do
			engine.cmdDescs[unitID] = {}
			for index, desc in ipairs(descs) do
				engine.cmdDescs[unitID][index] = { id = desc.id, name = desc.name, action = desc.action, disabled = desc.disabled }
			end
		end
		for unitID, params in pairs(previous.unitRulesParams) do
			engine.unitRulesParams[unitID] = {}
			for name, param in pairs(params) do
				engine.unitRulesParams[unitID][name] = param
			end
		end
		for index, unitID in ipairs(previous.order) do
			engine.order[index] = unitID
		end
		engine.nextUnitID, engine.nextDefID = previous.nextUnitID, previous.nextDefID
	end

	--- Engine team -> ally team. A team nothing says otherwise about is in an ally
	-- team of its own number, which is what a mission of one participant a side
	-- has.
	local function allyTeamOf(team)
		return (options.allyTeams or {})[team] or team
	end

	--- The def id the engine would have given this name, invented on first use.
	-- `options.buildings` is the set of def names that occupy the build grid, and
	-- `fields` overrides what the def does.
	local function unitDef(name, fields)
		local def = engine.env.UnitDefNames[name]
		if not def then
			-- A def moves and shoots unless the test says otherwise, because that
			-- is what nearly every def in a game does and what the runtime has to
			-- sift through to find something inert enough to anchor with.
			def = {
				id = engine.nextDefID,
				name = name,
				isBuilding = (options.buildings or {})[name] == true,
				-- The def ids this one can build. A defList entry says which by
				-- name, in `builds`, and they are resolved once every def exists.
				buildOptions = {},
				speed = 30,
				weapons = { { weaponDef = 1 } },
				buildSpeed = 0,
				metalMake = 0,
				energyMake = 0,
				metalUpkeep = 0,
				energyUpkeep = 0,
				windGenerator = 0,
				tidalGenerator = 0,
				extractsMetal = 0,
			}
			for key, value in pairs(fields or {}) do
				if key ~= "name" then
					def[key] = value
				end
			end
			engine.nextDefID = engine.nextDefID + 1
			engine.env.UnitDefNames[name] = def
			engine.env.UnitDefs[def.id] = def
		end
		return def
	end

	--- The command descriptions the engine gives a unit of this def: the orders
	-- every unit takes, then one build command per thing it builds, in the def's
	-- own order. The engine command comes first so an index is never the same as
	-- the position of a build option, and nothing here may touch it.
	local function commandDescs(def)
		local descs = { { id = engine.env.CMD.MOVE, name = "Move", disabled = false } }
		for _, defID in ipairs(def.buildOptions) do
			descs[#descs + 1] = {
				id = -defID,
				name = engine.env.UnitDefs[defID].name,
				disabled = false,
			}
		end
		return descs
	end

	--- Every order a unit was given, in the order it was given them.
	function engine.ordersFor(unitID)
		local given = {}
		for _, order in ipairs(engine.orders) do
			if order[1] == unitID then
				given[#given + 1] = order
			end
		end
		return given
	end

	--- The unit has run out of orders.
	function engine.idle(unitID)
		engine.busy[unitID] = nil
	end

	local function fire(callin, ...)
		local handler = engine.env[callin]
		if handler then
			handler(engine.env, ...)
		end
	end

	--- Take a feature off the map the way the engine does: what is left of it is
	-- set first, then FeatureDestroyed runs while it can still be read, then it
	-- is freed. `how` is "reclaimed", "resurrected" or "destroyed".
	function engine.removeFeature(featureID, how)
		local feature = engine.features[featureID]
		if how == "reclaimed" then
			feature.reclaimLeft = 0
		elseif how == "resurrected" then
			feature.reclaimLeft, feature.resurrectProgress = 1, 1
		else
			-- Shot to pieces after being half reclaimed, which still is not a
			-- reclaim.
			feature.reclaimLeft = 0.5
		end
		fire("FeatureDestroyed", featureID, -1)
		feature.gone = true
	end

	--- Tell the runtime a unit has finished building.
	function engine.finish(unitID)
		local unit = engine.units[unitID]
		fire("UnitFinished", unitID, unit.defID, unit.team)
	end

	--- Create a unit the way the engine does, including the callins the runtime
	-- watches. `builderID` stands for a unit that something is building, which
	-- is the case that does not finish here.
	--
	-- `at`, when given, is { x, y, z, facing }, and the unit stands there before
	-- UnitCreated runs, as one Spring.CreateUnit made does.
	function engine.spawn(def, team, builderID, at)
		if options.defs and not options.defs[def] then
			error("bad unitDef name: " .. tostring(def), 0)
		end

		local unitID = engine.nextUnitID
		engine.nextUnitID = unitID + 1

		local unit = {
			def = def,
			defID = unitDef(def).id,
			team = team,
			health = 100,
			maxHealth = 100,
			alive = true,
			-- What the engine gives a unit whose def asks for nothing else.
			movestate = 1,
		}
		if at then
			unit.x, unit.y, unit.z, unit.facing = at[1], at[2], at[3], at[4]
		end
		engine.units[unitID] = unit
		engine.order[#engine.order + 1] = unitID
		engine.cmdDescs[unitID] = commandDescs(unitDef(def))

		fire("UnitCreated", unitID, unit.defID, unit.team, builderID)
		-- A unit created outright is finished inside CreateUnit itself. One with
		-- a builder finishes when its builder is done, so the test says when.
		if not builderID then
			engine.finish(unitID)
		end
		return unitID
	end

	--- A unit is hit, the way the engine does it: UnitPreDamaged may change the
	-- damage, a hit it takes to nothing stops there, and UnitDamaged hears the
	-- rest. `attackerID` is nil for a fall, terrain or damage nothing dealt.
	function engine.damage(unitID, damage, attackerID, paralyzer)
		local unit = engine.units[unitID]
		local attacker = attackerID and engine.units[attackerID]
		local pre = engine.env.UnitPreDamaged
		if pre then
			local changed, impulse = pre(engine.env, unitID, unit.defID, unit.team, damage, paralyzer == true)
			if changed == 0 and impulse == 0 then
				return
			end
			damage = changed or damage
		end
		fire("UnitDamaged", unitID, unit.defID, unit.team, damage, paralyzer == true, 1, 1,
			attackerID, attacker and attacker.defID, attacker and attacker.team)
	end

	--- A player ordered a unit, the way the engine tells synced Lua once the unit
	-- has accepted the order. `fromLua` is true for an order synced Lua gave, and
	-- the engine names no player for one of those.
	function engine.command(unitID, cmdID, playerID, fromLua)
		local unit = engine.units[unitID]
		fire("UnitCommand", unitID, unit.defID, unit.team, cmdID, {}, {}, 0,
			fromLua and -1 or playerID, true, fromLua == true)
	end

	--- Transfer a unit to another team, captured or gifted: the engine tells Lua
	-- the same thing either way.
	function engine.give(unitID, newTeam)
		local unit = engine.units[unitID]
		local oldTeam = unit.team
		unit.team = newTeam
		fire("UnitGiven", unitID, unit.defID, newTeam, oldTeam)
	end

	--- Put a unit somewhere. A unit the stub spawned has no position until a test
	-- gives it one, because a test that cares where a unit stands says so.
	function engine.move(unitID, x, z)
		local unit = engine.units[unitID]
		unit.x, unit.z = x, z
	end

	--- What a spatial query returns: units that are alive, placed, on the team the
	-- allegiance names, and inside the region.
	--
	-- Matches the engine on the three things a zone depends on. The boundary
	-- counts as inside, the allegiance is a team number or nothing at all, and a
	-- synced query sees every team however the map is lit. A unit no test has
	-- placed is in no region, so an unplaced unit never lands in a zone by
	-- accident.
	function engine.query(allegiance, inside)
		local found = {}
		for _, unitID in ipairs(engine.order) do
			local unit = engine.units[unitID]
			local mine = allegiance == nil or allegiance < 0 or unit.team == allegiance
			if unit.alive and unit.x and mine and inside(unit) then
				found[#found + 1] = unitID
			end
		end
		return found
	end

	--- Units still alive, in creation order.
	function engine.alive()
		local alive = {}
		for _, unitID in ipairs(engine.order) do
			if engine.units[unitID].alive then
				alive[#alive + 1] = engine.units[unitID]
			end
		end
		return alive
	end

	local function bank(team)
		engine.resources[team] = engine.resources[team] or { m = 0, e = 0 }
		return engine.resources[team]
	end

	local function drip(team)
		engine.income[team] = engine.income[team] or { m = 0, e = 0 }
		return engine.income[team]
	end

	local env = {
		Spring = {
			GetModOptions = function()
				return modOptions
			end,
			GetGameFrame = function()
				return options.frame or 0
			end,
			Log = function(_, level, message)
				table.insert(engine.logs, level .. ": " .. message)
			end,
			-- The ground: a corner's height once SetHeightMap has set it, otherwise
			-- what `options.ground` says. Read at the nearest corner, which is all
			-- the runtime asks of it.
			GetGroundHeight = function(x, z)
				local key = (math.floor(x / 8 + 0.5) * 8) .. "," .. (math.floor(z / 8 + 0.5) * 8)
				if engine.heights[key] then
					return engine.heights[key]
				end
				return (options.ground or function()
					return 0
				end)(x, z)
			end,
			-- `options.noHeightMap` is an engine without the call.
			SetHeightMapFunc = not options.noHeightMap and function(fn)
				local set = 0
				engine.setting = function(x, z, h)
					engine.heights[x .. "," .. z] = h
					set = set + 1
				end
				fn()
				engine.setting = nil
				table.insert(engine.events, { "ground", set })
				return set
			end or nil,
			-- Only inside SetHeightMapFunc, which is where the engine allows it.
			SetHeightMap = function(x, z, h)
				assert(engine.setting, "SetHeightMap outside SetHeightMapFunc")
				engine.setting(x, z, h)
			end,
			GetUnitPosition = function(unitID)
				local unit = engine.units[unitID]
				return unit.x, unit.y, unit.z
			end,
			GetUnitBuildFacing = function(unitID)
				return engine.units[unitID].facing or 0
			end,
			-- The front only, which is the form every engine takes. Kept on the
			-- unit as `direction`, and as an event so a test can see it came after
			-- the unit was created.
			SetUnitDirection = function(unitID, x, y, z)
				engine.units[unitID].direction = { x, y, z }
				table.insert(engine.events, { "direction", unitID })
			end,
			GetTeamStartPosition = function(team)
				local pos = (options.startPositions or {})[team]
				if not pos then
					return 0, 0, 0, false
				end
				return pos.x, 0, pos.z, true
			end,
			-- `options.refuses` is the set of def names the engine answers nil for
			-- without raising, which is what it does for a team at its unit limit
			-- or a position the loader will not place on.
			CreateUnit = function(def, x, y, z, facing, team)
				if (options.refuses or {})[def] then
					return nil
				end
				table.insert(engine.events, { "unit", def, engine.env.Spring.GetGroundHeight(x, z) })
				return engine.spawn(def, team, nil, { x, y, z, facing })
			end,
			-- `options.featureRefuses` is the set of feature def names the engine
			-- answers nil for without raising. Like the engine, this answers nothing
			-- for a def it does not have.
			CreateFeature = function(def, x, y, z, heading, team)
				local name
				for candidate, entry in pairs(engine.env.FeatureDefNames) do
					if entry.id == def then
						name = candidate
					end
				end
				if not name or (options.featureRefuses or {})[name] then
					return nil
				end
				local featureID = #engine.features + 1
				engine.features[featureID] = {
					def = name, defID = def, x = x, y = y, z = z, heading = heading, team = team,
					reclaimLeft = 1, resurrectProgress = 0,
				}
				return featureID
			end,
			ValidFeatureID = function(featureID)
				local feature = engine.features[featureID]
				return feature ~= nil and not feature.gone
			end,
			-- Metal, its most, energy, its most, then what is left to reclaim
			-- and how long a reclaim takes. Only the fifth is read.
			GetFeatureResources = function(featureID)
				local feature = engine.features[featureID]
				if not feature or feature.gone then
					return nil
				end
				return 0, 0, 0, 0, feature.reclaimLeft, 1
			end,
			GetFeatureHealth = function(featureID)
				local feature = engine.features[featureID]
				if not feature or feature.gone then
					return nil
				end
				return 1, 1, feature.resurrectProgress
			end,
			DestroyUnit = function(unitID)
				local unit = engine.units[unitID]
				if not unit or not unit.alive then
					return
				end
				unit.alive = false
				-- No attacker, and the weapon id the engine gives a unit Lua removed.
				fire("UnitDestroyed", unitID, unit.defID, unit.team, nil, nil, nil, -21)
				-- They are the unit's, so they go with it.
				engine.unitRulesParams[unitID] = nil
			end,
			GetTeamUnitCount = function(team)
				local count = 0
				for _, unit in ipairs(engine.alive()) do
					if unit.team == team then
						count = count + 1
					end
				end
				return count
			end,
			GetTeamUnitDefCount = function(team, defID)
				local count = 0
				for _, unit in ipairs(engine.alive()) do
					if unit.team == team and unit.defID == defID then
						count = count + 1
					end
				end
				return count
			end,
			GetUnitsInRectangle = function(xmin, zmin, xmax, zmax, allegiance)
				return engine.query(allegiance, function(unit)
					return unit.x >= xmin and unit.x <= xmax and unit.z >= zmin and unit.z <= zmax
				end)
			end,
			GetUnitsInCylinder = function(x, z, radius, allegiance)
				return engine.query(allegiance, function(unit)
					local dx, dz = unit.x - x, unit.z - z
					return dx * dx + dz * dz <= radius * radius
				end)
			end,
			GetUnitDefID = function(unitID)
				return engine.units[unitID].defID
			end,
			-- A fresh table every call, the way the engine's own does. The runtime
			-- reading it cannot write back through it, so an icon only changes
			-- through EditUnitCmdDesc.
			GetUnitCmdDescs = function(unitID)
				engine.cmdDescReads = engine.cmdDescReads + 1
				local copy = {}
				for index, desc in ipairs(engine.cmdDescs[unitID] or {}) do
					copy[index] = { id = desc.id, name = desc.name, action = desc.action, disabled = desc.disabled }
				end
				return copy
			end,
			-- The index is a position in that same list, one-based.
			EditUnitCmdDesc = function(unitID, index, changes)
				local desc = (engine.cmdDescs[unitID] or {})[index]
				if not desc then
					return
				end
				table.insert(engine.edits, { unitID, index, changes })
				for key, value in pairs(changes) do
					desc[key] = value
				end
			end,
			GetAllUnits = function()
				local ids = {}
				for _, unitID in ipairs(engine.order) do
					if engine.units[unitID].alive then
						ids[#ids + 1] = unitID
					end
				end
				return ids
			end,
			GetUnitCommands = function(unitID)
				return engine.busy[unitID] and { {} } or {}
			end,
			GetUnitIsCloaked = function(unitID)
				return engine.units[unitID].cloaked == true
			end,
			GetTeamUnits = function(team)
				local ids = {}
				for _, unitID in ipairs(engine.order) do
					local unit = engine.units[unitID]
					if unit.alive and unit.team == team then
						ids[#ids + 1] = unitID
					end
				end
				return ids
			end,
			GetUnitTeam = function(unitID)
				local unit = engine.units[unitID]
				return unit and unit.team
			end,
			-- Whether the id names a unit the engine still has, and whether that
			-- unit is on its way out. The stub drops a unit the moment it is killed,
			-- which is stricter than the engine, so a dead unit is neither here.
			ValidUnitID = function(unitID)
				local unit = engine.units[unitID]
				return unit ~= nil and unit.alive
			end,
			GetUnitIsDead = function(unitID)
				local unit = engine.units[unitID]
				return unit == nil or not unit.alive
			end,
			-- Two teams in one ally team are allied, and so is a team with itself.
			-- `options.allyTeams` is what decides, the way it does everywhere else
			-- here.
			AreTeamsAllied = function(a, b)
				return allyTeamOf(a) == allyTeamOf(b)
			end,
			GetUnitHealth = function(unitID)
				local unit = engine.units[unitID]
				return unit.health, unit.maxHealth
			end,
			SetUnitHealth = function(unitID, health)
				engine.units[unitID].health = health
			end,
			SetUnitNoSelect = function(unitID, flag)
				engine.noSelect[unitID] = flag
			end,
			SetUnitNeutral = function(unitID, flag)
				engine.neutral[unitID] = flag
			end,
			SetTeamColor = function(teamID, r, g, b)
				engine.teamColors[teamID] = { r, g, b }
			end,
			GetUnitStates = function(unitID)
				return { movestate = engine.units[unitID].movestate }
			end,
			-- Recorded rather than acted on: what the runtime asks a unit to do is
			-- the whole of what a group does, and a stub that pretended to carry an
			-- order out would be proving its own behaviour instead.
			--
			-- The one exception is the move state, which the runtime reads back
			-- when it puts a group to sleep, so the stub has to keep it.
			GiveOrderToUnit = function(unitID, cmd, params, opts)
				table.insert(engine.orders, { unitID, cmd, params, opts })
				if cmd == engine.env.CMD.STOP then
					engine.busy[unitID] = nil
				elseif cmd ~= engine.env.CMD.MOVE_STATE then
					engine.busy[unitID] = true
				end
				if cmd == engine.env.CMD.MOVE_STATE then
					engine.units[unitID].movestate = params[1]
				end
				return true
			end,
			-- A game gets the last word on a transfer, through `AllowUnitTransfer`,
			-- and answers false when it takes it. `options.allowTransfer` is that
			-- word. A stub that always agreed is why a gift a real engine refused
			-- went unnoticed for as long as it did.
			TransferUnit = function(unitID, newTeam, given)
				local allow = options.allowTransfer
				if allow and not allow(unitID, newTeam, given ~= false) then
					return false
				end
				engine.give(unitID, newTeam)
				return true
			end,
			-- The engine snaps to a 16-elmo grid with an offset that depends on the
			-- footprint. This keeps only the part a test can assert: the placement
			-- moved, and it moved for a building and not for anything else.
			Pos2BuildPos = function(defID, x, _, z)
				table.insert(engine.snapped, defID)
				local function snap(value)
					return math.floor(value / 16) * 16
				end
				return snap(x), 0, snap(z)
			end,
			-- The bank and what the team can hold, under the engine's own four
			-- spellings: "m" and "e" are the level, "ms" and "es" the ceiling.
			SetTeamResource = function(team, kind, amount)
				bank(team)[kind] = amount
			end,
			-- Recorded rather than banked, and deliberately: what the runtime hands
			-- out is a running total here, which is what `start_test.lua` reads to
			-- say the free income arrived and how much of it. A real engine would
			-- credit the bank, and the bank in this stub is what SetTeamResource
			-- wrote and nothing else.
			--
			-- The clamp is the engine's, and it is the whole reason a drain cannot
			-- go through this call: Spring.AddTeamResource takes max(0, amount), so
			-- it can only ever hand resources out.
			AddTeamResource = function(team, kind, amount)
				drip(team)[kind] = drip(team)[kind] + (amount > 0 and amount or 0)
			end,
			-- Current level, then how much the team can hold. The rest of the
			-- engine's nine returns are pull, income, expense, share, sent,
			-- received and excess, none of which the runtime reads.
			GetTeamResources = function(team, kind)
				local short = kind == "metal" and "m" or "e"
				return bank(team)[short], bank(team)[short .. "s"] or 0
			end,
			SetGameRulesParam = function(name, value)
				-- A nil value erases the param, the way the engine's own does.
				engine.rulesParams[name] = value
			end,
			-- Game rules params carry a line-of-sight flag that the engine then
			-- ignores for them: it reads them with the mask that lets everything
			-- through, so one is readable from every handle including LuaUI.
			GetGameRulesParam = function(name)
				return engine.rulesParams[name]
			end,
			-- A nil value erases the param here too.
			SetUnitRulesParam = function(unitID, name, value, access)
				local params = engine.unitRulesParams[unitID] or {}
				engine.unitRulesParams[unitID] = params
				params[name] = value ~= nil and { value = value, access = access } or nil
			end,
			-- No value at all for a param nothing set, rather than nil, as the
			-- engine answers.
			GetUnitRulesParam = function(unitID, name)
				local param = (engine.unitRulesParams[unitID] or {})[name]
				if param then
					return param.value
				end
			end,
			-- Declaring the game over. Recorded rather than acted on: what the
			-- runtime passes here is the whole of what a replay says about who won.
			GameOver = function(winners)
				table.insert(engine.gameOver, winners)
				return #winners
			end,
			GetTeamInfo = function(team)
				return team, 0, false, (options.aiTeams or {})[team] == true, "", allyTeamOf(team), 1, {}
			end,
			GetAllyTeamList = function()
				-- Two sides unless a test says otherwise, which is what a mission
				-- with one participant a side has.
				return options.allyTeamList or { 0, 1 }
			end,
			GetTeamList = function()
				-- Two teams unless a test says otherwise, matching the two sides.
				return options.teamList or { 0, 1 }
			end,
			-- The engine team this client is watching, which is what tells one
			-- client's unsynced half from another's. Team 0 unless a test says
			-- otherwise, which is the team a single player mission's human is on.
			GetMyTeamID = function()
				return options.myTeam or 0
			end,
			-- Nothing, the way the engine answers when the game has no Gaia team.
			GetGaiaTeamID = function()
				return options.gaiaTeam
			end,
			GetPlayerList = function()
				local ids = {}
				for id in pairs(options.players or {}) do
					ids[#ids + 1] = id
				end
				table.sort(ids)
				return ids
			end,
			GetPlayerInfo = function(playerID)
				local player = (options.players or {})[playerID] or {}
				return "player" .. playerID, true, player.spectator == true, player.team,
					allyTeamOf(player.team)
			end,
			-- A fresh table every call, the way the engine's own is.
			GetSelectedUnits = function()
				local copy = {}
				for index, unitID in ipairs(engine.selected) do
					copy[index] = unitID
				end
				return copy
			end,
			GetSpectatingState = function()
				return options.spectating == true
			end,
			IsReplay = function()
				return options.replay == true
			end,
			-- Every console command the runtime sent, one string each.
			SendCommands = function(...)
				for _, command in ipairs({ ... }) do
					table.insert(engine.commands, command)
				end
			end,
			-- Recorded rather than delivered. The server relays a Lua message to
			-- every client's synced half, and a test that wants that hands the
			-- recorded string to a synced engine's RecvLuaMsg itself.
			SendLuaRulesMsg = function(message)
				table.insert(engine.luaRulesMsgs, message)
			end,
			SetUnitBlocking = function(unitID, isBlocking)
				engine.blocking[unitID] = isBlocking
				return isBlocking
			end,
			SetUnitStealth = function(unitID, stealth)
				engine.stealth[unitID] = stealth
			end,
			SetUnitSonarStealth = function(unitID, stealth)
				engine.sonarStealth[unitID] = stealth
			end,
			SetUnitSensorRadius = function(unitID, sensor, radius)
				engine.sensors[unitID] = engine.sensors[unitID] or {}
				engine.sensors[unitID][sensor] = radius
				return radius
			end,
			SetUnitResourcing = function(unitID, resources)
				engine.resourcing[unitID] = resources
			end,
			-- Which ally teams the engine has stopped updating a unit's visibility
			-- for, and what it was left at. Recorded rather than acted on: whether
			-- an ally team can see a unit is the engine's, and pinning it is the
			-- whole of what the runtime does about it.
			SetUnitLosMask = function(unitID, allyTeam, bits)
				engine.losMask[unitID] = engine.losMask[unitID] or {}
				engine.losMask[unitID][allyTeam] = bits
			end,
			SetUnitLosState = function(unitID, allyTeam, bits)
				engine.losState[unitID] = engine.losState[unitID] or {}
				engine.losState[unitID][allyTeam] = bits
			end,
			SetUnitNoDraw = function(unitID, flag)
				engine.noDraw[unitID] = flag
			end,
			SetUnitNoMinimap = function(unitID, flag)
				engine.noMinimap[unitID] = flag
			end,
			-- Answers false for a name the game has no sound for, the way the
			-- engine's own does when the lookup falls through sounds.lua and the
			-- VFS both. `options.sounds` is the set of names that exist; a test
			-- that says nothing about them has every sound.
			PlaySoundFile = function(name, volume)
				table.insert(engine.sounds, { name, volume })
				return options.sounds == nil or options.sounds[name] == true
			end,
			-- Where the camera was sent, as { x, y, z, seconds }.
			SetCameraTarget = function(x, y, z, seconds)
				table.insert(engine.camera, { x, y, z, seconds })
			end,
			-- Every marker put on the map, as { x, y, z, text, localOnly }.
			MarkerAddPoint = function(x, y, z, text, localOnly)
				table.insert(engine.markers, { x, y, z, text, localOnly })
			end,
		},
		Game = {
			mapName = "Test Map",
			gameSpeed = 30,
			mapSizeX = 4096,
			mapSizeZ = 4096,
			squareSize = 8,
			buildSquareSize = 16,
		},
		-- The engine's own command constants, at the numbers it uses.
		CMD = {
			OPT_SHIFT = 32,
			STOP = 0,
			MOVE = 10,
			PATROL = 15,
			FIGHT = 16,
			ATTACK = 20,
			GUARD = 25,
			REPAIR = 40,
			FIRE_STATE = 45,
			MOVE_STATE = 50,
			SELFD = 65,
			INSERT = 1,
			RECLAIM = 90,
			REPEAT = 115,
			MOVESTATE_HOLDPOS = 0,
			MOVESTATE_MANEUVER = 1,
			MOVESTATE_ROAM = 2,
		},
		-- Filled in as defs are used, so a test names units and never ids.
		UnitDefs = previous and previous.env.UnitDefs or {},
		UnitDefNames = previous and previous.env.UnitDefNames or {},
		-- The feature defs the game has, keyed by lowercased name, from
		-- `options.featureDefs`, a set of names.
		FeatureDefNames = {},
		VFS = {
			ZIP = 1,
			FileExists = function(path)
				engine.reads = engine.reads + 1
				return files[path] ~= nil
			end,
			Include = function(path, env)
				engine.reads = engine.reads + 1
				-- The gadget passes an empty environment for data and none for
				-- code, so code lands in the gadget's own environment here too.
				return files[path](env or engine.env)
			end,
		},
		gadgetHandler = {
			IsSyncedCode = function()
				return options.synced ~= false
			end,
		},
		GG = engine.GG,
		-- The unsynced half's file access. `options.unwritable` makes every open
		-- fail, the way a write directory the engine may not write to does.
		io = {
			open = function(path, mode)
				if options.unwritable then
					return nil, path .. ": Permission denied"
				end
				assert(mode == "w", "the stub only writes whole files")
				local parts = {}
				return {
					write = function(_, text)
						parts[#parts + 1] = text
					end,
					close = function()
						engine.written[path] = table.concat(parts)
					end,
				}
			end,
		},
		SendToUnsynced = function(...)
			table.insert(engine.sent, { ... })
		end,
		-- Calling into another Lua handle. The engine answers any name with a
		-- callable and does nothing at all when the other handle has no such
		-- global, so the stub records the call and never refuses one. Called
		-- with a name, it answers whether the other handle has that global.
		Script = {
			LuaUI = setmetatable({}, {
				__index = function(_, name)
					return function(...)
						table.insert(engine.luaUI, { name, ... })
					end
				end,
				__call = function()
					return options.noLuaUI ~= true
				end,
			}),
			-- The map's own Lua, from `options.gaia`, its globals by name. A map
			-- that says nothing about it has none of them.
			LuaGaia = setmetatable({}, {
				__index = function(_, name)
					return (options.gaia or {})[name] or function() end
				end,
				__call = function(_, name)
					return (options.gaia or {})[name] ~= nil
				end,
			}),
		},
	}
	-- The handler points the gadget table at itself so `function gadget:Foo()`
	-- inside the chunk lands on the gadget.
	env.gadget = env
	setmetatable(env, { __index = _G })

	engine.env = env

	-- The engine has every unit def loaded before a gadget runs. The stub invents
	-- them as they are used, which is enough until something reads a def before it
	-- has spawned one, so the names a test declares are made up front.
	-- Listed defs first and in order, so a test that cares which def id came first
	-- gets the ids it asked for rather than whatever pairs() walked into.
	for _, entry in ipairs(options.defList or {}) do
		unitDef(entry.name, entry)
	end
	for _, set in ipairs({ options.buildings or {}, options.defs or {} }) do
		for name in pairs(set) do
			unitDef(name)
		end
	end
	local nextFeatureDefID = 1
	for name in pairs(options.featureDefs or {}) do
		env.FeatureDefNames[name] = { id = nextFeatureDefID, name = name }
		nextFeatureDefID = nextFeatureDefID + 1
	end
	-- What each def builds, once every def has an id. A second pass, because a
	-- def's build options are other defs and one may build something declared
	-- after it.
	for _, entry in ipairs(options.defList or {}) do
		local def = env.UnitDefNames[entry.name]
		for _, name in ipairs(entry.builds or {}) do
			def.buildOptions[#def.buildOptions + 1] = unitDef(name).id
		end
	end

	return engine
end

--- Load the gadget under a stub engine. Returns the engine and the chunk's
-- return value, which is false when the gadget asks the handler to drop it.
function M.load(modOptions, files, options)
	local engine = M.newEngine(modOptions, files or {}, options)
	local chunk = assert(loadfile(M.root() .. "/luarules/gadgets/coilbox_mission_runtime.lua"))
	setfenv(chunk, engine.env)
	local ok, result = pcall(chunk)
	assert(ok, result)
	return engine, result
end

return M
