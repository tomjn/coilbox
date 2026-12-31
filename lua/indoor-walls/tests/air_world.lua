-- The world for `air_test.lua` and `air_cost.lua`: the walls gadget and the one for aircraft
-- against stub engine calls, and aircraft that move about as the engine moves them.
--
-- A gunship moves as CHoverAirMoveType has it and a plane as CStrafeAirMoveType, both without
-- what makes no difference to a wall: banks, loops and bumps.

local FOLDER = (arg[0]:match("^(.*)/tests/[^/]+$") or ".") .. "/luagaia/gadgets/"

local M = {}

local function hyp(x, z)
	return math.sqrt(x * x + z * z)
end

-- The middle of each quarter of a square, as part of the square.
local MIDDLES = { { 0.5, 0.2 }, { 0.8, 0.5 }, { 0.5, 0.8 }, { 0.2, 0.5 } }

function M.data(across, down, kind, doors)
	local rows = {}
	for j = 0, down - 1 do
		local row = {}
		for i = 0, across - 1 do
			for q = 1, 4 do
				row[#row + 1] = kind(i + MIDDLES[q][1], j + MIDDLES[q][2])
			end
		end
		rows[j + 1] = table.concat(row)
	end
	return { cell = 64, across = across, down = down, height = 400, ceiling = 57, rows = rows, doors = doors }
end

-- The aircraft of Splinter Faction: how wide the wings are, and for some how they fly. Widths
-- are those of the models. Speeds are in elmos a second. `circle` is half as wide as the circle
-- that a plane flies: for `fedfalcon` as seen in a match, for the others worked out.
local function plane(name, wings, speed, circle, more)
	local def = {
		name = name,
		canFly = true,
		isStrafingAirUnit = true,
		weapons = { { weaponDef = 1 } },
		speed = speed,
		circle = circle,
		wantedHeight = 150,
		useSmoothMesh = true,
		model = { minx = -wings / 2, maxx = wings / 2 },
		xsize = 6,
		zsize = 6,
	}
	for k, v in pairs(more or {}) do
		def[k] = v
	end
	return def
end
local function ship(name, wings, speed, acc, more)
	local def = plane(name, wings, speed, nil, more)
	def.isStrafingAirUnit, def.acc = nil, acc
	return def
end

function M.newDefs()
	local defs = {
		{ name = "bot", weapons = {}, xsize = 2, zsize = 2, speed = 60 },
		{ name = "airplant", isFactory = true, weapons = {}, xsize = 12, zsize = 12, speed = 0, isImmobile = true },
		ship("lozgnat", 33, 247, 0.3),
		ship("lozwasp", 35, 247, 0.3),
		ship("lozdragonfly", 38, 247, 0.3, { wantedHeight = 75 }),
		ship("lozbumblebee", 47, 220, 0.3),
		ship("lozairengineer", 54, 150, 0.1),
		ship("lozcrane", 56, 200, 0.2),
		ship("lozhornet", 58, 200, 0.2),
		ship("fedairengineer", 61, 150, 0.1),
		ship("fedcondor", 66, 240, 0.2, { wantedHeight = 125, isTransport = true }),
		ship("fedeagle", 131, 120, 0.15, { radius = 64, mid = 1 }),
		ship("loztitan", 131, 120, 0.15),
		plane("fedswift", 34, 285, 203),
		plane("fedsparrow", 36, 330, 371),
		plane("fedcrow", 43, 261, 272, { isBomberAirUnit = true }),
		plane("fedhawk", 62, 255, 342),
		plane("fedfalcon", 86, 420, 700),
		plane("lozlocust", 100, 192, 270),
		-- One whose model gives no size.
		ship("sizeless", 0, 200, 0.2, { model = { minx = 0, maxx = 0 }, radius = 30 }),
	}
	local ids = {}
	for id, def in ipairs(defs) do
		def.id = id
		ids[def.name] = id
	end
	return defs, ids
end

local CMD = {
	STOP = 0,
	INSERT = 1,
	REMOVE = 2,
	WAIT = 5,
	MOVE = 10,
	PATROL = 15,
	FIGHT = 16,
	ATTACK = 20,
	AREA_ATTACK = 21,
	GUARD = 25,
	REPAIR = 40,
	LOAD_UNITS = 75,
	UNLOAD_UNIT = 81,
	OPT_INTERNAL = 8,
	OPT_SHIFT = 32,
	OPT_ALT = 128,
}
M.CMD = CMD

function M.newWorld(roomsData, options)
	options = options or {}
	local UnitDefs, ids = M.newDefs()
	local world = {
		units = {},
		frame = 0,
		calls = 0,
		ids = ids,
		defs = UnitDefs,
		handlers = {},
		removed = {},
		errors = {},
		crossings = 0,
		given = {},
		neverStops = false,
	}
	local lib, grid, air, walls
	local tags = 0
	local function unit(id)
		return world.units[id]
	end
	local function height(x, z)
		local kind = lib.kindAt(grid, x, z)
		if kind == 3 then
			return 448
		elseif kind == 4 then
			return 20
		end
		return 400
	end
	world.height = height

	local function setAir(id, u)
		local inAir = u.y - height(u.x, u.z) > 1
		if inAir ~= (u.inAir or false) then
			u.inAir = inAir
			if inAir then
				air:UnitEnteredAir(id, u.def, 0)
			else
				air:UnitLeftAir(id, u.def, 0)
			end
		end
	end

	-- Orders, as CCommandAI::GiveAllowedCommand has them.
	local function order(id, params, options)
		tags = tags + 1
		return { id = id, params = params, options = options, tag = tags }
	end
	local function finish(id, u)
		local done = table.remove(u.queue, 1)
		if done and (done.id == CMD.PATROL or u.repeats) then
			u.queue[#u.queue + 1] = done
		end
		if not u.queue[1] and air.UnitIdle then
			air:UnitIdle(id, u.def, 0)
		end
	end
	local function giveOrder(id, cmd, params, opts)
		local u = unit(id)
		world.given[#world.given + 1] = { unit = id, cmd = cmd, params = params, opts = opts }
		if not air:AllowCommand(id, u.def, 0, cmd, params, opts) then
			return false
		end
		if cmd == CMD.INSERT then
			local own = {}
			for n = 4, #params do
				own[n - 3] = params[n]
			end
			assert(opts == CMD.OPT_ALT, "a place in the queue and not a tag")
			table.insert(u.queue, params[1] + 1, order(params[2], own, params[3]))
			u.fresh = true
		elseif cmd == CMD.REMOVE then
			for n = #u.queue, 1, -1 do
				if u.queue[n].tag == params[1] then
					table.remove(u.queue, n)
					u.fresh = true
				end
			end
		elseif cmd == CMD.STOP then
			u.queue = {}
			u.goal = { u.x, u.z }
		else
			if opts ~= CMD.OPT_SHIFT then
				u.queue = {}
			end
			-- CCommandAI::CancelCommands: a second one at the same place takes the first back.
			for n = #u.queue, 1, -1 do
				local at = u.queue[n].params
				if u.queue[n].id == cmd and at[3] and params[3] and hyp(at[1] - params[1], at[3] - params[3]) < 17 then
					table.remove(u.queue, n)
					return true
				end
			end
			u.queue[#u.queue + 1] = order(cmd, params, opts)
			u.fresh = true
		end
		return true
	end
	world.order = giveOrder

	local Spring = {
		Echo = function() end,
		GetGameFrame = function()
			return world.frame
		end,
		GetAllUnits = function()
			local all = {}
			for id in pairs(world.units) do
				all[#all + 1] = id
			end
			return all
		end,
		GetAllyTeamList = function()
			return { 0, 1 }
		end,
		GetGlobalLos = function()
			return false
		end,
		GetUnitAllyTeam = function(id)
			return unit(id).ally or 0
		end,
		GetUnitDefID = function(id)
			return unit(id).def
		end,
		ValidUnitID = function(id)
			return unit(id) ~= nil
		end,
		GetUnitPosition = function(id, mid)
			local u = unit(id)
			if not u then
				return nil
			end
			if mid then
				local up = u.y + (UnitDefs[u.def].mid or 15)
				return u.x, u.y, u.z, u.x, up, u.z, u.x, up, u.z
			end
			return u.x, u.y, u.z
		end,
		GetUnitVelocity = function(id)
			local u = unit(id)
			return u.vx, u.vy, u.vz, math.sqrt(u.vx ^ 2 + u.vy ^ 2 + u.vz ^ 2)
		end,
		GetUnitVectors = function(id)
			local u = unit(id)
			-- Its nose is 1 long and `lean` is how far its right side is up, at right angles to the nose.
			local long = hyp(u.fx, u.fz)
			local x, z, up = u.fx / long, u.fz / long, u.lean / long
			local flat = math.sqrt(1 - up * up)
			return { u.fx, u.fy, u.fz },
				{ 0, 1, 0 },
				{ -z * flat - x * u.fy * up, u.lean, x * flat - z * u.fy * up }
		end,
		GetGroundHeight = height,
		GetUnitTransporter = function(id)
			return unit(id).carrier
		end,
		GetUnitIsBeingBuilt = function(id)
			return unit(id).unfinished or false
		end,
		GetUnitIsStunned = function(id)
			return unit(id).stunned or false, unit(id).stunned or false, false
		end,
		GetUnitBuildFacing = function(id)
			return unit(id).facing or 0
		end,
		GetUnitSensorRadius = function()
			return 600
		end,
		GetUnitRadius = function(id)
			return UnitDefs[unit(id).def].radius or 30
		end,
		GetUnitStates = function(id)
			return { autoland = unit(id).autoland ~= false, ["repeat"] = unit(id).repeats or false }
		end,
		GetUnitWeaponTarget = function()
			return 0
		end,
		GetUnitCollisionVolumeData = function() end,
		SetUnitMidAndAimPos = function() end,
		SetUnitLosMask = function(id, ally, mask)
			unit(id).hidden = mask.los
		end,
		SetUnitLosState = function() end,
		SetUnitMoveGoal = function(id, x, _, z)
			local u = unit(id)
			assert(not u.scripted, "a goal for a unit that a script moves")
			if u.state == "landed" or u.state == "landing" then
				u.state = "takeoff"
			end
			u.goal = { x, z }
		end,
		SetUnitLandGoal = function(id, x, y, z, radius)
			local u = unit(id)
			assert(not u.scripted, "a place to land for a unit that a script moves")
			assert(math.abs(y - height(x, z)) < 0.01, "a place to land in the air")
			u.state, u.land, u.landRadius = "landing", { x, z }, radius or 100
			u.landed = { x, z }
		end,
		GetUnitCurrentCommand = function(id, n)
			local o = unit(id).queue[n or 1]
			if o then
				return o.id, o.options, o.tag, unpack(o.params)
			end
		end,
		GetUnitCommands = function(id, n)
			local out = {}
			for k = 1, n < 0 and #unit(id).queue or math.min(n, #unit(id).queue) do
				out[k] = unit(id).queue[k]
			end
			return out
		end,
		GiveOrderToUnit = function(...)
			-- Units take only orders of theirs, and the gadget has to see its own too.
			giveOrder(...)
		end,
		SetUnitPosition = function(id, x, y, z)
			local u = unit(id)
			u.x, u.y, u.z = x, y, z
			u.jumped = true
		end,
		SetUnitVelocity = function(id, vx, vy, vz)
			local u = unit(id)
			assert(vx == vx and vy == vy and vz == vz, "a speed that is no number")
			u.vx, u.vy, u.vz = vx, vy, vz
		end,
		SetUnitDirection = function(id, fx, fy, fz, rx, ry, rz)
			local u = unit(id)
			assert(fx == fx and fz == fz, "a direction that is no number")
			assert(math.abs(rx * rx + ry * ry + rz * rz - 1) < 0.01, "a right side that is not 1 long")
			local long = math.sqrt(fx * fx + fy * fy + fz * fz)
			-- The engine stops with an error on two that are not at right angles.
			assert(math.abs(fx * rx + fy * ry + fz * rz) / long < 1e-4, "a front and a right side that are not at right angles")
			u.fx, u.fy, u.fz, u.lean = fx / long, fy / long, fz / long, ry
		end,
		GetUnitMoveTypeData = function(id)
			local u = unit(id)
			if u.scripted then
				return { name = "script" }
			end
			return { aircraftState = u.state, wantedHeight = u.wanted }
		end,
		GetUnitPhysicalState = function(id)
			return unit(id).crashing and 1024 + 16 or 16
		end,
		DestroyUnit = function(id)
			unit(id).dead = true
			world.kill(id)
		end,
		GetGroundBlocked = function(x1, z1, x2, z2)
			world.looks = (world.looks or 0) + 1
			if world.isFull then
				return "feature", 1
			end
			for id, u in pairs(world.units) do
				if u.blocks and u.x > x1 and u.x < x2 and u.z > z1 and u.z < z2 then
					return "unit", id
				end
			end
			return false
		end,
		MoveCtrl = {
			IsEnabled = function(id)
				return unit(id).scripted or false
			end,
			Enable = function(id)
				local u = unit(id)
				if not u.scripted then
					u.scripted, u.velocity, u.mark = true, { 0, 0, 0 }, 0
				end
			end,
			-- CUnit::DisableScriptMoveType sets the goal to where the unit is and stops it.
			Disable = function(id)
				local u = unit(id)
				if u.scripted then
					u.scripted, u.velocity = nil, nil
					u.goal = { u.x, u.z }
					if u.state == "flying" and UnitDefs[u.def].isStrafingAirUnit and u.autoland ~= false then
						u.state, u.land, u.landRadius = "landing", nil, nil
					end
				end
			end,
			SetTag = function(id, tag)
				unit(id).mark = tag
			end,
			GetTag = function(id)
				return unit(id).mark
			end,
			SetNoBlocking = function(id, is)
				unit(id).blocks = not is
			end,
			SetVelocity = function(id, vx, vy, vz)
				local u = unit(id)
				assert(u.scripted, "MoveCtrl for a unit that has none")
				assert(vx == vx and vy == vy and vz == vz, "a speed that is no number")
				u.velocity = { vx, vy, vz }
				u.vx, u.vy, u.vz = vx, vy, vz
			end,
			SetAirMoveTypeData = function(id, data)
				local u = unit(id)
				assert(not u.scripted and UnitDefs[u.def].isStrafingAirUnit, "the wrong kind of aircraft")
				u.wanted, u.smooth = data.wantedHeight, data.useSmoothMesh
			end,
			SetGunshipMoveTypeData = function(id, data)
				local u = unit(id)
				assert(not u.scripted and not UnitDefs[u.def].isStrafingAirUnit, "the wrong kind of aircraft")
				u.wanted, u.smooth = data.wantedHeight, data.useSmoothMesh
			end,
		},
	}
	-- Counts what the gadgets ask the engine.
	for name, f in pairs(Spring) do
		if type(f) == "function" then
			Spring[name] = function(...)
				world.calls = world.calls + 1
				return f(...)
			end
		end
	end

	local GG = {}
	local function load(file)
		local env = {
			math = setmetatable({
				-- For a b with one bit.
				bit_and = function(a, b)
					return math.floor(a / b) % 2 * b
				end,
			}, { __index = math }),
			string = string,
			table = table,
			pairs = pairs,
			ipairs = ipairs,
			next = next,
			tostring = tostring,
			type = type,
			select = select,
			gadget = {},
			GG = GG,
			UnitDefs = UnitDefs,
			WeaponDefs = { { name = "gun", type = "BeamLaser" } },
			Game = {
				gravity = 130,
				gameSpeed = 30,
				mapSizeX = roomsData and roomsData.across * 64 or 1024,
				mapSizeZ = roomsData and roomsData.down * 64 or 1024,
			},
			CMD = CMD,
			VFS = {
				MAP = "m",
				FileExists = function()
					return roomsData ~= nil
				end,
				Include = function()
					return roomsData
				end,
			},
			Script = { SetWatchWeapon = function() end },
			SendToUnsynced = function() end,
			gadgetHandler = {
				IsSyncedCode = function()
					return not options.unsynced
				end,
				RegisterGlobal = function(_, name, value)
					world.handlers[name] = value
				end,
				DeregisterGlobal = function() end,
				RemoveGadget = function()
					world.removed[file] = true
				end,
			},
			Spring = Spring,
		}
		local chunk = assert(loadfile(FOLDER .. file))
		setfenv(chunk, env)
		chunk()
		return env.gadget
	end

	walls = load("coilbox_walls.lua")
	air = load("coilbox_walls_air.lua")
	world.air, world.walls, world.GG = air, walls, GG
	if options.unsynced then
		return world
	end
	lib = walls.internals
	if roomsData then
		grid = lib.newGrid(roomsData)
	end
	world.lib = air.internals

	function world.new(id, def, x, z, more)
		local d = UnitDefs[ids[def] or def]
		local u = {
			def = d.id,
			x = x,
			z = z,
			vx = 0,
			vy = 0,
			vz = 0,
			fx = 0,
			fy = 0,
			fz = 1,
			lean = 0,
			queue = {},
			state = "landed",
			wanted = (d.wantedHeight or 0) * (d.isStrafingAirUnit and 1.5 or 1),
			smooth = d.useSmoothMesh,
			nearest = 1e9,
			tip = 1e9,
			blocks = not d.canFly,
		}
		for k, v in pairs(more or {}) do
			u[k] = v
		end
		u.def = d.id
		if u.air then
			u.state = "flying"
			u.y = height(x, z) + (u.air == true and u.wanted or u.air)
			u.inAir = true
		end
		u.y = u.y or height(x, z)
		world.units[id] = u
		return u
	end
	for id, u in pairs(options.units or {}) do
		world.new(id, u.def, u.x, u.z, u)
	end
	assert(walls:GetInfo().layer < air:GetInfo().layer)
	walls:Initialize()
	air:Initialize()
	world.ask = world.handlers.CoilboxWalls

	function world.add(id, def, x, z, more)
		local u = world.new(id, def, x, z, more)
		walls:UnitCreated(id, u.def, 0)
		air:UnitCreated(id, u.def, 0)
		if u.inAir then
			air:UnitEnteredAir(id, u.def, 0)
		end
		return u
	end

	function world.kill(id)
		walls:UnitDestroyed(id)
		air:UnitDestroyed(id)
		world.units[id] = nil
	end

	-- A unit that a factory has finished, as CFactory does it.
	function world.build(id, def, factoryID, rally)
		local f = unit(factoryID)
		local u = world.new(id, def, f.x, f.z, { unfinished = true, fx = 0, fz = 1 })
		walls:UnitCreated(id, u.def, 0)
		air:UnitCreated(id, u.def, 0)
		world.run(20)
		u.unfinished = nil
		local at = rally or { f.x, f.z + 64 * 4 + 40 * 4 }
		f.queue = rally and { order(CMD.MOVE, { at[1], 400, at[2] }, 0) } or {}
		giveOrder(id, CMD.MOVE, { at[1], 400, at[2] }, CMD.OPT_SHIFT)
		if air.UnitFromFactory then
			air:UnitFromFactory(id, u.def, 0, factoryID, f.def, false)
		end
		return u
	end

	-- What a unit does about its orders, every 15 frames.
	local function think(id, u)
		local d = UnitDefs[u.def]
		-- CAirCAI::AirAutoGenerateTarget, which asks without a priority and puts the order in by itself.
		local enemy = u.enemy
		if enemy and not u.queue[1] and not u.scripted and unit(enemy) then
			if walls:AllowWeaponTarget(id, enemy, 1, 1, nil) and air:AllowWeaponTarget(id, enemy, 1, 1, nil) then
				u.queue[1] = order(CMD.ATTACK, { enemy }, CMD.OPT_INTERNAL)
				world.attacks = (world.attacks or 0) + 1
			end
		end
		if d.isStrafingAirUnit and not u.scripted then
			while u.queue[1] and u.queue[1].till and u.queue[1].till < world.frame do
				table.remove(u.queue, 1)
			end
			-- CAirCAI::ExecuteGuard, which moves to where the unit is for 60 frames.
			local guarded = u.queue[1] and u.queue[1].id == CMD.GUARD and unit(u.queue[1].params[1])
			if guarded then
				local move = order(CMD.MOVE, { guarded.x, guarded.y, guarded.z }, CMD.OPT_INTERNAL)
				move.till = world.frame + 60
				table.insert(u.queue, 1, move)
			end
		end
		local o = u.queue[1]
		if not o or u.scripted or not d.canFly then
			return
		end
		local x, z = o.params[1], o.params[3]
		if not z then
			local target = x and unit(x)
			if not target then
				finish(id, u)
				return
			end
			x, z = target.x, target.z
		end
		local far = hyp(x - u.x, z - u.z)
		if d.isStrafingAirUnit then
			if u.state == "landed" or u.state == "landing" then
				u.state = "takeoff"
			end
			u.goal = { x, z }
			if o.id ~= CMD.ATTACK and (far < 128 or hyp(u.x + u.vx * 8 - x, u.z + u.vz * 8 - z) < 127) then
				finish(id, u)
			end
		else
			if u.state == "landed" or u.state == "landing" then
				u.state = "takeoff"
			end
			if o.id == CMD.ATTACK and far < 200 then
				u.goal = { u.x, u.z }
			else
				u.goal = { x, z }
			end
			if o.id == CMD.MOVE and far < 12 then
				finish(id, u)
			end
		end
	end

	local function up(u, d, step)
		-- The engine looks at the ground ahead as well, and at a smooth one that the walls lift.
		local brake = d.acc and 2 * hyp(u.vx, u.vz) / d.acc or 0
		local under = math.max(height(u.x, u.z), height(u.x + u.vx * brake, u.z + u.vz * brake))
		if u.smooth and lib.kindAt(grid, u.x, u.z) == 2 then
			under = under + 40
		end
		local want = under + u.wanted - u.y
		-- What it has of a speed up or down changes slowly.
		local vy = math.max(-step, math.min(step, want))
		u.vy = u.vy + math.max(-0.45, math.min(0.21, vy - u.vy))
	end

	local function fly(id, u)
		local d = UnitDefs[u.def]
		if u.land and u.state == "landing" and hyp(u.land[1] - u.x, u.land[2] - u.z) < u.landRadius then
			local down = math.min(3, u.y - height(u.x, u.z))
			u.vx, u.vy, u.vz = 0, -down, 0
			if down < 0.01 then
				u.state, u.land, u.vy = "landed", nil, 0
			end
			u.y = u.y - down
			return
		end
		if u.state == "landed" then
			u.vx, u.vz = 0, 0
			u.vy = u.y > height(u.x, u.z) and u.vy - 0.14 or 0
			u.y = math.max(height(u.x, u.z), u.y + u.vy)
			return
		end
		local goal = u.state == "landing" and u.land or u.goal
		if d.isStrafingAirUnit then
			local speed = d.speed / 30
			if u.state == "takeoff" then
				u.vy = math.min(4, u.vy + 0.2)
				if u.y - height(u.x, u.z) > u.wanted * 0.4 then
					u.vx, u.vz = u.vx + u.fx * 0.2, u.vz + u.fz * 0.2
				end
				if u.y - height(u.x, u.z) > u.wanted or hyp(u.vx, u.vz) > speed * 0.8 then
					u.state = "flying"
				end
			else
				goal = goal or { u.x + u.fx * 100, u.z + u.fz * 100 }
				local gx, gz = goal[1] - u.x, goal[2] - u.z
				local pull = math.atan2(u.fx * gz - u.fz * gx, u.fx * gx + u.fz * gz)
				local most = speed / d.circle
				local t = math.max(-most, math.min(most, pull))
				u.fx, u.fz = u.fx * math.cos(t) - u.fz * math.sin(t), u.fx * math.sin(t) + u.fz * math.cos(t)
				u.vx = (u.vx + u.fx * speed * 0.138) * 0.879
				u.vz = (u.vz + u.fz * speed * 0.138) * 0.879
				up(u, d, 3)
			end
		else
			local top = d.speed / 30
			local wx, wz = 0, 0
			if goal then
				local gx, gz = goal[1] - u.x, goal[2] - u.z
				local far = hyp(gx, gz)
				local want = world.neverStops and top or math.min(top, math.sqrt(2 * d.acc * far), far)
				if far > 1 then
					wx, wz = gx / far * want, gz / far * want
				end
			end
			-- When the sphere round it touches the ground, the engine wants it to go up and nowhere else.
			if u.y + (d.mid or 15) - (d.radius or 30) < height(u.x, u.z) then
				wx, wz = 0, 0
			end
			local ax, az = wx - u.vx, wz - u.vz
			local a = hyp(ax, az)
			local s = a > d.acc and d.acc / a or 1
			u.vx, u.vz = u.vx + ax * s, u.vz + az * s
			if u.state == "takeoff" then
				u.state = "flying"
			end
			up(u, d, 3)
		end
		u.x, u.y, u.z = u.x + u.vx, u.y + u.vy, u.z + u.vz
	end

	-- A frame of the engine: the gadgets, then the units.
	function world.step()
		world.frame = world.frame + 1
		if not options.airOnly then
			walls:GameFrame(world.frame)
		end
		air:GameFrame(world.frame)
		for id, u in pairs(world.units) do
			local x, z = u.x, u.z
			if u.last then
				x, z = u.last[1], u.last[2]
			end
			if u.scripted then
				-- The engine looks at an order when it is given, and does nothing with it here.
				u.fresh = nil
				u.x, u.y, u.z = u.x + u.velocity[1], u.y + u.velocity[2], u.z + u.velocity[3]
				u.vx, u.vy, u.vz = u.velocity[1], u.velocity[2], u.velocity[3]
			elseif UnitDefs[u.def].canFly and not u.unfinished then
				if u.fresh or (world.frame + id) % 15 == 0 then
					u.fresh = nil
					think(id, u)
				end
				fly(id, u)
			end
			if UnitDefs[u.def].canFly and not options.fast then
				setAir(id, u)
				local grid = GG.CoilboxWalls.grid
				if lib.trace(grid, x, z, u.x, u.z, false) then
					world.crossings = world.crossings + 1
				end
				local solid = lib.kindAt(grid, u.x, u.z) == 3
				u.nearest = math.min(u.nearest, solid and -1 or (world.lib.clearance(u.x, u.z)))
				-- The corners of its wings.
				local half = air.internals.units[id] and air.internals.units[id].margin - 4 or 0
				local long = hyp(u.fx, u.fz)
				for side = -1, 1, 2 do
					local wx, wz = u.x - u.fz / long * half * side, u.z + u.fx / long * half * side
					u.tip = math.min(
						u.tip,
						(lib.kindAt(grid, wx, wz) == 3 or lib.trace(grid, u.x, u.z, wx, wz, false)) and -1
							or (world.lib.clearance(wx, wz))
					)
				end
				u.last = { u.x, u.z }
			end
		end
		if world.after then
			world.after()
		end
	end

	function world.run(frames, stop)
		for n = 1, frames do
			world.step()
			if stop and stop() then
				return n
			end
		end
		return not stop and frames or nil
	end
	return world
end

return M
