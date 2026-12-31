-- The gadget that keeps aircraft from flying through walls, run together with the walls gadget
-- against the stub engine of `air_world.lua`, which counts each time that an aircraft crosses a
-- wall and how close it came to one.

local folder = arg[0]:match("^(.*)/[^/]+$") or "."
package.path = folder .. "/?.lua;" .. package.path
local W = require("air_world")
local CMD, data = W.CMD, W.data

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

local function above(what, got, least)
	checks = checks + 1
	if not got or got < least then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted at least %s"):format(what, tostring(got), tostring(least)))
	end
end

local C = 64
local function box(u, v, a, b, c, d)
	return u > a and u < b and v > c and v < d
end

-- A building in the middle of open land, 16 to 40 across and 20 to 36 down, in squares of 64:
--   A  a room of 512, 18 to 26 across and 22 to 30 down
--   B  a room of 256, 30 to 34 across and 22 to 26 down
--   a hall of 128 between them with a door of 96, and posts beside it
--   west   a door of 192 from A to the land
--   cargo  a door of 320 from A to the land in the north
--   south  a way out of B with two turns, and a door of 192
--   D  a room of 256 by 128 with no door at all
local function station(u, v)
	if not box(u, v, 16, 40, 20, 36) then
		return "."
	elseif
		box(u, v, 18, 26, 22, 30)
		or box(u, v, 30, 34, 22, 26)
		or box(u, v, 26, 30, 23, 25)
		or box(u, v, 16, 18, 24, 27)
		or box(u, v, 20, 25, 20, 22)
		or box(u, v, 31, 34, 26, 31)
		or box(u, v, 34, 38, 28, 31)
		or box(u, v, 35, 38, 31, 36)
		or box(u, v, 18, 22, 32, 34)
	then
		return "r"
	end
	return "s"
end
local function stationDoors(states)
	states = states or {}
	return {
		{ id = "hall", x1 = 28 * C, z1 = 23 * C, x2 = 28 * C, z2 = 25 * C, state = states.hall or "open", clear = 96 },
		{ id = "west", x1 = 17 * C, z1 = 24 * C, x2 = 17 * C, z2 = 27 * C, state = states.west or "open" },
		{ id = "cargo", x1 = 20 * C, z1 = 21 * C, x2 = 25 * C, z2 = 21 * C, state = states.cargo or "open" },
		{ id = "south", x1 = 35 * C, z1 = 34 * C, x2 = 38 * C, z2 = 34 * C, state = states.south or "open" },
	}
end
local ALL_SHUT = { hall = "shut", west = "shut", cargo = "shut", south = "shut" }
local function newStation(states, options)
	return W.newWorld(data(56, 48, station, stationDoors(states)), options)
end
local MID_A, MID_B, MID_D = { 22 * C, 26 * C }, { 32 * C, 24 * C }, { 20 * C, 33 * C }

local SHIPS = {
	"lozgnat",
	"lozwasp",
	"lozdragonfly",
	"lozbumblebee",
	"lozairengineer",
	"lozcrane",
	"lozhornet",
	"fedairengineer",
	"fedcondor",
	"fedeagle",
	"loztitan",
}
local PLANES = { "fedswift", "fedsparrow", "fedcrow", "fedhawk", "fedfalcon", "lozlocust" }

local function heldOf(w, id)
	local unit = w.lib.units[id]
	return unit and unit.held
end
local function stateOf(w, id)
	local held = heldOf(w, id)
	return held and held.state
end

local seed = 7
local function random(n)
	seed = (seed * 137 + 53) % 8191
	return seed / 8191 * n
end

-- ---------------------------------------------------------------------------
-- How far it is to a wall

do
	local w = newStation()
	local lib, grid = w.lib, nil
	near("in the middle of the room of 256", (lib.clearance(MID_B[1], MID_B[2])), 128, 0.01)
	near("beside its wall", (lib.clearance(MID_B[1], 22 * C + 10)), 10, 0.01)
	near("in the middle of the door of 96", (lib.clearance(28 * C, 24 * C)), 48, 0.01)
	near("in the hall away from the door", (lib.clearance(26.5 * C, 24 * C)), 64, 0.01)
	near("in the middle of the door of 192", (lib.clearance(17 * C, 25.5 * C)), 96, 0.01)
	near("outside", (lib.clearance(15 * C, 21 * C)), 64, 0.01)
	near("nothing is looked at further than 192", (lib.clearance(500, 500)), 192, 0.01)
	near("beside the map", (lib.clearance(-500, 500)), 192, 0.01)
	w.ask("door", "hall", "shut")
	near("a shut door is a wall", (lib.clearance(28 * C + 20, 24 * C)), 20, 0.01)
	w.ask("door", "hall", "barrier")
	near("so is a barrier", (lib.clearance(28 * C - 20, 24 * C)), 20, 0.01)
	w.ask("door", "hall", "broken")
	near("a broken one is open", (lib.clearance(28 * C, 24 * C)), 48, 0.01)
	near("a mission can ask", w.ask("wall", MID_B[1], 22 * C + 10), 10, 0.01)
	check("and gets 0 in a wall", w.ask("wall", 28 * C, 28 * C), 0)
	check("no plane flies in a room", w.ask("wall", MID_A[1], MID_A[2], true) < 0, true)
	near("they do outside", w.ask("wall", 28 * C, 20 * C - 300, true), 300, 12)

	-- The same as looking round for solid in small steps, on a grid with slants.
	local slants = data(16, 16, function(u, v)
		if math.abs(u - v) < 1 or (u + v > 24 and u + v < 25.5) or box(u, v, 9, 12, 2, 4) then
			return "s"
		end
		return "r"
	end)
	w = W.newWorld(slants)
	lib, grid = w.lib, w.walls.internals.newGrid(slants)
	local wrong = 0
	for _ = 1, 300 do
		local x, z = random(1024), random(1024)
		local solid = w.walls.internals.kindAt(grid, x, z)
		local slow = 192
		for r = 1, 191, 2 do
			for n = 0, 63 do
				local a = n * math.pi / 32
				local px, pz = x + r * math.cos(a), z + r * math.sin(a)
				local isIn = px > 0 and pz > 0 and px < 1024 and pz < 1024
				local kind = isIn and w.walls.internals.kindAt(grid, px, pz) or 0
				if (kind == 3) ~= (solid == 3) then
					slow = r
					break
				end
			end
			if slow < 192 then
				break
			end
		end
		local fast = lib.clearance(x, z)
		-- The slow look goes round in steps and finds a corner late, and never early.
		if fast > slow + 0.1 or fast < slow * 0.93 - 3 then
			wrong = wrong + 1
		end
	end
	check("places where that differs from a slow look", wrong, 0)
	check("walls that go straight on are one face", #lib.facesOf(w.walls.internals.newGrid(data(16, 16, function(u)
		return u > 4 and u < 6 and "s" or "."
	end))), 4)
end

-- ---------------------------------------------------------------------------
-- Which doors each aircraft fits through

