-- The floating features gadget, run against stub engine calls.

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local GADGET = root .. "/luagaia/gadgets/coilbox_ta_floating.lua"

local failures = 0
local function check(what, got, want)
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

--- Loads the gadget over `features`, each { def, x, y, z }, and moves them.
local function load(features, frame, synced)
	local env = {
		ipairs = ipairs,
		gadget = {},
		gadgetHandler = {
			IsSyncedCode = function()
				return synced ~= false
			end,
		},
		FeatureDefs = {
			{ name = "ta_floatingteeth", floating = true },
			{ name = "ta_dragonsteeth", floating = false },
			{ name = "buoy", floating = true },
		},
		Spring = {
			GetGameFrame = function()
				return frame or -1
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
			GetFeaturePosition = function(id)
				return features[id][2], features[id][3], features[id][4]
			end,
			SetFeaturePosition = function(id, x, y, z)
				features[id] = { features[id][1], x, y, z }
			end,
		},
	}
	local chunk = assert(loadfile(GADGET))
	setfenv(chunk, env)
	return chunk(), env.gadget
end

local features = {
	{ 1, 10, -75, 20 },
	{ 1, 30, 12, 40 },
	{ 2, 50, -75, 60 },
	{ 3, 70, -75, 80 },
}
local _, gadget = load(features)
gadget:Initialize()
check("a tooth under water is lifted", features[1][3], 0)
check("it stays at its x", features[1][2], 10)
check("it stays at its z", features[1][4], 20)
check("one on land stays", features[2][3], 12)
check("one that does not float stays", features[3][3], -75)
check("another game's feature stays", features[4][3], -75)

-- The placer's features come later, in GameStart.
features[5] = { 1, 1, -30, 2 }
gadget:GameStart()
check("a placed one is lifted", features[5][3], 0)

local saved = { { 1, 10, -75, 20 } }
_, gadget = load(saved, 300)
gadget:Initialize()
check("a loaded save is left as it was", saved[1][3], -75)

check("nothing runs unsynced", load({}, -1, false), false)

if failures > 0 then
	os.exit(1)
end
print("all passed")
