-- The TA fire gadget, run against stub engine and drawing calls. What the shader
-- draws needs an engine to check.

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local GADGET = root .. "/luagaia/gadgets/coilbox_ta_fire.lua"

local failures = 0
local function check(what, got, want)
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

--- Loads the gadget over `trees`, the seconds of fire each has left. Answers it, the
--- left edge on the sheet of each picture it draws, and what it logs.
local function load(trees, world)
	world = world or {}
	local drawn, logged, uniforms = {}, {}, {}
	world.puffs, world.frame, world.smokes, world.shaders = {}, 0, {}, {}
	local nothing = function() end
	local env = setmetatable({
		gadget = {},
		gadgetHandler = {
			IsSyncedCode = function()
				return world.synced == true
			end,
		},
		VFS = {
			Include = function()
				local frames = {
					{ 10, 0, 4, 4, -2, 4, -20, 76, 40, 80 },
					{ 20, 0, 4, 4, -2, 4, -20, 76, 40, 80 },
					{ 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 },
				}
				return {
					texture = "unittextures/ta_fire.png",
					size = { 64, 64 },
					smoke = world.noSmoke and {} or { { 40, 0, 4, 4, -3, 2 }, { 44, 0, 4, 4, -3, 2 }, { 48, 0, 4, 4, -3, 2 }, { 52, 0, 7, 4, -4, 2 } },
					fires = { ta_oak = { ticks = 15, rise = 2, frames = frames } },
				}
			end,
		},
		FeatureDefs = { { name = "ta_oak" }, { name = "ta_rock" } },
		Game = { gameSpeed = 30 },
		LOG = { WARNING = 1 },
		GL = {},
		gl = setmetatable({
			GetEngineUniformBufferDef = function()
				if not world.old then
					return ""
				end
			end,
			CreateShader = function(parts)
				world.shaders[#world.shaders + 1] = parts.vertex
				return #world.shaders
			end,
			GetUniformLocation = function(_, name)
				return name
			end,
			Uniform = function(name, ...)
				uniforms[name] = { ... }
			end,
			GetVBO = function()
				return {
					Define = nothing,
					Delete = nothing,
					Upload = function(_, data, attribute, slot, from, to)
						if not attribute then
							return
						end
						for at = from, to, 8 do
							world.puffs[slot + (at - from) / 8] = { unpack(data, at, at + 7) }
						end
					end,
				}
			end,
			GetVAO = function()
				return {
					AttachVertexBuffer = nothing,
					AttachInstanceBuffer = nothing,
					Delete = nothing,
					DrawArrays = function(_, _, _, _, instances)
						if instances then
							world.smokes[#world.smokes + 1] = instances
							return
						end
						drawn[#drawn + 1] = uniforms.onSheet[1]
					end,
				}
			end,
		}, {
			__index = function()
				return nothing
			end,
		}),
		Spring = {
			GetAllFeatures = function()
				return { 1 }
			end,
			GetFeatureDefID = function(id)
				return id == 3 and 2 or 1
			end,
			GetFeatureFireTime = not world.noFires and function(id)
				return trees[id]
			end or nil,
			GetFeaturePosition = function(id)
				if trees[id] then
					return id, 0, 0
				end
			end,
			GetSpectatingState = function()
				return false, false
			end,
			GetMyAllyTeamID = function()
				return 0
			end,
			GetWind = function()
				return 10, 0, -20
			end,
			GetConfigFloat = function()
				return 6000
			end,
			GetCameraPosition = function()
				return 0, world.high or 500, 0
			end,
			GetGameFrame = function()
				return world.frame
			end,
			IsPosInLos = function()
				return not world.hidden
			end,
			IsSphereInView = function()
				return true
			end,
			Log = function(_, _, message)
				logged[#logged + 1] = message
			end,
		},
	}, { __index = _G })
	local chunk = assert(loadfile(GADGET))
	setfenv(chunk, env)
	local answer = chunk()
	return env.gadget, drawn, logged, answer
end

-- 45 ticks of fire in all.
local trees = { 0, 1.5, 1.5 }
local gadget, drawn = load(trees)
gadget:Initialize()
gadget:DrawWorld()
check("nothing burns yet", #drawn, 0)
gadget:RecvFromSynced("coilbox_ta_fire", 2)
gadget:RecvFromSynced("coilbox_ta_fire", 3)
gadget:RecvFromSynced("another gadget's", 1)
gadget:DrawWorld()
check("only what has pictures is drawn", #drawn, 1)
check("the first picture comes first", drawn[1], 10)
trees[2] = 0.9
gadget:DrawWorld()
check("then the next", drawn[2], 20)
trees[2] = 0.2
gadget:DrawWorld()
check("one with nothing on it is not drawn", #drawn, 2)
trees[2] = nil
gadget:DrawWorld()
check("nor is a tree that is gone", #drawn, 2)

local saved, again = load({ 1 })
saved:Initialize()
saved:DrawWorld()
check("a tree that burns in a saved game goes on", #again, 1)

--- Runs the gadget to a tick, and draws it.
local function to(on, world, frame)
	while world.frame < frame do
		world.frame = world.frame + 1
		on:GameFrame(world.frame)
	end
	on:DrawWorld()
end
local alight, smoky = { 1.5 }, {}
local wood = load(alight, smoky)
wood:Initialize()
to(wood, smoky, 9)
check("a tree gives a puff every third tick", smoky.smokes[1], 3)
check("each from where it stands", smoky.puffs[2][1], 1)
check("at its own tick", smoky.puffs[2][4], 9)
check("and with the wind until then", math.abs(smoky.puffs[2][7] - 90 * 200 / 4096) < 1e-9, true)
to(wood, smoky, 300)
local inside = true
for _, puff in pairs(smoky.puffs) do
	inside = inside and puff[5] >= -10 and puff[5] <= 10 and puff[6] >= 16 and puff[6] <= 56
end
check("they start in the middle half of TA's picture", inside, true)
alight[1] = 0.2
local before = smoky.smokes[#smoky.smokes]
to(wood, smoky, 303)
check("a picture of nothing gives none", smoky.smokes[#smoky.smokes], before)
alight[1] = nil
to(wood, smoky, 311)
check("the last puffs outlive the fire", #smoky.smokes, 4)
to(wood, smoky, 312)
check("and then there is no smoke", #smoky.smokes, 4)
alight[1] = 1.5
wood:RecvFromSynced("coilbox_ta_fire", 1)
to(wood, smoky, 315)
check("the next fire starts at the first place", smoky.puffs[0][4], 315)

-- 6000 trees give more puffs than there is room for.
local many = {}
for id = 1, 6000 do
	many[id] = id ~= 3 and 1.5 or nil
end
local crowd = {}
local forest = load(many, crowd)
forest:Initialize()
for id = 2, 6000 do
	forest:RecvFromSynced("coilbox_ta_fire", id)
end
to(forest, crowd, 9)
check("the buffer is never overrun", crowd.smokes[1], 16384)
check("the newest take the place of the oldest", crowd.puffs[0][4], 9)

local bare = { noSmoke = true }
local flames = load({ 1.5 }, bare)
flames:Initialize()
to(flames, bare, 9)
check("a game without the smoke has only flames", #bare.smokes, 0)
check("and one shader", #bare.shaders, 1)

local fog, unseen = load({ 1 }, { hidden = true })
fog:Initialize()
fog:DrawWorld()
check("a fire out of sight is not drawn", #unseen, 0)

local far, tiny = load({ 1 }, { high = 6100 })
far:Initialize()
far:DrawWorld()
check("nor one too far away for its tree to show", #tiny, 0)

local old, none, logged = load({ 1 }, { old = true })
old:Initialize()
old:DrawWorld()
check("without OpenGL 4 there are no flames", #none, 0)
check("and the log says why", #logged, 1)

local before, dark, said = load({ 1 }, { noFires = true })
before:Initialize()
before:DrawWorld()
check("nor on an engine that does not tell how long a fire has", #dark, 0)
check("and the log says why too", #said, 1)

local _, _, _, answer = load({}, { synced = true })
check("nothing runs synced", answer, false)

if failures > 0 then
	os.exit(1)
end
print("all passed")
