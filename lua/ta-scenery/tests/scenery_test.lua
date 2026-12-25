-- The TA scenery gadget, run against stub engine calls.

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local GADGET = root .. "/luagaia/gadgets/coilbox_ta_scenery.lua"

local failures = 0
local function check(what, got, want)
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

--- Loads the gadget over `features`, each { def, health, left, fire }. Answers
--- it, what it makes and which piece of each feature shows.
local function load(features, synced, old)
	local made, shows, sent = {}, {}, {}
	local env = setmetatable({
		gadget = {},
		gadgetHandler = {
			IsSyncedCode = function()
				return synced ~= false
			end,
		},
		FeatureDefs = {
			{ customParams = { ta_burn = "90", ta_burnt = "ta_crisp", ta_reclaimed = "ta_smudge" } },
			{ customParams = { ta_frames = "3", ta_ticks = "4" } },
			{ customParams = {} },
		},
		-- One that starts no fires, one that always does, and one that may.
		WeaponDefs = { { fireStarter = 0 }, { fireStarter = 1 }, { fireStarter = 0.5 } },
		Game = { gameSpeed = 30 },
		SendToUnsynced = function(message, id)
			sent[#sent + 1] = message .. " " .. id
		end,
		Spring = {
			SetFeatureFireTime = not old and function(id, seconds)
				features[id][4] = seconds
			end or nil,
			SetFeatureHealth = function(id, health)
				features[id][2] = health
			end,
			GetAllFeatures = function()
				local ids = {}
				for id in ipairs(features) do
					ids[id] = id
				end
				return ids
			end,
			GetFeatureDefID = function(id)
				return features[id][1]
			end,
			GetFeatureHealth = function(id)
				return features[id][2]
			end,
			GetFeatureResources = function(id)
				return 0, 0, 0, 0, features[id][3], 1
			end,
			GetFeatureFireTime = not old and function(id)
				return features[id][4]
			end or nil,
			GetFeaturePosition = function(id)
				return id, 5, id * 2
			end,
			GetFeatureHeading = function()
				return 0
			end,
			GetFeaturePieceMap = function()
				return { base = 1, frame0 = 2, frame1 = 3, frame2 = 4 }
			end,
			SetFeaturePieceVisible = function(id, piece, on)
				shows[id] = shows[id] or {}
				shows[id][piece] = on
			end,
			CreateFeature = function(name, x, y, z)
				made[#made + 1] = ("%s %d %d %d"):format(name, x, y, z)
			end,
		},
	}, { __index = _G })
	local chunk = assert(loadfile(GADGET))
	setfenv(chunk, env)
	return chunk(), env.gadget, made, shows, sent
end

local function run(gadget, from, to)
	for frame = from, to do
		gadget:GameFrame(frame)
	end
end

-- Burnt, reclaimed, shot while on fire, taken away by a script, and one that
-- leaves nothing.
local features = {
	{ 1, 9, 1, 250 },
	{ 1, 9, 0, 0 },
	{ 1, 0, 1, 250 },
	{ 1, 9, 1, 0 },
	{ 3, 9, 0, 0 },
}
local _, gadget, made = load(features)
gadget:Initialize()
run(gadget, 0, 200)
for id in ipairs(features) do
	gadget:FeatureDestroyed(id)
end
check("nothing is made while the old one is there", #made, 0)
gadget:GameFrame(201)
check("a burnt tree becomes its burnt picture", made[1], "ta_crisp 1 5 2")
check("a reclaimed one leaves its mark", made[2], "ta_smudge 2 5 4")
check("no other is replaced", #made, 2)

-- One made later burns too.
features[6] = { 1, 9, 1, 100 }
gadget:FeatureCreated(6)
run(gadget, 202, 360)
gadget:FeatureDestroyed(6)
gadget:GameFrame(361)
check("a later one burns as well", made[3], "ta_crisp 6 5 12")

local _, plants, _, shows = load({ { 2, 9, 1, 0 } })
plants:Initialize()
local function shown()
	local on = {}
	for piece = 2, 4 do
		if shows[1][piece] then
			on[#on + 1] = piece
		end
	end
	return table.concat(on, " ")
end
check("only the first picture shows", shown(), "2")
run(plants, 0, 4)
check("then the next", shown(), "3")
run(plants, 5, 8)
check("then the last", shown(), "4")
run(plants, 9, 12)
check("and the first again", shown(), "2")

--- Hits a feature as the engine does. Answers whether it lives.
local function hit(on, list, id, damage, weapon)
	list[id][2] = list[id][2] - damage
	on:FeatureDamaged(id, list[id][1], 0, damage, weapon)
	return list[id][2] > 0
end

-- A tree has next to no health, so any hit destroys it unless it burns.
local shot = { { 1, 0.1, 1, 0 }, { 3, 90, 1, 0 }, { 1, 0.1, 1, 0 }, { 1, 0.1, 1, 0 } }
local _, wood, trunks, _, sent = load(shot)
wood:Initialize()
check("the game's own answer to a hit stands", wood.FeaturePreDamaged, nil)
check("a shot that starts no fire destroys a tree", hit(wood, shot, 4, 60, 1), false)
check("and lights nothing", shot[4][4], 0)
hit(wood, shot, 2, 60, 2)
check("a rock is hurt by any", shot[2][2], 30)
check("one that does start fires does no harm", hit(wood, shot, 1, 1e9, 2), true)
check("the tree burns for as long as TA's picture", shot[1][4], 3)
check("its flames are drawn", table.concat(sent, ","), "coilbox_ta_fire 1")
check("nothing hurts it while it burns", hit(wood, shot, 1, 60, 1), true)
check("it is lit once", #sent, 1)
-- The engine puts the fire out a frame before it takes the tree away.
shot[1][4] = 0
run(wood, 0, 300)
wood:FeatureDestroyed(1)
wood:GameFrame(301)
check("then it is a burnt trunk", trunks[1], "ta_crisp 1 5 2")
local lit = 0
for _ = 1, 400 do
	shot[3][2], shot[3][4] = 0.1, 0
	if hit(wood, shot, 3, 60, 3) then
		lit = lit + 1
	end
end
check("one that starts some fires does so for some", lit > 100 and lit < 300, true)
shot[3][2], shot[3][4] = 0.1, 3
check("what crushes a burning tree still does", hit(wood, shot, 3, 1.1, -7), false)
wood:FeatureDestroyed(3)
wood:GameFrame(302)
check("and leaves no trunk", #trunks, 1)

local before = { { 1, 0.1, 0, 0 }, { 1, 0.1, 1, 0 } }
local _, old, marks = load(before, true, true)
old:Initialize()
run(old, 0, 200)
check("on an engine with no such fires a tree is destroyed", hit(old, before, 2, 60, 2), false)
old:FeatureDestroyed(1)
old:GameFrame(201)
check("and a reclaimed one leaves its mark", marks[1], "ta_smudge 1 5 2")

check("nothing runs unsynced", load({}, false), false)

if failures > 0 then
	os.exit(1)
end
print("all passed")
