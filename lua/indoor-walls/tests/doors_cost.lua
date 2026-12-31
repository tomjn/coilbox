-- What the doors of a map cost, in milliseconds a frame. No test runs this.
--
--   luajit [-joff] lua/indoor-walls/tests/doors_cost.lua
--
-- The engine's Lua has no compiler of its own, so -joff is nearer to it. The stub engine's own
-- time is in the calls. What the engine does for a change of the ground is not in it.

local folder = arg[0]:match("^(.*)/[^/]+$") or "."
package.path = folder .. "/?.lua;" .. package.path
local W = require("doors_world")

local cases = W.cases()
local doors = {}
for n = 0, 39 do
	-- The door of 320 at 45 degrees has the most ground.
	doors[n + 1] = W.door(n, "open", cases[n < 4 and 10 or n % #cases + 1], n % 7 * 512, math.floor(n / 7) * 512)
end
local world = W.newWorld(doors, { size = 4096, noKeeper = true, count = true })
for id = 1, 200 do
	world.unit(id, "bot", 40 + id % 20 * 200, 40 + math.floor(id / 20) * 400)
end
world.run(2)
world.after = nil

local gadget, clock = world.doors, os.clock
local function measure(what, frames, each)
	local all, most = 0, 0
	local calls = 0
	for n = 1, frames do
		if each then
			each(n)
		end
		world.frame = world.frame + 1
		local before, t = world.calls, clock()
		gadget:GameFrame(world.frame)
		t = (clock() - t) * 1000
		calls = calls + world.calls - before
		all, most = all + t, math.max(most, t)
	end
	print(("%-32s mean %.4f  most %.4f  calls %.1f a frame"):format(what, all / frames, most, calls / frames))
end

measure("40 doors, none moves", 3000)
measure("40 doors, four on the way", 3000, function(n)
	if n % 30 == 1 then
		for id = 0, 3 do
			world.ask("moveDoor", id, n % 60 == 1 and "shut" or "open", { blocked = "crush" })
		end
	end
end)
