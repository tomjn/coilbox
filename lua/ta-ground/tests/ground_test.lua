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
--- engine has given a decal. `world.turned` has the heading of each that is turned.
--- Answers it with what the stubs know.
local function load(world)
	world.quads, world.hidden, world.gone, world.made = {}, {}, {}, 0
	world.rotated = {}
	world.owners = { [7] = 1004 }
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
				local all = { 7, 8, 9 }
				for decal in pairs(world.owners) do
					if decal > 9 then
						all[#all + 1] = decal
					end
				end
				return all
			end,
			-- 7 is the engine's own, 8 is the game's and 9 is from before a save.
			GetGroundDecalTexture = function(decal)
				return decal == 8 and "mainscar_1" or "plant_ground.png"
			end,
			GetGroundDecalOwner = function(decal)
				return world.owners[decal]
			end,
			GetFeatureHeading = function(id)
				return (world.turned or {})[id] or 0
			end,
			SetGroundDecalRotation = function(decal, radians)
				world.rotated[decal] = math.floor(radians * 180 / math.pi + 0.5)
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

--- The corners of a decal, to the nearest elmo.
local function corners(quad)
	return (quad.at:gsub("%S+", function(n)
		return ("%d"):format(math.floor(n + 0.5))
	end))
end

-- A heading goes from south to east. So the north west corner of what faces east is in
-- the south west.
local turned = { turned = { [1] = 16384, [2] = 8192, [4] = -8192 } }
_, gadget = load(turned)
gadget:Initialize()
check("the picture turns with the plant", corners(turned.quads[101]), "84 232 84 168 116 168 116 232 25")
check("and by less than a quarter", corners(turned.quads[102]), "77 200 100 177 123 200 100 223 25")
check("and so does the engine's own", turned.rotated[7], 45)
turned.turned[5] = 5461
gadget:FeatureCreated(5)
-- The engine's decal comes after that.
turned.owners[20] = 1005
gadget:Update()
check("and what comes in a match", turned.rotated[20], -30)
turned.rotated = {}
gadget:Update()
check("which is done once", next(turned.rotated), nil)
turned.off = true
gadget:Update()
check("nothing is turned with decals off", next(turned.rotated), nil)
turned.off = false
gadget:Update()
check("the engine's new ones are turned", turned.rotated[7], 45)
check("each by its own", turned.rotated[20], -30)

-- To what faces east, a slope up to the east is one up to the south.
local facing = { south = 0.5 }
local _, unturned = load(facing)
unturned:Initialize()
local east = { east = 0.5, turned = { [1] = 16384 } }
_, gadget = load(east)
gadget:Initialize()
local x1, z1 = east.quads[101].at:match("^(%S+) (%S+)")
local x2, z2 = facing.quads[101].at:match("^(%S+) (%S+)")
check("a slope counts from the plant's own side", math.abs((x1 - 100) - (z2 - 200)) < 0.001, true)
check("along both its sides", math.abs((z1 - 200) + (x2 - 100)) < 0.001, true)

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
