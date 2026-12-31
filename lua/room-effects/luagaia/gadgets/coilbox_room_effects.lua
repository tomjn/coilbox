-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Draws what moves and glows on an indoor map: the field of an energy barrier, the plume of an
-- engine, the beam under a crystal core, the picture over a projection table and the steam of a
-- vent stack. It finds the pieces by the names of their features, so nothing lists them.
--
-- Every effect is a flat quad, and all of them are one draw call. Nothing here changes the game.
--
-- mapconfig/coilbox_rooms.lua may say two things:
--
--   height    the height of the floors. The bar of a door sinks when the door is no barrier, and
--             its field goes with it. Without this every bar has its field
--   energy    the colour of energy in the style of the map, { red, green, blue } from 0 to 1. It
--             is that of the flagship if left out

function gadget:GetInfo()
	return {
		name = "Coilbox room effects",
		desc = "Draws the energy barriers, engine plumes and holograms of an indoor map",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 3,
		enabled = true,
	}
end

if gadgetHandler:IsSyncedCode() then
	return false
end

local ROOMS = "mapconfig/coilbox_rooms.lua"
local FLAGSHIP = { 0.345, 0.949, 0.886 }

local BARRIER, PLUME, BEAM, HOLOGRAM, STEAM = 0, 1, 2, 3, 4
-- The line of light along the top of a barrier. A field across the view is seen from its edge, so
-- from above it is nothing for half of all doors. The line turns to the camera.
local RIM = 5
-- How wide its glow is, in elmos.
local RIM_WIDE = 16

-- The effect of each piece, by the name of its feature. The middle of the box that it fills is
-- counted from the feature: along the piece, up, and in front of it. They come from
-- src/lego/indoorPieces.json, and a test holds the two together through shared/room-effects.json.
--
--   size    along, up and across. A barrier is flat
--   foot    how much of a barrier is hidden by what it stands in
--   bar     whether it belongs to a door, and goes when that is no barrier
local PIECES = {
	cbi_door_96_bar = { kind = BARRIER, at = { 0, 29.5, -32 }, size = { 96, 55, 0 }, foot = 18, bar = true },
	cbi_door_192_bar = { kind = BARRIER, at = { 0, 29.5, -32 }, size = { 192, 55, 0 }, foot = 18, bar = true },
	cbi_door_320_bar = { kind = BARRIER, at = { 0, 28, -32 }, size = { 320, 56, 0 }, foot = 20, bar = true },
	cbi_edge_barrier = { kind = BARRIER, at = { 0, 22, -20 }, size = { 58, 30, 0 } },
	cbi_engine = { kind = PLUME, at = { 428, -54, 0 }, size = { 300, 84, 84 } },
	cbi_core = { kind = BEAM, at = { 136, -150, 0 }, size = { 30, 300, 30 } },
	cbi_holo_table = { kind = HOLOGRAM, at = { 0, 29.5, 0 }, size = { 44, 33, 44 } },
	cbi_metal_vent_stack = { kind = STEAM, at = { 0, 70, 0 }, size = { 22, 70, 22 } },
}

-- How far the bar of a door sinks, in elmos.
local BAR_DOWN = 26
-- With this many particles or fewer a player has chosen low settings, and gets the barriers alone.
local FEW_PARTICLES = 10000
-- How far from the camera an effect starts to fade, and where it is gone. A plume goes on to twice
-- that, because a ship is seen as a whole.
local FADES, GONE = 4000, 5000
-- Where the engine starts to fade features and where it lets go of them, if the settings say nothing.
local PIECE_FADES, PIECE_GONE = 4500, 6000

