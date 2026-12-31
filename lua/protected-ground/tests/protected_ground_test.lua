-- The protected ground gadget, run against a stand-in for the engine's ground.
--
-- The stand-in follows the engine's source where the gadget depends on it.
-- Heights are 32-bit floats. They are read no further than 1 elmo inside the
-- edge of the map (InterpolateCornerHeight in rts/Map/Ground.cpp). A change
-- whose rectangle has no area reaches neither paths nor sight (RecalcArea in
-- rts/Map/BasicMapDamage.cpp).

local ffi = require("ffi")

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local GADGET = root .. "/luarules/gadgets/coilbox_protected_ground.lua"

local failures = 0
local function check(what, got, want)
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

local HARD = 1000000000

-- The three orders of what Spring.GetGroundInfo returns.
local ORDERS = {
	engine = function(hardness)
		return 7, "Floor", 0.5, hardness, 1, 1, 1, 1, true
	end,
	zeroK = function(hardness)
		return "Floor", 0.5, hardness, 1, 1, 1, 1, true, 7
	end,
	old = function(hardness)
		return "Floor", 0.5, hardness, 1, 1, 1, 1, true
	end,
}

local FACTORY, TANK = 1, 2

--- A map of 512 by 512 elmos, or `options.size`, with the gadget loaded and started on it.
--- `isHard(tx, tz)` says which squares of 16 elmos have the mark.
local function start(isHard, options)
	options = options or {}
	local size = options.size or 512
	local last = size / 8
	local world = { echoed = {}, calls = {}, reads = 0, units = {}, GG = options.GG or {} }
	local now = ffi.new("float[?]", (last + 1) ^ 2)
	local original = ffi.new("float[?]", (last + 1) ^ 2)
	local function at(px, pz)
		return pz * (last + 1) + px
	end
	for pz = 0, last do
		for px = 0, last do
			local height = 100 + px * 1.3 + pz * 0.7
			now[at(px, pz)], original[at(px, pz)] = height, height
		end
	end

	local function interpolate(map)
		return function(x, z)
			x = math.min(math.max(x, 0), size - 1) / 8
			z = math.min(math.max(z, 0), size - 1) / 8
			local ix, iz = math.floor(x), math.floor(z)
			local dx, dz = x - ix, z - iz
			local a, b = map[at(ix + 1, iz)], map[at(ix, iz + 1)]
			if dx + dz < 1 then
				local h = map[at(ix, iz)]
				return h + dx * (a - h) + dz * (b - h)
			end
			local h = map[at(ix + 1, iz + 1)]
			return h + (1 - dx) * (b - h) + (1 - dz) * (a - h)
		end
	end

	local float = ffi.new("float[1]")
	local function read(map)
		local get = interpolate(map)
		return function(x, z)
			float[0] = get(x, z)
			return float[0]
		end
	end

	local readNow = read(now)
	local call
	local function set(x, z, change)
		assert(call, "only inside SetHeightMapFunc")
		local px, pz = math.floor(x / 8), math.floor(z / 8)
		if px < 0 or pz < 0 or px > last or pz > last then
			return
		end
		call.x1, call.x2 = math.min(call.x1, px), math.max(call.x2, px)
		call.z1, call.z2 = math.min(call.z1, pz), math.max(call.z2, pz)
		now[at(px, pz)] = change(now[at(px, pz)])
	end

	local env = {
		type = type,
		next = next,
		pairs = pairs,
		math = math,
		gadget = {},
		gadgetHandler = {
			IsSyncedCode = function()
				return options.synced ~= false
			end,
			RemoveGadget = function()
				world.removed = true
			end,
		},
		GG = world.GG,
		Game = {
			mapDamage = options.mapDamage ~= false,
			squareSize = 8,
			mapSizeX = size,
			mapSizeZ = size,
			gameSpeed = 30,
		},
		UnitDefs = {
			[FACTORY] = { isImmobile = true, xsize = 12, zsize = 6 },
			[TANK] = { isImmobile = false, xsize = 12, zsize = 6 },
		},
		Spring = {
			Echo = function(text)
				world.echoed[#world.echoed + 1] = text
			end,
			GetGroundInfo = function(x, z)
				local hard = isHard(math.floor(x / 16), math.floor(z / 16))
				return ORDERS[options.order or "engine"](hard and HARD or 1)
			end,
			GetGroundHeight = function(x, z)
				world.reads = world.reads + 1
				return readNow(x, z)
			end,
			GetGroundOrigHeight = read(original),
			SetHeightMap = function(x, z, height)
				set(x, z, function()
					return height
				end)
			end,
			AddHeightMap = function(x, z, height)
				set(x, z, function(before)
					return before + height
				end)
			end,
			SetHeightMapFunc = function(change, ...)
				call = { x1 = last, x2 = -1, z1 = last, z2 = 0 }
				change(...)
				world.calls[#world.calls + 1] = call
				call = nil
			end,
			GetUnitsInRectangle = function(x1, z1, x2, z2)
				local found = {}
				for id, unit in pairs(world.units) do
					if unit.x >= x1 and unit.x <= x2 and unit.z >= z1 and unit.z <= z2 then
						found[#found + 1] = id
					end
				end
				return found
			end,
			GetUnitDefID = function(id)
				return world.units[id].def
			end,
			GetUnitBuildFacing = function(id)
				return world.units[id].facing or 0
			end,
			GetUnitPosition = function(id)
				local unit = world.units[id]
				if unit then
					return unit.x, 0, unit.z
				end
			end,
			GetUnitIsDead = function(id)
				return world.units[id] and world.units[id].dead or false
			end,
		},
	}
	local chunk = assert(loadfile(GADGET))
	setfenv(chunk, env)
	world.returned = chunk()
	world.gadget = env.gadget
	if world.returned ~= false then
		world.gadget:Initialize()
	end

	function world.dig(px, pz, by)
		now[at(px, pz)] = now[at(px, pz)] + by
	end
	function world.set(px, pz, height)
		now[at(px, pz)] = height
	end
	function world.setOriginal(px, pz, height)
		original[at(px, pz)] = height
	end
	function world.height(px, pz)
		return now[at(px, pz)]
	end
	--- How far a point is from its original height, to a hundredth.
	function world.off(px, pz)
		return math.floor(math.abs(now[at(px, pz)] - original[at(px, pz)]) * 100 + 0.5) / 100
	end
	--- Runs the gadget for one second.
	function world.second()
		world.calls = {}
		for frame = 1, 30 do
			world.gadget:GameFrame(frame)
		end
	end
	--- Runs the gadget for some frames, and answers the most points it read in one and the most
	--- changes it made in one.
	function world.frames(count)
		local reads, calls = 0, 0
		for _ = 1, count do
			world.reads, world.calls = 0, {}
			world.gadget:GameFrame()
			reads, calls = math.max(reads, world.reads), math.max(calls, #world.calls)
		end
		return reads, calls
	end
	return world
end

local function everywhere()
	return true
end

-- The west half, whose last square is 15. Its points go from 0 to 32.
local function west(tx)
	return tx < 16
end

for name in pairs(ORDERS) do
	local world = start(west, { order = name })
	check(name .. ": points found", world.echoed[1], "Coilbox protected ground: 2145 points of the heightmap")
	world.dig(32, 20, -40)
	world.dig(33, 20, -40)
	world.second()
	check(name .. ": a point on the edge of the area goes back", world.off(32, 20), 0)
	check(name .. ": the point beside it stays dug", world.off(33, 20), 40)
end

do -- One square has nine points. These are in four blocks.
	local world = start(function(tx, tz)
		return tx == 7 and tz == 7
	end)
	check("points of one square", world.echoed[1]:match("%d+"), "9")
	for pz = 13, 17 do
		for px = 13, 17 do
			world.dig(px, pz, 5)
		end
	end
	world.second()
	for pz = 13, 17 do
		for px = 13, 17 do
			local inside = px >= 14 and px <= 16 and pz >= 14 and pz <= 16
			check(("point %d %d"):format(px, pz), world.off(px, pz), inside and 0 or 5)
		end
	end
end

do -- Zero-K asks before it terraforms.
	local asked = {}
	local before = function(x)
		asked[#asked + 1] = x
		return x < 400
	end
	local GG = { map_AllowPositionTerraform = before }
	local world = start(west, { GG = GG })
	check("no terraforming on protected ground", GG.map_AllowPositionTerraform(256, 80), false)
	check("open ground may be terraformed", GG.map_AllowPositionTerraform(264, 80), true)
	check("the old function is asked about open ground", asked[1], 264)
	check("and its no is a no", GG.map_AllowPositionTerraform(480, 80), false)
	world.gadget:Shutdown()
	check("the old function is back after a shutdown", GG.map_AllowPositionTerraform, before)
	check("outside the map", start(west).GG.map_AllowPositionTerraform(-80, -80), true)
	check("with no old function", start(west).GG.map_AllowPositionTerraform(264, 80), true)

	local later = function() end
	local other = start(west)
	other.GG.map_AllowPositionTerraform = later
	other.gadget:Shutdown()
	check("a function set after this one is left", other.GG.map_AllowPositionTerraform, later)
end

do -- A building may level the ground under it.
	-- 12 by 6 squares round point 20, 20, which are the points 14 to 26 and
	-- 17 to 23. It stands across four blocks.
	local world = start(everywhere)
	world.units[1] = { def = FACTORY, x = 160, z = 160 }
	for pz = 16, 24 do
		for px = 13, 27 do
			world.set(px, pz, 50)
		end
	end
	world.second()
	check("the middle stays level", world.height(20, 20), 50)
	check("a corner stays level", world.height(14, 17), 50)
	check("the other corner stays level", world.height(26, 23), 50)
	check("west of it goes back", world.off(13, 20), 0)
	check("east of it goes back", world.off(27, 20), 0)
	check("north of it goes back", world.off(20, 16), 0)
	check("south of it goes back", world.off(20, 24), 0)
	world.units[1] = nil
	world.second()
	check("the middle goes back when it is gone", world.off(20, 20), 0)
	check("a corner goes back when it is gone", world.off(14, 17), 0)

	world.units[1] = { def = FACTORY, x = 160, z = 160, facing = 1 }
	world.set(20, 26, 50)
	world.set(26, 20, 50)
	world.second()
	check("a building that is turned holds the ground along it", world.height(20, 26), 50)
	check("and not the ground across it", world.off(26, 20), 0)

	world.units[1] = { def = TANK, x = 160, z = 160 }
	world.set(20, 20, 50)
	world.second()
	check("a unit that can move is no building", world.off(20, 20), 0)
end

do -- A door sets the original height, and then the height.
	local world = start(everywhere)
	local floor = world.height(8, 8)
	for px = 6, 10 do
		world.setOriginal(px, 8, 148)
		world.set(px, 8, 148)
	end
	world.second()
	check("a shut door stays shut", world.height(8, 8), 148)
	check("with nothing to put back", #world.calls, 0)
	world.dig(8, 8, -30)
	world.second()
	check("a crater in a shut door is filled", world.height(8, 8), 148)
	for px = 6, 10 do
		world.setOriginal(px, 8, floor)
		world.set(px, 8, floor)
	end
	world.second()
	check("an open door stays open", world.height(8, 8), floor)
	check("with nothing to put back either", #world.calls, 0)
end

do -- Each change is worked out by itself, and all of it is.
	local world = start(everywhere)
	world.dig(2, 2, -10)
	world.dig(60, 60, -10)
	world.second()
	check("two changes far apart make two calls", #world.calls, 2)

	for _, point in ipairs({ { 20, 20 }, { 0, 0 }, { 64, 64 }, { 64, 0 }, { 0, 64 }, { 64, 30 }, { 30, 64 } }) do
		local px, pz = point[1], point[2]
		local name = ("one point at %d %d"):format(px, pz)
		world.dig(px, pz, -10)
		world.second()
		check(name .. " goes back", world.off(px, pz), 0)
		check(name .. " makes one call", #world.calls, 1)
		local call = world.calls[1] or { x1 = 0, x2 = 0, z1 = 0, z2 = 0 }
		check(name .. " is widened to the west", call.x1, math.max(px - 1, 0))
		check(name .. " is widened to the east", call.x2, math.min(px + 1, 64))
		check(name .. " is widened to the north", call.z1, math.max(pz - 1, 0))
		check(name .. " is widened to the south", call.z2, math.min(pz + 1, 64))
		world.second()
		check(name .. " is then left alone", #world.calls, 0)
	end
end

do -- One second is enough for all of a map, a part of it in each frame.
	local world = start(everywhere, { size = 1024 })
	for pz = 0, 128 do
		for px = 0, 128 do
			world.dig(px, pz, -10)
		end
	end
	local most = 0
	for frame = 1, 30 do
		world.calls = {}
		world.gadget:GameFrame(frame)
		most = math.max(most, #world.calls)
	end
	local left = 0
	for pz = 0, 128 do
		for px = 0, 128 do
			left = left + (world.off(px, pz) > 0 and 1 or 0)
		end
	end
	check("points left after a second", left, 0)
	check("the 81 blocks are shared out over 30 frames", most, 3)
end

-- A map of 16 by 16 has 4225 blocks, so one time round takes 14 frames, and
-- 16 times take 212.
local LARGE = { size = 8192 }
local BUDGET = 320 * 16

do -- The points of a frame do not grow with the map.
	local world = start(everywhere, LARGE)
	check("no frame reads more than its budget", world.frames(230) <= BUDGET, true)

	-- 32 elmos are four points. It is seen however it lies to the blocks.
	for shift = 0, 3 do
		for pz = 500, 503 do
			for px = 500, 503 do
				world.dig(px + shift, pz + 3 - shift, -10)
			end
		end
		world.frames(16)
		local worst = 0
		for pz = 500, 506 do
			for px = 500, 506 do
				worst = math.max(worst, world.off(px, pz))
			end
		end
		check(("a change 32 wide goes back in one time round, moved by %d"):format(shift), worst, 0)
	end
end

do -- One point alone is found when all points have been read.
	local world = start(everywhere, LARGE)
	-- The start that comes last.
	world.dig(512, 515, -10)
	world.frames(190)
	check("one point is not seen at first", world.off(512, 515), 10)
	world.frames(30)
	check("and goes back within the 16 times round", world.off(512, 515), 0)
end

do -- The little of a change that lies in the next block goes back with the rest.
	local world = start(everywhere, LARGE)
	for pz = 504, 511 do
		for px = 504, 511 do
			world.dig(px, pz, -10)
		end
	end
	-- These come late in the starts of their blocks.
	world.dig(512, 511, -10)
	world.dig(511, 512, -10)
	world.dig(512, 512, -10)
	world.dig(512, 509, -10)
	world.frames(16)
	check("the point to the east", world.off(512, 511), 0)
	check("the point to the south", world.off(511, 512), 0)
	check("the point at the corner", world.off(512, 512), 0)
	check("the point further up the side", world.off(512, 509), 0)
end

do -- A building on a large map.
	local world = start(everywhere, LARGE)
	local function level()
		for pz = 160, 168 do
			for px = 153, 167 do
				world.set(px, pz, 50)
			end
		end
	end
	-- After 60 frames the blocks that come next are far to the south of it.
	world.frames(60)
	world.units[1] = { def = FACTORY, x = 1280, z = 1312 }
	level()
	world.gadget:UnitFinished(1, FACTORY)
	world.frames(1)
	check("round a finished building it goes back in the next frame", world.off(153, 164), 0)
	check("under it the ground stays level", world.height(160, 164), 50)
	world.gadget:UnitFinished(1, TANK)
	world.frames(1)
	check("a unit that can move has nothing checked", #world.calls, 0)

	check("a building does not raise what a frame reads", world.frames(230) <= BUDGET, true)
	check("under it the ground is still level", world.height(160, 164), 50)
	world.dig(160, 164, -5)
	world.frames(230)
	check("and may change again", world.height(160, 164), 45)

	-- A dying unit is still there while its death is played.
	world.units[1].dead = true
	world.gadget:UnitDestroyed(1, FACTORY)
	world.frames(1)
	check("when it dies the ground goes back in the next frame", world.off(160, 164), 0)
	check("and at its corner", world.off(154, 161), 0)

	-- Lua can move a building with no word to the gadget.
	world.units[1] = { def = FACTORY, x = 1280, z = 1312 }
	level()
	world.frames(230)
	check("a new building holds the ground", world.height(160, 164), 50)
	world.units[1].x = 4096
	world.frames(16)
	check("ground that a building was moved away from goes back", world.off(160, 164), 0)
end

do -- Many changes at once are shared out.
	local world = start(everywhere, LARGE)
	for n = 1, 40 do
		for pz = 0, 7 do
			for px = 0, 7 do
				world.dig(n * 16 + 4 + px, 500 + pz, -10)
			end
		end
	end
	local _, calls = world.frames(30)
	check("the most changes in a frame", calls, 10)
	local worst = 0
	for n = 1, 40 do
		for pz = 500, 507 do
			for px = n * 16 + 4, n * 16 + 11 do
				worst = math.max(worst, world.off(px, pz))
			end
		end
	end
	check("and all go back", worst, 0)
end

do -- What is read at the edge of the map is part the point before it.
	local world = start(everywhere)
	-- This one covers the points up to 63, and the last is 64.
	world.units[1] = { def = FACTORY, x = 456, z = 240 }
	world.set(63, 30, 50)
	world.second()
	check("the point under the building stays", world.height(63, 30), 50)
	check("the last point keeps its height", world.off(64, 30), 0)
	check("and is not set", #world.calls, 0)
end

do -- Where there is nothing to do.
	local none = start(function()
		return false
	end)
	check("no protected ground: the gadget ends", none.removed, true)
	check("no protected ground: Zero-K gets no function", none.GG.map_AllowPositionTerraform, nil)
	check("a map that is not deformable", start(everywhere, { mapDamage = false }).returned, false)
	check("the unsynced half is turned down", start(everywhere, { synced = false }).returned, false)
end

do
	local info = start(everywhere).gadget:GetInfo()
	check("the layer is after Zero-K's map border", info.layer > 100, true)
	check("licence", info.license, "GNU GPL, v2 or later")
end

if failures > 0 then
	print(failures .. " failed")
	os.exit(1)
end
print("all passed")
