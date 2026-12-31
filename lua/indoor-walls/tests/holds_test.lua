-- The gadget that keeps units on their deck and buildings off the walls, run together with the
-- walls gadget against stub engine calls. The stub moves a thrown unit as the engine's
-- CGroundMoveType::UpdateSkid does.

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local FOLDER = root .. "/luagaia/gadgets/"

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

-- The middle of each quarter of a square, as part of the square.
local MIDDLES = { { 0.5, 0.2 }, { 0.8, 0.5 }, { 0.5, 0.8 }, { 0.2, 0.5 } }

local function data(across, down, kind, doors)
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

-- A map of 1280 by 768, in squares of 64:
--   a deck at 2 to 8 across and 2 to 8 down, with its south east corner cut at 45 degrees
--   a bridge from it to the east, 8 to 12 across and 4 to 5 down
--   a building at 12 to 19 across and 1 to 11 down, with two rooms, 13 to 18 across and 2 to 5
--   and 6 to 10 down, and a doorway between them at 15 to 17
--   a door from the bridge into the first room, at 12 across
--   land west of 1 across, and a drop everywhere else
local function base(u, v)
	if u < 1 then
		return "."
	elseif u > 2 and u < 8 and v > 2 and v < 8 and u + v < 14 then
		return "f"
	elseif u > 8 and u < 12 and v > 4 and v < 5 then
		return "f"
	elseif u > 12 and u < 19 and v > 1 and v < 11 then
		if u > 13 and u < 18 and ((v > 2 and v < 5) or (v > 6 and v < 10)) then
			return "r"
		elseif (v > 5 and v < 6 and u > 15 and u < 17) or (u < 13 and v > 4 and v < 5) then
			return "r"
		end
		return "s"
	end
	return "d"
end
local function doors()
	return {
		{ id = "out", x1 = 800, z1 = 256, x2 = 800, z2 = 320, state = "open" },
		{ id = "between", x1 = 960, z1 = 352, x2 = 1088, z2 = 352, state = "open" },
	}
end

local BOT, TANK, SHIP, STORE, DEPOT, LONG, FREE = 1, 2, 3, 4, 5, 6, 7

local function smooth(from, to, x)
	x = math.min(1, math.max(0, (x - from) / (to - from)))
	return x * x * (3 - 2 * x)
end

local GRAVITY = -130 / 900

