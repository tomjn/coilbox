-- The piece keeper gadget, run in a small world that stands in for the engine.

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local KEEPER = root .. "/luagaia/gadgets/coilbox_pieces.lua"
local PLACER = root .. "/../feature-placer/luagaia/gadgets/coilbox_feature_placer.lua"

local failures = 0
local function check(what, got, want)
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

local WALL, POST, VENT, ROCK = 1, 2, 3, 4

local FeatureDefs = {
	[WALL] = { name = "cbi_wall_plain_a", customParams = { coilbox_piece = "1" } },
	[POST] = { name = "cbi_block_1x3", blocking = true, customParams = { coilbox_piece = "1", coilbox_blocks = "1" } },
	[VENT] = { name = "cbi_metal_socket_vent", customParams = {} },
	[ROCK] = { name = "rock", blocking = true, customParams = {} },
}
local FeatureDefNames = {}
for id, def in pairs(FeatureDefs) do
	FeatureDefNames[def.name] = { id = id }
end

--- A world with no gadgets yet. Like the engine it deletes a feature at the end
--- of the frame, still answers questions about it in FeatureDestroyed, and
--- gives its number to a later feature.
local function newWorld(rows)
	local world = { frame = 0, features = {}, free = {}, last = 0, gadgets = {}, echoed = {}, calls = 0, made = 0 }

	local function call(name, ...)
		for _, gadget in ipairs(world.gadgets) do
			if gadget[name] then
				gadget[name](gadget, ...)
			end
		end
	end

	local spring = {}
	function spring.Echo(text)
		world.echoed[#world.echoed + 1] = text
	end
	function spring.GetGameFrame()
		return world.frame, 0
	end
	function spring.GetGroundHeight()
		return 10
	end
	function spring.GetAllFeatures()
		local ids = {}
		for id in pairs(world.features) do
			ids[#ids + 1] = id
		end
		table.sort(ids)
		return ids
	end
	function spring.GetFeaturesInRectangle(x1, z1, x2, z2)
		local ids = {}
		for _, id in ipairs(spring.GetAllFeatures()) do
			local f = world.features[id]
			if f.x >= x1 and f.x <= x2 and f.z >= z1 and f.z <= z2 then
				ids[#ids + 1] = id
			end
		end
		return ids
	end
	function spring.GetFeatureDefID(id)
		return world.features[id] and world.features[id].def
	end
	function spring.GetFeaturePosition(id)
		local f = world.features[id]
		return f.x, f.y, f.z
	end
	function spring.GetFeatureHeading(id)
		return world.features[id].heading
	end
	function spring.GetFeatureRulesParam(id, name)
		return world.features[id].params[name]
	end
	function spring.SetFeatureRulesParam(id, name, value)
		world.features[id].params[name] = value
	end
	function spring.GetFeatureBlocking(id)
		local f = world.features[id]
		return f.blocking, f.solid, true, true, f.crushable, false, false
	end
	function spring.SetFeatureBlocking(id, blocking, solid, _, _, crushable)
		local f = world.features[id]
		f.touched = true
		if solid ~= nil then
			f.solid = solid
		end
		-- The engine turns blocking on only for a solid feature.
		if not blocking then
			f.blocking = false
		elseif f.solid then
			f.blocking = true
		end
		if crushable ~= nil then
			f.crushable = crushable
		end
	end
	function spring.CreateFeature(def, x, y, z, heading)
		if type(def) == "string" then
			def = FeatureDefNames[def].id
		end
		world.made = world.made + 1
		if world.refuse then
			return
		end
		local id = table.remove(world.free)
		if not id then
			world.last = world.last + 1
			id = world.last
		end
		local blocks = FeatureDefs[def].blocking or false
		world.features[id] = {
			def = def,
			x = x,
			y = y,
			z = z,
			heading = heading or 0,
			params = {},
			blocking = blocks,
			solid = blocks,
			crushable = true,
		}
		call("FeatureCreated", id, 0)
		return id
	end
	function spring.DestroyFeature(id)
		world.features[id].dead = true
	end
	world.spring = spring

	local counted = {}
	for name, f in pairs(spring) do
		counted[name] = function(...)
			world.calls = world.calls + 1
			return f(...)
		end
	end

	function world.load(path)
		local globals = {
			ipairs = ipairs,
			math = math,
			pairs = pairs,
			tostring = tostring,
			gadgetHandler = {
				IsSyncedCode = function()
					return world.synced ~= false
				end,
			},
			FeatureDefs = FeatureDefs,
			FeatureDefNames = FeatureDefNames,
			VFS = {
				Include = function()
					return { objectlist = rows }
				end,
			},
			Spring = counted,
		}
		globals.gadget = globals
		local chunk = assert(loadfile(path))
		setfenv(chunk, globals)
		local answer = chunk()
		world.gadgets[#world.gadgets + 1] = globals
		return globals, answer
	end

	--- Runs frames up to and with `last`. `world.game` is the game's own gadgets,
	--- which run before those of the map.
	function world.run(last)
		while world.frame < last do
			world.frame = world.frame + 1
			if world.game then
				world.game(world.frame)
			end
			call("GameFrame", world.frame)
			for _, id in ipairs(spring.GetAllFeatures()) do
				if world.features[id].dead then
					call("FeatureDestroyed", id, 0)
					world.features[id] = nil
					world.free[#world.free + 1] = id
				end
			end
		end
	end

	function world.start()
		call("GameStart")
	end

	--- The features of one definition, in the order of their numbers.
	function world.all(def)
		local found = {}
		for _, id in ipairs(spring.GetAllFeatures()) do
			if world.features[id].def == def then
				found[#found + 1] = id
			end
		end
		return found
	end

	return world
end

--- A world with the keeper and one of each feature, after its first frame.
local function furnished()
	local world = newWorld()
	world.wall = world.spring.CreateFeature(WALL, 90.51, 12, 200, 8192)
	world.post = world.spring.CreateFeature(POST, 40, 12, 208, 16384)
	world.vent = world.spring.CreateFeature(VENT, 300, 12, 300, 0)
	world.rock = world.spring.CreateFeature(ROCK, 400, 12, 400, 0)
	world.load(KEEPER)
	world.run(1)
	return world
end

--- What Splinter Faction does to every feature in frame 30.
local function splinterFaction(world)
	return function(frame)
		if frame == 30 then
			for _, id in ipairs(world.spring.GetAllFeatures()) do
				world.spring.SetFeatureBlocking(id, false)
				world.features[id].touched = nil
			end
		end
	end
end

-- Blocking.
do
	local world = furnished()
	local post = world.features[world.post]
	check("a heavy unit cannot crush a piece that blocks", post.crushable, false)
	world.game = splinterFaction(world)
	world.run(30)
	check("the game switches blocking off", post.blocking, false)
	world.run(31)
	check("blocking is back in the next frame", post.blocking, true)
	check("and still not crushable", post.crushable, false)
	check("a wall is not made to block", world.features[world.wall].blocking, false)
	check("nor touched", world.features[world.wall].touched, nil)

	world.spring.SetFeatureBlocking(world.post, true, false)
	check("a game can also make it not solid", post.solid, false)
	world.run(61)
	check("that is put right too", post.solid and post.blocking, true)

	world.spring.SetFeatureBlocking(world.post, true, true, true, true, true)
	world.run(91)
	check("and so is crushable", post.crushable, false)

	world.spring.SetFeatureBlocking(world.post, false)
	world.spring.SetFeatureRulesParam(world.post, "coilbox_let_go", 1)
	world.run(200)
	check("a piece that was let go may stop blocking", post.blocking, false)
end

-- A deleted piece comes back.
do
	local world = furnished()
	world.run(500)
	world.spring.DestroyFeature(world.wall)
	world.spring.DestroyFeature(world.post)
	world.run(501)
	check("the wall is gone in the frame of its end", #world.all(WALL), 0)
	world.run(502)
	check("the wall is back in the next one", #world.all(WALL), 1)
	local wall = world.features[world.all(WALL)[1]] or {}
	check("at its x", wall.x, 90.51)
	check("at its height", wall.y, 12)
	check("at its z", wall.z, 200)
	check("with its heading", wall.heading, 8192)
	local post = world.features[world.all(POST)[1]] or {}
	check("the post is back in its place", post.x, 40)
	check("and not crushable at once", post.crushable, false)
	world.run(700)
	check("the wall is back once", #world.all(WALL), 1)
	check("and so is the post", #world.all(POST), 1)

	world.spring.SetFeatureBlocking(world.all(POST)[1], false)
	world.run(721)
	check("a post that came back is still looked after", world.features[world.all(POST)[1]].blocking, true)
end

-- A piece that a mission moved comes back where it was moved to.
do
	local world = furnished()
	world.run(100)
	local wall = world.features[world.wall]
	wall.x, wall.y, wall.z, wall.heading = 500, 40, 616, -16384
	world.run(200)
	world.spring.DestroyFeature(world.wall)
	world.run(202)
	local back = world.features[world.all(WALL)[1]] or {}
	check("a moved wall is back at its new x", back.x, 500)
	check("at its new height", back.y, 40)
	check("at its new z", back.z, 616)
	check("with its new heading", back.heading, -16384)
	check("and not in its old place too", #world.all(WALL), 1)
end

-- Pieces of one kind above each other.
do
	local world = furnished()
	local above = world.spring.CreateFeature(WALL, 90.51, 60, 200, 8192)
	world.run(100)
	world.spring.DestroyFeature(world.wall)
	world.run(102)
	check("a wall comes back under another", #world.all(WALL), 2)
	world.spring.DestroyFeature(above)
	world.run(104)
	check("and one over another", #world.all(WALL), 2)
end

-- The game puts the piece back itself.
do
	local world = furnished()
	world.spring.DestroyFeature(world.wall)
	world.run(2)
	world.spring.CreateFeature(WALL, 90.51, 12, 200, 8192)
	world.run(10)
	check("no second wall in the same place", #world.all(WALL), 1)

	world.spring.DestroyFeature(world.all(WALL)[1])
	world.run(11)
	world.spring.CreateFeature(WALL, 90.51, 12, 200, -8192)
	world.run(20)
	check("one with another heading is another wall", #world.all(WALL), 2)

	world.spring.DestroyFeature(world.post)
	world.run(21)
	world.spring.CreateFeature(ROCK, 40, 12, 208, 16384)
	world.run(30)
	check("a rock in the place of the post is not the post", #world.all(POST), 1)
end

-- A game that keeps deleting.
do
	local world = furnished()
	world.run(100)
	world.made = 0
	world.game = function()
		for _, id in ipairs(world.all(WALL)) do
			world.spring.DestroyFeature(id)
		end
	end
	world.run(400)
	check("three tries, then it stays away", world.made, 3)
	check("no wall is left", #world.all(WALL), 0)
	check("the log says so once", #world.echoed, 1)
	check("with the name", (world.echoed[1] or ""):match("cbi_wall_plain_a"), "cbi_wall_plain_a")

	world.spring.CreateFeature(WALL, 700, 12, 700, 0)
	world.run(500)
	check("three more for another wall", world.made, 7)
	check("the log says nothing new", #world.echoed, 1)
end

-- The same with no height. The engine lifts it to the ground, which is at 10.
do
	local world = newWorld()
	world.load(KEEPER)
	world.spring.CreateFeature(WALL, 700, 10, 700, 0)
	world.run(1)
	world.spring.DestroyFeature(world.all(WALL)[1])
	world.run(2)
	world.spring.CreateFeature(WALL, 700, 0, 700, 0)
	world.run(10)
	check("no second wall when the game gives no height", #world.all(WALL), 1)
end

-- A game that deletes a piece and makes it again itself, over and over.
do
	local world = furnished()
	world.run(100)
	world.made = 0
	world.game = function(frame)
		local wall = world.all(WALL)[1]
		if wall then
			world.spring.DestroyFeature(wall)
		else
			world.spring.CreateFeature(WALL, 90.51, 12, 200, 8192)
		end
	end
	world.run(400)
	check("only the game makes it", world.made, 150)
	check("and nothing is said", #world.echoed, 0)
end

-- Deleted again and again, but with time between.
do
	local world = furnished()
	world.run(100)
	world.game = function(frame)
		-- Two buildings a moment apart, then none for a while.
		local wall = world.all(WALL)[1]
		if wall and (frame % 100 == 0 or frame % 100 == 10) then
			world.spring.DestroyFeature(wall)
		end
	end
	world.run(1050)
	check("a wall that had time to stand is never given up", #world.all(WALL), 1)
end

--- How often a wall is made again when it is deleted seven times, `gap` frames
--- apart.
local function madeWithGap(gap)
	local world = furnished()
	world.run(100)
	world.made = 0
	world.game = function(frame)
		local wall = world.all(WALL)[1]
		if wall and (frame - 101) % gap == 0 then
			world.spring.DestroyFeature(wall)
		end
	end
	world.run(101 + gap * 6 + 1)
	return world.made
end
-- It is back one frame after its end, so a gap of 31 leaves it 30 frames.
check("30 frames are not a short life", madeWithGap(31), 7)
check("29 frames are", madeWithGap(30), 3)

-- The engine makes no feature, as when the map is full.
do
	local world = furnished()
	world.run(100)
	world.made = 0
	world.refuse = true
	world.spring.DestroyFeature(world.wall)
	world.run(400)
	check("three tries when the engine makes no feature", world.made, 3)
end

-- A mission takes a piece away.
do
	local world = furnished()
	world.run(100)
	world.made = 0
	world.spring.SetFeatureRulesParam(world.wall, "coilbox_let_go", 1)
	world.spring.DestroyFeature(world.wall)
	world.run(400)
	check("a piece that was let go stays away", world.made, 0)

	world.spring.SetFeatureRulesParam(world.post, "coilbox_let_go", 1)
	world.spring.SetFeatureRulesParam(world.post, "coilbox_let_go", 0)
	world.spring.DestroyFeature(world.post)
	world.run(410)
	check("0 takes that back", #world.all(POST), 1)
end

-- Vents and the features of others.
do
	local world = furnished()
	world.made = 0
	world.game = splinterFaction(world)
	world.run(200)
	check("a vent is not touched", world.features[world.vent].touched, nil)
	check("nor a rock", world.features[world.rock].touched, nil)
	check("which stays without blocking", world.features[world.rock].blocking, false)
	world.spring.DestroyFeature(world.vent)
	world.spring.DestroyFeature(world.rock)
	world.run(400)
	check("neither comes back", world.made, 0)

	-- The number of a dead piece goes to a rock.
	world.spring.SetFeatureRulesParam(world.post, "coilbox_let_go", 1)
	world.spring.DestroyFeature(world.post)
	world.run(401)
	world.free = { world.post }
	local rock = world.spring.CreateFeature(ROCK, 500, 12, 500, 0)
	check("a rock gets the number of the post", rock, world.post)
	world.spring.SetFeatureBlocking(rock, false)
	world.features[rock].touched = nil
	world.run(500)
	check("and is not touched", world.features[rock].touched, nil)
end

-- A new wall with the number of one that was on its last try.
do
	local world = furnished()
	world.run(100)
	for frame = 102, 106, 2 do
		world.spring.DestroyFeature(world.all(WALL)[1])
		world.run(frame)
	end
	local old = world.all(WALL)[1]
	world.spring.SetFeatureRulesParam(old, "coilbox_let_go", 1)
	world.spring.DestroyFeature(old)
	world.run(107)
	world.free = { old }
	local new = world.spring.CreateFeature(WALL, 600, 12, 600, 0)
	check("the new wall has the number of the old one", new, old)
	world.spring.DestroyFeature(new)
	world.run(110)
	check("but tries of its own", #world.all(WALL), 1)
end

-- Loading a saved game and reloading the gadgets.
do
	-- The engine restores features without a word to the gadgets, after they have
	-- started.
	local world = newWorld()
	world.load(KEEPER)
	local listeners = world.gadgets
	world.gadgets = {}
	world.spring.CreateFeature(WALL, 100, 12, 200, 0)
	local post = world.spring.CreateFeature(POST, 40, 12, 208, 0)
	world.gadgets = listeners
	world.frame = 900
	world.made = 0
	world.run(1000)
	check("a loaded game gets no doubles", world.made, 0)
	check("its posts are looked after", world.features[post].crushable, false)
	world.spring.DestroyFeature(world.all(WALL)[1])
	world.run(1010)
	check("and its walls come back", #world.all(WALL), 1)

	-- /luagaia reload
	world.gadgets = {}
	world.load(KEEPER)
	world.made = 0
	world.run(1015)
	check("a reload makes no doubles", world.made, 0)
	world.spring.SetFeatureBlocking(post, false)
	world.run(1050)
	check("and finds the posts", world.features[post].blocking, true)
	world.spring.DestroyFeature(world.all(WALL)[1])
	world.run(1060)
	check("and the walls", #world.all(WALL), 1)
end

-- Together with the feature placer, whichever of the two comes first.
for _, order in ipairs({ { PLACER, KEEPER }, { KEEPER, PLACER } }) do
	local world = newWorld({
		{ name = "cbi_wall_plain_a", x = 90.51, z = 200, rot = 8192 },
		{ name = "cbi_block_1x3", x = 40, z = 208, rot = 16384 },
	})
	for _, path in ipairs(order) do
		world.load(path)
	end
	local first = order[1]:match("([^/]+)$")
	world.start()
	world.game = splinterFaction(world)
	world.run(31)
	check("two features with first " .. first, world.made, 2)
	local post = world.all(POST)[1]
	check("the placed post blocks with first " .. first, world.features[post].blocking, true)
	world.spring.DestroyFeature(world.all(WALL)[1])
	world.run(40)
	check("the placed wall comes back with first " .. first, #world.all(WALL), 1)
end

-- The work on a map with many pieces.
do
	local world = newWorld()
	for i = 1, 8300 do
		world.spring.CreateFeature(i % 5 == 0 and POST or WALL, i * 16, 12, 200, 0)
	end
	world.load(KEEPER)
	world.run(31)
	world.calls = 0
	world.run(60)
	check("no engine calls between two looks", world.calls, 0)
	world.run(61)
	check("one for each piece that blocks in a look", world.calls, 1660)
end

do
	local world = newWorld()
	world.synced = false
	local _, answer = world.load(KEEPER)
	check("the unsynced half is turned down", answer, false)
	world.synced = true
	check("licence", world.load(KEEPER):GetInfo().license, "MIT or GNU GPL, v2 or later")
end

if failures > 0 then
	print(failures .. " failed")
	os.exit(1)
end
print("all passed")
