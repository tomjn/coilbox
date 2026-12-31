-- The gadget that opens and shuts the doors of an indoor map, run with the walls gadget, the one
-- that keeps units on their side and the piece keeper against stub engine calls.

package.path = (arg[0]:match("^(.*)/[^/]+$") or ".") .. "/?.lua;" .. package.path
local W = require("doors_world")

local failures, checks = 0, 0
local function check(what, got, want)
	checks = checks + 1
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

local CASES = W.cases()
local function case(width, turn)
	for _, one in ipairs(CASES) do
		if one.door == width and one.turn == turn then
			return one
		end
	end
end

-- What holds in every frame of every test: both heights are the same, no ground is under the
-- floor, and while any is up the door is in a state that keeps units off.
local broke
local function newWorld(doors, options)
	local world = W.newWorld(doors, options)
	options = options or {}
	broke = { apart = false, under = false, free = false, through = false, barred = false }
	-- Whether no unit gets past any place of the ground of the door, by its terrain types alone, and
	-- whether nothing of it is closed.
	function world.wayThrough()
		local leaf = doors[1].leaf
		local ax, az, bx, bz = leaf[1][1], leaf[1][2], leaf[2][1], leaf[2][2]
		local cx, cz = leaf[4][1] - ax, leaf[4][2] - az
		local isShut, isOpen = true, true
		for along = 0.02, 0.98, 0.01 do
			local hits = 0
			for across = -1, 2, 0.05 do
				local x, z = ax + (bx - ax) * along + cx * across, az + (bz - az) * along + cz * across
				hits = hits + (world.isClosed(x, z) and 1 or 0)
			end
			isShut, isOpen = isShut and hits > 0, isOpen and hits == 0
		end
		return isShut, isOpen
	end
	world.after = function()
		local high, low, same = world.ground()
		broke.apart = broke.apart or not same
		broke.under = broke.under or low < 0
		if #doors == 1 and not options.noType then
			local isShut, isOpen = world.wayThrough()
			broke.through = broke.through or (high > 0 and not isShut)
			broke.barred = broke.barred or (high == 0 and not isOpen)
		end
		if #doors == 1 and high > 0 then
			local state = world.GG.CoilboxWalls.grid.doors[doors[1].id].state
			broke.free = broke.free or (state ~= "shut" and state ~= "barrier")
		end
	end
	return world
end
local function checkFrames(what)
	check(what .. ": both heights are the same in each frame", broke.apart, false)
	check(what .. ": no ground is lower than the floor", broke.under, false)
	check(what .. ": no unit can walk over ground that is up", broke.through, false)
	check(what .. ": nor is anything closed when it is down", broke.barred, false)
	check(what .. ": raised ground always has a state that keeps units off", broke.free, false)
end

local function one(state, options)
	return newWorld({ W.door("gate", state, case(96, 0)) }, options)
end
local function order(world, state, how)
	return world.ask("moveDoor", "gate", state, how)
end
local function state(world)
	return world.ask("doorState", "gate")
end
-- What stands where, over the floor: the leaf, the bar and the three lamps.
local function poses(world)
	local all = {}
	for n, kind in ipairs({ "leaf", "bar", "open", "shut", "broken" }) do
		all[n] = world.part("gate", kind)
	end
	return table.concat(all, " ")
end
local OPEN, SHUT = "-56 -26 0 -95 -95", "0 -26 -95 0 -95"
local BARRIER, BROKEN = "-56 0 -95 0 -95", "-56 -26 -95 -95 0"
-- Runs until the door is at rest, and gives the number of frames.
local function rest(world, most)
	for n = 1, most or 200 do
		world.step()
		local moves = false
		for _, door in ipairs(world.doors.internals.doors) do
			moves = moves or door.moves
		end
		if not moves then
			return n
		end
	end
end

-- The points ------------------------------------------------------------------