local VERTEX = [[
layout (location = 0) in vec2 corner;
layout (location = 1) in vec4 place; // The middle, and the kind.
layout (location = 2) in vec4 axis;  // The way it runs, and how strong it is.
layout (location = 3) in vec4 size;  // Across and along that way, a number of its own, the foot.
layout (location = 4) in vec4 piece; // Where the feature is.

uniform vec2 fades;
uniform vec2 pieceFades;

out vec2 at;   // From the middle, in elmos: across and along.
out vec3 world;
flat out vec4 box;
flat out vec3 middle;
flat out float strength;
flat out int kind;

void main() {
	kind = int(place.w + 0.5);
	middle = place.xyz;
	box = size;
	vec3 toEye = cameraViewInv[3].xyz - middle;
	float far = length(toEye);
	float reach = kind == PLUME ? 2.0 : 1.0;
	strength = axis.w * (1.0 - smoothstep(fades.x * reach, fades.y * reach, far));
	strength *= clamp((fogParams.y - far) * fogParams.w, 0.0, 1.0);
	// No effect without its piece: this is how the engine fades the feature, and what it measures.
	float away = distance(cameraViewInv[3].xyz, piece.xyz);
	strength *= 1.0 - clamp((away - pieceFades.x) / max(pieceFades.y - pieceFades.x, 0.01), 0.0, 1.0);

	at = (corner - 0.5) * size.xy;
	vec3 along = axis.xyz;
	vec3 across;
	if (kind == BARRIER) {
		across = axis.xyz;
		along = vec3(0.0, 1.0, 0.0);
	} else if (kind == HOLOGRAM) {
		// Large enough for the box from every side. The fragments look into it.
		at = (corner - 0.5) * 60.0;
		across = cameraViewInv[0].xyz;
		along = cameraViewInv[1].xyz;
	} else {
		if (kind == RIM) {
			// From far away it stays as wide as ten pixels.
			float pixel = 2.0 * far / (cameraProj[1][1] * viewGeometry.y);
			at.x = (corner.x - 0.5) * max(size.x, 10.0 * pixel);
		}
		// It turns to the camera, and goes when the camera looks along it.
		vec3 side = cross(along, toEye / far);
		float seen = length(side);
		across = seen > 0.001 ? side / seen : cameraViewInv[0].xyz;
		strength *= smoothstep(0.05, 0.4, seen);
	}
	world = middle + across * at.x + along * at.y;
	gl_Position = strength > 0.0 ? cameraViewProj * vec4(world, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
	NOT_CLIPPED
}
]]

local FRAGMENT = [[
uniform vec3 energy;

in vec2 at;
in vec3 world;
flat in vec4 box;
flat in vec3 middle;
flat in float strength;
flat in int kind;

out vec4 fragColor;

float chance(vec2 p) {
	vec3 q = fract(vec3(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}

float noise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(chance(i), chance(i + vec2(1.0, 0.0)), f.x),
		mix(chance(i + vec2(0.0, 1.0)), chance(i + vec2(1.0, 1.0)), f.x), f.y);
}

float bell(float x) {
	return exp(-x * x);
}

// Each gives a colour that is added, and how much it covers of what is behind it.
vec4 barrier(float now) {
	float up = at.y + 0.5 * box.y - box.w;
	float high = box.y - box.w;
	if (up < 0.0) {
		discard;
	}
	float down = high - up;
	float side = 0.5 * box.x - abs(at.x);
	float edge = 0.6 * exp(-up / 2.2) + 0.7 * exp(-down / 2.4) + 0.5 * exp(-side / 2.0);
	// Brighter towards the two edges that it hangs between.
	float hang = pow(abs(2.0 * up / high - 1.0), 3.0);
	// Bands 16 apart that drift up by 10 in a second, bent by a slow unrest. They are as much darker
	// as they are brighter, so that the field as a whole stays the same.
	float unrest = noise(vec2(at.x * 0.03 + box.z, up * 0.02 - now * 0.2));
	float bands = sin(6.2832 * (up / 16.0 - now * 0.625 + unrest * 0.9));
	float fill = 0.145 + 0.2 * hang + (0.07 + 0.05 * unrest) * bands;
	vec3 light = energy * fill + mix(energy, vec3(1.0), 0.35) * edge;
	// It covers little, so that a red unit behind it stays red.
	return vec4(light, 0.1 + 0.15 * hang + 0.45 * min(edge, 1.0));
}

vec4 rim() {
	float pixel = length(vec2(dFdx(at.x), dFdy(at.x)));
	float ends = smoothstep(0.0, 3.0, 0.5 * box.y - abs(at.y));
	float line = bell(at.x / max(1.7, 1.2 * pixel));
	float glow = bell(at.x / max(4.5, 2.8 * pixel));
	vec3 light = mix(energy, vec3(1.0), 0.4) * line + energy * glow * 0.45;
	return vec4(light, 0.6 * line + 0.2 * glow) * ends;
}

vec4 plume(float now) {
	float gone = at.y / box.y + 0.5;
	float off = at.x / (0.5 * box.x);
	float wide = mix(0.66, 0.3, gone);
	// Streaks that run outwards at 80 in a second. At the nozzle, where all is bright, they are weak,
	// or it would flicker.
	float streaks = 0.7 * noise(vec2(off * 3.5 + box.z, at.y * 0.018 - now * 1.44))
		+ 0.3 * noise(vec2(off * 7.0 - box.z, at.y * 0.032 - now * 2.56));
	float body = bell(off / wide) * pow(1.0 - gone, 1.4);
	float core = bell(off / (wide * 0.42)) * pow(1.0 - gone, 2.6);
	float sides = smoothstep(1.0, 0.7, abs(off)) * smoothstep(0.0, 0.03, gone);
	float shift = 1.0 + mix(0.7, 2.6, smoothstep(0.05, 0.6, gone)) * (streaks - 0.43);
	vec3 light = energy * body * 0.7 * max(shift, 0.0) + mix(energy, vec3(1.0), 0.6) * core * 0.75 * mix(1.0, shift, 0.2);
	return vec4(light * sides, 0.0);
}

vec4 beam(float now) {
	float off = at.x / (0.5 * box.x);
	float down = 0.5 - at.y / box.y;
	// Thicker and thinner places that run down the shaft, 60 in a second.
	float stream = noise(vec2(off * 1.5 + box.z, at.y * 0.04 + now * 2.4)) - 0.5;
	float ends = smoothstep(0.0, 0.05, down) * smoothstep(1.0, 0.45, down);
	float light = (0.28 * bell(off / 0.5) + 0.35 * bell(off / 0.17)) * (1.0 + 1.7 * stream);
	return vec4(mix(energy, vec3(1.0), 0.25) * light * ends * smoothstep(1.0, 0.8, abs(off)), 0.0);
}

const float GLOBE = 11.0;

// The lines of a globe that turns, at a place on it.
float lines(vec3 on, float now, float pixel) {
	float turn = atan(on.x, on.z) + now * 0.35;
	float wide = max(0.35, pixel * 0.6);
	float flatness = sqrt(max(0.0, 1.0 - on.y * on.y));
	float east = abs(fract(turn * 8.0 / 6.2832) - 0.5) * 6.2832 / 8.0 * GLOBE * flatness;
	float north = abs(fract(asin(clamp(on.y, -1.0, 1.0)) * 6.0 / 3.1416) - 0.5) * 3.1416 / 6.0 * GLOBE;
	return (bell(east / wide) * smoothstep(0.1, 0.4, flatness) + bell(north / wide)) * min(1.0, 0.35 / wide);
}

vec4 hologram(float now) {
	vec3 eye = cameraViewInv[3].xyz;
	vec3 way = normalize(world - eye);
	float pixel = length(dFdx(at));
	float below = 0.5 * box.y;
	// The globe, which hangs in the upper half.
	vec3 from = eye - (middle + vec3(0.0, 4.0, 0.0));
	float b = dot(from, way);
	float c = dot(from, from) - GLOBE * GLOBE;
	float d = b * b - c;
	float light = 0.0;
	if (d > 0.0) {
		float s = sqrt(d);
		light += 0.55 * lines((from + way * (-b - s)) / GLOBE, now, pixel);
		light += 0.25 * lines((from + way * (-b + s)) / GLOBE, now, pixel);
		light += 0.1;
	}
	// The light from the table under it, a cone that opens upwards.
	vec3 near = eye - middle;
	float start = -dot(near, way) - 28.0;
	float mist = 0.0;
	for (int n = 0; n < 8; n++) {
		vec3 p = near + way * (start + 7.0 * (float(n) + 0.5));
		float up = (p.y + below) / box.y;
		float broad = mix(0.18, 0.5, up) * box.x;
		mist += step(0.0, up) * (1.0 - smoothstep(0.5 * broad, broad, length(p.xz))) * max(0.0, 1.0 - up);
	}
	light += mist * 0.05;
	return vec4(energy * light, 0.0);
}

vec4 steam(float now) {
	float up = at.y / box.y + 0.5;
	float wide = mix(0.4, 0.95, up);
	float lean = 0.25 * (noise(vec2(up * 1.6 - now * 0.3, box.z)) - 0.5) * up;
	float off = at.x / (0.5 * box.x) - lean;
	float puffs = noise(vec2(at.x * 0.13 + box.z, at.y * 0.09 - now * 1.9));
	puffs = 0.65 * puffs + 0.35 * noise(vec2(at.x * 0.31, at.y * 0.19 - now * 4.0 + box.z));
	float thick = bell(off / (0.6 * wide)) * smoothstep(0.0, 0.08, up) * pow(1.0 - up, 1.2);
	float covers = clamp(thick * smoothstep(0.28, 0.66, puffs), 0.0, 1.0) * smoothstep(1.0, 0.75, abs(off));
	// As bright as the day, so that it does not glow at night.
	vec3 day = clamp(sunAmbientModel.rgb + 0.5 * sunDiffuseModel.rgb, 0.0, 1.0);
	return vec4(day * 0.85 * covers, covers);
}

void main() {
	float now = timeInfo.z;
	vec4 made = kind == BARRIER ? barrier(now)
		: kind == RIM ? rim()
		: kind == PLUME ? plume(now)
		: kind == BEAM ? beam(now)
		: kind == HOLOGRAM ? hologram(now)
		: steam(now);
	fragColor = made * strength;
}
]]

-- What both halves of the shader need to know.
local KINDS = ("const int BARRIER = %d;\nconst int PLUME = %d;\nconst int BEAM = %d;\nconst int HOLOGRAM = %d;\nconst int RIM = %d;\n"):format(
	BARRIER,
	PLUME,
	BEAM,
	HOLOGRAM,
	RIM
)

local QUAD = { 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1 }

local works = false
local rooms = {}
local shader, corners
local loc = {}
-- The buffer of the effects, what draws it, how many fit and how many are in it.
local places, quad
local room, count = 0, 0
-- The effects by the number of their feature, and those of the doors among them.
--   piece          its row of PIECES
--   level          how strong it is, from 0 to 1
--   x, y, z        the middle of its box, once `isPlaced`
--   ax, ay, az     the way it runs
--   px, py, pz     where its feature is
local effects, bars = {}, {}
-- Whether the buffer is to be written again.
local isOld = false
local onlyBarriers = false
local pieceFades, pieceGone = PIECE_FADES, PIECE_GONE
-- Whether the game's handler says which pass it draws. The engine's own handler does not.
local knowsPass = false

local function giveUp(why)
	Spring.Log(gadget:GetInfo().name, LOG.WARNING, "The energy of the rooms will not show: " .. why)
	works = false
end

local function makeShader(engine)
	local header = "#version 420\n" .. engine .. "\n" .. KINDS
	shader = gl.CreateShader({
		-- The engine clips what it draws here by the water, and wants a distance from everybody.
		vertex = header .. "#define NOT_CLIPPED gl_ClipDistance[0] = 1.0;\nout float gl_ClipDistance[1];\n" .. VERTEX,
		fragment = header .. FRAGMENT,
	})
	if not shader then
		return false
	end
	for _, name in ipairs({ "fades", "pieceFades", "energy" }) do
		loc[name] = gl.GetUniformLocation(shader, name)
	end
	return true
end

local function dropPlaces()
	if quad then
		quad:Delete()
	end
	if places then
		places:Delete()
	end
	quad, places = nil, nil
end

-- A buffer for `wanted` effects or more. One cannot grow, so it is made anew.
local function makePlaces(wanted)
	dropPlaces()
	room = math.max(64, wanted * 2)
	places = gl.GetVBO(GL.ARRAY_BUFFER, true)
	quad = gl.GetVAO()
	if not places or not quad then
		return false
	end
	places:Define(room, {
		{ id = 1, name = "place", size = 4 },
		{ id = 2, name = "axis", size = 4 },
		{ id = 3, name = "size", size = 4 },
		{ id = 4, name = "piece", size = 4 },
	})
	quad:AttachVertexBuffer(corners)
	quad:AttachInstanceBuffer(places)
	return true
end

local function makeCorners()
	corners = gl.GetVBO(GL.ARRAY_BUFFER, false)
	if not corners then
		return false
	end
	corners:Define(6, { { id = 0, name = "corner", size = 2 } })
	corners:Upload(QUAD)
	return makePlaces(0)
end

local function readSettings()
	local few = Spring.GetConfigInt("MaxParticles", FEW_PARTICLES) <= FEW_PARTICLES
	if few ~= onlyBarriers then
		onlyBarriers, isOld = few, true
	end
	pieceGone = Spring.GetConfigFloat("FeatureDrawDistance", PIECE_GONE)
	pieceFades = math.min(Spring.GetConfigFloat("FeatureFadeDistance", PIECE_FADES), pieceGone)
end

-- How far up the bar of a door is, from 0 to 1.
local function levelOf(featureID)
	local _, y = Spring.GetFeaturePosition(featureID)
	if not y or not rooms.height then
		return 1
	end
	return math.max(0, math.min(1, 1 + (y - rooms.height) / BAR_DOWN))
end

local function readBars()
	for featureID, effect in pairs(bars) do
		local level = levelOf(featureID)
		if level ~= effect.level then
			effect.level, isOld = level, true
		end
	end
end

-- Finds where an effect is in the world. False when the feature is gone.
local function put(featureID, effect)
	local x, y, z = Spring.GetFeaturePosition(featureID)
	local fx, _, fz = Spring.GetFeatureDirection(featureID)
	if not x or not fx then
		return false
	end
	local at, piece = effect.piece.at, effect.piece
	effect.px, effect.py, effect.pz = x, y, z
	-- The bar of a door sinks, and the field stays where it is.
	if piece.bar and rooms.height then
		y = rooms.height
	end
	-- What is along the piece is to the left of its front, as the engine turns a model.
	effect.x = x + fz * at[1] + fx * at[3]
	effect.y = y + at[2]
	effect.z = z - fx * at[1] + fz * at[3]
	if piece.kind == BARRIER or piece.kind == PLUME then
		effect.ax, effect.ay, effect.az = fz, 0, -fx
	else
		effect.ax, effect.ay, effect.az = 0, 1, 0
	end
	effect.isPlaced = true
	return true
end

-- Writes the buffer. False when there is none for that many.
local function write()
	isOld = false
	local data = {}
	count = 0
	local function add(effect, y, kind, across, along, foot)
		local n = count * 16
		data[n + 1], data[n + 2], data[n + 3], data[n + 4] = effect.x, y, effect.z, kind
		data[n + 5], data[n + 6], data[n + 7], data[n + 8] = effect.ax, effect.ay, effect.az, effect.level
		-- The number is by its place, so that two beside each other do not move as one.
		data[n + 9], data[n + 10], data[n + 11] = across, along, (effect.x * 0.013 + effect.z * 0.029) % 1 * 17
		data[n + 12] = foot
		data[n + 13], data[n + 14], data[n + 15], data[n + 16] = effect.px, effect.py, effect.pz, 1
		count = count + 1
	end
	for featureID, effect in pairs(effects) do
		local piece, size = effect.piece, effect.piece.size
		local isBarrier = piece.kind == BARRIER
		if effect.level > 0 and (isBarrier or not onlyBarriers) and (effect.isPlaced or put(featureID, effect)) then
			if isBarrier then
				add(effect, effect.y, BARRIER, size[1], size[2], piece.foot or 0)
				add(effect, effect.y + size[2] / 2, RIM, RIM_WIDE, size[1], 0)
			else
				add(effect, effect.y, piece.kind, size[3], piece.kind == PLUME and size[1] or size[2], 0)
			end
		end
	end
	if count > room and not makePlaces(count) then
		return false
	end
	if count > 0 then
		places:Upload(data, -1, 0, 1, count * 16)
	end
	return true
end

local function isAnyInView()
	for _, effect in pairs(effects) do
		if effect.isPlaced and effect.level > 0 then
			local size = effect.piece.size
			if Spring.IsSphereInView(effect.x, effect.y, effect.z, math.max(size[1], size[2]) / 2 + 30) then
				return true
			end
		end
	end
	return false
end

local function draw()
	if not works then
		return false
	end
	if isOld and not write() then
		giveUp("there is no vertex buffer")
		return false
	end
	if count == 0 or not isAnyInView() then
		return false
	end
	gl.DepthTest(true)
	gl.DepthMask(false)
	gl.Culling(false)
	-- As the engine blends its particles.
	gl.Blending(GL.ONE, GL.ONE_MINUS_SRC_ALPHA)
	gl.UseShader(shader)
	gl.Uniform(loc.fades, FADES, GONE)
	gl.Uniform(loc.pieceFades, pieceFades, pieceGone)
	local energy = rooms.energy or FLAGSHIP
	gl.Uniform(loc.energy, energy[1], energy[2], energy[3])
	quad:DrawArrays(GL.TRIANGLES, 6, 0, count)
	gl.UseShader(0)
	return true
end

function gadget:FeatureCreated(featureID)
	local def = FeatureDefs[Spring.GetFeatureDefID(featureID) or -1]
	local piece = def and PIECES[(def.name:lower():gsub("_slanted$", ""))]
	if piece then
		local effect = { piece = piece, level = piece.bar and levelOf(featureID) or 1 }
		effects[featureID], isOld = effect, true
		if piece.bar then
			bars[featureID] = effect
		end
	end
end

function gadget:FeatureDestroyed(featureID)
	if effects[featureID] then
		effects[featureID], bars[featureID], isOld = nil, nil, true
	end
end

function gadget:Initialize()
	if VFS.FileExists(ROOMS, VFS.MAP) then
		rooms = VFS.Include(ROOMS, {}, VFS.MAP)
	end
	-- The matrices of the camera, and then the time, the fog and the sun. Without OpenGL 4 the engine
	-- has none to give.
	local ask = gl.GetEngineUniformBufferDef
	local matrices, values = ask and ask(0), ask and ask(1)
	if not (matrices and values and gl.CreateShader and gl.GetVBO and gl.GetVAO) then
		return giveUp("it needs OpenGL 4")
	elseif not makeShader(matrices .. "\n" .. values) then
		return giveUp("the shader did not compile: " .. tostring(gl.GetShaderLog()))
	elseif not makeCorners() then
		return giveUp("there is no vertex buffer")
	end
	works = true
	readSettings()
	for _, featureID in ipairs(Spring.GetAllFeatures()) do
		gadget:FeatureCreated(featureID)
	end
end

function gadget:GameFrame(frame)
	readBars()
	if frame % 30 == 0 then
		readSettings()
	end
end

-- Under smoke and explosions, if the game's handler says which pass this is. The engine calls it for
-- reflections in water too, and there the camera is another one.
function gadget:DrawWorldPreParticles(above, _, reflects, refracts)
	if above == nil then
		return
	end
	knowsPass = true
	if above and not reflects and not refracts then
		-- The engine wants depth and blending for its particles just as this leaves them.
		draw()
	end
end

-- Otherwise after them, once a frame.
function gadget:DrawWorld()
	if not knowsPass and draw() then
		gl.Blending(GL.SRC_ALPHA, GL.ONE_MINUS_SRC_ALPHA)
		gl.DepthTest(false)
	end
end

function gadget:Shutdown()
	if shader then
		gl.DeleteShader(shader)
	end
	dropPlaces()
	if corners then
		corners:Delete()
	end
end

-- For the tests.
gadget.internals = { effects = effects, PIECES = PIECES }
