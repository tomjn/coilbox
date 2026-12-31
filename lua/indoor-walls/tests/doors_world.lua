-- The world for `doors_test.lua` and `doors_cost.lua`: the walls gadget, the one that keeps units
-- on their side, the one for doors and the piece keeper, against stub engine calls.
--
-- The ground is two arrays of 32-bit floats, as the engine has it. A feature moves as
-- CFeature::UpdatePosition has it: with MoveCtrl on by its speed alone, and without it it comes
-- down to the ground and is lifted out of it.

local ffi = require("ffi")

local LUA = (arg[0]:match("^(.*)/indoor%-walls/tests/[^/]+$") or "../..")
local FOLDER = LUA .. "/indoor-walls/luagaia/gadgets/"
local KEEPER = LUA .. "/piece-keeper/luagaia/gadgets/coilbox_pieces.lua"

local M = { FLOOR = 400 }

-- The cases that Rust has too, as Lua reads them.
function M.cases()
	local file = assert(io.open(LUA .. "/../shared/door-ground.json", "r"))
	local text = file:read("*a"):gsub('"(%w+)":', "%1 ="):gsub("%[", "{"):gsub("%]", "}")
	file:close()
	return assert(loadstring("return " .. text))()
end

local PARTS = { leaf = "leaf", bar = "bar", open = "lamp_open", shut = "lamp_shut", broken = "lamp_broken" }

-- A door as a rooms file has it, by a case. Its features are 32 in front of its middle.
function M.door(id, state, case, dx, dz)
	local leaf = {}
	for n, corner in ipairs(case.leaf) do
		leaf[n] = { corner[1] + (dx or 0), corner[2] + (dz or 0) }
	end
	local function half(n, m)
		return (leaf[n][1] + leaf[m][1]) / 2, (leaf[n][2] + leaf[m][2]) / 2
	end
	-- From side to side, and from the back to the front.
	local x1, z1 = half(1, 4)
	local x2, z2 = half(2, 3)
	local mx, mz = half(1, 3)
	local fx, fz = half(1, 2)
	local x, z = mx + (fx - mx) / 12 * 32, mz + (fz - mz) / 12 * 32
	local parts = {}
	for kind, name in pairs(PARTS) do
		parts[kind] = { ("cbi_door_%d_%s"):format(case.door, name), x, z, 0 }
	end
	return { id = id, x1 = x1, z1 = z1, x2 = x2, z2 = z2, state = state, top = 57, leaf = leaf, parts = parts }
end

local UNITS = {
	{ name = "bot", xsize = 2, zsize = 2, speed = 90, radius = 12, weapons = {} },
	{ name = "tank", xsize = 6, zsize = 6, speed = 60, radius = 30, weapons = {} },
	{ name = "plane", xsize = 6, zsize = 6, speed = 300, radius = 30, canFly = true, weapons = {} },
	{ name = "giant", xsize = 10, zsize = 10, speed = 30, radius = 116, weapons = {} },
	{ name = "store", xsize = 8, zsize = 4, speed = 0, radius = 60, isImmobile = true, weapons = {} },
}

