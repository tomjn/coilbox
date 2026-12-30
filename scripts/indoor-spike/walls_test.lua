-- The walls gadget, run against stub engine calls.
--
--   luajit scripts/indoor-spike/walls_test.lua
--
-- It runs in the engine's own Lua too, whose numbers are 32-bit floats.

local root = arg[0]:match("^(.*)/[^/]+$") or "."
local GADGET = root .. "/walls.lua"

local failures, checks = 0, 0
local function check(what, got, want)
	checks = checks + 1
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

local function near(what, got, want, by)
	checks = checks + 1
	if not got or math.abs(got - want) > by then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s within %s"):format(what, tostring(got), tostring(want), tostring(by)))
	end
end

-- ---------------------------------------------------------------------------
-- A grid drawn by hand

-- The middle of each quarter of a square, as part of the square.
local MIDDLES = { { 0.5, 0.2 }, { 0.8, 0.5 }, { 0.5, 0.8 }, { 0.2, 0.5 } }

-- Rows for a map of `across` by `down` squares, where `kind(u, v)` gives the
-- letter for a place in squares.
local function rows(across, down, kind)
	local out = {}
	for j = 0, down - 1 do
		local row = {}
		for i = 0, across - 1 do
			for q = 1, 4 do
				row[#row + 1] = kind(i + MIDDLES[q][1], j + MIDDLES[q][2])
			end
		end
		out[j + 1] = table.concat(row)
	end
	return out
end

local function data(across, down, kind, doors)
	return {
		cell = 64,
		across = across,
		down = down,
		height = 400,
		ceiling = 57,
		rows = rows(across, down, kind),
		doors = doors,
	}
end

-- Two closed rooms with a hall between them, solid round them. The rooms are
-- squares 2 to 6 and 10 to 14 across and 2 to 6 down, the hall squares 6 to 10
-- and 3 to 5. The door stands in the middle of the hall. The second room has a
-- way out to the south, squares 11 to 13.
local function rooms(u, v)
	if v > 2 and v < 6 and ((u > 2 and u < 6) or (u > 10 and u < 14)) then
		return "r"
	end
	if v > 3 and v < 5 and u >= 6 and u <= 10 then
		return "r"
	end
	if v >= 6 and v < 7 and u > 11 and u < 13 then
		return "r"
	end
	if u > 1 and u < 15 and v > 1 and v < 7 then
		return "s"
	end
	return "."
end
local DOOR = { id = "hall", x1 = 512, z1 = 192, x2 = 512, z2 = 320, state = "open", top = 54 }

-- ---------------------------------------------------------------------------
-- The gadget with a pretend engine

local function newWorld(roomsData)
	local world = {
		units = {},
		frame = 1,
		orders = {},
		deleted = {},
		masks = {},
		states = {},
		sent = {},
		projectiles = {},
		handler = {},
		posInLos = true,
	}
	local function unit(id)
		return world.units[id]
	end
	local UnitDefs = {
		-- A bot, a tall commander, a tower that sees from very high up, a gunship, a
		-- bomber, a factory for aircraft.
		{ name = "bot", weapons = { { weaponDef = 1 } }, losHeight = 20, speed = 60 },
		{ name = "tall", weapons = { { weaponDef = 2 } }, losHeight = 20, speed = 60 },
		{ name = "tower", weapons = {}, losHeight = 500, isImmobile = true, speed = 0 },
		{ name = "gunship", weapons = { { weaponDef = 1 } }, canFly = true, speed = 240, losHeight = 20 },
		{
			name = "bomber",
			weapons = { { weaponDef = 4 } },
			canFly = true,
			isStrafingAirUnit = true,
			isBomberAirUnit = true,
			speed = 420,
			losHeight = 20,
			deathExplosion = "crash",
		},
		{ name = "airplant", weapons = {}, isFactory = true, buildOptions = { 5 }, speed = 0 },
		-- A small bot with its eye high over its middle, and a launcher.
		{ name = "periscope", weapons = {}, losHeight = 50, speed = 60 },
		{ name = "launcher", weapons = { { weaponDef = 3 } }, losHeight = 20, speed = 60 },
	}
	local WeaponDefs = {
		{ name = "beam", type = "BeamLaser" },
		{ name = "howitzer", type = "Cannon", projectilespeed = 14, myGravity = 0.2, highTrajectory = 1 },
		{ name = "climber", type = "StarburstLauncher" },
		{ name = "bomb", type = "AircraftBomb" },
		{ name = "crash", type = "Cannon", projectilespeed = 10 },
	}
	local env = {
		math = math,
		string = string,
		table = table,
		pairs = pairs,
		ipairs = ipairs,
		tostring = tostring,
		select = select,
		type = type,
		gadget = {},
		UnitDefs = UnitDefs,
		WeaponDefs = WeaponDefs,
		Game = { mapSizeX = roomsData.across * 64, mapSizeZ = roomsData.down * 64, gravity = 130, gameSpeed = 30 },
		CMD = {
			MOVE = 10,
			PATROL = 15,
			FIGHT = 16,
			ATTACK = 20,
			INSERT = 1,
			REMOVE = 2,
			LOAD_UNITS = 75,
			UNLOAD_UNIT = 81,
			OPT_INTERNAL = 8,
			OPT_ALT = 128,
		},
		VFS = {
			MAP = "m",
			FileExists = function()
				return true
			end,
			Include = function()
				return roomsData
			end,
		},
		Script = { SetWatchWeapon = function() end },
		SendToUnsynced = function(...)
			world.sent[#world.sent + 1] = { ... }
		end,
		gadgetHandler = {
			IsSyncedCode = function()
				return true
			end,
			RegisterGlobal = function(_, name, value)
				world.handler[name] = value
			end,
			DeregisterGlobal = function() end,
			RemoveGadget = function()
				world.removed = true
			end,
		},
	}
	env.Spring = {
		Echo = function() end,
		GetGameFrame = function()
			return world.frame
		end,
		GetAllUnits = function()
			return {}
		end,
		GetAllyTeamList = function()
			return { 0, 1 }
		end,
		GetGroundHeight = function()
			return 400
		end,
		GetGlobalLos = function()
			return false
		end,
		IsPosInLos = function()
			return world.posInLos
		end,
		ValidUnitID = function(id)
			return unit(id) ~= nil
		end,
		GetUnitAllyTeam = function(id)
			return unit(id).ally
		end,
		GetUnitDefID = function(id)
			return unit(id).def
		end,
		GetUnitPosition = function(id, mid)
			local u = unit(id)
			if not u then
				return nil
			end
			if mid then
				return u.x, u.y, u.z, u.x, u.y + u.mid, u.z, u.x, u.y + u.aim, u.z
			end
			return u.x, u.y, u.z
		end,
		GetUnitVelocity = function(id)
			local u = unit(id)
			return u.vx or 0, u.vy or 0, u.vz or 0
		end,
		GetUnitVectors = function(id)
			local u = unit(id)
			local fx, fz = u.fx or 0, u.fz or 1
			return { fx, 0, fz }, { 0, 1, 0 }, { -fz, 0, fx }
		end,
		GetUnitCollisionVolumeData = function(id)
			local u = unit(id)
			return 20, 30, 20, 0, u.volume, 0, 1, 1, 1
		end,
		SetUnitCollisionVolumeData = function(id, _, _, _, _, oy)
			unit(id).volume = oy
		end,
		SetUnitMidAndAimPos = function(id, _, my, _, _, ay)
			unit(id).mid, unit(id).aim = my, ay
		end,
		GetUnitRadius = function(id)
			return unit(id).radius or 30
		end,
		GetUnitSensorRadius = function()
			return 600
		end,
		GetUnitTransporter = function(id)
			return unit(id).carrier
		end,
		GetUnitIsBeingBuilt = function()
			return false
		end,
		GetUnitHealth = function(id)
			return unit(id).health, 1000, unit(id).stun or 0
		end,
		SetUnitHealth = function(id, to)
			if type(to) == "table" then
				unit(id).stun = to.paralyze
			else
				unit(id).health = to
			end
		end,
		GetUnitStates = function(_, asTable)
			if asTable == false then
				return 2, 1, 0, false, false, true, false
			end
			return { autoland = true }
		end,
		GetUnitWeaponTarget = function(id)
			local target = unit(id).target
			if target then
				return 1, unit(id).ordered or false, target
			end
			return 0
		end,
		UnitWeaponHoldFire = function(id)
			unit(id).target = nil
		end,
		GetUnitCurrentCommand = function(id)
			local o = unit(id).order
			if o then
				return o.id, 0, o.tag or 1, o[1], o[2], o[3]
			end
		end,
		GiveOrderToUnit = function(id, cmd, params, opts)
			world.orders[#world.orders + 1] = { unit = id, cmd = cmd, params = params, opts = opts }
		end,
		SetUnitMoveGoal = function(id, x, _, z)
			unit(id).goal = { x, z }
		end,
		SetUnitLandGoal = function(id, x, _, z)
			unit(id).land = { x, z }
		end,
		SetUnitPosition = function(id, x, z)
			unit(id).x, unit(id).z, unit(id).y = x, z, 400
		end,
		SetUnitVelocity = function(id, x, y, z)
			unit(id).vx, unit(id).vy, unit(id).vz = x, y, z
		end,
		SetUnitDirection = function(id, x, _, z)
			unit(id).fx, unit(id).fz = x, z
		end,
		GetUnitMoveTypeData = function(id)
			return { aircraftState = unit(id).falling and "crashing" or "flying" }
		end,
		DestroyUnit = function(id)
			unit(id).dead = true
		end,
		SetUnitLosMask = function(id, ally, mask)
			world.masks[id .. "/" .. ally] = mask.los
		end,
		SetUnitLosState = function(id, ally, state)
			world.states[id .. "/" .. ally] = state.los
		end,
		GetProjectilePosition = function(id)
			local p = world.projectiles[id]
			return p.x, p.y, p.z
		end,
		GetProjectileTarget = function(id)
			local p = world.projectiles[id]
			if p.at then
				return 117, p.at
			end
			return 103, { p.tx, p.ty, p.tz }
		end,
		DeleteProjectile = function(id)
			world.deleted[id] = true
		end,
		MoveCtrl = {
			IsEnabled = function(id)
				return unit(id).scripted or false
			end,
		},
	}
	local chunk = assert(loadfile(GADGET))
	setfenv(chunk, env)
	chunk()
	world.gadget = env.gadget
	world.gadget:Initialize()
	world.ask = world.handler.CoilboxWalls

	function world.add(id, def, ally, x, z, more)
		local u = { def = def, ally = ally, x = x, y = 400, z = z, mid = 15, aim = 15, volume = 0, health = 1000 }
		for k, v in pairs(more or {}) do
			u[k] = v
		end
		world.units[id] = u
		world.gadget:UnitCreated(id, def)
		if u.y > 410 then
			world.gadget:UnitEnteredAir(id)
		end
		return u
	end

	-- Plays a whole sweep, so that every unit is looked at once.
	function world.sweep()
		for _ = 1, 15 do
			world.frame = world.frame + 1
			world.gadget:GameFrame(world.frame)
		end
	end
	return world
end

local world = newWorld(data(16, 9, rooms, { DOOR }))
local lib = world.gadget.internals

-- ---------------------------------------------------------------------------
-- The walk over the grid

do
	local grid = lib.newGrid(data(16, 9, rooms, { DOOR }))
	local function hit(ax, az, bx, bz, sight)
		return lib.trace(grid, ax, az, bx, bz, sight)
	end
	check("a line in a room", hit(150, 150, 370, 370), nil)
	near("a line into the wall north of a room stops at the wall", hit(256, 256, 256, 0), 0.5, 0.001)
	near("and one back in from outside", hit(256, 0, 256, 256), 0.25, 0.001)
	check("over the land outside", hit(10, 10, 1000, 20), nil)
	check("through the hall and the open door", hit(200, 256, 800, 256), nil)
	near("from room to room beside the hall", hit(200, 150, 800, 150), (384 - 200) / 600, 0.001)
	check("off the map", hit(-500, 20, -100, 20), nil)
	check("no length", hit(200, 256, 200, 256), nil)
	-- A line that runs along the face of a wall, and one that just touches a corner.
	check("along the face of a wall", hit(140, 128.5, 370, 128.5), nil)
	near("along the inside of the wall", hit(140, 127, 370, 127), 0, 0.001)
	check("over the corner by less than half an elmo", hit(58.3, 70, 70, 58.3), nil)

	-- Walls at 45 degrees, one square thick from corner to corner, both ways.
	for _, way in ipairs({ 1, -1 }) do
		local slant = lib.newGrid(data(16, 16, function(u, v)
			local along = way == 1 and u - v or 16 - u - v
			return math.abs(along) < 1 and "s" or "."
		end))
		local name = way == 1 and "falling" or "rising"
		local mirror = function(x)
			return way == 1 and x or 1024 - x
		end
		local at = lib.trace(slant, mirror(600), 400, mirror(400), 600)
		-- The near face is x - z = 64, and the line goes from 200 to -200.
		near("the slant " .. name .. ", straight across", at, (200 - 64) / 400, 0.002)
		check(
			"the slant " .. name .. ", beside it",
			lib.trace(slant, mirror(470), 400, mirror(870), 800),
			nil
		)
		-- Every line from one side to the other meets it, at every angle.
		local missed = 0
		for n = 0, 400 do
			local a = 60 + 8.13 * (n % 97)
			local b = 60 + 8.71 * ((n * 31) % 89)
			if not lib.trace(slant, mirror(a + 90.3), a, mirror(b), b + 91.7) then
				missed = missed + 1
			end
		end
		check("lines across the slant " .. name .. " that get through", missed, 0)
	end

	-- The same answer as looking at every half elmo of the line, for many lines.
	local wrong = 0
	local seed = 7
	local function random(n)
		seed = (seed * 137 + 53) % 8191
		return seed / 8191 * n
	end
	for _ = 1, 600 do
		local ax, az, bx, bz = random(1024), random(576), random(1024), random(576)
		local long = math.sqrt((bx - ax) ^ 2 + (bz - az) ^ 2)
		local steps = math.max(1, math.floor(long * 4))
		local slow, run
		run = 0
		for s = 0, steps do
			local t = s / steps
			if lib.kindAt(grid, ax + (bx - ax) * t, az + (bz - az) * t) == 3 then
				run = run + 1
				-- More than the half elmo that a touch may have.
				if run * long / steps > 1.5 then
					slow = t
					break
				end
			else
				run = 0
			end
		end
		local fast = hit(ax, az, bx, bz)
		if slow and (not fast or math.abs(fast - slow) * long > 3) then
			wrong = wrong + 1
		end
		if fast and not slow then
			-- Only a piece too short for the slow look.
			local x = ax + (bx - ax) * fast
			local z = az + (bz - az) * fast
			local deep = 0
			for s = 0, 8 do
				if lib.kindAt(grid, x + (bx - ax) / long * s / 4, z + (bz - az) / long * s / 4) == 3 then
					deep = deep + 1
				end
			end
			if deep > 7 or deep == 0 then
				wrong = wrong + 1
			end
		end
	end
	check("random lines that differ from a slow look", wrong, 0)

	-- Doors.
	grid.doors.hall.state = "shut"
	near("a shut door stops a line where it stands", hit(200, 256, 800, 256), (512 - 200) / 600, 0.001)
	near("and sight", hit(200, 256, 800, 256, true), (512 - 200) / 600, 0.001)
	check("not a line on one side of it", hit(200, 256, 510, 256), nil)
	grid.doors.hall.state = "barrier"
	near("a barrier stops shots", hit(200, 256, 800, 256), (512 - 200) / 600, 0.001)
	check("and not sight", hit(200, 256, 800, 256, true), nil)
	grid.doors.hall.state = "broken"
	check("a broken door is open", hit(200, 256, 800, 256), nil)
end

-- ---------------------------------------------------------------------------
-- The ceiling

do
	local grid = lib.newGrid(data(16, 9, rooms, { DOOR }))
	local function free(ax, ay, az, bx, by, bz, flight)
		return lib.stopped(grid, ax, 400 + ay, az, bx, 400 + by, bz, flight) == nil
	end
	check("a beam through the hall door", free(200, 15, 256, 800, 15, 256), true)
	-- A shell from the land in the south into the room through its open side.
	local flat = { speed = 14, gravity = -0.2, high = false }
	local high = { speed = 14, gravity = -0.2, high = true }
	check("a flat shell in through the open side", free(768, 10, 540, 768, 10, 300, flat), true)
	check("a high shell from the same gun", free(768, 10, 540, 768, 10, 300, high), false)
	check("a climbing missile from the same place", free(768, 10, 540, 768, 10, 300, { climbs = true }), false)
	check("a climbing missile in one room", free(200, 10, 200, 350, 10, 350, { climbs = true }), true)
	check("a high shell in one room", free(200, 10, 200, 350, 10, 350, high), true)
	check("a high shell from room to room over the door", free(200, 10, 256, 800, 10, 256, high), false)
	check("a bomb from beside the building through the open side", free(768, 200, 600, 768, 10, 300), false)
	check("a missile in a low bow through the open side", free(768, 10, 540, 768, 10, 300, { bow = 0.2 }), true)
	check("and in a high one", free(768, 10, 540, 768, 10, 300, { bow = 2 }), false)
	check("between two aircraft across the building", free(256, 200, 10, 256, 200, 560), true)
	check("from an aircraft over the building to the land", free(256, 200, 10, 256, 10, 560), false)

	-- The arc against the engine's own steps: speed first, then the place.
	local a, b = lib.arc(600, 0, 14, -0.2, true)
	-- The engine takes off the fall of each frame before it moves the shell, so this
	-- one comes down a little lower than aimed: half of 0.2 for each of 133 frames.
	near("a level shell lands at its target", a * 600 + b * 600 * 600, 0, 14)
	check("and goes up on the way", a * 300 + b * 300 * 300 > 57, true)
	check("a gun that cannot reach", lib.arc(5000, 0, 14, -0.2, true), nil)
end

-- ---------------------------------------------------------------------------
-- Explosions

do
	local grid = lib.newGrid(data(16, 9, rooms, { DOOR }))
	local function hurts(shot, ex, ez, vx, vz)
		return lib.hurts(grid, shot and { x = shot[1], y = 410, z = shot[2] }, ex, 402, ez, vx, 410, vz)
	end
	check("a hit in the same room", hurts({ 200, 200 }, 350, 350, 350, 340), true)
	check("a shot at the wall hurts who stands beside it", hurts({ 256, 300 }, 256, 115, 270, 145), true)
	check("also along the wall", hurts({ 256, 300 }, 256, 118, 340, 140), true)
	check("and nobody behind it", hurts({ 256, 300 }, 256, 115, 256, 50), false)
	check("a shell that comes over the wall", hurts({ 256, 20 }, 256, 200, 256, 210), false)
	check("does hurt who stands outside at the wall", hurts({ 256, 20 }, 256, 100, 256, 50), true)
	check("a unit that dies in the room", hurts(nil, 200, 200, 220, 210), true)
	check("a unit that dies outside", hurts(nil, 256, 50, 256, 140), false)
	check("a unit that dies in the ground of the wall", hurts(nil, 256, 120, 256, 140), true)
	check("splash round the corner of the hall", hurts({ 200, 256 }, 700, 256, 700, 330), true)
end

-- ---------------------------------------------------------------------------
-- Where aircraft may fly

-- One building of 8 by 4 squares in the middle of a map of 48 by 48.
local function block(u, v)
	if u > 20 and u < 28 and v > 22 and v < 26 then
		return (u > 21 and u < 27 and v > 23 and v < 25) and "r" or "s"
	end
	-- Solid with no room in it is no building.
	if u > 2 and u < 4 and v > 2 and v < 4 then
		return "s"
	end
	return "."
end
local open = lib.newGrid(data(48, 48, block))
local field = lib.newField(open)
do
	near("beside the building", lib.distanceAt(field, 1536, 22 * 64 - 200), 200, 6)
	near("at its corner", lib.distanceAt(field, 20 * 64 - 150, 22 * 64 - 200), 250, 8)
	check("inside", lib.distanceAt(field, 1536, 1536) < -50, true)
	check("solid without a room counts for nothing", lib.distanceAt(field, 192, 192) > 1000, true)
	local nx, nz = lib.outward(field, 1536, 22 * 64 - 100)
	near("out is north, north of it", nz, -1, 0.05)
	near("and not to a side", nx, 0, 0.05)
	local x, z = lib.placeOutside(field, 1536, 1500, 100, 3072, 3072)
	near("the nearest place outside", z, 22 * 64 - 100, 20)
	near("is straight out", x, 1536, 20)

	check("a line past the building", lib.lineFree(field, 200, 1200, 2800, 1200, 64), true)
	check("a line through it", lib.lineFree(field, 200, 1536, 2800, 1536, 64), false)
	check("a line away from its wall", lib.lineFree(field, 1536, 22 * 64 - 30, 1536, 200, 64), true)

	local corners = lib.wayRound(field, 1536, 900, 1536, 2200, 120, 3072, 3072)
	check("there is a way round", corners ~= nil and #corners >= 1, true)
	local px, pz, clear = 1536, 900, true
	for _, c in ipairs(corners or {}) do
		clear = clear and lib.lineFree(field, px, pz, c.x, c.z, 100)
		px, pz = c.x, c.z
	end
	check("and all of it is free", clear and lib.lineFree(field, px, pz, 1536, 2200, 100), true)
	check("with few corners", #corners <= 4, true)
	local cut = lib.newField(lib.newGrid(data(48, 48, function(u, v)
		return v > 22 and v < 26 and "r" or "."
	end)))
	check("none round a building from edge to edge", lib.wayRound(cut, 1536, 900, 1536, 2200, 76, 3072, 3072), nil)

	-- A bay 600 wide in a building is closed to planes and open to gunships.
	local bay = lib.newGrid(data(48, 48, function(u, v)
		if u > 15 and u < 33 and v > 20 and v < 34 then
			if u > 19.3 and u < 28.7 and v < 31 then
				return "."
			end
			return v > 32 and "r" or "s"
		end
		return "."
	end))
	local inBay = { 1536, 1600 }
	check("a gunship may be in the bay", lib.distanceAt(lib.newField(bay), inBay[1], inBay[2]) > 200, true)
	check("a plane may not", lib.distanceAt(lib.newField(bay, lib.PLANE_GAP), inBay[1], inBay[2]) < 0, true)
	near("a plane beside a straight wall is not kept off further", lib.distanceAt(lib.newField(bay, lib.PLANE_GAP), 1536, 34 * 64 + 100), 100, 12)
end

-- A plane in a bay that is closed to planes is still kept off its walls.
do
	local w = newWorld(data(48, 48, function(u, v)
		if u > 15 and u < 33 and v > 20 and v < 34 then
			if u > 19.3 and u < 28.7 and v < 31 then
				return "."
			end
			return v > 32 and "r" or "s"
		end
		return "."
	end))
	local plane = w.add(1, 5, 0, 1536, 1600, { y = 550, vx = 14, vz = 0, fx = 1, fz = 0 })
	local gap = lib.newField(lib.newGrid(data(48, 48, function(u, v)
		return u > 15 and u < 33 and v > 20 and v < 34 and not (u > 19.3 and u < 28.7 and v < 31) and "r" or "."
	end)))
	local nearest = 1e9
	for _ = 1, 200 do
		w.frame = w.frame + 1
		w.gadget:GameFrame(w.frame)
		plane.x, plane.z = plane.x + plane.vx, plane.z + plane.vz
		nearest = math.min(nearest, lib.distanceAt(gap, plane.x, plane.z))
	end
	-- Ordered to a place behind the wall of the bay.
	plane.x, plane.z, plane.vx, plane.vz = 1536, 1700, 0, -14
	plane.order = { id = 10, 2600, 400, 1700 }
	w.orders = {}
	w.sweep()
	check("it is sent out by the mouth of the bay", w.orders[1] ~= nil and w.orders[1].params[6] < 1500, true)
	check("a plane that starts in a closed bay stays off its walls", nearest > 0, true)
	if nearest <= 0 then
		print("  it came to " .. nearest)
	end
end

-- Planes, flown with their own turn towards a goal behind the wall. This repeats
-- what each does, not the engine: the turn that a plane makes by itself is its
-- speed through the circle that it needs from head on (the table in the plan).
do
	local PLANES = {
		{ "swift", 9.5, 203 },
		{ "sparrow", 11.0, 371 },
		{ "crow", 8.7, 272 },
		{ "hawk", 8.5, 342 },
		{ "locust", 6.4, 270 },
		{ "falcon", 14.0, 1236 },
	}
	local wall = lib.newField(lib.newGrid(data(48, 48, function(u, v)
		return v > 24 and v < 40 and u > 2 and u < 46 and "r" or "."
	end)), lib.PLANE_GAP)
	local worst, sharpest = -1e9, 0
	for _, plane in ipairs(PLANES) do
		local speed = plane[2]
		for _, angle in ipairs({ 90, 60, 30 }) do
			local a = math.rad(angle)
			local x, z = 1536 - math.cos(a) * 900, 24 * 64 - 64 - math.sin(a) * 900
			local vx, vz = math.cos(a) * speed, math.sin(a) * speed
			local side
			for _ = 1, 900 do
				-- Its own turn, to a goal deep in the building.
				local gx, gz = 1536 - x, 2100 - z
				local long = math.sqrt(gx * gx + gz * gz)
				local cross = (vx * gz - vz * gx) / (speed * long)
				local dot = (vx * gx + vz * gz) / (speed * long)
				local want = math.atan2(cross, dot)
				local own = speed / plane[3]
				local t = math.max(-own, math.min(own, want))
				vx, vz = vx * math.cos(t) - vz * math.sin(t), vx * math.sin(t) + vz * math.cos(t)
				-- The gadget's.
				local d = lib.distanceAt(wall, x, z) - lib.EDGE
				if d < 700 then
					local nx, nz = lib.outward(wall, x, z)
					local turn
					turn, side = lib.planeTurn(d, nx, nz, vx, vz, 0, -vz, vx, side)
					sharpest = math.max(sharpest, math.abs(turn))
					vx, vz = vx * math.cos(turn) - vz * math.sin(turn), vx * math.sin(turn) + vz * math.cos(turn)
				end
				x, z = x + vx, z + vz
				worst = math.max(worst, -(lib.distanceAt(wall, x, z) - lib.EDGE))
			end
		end
	end
	-- The smallest scout pulls back hardest and gets 16 over. The edge is 64 from the
	-- solid, so that is still nowhere near a wall.
	check("a plane whose goal stays behind the wall comes near it", worst < 20, true)
	if worst >= 20 then
		print("  over the edge by " .. worst)
	end
	check("and turns by at most 6 degrees a frame", sharpest <= math.rad(6) + 1e-6, true)

	-- Gunships push at the wall with their full thrust. Speed and thrust are those
	-- of a fast gunship and of an air engineer, which brakes at 0.1 by itself.
	for _, ship in ipairs({ { 8.25, 0.3 }, { 5, 0.1 } }) do
		local z, v, over = 24 * 64 - 64 - 500, ship[1], -1e9
		for _ = 1, 900 do
			v = math.min(ship[1], v + ship[2])
			local d = lib.distanceAt(wall, 1536, z) - lib.EDGE
			local nx, nz = lib.outward(wall, 1536, z)
			local _, slow = lib.gunshipSpeed(d, nx, nz, 0, v)
			v = slow
			z = z + v
			over = math.max(over, -(lib.distanceAt(wall, 1536, z) - lib.EDGE))
		end
		check("a gunship at " .. ship[1] .. " stops at the edge", over < 2, true)
	end
	local vx = lib.gunshipSpeed(10, 0, -1, 3, 8)
	near("and keeps its speed along the wall", vx, 3, 0.01)
end

-- ---------------------------------------------------------------------------
-- The gadget as a whole

local function shot(w, id, owner, weapon, tx, tz, more)
	local u = w.units[owner]
	local p = { x = u.x, y = u.y + 15, z = u.z, tx = tx, ty = 400, tz = tz }
	for k, v in pairs(more or {}) do
		p[k] = v
	end
	w.projectiles[id] = p
	w.gadget:ProjectileCreated(id, owner, weapon)
end

do
	-- Eyes.
	local tall = world.add(1, 2, 0, 256, 256, { mid = 63, aim = 63 })
	local bot = world.add(2, 1, 0, 300, 256, { mid = 12 })
	local tower = world.add(3, 3, 0, 330, 330, { mid = 40 })
	world.sweep()
	near("the middle of a tall unit is lowered", tall.mid, 16, 0.01)
	near("what others aim at is not", tall.aim, 63, 0.01)
	near("the volume goes up by as much", tall.volume, 47, 0.01)
	check("and so does the one for the pointer", world.sent[1][3], 47)
	near("a small unit keeps its own", bot.mid, 12, 0.01)
	near("an eye that would have to go under the ground stays", tower.mid, 40, 0.01)
	-- Splinter Faction puts the eye of every walker 50 over its middle, so the middle of a
	-- small one has to go under the ground.
	local small = world.add(4, 7, 0, 280, 280, { mid = 13, radius = 13 })
	world.sweep()
	near("the middle of a small unit with a high eye goes under the ground", small.mid, -14, 0.01)
	near("and its volume stays where it was", small.mid + small.volume, 13, 0.01)
	local wet = world.add(5, 7, 0, 280, 300, { mid = 13, radius = 13, y = -20 })
	world.sweep()
	near("not where the engine would take it for under water", wet.mid, 13, 0.01)
	world.sweep()
	near("it is lowered once", tall.volume, 47, 0.01)
	world.ask("part", "eyes", false)
	near("turned off, it is back", tall.mid, 63, 0.01)
	near("with its volume", tall.volume, 0, 0.01)
	world.ask("part", "eyes", true)
end

do
	-- Targets and shots, across the wall between the room and the land north of it.
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	w.add(1, 1, 0, 256, 200)
	w.add(2, 1, 1, 256, 30)
	w.add(3, 1, 1, 800, 256)
	check("a target behind the wall is refused", (w.gadget:AllowWeaponTarget(1, 2, 1, 1, 5)), false)
	w.units[1].z = 150
	w.frame = w.frame + 1
	check("so is one in the next room, past the hall", (w.gadget:AllowWeaponTarget(1, 3, 1, 1, 5)), false)
	w.units[1].z = 256
	w.frame = w.frame + 1
	local allowed, priority = w.gadget:AllowWeaponTarget(1, 3, 1, 1, 5)
	check("from in front of the door it is allowed", allowed, true)
	check("with its priority", priority, 5)
	local _, without = w.gadget:AllowWeaponTarget(1, 3, 1, 1, nil)
	check("and a number where the engine gives none", without, 1)
	check("the engine's question without a target", (w.gadget:AllowWeaponTarget(1, -1, -1, 0, 800)), true)
	check("a mission shuts the door", w.ask("door", "hall", "shut"), true)
	check("then that target is refused too", (w.gadget:AllowWeaponTarget(1, 3, 1, 1, 5)), false)
	check("its state can be read", w.ask("doorState", "hall"), "shut")
	check("a door that is not there", w.ask("door", "nosuch", "open"), false)
	check("a state that is not there", w.ask("door", "hall", "ajar"), false)
	w.ask("door", "hall", "open")

	w.units[1].target = 2
	w.sweep()
	check("a target that it chose before is dropped", w.units[1].target, nil)
	w.units[1].target, w.units[1].ordered = 2, true
	w.units[1].order = { id = 20, 2 }
	w.sweep()
	check("one that it was ordered to shoot at stays", w.units[1].target, 2)
	check("and it walks there", w.units[1].goal and w.units[1].goal[2], 30)
	-- From the land in the south into the second room, through its open side.
	w.add(7, 8, 0, 768, 540).order = { id = 20, 8 }
	w.add(8, 1, 1, 768, 300)
	w.add(9, 1, 0, 768, 530).order = { id = 20, 8 }
	w.sweep()
	check("a launcher walks up to an opening that its missiles do not fit through", w.units[7].goal ~= nil, true)
	check("a bot shoots through it from where it is", w.units[9].goal, nil)

	shot(w, 50, 1, 1, nil, nil, { at = 2 })
	check("a shot at a unit behind the wall is taken away", w.deleted[50], true)
	shot(w, 51, 1, 1, 256, 30)
	check("and one at the ground there", w.deleted[51], true)
	shot(w, 52, 1, 1, 300, 300)
	check("not one in the room", w.deleted[52], nil)

	-- Damage.
	local victim = w.units[2]
	w.ask("part", "shots", false)
	shot(w, 60, 1, 1, nil, nil, { at = 2 })
	check("with that part off the shot flies", w.deleted[60], nil)
	w.gadget:Explosion(1, 256, 400, 32, 1, 60)
	victim.health = -20
	w.gadget:UnitDamaged(2, 1, 1, 300, false, 1, 60, 1)
	check("and its damage is given back, also when it would have killed", victim.health, 280)
	-- A beam: the projectile is made first, then the damage comes.
	w.gadget:Explosion(1, 256, 400, 32, 1, 4294967295)
	w.gadget:UnitDamaged(2, 1, 1, 100, false, 1, -1, 1)
	check("so is that of a shot without a number", victim.health, 380)
	w.gadget:UnitDamaged(2, 1, 1, 100, true, 1, 60, 1)
	check("and a stun", victim.stun, 0)
	-- In the open.
	w.add(4, 1, 0, 400, 30)
	shot(w, 61, 4, 1, nil, nil, { at = 2 })
	w.gadget:Explosion(1, 256, 400, 32, 4, 61)
	w.gadget:UnitDamaged(2, 1, 1, 100, false, 1, 61, 4)
	check("damage on open land stays", victim.health, 380)
	-- Burning ground: Lua of a game hurts who is near a blast, in the attacker's name and with no
	-- weapon. This one burst outside, at the other side of the wall.
	w.add(20, 1, 0, 400, 30)
	w.add(21, 1, 1, 256, 200)
	shot(w, 62, 20, 1, 256, 40)
	w.gadget:Explosion(1, 256, 400, 40, 20, 62)
	w.gadget:UnitDamaged(21, 1, 1, 70, false, -1, -1, 20)
	check("burning ground does not burn through a wall", w.units[21].health, 1070)
	w.gadget:UnitDamaged(2, 1, 1, 70, false, -1, -1, 20)
	check("it does burn on its own side", w.units[2].health, 380)
	w.units[20].x, w.units[20].z = 300, 300
	shot(w, 63, 20, 1, 256, 220)
	w.gadget:Explosion(1, 256, 400, 220, 20, 63)
	w.units[20].x, w.units[20].z = 400, 30
	w.gadget:UnitDamaged(21, 1, 1, 70, false, -1, -1, 20)
	check("and in the room when it burst there, wherever its owner is now", w.units[21].health, 1070)
	w.gadget:UnitDamaged(2, 1, 1, 100, false, -3, -1, nil)
	check("and damage that is no weapon", victim.health, 380)
	check("the answer to the engine's question whether the game draws it", w.gadget:Explosion(1, 0, 0, 0, nil, -1), false)

	-- A gunship outside hits the head of a tall unit in the room, which is higher than the wall.
	w.add(22, 4, 0, 256, 10, { y = 550 })
	w.add(23, 2, 1, 256, 200)
	shot(w, 64, 22, 1, nil, nil, { at = 23 })
	check("a shot from the air at a tall unit in the room flies while that part is off", w.deleted[64], nil)
	w.gadget:Explosion(1, 256, 470, 200, 22, 64)
	w.units[23].health = 900
	w.gadget:UnitDamaged(23, 2, 1, 100, false, 1, 64, 22)
	check("and what hits its head is given back", w.units[23].health, 1000)

	-- A bomber that falls, and bursts over the room.
	w.add(5, 5, 0, 256, 220, { y = 420 })
	w.add(6, 1, 1, 256, 230, { health = 1000 })
	w.gadget:Explosion(5, 256, 400, 220, 5, -1)
	w.units[6].health = 900
	w.gadget:UnitDamaged(6, 1, 1, 100, false, 5, -1, 5)
	check("a wreck hurts nobody in a closed room", w.units[6].health, 1000)
end

do
	-- Units in a closed room that only an aircraft sees.
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	w.add(1, 1, 0, 256, 256)
	w.sweep()
	check("with no aircraft the engine decides", w.masks["1/1"], nil)
	w.add(2, 4, 1, 256, 20, { y = 550 })
	w.sweep()
	check("near an aircraft it is taken over", w.masks["1/1"], true)
	check("and hidden", w.states["1/1"], false)
	w.add(3, 1, 1, 200, 300)
	w.sweep()
	check("a unit in the same room sees it", w.states["1/1"], true)
	w.units[3].x = 800
	w.units[3].z = 150
	w.sweep()
	check("one in another room does not", w.states["1/1"], false)
	w.units[1].z = 20
	w.sweep()
	check("outside the engine decides again", w.masks["1/1"], false)
	check("and never for its own team", w.masks["1/0"], nil)
end

do
	-- Aircraft and their orders, on the map with one block.
	local w = newWorld(data(48, 48, block))
	local ship = w.add(1, 4, 0, 1536, 900, { y = 500 })
	local plane = w.add(2, 5, 0, 1536, 700, { y = 550, vx = 0, vz = 14 })
	w.add(3, 1, 1, 1536, 1536)
	local g = w.gadget
	check("an order beside the building", g:AllowCommand(1, 4, 0, 10, { 500, 400, 500 }, 0), true)
	check("an order into it is not taken", g:AllowCommand(1, 4, 0, 10, { 1536, 400, 1500 }, 0), false)
	local moved = w.orders[#w.orders]
	check("but one to its edge is given", moved.cmd, 10)
	check("on the near side", moved.params[3] < 22 * 64 - 64, true)
	check("an attack on a unit in it", g:AllowCommand(1, 4, 0, 20, { 3 }, 0), false)
	check("a unit on the ground may be ordered in", g:AllowCommand(3, 1, 1, 10, { 1536, 400, 1500 }, 0), true)
	check("an order put between others", g:AllowCommand(1, 4, 0, 1, { 0, 10, 0, 1536, 400, 1500 }, 128), false)
	check("is changed at its place", w.orders[#w.orders].params[6] < 22 * 64 - 64, true)
	check("a landing in it", g:AllowUnitTransportUnload(1, 4, 0, 3, 1, 1, 1536, 400, 1500), false)
	check("and beside it", g:AllowUnitTransportUnload(1, 4, 0, 3, 1, 1, 1536, 400, 900), true)
	check("a factory for aircraft in it", (g:AllowUnitCreation(6, 1, 0, 1536, 400, 1500, 0)), false)
	check("and outside", (g:AllowUnitCreation(6, 1, 0, 1536, 400, 900, 0)), true)
	check("another building in it", (g:AllowUnitCreation(3, 1, 0, 1536, 400, 1500, 0)), true)

	w.orders = {}
	ship.order = { id = 10, 1536, 400, 2200 }
	w.sweep()
	check("an order to the other side gets corners", #w.orders >= 1, true)
	check("put in front of it", w.orders[1].cmd == 1 and w.orders[1].params[1] == 0 and w.orders[1].params[2] == 10, true)
	-- The corner goes when the way to what comes after it is free.
	local corner = w.orders[#w.orders].params
	w.orders = {}
	ship.order = { id = 10, tag = 5, corner[4], 400, corner[6] }
	w.sweep()
	check("before the corner is passed its order stays", #w.orders, 0)
	ship.x, ship.z = corner[4], corner[6]
	w.sweep()
	check("at it, it goes", #w.orders >= 1 and w.orders[1].cmd == 2 and w.orders[1].params[1] == 5, true)
	ship.x, ship.z = 1536, 900
	w.orders = {}
	ship.order = { id = 10, 2800, 400, 900 }
	w.sweep()
	check("an order with a free way gets none", #w.orders, 0)

	-- A plane that flies at the wall turns, and keeps its speed.
	plane.z = 22 * 64 - 64 - 60
	w.sweep()
	check("a plane near the edge turns away", plane.vz < 7, true)
	near("and keeps its speed", math.sqrt(plane.vx ^ 2 + plane.vz ^ 2), 14, 0.05)
	near("its body turns with it", plane.fz, plane.vz / 14, 0.05)

	-- A scout with the figures of fedswift, moved as CStrafeAirMoveType::UpdateAirPhysics does: it
	-- yaws its nose to its goal by 5.2 degrees a frame and thrusts along it by 1.2.
	do
		local scout = w.add(15, 5, 0, 1300, 1100, { y = 500, vx = 4, vz = 8, fx = 0.42, fz = 0.91 })
		local nearest = 1e9
		for _ = 1, 400 do
			w.frame = w.frame + 1
			g:GameFrame(w.frame)
			local gx, gz = 1536 - scout.x, 1536 - scout.z
			local pull = math.atan2(scout.fx * gz - scout.fz * gx, scout.fx * gx + scout.fz * gz)
			local t = math.max(-0.09, math.min(0.09, pull))
			scout.fx, scout.fz = scout.fx * math.cos(t) - scout.fz * math.sin(t), scout.fx * math.sin(t) + scout.fz * math.cos(t)
			scout.vx = (scout.vx + scout.fx * 1.2) * 0.879
			scout.vz = (scout.vz + scout.fz * 1.2) * 0.879
			scout.x, scout.z = scout.x + scout.vx, scout.z + scout.vz
			nearest = math.min(nearest, lib.distanceAt(field, scout.x, scout.z))
		end
		check("a scout that pulls at the wall with its nose stays off it", nearest > 30, true)
		if nearest <= 30 then
			print("  it came to " .. nearest)
		end
		scout.x, scout.z = 200, 200
	end

	-- A wreck at the edge.
	local wreck = w.add(9, 5, 0, 1536, 22 * 64 - 60, { y = 500, scripted = true, vy = -4 })
	w.sweep()
	check("a wreck bursts at the edge", wreck.dead, true)
	local scene = w.add(10, 5, 0, 1536, 22 * 64 - 60, { y = 500, scripted = true, vy = 0 })
	w.sweep()
	check("an aircraft in a scene is left alone", scene.dead, nil)

	-- One that starts to fall as it flies level along, or still climbs.
	local hit = w.add(14, 5, 0, 1536, 22 * 64 - 100, { y = 500, scripted = true, vy = 0.9, vz = 8 })
	w.sweep()
	hit.dead = nil
	for n = 1, 4 do
		hit.vy = 0.9 - 0.12 * n
		hit.z = hit.z + 8
		w.frame = w.frame + 1
		g:GameFrame(w.frame)
	end
	check("a wreck that has only begun to fall bursts there too", hit.dead, true)

	-- Idle beside the building.
	ship.order, ship.z, ship.vz = nil, 22 * 64 - 150, 0
	g:UnitIdle(1)
	w.sweep()
	check("an idle gunship gets a place to land", ship.land ~= nil and ship.land[2] < 22 * 64 - 100, true)

	-- Made in the building.
	local made = w.add(11, 5, 0, 1536, 1536)
	w.sweep()
	check("an aircraft made in a closed room is set down outside", lib.distanceAt(field, made.x, made.z) > 64, true)

	-- A bomber with a target beside the wall comes along it.
	w.orders = {}
	local bomber = w.add(12, 5, 0, 1536, 300, { y = 550 })
	w.add(13, 1, 1, 1536, 22 * 64 - 100)
	bomber.order = { id = 20, tag = 7, 13 }
	w.sweep()
	local aside = w.orders[1]
	check("a bomber is sent to one side first", aside ~= nil and aside.cmd == 1, true)
	near("beside the target along the wall", aside and math.abs(aside.params[4] - 1536), 800, 30)
	for _ = 1, 3 do
		bomber.x, bomber.z = 1536, 22 * 64 - 110
		w.sweep()
		bomber.x = 2600
		w.sweep()
	end
	local last = w.orders[#w.orders]
	check("after three runs without a bomb the order goes", last.cmd == 2 and last.params[1] == 7, true)
end

do
	-- Units that are thrown.
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	local bot = w.add(1, 1, 0, 256, 200)
	w.sweep()
	bot.z, bot.y = 100, 460
	w.sweep()
	bot.z, bot.y = 30, 400
	w.sweep()
	near("a unit thrown over the wall is put back", bot.z, 200, 0.01)
	bot.z = 30
	w.sweep()
	check("one that a mission moves is not", bot.z, 30)
	bot.y = 450
	w.sweep()
	bot.x, bot.y = 400, 400
	w.sweep()
	check("one thrown on open land stays", bot.x, 400)
end

if failures > 0 then
	print(failures .. " of " .. checks .. " failed")
	os.exit(1)
end
print("all passed (" .. checks .. " checks)")
