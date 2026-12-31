-- The gadget that draws the moving energy of indoor maps, run against stub engine and drawing calls.
-- What the shader draws is in the pictures of scripts/indoor-kit, and in an engine.

local root = (arg[0]:match("^(.*)/room%-effects/tests/[^/]+$") or "../..")
local GADGET = root .. "/room-effects/luagaia/gadgets/coilbox_room_effects.lua"

local failures, checks = 0, 0
local function check(what, got, want)
	checks = checks + 1
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

-- The places that TypeScript has too, as Lua reads them.
local function places()
	local file = assert(io.open(root .. "/../shared/room-effects.json", "r"))
	local text = file:read("*a"):gsub('"(%w+)":', "%1 ="):gsub("%[", "{"):gsub("%]", "}")
	file:close()
	return assert(loadstring("return " .. text))()
end

local FLOOR = 400

-- Loads the gadget. `world` is what the stubs read, and they write in it:
--   features    { name =, x =, y =, z =, turn = } by id
--   rooms       what the file of rooms gives, or nil for a map without one
--   particles   the player's MaxParticles
--   fadesAt, goneAt   the player's FeatureFadeDistance and FeatureDrawDistance
--   synced, oldOpenGL, badShader, noBuffers, unseen
local function load(world)
	world.features = world.features or {}
	world.draws, world.logged, world.uploads, world.made = {}, {}, 0, 0
	local state = {}
	world.state = state
	local FeatureDefs, ids = {}, {}
	local function defOf(name)
		if not ids[name] then
			ids[name] = #FeatureDefs + 1
			FeatureDefs[ids[name]] = { name = name }
		end
		return ids[name]
	end
	local function set(name)
		return function(...)
			state[name] = table.concat({ tostring((...)), tostring((select(2, ...))) }, " ")
		end
	end
	local function newBuffer()
		world.made = world.made + 1
		world.alive = (world.alive or 0) + 1
		local buffer = {}
		function buffer:Define(count)
			assert(not self.count and count > 0, "a buffer is defined once")
			self.count = count
		end
		function buffer:Upload(data, _, offset, first, last)
			if first then
				assert(offset == 0 and first == 1 and last <= self.count * 16 and #data >= last, "what is uploaded fits")
				world.uploads, world.data, world.count = world.uploads + 1, data, last / 16
			end
		end
		function buffer:Delete()
			assert(not self.deleted, "a buffer is deleted once")
			self.deleted, world.alive = true, world.alive - 1
		end
		return buffer
	end
	local env = setmetatable({
		gadget = {},
		FeatureDefs = FeatureDefs,
		GL = setmetatable({}, {
			__index = function(_, name)
				return name
			end,
		}),
		LOG = { WARNING = 1 },
		VFS = {
			MAP = "m",
			FileExists = function()
				return world.rooms ~= nil
			end,
			Include = function()
				return world.rooms
			end,
		},
		gadgetHandler = {
			IsSyncedCode = function()
				return world.synced or false
			end,
		},
		gl = {
			-- Two buffers, as UniformConstants.h has them. Only what the shader may use is in here.
			GetEngineUniformBufferDef = function(n)
				return not world.oldOpenGL and ({
					[0] = "mat4 cameraProj; mat4 cameraViewProj; mat4 cameraViewInv;",
					"vec4 timeInfo; vec4 viewGeometry; vec4 fogParams; vec4 sunAmbientModel; vec4 sunDiffuseModel;",
				})[n] or nil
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
				return not world.noBuffers and newBuffer() or nil
			end,
			GetVAO = function()
				world.alive = (world.alive or 0) + 1
				return {
					AttachVertexBuffer = function() end,
					AttachInstanceBuffer = function() end,
					Delete = function()
						world.alive = world.alive - 1
					end,
					DrawArrays = function(_, _, corners, first, count)
						assert(corners == 6 and first == 0 and count == world.count)
						world.draws[#world.draws + 1] = { count = count, blend = state.Blending, mask = state.DepthMask, test = state.DepthTest }
					end,
				}
			end,
			Uniform = function(name, ...)
				world[name] = table.concat({ ... }, " ")
			end,
			DeleteShader = function()
				world.shaderGone = true
			end,
			UseShader = set("UseShader"),
			DepthTest = set("DepthTest"),
			DepthMask = set("DepthMask"),
			Culling = set("Culling"),
			Blending = set("Blending"),
		},
		Spring = {
			GetConfigInt = function(_, other)
				return world.particles or other + 1
			end,
			GetConfigFloat = function(name, other)
				return ({ FeatureFadeDistance = world.fadesAt, FeatureDrawDistance = world.goneAt })[name] or other
			end,
			GetAllFeatures = function()
				local all = {}
				for id in pairs(world.features) do
					all[#all + 1] = id
				end
				table.sort(all)
				return all
			end,
			GetFeatureDefID = function(id)
				return world.features[id] and defOf(world.features[id].name)
			end,
			GetFeaturePosition = function(id)
				local f = world.features[id]
				if f then
					return f.x, f.y or FLOOR, f.z
				end
			end,
			GetFeatureDirection = function(id)
				local f = world.features[id]
				if f then
					local a = math.rad(f.turn or 0)
					return math.sin(a), 0, math.cos(a)
				end
			end,
			IsSphereInView = function()
				return not world.unseen
			end,
			Log = function(_, _, text)
				world.logged[#world.logged + 1] = text
			end,
		},
	}, { __index = _G })
	local chunk = assert(loadfile(GADGET))
	setfenv(chunk, env)
	world.answer = chunk()
	local gadget = env.gadget
	if world.synced then
		return gadget
	end
	gadget:Initialize()
	function world.add(id, feature)
		world.features[id] = feature
		gadget:FeatureCreated(id)
	end
	function world.remove(id)
		gadget:FeatureDestroyed(id)
		world.features[id] = nil
	end
	-- A frame of the match, and a picture of it. Gives how many effects are drawn, where a barrier
	-- and the line along its top are one.
	function world.step(frame)
		gadget:GameFrame(frame or 1)
		world.draws = {}
		gadget:DrawWorldPreParticles()
		gadget:DrawWorld()
		assert(#world.draws <= 1, "all in one call")
		local all, lines = world.draws[1] and world.draws[1].count or 0, 0
		for n = 1, all do
			if world.data[n * 16 - 12] == 5 then
				lines = lines + 1
				-- It is along the top of the field before it.
				local at = n * 16 - 16
				assert(world.data[at - 12] == 0 and world.data[at + 2] == world.data[at - 14] + world.data[at - 6] / 2)
				assert(world.data[at + 10] == world.data[at - 7] and world.data[at + 8] == world.data[at - 8])
			end
		end
		return all - lines
	end
	return gadget
end

check("nothing runs synced", (function()
	local world = { synced = true }
	load(world)
	return world.answer
end)(), false)

-- Where the effects are ---------------------------------------------------------

local KINDS = { barrier = 0, plume = 1, beam = 2, hologram = 3, steam = 4 }
do
	local all, seen = places(), {}
	check("eight pieces at eight turns", #all, 64)
	for _, one in ipairs(all) do
		local world = { rooms = { height = FLOOR }, features = { { name = one.feature, x = one.x, z = one.z, turn = one.turn } } }
		load(world)
		local name = one.feature .. " at " .. one.turn
		check(name .. ": it has one effect", world.step(), 1)
		local d = world.data or {}
		local off = math.max(math.abs(d[1] - one.middle[1]), math.abs(d[2] - FLOOR - one.middle[2]), math.abs(d[3] - one.middle[3]))
		check(name .. ": in its place", off < 0.02, true)
		check(name .. ": of its kind", d[4], KINDS[one.effect])
		local a, flat = math.rad(one.turn), one.effect == "barrier" or one.effect == "plume"
		local ax, ay, az = flat and math.cos(a) or 0, flat and 0 or 1, flat and -math.sin(a) or 0
		check(name .. ": the way it runs", math.abs(d[5] - ax) + math.abs(d[6] - ay) + math.abs(d[7] - az) < 1e-6, true)
		local size = one.size
		local across = one.effect == "barrier" and size[1] or size[3]
		local along = one.effect == "plume" and size[1] or size[2]
		check(name .. ": as large as it is", d[9] .. " " .. d[10], across .. " " .. along)
		check(name .. ": at full strength", d[8], 1)
		check(name .. ": it knows where its feature is", d[13] .. " " .. d[14] .. " " .. d[15], one.x .. " " .. FLOOR .. " " .. one.z)
		seen[one.feature:gsub("_slanted$", "")] = true
	end
	-- One that is in the gadget alone would never be tested.
	for name in pairs(load({}).internals.PIECES) do
		check(name .. ": the file has it", seen[name], true)
	end
end

-- The field of a door -------------------------------------------------------------

local function door(y)
	return { name = "cbi_door_96_bar", x = 512, y = y, z = 512 }
end
do
	local bar = door(FLOOR)
	local world = { rooms = { height = FLOOR }, features = { bar } }
	load(world)
	check("a barrier has its field", world.step(), 1)
	local uploads = world.uploads
	world.step(2)
	check("at rest nothing is written again", world.uploads, uploads)
	-- It opens, by 2 a frame.
	local levels, sank = {}, true
	for n = 1, 13 do
		bar.y = FLOOR - 2 * n
		local count = world.step(n)
		levels[n] = count == 1 and world.data[8] or 0
		sank = sank and (count == 0 or world.data[2] == FLOOR + 29.5)
	end
	check("it goes with the first frame", levels[1] < 1, true)
	check("half way it is half as strong", math.abs(levels[7] - (1 - 14 / 26)) < 1e-6, true)
	check("it is gone when the bar is down", levels[13], 0)
	check("and does not sink with it", sank, true)
	for n = 1, 20 do
		check("an open or a shut door has none", world.step(100 + n), 0)
	end
	bar.y = FLOOR - 13
	world.step(200)
	check("it comes back with the bar", math.abs(world.data[8] - 0.5) < 1e-6, true)
	bar.y = FLOOR
	check("a barrier again", world.step(201) .. " " .. world.data[8], "1 1")

	-- The door gadget is there before this one starts, and has sunk the bar.
	world = { rooms = { height = FLOOR }, features = { door(FLOOR - 26), door(FLOOR) } }
	load(world)
	check("of two doors at the start one is a barrier", world.step(), 1)

	-- On a map that has no gadget for doors the bar never moves.
	world = { rooms = { height = FLOOR }, features = { door() } }
	load(world)
	check("a barrier that nothing moves keeps its field", world.step(500), 1)
	world = { features = { door(FLOOR - 26) } }
	load(world)
	check("without a file of rooms too", world.step(), 1)
	check("and where its feature is", world.data[2], FLOOR - 26 + 29.5)
end

-- Pieces that come and go ------------------------------------------------------------

do
	local world = { rooms = { height = FLOOR }, features = {
		{ name = "cbi_edge_barrier", x = 100, z = 100 },
		{ name = "cbi_engine", x = 900, z = 100 },
		{ name = "cbi_wall_bay", x = 300, z = 100 },
		{ name = "CBI_Holo_Table_Slanted", x = 300, z = 300, turn = 45 },
	} }
	local gadget = load(world)
	check("each piece with an effect, in any case", world.step(), 3)
	-- The keeper puts one that a game deleted back as another feature.
	world.remove(1)
	world.add(9, { name = "cbi_edge_barrier", x = 100, z = 100 })
	check("one that is deleted and put back has one", world.step(), 3)
	world.remove(9)
	check("one that is gone has none", world.step(), 2)
	world.remove(3)
	check("another piece makes no difference", world.step(), 2)

	world.unseen = true
	check("nothing in view, nothing drawn", world.step(), 0)
	world.unseen = nil

	local made = world.made
	for id = 100, 300 do
		world.add(id, { name = "cbi_edge_barrier", x = id * 64, z = 0 })
	end
	check("more than fit at first", world.step(), 203)
	check("for one new buffer", world.made, made + 1)
	for id = 100, 300 do
		world.remove(id)
	end
	check("and back", world.step(), 2)
	world.remove(2)
	world.remove(4)
	check("none left", world.step(), 0)
	gadget:Shutdown()
	check("all buffers are given back", world.alive, 0)
	check("and the shader", world.shaderGone, true)
end

-- Settings ---------------------------------------------------------------------------

do
	local world = { rooms = { height = FLOOR }, particles = 10000, features = {
		{ name = "cbi_edge_barrier", x = 100, z = 100 },
		{ name = "cbi_engine", x = 900, z = 100 },
		{ name = "cbi_core", x = 900, z = 900 },
	} }
	load(world)
	check("with few particles there are barriers alone", world.step(), 1)
	check("and that is one", world.data[4], 0)
	world.particles = 10001
	check("a setting is looked at once a second", world.step(31), 1)
	check("and then holds", world.step(60), 3)
	check("the colour of the flagship if the map names none", world.energy, "0.345 0.949 0.886")
	world.rooms.energy = { 0.5, 0.25, 1 }
	world.step()
	check("and that of the map", world.energy, "0.5 0.25 1")
end

-- The engine lets go of a feature far from the camera, and its effect goes with it.
do
	local world = { rooms = { height = FLOOR }, features = { { name = "cbi_engine", x = 900, z = 100 } } }
	load(world)
	world.step()
	check("features fade as the engine does by itself", world.pieceFades, "4500 6000")
	world.fadesAt, world.goneAt = 3000, 150000
	world.step(31)
	check("not at once with another setting", world.pieceFades, "4500 6000")
	world.step(60)
	check("but within a second", world.pieceFades, "3000 150000")
	world.goneAt = 2500
	world.step(90)
	check("none fades after it is gone", world.pieceFades, "2500 2500")
	check("the shader fades by that", world.shader.vertex:find("(away - pieceFades.x)", 1, true) ~= nil, true)
end

-- When it draws ------------------------------------------------------------------------

do
	local world = { rooms = { height = FLOOR }, features = { door() } }
	local gadget = load(world)
	gadget:DrawWorldPreParticles()
	check("a handler that says nothing of the pass: not yet", #world.draws, 0)
	gadget:DrawWorld()
	check("but after the particles", #world.draws, 1)
	check("it adds light and covers", world.draws[1].blend, "ONE ONE_MINUS_SRC_ALPHA")
	check("behind what is nearer", world.draws[1].test, "true nil")
	check("and hides nothing itself", world.draws[1].mask, "false nil")
	check("blending is as it was", world.state.Blending, "SRC_ALPHA ONE_MINUS_SRC_ALPHA")
	check("and so is depth", world.state.DepthTest, "false nil")
	check("and no shader is left on", world.state.UseShader, "0 nil")

	world = { rooms = { height = FLOOR }, features = { door() } }
	gadget = load(world)
	gadget:DrawWorldPreParticles(true, false, true, false)
	gadget:DrawWorldPreParticles(false, true, false, true)
	gadget:DrawWorldPreParticles(false, true, false, false)
	check("not in reflections, nor under water", #world.draws, 0)
	gadget:DrawWorldPreParticles(true, false, false, false)
	gadget:DrawWorld()
	check("once a frame", #world.draws, 1)
	check("the particles get the blending that they had", world.state.Blending, "ONE ONE_MINUS_SRC_ALPHA")
	gadget:DrawWorldPreParticles(true, true, false, false)
	gadget:DrawWorld()
	check("and once where no water shows", #world.draws, 2)
end

for name, broken in pairs({ shader = { badShader = true }, buffer = { noBuffers = true }, engine = { oldOpenGL = true } }) do
	broken.features = { door() }
	load(broken)
	check("without a " .. name .. ": one line in the log", #broken.logged, 1)
	check("without a " .. name .. ": nothing is drawn", broken.step(), 0)
	check("without a " .. name .. ": and nothing more is said", #broken.logged, 1)
end

do
	local world = {}
	load(world)
	local text = world.shader.vertex
	check("the vertices give the engine a distance to clip by", text:find("NOT_CLIPPED", 1, true) ~= nil and text:find("gl_ClipDistance[0] = 1.0", 1, true) ~= nil, true)
	-- What the shader reads of the engine's is declared in both halves.
	for _, half in pairs({ world.shader.vertex, world.shader.fragment }) do
		for name in half:gmatch("[%a]+") do
			if name:find("^camera%u") or name:find("^sun%u") or name == "timeInfo" or name == "fogParams" or name == "viewGeometry" then
				check("the engine gives " .. name, half:find("[t%d]4? ?" .. name .. ";") ~= nil, true)
			end
		end
	end
	check("a map without any piece draws nothing", world.step(), 0)
end

if failures > 0 then
	print(("%d of %d checks failed"):format(failures, checks))
	os.exit(1)
end
print(("all passed, %d checks"):format(checks))
