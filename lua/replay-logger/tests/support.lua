-- Shared scaffolding for the replay logger's tests.
--
-- The gadget is one file with a synced half and an unsynced half, and the gadget
-- handler loads it once for each. So does this: two stub environments, with the
-- synced one's SendToUnsynced wired to the unsynced one's RecvFromSynced, which
-- is the only way a line reaches the file in an engine too.
--
-- The synced stub is strict on purpose. The gadget's whole promise is that it
-- reads the simulation and never writes to it, so the synced Spring table holds
-- the read functions the gadget is allowed and nothing else. Reaching for any
-- other name raises, and so does drawing a random number.
--
-- This directory is not part of what coilbox puts in the analysis game. Only
-- luarules/ is.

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

--- lua/replay-logger, derived from the test file's own path.
function M.root()
	return arg[0]:match("^(.*)/tests/[^/]+$") or "."
end

M.GADGET = "luarules/gadgets/coilbox_replay_logger.lua"

--- A JSON decoder that is not the logger's own encoder: the blueprint widget's.
M.json = dofile(M.root() .. "/../blueprint-widget/luaui/coilbox_blueprints/json.lua")

--- Every line the run wrote, decoded.
function M.decoded(engine)
	local lines = {}
	for index, line in ipairs(engine.lines) do
		lines[index] = M.json.decode(line)
	end
	return lines
end