local function newWorld(roomsData, options)
	options = options or {}
	local world = {
		units = {},
		frame = 0,
		masks = {},
		writes = 0,
		said = {},
		ground = {},
		calls = 0,
		handlers = {},
		removed = {},
		depth = options.depth or 20,
	}
	local function unit(id)
		return world.units[id]
	end
	local UnitDefs = {
		{ name = "bot", weapons = {}, speed = 90, xsize = 2, zsize = 2 },
		{ name = "tank", weapons = {}, speed = 60, xsize = 6, zsize = 6 },
		{ name = "gunship", weapons = {}, speed = 300, canFly = true, xsize = 4, zsize = 4 },
		{ name = "store", weapons = {}, speed = 0, isImmobile = true, xsize = 4, zsize = 4 },
		{ name = "depot", weapons = {}, speed = 0, isImmobile = true, xsize = 12, zsize = 12 },
		{ name = "long", weapons = {}, speed = 0, isImmobile = true, xsize = 12, zsize = 4 },
		{ name = "small", weapons = {}, speed = 0, isImmobile = true, xsize = 2, zsize = 2 },
	}
	local GG = {}
	local lib, grid

	-- The ground as room_ground/heights.rs makes it: the slopes are behind the lines.
	local function height(x, z)
		local kind = lib.kindAt(grid, x, z)
		if kind ~= 3 and kind ~= 4 then
			return kind == 0 and options.land or 400
		end
		local far = 32
		for d = 1, 32 do
			for n = 0, 15 do
				local a = n * math.pi / 8
				if lib.kindAt(grid, x + d * math.cos(a), z + d * math.sin(a)) ~= kind then
					far = math.min(far, d)
				end
			end
			if far < 32 then
				break
			end
		end
		if kind == 3 then
			return 400 + 48 * smooth(5, 13, far)
		end
		return 400 - world.depth * smooth(2, 26, far)
	end
	world.height = height

	local Spring = {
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
			return { 0 }
		end,
		GetUnitAllyTeam = function()
			return 0
		end,
		GetUnitDefID = function(id)
			return unit(id).def
		end,
		GetUnitPosition = function(id)
			world.calls = world.calls + 1
			local u = unit(id)
			if u then
				return u.x, u.y, u.z
			end
		end,
		GetUnitVelocity = function(id)
			world.calls = world.calls + 1
			local u = unit(id)
			return u.vx, u.vy, u.vz, math.sqrt(u.vx ^ 2 + u.vy ^ 2 + u.vz ^ 2)
		end,
		GetUnitDirection = function(id)
			return unit(id).dx, 0, unit(id).dz
		end,
		GetGroundNormal = function(x, z, square)
			assert(square, "the engine asks for the normal of the square")
			local nx, nz = height(x - 4, z) - height(x + 4, z), height(x, z - 4) - height(x, z + 4)
			local long = math.sqrt(nx * nx + nz * nz + 64)
			return nx / long, 8 / long, nz / long
		end,
		GetGroundHeight = height,
		GetUnitTransporter = function(id)
			return unit(id).carrier
		end,
		GetUnitIsBeingBuilt = function(id)
			return unit(id).unfinished or false
		end,
		GetUnitBuildFacing = function(id)
			return unit(id).facing or 0
		end,
		SetUnitVelocity = function(id, vx, vy, vz)
			local u = unit(id)
			u.vx, u.vy, u.vz = vx, vy, vz
		end,
		SetUnitPosition = function(id, x, y, z)
			local u = unit(id)
			u.moved = (u.moved or 0) + math.sqrt((x - u.x) ^ 2 + (z - u.z) ^ 2)
			u.x, u.y, u.z = x, y, z
		end,
		TestMoveOrder = function(_, x, _, z)
			for _, spot in ipairs(world.taken or {}) do
				if (spot[1] - x) ^ 2 + (spot[2] - z) ^ 2 < spot[3] ^ 2 then
					return false
				end
			end
			return true
		end,
		MoveCtrl = {
			IsEnabled = function(id)
				return unit(id).scripted or false
			end,
		},
		SetSquareBuildingMask = function(x, z, mask)
			local wide, deep = roomsData.across * 4, roomsData.down * 4
			assert(x >= 0 and z >= 0 and x < wide and z < deep, "a square beside the map")
			assert(x % 1 == 0 and z % 1 == 0, "half a square")
			world.writes = world.writes + 1
			world.masks[x + z * wide] = mask
		end,
		-- As CGameHelper::Pos2BuildPos.
		Pos2BuildPos = function(def, x, y, z, facing)
			local xsize, zsize = UnitDefs[def].xsize, UnitDefs[def].zsize
			if facing % 2 == 1 then
				xsize, zsize = zsize, xsize
			end
			local function snap(at, size)
				if size % 4 >= 2 then
					return math.floor(at / 16) * 16 + 8
				end
				return math.floor((at + 8) / 16) * 16
			end
			return snap(x, xsize), y, snap(z, zsize)
		end,
	}
	local function load(file)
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
			GG = GG,
			UnitDefs = UnitDefs,
			WeaponDefs = {},
			Game = {
				gravity = 130,
				gameSpeed = 30,
				mapSizeX = roomsData and roomsData.across * 64 or 1024,
				mapSizeZ = roomsData and roomsData.down * 64 or 1024,
			},
			CMD = { ATTACK = 20 },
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

	local walls = load("coilbox_walls.lua")
	local holds = load("coilbox_walls_holds.lua")
	world.holds = holds
	if options.unsynced then
		return world
	end
	lib = walls.internals
	if roomsData then
		grid = lib.newGrid(roomsData)
	end
	for id, u in pairs(options.units or {}) do
		world.units[id] = u
	end
	-- The handler starts gadgets by their layer.
	assert(walls:GetInfo().layer < holds:GetInfo().layer)
	walls:Initialize()
	holds:Initialize()
	world.ask = world.handlers.CoilboxWalls

	function world.kind(x, z)
		return lib.kindAt(grid, x, z)
	end

	function world.crosses(ax, az, bx, bz)
		return lib.trace(grid, ax, az, bx, bz, false, false, true) ~= nil
	end

	function world.add(id, def, x, z, more)
		local u = { def = def, x = x, y = height(x, z), z = z, vx = 0, vy = 0, vz = 0, dx = 0, dz = 1 }
		for k, v in pairs(more or {}) do
			u[k] = v
		end
		world.units[id] = u
		holds:UnitCreated(id, def)
		return u
	end

	-- A push as an explosion gives it: the speed first, and then the call.
	function world.push(id, vx, vy, vz)
		local u = unit(id)
		u.vx, u.vy, u.vz = u.vx + vx, u.vy + vy, u.vz + vz
		-- As CGroundMoveType::CanApplyImpulse. A push straight ahead is walking, not sliding.
		local along = u.vx * u.dx + u.vz * u.dz
		local nx, ny, nz = Spring.GetGroundNormal(u.x, u.z, true)
		u.flies = u.flies or u.vx * nx + u.vy * ny + u.vz * nz > 0.2
		u.skids = u.skids or u.flies or along * math.abs(along) + 0.01 < (u.vx ^ 2 + u.vy ^ 2 + u.vz ^ 2) * 0.95
		holds:UnitDamaged(id, u.def, 0, 10, false, 1)
	end

	-- A frame of the engine: the gadgets, then the units move.
	function world.step()
		world.frame = world.frame + 1
		holds:GameFrame(world.frame)
		world.between()
		for id, u in pairs(world.units) do
			local function height(x, z)
				return math.max(world.height(x, z), u.floats and -2 or -1000)
			end
			if u.skids and not u.carrier then
				if u.flies then
					local under = height(u.x, u.z) - u.y
					if under > 0 then
						u.flies, u.y = false, u.y + under
					else
						u.vy = u.vy + GRAVITY
					end
				else
					local speed = math.sqrt(u.vx ^ 2 + u.vy ^ 2 + u.vz ^ 2)
					local along = u.vx * u.dx + u.vz * u.dz
					if along * math.abs(along) + 0.01 >= speed * speed * 0.95 then
						u.skids = false
					else
						local share = 1 - math.min(1, 0.35 / speed)
						u.vx, u.vy, u.vz = u.vx * share, u.vy * share, u.vz * share
					end
					local under = height(u.x, u.z) - u.y
					if under < u.vy + GRAVITY then
						u.vy = u.vy + GRAVITY
						u.flies, u.skids = true, true
					elseif under > u.vy then
						-- Straight up, where the engine takes the way that the ground faces.
						u.vy = (u.vy + math.abs(u.vy) + 0.1) * 0.8
						u.vx, u.vz = u.vx * 0.8, u.vz * 0.8
					end
				end
				u.x, u.y, u.z = u.x + u.vx, u.y + u.vy, u.z + u.vz
				if not u.flies then
					u.y = height(u.x, u.z)
				end
			elseif not u.carrier then
				-- It stands. How the engine lets a unit walk is not in this stub.
				u.vx, u.vy, u.vz = 0, 0, 0
			end
			local inAir = u.y - height(u.x, u.z) > 0.1
			if inAir and not u.inAir then
				u.inAir = true
				holds:UnitEnteredAir(id, u.def, 0)
			end
			u.inAir = inAir
			world.after(id, u)
		end
	end
	function world.after() end
	function world.between() end

	function world.run(frames)
		for _ = 1, frames do
			world.step()
		end
	end
	return world