do
	-- Two rooms of 512 with a hall between them, 16 to 20 across, whose door is in its middle.
	local function pair(hall, clear, slanted)
		local half = hall / C / 2
		return data(36, 20, function(u, v)
			if box(u, v, 4, 16, 4, 16) or box(u, v, 20, 32, 4, 16) or box(u, v, 16, 20, 10 - half, 10 + half) then
				return "r"
			end
			return "s"
		end, {
			{ id = 1, x1 = 18 * C, z1 = (10 - half) * C, x2 = 18 * C, z2 = (10 + half) * C, state = "open", clear = clear },
		})
	end
	local WIDE = { fedeagle = true, loztitan = true, lozlocust = true }
	for _, door in ipairs({ { 128, 96 }, { 256, 192 }, { 384, 320 } }) do
		local w = W.newWorld(pair(door[1], door[2]))
		local lib = w.lib
		local id = 0
		for _, list in ipairs({ SHIPS, PLANES }) do
			for _, name in ipairs(list) do
				id = id + 1
				w.add(id, name, 10 * C, 10 * C)
				local margin = lib.units[id].margin
				local fits = door[2] > 96 or not WIDE[name]
				local what = name .. " and the door of " .. door[2]
				local from, to = lib.partAt(10 * C, 10 * C), lib.partAt(26 * C, 10 * C)
				check(what .. ": a way by the doors", lib.partsFrom(from, margin)[to] == true, fits)
				for _, back in ipairs({ false, true }) do
					local ax, bx = back and 26 * C or 10 * C, back and 10 * C or 26 * C
					local way = lib.goOn(lib.newSearch(lib.clearance, ax, 8 * C, bx, 12 * C, margin), 1e6)
					check(what .. (back and ": and back" or ": and one on the ground"), way ~= false, fits)
					if way then
						local least, x, z = 1e9, ax, 8 * C
						for _, p in ipairs(lib.corners(lib.clearance, ax, 8 * C, way, margin)) do
							for s = 0, 100 do
								least = math.min(least, (lib.clearance(x + (p.x - x) * s / 100, z + (p.z - z) * s / 100)))
							end
							x, z = p.x, p.z
						end
						above(what .. ": the wings stay off the walls", least, margin - 4)
						near(what .. ": the way ends at the goal", x + z, bx + 12 * C, 0.01)
					end
				end
			end
		end
	end
	-- A hall that is too narrow stops it, however wide the door says that it is.
	local w = W.newWorld(pair(128, 320))
	local lib = w.lib
	check("a hall of 128 is too narrow for the largest", lib.goOn(lib.newSearch(lib.clearance, 640, 640, 1664, 640, 69.5), 1e6), false)
	local way = lib.goOn(lib.newSearch(lib.clearance, 640, 640, 1664, 640, 54), 1e6)
	check("and not for the next one", way ~= false, true)
	w.add(1, "sizeless", 640, 640)
	check("a model without a size counts with its radius", lib.units[1].margin, 34)

	-- One that fits goes first. The one that does not fit must not take its way.
	local narrow = W.newWorld(pair(128, 320))
	local slim = narrow.add(1, "lozwasp", 10 * C, 10 * C, { air = 60 })
	local wide = narrow.add(2, "loztitan", 9 * C, 10 * C, { air = 60 })
	narrow.run(16)
	narrow.order(1, CMD.MOVE, { 26 * C, 400, 10 * C }, 0)
	narrow.order(2, CMD.MOVE, { 26 * C, 400, 9 * C }, 0)
	narrow.run(900)
	check("one goes through the hall", slim.x > 25 * C, true)
	check("and the other stays before it", wide.x < 16 * C and wide.nearest > 64, true)
	check("without its order", #wide.queue, 0)

	-- A search that is done in small pieces finds the same.
	local s = lib.newSearch(lib.clearance, 640, 640, 1664, 640, 54)
	local pieces, found = 0, nil
	repeat
		pieces = pieces + 1
		found = lib.goOn(s, 5)
	until found ~= nil
	check("a search in small pieces", #found == #way and pieces > 3, true)

	-- A door at 45 degrees: a hall of that slope between two rooms.
	local slant = data(24, 24, function(u, v)
		if box(u, v, 2, 9, 2, 9) or box(u, v, 15, 22, 15, 22) or (math.abs(u - v) < 2 and u + v > 12 and u + v < 36) then
			return "r"
		end
		return "s"
	end, { { id = 1, x1 = 13 * C, z1 = 11 * C, x2 = 11 * C, z2 = 13 * C, state = "open", clear = 170 } })
	w = W.newWorld(slant)
	lib = w.lib
	local a, b = lib.partAt(5 * C, 5 * C), lib.partAt(18 * C, 18 * C)
	check("a slanted door divides two parts", a ~= b and b ~= nil, true)
	check("a slanted way", lib.goOn(lib.newSearch(lib.clearance, 5 * C, 5 * C, 18 * C, 18 * C, 69.5), 1e6) ~= false, true)
	w.ask("door", 1, "shut")
	check("is shut with its door", lib.goOn(lib.newSearch(lib.clearance, 5 * C, 5 * C, 18 * C, 18 * C, 20), 1e6), false)

	-- A shut door that no place of the search is on: in the middle of squares.
	local thin = data(20, 8, function(u, v)
		return box(u, v, 1, 19, 1, 7) and "r" or "s"
	end, { { id = 1, x1 = 9.5 * C, z1 = 1 * C, x2 = 9.5 * C, z2 = 7 * C, state = "shut" } })
	w = W.newWorld(thin)
	lib = w.lib
	check("no way through a shut door between two places", lib.goOn(lib.newSearch(lib.clearance, 5 * C, 4 * C, 15 * C, 4 * C, 20), 1e6), false)
	check("nor a straight line", lib.lineFree(lib.clearance, 5 * C, 4 * C, 15 * C, 4 * C, 20), false)
	check("nor from right beside it", lib.lineFree(lib.clearance, 9.5 * C - 1, 4 * C, 9.5 * C + 3, 4 * C, 20), false)
end

-- ---------------------------------------------------------------------------
-- Gunships at the walls

do
	-- Flown at every wall and corner with all they have, from the inside of both rooms and from
	-- outside, with no order that would lead them round.
	local places = {}
	for n = 0, 15 do
		local a = n * math.pi / 8
		places[#places + 1] = { math.cos(a) * 3000, math.sin(a) * 3000 }
	end
	for _, name in ipairs(SHIPS) do
		for _, room in ipairs({ { "256", MID_B }, { "512", MID_A } }) do
			local w = newStation(ALL_SHUT)
			w.neverStops = true
			local u = w.add(1, name, room[2][1], room[2][2], { air = 60 })
			for n = 0, 899 do
				if n % 56 == 0 then
					local p = places[n / 56 + 1] or places[1]
					u.goal = { u.x + p[1], u.z + p[2] }
				end
				w.step()
			end
			check(name .. " in " .. room[1] .. " never crosses a wall", w.crossings, 0)
			above(name .. " in " .. room[1] .. " keeps its wings off them", u.nearest, w.lib.units[1].margin - 2)
			check(name .. " in " .. room[1] .. " is not moved back", w.ask("counts").airPutBack, 0)
		end
		local w = newStation(ALL_SHUT)
		w.neverStops = true
		local u = w.add(1, name, 28 * C, 14 * C, { air = true })
		for _, goal in ipairs({ { 28 * C, 28 * C }, { 17 * C, 25 * C }, { 20 * C, 40 * C }, { 28 * C, 20 * C } }) do
			u.goal = goal
			w.run(400)
		end
		check(name .. " never crosses a wall from outside", w.crossings, 0)
		above(name .. " keeps its wings off them from outside", u.nearest, w.lib.units[1].margin - 2)
	end

	-- Slanted walls, from both sides.
	local w = W.newWorld(data(32, 32, function(u, v)
		return math.abs(u - v) < 1 and "s" or (u + v > 40 and u + v < 42) and "s" or "r"
	end))
	w.neverStops = true
	local one = w.add(1, "fedcondor", 5 * C, 14 * C, { air = 60 })
	local two = w.add(2, "fedcondor", 20 * C, 6 * C, { air = 60 })
	one.goal, two.goal = { 20 * C, 6 * C }, { 5 * C, 14 * C }
	w.run(600)
	one.goal, two.goal = { 31 * C, 31 * C }, { 31 * C, 30 * C }
	w.run(600)
	check("slanted walls hold from both sides", w.crossings, 0)
	above("with room for the wings", math.min(one.nearest, two.nearest), 35)

	-- A corner of 45 degrees, where each wall sends it into the other.
	w = W.newWorld(data(24, 24, function(u, v)
		return v > 4 and v < 20 and u < 20 and v < u and "r" or "s"
	end))
	w.neverStops = true
	local three = w.add(1, "lozwasp", 16 * C, 8 * C, { air = 60 })
	three.goal = { 0, 3 * C }
	w.run(500)
	check("a sharp corner holds", w.crossings, 0)
	above("with room for the wings", three.nearest, w.lib.units[1].margin - 1)

	-- They go on along a wall.
	w = newStation(ALL_SHUT)
	w.neverStops = true
	local u = w.add(1, "fedcondor", 19 * C, 28 * C, { air = 60 })
	u.goal = { 25 * C, 34 * C }
	w.run(300)
	above("a gunship slides along a wall", u.x, 24 * C)

	-- A blast throws one at a wall.
	w = newStation(ALL_SHUT)
	u = w.add(1, "lozwasp", 32 * C, 23 * C, { air = 60 })
	w.run(5)
	u.vz = -150
	local fly = w.air.GameFrame
	-- After the gadget has looked at it, as a blast in the same frame does.
	w.air.GameFrame = function(...)
		fly(...)
		w.air.GameFrame = fly
		u.vz = -150
	end
	w.run(5)
	check("one that a blast threw through a wall is put back", w.lib.partAt(u.x, u.z), w.lib.partAt(MID_B[1], MID_B[2]))
	check("which is counted", w.ask("counts").airPutBack, 1)
	-- One that a mission moves stays there.
	u.x, u.z, u.last, u.goal = 5 * C, 5 * C, nil, nil
	w.run(20)
	check("one that a mission moves stays there", u.x < 6 * C, true)
end

do
	-- How high.
	for _, name in ipairs({ "lozdragonfly", "fedcondor", "fedairengineer" }) do
		local w = newStation()
		local u = w.add(1, name, MID_B[1], MID_B[2], { autoland = false })
		w.run(1)
		local top = 0
		w.after = function()
			top = math.max(top, u.y - 400)
		end
		w.order(1, CMD.MOVE, { 33 * C, 400, 25 * C }, 0)
		w.run(150)
		w.order(1, CMD.MOVE, { 31 * C, 400, 23 * C }, 0)
		w.run(100)
		w.order(1, CMD.MOVE, { 33 * C, 400, 25 * C }, 0)
		w.run(300)
		near(name .. " flies at 60 in a room", u.y - 400, 60, 3)
		check(name .. " and not much higher on the way", top < 75, true)
		check(name .. " with no smooth ground", u.smooth, false)
		u.x, u.z, u.last, u.goal, u.queue = 5 * C, 5 * C, nil, { 5 * C, 5 * C }, {}
		w.run(300)
		near(name .. " flies at its own height outside", u.y - 400, w.defs[u.def].wantedHeight, 3)
		check(name .. " over the smooth ground again", u.smooth, true)
	end
	-- One that comes in goes down before the door.
	local w = newStation()
	local u = w.add(1, "fedcondor", 5 * C, 25.5 * C, { air = true })
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	local atDoor
	w.after = function()
		if not atDoor and u.x > 17 * C then
			atDoor = u.y - 400
		end
	end
	w.run(500)
	check("one that comes in is low at the door", atDoor ~= nil and atDoor < 90, true)
	near("and gets to its place", u.x + u.z, MID_A[1] + MID_A[2], 20)
end

-- ---------------------------------------------------------------------------
-- Orders of gunships

do
	for _, name in ipairs(SHIPS) do
		local isWide = name == "fedeagle" or name == "loztitan"
		-- From B to A by the door of 96, or the long way round for the widest.
		local w = newStation()
		local u = w.add(1, name, MID_B[1], MID_B[2], { air = 60 })
		w.run(16)
		w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
		local wentOut = false
		w.after = function()
			wentOut = wentOut or u.z > 36 * C
		end
		local frames = w.run(3000, function()
			return #u.queue == 0
		end)
		check(name .. " gets from room to room", frames ~= nil and math.abs(u.x - MID_A[1]) + math.abs(u.z - MID_A[2]) < 40, true)
		check(name .. " by the door that it fits through", wentOut, isWide)
		check(name .. " and crosses no wall", w.crossings, 0)
		above(name .. " with room for its wings", u.nearest, w.lib.units[1].margin - 2.5)

		-- Out to the land, and in again to the other room.
		w.order(1, CMD.MOVE, { 5 * C, 400, 40 * C }, 0)
		frames = w.run(3000, function()
			return #u.queue == 0
		end)
		check(name .. " gets out", frames ~= nil and u.x < 6 * C, true)
		w.order(1, CMD.MOVE, { MID_B[1], 400, MID_B[2] }, 0)
		frames = w.run(4000, function()
			return #u.queue == 0
		end)
		check(name .. " gets in", frames ~= nil and math.abs(u.x - MID_B[1]) + math.abs(u.z - MID_B[2]) < 40, true)
		check(name .. " with no wall crossed", w.crossings, 0)
	end
end

do
	-- No way.
	local w = newStation(ALL_SHUT)
	local u = w.add(1, "lozwasp", MID_B[1], MID_B[2], { air = 60 })
	w.add(2, "bot", MID_A[1], MID_A[2])
	w.add(3, "bot", 33 * C, 25 * C)
	w.run(16)
	check("an attack behind a wall is refused", w.order(1, CMD.ATTACK, { 2 }, 0), false)
	check("one in the same room is not", w.order(1, CMD.ATTACK, { 3 }, 0), true)
	check("a landing behind a wall is refused", w.order(1, CMD.UNLOAD_UNIT, { MID_A[1], 400, MID_A[2] }, 0), false)
	check("and between other orders", w.order(1, CMD.INSERT, { 0, CMD.ATTACK, 0, 2 }, CMD.OPT_ALT), false)
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	w.run(200)
	check("a move there stays for a while", #u.queue, 1)
	check("and brings it as near as it gets", u.x < 31.2 * C or (u.nearest < 40), true)
	w.run(400)
	check("then the order goes", #u.queue, 0)
	check("and no wall was crossed", w.crossings, 0)

	-- An attack that has a way, and loses it.
	w = newStation()
	u = w.add(1, "lozwasp", MID_B[1], MID_B[2], { air = 60 })
	w.add(2, "bot", MID_A[1], MID_A[2])
	w.run(16)
	check("an attack that has a way by the doors stays", w.order(1, CMD.ATTACK, { 2 }, 0), true)
	w.run(40)
	w.ask("door", "hall", "shut")
	w.ask("door", "south", "shut")
	w.run(60)
	check("and goes when the doors shut", #u.queue, 0)
	check("with nothing crossed", w.crossings, 0)

	-- The door on its way shuts, and another way is left.
	w = newStation()
	u = w.add(1, "lozwasp", MID_B[1], MID_B[2], { air = 60 })
	w.run(16)
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	w.run(12)
	w.ask("door", "hall", "shut")
	local wentOut = false
	w.after = function()
		wentOut = wentOut or u.z > 36 * C
	end
	local frames = w.run(3000, function()
		return #u.queue == 0
	end)
	check("it goes the other way when a door shuts", frames ~= nil and wentOut and u.x < 26 * C, true)
	check("not through the door", w.crossings, 0)

	-- A goal in a wall.
	w = newStation()
	u = w.add(1, "fedcondor", 28 * C, 12 * C, { air = true })
	w.run(16)
	check("a move into a wall is not taken", w.order(1, CMD.MOVE, { 28 * C, 400, 20.5 * C }, 0), false)
	local last = w.given[#w.given]
	check("but one beside it is given", last.cmd == CMD.MOVE and last.params[3] < 20 * C - 37, true)
	near("near that place", last.params[3], 19 * C, 80)
	w.order(1, CMD.INSERT, { 0, CMD.MOVE, 0, 28 * C, 400, 20.5 * C }, CMD.OPT_ALT)
	last = w.given[#w.given]
	check("also between other orders", last.cmd == CMD.INSERT and last.params[6] < 20 * C - 37, true)
	check("a move beside a wall is taken", w.order(1, CMD.MOVE, { 28 * C, 400, 18 * C }, 0), true)
	check("one for a unit on the ground is not looked at", (function()
		w.add(4, "bot", 5 * C, 5 * C)
		return w.order(4, CMD.MOVE, { 28 * C, 400, 20.5 * C }, 0)
	end)(), true)

	-- An order of the game's own, whose number is no unit.
	w = newStation(ALL_SHUT)
	u = w.add(1, "lozwasp", MID_B[1], MID_B[2], { air = 60 })
	w.add(2, "bot", MID_A[1], MID_A[2])
	w.run(16)
	w.order(1, 34000, { 2 }, 0)
	u.queue[1] = u.queue[1] or { id = 34000, params = { 2 }, tag = 99, options = 0 }
	w.run(1)
	w.sweeps = 0
	check("an order of the game's own is left alone", w.ask("counts").ordersRefused, 0)
	w.order(1, CMD.GUARD, { 2 }, 0)
	w.run(400)
	check("guarding a unit behind a wall ends", #u.queue, 0)

	-- A row of orders, and a round of patrol, through a door.
	w = newStation()
	u = w.add(1, "lozwasp", MID_B[1], MID_B[2], { air = 60 })
	w.run(16)
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	w.order(1, CMD.MOVE, { 5 * C, 400, 26 * C }, CMD.OPT_SHIFT)
	frames = w.run(2000, function()
		return #u.queue == 0
	end)
	check("orders one after another", frames ~= nil and u.x < 6 * C, true)
	check("with no wall crossed", w.crossings, 0)

	-- One after another to the same place. The wide one does not take the way of the other.
	w = newStation()
	u = w.add(1, "lozwasp", 31 * C, 24 * C, { air = 60 })
	local wide = w.add(2, "loztitan", MID_B[1], MID_B[2], { air = 60 })
	w.run(16)
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	w.order(2, CMD.MOVE, { MID_A[1] + 100, 400, MID_A[2] }, 0)
	frames = w.run(3000, function()
		return #u.queue == 0 and #wide.queue == 0
	end)
	check("two of different widths get to one place", frames ~= nil and wide.x < 26 * C, true)
	above("each with room for its wings", wide.nearest, w.lib.units[2].margin - 2.5)

	-- Transports.
	w = newStation(ALL_SHUT)
	w.add(1, "fedcondor", MID_B[1], MID_B[2], { air = 60 })
	check("a transport may unload in its room", w.air:AllowUnitTransportUnload(1, 0, 0, 2, 1, 0, 33 * C, 400, 25 * C), true)
	check("and not on the other side of a wall", w.air:AllowUnitTransportUnload(1, 0, 0, 2, 1, 0, 36 * C, 400, 25 * C), false)
	check("nor load from there", w.air:AllowUnitTransportLoad(1, 0, 0, 2, 1, 0, 32 * C, 400, 20 * C - 5), false)
	check("a transport on the ground is not looked at", w.air:AllowUnitTransportLoad(77, 0, 0, 2, 1, 0, 5, 400, 5), true)
end

do
	-- A door shuts on one that is in it.
	for _, side in ipairs({ -1, 1 }) do
		local w = newStation()
		local u = w.add(1, "fedcondor", 28 * C + side * 6, 24 * C, { air = 60 })
		w.run(16)
		w.ask("door", "hall", "shut")
		w.run(120)
		check("a gunship in a door that shuts goes to the nearer side", (u.x - 28 * C) * side > 0, true)
		above("and gets clear of it", math.abs(u.x - 28 * C), 34)
		check("not through the door", w.crossings, 0)
	end
end

do
	-- Landing. The engine takes any place within 300.
	local w = newStation(ALL_SHUT)
	local u = w.add(1, "lozwasp", 31 * C, 23 * C, { air = 60 })
	w.run(16)
	w.order(1, CMD.MOVE, { 33 * C, 400, 25 * C }, 0)
	w.run(200)
	check("a gunship with nothing to do lands", u.state, "landed")
	check("in its own room", w.lib.partAt(u.landed[1], u.landed[2]), w.lib.partAt(MID_B[1], MID_B[2]))
	local two = w.add(2, "lozwasp", 31 * C, 23 * C, { air = 60, autoland = false })
	w.air:UnitIdle(2, two.def, 0)
	w.run(2)
	check("not one that is set to fly", two.landed, nil)
	local far = w.add(3, "lozwasp", 5 * C, 5 * C, { air = true })
	w.air:UnitIdle(3, far.def, 0)
	w.run(2)
	check("one that is far from a wall is left to the engine", far.landed, nil)
end

-- ---------------------------------------------------------------------------
-- Planes in rooms

do
	-- Each is built in the room of 256, parks, leaves and flies.
	for _, name in ipairs(PLANES) do
		local w = newStation()
		w.add(1, "airplant", MID_B[1], 23.2 * C)
		local u = w.build(2, name, 1)
		w.run(400)
		check(name .. " parks", stateOf(w, 2), "parked")
		near(name .. " on the floor", u.y, 400, 0.1)
		check(name .. " beside the factory and not in it", math.abs(u.x - MID_B[1]) > 48 or math.abs(u.z - 23.2 * C) > 48, true)
		check(name .. " in the way of others there", u.blocks, true)
		w.run(300)
		check(name .. " and stays", stateOf(w, 2), "parked")
		check(name .. " does not fight", (w.air:AllowWeaponTarget(2, -1, -1, 0, 5)), false)
		u.nearest, u.tip = 1e9, 1e9

		w.order(2, CMD.MOVE, { 5 * C, 400, 40 * C }, 0)
		local top, slow, last, fastest = 0, 0, 0, 0
		local frames = w.run(1500, function()
			if heldOf(w, 2) and station(u.x / C, u.z / C) == "r" then
				slow = math.max(slow, math.sqrt(u.vx ^ 2 + u.vz ^ 2))
				top = math.max(top, u.y - 400)
			end
			last = heldOf(w, 2) and math.sqrt(u.vx ^ 2 + u.vz ^ 2) or last
			fastest = math.max(fastest, last)
			return not heldOf(w, 2)
		end)
		check(name .. " is moved out", frames ~= nil, true)
		check(name .. " no higher than 60 in the building", top <= 60.01, true)
		near(name .. " at 6 elmos a frame there", slow, 6, 0.01)
		above(name .. " faster outside", fastest, 7)
		near(name .. " with no shorter step at the end", last, fastest, 0.01)
		above(name .. " and the engine has it at that speed", math.sqrt(u.vx ^ 2 + u.vz ^ 2), fastest - 0.01)
		above(name .. " and its wings touch no wall", u.tip, 1.9)
		above(name .. " to a place where planes fly", w.ask("wall", u.x, u.z, true), 64)
		check(name .. " with its order", #u.queue >= 1, true)
		w.run(1)
		check(name .. " and takes off at once", u.state == "takeoff" or u.state == "flying", true)
		local lowest = u.y
		w.run(16, function()
			lowest = math.min(lowest, u.y)
			return false
		end)
		above(name .. " without a drop first", lowest, 459)
		local dx, dz = u.x - 28 * C, u.z - 28 * C
		check(name .. " away from the building", u.fx * dx + u.fz * dz > 0, true)
		frames = w.run(4000, function()
			return #u.queue == 0
		end)
		check(name .. " then flies to its goal", frames ~= nil, true)
		check(name .. " and no wall was crossed", w.crossings, 0)
	end
end

do
	-- Out by the way with two turns.
	for _, name in ipairs({ "fedfalcon", "lozlocust" }) do
		local w = newStation({ hall = "shut" })
		local u = w.add(1, name, MID_B[1], MID_B[2])
		w.run(20)
		check(name .. " that is made in a room is parked where it is", u.x == MID_B[1] and stateOf(w, 1), "parked")
		u.tip = 1e9
		w.order(1, CMD.MOVE, { 48 * C, 400, 44 * C }, 0)
		local frames = w.run(1500, function()
			return not heldOf(w, 1)
		end)
		check(name .. " gets out by two turns", frames ~= nil and u.z > 36 * C, true)
		above(name .. " and the corners of its wings touch no wall", u.tip, 1.9)
		check(name .. " nor cross one", w.crossings, 0)
	end
	-- And one that is too wide for the only door.
	local w = newStation({ south = "shut" })
	local u = w.add(1, "lozlocust", MID_B[1], MID_B[2])
	w.run(20)
	w.order(1, CMD.MOVE, { 5 * C, 400, 5 * C }, 0)
	w.run(200)
	check("a plane with no door that is wide enough stays", u.x, MID_B[1])
	check("with its order for a while", #u.queue, 1)
	w.run(200)
	check("and then without", #u.queue, 0)
	w.ask("door", "south", "open")
	w.order(1, CMD.MOVE, { 48 * C, 400, 44 * C }, 0)
	check("it leaves when a door opens", w.run(1500, function()
		return not heldOf(w, 1)
	end) ~= nil, true)
end

do
	-- Within the building, and orders that change on the way.
	local w = newStation()
	local u = w.add(1, "fedsparrow", MID_B[1], MID_B[2])
	w.run(20)
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	w.order(1, CMD.MOVE, { 24 * C, 400, 24 * C }, CMD.OPT_SHIFT)
	local frames = w.run(1500, function()
		return #u.queue == 0 and stateOf(w, 1) == "parked"
	end)
	check("a plane goes to another room and parks", frames ~= nil, true)
	near("at the end of its orders", u.x + u.z, 48 * C, 40)
	check("and was never let go", w.ask("counts").planesTaken, 1)
	w.order(1, CMD.MOVE, { 5 * C, 400, 5 * C }, 0)
	w.run(60)
	check("on its way out", stateOf(w, 1), "moves")
	w.order(1, CMD.STOP, {}, 0)
	w.run(200)
	check("it parks when its order is taken away", stateOf(w, 1), "parked")
	w.order(1, CMD.MOVE, { 5 * C, 400, 5 * C }, 0)
	w.run(40)
	w.order(1, CMD.MOVE, { MID_B[1], 400, MID_B[2] }, 0)
	w.run(600)
	near("and turns round for another", u.x + u.z, MID_B[1] + MID_B[2], 60)
	check("parked", stateOf(w, 1), "parked")
	w.add(3, "bot", 24 * C, 24 * C)
	check("an attack on what is in a room is refused", w.order(1, CMD.ATTACK, { 3 }, 0), false)
	check("one on a unit outside is not", (function()
		w.add(4, "bot", 5 * C, 5 * C)
		return w.order(1, CMD.ATTACK, { 4 }, 0)
	end)(), true)
	check("it goes out for that", w.run(1500, function()
		return not heldOf(w, 1)
	end) ~= nil, true)
	check("no wall was crossed", w.crossings, 0)

	-- One that is stunned on its way, and one that gets an order as it lands.
	w = newStation()
	u = w.add(1, "fedsparrow", MID_B[1], MID_B[2])
	w.run(20)
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	w.run(120)
	u.stunned = true
	w.run(2)
	local x = u.x
	w.run(60)
	check("a stunned plane stands still", u.x, x)
	u.stunned = nil
	w.run(60)
	check("and goes on after that", u.x < x - 100, true)
	u = w.add(2, "fedsparrow", 4 * C, 26 * C, { air = true })
	w.order(2, CMD.MOVE, { 24 * C, 400, 24 * C }, 0)
	check("one that comes in to land", w.run(3000, function()
		return stateOf(w, 2) == "touches"
	end) ~= nil, true)
	w.step()
	w.order(2, CMD.MOVE, { 20 * C, 400, 28 * C }, 0)
	w.run(900)
	check("goes to its next order", stateOf(w, 2) == "parked" and math.abs(u.x - 20 * C) + math.abs(u.z - 28 * C) < 60, true)
	check("with no wall crossed", w.crossings, 0)

	-- A round of patrol between two rooms.
	w = newStation()
	u = w.add(1, "fedsparrow", MID_B[1], MID_B[2])
	w.run(20)
	w.order(1, CMD.PATROL, { MID_A[1], 400, MID_A[2] }, 0)
	w.order(1, CMD.PATROL, { MID_B[1], 400, MID_B[2] }, CMD.OPT_SHIFT)
	local wasA, back = false, false
	w.run(1200, function()
		wasA = wasA or u.x < 24 * C
		back = back or (wasA and u.x > 30 * C)
		return false
	end)
	check("a patrol goes on in its round", wasA and back and #u.queue, 2)
end

do
	-- Planes come in, from three sides. The smallest turn is that of `lozlocust`, the widest that
	-- of `fedfalcon`.
	for _, name in ipairs({ "fedfalcon", "fedswift", "lozlocust" }) do
		for _, from in ipairs({ { "the west", 3, 26 }, { "the north", 24, 4 }, { "the south east", 52, 45 } }) do
			local w = newStation()
			local u = w.add(1, name, from[2] * C, from[3] * C, { air = true })
			w.run(5)
			w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
			local frames = w.run(4000, function()
				return stateOf(w, 1) == "parked"
			end)
			local what = name .. " from " .. from[1]
			check(what .. " comes in and parks", frames ~= nil, true)
			near(what .. " at its goal", u.x + u.z, MID_A[1] + MID_A[2], 40)
			near(what .. " on the floor", u.y, 400, 0.1)
			check(what .. " and the engine takes it for landed", u.state, "landed")
			check(what .. " without its order", #u.queue, 0)
			check(what .. " and crosses no wall", w.crossings, 0)
			above(what .. " nor do its wings touch one", u.tip, 1.9)
		end
	end
	-- One after another by one door. The later ones take the way that was found for the first, from
	-- where they see its end.
	local w = newStation({ hall = "shut", west = "shut", south = "shut" })
	for n = 1, 4 do
		w.add(n, "fedswift", (18 + 3 * n) * C, 10 * C, { air = true })
	end
	w.run(5)
	for n = 1, 4 do
		w.order(n, CMD.MOVE, { (18 + 1.6 * n) * C, 400, 23.5 * C }, 0)
	end
	w.run(3000)
	for n = 1, 4 do
		check("plane " .. n .. " of four comes in", stateOf(w, n), "parked")
	end
	check("and none crosses a wall", w.crossings, 0)
	-- Beside the map, where a wide turn can take it.
	w = newStation()
	w.add(1, "fedfalcon", 24 * C, 4 * C, { air = true })
	w.units[1].z = -300
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	check("a plane beside the map comes in too", w.run(4000, function()
		return stateOf(w, 1) == "parked"
	end) ~= nil, true)
	-- No door, and no room to come in from.
	w = newStation(ALL_SHUT)
	local u = w.add(1, "fedswift", 5 * C, 26 * C, { air = true })
	w.run(5)
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	w.run(1500)
	check("with all doors shut the order ends outside", #u.queue == 0 and not heldOf(w, 1), true)
	check("and no wall was crossed", w.crossings, 0)
	-- The gadget takes no plane that got another order on its way.
	w = newStation()
	u = w.add(1, "fedswift", 3 * C, 5 * C, { air = true })
	w.run(5)
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	w.run(40)
	check("a plane on its way in", w.lib.units[1].inbound ~= nil, true)
	w.order(1, CMD.MOVE, { 10 * C, 400, 44 * C }, 0)
	w.run(300)
	check("flies on when it gets another order", w.ask("counts").planesTaken, 0)
end

do
	-- What a player puts in front comes first, also close to the door.
	local w = newStation()
	local u = w.add(1, "fedswift", 6 * C, 25.5 * C, { air = true, vx = 8 })
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	w.run(1000, function()
		return w.lib.units[1].inbound
	end)
	w.order(1, CMD.INSERT, { 0, CMD.MOVE, 0, 6 * C, 400, 44 * C }, CMD.OPT_ALT)
	local nearest = 1e9
	local frames = w.run(5000, function()
		nearest = math.min(nearest, math.abs(u.x - 6 * C) + math.abs(u.z - 44 * C))
		return stateOf(w, 1) == "parked"
	end)
	check("an order that is put in front is carried out first", nearest < 200, true)
	check("and then the one into the room", frames ~= nil and w.lib.partAt(u.x, u.z), w.lib.partAt(MID_A[1], MID_A[2]))

	-- A plane that guards a unit in a room.
	for _, name in ipairs({ "fedswift", "fedcrow" }) do
		w = newStation()
		u = w.add(1, name, 6 * C, 25.5 * C, { air = true, vx = 8 })
		local bot = w.add(9, "bot", MID_A[1], MID_A[2])
		w.order(1, CMD.GUARD, { 9 }, 0)
		w.run(3000, function()
			return stateOf(w, 1) == "parked"
		end)
		w.run(300)
		check(name .. " parks beside the unit that it guards", stateOf(w, 1) == "parked" and math.abs(u.x - bot.x) < 150, true)
		check(name .. " and goes on guarding", u.queue[#u.queue] and u.queue[#u.queue].id, CMD.GUARD)
		bot.x, bot.z = MID_B[1], MID_B[2]
		w.run(900)
		check(name .. " follows it to the next room", stateOf(w, 1) == "parked" and u.x > 30 * C, true)
		bot.x, bot.z = 6 * C, 40 * C
		w.run(900)
		check(name .. " and out to the land", heldOf(w, 1), nil)
		check(name .. " still guarding", u.queue[#u.queue] and u.queue[#u.queue].id, CMD.GUARD)
		check(name .. " with no wall crossed", w.crossings, 0)
	end
	w = newStation(ALL_SHUT)
	u = w.add(1, "fedswift", 6 * C, 25.5 * C, { air = true, vx = 8 })
	w.add(9, "bot", MID_A[1], MID_A[2])
	w.order(1, CMD.GUARD, { 9 }, 0)
	w.run(1800)
	check("with no way in it looks for one once", w.ask("counts").ways + w.ask("counts").noWay < 5, true)
	check("and its order goes", #u.queue, 0)

	-- Two orders behind one wall are at one place, which the engine takes for taking back.
	w = newStation()
	u = w.add(1, "fedswift", MID_A[1], MID_A[2])
	w.order(1, CMD.MOVE, { 20 * C, 400, 24 * C }, 0)
	w.order(1, CMD.MOVE, { 28.4 * C, 400, 27.4 * C }, CMD.OPT_SHIFT)
	w.order(1, CMD.MOVE, { 28.7 * C, 400, 27.6 * C }, CMD.OPT_SHIFT)
	check("two orders behind one wall leave one", #u.queue, 2)

	-- An idle plane beside an open door, with an enemy in sight behind it.
	w = newStation()
	u = w.add(1, "fedswift", 11 * C, 25.5 * C, { fx = 1, fz = 0, enemy = 9 })
	w.add(9, "bot", 20 * C, 25.5 * C, { ally = 1 })
	w.run(600)
	check("the engine gets no leave to attack what is in a room", w.attacks, nil)
	check("so nothing has to be taken away", w.ask("counts").ordersRefused, 0)
	w.units[9].x, w.units[9].z = 5 * C, 40 * C
	w.run(60)
	check("it does for a unit outside", (w.attacks or 0) > 0, true)
end

do
	-- Planes over a floor that is full.
	local w = newStation()
	for id = 1, 8 do
		w.add(id, "fedsparrow", MID_A[1] + id * 5 - 30, MID_A[2], { air = 60 })
	end
	w.isFull = true
	local most = 0
	for _ = 1, 600 do
		w.looks = 0
		w.step()
		most = math.max(most, w.looks)
	end
	local one = most
	w = newStation()
	w.add(1, "fedsparrow", MID_A[1], MID_A[2], { air = 60 })
	w.isFull = true
	most = 0
	for _ = 1, 600 do
		w.looks = 0
		w.step()
		most = math.max(most, w.looks)
	end
	check("only one of many looks for a place in a frame", one > 0 and one <= most * 1.2, true)
	w.isFull = nil
	w.run(400)
	check("and it parks when there is room again", stateOf(w, 1), "parked")
end

do
	-- A door shuts in front of a plane, and on one.
	for _, side in ipairs({ -1, 1 }) do
		local w = newStation()
		local u = w.add(1, "fedsparrow", MID_B[1], MID_B[2])
		w.run(20)
		w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
		w.run(600, function()
			return u.x < 28 * C + side * 10
		end)
		w.ask("door", "hall", "shut")
		w.run(60)
		above("a plane in a door that shuts is moved off it", math.abs(u.x - 28 * C), 21)
		check("to the nearer side", (u.x - 28 * C) * side > 0, true)
		w.run(1500)
		check("then it goes to its place, by another way if it has to", u.x < 26 * C, true)
		check("and never through the shut door", w.crossings, 0)
	end
	-- A door that other Lua shuts without a word to the gadget.
	local w = newStation()
	local u = w.add(1, "fedsparrow", MID_B[1], MID_B[2])
	w.run(20)
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	w.run(600, function()
		return u.x < 28.5 * C
	end)
	w.GG.CoilboxWalls.grid.doors.hall.state = "shut"
	w.run(200)
	check("nothing goes through a door that shuts in silence", w.crossings, 0)
	w = newStation({ south = "shut" })
	u = w.add(1, "fedsparrow", MID_B[1], MID_B[2])
	w.run(20)
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	w.run(600, function()
		return u.x < 29 * C
	end)
	w.ask("door", "hall", "shut")
	w.run(700)
	check("with no other way it parks on its side", stateOf(w, 1) == "parked" and u.x > 28 * C, true)
	check("without its order", #u.queue, 0)
	check("and has crossed nothing", w.crossings, 0)
end

do
	-- What a factory in a room builds.
	local w = newStation({ hall = "shut", south = "shut" })
	w.add(1, "airplant", MID_B[1], 23.2 * C)
	local all = {}
	for id = 2, 9 do
		all[#all + 1] = w.build(id, "fedfalcon", 1)
		w.run(300)
	end
	local parked, hovering, apart = 0, 0, 1e9
	for id = 2, 9 do
		local state = stateOf(w, id)
		parked = parked + (state == "parked" and 1 or 0)
		hovering = hovering + (state == "waits" and 1 or 0)
		for other = id + 1, 9 do
			if state == "parked" and stateOf(w, other) == "parked" then
				apart = math.min(apart, math.sqrt((w.units[id].x - w.units[other].x) ^ 2 + (w.units[id].z - w.units[other].z) ^ 2))
			end
		end
	end
	above("some planes fit on the floor of 256", parked, 2)
	check("the others wait in the air", parked < 8 and parked + hovering, 8)
	above("no two park in one place", apart, 86)
	check("nobody parks in the hall", (function()
		for id = 2, 9 do
			if stateOf(w, id) == "parked" and w.units[id].z > 26 * C then
				return false
			end
		end
		return true
	end)(), true)
	check("and none left the room", (function()
		for id = 2, 9 do
			if w.lib.partAt(w.units[id].x, w.units[id].z) ~= w.lib.partAt(MID_B[1], MID_B[2]) then
				return false
			end
		end
		return true
	end)(), true)
	check("nor crossed a wall", w.crossings, 0)
	-- One leaves, and one that waited comes down.
	for id = 2, 9 do
		if stateOf(w, id) == "parked" then
			w.kill(id)
			break
		end
	end
	w.run(500)
	local now = 0
	for id = 2, 9 do
		now = now + (w.units[id] and stateOf(w, id) == "parked" and 1 or 0)
	end
	check("when one is gone another comes down", now, parked)

	-- A goal that the player set at the factory.
	w = newStation()
	w.add(1, "airplant", MID_B[1], 23.2 * C)
	local u = w.build(2, "fedhawk", 1, { 5 * C, 40 * C })
	check("a plane leaves for the goal of its factory", w.run(2000, function()
		return not heldOf(w, 2)
	end) ~= nil and #u.queue >= 1, true)
	local ship = w.build(3, "lozwasp", 1, { 5 * C, 40 * C })
	w.run(1500)
	check("so does a gunship", ship.x < 6 * C, true)
	check("by the doors", w.crossings, 0)

	-- Without one the engine sends a gunship 384 in front of the factory, which is behind a wall.
	w = newStation(ALL_SHUT)
	w.add(1, "airplant", MID_B[1], 23.2 * C)
	ship = w.build(2, "lozwasp", 1)
	w.run(400)
	check("a gunship stays in the room", w.lib.partAt(ship.x, ship.z), w.lib.partAt(MID_B[1], MID_B[2]))
	check("clear of the factory", math.abs(ship.x - MID_B[1]) > 48 or math.abs(ship.z - 23.2 * C) > 48, true)
	check("with nothing crossed", w.crossings, 0)
	check("a factory may be built in a room", w.air.AllowUnitCreation, nil)
end

do
	-- The switch: planes park and stay.
	local w = newStation()
	w.ask("part", "planeWays", false)
	w.add(1, "airplant", MID_B[1], 23.2 * C)
	local u = w.build(2, "fedswift", 1)
	w.run(400)
	check("with the moving off a new plane still leaves its factory", stateOf(w, 2), "parked")
	local x, z = u.x, u.z
	w.order(2, CMD.MOVE, { 5 * C, 400, 5 * C }, 0)
	w.run(600)
	check("and stays, parked", u.x == x and u.z == z and stateOf(w, 2), "parked")
	check("without its order", #u.queue, 0)
	local out = w.add(3, "fedswift", 5 * C, 26 * C, { air = true })
	w.order(3, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	w.run(1500)
	check("no plane comes in", w.ask("counts").planesIn, 0)
	check("and its order goes", #out.queue, 0)
	check("nothing was crossed", w.crossings, 0)

	-- All of it off, and on again.
	w = newStation()
	u = w.add(1, "fedswift", MID_A[1], MID_A[2])
	local ship = w.add(2, "lozwasp", MID_B[1], MID_B[2], { air = 60 })
	w.run(20)
	check("a plane is held", u.scripted, true)
	w.ask("part", "air", false)
	w.run(2)
	check("with the part off it is let go", u.scripted, nil)
	check("and a gunship has its own height again", ship.wanted, w.defs[ship.def].wantedHeight)
	check("orders are not looked at", w.order(2, CMD.MOVE, { 28 * C, 400, 28 * C }, 0), true)
	w.order(2, CMD.STOP, {}, 0)
	w.ask("part", "air", true)
	w.run(20)
	check("with it on it is held again", u.scripted, true)
	w.air:Shutdown()
	check("a gadget that ends lets go", u.scripted, nil)
end

do
	-- What else has a plane.
	local w = newStation()
	local u = w.add(1, "fedswift", MID_A[1], MID_A[2])
	w.run(20)
	w.order(1, CMD.MOVE, { 5 * C, 400, 5 * C }, 0)
	w.run(60)
	check("a plane on its way", stateOf(w, 1), "moves")
	-- A game lets it fall: it has the unit already, so it only sets another speed.
	w.after = function()
		if u.scripted and u.y > 400 then
			local vx, vy, vz = u.vx, u.vy - 0.5, u.vz
			u.velocity, u.vx, u.vy, u.vz = { vx, vy, vz }, vx, vy, vz
		end
	end
	w.run(3)
	check("is given up when other Lua moves it", heldOf(w, 1), nil)
	check("and left as it is", u.scripted, true)
	w.run(5)
	check("and is not taken again as it falls", heldOf(w, 1), nil)

	-- A push, once, in a glide and in a hall. The engine's script goes on with the old speed.
	for _, state in ipairs({ "glides", "moves" }) do
		w = newStation()
		if state == "glides" then
			u = w.add(1, "fedfalcon", 6 * C, 25.5 * C, { air = true, vx = 8 })
			w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
		else
			u = w.add(1, "fedfalcon", MID_A[1], MID_A[2])
			w.order(1, CMD.MOVE, { MID_B[1], 400, MID_B[2] }, 0)
		end
		w.run(3000, function()
			return stateOf(w, 1) == state and math.abs(u.vx) > 2
		end)
		u.vx = u.vx + 2
		w.run(1500)
		check("a plane that is pushed once while it " .. state .. " gets to its place", stateOf(w, 1), "parked")
		w.order(1, CMD.MOVE, { 5 * C, 400, 40 * C }, 0)
		check("and takes an order", w.run(2000, function()
			return not u.scripted
		end) ~= nil, true)
	end

	-- Two pushes, and then nobody moves it: outside it is let go, and in a room it is held again.
	for _, at in ipairs({ { 6 * C, 25.5 * C, "outside" }, { MID_A[1], MID_A[2], "inside" } }) do
		w = newStation()
		u = w.add(1, "fedswift", at[1], at[2], {
			air = 100,
			scripted = true,
			velocity = { 0, 0, 0 },
			mark = 7516,
		})
		w.run(40)
		check("a plane with our tag that nobody moves is not left alone " .. at[3], u.scripted == nil or heldOf(w, 1) ~= nil, true)
		check("held in a room and not outside, " .. at[3], heldOf(w, 1) ~= nil, at[3] == "inside")
	end

	-- One that dies does not go on through the wall while its death script runs.
	w = newStation()
	u = w.add(1, "fedfalcon", MID_A[1], MID_A[2])
	w.order(1, CMD.MOVE, { 5 * C, 400, 25 * C }, 0)
	w.run(1000, function()
		return math.abs(u.vx) + math.abs(u.vz) > 3.5
	end)
	w.air:UnitDestroyed(1)
	check("a held plane that dies stands still", u.velocity[1] == 0 and u.velocity[2] == 0 and u.velocity[3] == 0, true)

	-- Carried on its way, and put down in another room.
	w = newStation()
	u = w.add(1, "fedswift", MID_A[1], MID_A[2])
	w.run(20)
	w.order(1, CMD.MOVE, { 5 * C, 400, 25 * C }, 0)
	w.run(80)
	-- Its transport flies close along a wall.
	-- The engine takes what is carried for stunned.
	u.carrier, u.stunned, u.x, u.z, u.last = 9, true, 18 * C + 5, 28 * C, nil
	w.run(20)
	u.x, u.y, u.z, u.last, u.carrier = MID_B[1], 400, MID_B[2], nil, nil
	u.stunned = nil
	w.run(3000, function()
		return not u.scripted
	end)
	check("a plane that was carried to another room finds its way from there", u.scripted == nil and w.crossings, 0)

	-- One in a scene, and one that was ours in a saved game.
	w = newStation(nil, {
		units = {
			[1] = { def = "fedswift", x = MID_A[1], z = MID_A[2], y = 430, scripted = true, velocity = { 0, 0, 0 }, mark = 0 },
			[2] = { def = "fedswift", x = MID_B[1], z = MID_B[2], scripted = true, velocity = { 0, 0, 0 }, mark = 7516 },
		},
	})
	w.run(20)
	check("a plane in a scene of a mission is left alone", heldOf(w, 1), nil)
	check("one that the gadget held when the game was saved is held on", stateOf(w, 2), "parked")

	-- One that is carried, and one that is being built.
	w = newStation()
	w.add(1, "fedswift", MID_A[1], MID_A[2], { carrier = 9 })
	w.add(2, "fedswift", MID_B[1], MID_B[2], { unfinished = true })
	w.run(40)
	check("one that is carried is not taken", heldOf(w, 1) or heldOf(w, 2), nil)
end

do
	-- A yard outside that is too small for planes, 384 wide between two buildings.
	local w = W.newWorld(data(48, 40, function(u, v)
		if box(u, v, 14, 20, 12, 28) or box(u, v, 26, 34, 12, 28) or box(u, v, 14, 34, 28, 32) then
			return box(u, v, 28, 32, 16, 20) and "r" or box(u, v, 25, 28, 16.5, 19.5) and "r" or "s"
		end
		return "."
	end, { { id = 1, x1 = 27 * C, z1 = 16.5 * C, x2 = 27 * C, z2 = 19.5 * C, state = "open", clear = 128 } }))
	local u = w.add(1, "fedfalcon", 23 * C, 24 * C, { air = true, fz = -1 })
	w.order(1, CMD.MOVE, { 40 * C, 400, 5 * C }, 0)
	w.run(2)
	check("a plane in a yard that is too small is taken", heldOf(w, 1) ~= nil, true)
	check("and moved out", w.run(1500, function()
		return not heldOf(w, 1)
	end) ~= nil and u.z < 12 * C, true)
	check("by no wall", w.crossings, 0)
	local two = w.add(2, "fedswift", 23 * C, 24 * C)
	w.run(20)
	w.order(2, CMD.MOVE, { 23 * C, 400, 16 * C }, 0)
	w.run(600)
	check("one with an order in the yard parks there", stateOf(w, 2) == "parked" and math.abs(two.z - 16 * C) < 60, true)
end

do
	-- A hall of 1,000 is open to planes.
	local w = W.newWorld(data(40, 40, function(u, v)
		return box(u, v, 2, 38, 2, 38) and (box(u, v, 4, 36, 4, 36) and "r" or "s") or "."
	end))
	local u = w.add(1, "fedswift", 20 * C, 20 * C, { air = true })
	w.order(1, CMD.PATROL, { 10 * C, 400, 10 * C }, 0)
	w.order(1, CMD.PATROL, { 30 * C, 400, 28 * C }, CMD.OPT_SHIFT)
	w.run(1500)
	check("planes fly by themselves in a hall of 2,048", heldOf(w, 1), nil)
	check("low", u.wanted, 60)
	check("and stay in it", w.crossings, 0)
end

-- ---------------------------------------------------------------------------
-- Planes outside

do
	-- One building of 8 by 4 squares in the middle of a map of 48 by 48, and a pillar.
	local function block(u, v)
		if box(u, v, 20, 28, 22, 26) then
			return box(u, v, 21, 27, 23, 25) and "r" or "s"
		elseif box(u, v, 6, 8, 6, 8) then
			return "s"
		end
		return "."
	end
	local w = W.newWorld(data(48, 48, block))
	local lib = w.lib
	near("beside the building", lib.planeRoom(1536, 22 * C - 200), 200, 6)
	near("at its corner", lib.planeRoom(20 * C - 150, 22 * C - 200), 250, 8)
	check("inside", lib.planeRoom(1536, 1536) < -50, true)
	near("solid without a room is wall too", lib.planeRoom(7 * C, 6 * C - 100), 100, 6)
	near("also for gunships", (lib.clearance(7 * C, 6 * C - 100)), 100, 0.01)
	local nx, nz = lib.outward(1536, 22 * C - 100)
	near("out is north, north of it", nz, -1, 0.05)
	near("and not to a side", nx, 0, 0.05)
	local x, z = lib.placeOutside(1536, 1500, 100)
	near("the nearest place outside", z, 22 * C - 100, 20)
	near("is straight out", x, 1536, 20)
	check("a line past the building", lib.lineFree(lib.planeRoom, 200, 1200, 2800, 1200, 64), true)
	check("a line through it", lib.lineFree(lib.planeRoom, 200, 1536, 2800, 1536, 64), false)
	check("a line away from its wall", lib.lineFree(lib.planeRoom, 1536, 22 * C - 30, 1536, 200, 64), true)

	-- Orders.
	w.add(1, "fedhawk", 1536, 700, { air = true })
	w.add(2, "bot", 1536, 1536)
	check("an attack on a unit in the building", w.order(1, CMD.ATTACK, { 2 }, 0), false)
	check("an order to the edge of it is changed", w.order(1, CMD.MOVE, { 1536, 400, 22 * C - 20 }, 0), false)
	check("to one that it can get to", w.given[#w.given].params[3] < 22 * C - 71, true)
	w.order(1, CMD.MOVE, { 1536, 400, 2300 }, 0)
	w.run(30)
	check("an order to the other side gets corners", w.ask("counts").ways >= 1 and #w.units[1].queue >= 2, true)
	check("and it gets there", w.run(4000, function()
		return #w.units[1].queue == 0
	end) ~= nil, true)
	check("round the building", w.crossings, 0)

	-- Idle beside the building.
	local u = w.add(3, "fedswift", 1536, 22 * C - 200, { air = true })
	w.air:UnitIdle(3, u.def, 0)
	w.run(1)
	check("an idle plane gets a place to land", u.landed ~= nil and lib.planeRoom(u.landed[1], u.landed[2]) > 400, true)
	w.kill(3)
	w.kill(1)

	-- A bomber with a target beside the wall comes along it.
	local bomber = w.add(4, "fedcrow", 1536, 300, { air = true })
	w.add(5, "bot", 1536, 22 * C - 100)
	w.run(2)
	w.given = {}
	w.order(4, CMD.ATTACK, { 5 }, 0)
	w.run(15)
	local aside = w.given[2]
	check("a bomber is sent to one side first", aside ~= nil and aside.cmd, CMD.INSERT)
	near("beside the target along the wall", aside and math.abs(aside.params[4] - 1536), 800, 30)
	check("after three runs without a bomb the order goes", w.run(12000, function()
		return #bomber.queue == 0
	end) ~= nil, true)
	check("and it crossed nothing", w.crossings, 0)
	w.order(4, CMD.ATTACK, { 5 }, 0)
	w.after = function()
		if w.frame % 90 == 0 then
			w.air:ProjectileCreated(9, 4, 1)
		end
	end
	w.run(6000)
	check("one whose bombs fall keeps its order", bomber.queue[#bomber.queue] and bomber.queue[#bomber.queue].id, CMD.ATTACK)
end

do
	-- Planes flown at a wall, from both sides of it: each pulls at a goal behind the wall.
	local function wall(u, v)
		return v > 24 and v < 28 and "s" or "."
	end
	for _, name in ipairs(PLANES) do
		for _, side in ipairs({ 1, -1 }) do
			for _, angle in ipairs({ 90, 60, 30 }) do
				local w = W.newWorld(data(48, 52, wall))
				local a = math.rad(angle)
				local z0 = side == 1 and 24 * C or 28 * C
				local fx, fz = math.cos(a), math.sin(a) * side
				local def = w.defs[w.ids[name]]
				local u = w.add(1, name, 1536 - fx * 900, z0 - side * 64 - fz * 900, {
					air = true,
					fx = fx,
					fz = fz,
					vx = fx * def.speed / 30,
					vz = fz * def.speed / 30,
				})
				u.goal = { 1536, z0 + side * 700 }
				local sharpest, fx1, fz1 = 0, u.fx, u.fz
				w.after = function()
					local turned = math.abs(math.atan2(fx1 * u.fz - fz1 * u.fx, fx1 * u.fx + fz1 * u.fz))
					sharpest = math.max(sharpest, turned)
					fx1, fz1 = u.fx, u.fz
				end
				w.run(900)
				local what = ("%s at %d degrees from the %s"):format(name, angle, side == 1 and "north" or "south")
				check(what .. " crosses no wall", w.crossings, 0)
				above(what .. " and its wings touch none", u.tip, 0)
				check(what .. " and it is never taken", w.ask("counts").planesTaken, 0)
			end
		end
	end
end

-- A plane that is taken in a climb and a bank comes level on its way.
do
	local w = newStation(ALL_SHUT)
	local u = w.add(1, "fedswift", MID_A[1], MID_A[2], { air = 60 })
	u.fx, u.fy, u.fz, u.lean = 0.7, 0.51, 0.5, -0.45
	w.order(1, CMD.MOVE, { MID_A[1] - 100, 400, MID_A[2] }, 0)
	w.run(120)
	check("a plane that is taken in a bank is held", u.scripted, true)
	near("and its nose is level", u.fy, 0, 0.01)
	near("and its wings are", u.lean, 0, 0.01)
end

-- ---------------------------------------------------------------------------
-- Aircraft that fall

do
	-- The engine's mark, a script that lets it fall, and from which side.
	for _, how in ipairs({ "crashing", "script" }) do
		for _, side in ipairs({ { "outside", 28 * C, 20 * C - 160, 1 }, { "inside", MID_A[1], 22 * C + 160, -1 } }) do
			for _, name in ipairs({ "lozwasp", "fedswift" }) do
				local w = newStation(ALL_SHUT)
				local u = w.add(1, name, side[2], side[3], { air = 120 })
				local isRoomPlane = side[1] == "inside" and name == "fedswift"
				if how == "crashing" then
					u.crashing = true
				end
				u.scripted, u.velocity, u.mark = true, { 0, how == "script" and -1 or 0, 8 * side[4] }, 0
				u.vy, u.vz = u.velocity[2], u.velocity[3]
				w.run(40)
				local what = ("%s that falls %s, by %s"):format(name, side[1], how)
				if not isRoomPlane then
					check(what .. ", bursts at the wall", u.dead, true)
				end
				check(what .. ", and not behind it", w.crossings <= (isRoomPlane and 1 or 0), true)
			end
		end
	end
	local w = newStation(ALL_SHUT)
	local u = w.add(1, "lozwasp", 28 * C, 20 * C - 100, { air = 120, scripted = true, velocity = { 0, 0, 1 }, vz = 1, mark = 0 })
	w.run(60)
	check("an aircraft in a scene does not burst", u.dead, nil)
end

-- ---------------------------------------------------------------------------
-- What it costs when there is nothing to do, and the rest

do
	local w = newStation(nil, { airOnly = true })
	w.add(1, "bot", 5 * C, 5 * C)
	w.add(2, "airplant", MID_B[1], MID_B[2])
	w.run(2)
	local before = w.calls
	w.run(100)
	check("with no aircraft it asks the engine nothing", w.calls - before, 0)
	w.add(3, "lozwasp", 5 * C, 5 * C, { air = true })
	w.run(30)
	before = w.calls
	w.run(150)
	check("a gunship that is far from walls is asked about once in 15 frames", w.calls - before < 150, true)
	w.kill(3)
	before = w.calls
	w.run(100)
	check("and not at all once it is gone", w.calls - before, 0)

	w = W.newWorld(nil)
	check("without rooms the gadget goes", w.removed["coilbox_walls_air.lua"], true)
	w = W.newWorld(nil, { unsynced = true })
	check("its unsynced half does nothing", w.air.GameFrame, nil)

	-- Another grid counts from the next frame on.
	w = newStation()
	local u = w.add(1, "fedswift", MID_A[1], MID_A[2])
	w.run(20)
	check("in the first grid the plane is held", u.scripted, true)
	w.ask("grid", data(56, 48, function()
		return "."
	end))
	w.order(1, CMD.MOVE, { 5 * C, 400, 5 * C }, 0)
	w.run(120)
	check("without walls it is let go and flies", u.scripted == nil and u.state ~= "landed", true)
	near("and nothing is near", w.ask("wall", MID_A[1], MID_A[2]), 192, 0.01)

	-- Doors that open while a way is looked for.
	w = newStation({ hall = "shut", south = "shut" })
	u = w.add(1, "lozwasp", MID_B[1], MID_B[2], { air = 60 })
	w.run(16)
	w.order(1, CMD.MOVE, { MID_A[1], 400, MID_A[2] }, 0)
	w.run(30)
	w.ask("door", "hall", "open")
	check("a gunship goes on when a door opens", w.run(600, function()
		return #u.queue == 0 and u.x < 24 * C
	end) ~= nil, true)
end

if failures > 0 then
	print(failures .. " of " .. checks .. " failed")
	os.exit(1)
end
print("all passed (" .. checks .. " checks)")
