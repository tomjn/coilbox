-- The walls gadget, run against stub engine calls.

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local GADGET = root .. "/luagaia/gadgets/coilbox_walls.lua"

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

local function newWorld(roomsData, before)
	local world = {
		units = {},
		frame = 1,
		deleted = {},
		masks = {},
		states = {},
		sent = {},
		projectiles = {},
		handler = {},
		GG = {},
		watched = {},
		said = {},
	}
	if before then
		before(world)
	end
	local function unit(id)
		return world.units[id]
	end
	local UnitDefs = {
		-- A bot, a tall commander, a tower that sees from very high up, a gunship, a bomber.
		{ name = "bot", weapons = { { weaponDef = 1 } }, losHeight = 20 },
		{ name = "tall", weapons = { { weaponDef = 2 } }, losHeight = 20 },
		{ name = "tower", weapons = {}, losHeight = 500, isImmobile = true },
		{ name = "gunship", weapons = { { weaponDef = 1 } }, canFly = true, losHeight = 20 },
		{
			name = "bomber",
			weapons = { { weaponDef = 4 } },
			canFly = true,
			losHeight = 20,
			deathExplosion = "crash",
		},
		-- A small bot with its eye high over its middle, and a launcher.
		{ name = "periscope", weapons = {}, losHeight = 50 },
		{ name = "launcher", weapons = { { weaponDef = 3 } }, losHeight = 20 },
		{ name = "turret", weapons = { { weaponDef = 1 } }, losHeight = 20, isImmobile = true },
	}
	local WeaponDefs = {
		{ name = "beam", type = "BeamLaser" },
		{ name = "howitzer", type = "Cannon", projectilespeed = 14, myGravity = 0.2, highTrajectory = 1 },
		{ name = "climber", type = "StarburstLauncher" },
		{ name = "bomb", type = "AircraftBomb" },
		{ name = "crash", type = "Cannon", projectilespeed = 10 },
		{ name = "gun", type = "Cannon", projectilespeed = 14, highTrajectory = 0 },
		{ name = "either", type = "Cannon", projectilespeed = 14, myGravity = 0.2, highTrajectory = 2 },
		{ name = "bow", type = "MissileLauncher", trajectoryHeight = 0.2 },
		{ name = "high bow", type = "MissileLauncher", trajectoryHeight = 2 },
	}
	local env = {
		math = math,
		string = string,
		table = table,
		pairs = pairs,
		ipairs = ipairs,
		next = next,
		tostring = tostring,
		type = type,
		gadget = {},
		GG = world.GG,
		UnitDefs = UnitDefs,
		WeaponDefs = WeaponDefs,
		Game = { gravity = 130, gameSpeed = 30 },
		CMD = { ATTACK = 20 },
		VFS = {
			MAP = "m",
			FileExists = function(path)
				return path == "mapconfig/coilbox_rooms.lua" and roomsData ~= nil
			end,
			Include = function()
				return roomsData
			end,
		},
		Script = {
			SetWatchWeapon = function(id, on)
				world.watched[id] = on
			end,
		},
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
			DeregisterGlobal = function(_, name)
				world.handler[name] = nil
			end,
			RemoveGadget = function()
				world.removed = true
			end,
		},
	}
	env.Spring = {
		Echo = function(text)
			world.said[#world.said + 1] = text
		end,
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
			return world.seesAll or false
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
		GetUnitVectors = function(id)
			return unit(id) and { 0, 0, 1 }, { 0, 1, 0 }, { -1, 0, 0 }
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
		GetUnitSensorRadius = function(_, sensor)
			return sensor == "airLos" and 900 or 600
		end,
		GetUnitTransporter = function(id)
			return unit(id).carrier
		end,
		GetUnitIsBeingBuilt = function(id)
			return unit(id).unfinished or false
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
		GetUnitStates = function(id)
			return 2, 1, 0, false, false, true, unit(id).high or false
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
		SetUnitMoveGoal = function(id, x, _, z)
			unit(id).goal = { x, z }
		end,
		SetUnitLosMask = function(id, ally, mask)
			world.masks[id .. "/" .. ally] = mask.los
		end,
		SetUnitLosState = function(id, ally, state)
			world.states[id .. "/" .. ally] = state.los
		end,
		GetProjectilePosition = function(id)
			local p = world.projectiles[id]
			if p then
				return p.x, p.y, p.z
			end
		end,
		GetProjectileTarget = function(id)
			local p = world.projectiles[id]
			if p.at then
				return 117, p.at
			elseif p.feature then
				return 102, p.feature
			end
			return 103, { p.tx, p.ty, p.tz }
		end,
		GetFeaturePosition = unpack,
		DeleteProjectile = function(id)
			world.deleted[id] = true
		end,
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
		return u
	end

	-- What the engine shows: all that the gadget does not hide.
	function world.seen(id, ally)
		local key = id .. "/" .. ally
		return not (world.masks[key] and world.states[key] == false)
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
	check("a door is as wide as its line", grid.doors.hall.clear, 128)
	local posts = { id = 7, x1 = 512, z1 = 192, x2 = 512, z2 = 320, state = "open", clear = 96 }
	posts = lib.newGrid(data(16, 9, rooms, { posts })).doors[7]
	check("or as wide as the file says", posts.clear, 96)
	check("and as high as the walls when the file does not say", posts.top, 57)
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
	check("from an aircraft outside to the land behind the building", free(256, 200, 10, 256, 10, 560), false)
	check("between aircraft in two rooms", free(256, 60, 150, 800, 60, 150), false)
	check("from an aircraft in a room to one outside", free(256, 60, 200, 256, 200, 10), false)
	check("and back", free(256, 200, 10, 256, 60, 200), false)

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
	-- From high over the land in the south to the floor inside the open side at z 448.
	local function bomb(vx, vz)
		return lib.hurts(grid, { x = 768, y = 600, z = 560 }, 768, 402, 300, vx, 410, vz)
	end
	check("a bomb that meets the wall over an opening", bomb(768, 300), false)
	check("hurts nobody right behind it", bomb(768, 444), false)
	check("and does hurt who is in front of it", bomb(790, 470), true)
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
	local small = world.add(4, 6, 0, 280, 280, { mid = 13, radius = 13 })
	world.sweep()
	near("the middle of a small unit with a high eye goes under the ground", small.mid, -14, 0.01)
	near("and its volume stays where it was", small.mid + small.volume, 13, 0.01)
	local wet = world.add(5, 6, 0, 280, 300, { mid = 13, radius = 13, y = -20 })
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
	w.add(7, 7, 0, 768, 540).order = { id = 20, 8 }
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

	-- A bomber that falls.
	w.add(5, 5, 0, 256, 220, { y = 420 })
	w.add(6, 1, 1, 256, 230, { health = 1000 })
	w.gadget:Explosion(5, 256, 400, 220, 5, -1)
	w.units[6].health = 900
	w.gadget:UnitDamaged(6, 1, 1, 100, false, 5, -1, 5)
	check("a wreck hurts who is in the room that it falls in", w.units[6].health, 900)
	w.gadget:Explosion(5, 256, 400, 40, 5, -1)
	w.gadget:UnitDamaged(6, 1, 1, 100, false, 5, -1, 5)
	check("and nobody in it when it falls outside", w.units[6].health, 1000)
end

-- ---------------------------------------------------------------------------
-- What aircraft see and shoot

-- 60 is how high aircraft fly in a room, and the walls are 57.
local LOW, SKY = 460, 550

do
	-- Unit 1 is at the first place, and unit 2, of the other team, at the second.
	--   what, unit 1, unit 2, whether 1 may shoot at 2, whether it sees 2, the door
	local GUNSHIP, BOT = 4, 1
	local rows = {
		{ "to a unit in the same room", { GUNSHIP, 200, LOW, 200 }, { BOT, 350, 400, 350 }, true, true },
		{ "to an aircraft in the same room", { GUNSHIP, 200, LOW, 200 }, { GUNSHIP, 350, LOW, 350 }, true, true },
		{ "through a door", { GUNSHIP, 200, LOW, 256 }, { BOT, 700, 400, 256 }, true, true },
		{ "through a door right beside it", { GUNSHIP, 480, LOW, 256 }, { BOT, 800, 400, 256 }, true, true },
		{ "from a bot through a door", { BOT, 700, 400, 256 }, { GUNSHIP, 200, LOW, 256 }, true, true },
		{ "from a bot through a door right beside it", { BOT, 800, 400, 256 }, { GUNSHIP, 480, LOW, 256 }, true, true },
		{ "between aircraft through a door", { GUNSHIP, 200, LOW, 256 }, { GUNSHIP, 700, LOW, 256 }, true, true },
		{ "between aircraft beside a door", { GUNSHIP, 490, LOW, 256 }, { GUNSHIP, 534, LOW, 256 }, true, true },
		{ "between aircraft at a shut door", { GUNSHIP, 200, LOW, 256 }, { GUNSHIP, 700, LOW, 256 }, false, false, "shut" },
		{ "from a bot at a shut door", { BOT, 700, 400, 256 }, { GUNSHIP, 200, LOW, 256 }, false, false, "shut" },
		{ "through a shut door", { GUNSHIP, 200, LOW, 256 }, { BOT, 700, 400, 256 }, false, false, "shut" },
		{ "through a barrier", { GUNSHIP, 200, LOW, 256 }, { BOT, 700, 400, 256 }, false, true, "barrier" },
		{ "from a room to the land", { GUNSHIP, 256, LOW, 200 }, { BOT, 256, 400, 30 }, false, false },
		{ "from a room to an aircraft outside", { GUNSHIP, 256, LOW, 200 }, { GUNSHIP, 256, SKY, 30 }, false, false },
		{ "to a unit in the next room", { GUNSHIP, 256, LOW, 150 }, { BOT, 700, 400, 150 }, false, false },
		{ "to an aircraft in the next room", { GUNSHIP, 256, LOW, 150 }, { GUNSHIP, 700, LOW, 150 }, false, false },
		{ "from outside to a unit in a room", { GUNSHIP, 256, SKY, 30 }, { BOT, 256, 400, 200 }, false, false },
		{ "from outside to an aircraft in a room", { GUNSHIP, 256, SKY, 30 }, { GUNSHIP, 256, LOW, 200 }, false, false },
		{ "from outside in by the open side", { GUNSHIP, 768, SKY, 560 }, { BOT, 768, 400, 300 }, false, false },
		{ "from outside in by the open side to an aircraft", { GUNSHIP, 768, SKY, 560 }, { GUNSHIP, 768, LOW, 300 }, false, false },
		{ "and back out", { GUNSHIP, 768, LOW, 300 }, { GUNSHIP, 768, SKY, 560 }, false, false },
		{ "from low outside in by the open side", { GUNSHIP, 768, 440, 560 }, { GUNSHIP, 768, LOW, 300 }, true, true },
		{ "from outside to the land behind", { GUNSHIP, 256, SKY, 30 }, { BOT, 256, 400, 540 }, false, false },
		{ "from outside to an aircraft outside", { GUNSHIP, 256, SKY, 30 }, { GUNSHIP, 256, SKY, 540 }, true, true },
		-- The same from the ground.
		{ "from the ground in the same room", { BOT, 200, 400, 200 }, { GUNSHIP, 350, LOW, 350 }, true, true },
		{ "from the ground to an aircraft in the next room", { BOT, 256, 400, 150 }, { GUNSHIP, 700, LOW, 150 }, false, false },
		{ "from the ground outside to an aircraft in a room", { BOT, 256, 400, 30 }, { GUNSHIP, 256, LOW, 200 }, false, false },
		{ "from the ground in a room to an aircraft outside", { BOT, 256, 400, 200 }, { GUNSHIP, 256, SKY, 30 }, false, false },
		-- The engine shows an aircraft over a building, and a shot from the ground meets the wall.
		{ "from the ground outside to an aircraft behind", { BOT, 256, 400, 30 }, { GUNSHIP, 256, SKY, 540 }, false, true },
	}
	for _, row in ipairs(rows) do
		local what, from, to, shoots, sees, door = unpack(row, 1, 6)
		local w = newWorld(data(16, 9, rooms, { DOOR }))
		if door then
			w.ask("door", "hall", door)
		end
		w.add(1, from[1], 0, from[2], from[4], { y = from[3] })
		w.add(2, to[1], 1, to[2], to[4], { y = to[3] })
		check(what .. ": the target is allowed", (w.gadget:AllowWeaponTarget(1, 2, 1, 1, 5)), shoots)
		shot(w, 50, 1, 1, nil, nil, { at = 2 })
		check(what .. ": the shot flies", w.deleted[50] == nil, shoots)
		w.ask("part", "shots", false)
		shot(w, 51, 1, 1, nil, nil, { at = 2 })
		w.gadget:Explosion(1, to[2], to[3], to[4], 1, 51)
		w.units[2].health = 900
		w.gadget:UnitDamaged(2, to[1], 1, 100, false, 1, 51, 1)
		check(what .. ": it hurts", w.units[2].health == 900, shoots)
		w.gadget:Explosion(1, to[2], to[3], to[4], 1, -1)
		w.units[2].health = 900
		w.gadget:UnitDamaged(2, to[1], 1, 100, false, 1, -1, 1)
		check(what .. ": so does a beam", w.units[2].health == 900, shoots)
		w.units[2].health = 900
		w.gadget:UnitDamaged(2, to[1], 1, 100, false, -1, -1, 1)
		check(what .. ": and what burns after it", w.units[2].health == 900, shoots)
		w.sweep()
		w.sweep()
		check(what .. ": it is seen", w.seen(2, 0), sees)
	end
end

do
	-- Who hides a unit from a team, and who gives it back.
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	local bot = w.add(1, 1, 0, 256, 256)
	w.add(3, 1, 1, 800, 150)
	w.sweep()
	check("with no aircraft the engine decides", w.masks["1/1"], nil)
	local ship = w.add(2, 4, 1, 256, 20, { y = SKY })
	w.sweep()
	w.sweep()
	check("near an aircraft behind a wall a unit is hidden", w.seen(1, 1), false)
	check("so is the aircraft from that unit's team", w.seen(2, 0), false)
	check("each once", w.ask("counts").hidden, 2)
	check("and not from its own team", w.masks["1/0"], nil)
	w.units[3].x, w.units[3].z = 200, 300
	w.sweep()
	check("when a unit in the same room sees it, the engine decides", w.masks["1/1"], false)
	w.units[3].unfinished = true
	w.sweep()
	w.sweep()
	check("one that is still being built sees nothing", w.seen(1, 1), false)
	w.units[3].x, w.units[3].z = 800, 150
	w.units[3].unfinished = nil
	w.seesAll = true
	w.sweep()
	check("not from a team that sees all", w.seen(1, 1), true)
	w.seesAll = false
	w.sweep()
	check("a look ahead: hidden before the aircraft is near enough", w.seen(1, 1), false)
	ship.x = 256 + 800
	w.sweep()
	check("also when it is 200 further than it sees", w.seen(1, 1), false)
	ship.x = 256 + 1000
	w.sweep()
	check("not when it is far away", w.seen(1, 1), true)
	ship.x = 256
	w.sweep()
	bot.z = 20
	w.sweep()
	check("outside, beside the aircraft, the engine decides again", w.seen(1, 1), true)

	bot.z = 256
	w.sweep()
	w.ask("part", "hide", false)
	w.sweep()
	check("with that part off nothing is hidden", w.seen(1, 1), true)
	w.ask("part", "hide", true)
	w.sweep()

	-- A game hides what a transport carries, and shows it again.
	bot.carrier = 9
	w.masks["1/1"] = "game"
	w.sweep()
	check("what is carried is left to the game", w.masks["1/1"], "game")
	bot.carrier, bot.z = nil, 20
	w.sweep()
	check("set down in the open, it is given back", w.masks["1/1"], false)
	bot.z = 256
	w.sweep()
	check("and hidden again behind a wall", w.seen(1, 1), false)
	bot.carrier = 9
	w.sweep()
	bot.carrier, w.masks["1/1"], w.states["1/1"] = nil, false, nil
	w.sweep()
	check("also when the game has set the bits in between", w.seen(1, 1), false)
	local before = w.ask("counts").hidden
	w.sweep()
	check("and it stays hidden", w.ask("counts").hidden, before)

	-- Given to a third team. The engine clears the bits of all others, also of the one that it was
	-- hidden from.
	bot.ally, w.masks["1/1"], w.states["1/1"] = 2, false, nil
	w.gadget:UnitGiven(1)
	w.sweep()
	check("a unit that changes sides is hidden again from the others", w.masks["1/1"], true)
	check("and not seen", w.seen(1, 1), false)

	-- Given to the team that it was hidden from. The engine sets the bits then.
	bot.ally, w.masks["1/1"] = 1, "engine"
	w.gadget:UnitGiven(1)
	w.sweep()
	w.gadget:Shutdown()
	check("a unit that changes sides stays in sight of its new team", w.masks["1/1"], "engine")
end

do
	-- The engine sees aircraft further than it sees units on the ground, here 900 to 600.
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	local ship = w.add(1, 4, 0, 140, 256, { y = LOW })
	w.add(2, 1, 1, 880, 256)
	w.add(3, 1, 1, 256, 30)
	w.sweep()
	w.sweep()
	check("an aircraft in sight through the door, 740 away", w.seen(1, 1), true)
	w.ask("door", "hall", "shut")
	w.sweep()
	check("and not when the door shuts", w.seen(1, 1), false)
	ship.x = 256
	w.gadget:Shutdown()
	check("a gadget that is turned off hides nothing", w.masks["1/1"], false)
end

-- ---------------------------------------------------------------------------
-- What it gives to others

do
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	local walls = w.GG.CoilboxWalls
	check("the grid", walls.kindAt(walls.grid, 256, 256), walls.kinds.roof)
	check("its solid", walls.kindAt(walls.grid, 90, 90), walls.kinds.solid)
	check("a line", walls.trace(walls.grid, 256, 256, 256, 0) ~= nil, true)
	w.ask("door", "hall", "shut")
	check("a door shuts in the same grid", walls.grid.doors.hall.state, "shut")
	check("two places with a shut door between", w.ask("free", 200, 256, 800, 256), false)
	check("and in one room", w.ask("free", 200, 256, 300, 256), true)
	check("another grid", w.ask("grid", data(16, 9, function() return "." end)), true)
	check("is there too", walls.kindAt(walls.grid, 256, 256), walls.kinds.land)
	check("the last answer is not kept for it", w.ask("free", 200, 256, 800, 256), true)

	function walls.asks.wall()
		return 12
	end
	walls.parts.air, walls.counts.turns = true, 3
	check("another gadget can add a question", w.ask("wall"), 12)
	check("a part", w.ask("part", "air", false), true)
	check("that is then off", walls.parts.air, false)
	check("and a count", w.ask("counts").turns, 3)
	check("a part that is not there", w.ask("part", "nosuch", true), false)
	check("a question that is not there", w.ask("nosuch"), nil)
	w.gadget:Shutdown()
	check("it is gone with the gadget", w.GG.CoilboxWalls or w.handler.CoilboxWalls, nil)

	w = newWorld(nil)
	check("a map without rooms has no gadget", w.removed, true)
	check("and nothing to ask", w.ask, nil)
end

do
	-- The half that is not synced moves the volume that the pointer hits.
	local volume, action = { 20, 30, 20, 1, 2, 3, 1, 1, 1 }, nil
	local env = {
		gadget = {},
		gadgetHandler = {
			IsSyncedCode = function()
				return false
			end,
			AddSyncAction = function(_, _, does)
				action = does
			end,
			RemoveSyncAction = function()
				action = nil
			end,
		},
		Spring = {
			GetUnitSelectionVolumeData = function(id)
				if id == 1 then
					return unpack(volume)
				end
			end,
			SetUnitSelectionVolumeData = function(_, ...)
				volume = { ... }
			end,
		},
	}
	setfenv(assert(loadfile(GADGET)), env)()
	env.gadget:Initialize()
	action(nil, 1, 47)
	check("the pointer's volume goes up", volume[5], 49)
	check("and to no side", volume[4] + volume[6], 4)
	action(nil, 2, 47)
	check("not for a unit that is gone", volume[5], 49)
	env.gadget:Shutdown()
	check("it stops listening", action, nil)
end

-- ---------------------------------------------------------------------------
-- The rest of what the gadget keeps count of

do
	-- How each type of weapon flies, from the land in the south into the second room.
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	local gun = w.add(1, 1, 0, 768, 540)
	w.add(2, 1, 1, 768, 300)
	local function may(weapon)
		w.frame = w.frame + 1
		return (w.gadget:AllowWeaponTarget(1, 2, 1, weapon, 5))
	end
	check("a beam fits through the open side", may(1), true)
	check("a high howitzer does not", may(2), false)
	check("nor does a climbing missile", may(3), false)
	check("a flat gun does", may(6), true)
	check("one that can fire both ways does while it is set low", may(7), true)
	gun.high = true
	check("and does not when it is set high", may(7), false)
	w.projectiles[70] = { x = 768, y = 415, z = 540, at = 2 }
	w.gadget:ProjectileCreated(70, 1, 7)
	check("its shell is taken away then", w.deleted[70], true)
	w.projectiles[71] = { x = 768, y = 415, z = 540, tx = 768, ty = 400, tz = 520 }
	w.gadget:ProjectileCreated(71, 1, 7)
	gun.high = false
	check("set low again", may(7), true)
	w.gadget:Explosion(7, 768, 400, 300, 1, 71)
	w.units[2].health = 900
	w.gadget:UnitDamaged(2, 1, 1, 100, false, 7, 71, 1)
	check("a shell that is under way flies as it was fired", w.units[2].health, 1000)
	check("a missile in a low bow fits", may(8), true)
	check("and in a high one not", may(9), false)
	check("what is watched", w.watched[1] and w.watched[9], true)
	w.ask("part", "targets", false)
	check("with that part off all targets are allowed", may(2), true)
end

do
	-- Where a shot starts, and what it is aimed at.
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	w.add(1, 1, 0, 256, 140)
	w.add(2, 1, 1, 256, 30)
	shot(w, 1, 1, 1, nil, nil, { at = 2, z = 60 })
	check("a barrel that reaches over the wall does not shoot over it", w.deleted[1], true)
	shot(w, 2, 1, 1, 768, 300, { x = 768, z = 200 })
	check("what a shell lets go in the air starts there", w.deleted[2], nil)
	shot(w, 3, 1, 1, nil, nil, { feature = { 256, 400, 30 } })
	check("a shot at a feature behind the wall", w.deleted[3], true)
	shot(w, 4, 1, 1, 0, 0)
	check("a shot with no target yet", w.deleted[4], nil)
	w.add(3, 1, 1, 0, 0)
	shot(w, 8, 1, 1, nil, nil, { at = 3 })
	check("one at a unit in the very corner of the map", w.deleted[8], true)
	shot(w, 9, 1, 1, nil, nil, { feature = { 0, 400, 0 } })
	check("and at a feature there", w.deleted[9], true)
	shot(w, 5, 1, -1, 256, 30)
	check("what is no weapon", w.deleted[5], nil)
	w.gadget:ProjectileCreated(6, 1, 1)
	check("one that is gone already", w.deleted[6], nil)
	shot(w, 7, 1, 1, nil, nil, { at = 99 })
	check("one at a unit that is gone", w.deleted[7], nil)
	check("a target that is gone", (w.gadget:AllowWeaponTarget(1, 99, 1, 1, 5)), true)
	check("how many shots were taken", w.ask("counts").shotsTaken, 4)
end

do
	-- Which shot it was that hurt.
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	local gun = w.add(1, 1, 0, 256, 200)
	local victim = w.add(2, 1, 1, 256, 220)
	local function hit(weapon, id, frames)
		victim.health = 900
		for _ = 1, frames or 0 do
			w.frame = w.frame + 1
			w.gadget:GameFrame(w.frame)
		end
		w.gadget:UnitDamaged(2, 1, 1, 100, false, weapon, id, 1)
		return victim.health == 900
	end
	shot(w, 1, 1, 1, nil, nil, { at = 2 })
	gun.z = 30
	w.gadget:ProjectileDestroyed(1)
	w.gadget:Explosion(1, 256, 400, 220, 1, 1)
	check("a shot counts from where it was fired", hit(1, 1), true)
	check("damage that travels still knows its blast", hit(1, 1, 100), true)
	check("long after it the unit's own place counts", hit(1, 1, 300), false)
	w.gadget:Explosion(1, 256, 400, 220, 1, 1)
	check("also when the number is used again", hit(1, 1), false)
	gun.z = 200
	check("a hit with no blast at all", hit(4, 9, 1), true)
	gun.z = 30
	check("and through a wall", hit(4, 9, 1), false)

	-- A blast without a number goes by its weapon.
	gun.z = 200
	w.gadget:Explosion(1, 256, 400, 220, 1, -1)
	gun.z = 30
	check("a beam from the room", hit(1, -1), true)
	check("is forgotten after a while", hit(1, -1, 129), false)
	w.add(3, 1, 0, 256, 210)
	w.gadget:Explosion(1, 256, 400, 220, 3, -1)
	check("and is not taken for another unit's", hit(1, -1), false)
	check("how often damage was given back", w.ask("counts").damageStopped, 5)

	-- The gadget clears out what is old every 128 frames, and leaves what is new.
	w.frame, gun.z = 100, 200
	shot(w, 20, 1, 1, nil, nil, { at = 2 })
	gun.z = 30
	w.gadget:ProjectileDestroyed(20)
	hit(1, 20, 40)
	w.gadget:Explosion(1, 256, 400, 220, 1, 20)
	check("a blast 40 frames after its shot is gone", hit(1, 20), true)
	w.frame = 230
	w.gadget:Explosion(1, 256, 400, 220, 1, 20)
	check("damage 40 frames after its blast", hit(1, 20, 40), true)

	-- Burning ground.
	gun.z = 200
	w.add(4, 1, 0, 256, 210)
	victim.health = 900
	w.gadget:UnitDamaged(2, 1, 1, 100, false, -1, -1, 4)
	check("burning ground of a unit that is in the room", victim.health, 900)
	shot(w, 5, 1, 1, 256, 220)
	w.gadget:Explosion(1, 256, 400, 220, 1, 5)
	gun.z = 30
	check("burning ground from a blast in the room", hit(-1, -1, 590), true)
	check("burns out", hit(-1, -1, 20), false)

	w.ask("part", "damage", false)
	check("with that part off nothing is given back", hit(1, 1), true)
end

do
	-- Burning ground whose owner dies. Units 2 and 3 are on both sides of the wall in the north.
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	w.add(1, 1, 0, 400, 30)
	w.add(2, 1, 1, 256, 200)
	w.add(3, 1, 1, 256, 30)
	local function burnt(id, name)
		w.units[id].health = 900
		w.gadget:UnitDamaged(id, 1, 1, 100, false, -1, -1, name)
		return w.units[id].health == 900
	end
	shot(w, 1, 1, 1, 256, 40)
	w.gadget:Explosion(1, 256, 400, 40, 1, 1)
	w.gadget:UnitDestroyed(1)
	check("burning ground of a dying unit does not burn through a wall", burnt(2, 1), false)
	check("it does burn on its own side", burnt(3, 1), true)
	-- What it leaves when it dies burns too, here in the room.
	w.gadget:Explosion(5, 256, 400, 220, 1, -1)
	check("so does what its own explosion set on fire", burnt(2, 1), true)
	w.units[1] = nil
	check("damage in nobody's name stays", burnt(2, nil), true)

	-- The number goes to another unit, on the land in the south.
	w.frame = w.frame + 300
	w.add(1, 1, 0, 768, 560)
	check("the fire outside burns on under a new unit's number", burnt(3, 1), true)
	check("and the one in the room", burnt(2, 1), true)
	w.frame = w.frame + 301
	check("until both are out", burnt(3, 1) or burnt(2, 1), false)

	-- What is burnt out is cleared away, also when nobody asks.
	w.add(4, 1, 0, 400, 30)
	w.frame = 1000
	w.gadget:Explosion(1, 256, 400, 40, 4, -1)
	w.gadget:UnitDestroyed(4)
	w.gadget:GameFrame(1536)
	check("a fire is kept while it burns", burnt(2, 4), false)
	w.gadget:GameFrame(1664)
	check("and is forgotten after it", burnt(2, 4), true)
end

do
	-- A low gun outside hits the head of a tall unit, which is higher than the opening.
	local grid = lib.newGrid(data(16, 9, rooms, { DOOR }))
	local low = { x = 768, y = 410, z = 540 }
	check("a hit on a head that is higher than the opening", lib.hurts(grid, low, 768, 480, 420, 768, 410, 415), true)
	check("a line along a shut door", (function()
		grid.doors.hall.state = "shut"
		return lib.trace(grid, 512, 200, 512, 300)
	end)(), nil)
	check("a door that starts shut", lib.newGrid(data(16, 9, rooms, { { id = 1, x1 = 512, z1 = 192, x2 = 512, z2 = 320, state = "shut" } })).doors[1].state, "shut")
	check("beside the map is land", lib.kindAt(grid, 1024 + 90, 90), 0)
	check("no arc to a place right above", lib.arc(0.5, 10, 14, -0.2, true), nil)

	-- A room that goes to the edge of the map. What comes in from beside the map comes from above.
	local edge = lib.newGrid(data(4, 4, function()
		return "r"
	end))
	check("a shot in from beside the map", lib.stopped(edge, -200, 700, 128, 128, 410, 128) ~= nil, true)
	check("and out to it", lib.stopped(edge, 128, 410, 128, -200, 700, 128) ~= nil, true)
end

do
	-- Orders to shoot at what is behind a wall.
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	local function goal(def, order, more)
		local u = w.add(10, def, 0, 256, 200, more)
		u.order = order
		w.sweep()
		w.gadget:UnitDestroyed(10)
		return u.goal and u.goal[2]
	end
	w.add(2, 1, 1, 256, 30)
	check("a unit walks on to a place behind a wall", goal(1, { id = 20, 256, 400, 40 }), 40)
	check("not with another order", goal(1, { id = 10, 256, 400, 40 }), nil)
	check("not for a unit that is gone", goal(1, { id = 20, 99 }), nil)
	check("nor an aircraft", goal(4, { id = 20, 2 }, { y = LOW }), nil)
	check("nor what cannot move", goal(8, { id = 20, 2 }), nil)
	w.ask("part", "approach", false)
	check("nor with that part off", goal(1, { id = 20, 2 }), nil)
end

do
	-- Eyes again, and units that die or were there before.
	do
		-- Three units that are looked at in the same frame.
		local w = newWorld(data(16, 9, rooms, { DOOR }))
		w.add(10, 2, 0, 256, 256, { mid = 63 })
		local second = w.add(25, 2, 0, 256, 256, { mid = 63 })
		local third = w.add(40, 2, 0, 256, 256, { mid = 63 })
		w.gadget:UnitDestroyed(10)
		w.sweep()
		check("when one of three dies the others are still looked at", second.mid + third.mid, 32)
	end
	local before
	local w = newWorld(data(16, 9, rooms, { DOOR }), function(world)
		before = { def = 2, ally = 0, x = 256, y = 400, z = 256, mid = 63, aim = 63, volume = 0, health = 1000 }
		world.units[1] = before
	end)
	w.sweep()
	near("a unit that was there before the gadget gets a lower eye", before.mid, 16, 0.01)
	-- The game sets the unit up anew, higher than before.
	before.mid, before.aim, before.volume = 73, 73, 0
	w.sweep()
	near("a middle that the game set since is lowered too", before.mid, 16, 0.01)
	w.ask("part", "eyes", false)
	near("and goes back to where the game put it", before.mid, 73, 0.01)
	w.sweep()
	near("and stays there while the part is off", before.mid, 73, 0.01)
	w.ask("part", "eyes", true)
	near("turned on it is lowered at once", before.mid, 16, 0.01)
	local ship = w.add(2, 4, 0, 300, 300, { y = LOW, mid = 63 })
	w.add(3, 3, 0, 330, 330, { mid = 40 })
	w.sweep()
	w.sweep()
	near("an aircraft keeps its middle", ship.mid, 63, 0.01)
	check("an eye that is too high is said once", w.ask("counts").eyesTooHigh, 1)
	check("in the log", w.said[2]:find("tower") ~= nil, true)

	w.add(4, 1, 1, 256, 200)
	w.add(5, 4, 1, 256, 20, { y = SKY })
	w.sweep()
	check("a unit in the room sees it", w.seen(1, 1), true)
	w.gadget:UnitDestroyed(4)
	w.units[4].x = 256
	w.sweep()
	check("and not once it is dead", w.seen(1, 1), false)
	w.gadget:UnitDestroyed(5)
	w.sweep()
	check("a dead aircraft hides nothing", w.seen(1, 1), true)
	w.gadget:Shutdown()
	near("without the gadget the eye is back", before.mid, 73, 0.01)
end

do
	-- Near and far, with an aircraft of the same team behind the wall.
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	w.add(1, 1, 0, 140, 256)
	w.add(2, 4, 1, 140, 20, { y = SKY })
	w.add(3, 1, 1, 800, 256)
	w.sweep()
	w.sweep()
	check("a unit with a free line that is too far does not see it", w.seen(1, 1), false)
	w.units[3].x = 700
	w.sweep()
	check("nearer it does", w.seen(1, 1), true)
	w.gadget:UnitDestroyed(3)
	w.units[2].unfinished = true
	w.sweep()
	w.sweep()
	check("an aircraft that is being built hides nothing", w.masks["1/1"], false)

	w = newWorld(data(16, 9, rooms, { DOOR }))
	w.add(1, 1, 0, 200, 30)
	w.add(2, 4, 1, 900, 30, { y = SKY })
	w.sweep()
	w.sweep()
	check("an aircraft with no wall between hides nothing", w.masks["1/1"], nil)
end

do
	-- One aircraft beside an open door, and another of its team behind the wall.
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	w.add(1, 1, 0, 800, 256)
	w.add(2, 4, 1, 480, 256, { y = LOW })
	w.add(3, 4, 1, 800, 20, { y = SKY })
	w.sweep()
	w.sweep()
	check("an aircraft beside a door sees through it for its team", w.seen(1, 1), true)
	w.ask("door", "hall", "shut")
	w.sweep()
	check("until the door shuts", w.seen(1, 1), false)
end

do
	-- Another grid counts at once, also for a pair that was looked at in this frame.
	local w = newWorld(data(16, 9, rooms, { DOOR }))
	w.add(1, 1, 0, 256, 200)
	w.add(2, 1, 1, 256, 30)
	check("a target behind a wall", (w.gadget:AllowWeaponTarget(1, 2, 1, 1, 5)), false)
	check("is counted", w.ask("counts").targetsRefused, 1)
	w.ask("grid", data(16, 9, function()
		return "."
	end))
	check("and allowed when the wall is gone", (w.gadget:AllowWeaponTarget(1, 2, 1, 1, 5)), true)
end

-- ---------------------------------------------------------------------------
-- Through a shut door, from the ground

-- Halls of 4 squares with a door across, on a line between two squares and in the middle of one, as
-- wide as each door is.
local function hallWith(width, x, state)
	local half = width / 128
	local kind = function(u, v)
		if u > 1 and u < 31 and math.abs(v - 5) < half then
			return "r"
		end
		return "s"
	end
	local door = { id = "gate", x1 = x, z1 = 320 - width / 2, x2 = x, z2 = 320 + width / 2, state = state }
	return newWorld(data(32, 10, kind, { door }))
end
for _, width in ipairs({ 96, 192, 320 }) do
	for _, x in ipairs({ 1024, 1056 }) do
		local name = ("a door of %d at %d"):format(width, x)
		for state, sees in pairs({ shut = false, open = true, barrier = true, broken = true }) do
			local w = hallWith(width, x, state)
			w.add(1, 1, 0, x - 95, 320)
			w.add(2, 1, 1, x + 201, 320 + width / 4)
			w.sweep()
			w.sweep()
			check(name .. ": " .. state .. ", one is seen", w.seen(1, 1), sees)
			check(name .. ": " .. state .. ", and the other", w.seen(2, 0), sees)
			check(name .. ": " .. state .. ", not from its own team", w.masks["1/0"], nil)
		end
	end
end

do
	local w = hallWith(96, 1024, "open")
	w.add(1, 1, 0, 1024 - 95, 320)
	local other = w.add(2, 1, 1, 1024 + 201, 320)
	w.sweep()
	w.sweep()
	check("with an open door the gadget sets nothing", next(w.masks), nil)
	w.ask("door", "gate", "shut")
	w.sweep()
	check("a door that shuts hides", w.seen(2, 0), false)
	w.ask("door", "gate", "barrier")
	w.sweep()
	check("one that becomes a barrier gives back", w.masks["2/0"], false)
	w.ask("door", "gate", "shut")
	w.sweep()
	w.ask("part", "doors", false)
	w.sweep()
	check("with that part off the engine decides", w.masks["2/0"], false)
	w.ask("part", "doors", true)

	-- It is hidden before it comes near enough, so that nobody sees it for a moment.
	other.x = 1024 - 95 + 600 + 250
	w.sweep()
	check("a look ahead", w.seen(2, 0), false)
	other.x = 1024 - 95 + 600 + 350
	w.sweep()
	check("not from far away", w.masks["2/0"], false)

	-- One of its own on the same side of the door.
	other.x = 1024 + 201
	w.add(3, 1, 0, 1024 + 400, 320)
	w.sweep()
	w.sweep()
	check("a unit on the same side sees it", w.masks["2/0"], false)
	w.units[3].unfinished = true
	w.sweep()
	w.sweep()
	check("not while it is being built", w.seen(2, 0), false)
	w.gadget:UnitDestroyed(3)
	w.gadget:UnitDestroyed(1)
	w.units[1], w.units[3] = nil, nil
	w.sweep()
	check("when nobody is at the door, the engine decides", w.masks["2/0"], false)
end

do
	-- An aircraft in the same room, and one in a transport.
	local w = hallWith(96, 1024, "shut")
	w.add(1, 1, 0, 1024 - 95, 320)
	w.add(2, 1, 1, 1024 + 201, 320)
	w.add(3, 4, 0, 1024 + 400, 320, { y = 460 })
	w.sweep()
	w.sweep()
	check("an aircraft of the team on the same side sees it", w.seen(2, 0), true)
	w.units[3].x = 1024 - 300
	w.sweep()
	w.sweep()
	check("and not from behind the door", w.seen(2, 0), false)
end

do
	-- The rule for each pair, with many units round doors in walls with corners. Those near a shut
	-- door are hidden if there is no free line, and nothing else ever is.
	local seed = 5
	local function random(n)
		seed = (seed * 137 + 53) % 8191
		return seed / 8191 * n
	end
	local wrong, hidden, open, quick = 0, 0, 0, 0
	for _ = 1, 60 do
		local w = newWorld(data(16, 9, rooms, { { id = "hall", x1 = 512, z1 = 192, x2 = 512, z2 = 320, state = "shut" } }))
		local grid, own = w.GG.CoilboxWalls.grid, w.gadget.internals
		for id = 1, 10 do
			local x, z
			repeat
				x, z = random(1024), random(576)
			until lib.kindAt(grid, x, z) ~= 3
			w.add(id, 1, id % 2, x, z)
		end
		w.sweep()
		w.sweep()
		for id, u in pairs(w.units) do
			local free, near = false, false
			own.findCloseDoors(u.x, u.z)
			for other, v in pairs(w.units) do
				local far = math.sqrt((u.x - v.x) ^ 2 + (u.z - v.z) ^ 2)
				if other % 2 ~= id % 2 then
					local line = lib.inSight(grid, v.x, 410, v.z, u.x, 410, u.z)
					free = free or line and far <= 600
					-- Where the line meets that of the door, 64 longer on both sides.
					local t = (512 - v.x) / (u.x - v.x)
					local z = v.z + (u.z - v.z) * t
					near = near or far <= 900 and t >= 0 and t <= 1 and z >= 128 and z <= 384
					-- What it takes for behind the door has no free line.
					if own.isOutOfView({ x = v.x, z = v.z, sees = 2000 }, u.x, 410, u.z) then
						quick = quick + 1
						wrong = wrong + (line and 1 or 0)
					end
				end
			end
			local want = near and not free
			hidden, open = hidden + (want and 1 or 0), open + (want and 0 or 1)
			wrong = wrong + (w.seen(id, 1 - id % 2) == want and 1 or 0)
		end
	end
	check("units that are hidden and should not be, or the other way round", wrong, 0)
	check("there were some of each", hidden > 50 and open > 50, true)
	check("and some that the short way found", quick > 100, true)
end

if failures > 0 then
	print(failures .. " of " .. checks .. " failed")
	os.exit(1)
end
print("all passed (" .. checks .. " checks)")