-- `options`:
--   size         the side of the map in elmos, or 1024
--   fixed        the ground cannot change
--   params       the rules parameters of the game from before
--   untouched    the ground is flat, whatever the doors are
--   noKeeper     without the piece keeper
--   noType       mapinfo.lua has no terrain type for a barrier
--   types        the terrain types of a world before, which stay when the gadget starts again
function M.newWorld(doors, options)
	options = options or {}
	local size = options.size or 1024
	local last = size / 8
	local world = {
		frame = 0,
		units = {},
		features = {},
		params = options.params or {},
		said = {},
		lays = {},
		calls = 0,
		seen = 0,
		errors = {},
		gadgets = {},
	}
	local now, original = ffi.new("float[?]", (last + 1) ^ 2), ffi.new("float[?]", (last + 1) ^ 2)
	local function at(x, z)
		assert(x % 8 == 0 and z % 8 == 0, "a place that is no point")
		return z / 8 * (last + 1) + x / 8
	end
	for n = 0, (last + 1) ^ 2 - 1 do
		now[n], original[n] = M.FLOOR, M.FLOOR
	end
	local function heightNear(x, z)
		return now[math.floor(z / 8 + 0.5) * (last + 1) + math.floor(x / 8 + 0.5)]
	end
	function world.heights(x, z)
		return now[at(x, z)] - M.FLOOR, original[at(x, z)] - M.FLOOR
	end
	function world.dent(x, z, high)
		now[at(x, z)] = M.FLOOR + high
	end
	-- The highest and the lowest ground of the map over the floor, and whether both heights agree.
	function world.ground()
		local low, high, same = 1e9, -1e9, true
		for n = 0, (last + 1) ^ 2 - 1 do
			low, high = math.min(low, now[n]), math.max(high, now[n])
			same = same and now[n] == original[n]
		end
		return high - M.FLOOR, low - M.FLOOR, same
	end

	local FeatureDefs, FeatureDefNames = {}, {}
	local function featureDef(name, custom)
		if not FeatureDefNames[name] then
			local def = { id = #FeatureDefs + 1, name = name, customParams = custom }
			FeatureDefs[def.id], FeatureDefNames[name] = def, def
		end
		return FeatureDefNames[name].id
	end
	featureDef("wreck", {})

	local setting
	local function setFunc(which)
		return function(f, ...)
			assert(not options.fixed, "a call that does nothing on this map")
			assert(not setting, "one inside the other")
			setting = { map = which, x1 = 1e9, x2 = -1, z1 = 1e9, z2 = -1, n = 0 }
			f(...)
			if which == now then
				-- CBasicMapDamage::RecalcArea does nothing for an area of 0.
				assert(setting.x2 > setting.x1 and setting.z2 > setting.z1, "a row of points and no area")
				world.lays[#world.lays + 1] = { frame = world.frame, points = setting.n, y = setting.y - M.FLOOR }
			end
			setting = nil
		end
	end
	local function setHeight(which)
		return function(x, z, y)
			assert(setting and setting.map == which, "outside of its function")
			which[at(x, z)] = y
			setting.x1, setting.x2 = math.min(setting.x1, x), math.max(setting.x2, x)
			setting.z1, setting.z2 = math.min(setting.z1, z), math.max(setting.z2, z)
			setting.n, setting.y = setting.n + 1, y
		end
	end

	local function each(name, ...)
		for _, g in ipairs(world.gadgets) do
			if g[name] then
				g[name](g, ...)
			end
		end
	end
	local nextFeature = 100
	local function inside(list, x1, z1, x2, z2)
		local found = {}
		for id, one in pairs(list) do
			if one.x >= x1 and one.x <= x2 and one.z >= z1 and one.z <= z2 then
				found[#found + 1] = id
			end
		end
		table.sort(found)
		return found
	end

	-- The terrain type of each square of 16, where it is not 3.
	world.types = options.types or {}
	local function typeKey(x, z)
		return math.floor(z / 16) * 1000 + math.floor(x / 16)
	end
	function world.isClosed(x, z)
		return world.types[typeKey(x, z)] == 252
	end

	local globalLos = {}
	local Spring = {
		Echo = function(text)
			world.said[#world.said + 1] = text
		end,
		GetGameFrame = function()
			return world.frame
		end,
		GetAllyTeamList = function()
			return { 0, 1 }
		end,
		GetAllUnits = function()
			return inside(world.units, -1e9, -1e9, 1e9, 1e9)
		end,
		GetAllFeatures = function()
			return inside(world.features, -1e9, -1e9, 1e9, 1e9)
		end,
		GetGlobalLos = function(ally)
			return globalLos[ally] or false
		end,
		SetGlobalLos = function(ally, is)
			if is then
				world.seen = world.seen + 1
			end
			globalLos[ally] = is
		end,
		GetGameRulesParam = function(name)
			return world.params[name]
		end,
		SetGameRulesParam = function(name, value)
			world.params[name] = value
		end,
		GetGroundHeight = heightNear,
		GetGroundOrigHeight = function(x, z)
			return original[at(x, z)]
		end,
		GetTerrainTypeData = function(n)
			return n, n == 252 and not options.noType and "Coilbox barrier" or "Default"
		end,
		SetMapSquareTerrainType = function(x, z, new)
			local key = typeKey(x, z)
			local old = world.types[key] or 3
			world.types[key] = new
			return old
		end,
		GetGroundNormal = function()
			return 0, 1, 0
		end,
		SetSquareBuildingMask = function() end,
		Pos2BuildPos = function(_, x, y, z)
			return x, y, z
		end,
		SetHeightMapFunc = setFunc(now),
		SetOriginalHeightMapFunc = setFunc(original),
		SetHeightMap = setHeight(now),
		SetOriginalHeightMap = setHeight(original),
		-- Features
		GetFeatureDefID = function(id)
			return world.features[id].def
		end,
		GetFeaturePosition = function(id)
			local f = world.features[id]
			return f.x, f.y, f.z
		end,
		GetFeatureHeading = function()
			return 0
		end,
		GetFeatureRulesParam = function() end,
		GetFeaturesInRectangle = function(...)
			return inside(world.features, ...)
		end,
		SetFeatureMoveCtrl = function(id, on, vx, vy, vz)
			assert(on and vx == 0 and vz == 0)
			world.features[id].speed = vy
		end,
		SetFeaturePosition = function(id, x, y, z)
			local f = world.features[id]
			f.x, f.y, f.z = x, y, z
		end,
		CreateFeature = function(def, x, y, z)
			return world.feature(def, x, y, z)
		end,
		DestroyFeature = function(id)
			world.destroyed = (world.destroyed or 0) + 1
			world.deleteFeature(id)
		end,
		-- Units
		ValidUnitID = function(id)
			return world.units[id] ~= nil
		end,
		GetUnitDefID = function(id)
			return world.units[id].def
		end,
		GetUnitPosition = function(id)
			local u = world.units[id]
			if u then
				return u.x, u.y, u.z
			end
		end,
		GetUnitVelocity = function(id)
			local u = world.units[id]
			return u.vx, u.vy, u.vz, math.sqrt(u.vx ^ 2 + u.vy ^ 2 + u.vz ^ 2)
		end,
		SetUnitVelocity = function(id, x, y, z)
			local u = world.units[id]
			u.vx, u.vy, u.vz = x, y, z
		end,
		SetUnitPosition = function(id, x, y, z)
			local u = world.units[id]
			u.x, u.y, u.z = x, y, z
		end,
		GetUnitDirection = function()
			return 0, 0, 1
		end,
		GetUnitIsDead = function(id)
			return world.units[id].dead or false
		end,
		GetUnitIsBeingBuilt = function()
			return false
		end,
		GetUnitTransporter = function() end,
		GetUnitAllyTeam = function()
			return 0
		end,
		GetUnitRadius = function(id)
			return UNITS[world.units[id].def].radius
		end,
		GetUnitBuildFacing = function(id)
			return world.units[id].facing or 0
		end,
		GetUnitsInRectangle = function(...)
			world.looks = (world.looks or 0) + 1
			return inside(world.units, ...)
		end,
		DestroyUnit = function(id)
			local u = world.units[id]
			world.units[id] = nil
			each("UnitDestroyed", id, u.def)
			-- Its wreck is there in the next frame.
			world.later = world.later or {}
			table.insert(world.later, u)
		end,
		MoveCtrl = {
			IsEnabled = function(id)
				return world.units[id].held or false
			end,
		},
	}
	if options.count then
		for name, f in pairs(Spring) do
			if type(f) == "function" then
				Spring[name] = function(...)
					world.calls = world.calls + 1
					return f(...)
				end
			end
		end
	end

	function world.feature(def, x, y, z)
		local id = nextFeature
		nextFeature = nextFeature + 1
		def = type(def) == "string" and FeatureDefNames[def].id or def
		world.features[id] = { def = def, x = x, y = y or heightNear(x, z), z = z }
		each("FeatureCreated", id)
		return id
	end
	function world.deleteFeature(id)
		each("FeatureDestroyed", id)
		world.features[id] = nil
	end
	-- The feature of a part of a door, and how high it is over the floor.
	function world.part(id, kind)
		for _, data in ipairs(doors) do
			if data.id == id then
				local own = data.parts[kind]
				for featureID, f in pairs(world.features) do
					if FeatureDefs[f.def].name == own[1] and math.abs(f.x - own[2]) < 1 and math.abs(f.z - own[3]) < 1 then
						return f.y - M.FLOOR, featureID
					end
				end
			end
		end
	end

	function world.unit(id, name, x, z, more)
		local u = { x = x, z = z, y = heightNear(x, z), vx = 0, vy = 0, vz = 0 }
		for n, def in ipairs(UNITS) do
			if def.name == name then
				u.def = n
			end
		end
		for k, v in pairs(more or {}) do
			u[k] = v
		end
		world.units[id] = u
		each("UnitCreated", id, u.def)
		return u
	end

	for _, data in ipairs(doors) do
		for _, own in pairs(data.parts or {}) do
			local def = featureDef(own[1], { coilbox_piece = "1" })
			world.features[nextFeature] = { def = def, x = own[2], y = M.FLOOR, z = own[3] }
			nextFeature = nextFeature + 1
		end
	end

	local rooms = { cell = 64, across = size / 64, down = size / 64, height = M.FLOOR, ceiling = 57, doors = doors }
	rooms.rows = {}
	for j = 1, rooms.down do
		rooms.rows[j] = ("r"):rep(rooms.across * 4)
	end
	world.rooms = rooms

	local GG = {}
	world.GG = GG
	local function load(path)
		local env = {
			math = math,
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
			UnitDefs = UNITS,
			WeaponDefs = {},
			FeatureDefs = FeatureDefs,
			FeatureDefNames = FeatureDefNames,
			Game = { gravity = 130, gameSpeed = 30, squareSize = 8, mapSizeX = size, mapSizeZ = size, mapDamage = not options.fixed },
			VFS = {
				MAP = "m",
				FileExists = function()
					return true
				end,
				Include = function()
					return rooms
				end,
			},
			Script = { SetWatchWeapon = function() end },
			SendToUnsynced = function() end,
			Spring = Spring,
			gadgetHandler = {
				IsSyncedCode = function()
					return true
				end,
				RegisterGlobal = function(_, _, value)
					world.ask = value
				end,
				DeregisterGlobal = function() end,
				RemoveGadget = function()
					world.removed = path
				end,
			},
		}
		local chunk = assert(loadfile(path))
		setfenv(chunk, env)
		chunk()
		return env.gadget
	end

	local walls = load(FOLDER .. "coilbox_walls.lua")
	-- What it does with units and shots is in `walls_test.lua`.
	walls.GameFrame, walls.UnitCreated, walls.UnitDestroyed = nil, nil, nil
	local keeper = not options.noKeeper and load(KEEPER) or nil
	local holds = load(FOLDER .. "coilbox_walls_holds.lua")
	world.doors = load(FOLDER .. "coilbox_walls_doors.lua")
	world.holds = holds
	for _, g in pairs({ walls, keeper or walls, holds, world.doors }) do
		assert(g:GetInfo().layer)
	end
	-- As the ground of the map file is, which knows no barrier.
	if not options.untouched then
		for _, data in ipairs(doors) do
			if data.state == "shut" and data.leaf then
				local points = world.doors.internals.pointsIn(data.leaf)
				for n = 1, #points, 2 do
					now[at(points[n], points[n + 1])] = M.FLOOR + 48
					original[at(points[n], points[n + 1])] = M.FLOOR + 48
				end
			end
		end
	end
	for _, g in ipairs({ walls, keeper or false, holds, world.doors }) do
		if g then
			if g.Initialize then
				g:Initialize()
			end
			world.gadgets[#world.gadgets + 1] = g
		end
	end

	-- A frame of the engine: the gadgets, then the features and the units.
	function world.step()
		world.frame = world.frame + 1
		local wrecks = world.later or {}
		world.later = nil
		for _, u in ipairs(wrecks) do
			world.feature("wreck", u.x, nil, u.z)
		end
		each("GameFrame", world.frame)
		for _, f in pairs(world.features) do
			if f.speed then
				f.y = f.y + f.speed
			else
				f.y = heightNear(f.x, f.z)
			end
		end
		for _, u in pairs(world.units) do
			u.x, u.y, u.z = u.x + u.vx, u.y + u.vy, u.z + u.vz
			if u.vx ~= 0 or u.vy ~= 0 or u.vz ~= 0 then
				u.vy = u.vy - 130 / 900
				local ground = heightNear(u.x, u.z)
				if u.y <= ground then
					u.y, u.vx, u.vy, u.vz = ground, 0, 0, 0
				end
			end
		end
		if world.after then
			world.after()
		end
	end
	function world.run(frames)
		for _ = 1, frames do
			world.step()
		end
	end
	return world
end

return M
