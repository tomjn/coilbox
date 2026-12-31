-- What the walls cost with many aircraft, in milliseconds a frame. No test runs this.
--
--   luajit [-joff] lua/indoor-walls/tests/air_cost.lua [aircraft [in rooms [units on the ground]]]
--
-- The engine's Lua has no compiler of its own, so -joff is nearer to it. The stub engine's own
-- time is in the calls, and the engine's is not that.

local folder = arg[0]:match("^(.*)/[^/]+$") or "."
package.path = folder .. "/?.lua;" .. package.path
local W = require("air_world")

local ALL, INSIDE, GROUND = tonumber(arg[1] or 100), tonumber(arg[2] or 40), tonumber(arg[3] or 100)
local C = 64

-- A map of 8,192 with four buildings, each with nine rooms of 512 and halls with doors.
local function kind(u, v)
	local bu, bv = (u - 10) % 56, (v - 10) % 56
	if u < 10 or v < 10 or u > 122 or v > 122 or bu > 40 or bv > 40 then
		return "."
	end
	local ru, rv = bu % 13, bv % 13
	if bu > 39 or bv > 39 then
		return "s"
	elseif ru > 2 and ru < 10 and rv > 2 and rv < 10 then
		return "r"
	elseif ru > 5 and ru < 8 and (rv <= 2 or rv >= 10) or rv > 5 and rv < 8 and (ru <= 2 or ru >= 10) then
		return "r"
	end
	return "s"
end
local doors, rooms = {}, {}
for b = 0, 3 do
	local x, z = 10 + 56 * (b % 2), 10 + 56 * math.floor(b / 2)
	for n = 0, 8 do
		local rx, rz = x + 13 * (n % 3), z + 13 * math.floor(n / 3)
		rooms[#rooms + 1] = { (rx + 6) * C, (rz + 6) * C }
		doors[#doors + 1] = { id = #doors, x1 = (rx + 1) * C, z1 = (rz + 5) * C, x2 = (rx + 1) * C, z2 = (rz + 8) * C, state = "open" }
		doors[#doors + 1] = { id = #doors, x1 = (rx + 5) * C, z1 = (rz + 1) * C, x2 = (rx + 8) * C, z2 = (rz + 1) * C, state = "open" }
	end
end

local clock = os.clock
local started = clock()
local w = W.newWorld(W.data(128, 128, kind, doors), { airOnly = true, fast = true })
print(("starting both gadgets: %.0f ms"):format((clock() - started) * 1000))

local names = { "lozwasp", "fedcondor", "fedairengineer", "fedswift", "fedfalcon", "lozdragonfly" }
local seed = 11
local function random(n)
	seed = (seed * 137 + 53) % 8191
	return seed / 8191 * n
end
local ids = {}
for id = 1, ALL do
	local inside = id <= INSIDE
	local room = rooms[id % #rooms + 1]
	local x, z = room[1] + random(300) - 150, room[2] + random(300) - 150
	if not inside then
		x, z = 100 + random(400), 100 + random(7900)
	end
	local name = names[id % #names + 1]
	local isPlane = name == "fedswift" or name == "fedfalcon"
	w.add(id, name, x, z, { air = not (inside and isPlane) and (inside and 60 or true) or nil, ally = id % 2 })
	ids[id] = inside
end
for id = ALL + 1, ALL + GROUND do
	local room = rooms[id % #rooms + 1]
	w.add(id, "bot", room[1] + random(300) - 150, room[2] + random(300) - 150, { ally = id % 2 })
end

local function orders(share)
	for id = 1, ALL do
		if random(1) < share then
			local room = rooms[math.floor(random(#rooms)) + 1]
			if ids[id] then
				-- Most stay in their room, some go to another.
				room = random(1) < 0.8 and { w.units[id].x + random(200) - 100, w.units[id].z + random(200) - 100 } or room
				w.order(id, 10, { room[1], 400, room[2] }, 0)
			else
				w.order(id, 10, { 100 + random(7900), 400, 100 + random(7900) }, 0)
			end
		end
	end
end

local function measure(what, gadget, frames, each)
	local all, most, spent = 0, 0, {}
	local run = gadget.GameFrame
	gadget.GameFrame = function(self, frame)
		local t = clock()
		run(self, frame)
		t = (clock() - t) * 1000
		all, most = all + t, math.max(most, t)
		spent[#spent + 1] = t
	end
	local calls = w.calls
	for n = 1, frames do
		if each then
			each(n)
		end
		w.step()
	end
	gadget.GameFrame = run
	table.sort(spent)
	print(("%-46s mean %.3f  99 of 100 under %.3f  most %.3f  calls %d"):format(
		what,
		all / frames,
		spent[math.ceil(frames * 0.99)] or 0,
		most,
		(w.calls - calls) / frames
	))
end

if ALL == 0 then
	measure("aircraft", w.air, 900)
	return
end
orders(1)
w.run(120)
measure("aircraft, all with new orders now and then", w.air, 900, function(n)
	if n % 90 == 0 then
		orders(0.3)
	end
end)
measure("aircraft, no new orders", w.air, 300)

-- The same frames with the walls gadget, which hides units from teams that only see them over a
-- wall.
local walls = w.walls
local air = w.air.GameFrame
w.air.GameFrame = function(self, frame)
	walls:GameFrame(frame)
	air(self, frame)
end
measure("sight, targets and shots", walls, 300)