--- The decoded lines of one kind, in the order they were written.
function M.ofKind(engine, kind)
	local found = {}
	for _, line in ipairs(M.decoded(engine)) do
		if line.kind == kind then
			found[#found + 1] = line
		end
	end
	return found
end

--- A table that raises when anything not in it is read, naming what was asked
-- for. `what` says whose table it is.
local function strict(what, allowed)
	return setmetatable(allowed, {
		__index = function(_, name)
			error(what .. "." .. tostring(name) .. " is not something the synced half may touch", 2)
		end,
	})
end

--- A stand-in for the slice of the engine the logger touches.
--
-- `options.game` overrides fields of the Game table, `options.teams` is the team
-- list, `options.gaiaTeam` the Gaia team, and `options.stats` is keyed by team
-- and holds that team's statistics samples, oldest first. `options.noFile` makes
-- the write directory refuse the file. `options.unitDefs` is the engine's list
-- of unit definitions, in id order, and is empty unless a test gives one.
-- `options.allyTeams` is keyed by team and holds its ally team, and a team not
-- in it is allied with nobody else.
function M.newEngine(options)
	options = options or {}

	local engine = {
		frame = 0,
		-- unitID -> { defID, team, x, y, z, health }
		units = {},
		-- team -> how many units the engine has counted it capturing.
		captured = {},
		nextUnitID = 1,
		-- What the unsynced half wrote, one entry per line, and how many times it
		-- flushed.
		lines = {},
		flushes = 0,
		closed = false,
		opened = {},
		-- Every console command sent through Spring.SendCommands.
		commands = {},
		logs = {},
		removed = false,
	}

	local game = {
		gameName = "Test Game",
		gameVersion = "1.0",
		gameShortName = "TG",
		mapName = "Test Map",
		mapSizeX = 4096,
		mapSizeZ = 2048,
		squareSize = 8,
		buildSquareSize = 16,
		version = "105",
	}
	for key, value in pairs(options.game or {}) do
		game[key] = value
	end

	local file = {}
	function file:write(...)
		local text = table.concat({ ... })
		-- One write call is one line, newline included.
		engine.lines[#engine.lines + 1] = (text:gsub("\n$", ""))
		engine.raw = (engine.raw or "") .. text
	end
	function file:flush()
		engine.flushes = engine.flushes + 1
	end
	function file:close()
		engine.closed = true
	end

	local function common(env)
		env.Game = game
		env.Engine = { version = "2026.01.0", versionFull = "2026.01.0 test" }
		env.gadget = env
		return env
	end

	--- What the synced half may read. Nothing here changes anything.
	local syncedSpring = strict("Spring", {
		GetGameFrame = function()
			return engine.frame
		end,
		GetUnitPosition = function(unitID)
			local unit = engine.units[unitID]
			if not unit then
				return nil
			end
			return unit.x, unit.y, unit.z
		end,
		-- health and maxHealth, in the engine's order. A unit no test has hit
		-- has all of its health.
		GetUnitDefID = function(unitID)
			local unit = engine.units[unitID]
			return unit and unit.defID
		end,
		GetUnitTeam = function(unitID)
			local unit = engine.units[unitID]
			return unit and unit.team
		end,
		GetUnitBuildFacing = function(unitID)
			local unit = engine.units[unitID]
			return unit and (unit.facing or 0)
		end,
		GetUnitIsDead = function(unitID)
			local unit = engine.units[unitID]
			if not unit then
				return nil
			end
			return unit.dead == true
		end,
		GetUnitHealth = function(unitID)
			local unit = engine.units[unitID]
			if not unit then
				return nil
			end
			return unit.health or 100, 100
		end,
		GetGaiaTeamID = function()
			return options.gaiaTeam
		end,
		GetTeamList = function()
			return options.teams or { 0, 1 }
		end,
		AreTeamsAllied = function(teamA, teamB)
			local allyTeams = options.allyTeams or {}
			return (allyTeams[teamA] or teamA) == (allyTeams[teamB] or teamB)
		end,
		-- killed, died, capturedBy, capturedFrom, received, sent, in the engine's
		-- order. Only the captures are kept here.
		GetTeamUnitStats = function(teamID)
			return 0, 0, engine.captured[teamID] or 0, 0, 0, 0
		end,
		-- current, storage, pull, income, expense, share, sent, received and
		-- excess, in the engine's order. Only the current level is kept here.
		GetTeamResources = function(teamID, resource)
			return engine.resource(teamID, resource).level, 0, 0, 0, 0, 0, 0, 0, 0
		end,
		-- used, produced, excess, received and sent so far, in the engine's
		-- order. Only the amounts received and sent are kept here.
		GetTeamResourceStats = function(teamID, resource)
			local held = engine.resource(teamID, resource)
			return 0, 0, 0, held.received, held.sent
		end,
		-- One argument answers how many samples a team has, two answer the
		-- sample at that index in a list, the way the engine's own does. The
		-- newest sample reports the current frame, as the engine's does.
		GetTeamStatsHistory = function(teamID, index)
			local samples = (options.stats or {})[teamID]
			if not samples then
				return nil
			end
			if index == nil then
				return #samples
			end
			local copy = {}
			for key, value in pairs(samples[index]) do
				copy[key] = value
			end
			-- The newest sample is the live one, so it holds every transfer so far.
			if index == #samples then
				copy.frame = engine.frame
				local held = engine.resources[teamID]
				for name, totals in pairs(held or {}) do
					copy[name .. "Sent"] = totals.sent
					copy[name .. "Received"] = totals.received
				end
			end
			return { copy }
		end,
	})

	local unsynced

	local syncedEnv = common({
		Spring = syncedSpring,
		UnitDefs = options.unitDefs or {},
		gadgetHandler = {
			IsSyncedCode = function()
				return true
			end,
		},
		SendToUnsynced = function(...)
			if unsynced and unsynced.RecvFromSynced then
				unsynced.RecvFromSynced(unsynced, ...)
			end
		end,
		-- A random draw in synced code moves the engine's own generator on, so
		-- the gadget may not make one.
		math = setmetatable({}, {
			__index = function(_, name)
				if name == "random" or name == "randomseed" then
					error("the synced half drew a random number", 2)
				end
				return math[name]
			end,
		}),
	})
	setmetatable(syncedEnv, { __index = _G })

	local unsyncedEnv = common({
		UnitDefs = options.unitDefs or {},
		Spring = {
			GetGaiaTeamID = function()
				return options.gaiaTeam
			end,
			SendCommands = function(...)
				for _, command in ipairs({ ... }) do
					engine.commands[#engine.commands + 1] = command
				end
			end,
			Log = function(_, level, message)
				engine.logs[#engine.logs + 1] = level .. ": " .. message
			end,
		},
		gadgetHandler = {
			IsSyncedCode = function()
				return false
			end,
			RemoveGadget = function()
				engine.removed = true
			end,
		},
		io = {
			open = function(path, mode)
				engine.opened[#engine.opened + 1] = { path, mode }
				if options.noFile then
					return nil, "permission denied"
				end
				return file
			end,
		},
	})
	setmetatable(unsyncedEnv, { __index = _G })

	local function loadHalf(env)
		local chunk = assert(loadfile(M.root() .. "/" .. M.GADGET))
		setfenv(chunk, env)
		chunk()
		return env
	end

	-- Synced first, then unsynced, which is the order the engine loads them in.
	engine.synced = loadHalf(syncedEnv)
	unsynced = loadHalf(unsyncedEnv)
	engine.unsynced = unsynced
	unsynced:Initialize()

	--- Create a unit where the test says it is, and tell the logger.
	function engine.create(defID, team, x, y, z, builderID, facing)
		local unitID = engine.nextUnitID
		engine.nextUnitID = unitID + 1
		engine.units[unitID] = { defID = defID, team = team, x = x, y = y, z = z, facing = facing }
		engine.synced:UnitCreated(unitID, defID, team, builderID)
		return unitID
	end

	--- A stand-in for another gadget of the game. Its functions run with an
	-- environment of their own whose "gadget" is itself, the way a gadget handler
	-- loads a gadget, so calling `engine.create` or `engine.destroy` through it
	-- leaves the same Lua stack as a gadget calling Spring.CreateUnit.
	function engine.gadget()
		local environment = {}
		environment.gadget = environment
		local function run(action, ...)
			-- Not a tail call, which would take this function off the stack.
			local result = action(...)
			return result
		end
		setfenv(run, environment)
		return {
			run = function(action, ...)
				return run(action, ...)
			end,
		}
	end

	function engine.finish(unitID)
		local unit = engine.units[unitID]
		engine.synced:UnitFinished(unitID, unit.defID, unit.team)
	end

	function engine.move(unitID, x, y, z)
		local unit = engine.units[unitID]
		unit.x, unit.y, unit.z = x, y, z
	end

	--- Hand a unit to another team, as a gift or, with `captured`, a capture. The
	-- engine raises the new team's counter before it calls UnitGiven, and calls
	-- UnitTaken first while the unit is still the old team's.
	function engine.give(unitID, newTeam, captured)
		local unit = engine.units[unitID]
		local oldTeam = unit.team
		if engine.synced.UnitTaken then
			engine.synced:UnitTaken(unitID, unit.defID, oldTeam, newTeam)
		end
		unit.team = newTeam
		if captured then
			engine.captured[newTeam] = (engine.captured[newTeam] or 0) + 1
		end
		engine.synced:UnitGiven(unitID, unit.defID, newTeam, oldTeam)
	end

	-- team -> resource name -> { level, sent, received }, starting at 1000, 0 and 0.
	engine.resources = {}
	function engine.resource(teamID, resource)
		local name = resource:sub(1, 1) == "m" and "metal" or "energy"
		engine.resources[teamID] = engine.resources[teamID] or {}
		local held = engine.resources[teamID][name]
		if not held then
			held = { level = 1000, sent = 0, received = 0 }
			engine.resources[teamID][name] = held
		end
		return held
	end

	--- Move `amount` of `letter` ("m" or "e") from one team to another the way
	-- `outcome` says. "allowed" asks the logger and moves it, counting it as
	-- sent and received, as a share order does, which sends no more than the
	-- giving team holds. "everything" asks and moves it
	-- counting nothing, as giving everything away does. "refused" is a game's
	-- gadget refusing it, and a handler asks the logger last, so the logger is
	-- never asked. A number is a game that refused and sent that much itself
	-- with Spring.ShareTeamResource, which asks nobody. Returns what the logger
	-- answered, if it was asked.
	function engine.share(from, to, letter, amount, outcome)
		local answer
		if outcome == "allowed" then
			amount = math.min(amount, engine.resource(from, letter).level)
		end
		if outcome == "allowed" or outcome == "everything" then
			answer = engine.synced:AllowResourceTransfer(from, to, letter, amount)
		end
		local held, got = engine.resource(from, letter), engine.resource(to, letter)
		local moved = outcome == "allowed" and amount or type(outcome) == "number" and outcome or nil
		if moved then
			held.level, held.sent = held.level - moved, held.sent + moved
			got.level, got.received = got.level + moved, got.received + moved
		elseif outcome == "everything" then
			held.level, got.level = held.level - amount, got.level + amount
		end
		return answer
	end

	--- Hit a unit, the way the engine does: the damage comes off its health
	-- first, and UnitDamaged is called after. `attackerID` is nothing for
	-- damage nothing dealt, such as water. `paralyzer` is paralysis and takes
	-- no health. `options.attackerFirst` passes the attacker before the
	-- projectile, as Zero-K's gadget handler does, and the projectile is
	-- `options.projectileID` or -1.
	function engine.damage(unitID, damage, attackerID, paralyzer)
		local unit = engine.units[unitID]
		local attacker = attackerID and engine.units[attackerID]
		if not paralyzer then
			unit.health = (unit.health or 100) - damage
		end
		local projectileID = options.projectileID or -1
		local attackerDefID, attackerTeam = attacker and attacker.defID, attacker and attacker.team
		if options.attackerFirst then
			engine.synced:UnitDamaged(unitID, unit.defID, unit.team, damage, paralyzer or false, 7,
				attackerID, attackerDefID, attackerTeam, projectileID)
		else
			engine.synced:UnitDamaged(unitID, unit.defID, unit.team, damage, paralyzer or false, 7, projectileID,
				attackerID, attackerDefID, attackerTeam)
		end
	end

	--- Simulate every frame up to and including `frame`. GameFramePost is the
	-- last thing the engine calls in a frame.
	function engine.runTo(frame)
		while engine.frame < frame do
			engine.frame = engine.frame + 1
			engine.synced:GameFrame(engine.frame)
			engine.synced:GameFramePost(engine.frame)
		end
	end

	--- Destroy a unit. `attackerID` is nothing for a unit that died of something
	-- other than an attack, which is how the engine reports a self destruct.
	function engine.destroy(unitID, attackerID, weaponDefID)
		local unit = engine.units[unitID]
		local attacker = attackerID and engine.units[attackerID]
		engine.synced:UnitDestroyed(unitID, unit.defID, unit.team, attackerID,
			attacker and attacker.defID, attacker and attacker.team, weaponDefID)
		engine.units[unitID] = nil
	end

	--- Destroy a unit that the engine goes on holding, as it does for one
	-- playing a death animation.
	function engine.kill(unitID, attackerID, weaponDefID)
		local unit = engine.units[unitID]
		unit.dead = true
		local attacker = attackerID and engine.units[attackerID]
		engine.synced:UnitDestroyed(unitID, unit.defID, unit.team, attackerID,
			attacker and attacker.defID, attacker and attacker.team, weaponDefID)
	end

	return engine
end

return M