check("the shared file has four turns of three doors", #CASES, 12)
for _, c in ipairs(CASES) do
	local world = newWorld({ W.door("gate", "shut", c) })
	local found = {}
	local points = world.doors.internals.pointsIn(c.leaf)
	for n = 1, #points, 2 do
		found[points[n + 1]] = found[points[n + 1]] or {}
		table.insert(found[points[n + 1]], points[n])
	end
	local wanted, name = 0, ("door of %d at %d"):format(c.door, c.turn)
	for _, row in ipairs(c.rows) do
		local z, from, to = row[1], row[2], row[3]
		local own = found[z] or {}
		wanted = wanted + (to - from) / 8 + 1
		check(name .. ": row " .. z, ("%s %s %d"):format(own[1], own[#own], #own), ("%s %s %d"):format(from, to, (to - from) / 8 + 1))
	end
	check(name .. ": no other points", #points / 2, wanted)

	-- What Compile raised for it is gone when it is open.
	order(world, "open")
	rest(world)
	check(name .. ": nothing is left when it opens", world.ground(), 0)
	order(world, "shut")
	rest(world)
	check(name .. ": it is up when it shuts", world.ground(), 48)
	checkFrames(name)
end

-- What a map starts with ------------------------------------------------------

for name, want in pairs({ open = OPEN, shut = SHUT, barrier = BARRIER, broken = BROKEN }) do
	local world = one(name)
	check(name .. ": its features stand right before the first frame", poses(world), want)
	world.run(3)
	check(name .. ": and after it", poses(world), want)
	check(name .. ": the state of the walls", state(world), name)
	check(name .. ": the rules parameter", world.params.coilbox_door_gate, name)
	check(name .. ": it is on the way to nothing", world.ask("doorIs", "gate").going, nil)
	check(name .. ": its ground", world.ground(), ({ shut = 48, barrier = 16 })[name] or 0)
	-- A map has no ground under a barrier, and all others are as they should be.
	check(name .. ": how often the ground was set", #world.lays, name == "barrier" and 1 or 0)
	checkFrames(name)
	world.run(300)
	check(name .. ": nothing is set again", #world.lays, name == "barrier" and 1 or 0)
end

-- Opening and shutting --------------------------------------------------------

do
	local world = one("shut")
	world.run(5)
	local from = world.frame + 1
	check("open: it is taken", order(world, "open"), true)
	world.step()
	check("open: the lamp is green at once", (world.part("gate", "open")), 0)
	check("open: and the red one is gone", (world.part("gate", "shut")), -95)
	check("open: it says where it goes", world.ask("doorIs", "gate").going, "open")
	check("open: and so does the parameter", world.params.coilbox_door_gate_going, "open")
	check("open: it is still shut", world.ask("doorIs", "gate").state, "shut")
	local opened
	local hidden = true
	for _ = 1, 40 do
		local leaf = world.part("gate", "leaf")
		hidden = hidden and world.ground() <= math.max(0, leaf + 54)
		world.step()
		opened = opened or (state(world) == "open" and world.frame - from)
	end
	local steps = {}
	for n, set in ipairs(world.lays) do
		steps[n] = ("%d:%d"):format(set.frame - from, set.y)
	end
	check("open: the steps of the ground", table.concat(steps, " "), "3:32 11:16 19:0")
	check("open: the state changes with the last one", opened, 19)
	check("open: the leaf hides the ground all the way", hidden, true)
	check("open: it ends as an open door", poses(world), OPEN)
	check("open: the parameter", world.params.coilbox_door_gate, "open")
	check("open: the other one is gone", world.params.coilbox_door_gate_going, nil)
	check("open: each ally team is shown the ground once", world.seen, 2)
	checkFrames("open")

	world.lays, from = {}, world.frame + 1
	order(world, "shut")
	local shut
	for _ = 1, 40 do
		world.step()
		shut = shut or (state(world) == "shut" and world.frame - from)
	end
	for n, set in ipairs(world.lays) do
		steps[n] = ("%d:%d"):format(set.frame - from, set.y)
	end
	check("shut: the steps of the ground", table.concat(steps, " "), "9:16 17:32 25:48")
	check("shut: the state changes with the first one", shut, 9)
	check("shut: it ends as a shut door", poses(world), SHUT)
	check("shut: nobody needs to be shown what a leaf hides", world.seen, 2)
	checkFrames("shut")
	check("shut: the same order again does nothing", order(world, "shut"), true)
	check("shut: and it stays at rest", rest(world), 1)
end

-- Another order in each frame of the way.
for frames = 0, 30 do
	local name = ("open again %d frames into a shut"):format(frames)
	local world = one("open")
	world.run(2)
	order(world, "shut")
	world.run(frames)
	order(world, "open")
	check(name .. ": it comes to rest", rest(world) ~= nil, true)
	check(name .. ": as an open door", poses(world), OPEN)
	check(name .. ": with no ground left", world.ground(), 0)
	check(name .. ": in the state", state(world), "open")
	checkFrames(name)

	name = ("shut again %d frames into an open"):format(frames)
	world = one("shut")
	world.run(2)
	order(world, "open")
	world.run(frames)
	order(world, "shut")
	check(name .. ": it comes to rest", rest(world) ~= nil, true)
	check(name .. ": as a shut door", poses(world), SHUT)
	check(name .. ": with all of the ground", world.ground(), 48)
	check(name .. ": in the state", state(world), "shut")
	checkFrames(name)
end

-- How fast each door is. The ground changes while a leaf hides it, in every frame of each way.
for _, turn in ipairs({ 0, 45, 90, 135 }) do
	for width, own in pairs({
		[96] = { 2, "3:32 11:16 19:0", "9:16 17:32 25:48" },
		[192] = { 2, "3:32 11:16 19:0", "9:16 17:32 25:48" },
		[320] = { 1, "6:32 22:16 38:0", "18:16 34:32 50:48" },
	}) do
		local speed = own[1]
		for n, way in ipairs({ "open", "shut", "barrier", "shut", "barrier", "open", "barrier" }) do
			local name = ("door of %d at %d, order %d, %s"):format(width, turn, n, way)
			local world = newWorld({ W.door("gate", n % 2 == 1 and "shut" or "open", case(width, turn)) })
			-- A line of a map from before `clear` was in it has the same speed.
			check(name .. ": nothing says how wide it is", world.rooms.doors[1].clear, nil)
			world.run(2)
			if n > 3 then
				order(world, ({ [4] = "barrier", [5] = "shut", [6] = "barrier", [7] = "open" })[n])
				rest(world)
			end
			world.lays = {}
			local from = world.frame + 1
			order(world, way)
			local hidden, fastest = true, 0
			for _ = 1, 100 do
				local leaf, bar = world.part("gate", "leaf"), world.part("gate", "bar")
				local cover = math.max(0, leaf + 54, bar + 20)
				world.step()
				hidden = hidden and world.ground() <= cover
				fastest = math.max(fastest, math.abs(world.part("gate", "leaf") - leaf), math.abs(world.part("gate", "bar") - bar))
			end
			check(name .. ": hidden all the way", hidden, true)
			check(name .. ": its speed", fastest, speed)
			check(name .. ": how it ends", poses(world), ({ open = OPEN, shut = SHUT, barrier = BARRIER })[way])
			if n < 3 then
				local steps = {}
				for k, set in ipairs(world.lays) do
					steps[k] = ("%d:%d"):format(set.frame - from, set.y)
				end
				check(name .. ": the steps of the ground", table.concat(steps, " "), own[n + 1])
			end
			checkFrames(name)
		end
	end
end

-- Another order in each frame of the way of a slow door.
for frames = 0, 58 do
	for _, way in ipairs({ { "open", "shut", "open" }, { "shut", "open", "shut" }, { "shut", "barrier", "open" } }) do
		local name = ("a door of 320, %s and after %d frames %s"):format(way[2], frames, way[3])
		local world = newWorld({ W.door("gate", way[1], case(320, 0)) })
		world.run(2)
		order(world, way[2])
		world.run(frames)
		order(world, way[3])
		local hidden = true
		for _ = 1, 100 do
			local cover = math.max(0, world.part("gate", "leaf") + 54, world.part("gate", "bar") + 20)
			world.step()
			hidden = hidden and world.ground() <= cover
		end
		check(name .. ": hidden all the way", hidden, true)
		check(name .. ": how it ends", state(world) .. " " .. poses(world), way[3] .. " " .. (way[3] == "open" and OPEN or SHUT))
		checkFrames(name)
	end
end

-- A barrier, from and to each of the others. What is raised is behind a leaf or a bar all the way.
for _, way in ipairs({ { "open", "barrier" }, { "barrier", "open" }, { "shut", "barrier" }, { "barrier", "shut" } }) do
	local name = way[1] .. " to " .. way[2]
	local world = one(way[1])
	world.run(2)
	order(world, way[2])
	local hidden, states = true, {}
	for _ = 1, 80 do
		local cover = math.max(0, world.part("gate", "leaf") + 54, world.part("gate", "bar") + 20)
		world.step()
		local ground = world.ground()
		hidden = hidden and ground <= cover
		if states[#states] ~= state(world) then
			states[#states + 1] = state(world)
		end
	end
	check(name .. ": hidden all the way", hidden, true)
	check(name .. ": the states", table.concat(states, " "), way[1] .. " " .. way[2])
	check(name .. ": how it ends", poses(world), ({ open = OPEN, shut = SHUT, barrier = BARRIER })[way[2]])
	check(name .. ": its ground", world.ground(), ({ open = 0, shut = 48, barrier = 16 })[way[2]])
	checkFrames(name)
end

-- Three orders after each other: what is raised stays hidden, and the last one counts.
for frames = 0, 30, 2 do
	for _, way in ipairs({ { "open", "shut", "barrier" }, { "open", "barrier", "shut" }, { "shut", "barrier", "shut" }, { "barrier", "shut", "barrier" } }) do
		local name = ("%s, %s and after %d frames %s"):format(way[1], way[2], frames, way[3])
		local world = one(way[1])
		world.run(2)
		order(world, way[2])
		world.run(frames)
		order(world, way[3])
		local hidden = true
		for _ = 1, 80 do
			local cover = math.max(0, world.part("gate", "leaf") + 54, world.part("gate", "bar") + 20)
			world.step()
			hidden = hidden and world.ground() <= cover
		end
		check(name .. ": hidden all the way", hidden, true)
		check(name .. ": how it ends", state(world) .. " " .. poses(world), way[3] .. " " .. ({ shut = SHUT, barrier = BARRIER })[way[3]])
		check(name .. ": its ground", world.ground(), ({ shut = 48, barrier = 16 })[way[3]])
		checkFrames(name)
	end
end

-- At once.
do
	local world = one("shut")
	check("at once: before the first frame", order(world, "open", { now = true }), true)
	check("at once: the ground", world.ground(), 0)
	check("at once: the state", state(world), "open")
	check("at once: the features", poses(world), OPEN)
	world.unit(1, "bot", 512, 512)
	world.run(3)
	order(world, "shut", { now = true })
	check("at once: it does not look at the doorway", world.ground(), 48)
	check("at once: the features of a shut door", poses(world), SHUT)
	order(world, "open")
	world.run(5)
	order(world, "barrier", { now = true })
	check("at once: also on the way", world.ground() .. " " .. poses(world), "16 " .. BARRIER)
	check("at once: it is at rest", rest(world), 1)
	check("at once: and stays there", poses(world), BARRIER)
	check("at once: it goes nowhere", world.params.coilbox_door_gate_going, nil)
end

-- Orders that are refused -----------------------------------------------------

do
	local world = one("broken")
	check("a broken door does not move", order(world, "shut"), false)
	check("nor one that is not there", world.ask("moveDoor", "other", "open"), false)
	check("nothing is known of that", world.ask("doorIs", "other"), nil)
	world = one("open")
	check("no door is broken by an order", order(world, "broken"), false)
	check("nor put into a state that is none", order(world, "ajar"), false)

	local old = W.door("gate", "shut", case(96, 0))
	old.leaf, old.parts = nil, nil
	world = newWorld({ old })
	check("a list without the ground of any door needs no gadget", world.removed ~= nil, true)
	check("and nothing answers", world.ask("moveDoor", "gate", "open"), nil)

	-- Without features the ground still moves.
	local bare = W.door("gate", "shut", case(96, 0))
	bare.parts = nil
	world = newWorld({ bare })
	order(world, "open")
	rest(world)
	check("a door without features opens", world.ground(), 0)
end

do
	local world = one("shut", { fixed = true })
	world.run(2)
	check("a map with fixed ground: refused", order(world, "open"), false)
	check("a map with fixed ground: and again", order(world, "open", { now = true }), false)
	world.run(40)
	check("a map with fixed ground: it is still shut", state(world) .. " " .. poses(world), "shut " .. SHUT)
	local said = 0
	for _, text in ipairs(world.said) do
		said = said + (text:find("cannot change") and 1 or 0)
	end
	check("a map with fixed ground: it says so once", said, 1)
	world = one("barrier", { fixed = true })
	world.run(2)
	check("a barrier without its ground: it says so", world.said[#world.said]:find("cannot change") ~= nil, true)
end

-- What is in the doorway ------------------------------------------------------

local IN_THE_WAY = {
	bot = { "bot", 512, 512 },
	["a bot beside the line"] = { "bot", 512 + 20 + 7, 512 },
	["a tank against the jamb"] = { "tank", 512, 575 + 20 },
	["a tall unit"] = { "giant", 512 + 20 + 39, 512 },
	["a gunship at 60"] = { "plane", 512, 512, { y = 460, held = true } },
	["a plane that is held"] = { "plane", 512, 512, { y = 440, held = true } },
	["a building"] = { "store", 512 + 20 + 15, 512 },
	["a building that is turned"] = { "store", 512 + 20 + 31, 512, { facing = 1 } },
}
for name, what in pairs(IN_THE_WAY) do
	-- The store is 64 by 32, and lies along x until it is turned to lie across it.
	if what[1] == "store" then
		what[2] = 512 + 20 + (what[4] and 15 or 31)
	end
	local world = one("open")
	world.unit(1, unpack(what))
	world.run(2)
	order(world, "shut")
	world.run(500)
	check(name .. ": the door waits without a limit", state(world) .. " " .. poses(world), "open " .. OPEN)
	check(name .. ": its ground stays down", world.ground(), 0)
	check(name .. ": it says that it waits to shut", world.ask("doorIs", "gate").going, "shut")
	world.units[1].x = 700
	local frames = rest(world)
	check(name .. ": it shuts when the way is clear", state(world) .. " " .. world.ground(), "shut 48")
	check(name .. ": within 10 frames and its own time", frames <= 10 + 29, true)
	checkFrames(name)

	world = one("open")
	world.unit(1, unpack(what))
	world.run(2)
	order(world, "shut", { blocked = "crush" })
	world.step()
	check(name .. ": crushed in the first frame", world.units[1], nil)
	check(name .. ": and the door shuts at once", rest(world), 28)
	world.run(2)
	local wrecks = 0
	for _, f in pairs(world.features) do
		wrecks = wrecks + (f.def == 1 and 1 or 0)
	end
	local across, along = math.abs(what[2] - 512), math.abs(what[3] - 512)
	check(name .. ": its wreck is gone from the doorway", wrecks, across < 20 and along < 63 and 0 or 1)
end

local BESIDE = {
	["a bot past the slope"] = { "bot", 512 + 20 + 13, 512 },
	["a bot past the jamb"] = { "bot", 512, 575 + 13 },
	["an aircraft over the door"] = { "plane", 512, 512, { y = 488 } },
	["a tall unit past the slope"] = { "giant", 512 + 20 + 41, 512 },
	["a building where one may stand"] = { "store", 512 + 32 + 32, 512 },
	["a turned building with its narrow side to it"] = { "store", 512 + 20 + 17, 512, { facing = 1 } },
	["a unit that dies"] = { "bot", 512, 512, { dead = true } },
}
for name, what in pairs(BESIDE) do
	local world = one("open")
	world.unit(1, unpack(what))
	world.run(2)
	order(world, "shut", { blocked = "crush" })
	check(name .. ": the door does not wait", rest(world), 29)
	check(name .. ": nor crush it", world.units[1] ~= nil, true)
end

do
	-- One that comes in after the first look.
	local world = one("open")
	world.run(2)
	order(world, "shut")
	world.run(6)
	local bot = world.unit(1, "bot", 512, 512)
	local most = 0
	for _ = 1, 60 do
		world.step()
		most = math.max(most, (world.ground()))
	end
	check("one that comes in late: the ground does not rise under it", most, 0)
	check("one that comes in late: the door is open again", state(world) .. " " .. poses(world), "open " .. OPEN)
	bot.x = 700
	rest(world)
	check("one that comes in late: it shuts after that", poses(world), SHUT)
	checkFrames("one that comes in late")

	world = one("open")
	world.run(2)
	order(world, "shut", { blocked = "crush" })
	world.run(6)
	world.unit(1, "bot", 512, 512)
	check("one that comes in late is crushed", rest(world), 23)
	check("one that comes in late is gone", world.units[1], nil)

	-- An order to open ends the wait.
	world = one("open")
	world.unit(1, "bot", 512, 512)
	world.run(2)
	order(world, "shut")
	world.run(30)
	order(world, "open")
	check("a wait ends with an order to open", rest(world), 1)
	check("a wait ends: it goes nowhere", world.params.coilbox_door_gate_going, nil)

	-- At 45 degrees the doorway is a turned rectangle.
	world = newWorld({ W.door("gate", "open", case(320, 45)) })
	world.unit(1, "bot", 512 + 40, 512 + 40)
	world.unit(2, "bot", 512 + 150, 512 + 150)
	world.run(2)
	order(world, "shut")
	check("a slanted door: a bot in front of it is not in the way", rest(world), 57)
	world = newWorld({ W.door("gate", "open", case(320, 45)) })
	world.unit(1, "bot", 512 + 100, 512 - 100)
	world.run(2)
	order(world, "shut")
	check("a slanted door: one under its far end is", rest(world), nil)
end

do
	local world = one("open")
	local wreck = world.feature("wreck", 516, nil, 500)
	local far = world.feature("wreck", 516 + 30, nil, 500)
	world.run(2)
	order(world, "shut")
	world.run(8)
	check("a wreck: it lies there until the ground rises", world.features[wreck] ~= nil, true)
	rest(world)
	check("a wreck: it is destroyed", world.features[wreck], nil)
	check("a wreck: one beside the doorway is left", world.features[far] ~= nil, true)
	check("a wreck: and so are the pieces of the door", poses(world), SHUT)
	-- One that falls while the ground rises.
	order(world, "open")
	rest(world)
	order(world, "shut")
	world.run(20)
	wreck = world.feature("wreck", 516, nil, 500)
	rest(world)
	check("a wreck that comes late is destroyed too", world.features[wreck], nil)
end

-- Units that are thrown at a door on its way ----------------------------------

do
	-- With the ground up, nobody comes closer than 25 to the line, however far the door is.
	for frames = 0, 40, 2 do
		for _, way in ipairs({ "open", "shut" }) do
			local world = one(way == "open" and "shut" or "open")
			world.run(2)
			order(world, way)
			world.run(frames)
			local bot = world.unit(1, "bot", 512 + 60, 512, { y = 401, vx = -3, vy = 0.8 })
			world.holds:UnitEnteredAir(1, bot.def)
			local closest = 1e9
			for _ = 1, 40 do
				world.step()
				if world.ground() > 0 then
					closest = math.min(closest, bot.x - 512)
				end
			end
			check(("thrown at a door %d frames after %s"):format(frames, way), closest >= 25 - 1e-3, true)
		end
	end
end

-- Pieces that a game deletes --------------------------------------------------

do
	local world = one("open")
	world.run(5)
	local _, leaf = world.part("gate", "leaf")
	world.deleteFeature(leaf)
	check("a deleted leaf is gone", world.part("gate", "leaf"), nil)
	world.step()
	local y, new = world.part("gate", "leaf")
	check("a deleted leaf is back in the next frame", new ~= nil and new ~= leaf, true)
	check("a deleted leaf is under the floor in the same frame", y, -56)
	order(world, "shut")
	rest(world)
	check("a deleted leaf shuts as the first did", poses(world), SHUT)

	-- On the way.
	order(world, "open")
	world.run(10)
	_, leaf = world.part("gate", "leaf")
	world.deleteFeature(leaf)
	rest(world)
	check("a leaf that is deleted on the way", poses(world), OPEN)
end

-- The terrain type of a barrier ---------------------------------------------------

for _, turn in ipairs({ 0, 45, 90, 135 }) do
	for _, width in ipairs({ 96, 192, 320 }) do
		local world = newWorld({ W.door("gate", "barrier", case(width, turn)) })
		local what = ("%d at %d"):format(width, turn)
		world.run(2)
		check(what .. ": a barrier is closed from the start", (world.wayThrough()), true)
		for _, state in ipairs({ "open", "shut", "barrier", "open" }) do
			order(world, state)
			rest(world)
		end
		checkFrames(what)
		local other = false
		for _, kind in pairs(world.types) do
			other = other or kind ~= 3
		end
		check(what .. ": all squares have the type of the floor again", other, false)
	end
end
do
	-- The gadget starts again while a door is shut, so what was there is the barrier.
	local world = one("open")
	world.run(2)
	check("a door that never shut: nothing is touched", next(world.types), nil)
	order(world, "shut")
	rest(world)
	world = one("open", { params = world.params, types = world.types })
	world.run(2)
	check("started again: still closed", (world.wayThrough()), true)
	order(world, "open")
	rest(world)
	check("started again: open", select(2, world.wayThrough()), true)
	for _, kind in pairs(world.types) do
		check("started again: the type of the floor", kind, 3)
	end

	world = one("barrier", { fixed = true })
	world.run(2)
	check("a map with fixed ground: its barrier stops units all the same", (world.wayThrough()), true)

	world = one("open", { noType = true })
	world.run(2)
	order(world, "shut")
	rest(world)
	check("without the type: a door shuts", poses(world), SHUT)
	check("without the type: nothing is touched", next(world.types), nil)
end

-- LuaGaia starts again ----------------------------------------------------------

do
	-- In each frame of a way, from and to each state.
	for _, way in ipairs({ { "shut", "open" }, { "open", "shut" }, { "open", "barrier" }, { "shut", "barrier" } }) do
		for frames = 0, 30, 3 do
			local world = one(way[1])
			world.run(2)
			order(world, way[2])
			world.run(frames)
			local before = state(world)

			world = one(way[1], { params = world.params, types = world.types })
			check("started again: no ground is set before the first frame", #world.lays, 0)
			world.step()
			check("started again: the state is as it was", state(world), before)
			rest(world)
			local name = ("started again %d frames into %s to %s"):format(frames, way[1], way[2])
			check(name .. ": it goes on", state(world) .. " " .. poses(world), way[2] .. " " .. ({ open = OPEN, shut = SHUT, barrier = BARRIER })[way[2]])
			check(name .. ": its ground", world.ground(), ({ open = 0, shut = 48, barrier = 16 })[way[2]])
			checkFrames(name)
		end
	end

	-- A door that waits goes on waiting.
	local world = one("open")
	world.unit(1, "bot", 512, 512)
	world.run(2)
	order(world, "shut")
	world.run(5)
	world = one("open", { params = world.params })
	world.unit(1, "bot", 512, 512)
	world.run(60)
	check("started again while it waits: it still waits", world.ground() .. " " .. world.ask("doorIs", "gate").going, "0 shut")

	-- LuaGaia starts again in the middle of a match. The ground and the parameters stay.
	world = one("shut")
	world.run(2)
	order(world, "open")
	world.run(22)
	world = newWorld({ W.door("gate", "shut", case(96, 0)) }, { params = world.params, untouched = true })
	world.run(2)
	check("a reload after it opened", state(world) .. " " .. world.ground() .. " " .. poses(world), "open 0 " .. OPEN)
	order(world, "shut")
	world.run(5)
	world = newWorld({ W.door("gate", "shut", case(96, 0)) }, { params = world.params, untouched = true })
	rest(world)
	check("a reload on the way", state(world) .. " " .. world.ground() .. " " .. poses(world), "shut 48 " .. SHUT)
end

-- Several doors, with a number for an id.
do
	local world = newWorld({
		W.door(1, "shut", case(96, 0), -256, 0),
		W.door(2, "open", case(96, 90), 256, 0),
		W.door("third one", "barrier", case(96, 45), 0, 256),
	})
	world.run(2)
	world.ask("moveDoor", 1, "open")
	world.ask("moveDoor", 2, "shut")
	world.run(40)
	check("several: each its own", world.ask("doorState", 1) .. world.ask("doorState", 2), "openshut")
	check("several: the third did not move", world.ask("doorState", "third one") .. world.part("third one", "bar"), "barrier0")
	check("several: the parameter of a number", world.params.coilbox_door_2, "shut")
end

-- A map whose heights are a little off, as those of a map file are.
do
	local world = one("open")
	world.dent(512, 512, 0.01)
	world.run(2)
	check("a height that the map file rounds is left alone", #world.lays, 0)
end

if failures > 0 then
	print(("%d of %d checks failed"):format(failures, checks))
	os.exit(1)
end
print(("all passed, %d checks"):format(checks))
