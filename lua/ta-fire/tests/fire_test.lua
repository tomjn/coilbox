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
				local frames = { { 10, 0, 4, 4, -2, 4 }, { 20, 0, 4, 4, -2, 4 }, { 0, 0, 0, 0, 0, 0 } }
				return {
					texture = "unittextures/ta_fire.png",
					size = { 64, 64 },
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
			CreateShader = function()
				return 1
			end,
			GetUniformLocation = function(_, name)
				return name
			end,
			Uniform = function(name, ...)
				uniforms[name] = { ... }
			end,
			GetVBO = function()
				return { Define = nothing, Upload = nothing, Delete = nothing }
			end,
			GetVAO = function()
				return {
					AttachVertexBuffer = nothing,
					Delete = nothing,
					DrawArrays = function()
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

local fog, unseen = load({ 1 }, { hidden = true })
fog:Initialize()
fog:DrawWorld()
check("a fire out of sight is not drawn", #unseen, 0)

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