end

local FLOOR, ROOF, SOLID, DROP, LAND = 1, 2, 3, 4, 0

-- ---------------------------------------------------------------------------
-- The squares where nobody builds

do
	local w = newWorld(data(20, 12, base, doors()))
	local wide = 80
	local function closed(x, z)
		local mask = w.masks[math.floor(x / 16) + math.floor(z / 16) * wide]
		assert(mask == nil or mask == 0, "nothing but 0 is written")
		return mask == 0
	end
	check("a wall is closed", closed(810, 200), true)
	check("a drop is closed", closed(100, 60), true)
	check("a deck is not", closed(300, 300), false)
	check("nor the land", closed(30, 300), false)
	-- The first room is 832 to 1152 across and 128 to 320 down.
	check("the last square of a floor is free", closed(833, 200), false)
	check("the first of the wall is not", closed(831, 200), true)
	check("the last square of a deck is free", closed(129, 300), false)
	check("the first of its drop is not", closed(127, 300), true)
	-- The cut corner of the deck runs from 512, 384 to 384, 512. Its squares are cut in half.
	check("a square that the line of a slanted edge cuts", closed(456, 440), true)
	check("the one in front of it", closed(440, 440), false)
	-- The door between the rooms, 960 to 1088 across at 352 down.
	check("a doorway is closed", closed(1000, 352), true)
	check("to 32 from its line", closed(1000, 321) and closed(1000, 383), true)
	check("and no further", closed(1000, 319) or closed(1000, 385), false)
	-- The door to the bridge, at 800 across: in the opening of the wall, 768 to 832.
	check("the whole opening of a narrow one", closed(769, 257) and closed(831, 319), true)
	check("and not the bridge before it", closed(767, 300), false)
	for _, state in ipairs({ "shut", "barrier", "broken" }) do
		local list = doors()
		list[2].state = state
		local other = newWorld(data(20, 12, base, list))
		local same = true
		for square = 0, 80 * 48 - 1 do
			same = same and other.masks[square] == w.masks[square]
		end
		check("a door that is " .. state .. " closes the same squares", same, true)
	end

	-- Every square against a slow look at 64 places in it.
	local grid = data(20, 12, base, doors())
	local wrong = 0
	for sz = 0, 47 do
		for sx = 0, 79 do
			local blocked = false
			for a = 0, 7 do
				for b = 0, 7 do
					local x, z = sx * 16 + a * 2 + 0.7, sz * 16 + b * 2 + 1.1
					local kind = w.kind(x, z)
					blocked = blocked or kind == SOLID or kind == DROP
					blocked = blocked or (x > 960 and x < 1088 and math.abs(z - 352) < 32)
					blocked = blocked or (z > 256 and z < 320 and math.abs(x - 800) < 32)
				end
			end
			if blocked ~= closed(sx * 16, sz * 16) then
				wrong = wrong + 1
			end
		end
	end
	check("squares that differ from a slow look", wrong, 0)
	check("the grid is the whole map", #grid.rows, 12)

	-- Slanted walls both ways, and a slanted door in one. Each is a square thick.
	for _, way in ipairs({ 1, -1 }) do
		local name = way == 1 and "falling" or "rising"
		local slant = newWorld(data(16, 16, function(u, v)
			local along = way == 1 and u - v or 16 - u - v
			return math.abs(along) < 1 and "s" or "f"
		end))
		local bad = 0
		for sz = 0, 63 do
			for sx = 0, 63 do
				local blocked = false
				for a = 0, 7 do
					for b = 0, 7 do
						blocked = blocked or slant.kind(sx * 16 + a * 2 + 0.7, sz * 16 + b * 2 + 1.1) == SOLID
					end
				end
				if blocked ~= (slant.masks[sx + sz * 64] == 0) then
					bad = bad + 1
				end
			end
		end
		check("a wall that is " .. name .. " closes all that it touches, and no more", bad, 0)

		local line = way == 1 and { 448, 512, 512, 576 } or { 448, 512, 512, 448 }
		local hall = newWorld(data(16, 16, function()
			return "f"
		end, { { id = 1, x1 = line[1], z1 = line[2], x2 = line[3], z2 = line[4], state = "open" } }))
		bad = 0
		local mx, mz = 480, way == 1 and 544 or 480
		for sz = 0, 63 do
			for sx = 0, 63 do
				local deep = false
				for a = 0, 15 do
					for b = 0, 15 do
						local x, z = sx * 16 + a + 0.5 - mx, sz * 16 + b + 0.5 - mz
						local along, across = math.abs(x + way * z) / math.sqrt(2), math.abs(z - way * x) / math.sqrt(2)
						-- As the gadget has it: a corner that is less than half an elmo in is free.
						deep = deep or (along < 45.25 - 0.5 and across < 32 - 0.5)
					end
				end
				local got = hall.masks[sx + sz * 64] == 0
				if deep and not got then
					bad = bad + 1
				end
				-- No square is closed whose middle is further than half a diagonal of it away.
				local x, z = sx * 16 + 8 - mx, sz * 16 + 8 - mz
				local along, across = math.abs(x + way * z) / math.sqrt(2), math.abs(z - way * x) / math.sqrt(2)
				if got and (along > 45.25 + 11.4 or across > 32 + 11.4) then
					bad = bad + 1
				end
			end
		end
		check("a doorway that is " .. name, bad, 0)
	end

	-- Written at the start and again in the first frame, and not after that.
	local first = w.writes
	w.masks = {}
	w.step()
	check("the first frame writes the same again", w.writes, first * 2)
	check("also over what the game wrote in between", closed(810, 200), true)
	w.run(40)
	check("later frames write nothing", w.writes, first * 2)
	w.ask("grid", data(20, 12, function(u)
		return u < 1 and "s" or "f"
	end))
	w.step()
	check("another grid is written once", w.writes, first * 2 + 4 * 48)
	check("where it has walls", closed(30, 300), true)
	w.step()
	check("and not again", w.writes, first * 2 + 4 * 48)
end

do
	-- A grid that is larger than the map and one that ends in a door at its edge do not write
	-- beside the map. The stub stops at a square that is not there.
	local w = newWorld(data(4, 4, function()
		return "f"
	end, { { id = 1, x1 = 0, z1 = 0, x2 = 256, z2 = 0, state = "open" }, { id = 2, x1 = 256, z1 = 64, x2 = 256, z2 = 65, state = "open" }, { id = 3, x1 = 9, z1 = 9, x2 = 9, z2 = 9, state = "open" } }))
	check("a doorway at the edge of the map", w.masks[0], 0)
	check("its other end", w.masks[15 + 16], 0)
	check("a door with no length closes nothing", w.masks[2 * 16 * 2], nil)
end

do
	local w = newWorld(data(20, 12, base, doors()))
	local function allowed(def, x, z, facing)
		return w.holds:AllowUnitCreation(def, 1, 0, x, 400, z, facing or 0)
	end
	-- The west wall of the first room has its line at 832. These are 32 and 96 wide.
	for facing = 0, 3 do
		local name = " facing " .. facing
		check("a building on a wall" .. name, (allowed(STORE, 1000, 96, facing)), false)
		check("one that is 16 over its line" .. name, (allowed(STORE, 832, 200, facing)), false)
		check("one that is flush with it" .. name, (allowed(STORE, 848, 200, facing)), true)
		check("a large one that is 16 over the line" .. name, (allowed(DEPOT, 864, 200, facing)), false)
		check("and flush" .. name, (allowed(DEPOT, 880, 200, facing)), true)
		check("one over the edge of a deck" .. name, (allowed(STORE, 128, 300, facing)), false)
		check("flush with the edge" .. name, (allowed(STORE, 144, 300, facing)), true)
		check("over a drop" .. name, (allowed(STORE, 90, 300, facing)), false)
		check("in a doorway" .. name, (allowed(STORE, 1000, 352, facing)), false)
		check("half in one" .. name, (allowed(STORE, 1000, 320, facing)), false)
		check("flush with it" .. name, (allowed(STORE, 1000, 304, facing)), true)
		check("on the slant" .. name, (allowed(STORE, 448, 448, facing)), false)
	end
	-- One of 96 by 32, 48 from the wall. Turned by a quarter its short side faces the wall.
	check("a long one with its end at the wall", (allowed(LONG, 864, 200, 0)), false)
	check("and with its side", (allowed(LONG, 864, 200, 1)), true)
	check("8 over the line is moved back by the engine, as it would be placed", (allowed(STORE, 841, 200)), true)
	check("one of a single square on the line", (allowed(FREE, 831, 200)), false)
	check("and beside it", (allowed(FREE, 833, 200)), true)
	local ok, drop = allowed(STORE, 1000, 96)
	check("the order is dropped", not ok and drop, true)
	check("a factory asks without a place", (w.holds:AllowUnitCreation(BOT, 1, 0)), true)
	check("how often it said no is counted", w.ask("counts").buildsRefused, 35)

	w.add(1, DEPOT, 1000, 96, { facing = 1 })
	check("a building that Lua made is in the log", w.said[#w.said], "Coilbox walls: depot was made on a wall, an edge or a doorway, at 1000, 96")
	local lines = #w.said
	w.add(2, STORE, 300, 300)
	w.add(3, BOT, 840, 100)
	check("not one on a floor, nor a unit that moves", #w.said, lines)
end

-- ---------------------------------------------------------------------------
-- Units that are thrown

-- Throws a unit from x, z, and checks in every frame that it is on a floor and came there by no
-- way through a wall or over an edge.
local function throw(what, options, x, z, vx, vy, vz)
	local w = newWorld(data(20, 12, base, options.doors or doors()), options)
	local u = w.add(1, options.def or BOT, x, z)
	local lastX, lastZ = x, z
	local off, low = 0, 0
	function w.after()
		local kind = w.kind(u.x, u.z)
		if (kind ~= FLOOR and kind ~= ROOF) or w.crosses(lastX, lastZ, u.x, u.z) then
			off = off + 1
		end
		lastX, lastZ = u.x, u.z
		low = math.max(low, 400 - u.y)
	end
	w.push(1, vx, vy, vz)
	w.run(600)
	check(what .. ": frames over an edge or a wall", off, 0)
	-- The engine lets a unit that lands sink in by one step before it stops it.
	check(what .. ": it does not fall", low <= vy + 1, true)
	check(what .. ": it stands", u.skids or u.flies or false, false)
	return u, w
end

do
	for _, depth in ipairs({ 20, 400 }) do
		for _, speed in ipairs({ 1, 3, 8, 20, 60 }) do
			for _, up in ipairs({ 0, 1.5, 6 }) do
				local name = ("at %d, up %s, over a drop of %d"):format(speed, up, depth)
				local options = { depth = depth }
				throw("west " .. name, options, 140, 300, -speed, up, 0)
				throw("at a slant " .. name, options, 150, 160, -speed, up, -speed * 0.6)
				throw("into the cut corner " .. name, options, 430, 430, speed, up, speed)
				throw("along the cut corner " .. name, options, 440, 440, speed, up, speed * 0.2)
				throw("off a bridge " .. name, options, 640, 290, speed * 0.3, up, speed)
				throw("at a wall " .. name, options, 840, 200, -speed, up, 0.3 * speed)
				throw("into the corner of a room " .. name, options, 840, 140, -speed, up, -speed)
			end
		end
	end
	throw("a tank", { def = TANK }, 140, 300, -12, 4, 0)

	-- It comes to the edge and goes on along it.
	local u = throw("along the edge", {}, 160, 200, -10, 3, 10)
	near("it is held right at the edge", u.x, 129, 1)
	check("and went on along it", u.z > 230, true)
	near("without a jump", u.moved or 0, 0, 0.01)
	u = throw("away from the edge", {}, 131, 300, 5, 3, 0)
	check("nobody holds what flies away from it", u.x > 160, true)
	local w
	u, w = throw("in the middle of a deck", {}, 300, 300, 3, 3, 0)
	check("nothing is held there", w.ask("counts").held, 0)

	u = throw("along a wall into a corner", {}, 836, 200, -10, 3, -75)
	near("it comes to the wall", u.x, 833, 0.1)
	near("and right into the corner", u.z, 129, 0.1)
	-- Low and straight ahead, which looks like walking.
	w = newWorld(data(20, 12, base, doors()))
	u = w.add(1, BOT, 900, 200)
	w.push(1, 0, 1.5, 3)
	w.run(18)
	u.vz = 40
	w.run(100)
	near("one that flies low along its nose is held at the wall", u.z, 319, 0.1)
	w = newWorld(data(20, 12, base, doors()))
	u = w.add(1, BOT, 900, 290)
	w.push(1, 0, 1, 60)
	w.run(100)
	near("and one that starts so", u.z, 319, 0.1)
	near("without a jump", u.moved or 0, 0, 0.01)

	-- Along the ground and along its nose, so that it flies, lands and slides within three frames.
	w = newWorld(data(20, 12, base, doors()))
	u = w.add(1, BOT, 129, 176, { dz = -1 })
	w.push(1, -40, 0, -37.4)
	w.run(30)
	near("a push along the ground stops at the edge", u.z, 129, 0.1)
	near("without a jump too", u.moved or 0, 0, 0.01)

	-- So low that it is a hair over the ground for some frames.
	w = newWorld(data(20, 12, base, doors()))
	u = w.add(1, BOT, 296, 142, { dx = 0.03 })
	w.push(1, -3.8, 0.37, 60.5)
	w.run(30)
	near("a low flight stops at the edge", u.z, 511, 0.9)
	near("with no jump", u.moved or 0, 0, 0.01)
	-- A little over the line and high up, where a line to it does not count as crossing.
	w = newWorld(data(20, 12, base, doors()))
	u = w.add(1, BOT, 129, 300)
	w.run(15)
	u.x, u.y, u.vy, u.skids, u.flies = 127.8, 440, 2, true, true
	w.run(20)
	w.push(1, -40, 0, 5)
	w.run(100)
	near("one that is a hair over the edge goes no further", u.x, 128, 1.1)

	-- The engine hands out some damage between the gadgets' frame and the units' step.
	w = newWorld(data(20, 12, base, doors()))
	u = w.add(1, BOT, 140, 300)
	function w.between()
		if w.frame == 3 then
			w.push(1, -60, 3, 0)
		end
	end
	w.run(100)
	near("a push between two frames is held at once", u.moved or 0, 0, 0.01)
	near("at the edge", u.x, 129, 0.1)

	-- Doors.
	u = throw("through an open door", {}, 1024, 300, 0, 4, 6)
	check("it gets into the next room", u.z > 360, true)
	for _, state in ipairs({ "shut", "barrier" }) do
		local list = doors()
		list[2].state = state
		u = throw("at a door that is " .. state, { doors = list }, 1024, 300, 0, 4, 6)
		-- On its line it would stand on the raised ground, and come down on either side.
		near("it stops in front of the ground of a door that is " .. state, u.z, 352 - 25, 0.1)
		u = throw("fast at a door that is " .. state, { doors = list }, 1024, 300, 0, 4, 60)
		near("also a fast one", u.z, 352 - 25, 0.1)
		u = throw("along a wall at a door that is " .. state, { doors = list }, 961, 310, -3, 4, 9)
		check("and one that comes along a wall", u.z <= 352 - 25 + 0.1, true)
	end
end

do
	-- Many throws at once, from anywhere and to anywhere, one after another for each unit.
	for _, depth in ipairs({ 20, 400 }) do
		local seed = 11
		local function random(n)
			seed = (seed * 137 + 53) % 8191
			return seed / 8191 * n
		end
		local w = newWorld(data(20, 12, base, doors()), { depth = depth })
		local at, id = {}, 0
		while id < 120 do
			local x, z = random(1280), random(768)
			local kind = w.kind(x, z)
			if kind == FLOOR or kind == ROOF then
				id = id + 1
				local turn = random(6.28)
				local u = w.add(id, id % 2 == 0 and BOT or TANK, x, z, { dx = math.sin(turn), dz = math.cos(turn) })
				at[id] = { x, z }
				u.kind = kind
			end
		end
		local over = 0
		function w.after(n, u)
			-- One that touches a line by less than half an elmo has not crossed it.
			if w.crosses(at[n][1], at[n][2], u.x, u.z) then
				over = over + 1
			end
			at[n][1], at[n][2] = u.x, u.z
		end
		for _ = 1, 25 do
			for n = 1, 120 do
				if random(3) < 1 then
					local turn, speed = random(6.28), random(random(2) < 1 and 4 or 80)
					w.push(n, speed * math.cos(turn), random(2) < 1 and 0 or random(5), speed * math.sin(turn))
				end
			end
			w.run(20)
		end
		check("random throws over a drop of " .. depth .. " that cross an edge or a wall", over, 0)
		check("and none is put back after it", w.ask("counts").putBack, 0)
	end
end

do
	-- A throw that the gadget first hears of when the unit is in the air already, because
	-- Lua of a game gave it and no weapon.
	for _, speed in ipairs({ 5, 30, 90 }) do
		local w = newWorld(data(20, 12, base, doors()), { depth = 400 })
		local u = w.add(1, BOT, 140, 300)
		u.vx, u.vy, u.skids, u.flies = -speed, 4, true, true
		w.run(2)
		check("thrown by Lua at " .. speed .. " it is still as high as it flew", u.y > 407, true)
		w.run(600)
		check("thrown by Lua at " .. speed .. " it is on the deck", w.kind(u.x, u.z), FLOOR)
		near("at the edge", u.x, 129, 1.5)
		near("and it stands on it", u.y, 400, 0.1)
		check("it was put back if one step took it over", w.ask("counts").putBack, speed > 5 and 1 or 0)
		w = newWorld(data(20, 12, base, doors()))
		u = w.add(1, BOT, 840, 200)
		u.vx, u.vy, u.skids, u.flies = -speed, 4, true, true
		w.run(600)
		check("and at a wall it is in its room", w.kind(u.x, u.z), ROOF)
	end

	-- It walked round the corner of the doorway since the gadget last looked. A line from there
	-- goes through the wall, and it must not be taken back.
	local w = newWorld(data(20, 12, base, doors()))
	local u = w.add(1, BOT, 940, 315)
	w.run(15)
	u.x, u.z = 975, 345
	w.push(1, 1, 2, 0)
	w.run(100)
	check("a walk round a corner is no way through a wall", (u.moved or 0) == 0 and u.z == 345, true)
	u.x, u.z = 940, 315
	w.run(15)
	u.x, u.z, u.vx, u.vy, u.skids, u.flies = 975, 345, 1, 2, true, true
	w.run(100)
	check("also when Lua throws it", (u.moved or 0) == 0 and u.z == 345, true)
end

do
	-- Pushed by another unit. It never flies, and the engine keeps it on the ground.
	local w = newWorld(data(20, 12, base, doors()), { depth = 400 })
	local u = w.add(1, BOT, 134, 300)
	w.run(15)
	for _ = 1, 15 do
		w.step()
		u.x = u.x - 2
		u.y = w.height(u.x, u.z)
	end
	w.run(15)
	check("a unit that is pushed over an edge is on the deck again", w.kind(u.x, u.z), FLOOR)
	near("at the edge", u.x, 129, 0.1)
	near("and as high", u.y, 400, 0.1)
	check("it is counted", w.ask("counts").putBack, 1)
	-- On the slope beside the line one can still walk, so nobody is moved there.
	u.x, u.y = 124, w.height(124, 300)
	w.run(30)
	near("a step over the line is left", u.x, 124, 0.1)
	-- It has walked 100 along the edge since the last look, and is a step over it when it is hit.
	u.x, u.y, u.z = 131, 400, 200
	w.run(15)
	u.x, u.y, u.z = 126, w.height(126, 300), 300
	w.push(1, 0, 0.5, 0.3)
	w.run(3)
	near("one that is hit there is not taken back along the edge", u.z, 301, 2)
	near("but only to its line", u.x, 129, 1.5)
	-- Over a drop of 20 nobody comes to be much lower than the deck.
	local low = newWorld(data(20, 12, base, doors()), { depth = 20 })
	local v = low.add(1, BOT, 134, 300)
	low.run(15)
	v.x = 117
	v.y = low.height(117, 300)
	check("11 over an edge it is hardly lower", v.y > 392, true)
	low.run(15)
	near("and it is taken back to the deck", v.x, 129, 1)
	-- Up on a wall.
	w.add(2, BOT, 840, 200)
	w.run(15)
	w.units[2].x, w.units[2].y = 815, 448
	w.run(15)
	near("one that is pushed onto a wall comes down", w.units[2].x, 833, 0.1)
	near("to the floor", w.units[2].y, 400, 0.1)

	-- Lua takes a unit to the bottom of a drop, or to another room.
	u.x, u.z = 300, 500
	w.run(15)
	u.x, u.z = 300, 600
	u.y = w.height(300, 600)
	w.run(60)
	check("a unit that Lua moves further than it can be pushed stays", u.z, 600)
	w.push(1, 1, 3, 0)
	w.run(200)
	check("also when it is thrown there", w.kind(u.x, u.z), DROP)
	u.x, u.y, u.z = 300, 400, 300
	w.run(15)
	u.x, u.z = 1000, 200
	w.run(30)
	check("so does one that Lua puts in a room", u.x, 1000)
	u.z = 135
	w.run(15)
	u.z, u.y, u.scripted = 110, 448, true
	w.run(30)
	check("and one that Lua steers", u.z, 110)
	u.z, u.y, u.scripted = 135, 400, nil
	w.run(15)
	w.push(1, 0, 3, -9)
	u.scripted, u.vz = true, -9
	local held = w.ask("counts").held
	w.run(5)
	check("also one that was flying when Lua took it", w.ask("counts").held, held)
end

do
	-- What a transport loses.
	local function lose(x, z, more)
		local w = newWorld(data(20, 12, base, doors()), { depth = 400 })
		local u = w.add(1, BOT, 300, 300)
		for k, v in pairs(more or {}) do
			w[k] = v
		end
		w.run(15)
		u.carrier = 9
		u.x, u.y, u.z = x, 550, z
		w.run(20)
		u.carrier, u.skids, u.flies = nil, true, true
		w.holds:UnitUnloaded(1)
		local lowest, step, last = 1000, 0, u.y
		function w.after()
			lowest, step, last = math.min(lowest, u.y), math.max(step, last - u.y), u.y
		end
		w.run(300)
		return u, w, lowest, step
	end
	local u, w, lowest, step = lose(90, 300)
	check("shot down over a drop, its load comes to a floor", w.kind(u.x, u.z), LAND)
	check("the nearest one", u.x < 64 and u.x > 40, true)
	check("and does not fall far below it", lowest > 370, true)
	check("nor is it taken out of the air", step < 8, true)
	near("it stands there", u.y, 400, 0.1)
	u, w = lose(560, 200)
	check("the next one goes to the bridge or the deck", w.kind(u.x, u.z), FLOOR)
	u, w = lose(1000, 30)
	check("beside a building it does not come into it", w.kind(u.x, u.z), FLOOR)
	u, w = lose(850, 90)
	check("from the top of a wall it does find a place", w.kind(u.x, u.z) ~= SOLID and w.kind(u.x, u.z) ~= DROP, true)
	u, w = lose(300, 300)
	check("over a deck it is left alone", w.ask("counts").putBack, 0)
	u.x, u.y, u.z = 300, w.height(300, 640), 640
	w.run(30)
	w.push(1, 1, 3, 0)
	w.run(200)
	check("and where Lua moves it later it stays, as any other", w.kind(u.x, u.z), DROP)
	u, w = lose(90, 300, { taken = { { 50, 300, 40 } } })
	check("where something stands it takes another place", (u.x - 50) ^ 2 + (u.z - 300) ^ 2 >= 1600, true)
	check("that is a floor", w.kind(u.x, u.z) == LAND or w.kind(u.x, u.z) == FLOOR, true)
	u, w = lose(90, 300, { taken = { { 640, 384, 2000 } } })
	check("and stays where it fell when there is none", w.kind(u.x, u.z), DROP)
end

do
	-- What is watched, and what it costs. The calls to the engine are counted.
	local w = newWorld(data(20, 12, base, doors()))
	for id = 1, 150 do
		w.add(id, BOT, 200 + id, 300)
	end
	w.add(200, SHIP, 300, 300)
	w.add(201, STORE, 300, 300)
	w.run(15)
	w.calls = 0
	w.run(15)
	check("while nobody is thrown each unit is looked at once in 15 frames", w.calls, 150)
	w.calls = 0
	w.holds:UnitDamaged(1)
	check("a hit that throws nobody asks for a place and a speed", w.calls, 2)
	w.run(15)
	check("and is then forgotten", w.calls, 152)
	w.push(1, 0, 3, 0)
	w.run(120)
	w.calls = 0
	w.run(15)
	check("so is a unit that has landed", w.calls, 150)
	w.calls = 0
	w.holds:UnitDamaged(200)
	w.holds:UnitEnteredAir(200)
	w.holds:UnitDamaged(201)
	w.holds:UnitDamaged(999)
	w.holds:UnitEnteredAir(999)
	w.holds:UnitUnloaded(200)
	check("aircraft, buildings and unknown units are not looked at", w.calls, 0)

	-- A unit that is being built in a factory stands above the ground.
	w.units[2].y, w.units[2].unfinished = 420, true
	w.run(15)
	w.calls = 0
	w.run(15)
	check("nor is one in a factory in every frame", w.calls, 150)

	w.holds:UnitDestroyed(1)
	w.units[1] = nil
	w.holds:UnitDestroyed(999)
	w.calls = 0
	w.run(15)
	check("a dead one is not looked at", w.calls, 149)

	w.push(5, 0, 3, 0)
	w.run(5)
	w.holds:UnitDestroyed(5)
	w.calls = 0
	w.run(15)
	check("nor one that died in the air", w.calls, 148)

	-- Reversing, and up a slope.
	w.units[3].vz = -2
	w.holds:UnitDamaged(3)
	w.units[3].vz = 0
	w.units[4].dx, w.units[4].dz, w.units[4].vx = 1, 0, 3
	w.holds:UnitDamaged(4)
	w.units[4].vx = 0
	w.run(3)
	w.calls = 0
	w.run(15)
	check("walking and reversing are no throw for long", w.calls, 148)

	-- Off.
	w.ask("part", "thrown", false)
	w.calls = 0
	w.run(15)
	check("with the part off nobody is", w.calls, 0)
	w.add(300, BOT, 140, 300)
	w.push(300, -1.5, 3, 0)
	w.run(100)
	check("and a unit goes over the edge", w.kind(w.units[300].x, w.units[300].z), DROP)
end

do
	-- The gadget starts while a unit is in the air, as after a reload.
	local flying = { def = BOT, x = 140, y = 430, z = 300, vx = -6, vy = 0, vz = 0, dx = 0, dz = 1, skids = true, flies = true, inAir = true }
	local w = newWorld(data(20, 12, base, doors()), { units = { [7] = flying } })
	w.run(200)
	check("a unit that was in the air at the start is held", w.kind(flying.x, flying.z), FLOOR)

	-- A boat, on water that is 50 deep.
	w = newWorld(data(20, 12, base, doors()), { land = -50 })
	w.add(1, BOT, 30, 300, { y = -2, floats = true })
	w.push(1, 1, 0, 0)
	w.run(120)
	w.calls = 0
	w.run(15)
	check("a boat that was pushed is not looked at for ever", w.calls, 1)

	-- Without rooms.
	w = newWorld(nil)
	check("without the walls the gadget goes", w.removed["coilbox_walls_holds.lua"], true)
	check("and writes no mask", w.writes, 0)
	check("the half that is not synced has no calls", next(newWorld(nil, { unsynced = true }).holds) == "GetInfo", true)
end

if failures > 0 then
	print(failures .. " of " .. checks .. " failed")
	os.exit(1)
end
print("all passed (" .. checks .. " checks)")
