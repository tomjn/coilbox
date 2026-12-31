-- What it costs to hide units behind shut doors, in milliseconds and calls to the engine a frame.
-- No test runs this.
--
--   luajit [-joff] lua/indoor-walls/tests/sight_cost.lua
--
-- The engine's Lua has no compiler of its own, so -joff is nearer to it. The stub engine's own
-- time is in the calls, and the engine's is not that.

local folder = arg[0]:match("^(.*)/[^/]+$") or "."
package.path = folder .. "/?.lua;" .. package.path
local W = require("air_world")

local C, UNITS = 64, 200

-- Three halls of 24 by 16 squares in a row, with a door of 320 between each two, and a fourth on its
-- own far away.
local function kind(u, v)
	if v > 2 and v < 18 and u > 2 and u < 76 and u % 25 > 1 or v > 102 and v < 118 and u > 102 and u < 126 then
		return "r"
	elseif v > 7 and v < 12 and u > 2 and u < 75 then
		return "r"
	end
	return "s"
end
local function doorAt(id, u)
	return { id = id, x1 = u * C, z1 = 7 * C, x2 = u * C, z2 = 12 * C, state = "open" }
end

local seed = 11
local function random(n)
	seed = (seed * 137 + 53) % 8191
	return seed / 8191 * n
end

-- `place` gives a place in squares and an ally team for each unit.
local function measure(what, state, place)
	local w = W.newWorld(W.data(128, 128, kind, { doorAt(1, 25.5), doorAt(2, 50.5) }), { fast = true })
	for id = 1, UNITS do
		local u, v, ally = place(id)
		w.add(id, "bot", u * C, v * C, { ally = ally })
	end
	for id = 1, 2 do
		w.ask("door", id, state)
	end
	local function run(isOn)
		w.ask("part", "doors", isOn)
		for n = 1, 30 do
			w.walls:GameFrame(w.frame + n)
		end
		w.frame = w.frame + 30
		local calls, started, frames = w.calls, os.clock(), 900
		for n = 1, frames do
			w.walls:GameFrame(w.frame + n)
		end
		w.frame = w.frame + frames
		return (os.clock() - started) * 1000 / frames, (w.calls - calls) / frames
	end
	local ms, calls = run(false)
	local with, callsWith = run(true)
	print(("%-44s %.3f ms, %.1f calls. Without it %.3f and %.1f"):format(what, with, callsWith, ms, calls))
end

local function beside(id)
	-- Round one door or the other, up to 7 squares away, the teams on two sides of it.
	local ally = id % 2
	local at = id % 4 < 2 and 25.5 or 50.5
	return at + (ally == 0 and -1 or 1) * (1.5 + random(5.5)), 7.2 + random(4.6), ally
end
local function together(id)
	local at = id % 4 < 2 and 25.5 or 50.5
	return at + (id % 8 < 4 and -1 or 1) * (1.5 + random(5.5)), 7.2 + random(4.6), id % 2
end
measure("two shut doors, a team on each side", "shut", beside)
measure("two shut doors, both teams on both sides", "shut", together)
measure("the same with open doors", "open", together)
measure("two shut doors, all units far away", "shut", function(id)
	return 104 + random(20), 104 + random(12), id % 2
end)
