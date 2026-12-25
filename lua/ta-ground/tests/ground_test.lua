-- The TA ground pictures gadget, run against stub engine calls. What the decals
-- look like needs an engine to check.

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local GADGET = root .. "/luagaia/gadgets/coilbox_ta_ground.lua"

local failures = 0
local function check(what, got, want)
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

--- Loads the gadget over features 1 to 4: a plant, a heap, a rock, and a plant that the
--- engine has given a decal. Answers it with what the stubs know.
local function load(world)
	world.quads, world.hidden, world.gone, world.made = {}, {}, {}, 0
	local defs = { 1, 2, 3, 1 }
	local env = setmetatable({
		gadget = {},
		gadgetHandler = {
			IsSyncedCode = function()
				return world.synced == true
			end,
			RemoveGadget = function()
				world.removed = true
			end,
		},
		FeatureDefs = world.plain and { { customParams = {} } } or {
			{ customParams = { ta_ground = "plant_ground.png 4 2", ta_flat = "1" } },
			{ customParams = { ta_ground = "heap_ground.png 2 2" } },
			{ customParams = {} },
		},
		Game = { maxUnits = 1000 },
		Spring = {
			GetConfigInt = function()
				return world.off and 0 or 1
			end,
			GetAllFeatures = function()
				return { 1, 2, 3, 4 }
			end,
			GetFeatureDefID = function(id)
				return defs[id] or 1
			end,
			GetFeaturePosition = function()
				return 100, 0, 200
			end,
			GetGroundHeight = function(x, z)
				return (x - 100) * (world.east or 0) + (z - 200) * (world.south or 0)
			end,
			GetAllGroundDecals = function()
				return { 7, 8, 9 }
			end,
			-- 7 is the engine's own, 8 is the game's and 9 is from before a save.
			GetGroundDecalTexture = function(decal)
				return decal == 8 and "mainscar_1" or "plant_ground.png"
			end,
			GetGroundDecalOwner = function(decal)
				return decal == 7 and 1004 or nil
			end,
			CreateGroundDecal = function()
				world.made = world.made + 1
				return 100 + world.made
			end,
			DestroyGroundDecal = function(decal)
				world.gone[decal] = true
			end,
			SetGroundDecalTexture = function(decal, file, main)
				world.quads[decal] = { file = file, main = main }
			end,
			SetGroundDecalQuadPosAndHeight = function(decal, ...)
				world.quads[decal].at = table.concat({ ... }, " ")
			end,
			SetFeatureNoDraw = function(id, on)
				world.hidden[id] = on
			end,
		},
	}, { __index = _G })
	local chunk = assert(loadfile(GADGET))
	setfenv(chunk, env)
	return chunk(), env.gadget
end

local level = {}
local _, gadget = load(level)
gadget:Initialize()
check("those with no decal get one", level.made, 2)
check("one left from before goes", level.gone[9], true)
check("but not the engine's own", level.gone[7], nil)
check("nor the game's", level.gone[8], nil)
check("with the plant's own picture", level.quads[101].file, "plant_ground.png")
check("as its main texture", level.quads[101].main, true)
check("which is as TA has it on level ground", level.quads[101].at, "68 184 132 184 132 216 68 216 25")
check("the plant's model does not show", level.hidden[1], true)
check("nor one whose decal the engine made", level.hidden[4], true)
check("a heap's does", level.hidden[2], nil)
gadget:FeatureDestroyed(1)
check("the picture goes with the plant", level.gone[101], true)
gadget:FeatureCreated(5)
check("one made later is hidden too", level.hidden[5], true)
check("and the engine makes its decal", level.made, 2)

gadget:Shutdown()
check("all go with the gadget", level.gone[102], true)

level.off = true
gadget:Update()
check("with decals off the model shows", level.hidden[1], false)
level.off = false
gadget:Update()
check("and with them on again the picture", level.hidden[1], true)

-- Half as high for each elmo north to south, TA shows a quarter less of the ground.
local slope = { south = 0.5 }
_, gadget = load(slope)
gadget:Initialize()
local top = tonumber(slope.quads[101].at:match("^%S+ (%S+)"))
check("on a slope that faces away it covers more", math.abs(top - (200 - 16 / 0.75)) < 0.001, true)
local cross = { east = 0.5 }
_, gadget = load(cross)
gadget:Initialize()
check("across one it slants", cross.quads[101].at, "68 176 132 192 132 224 68 208 57")

local off = { off = true }
_, gadget = load(off)
gadget:Initialize()
check("nothing is laid with decals off", off.made, 0)
check("so the model shows", off.hidden[1], nil)

local none = { plain = true }
_, gadget = load(none)
gadget:Initialize()
check("without pictures it goes", none.removed, true)
check("nothing runs synced", (load({ synced = true })), false)

if failures > 0 then
	os.exit(1)
end
print("all passed")
