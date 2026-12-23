-- The sacred stones' glow gadget, run against stub engine and drawing calls.
-- What the shader draws needs an engine to check.

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local GADGET = root .. "/luagaia/gadgets/coilbox_ta_glow.lua"

local failures = 0
local function check(what, got, want)
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

local function config()
	return {
		texture = "bitmaps/coilbox_ta_glow.png",
		across = 2,
		cell = { 24, 32 },
		pad = 8,
		lod = 3,
		glows = {
			{ first = 0, stamped = 1, width = 4, height = 2, ticks = { 2, 3, 2 }, at = { { 98, 49 }, { 6, 8 } } },
			{ first = 3, stamped = 0, width = 8, height = 8, ticks = { 5, 1 }, at = { { 500, 600 } } },
		},
	}
end

--- Loads the gadget. `world` is what the stubs read, and they write in it.
local function load(world, synced)
	world.frame = world.frame or 0
	world.view = world.view or { 800, 600, 0, 0 }
	world.draws, world.copies, world.logged, world.made = {}, 0, {}, 0
	local uniforms, state = {}, {}
	world.state = state
	local function set(name)
		return function(...)
			state[name] = table.concat({ tostring((...)), tostring((select(2, ...))) }, " ")
		end
	end
	local buffer = {
		Define = function(_, count)
			world.count = count
		end,
		Upload = function(_, data)
			world.data = data
		end,
		Delete = function()
			world.deleted = (world.deleted or 0) + 1
		end,
	}
	local array = {
		AttachVertexBuffer = function() end,
		Delete = buffer.Delete,
		DrawArrays = function(_, _, count, first)
			local copy = { count = count, first = first, blend = state.Blending, depth = state.DepthTest }
			for name, value in pairs(uniforms) do
				copy[name] = value
			end
			world.draws[#world.draws + 1] = copy
		end,
	}
	local gl = {
		GetEngineUniformBufferDef = function()
			return not world.oldOpenGL and "// matrices" or nil
		end,
		CreateShader = function(parts)
			world.shader = parts
			return not world.badShader and 1 or nil
		end,
		GetShaderLog = function()
			return "bad"
		end,
		GetUniformLocation = function(_, name)
			return name
		end,
		GetVBO = function()
			return not world.noBuffers and buffer or nil
		end,
		GetVAO = function()
			return array
		end,
		CreateTexture = function(x, y)
			world.made = world.made + 1
			world.size = x .. "x" .. y
			return "depth"
		end,
		CopyToTexture = function()
			world.copies = world.copies + 1
		end,
		Uniform = function(name, ...)
			uniforms[name] = table.concat({ ... }, " ")
		end,
		DeleteTexture = function() end,
		DeleteShader = function() end,
		Texture = function() end,
		UseShader = set("UseShader"),
		DepthTest = set("DepthTest"),
		DepthMask = set("DepthMask"),
		Culling = set("Culling"),
		Blending = set("Blending"),
	}
	local env = setmetatable({
		gadget = {},
		gl = gl,
		GL = setmetatable({}, {
			__index = function(_, name)
				return name
			end,
		}),
		LOG = { WARNING = 1 },
		Platform = { glSupportClipSpaceControl = world.clip01 },
		VFS = { Include = config },
		gadgetHandler = {
			IsSyncedCode = function()
				return synced
			end,
		},
		Spring = {
			GetGameFrame = function()
				return world.frame
			end,
			GetGroundHeight = function()
				return 10
			end,
			GetGroundExtremes = function()
				return 0, 100, -5, 90
			end,
			GetViewGeometry = function()
				return unpack(world.view)
			end,
			IsSphereInView = function(x)
				return not world.seen or world.seen(x)
			end,
			Log = function(_, _, text)
				world.logged[#world.logged + 1] = text
			end,
		},
	}, { __index = _G })
	local chunk = assert(loadfile(GADGET))
	setfenv(chunk, env)
	world.answer = chunk()
	return env.gadget
end

check("nothing runs synced", (function()
	local world = {}
	load(world, true)
	return world.answer
end)(), false)

local world = {}
local gadget = load(world)
gadget:Initialize()
check("a box for each disc", world.count, 3 * 36)
check("three numbers and a corner for each vertex", #world.data, 3 * 36 * 5)
check("the first disc's corner", world.data[4] .. " " .. world.data[5], "98 49")

-- Every triangle faces out of its box, so that the far sides can be drawn alone.
for triangle = 0, 11 do
	local p = {}
	for vertex = 0, 2 do
		local at = (triangle * 3 + vertex) * 5
		p[vertex + 1] = { world.data[at + 1], world.data[at + 2], world.data[at + 3] }
	end
	local u, v, out = {}, {}, 0
	for i = 1, 3 do
		u[i], v[i] = p[2][i] - p[1][i], p[3][i] - p[1][i]
	end
	for i = 1, 3 do
		local j, k = i % 3 + 1, (i + 1) % 3 + 1
		local middle = (p[1][i] + p[2][i] + p[3][i]) / 3 - 0.5
		out = out + (u[j] * v[k] - u[k] * v[j]) * middle
	end
	check("triangle " .. triangle .. " faces out", out > 0, true)
end

--- The pictures drawn `frame` ticks into the match, by where they are.
local function at(frame)
	world.frame, world.draws = frame, {}
	gadget:DrawPreDecals()
	local out = {}
	for _, draw in ipairs(world.draws) do
		out[#out + 1] = draw.frameAt
	end
	return table.concat(out, ", ")
end

check("before the match, the first picture", at(-1), "8 8")
check("each is shown for its own ticks", at(1), "8 8")
check("the stamped one is not drawn over itself", at(2), "")
check("nor at its last tick", at(4), "")
check("both stones, the second at its second picture", at(5), "8 40, 8 72")
check("each starts again on its own", at(6), "8 40")
check("the first starts again", at(7), "8 8")

world.copies = 0
at(3)
check("the depth is not copied when nothing is drawn", world.copies, 0)
at(5)
check("it is copied once for all", world.copies, 1)
local first, second = world.draws[1], world.draws[2]
check("the first stone's discs", first.first .. " " .. first.count, "0 72")
check("the second stone's disc", second.first .. " " .. second.count, "72 36")
check("the stamped picture", first.stampAt, "32 8")
check("the other's stamped picture", second.stampAt, "32 40")
check("the size of a disc", second.discSize, "8 8")
check("as tall as the ground is now", first.groundRange, "-6 91")
check("depth as OpenGL has it by default", first.depthScale, "2 -1")
check("it multiplies", first.blend, "DST_COLOR SRC_COLOR")
check("the depth is not tested", first.depth, "false nil")
check("the depth test is back on", world.state.DepthTest, "true nil")
check("the depth is written again", world.state.DepthMask, "true nil")
check("blending is off again", world.state.Blending, "disable nil")
check("culling is off again", world.state.Culling, "false nil")
check("the shader is off again", world.state.UseShader, "0 nil")

check("one depth texture so far", world.made, 1)
world.view = { 1024, 768, 100, 20 }
at(5)
check("a new size makes a new one", world.made .. " " .. world.size, "2 1024x768")
check("the view's place on the screen", world.draws[1].screen, "100 20 1024 768")

world.seen = function(x)
	return x > 400
end
check("only the stones in view", at(5), "8 72")
world.seen = nil

gadget:Shutdown()
check("the buffers are given back", world.deleted, 2)

world = { clip01 = true }
gadget = load(world)
gadget:Initialize()
at(5)
check("depth from 0 to 1", world.draws[1].depthScale, "1 0")

for _, broken in ipairs({ { badShader = true }, { noBuffers = true }, { oldOpenGL = true } }) do
	world = broken
	gadget = load(world)
	gadget:Initialize()
	check("a broken one says so", #world.logged, 1)
	check("and draws nothing", at(5), "")
end

if failures > 0 then
	os.exit(1)
end
print("all passed")
