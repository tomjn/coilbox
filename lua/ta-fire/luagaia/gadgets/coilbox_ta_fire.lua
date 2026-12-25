-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Draws the fire of a burning tree or plant from Total Annihilation, which the
-- engine gives no picture. mapconfig/coilbox_ta_fire.lua says where each of TA's
-- pictures of it is in the texture. They face the camera, and stand on the
-- ground the way TA's own do when seen from TA's angle. Puffs of TA's smoke start
-- all over what burns.

function gadget:GetInfo()
	return {
		name = "Coilbox TA fire",
		desc = "Draws the fire of Total Annihilation's trees and plants",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 2,
		enabled = true,
	}
end

if gadgetHandler:IsSyncedCode() then
	return false
end

local CONFIG = "mapconfig/coilbox_ta_fire.lua"

local VERTEX = [[
layout (location = 0) in vec2 corner;

uniform vec3 foot;
uniform vec4 picture; // From the foot, in TA's pixels: left, top, width, height.
uniform vec4 onSheet;
uniform float rise;
uniform vec2 sheetSize;

out vec2 uv;

// What a pixel up TA's screen is from TA's own angle, for one across.
const float SEEN = 0.894;

void main() {
	vec3 right = cameraViewInv[0].xyz;
	vec3 up = cameraViewInv[1].xyz;
	vec3 back = cameraViewInv[2].xyz;
	float x = picture.x + corner.x * picture.z;
	float y = picture.y - corner.y * picture.w;
	vec3 at = foot + right * x + up * (y * max(SEEN, rise * up.y));
	gl_Position = cameraViewProj * vec4(at, 1.0);
	// As deep as the near side of the tree, which stands up and would hide it otherwise.
	vec3 stands = foot + vec3(0.0, rise * max(y, 0.0), 0.0) + right * x;
	vec4 near = cameraViewProj * vec4(stands + back * (0.5 * picture.z + 8.0), 1.0);
	gl_Position.z = near.z / near.w * gl_Position.w;
	uv = (onSheet.xy + corner * onSheet.zw) / sheetSize;
}
]]

local FRAGMENT = [[
uniform sampler2D sheet;

in vec2 uv;
out vec4 fragColor;

void main() {
	fragColor = texture(sheet, uv);
	if (fragColor.a < 0.5) {
		discard;
	}
	fragColor = vec4(fragColor.rgb / fragColor.a, 1.0);
}
]]

-- TA starts a puff on all that burns once in so many ticks.
local EVERY = 3
-- What the wind here moves a puff by in a tick. An import divides TA's wind by 200,
-- and TA divides it by 4096 for its smoke.
local DRIFT = 200 / 4096
-- The most puffs at once. Beyond that the oldest go first.
local ROOM = 16384
-- For how many ticks a puff can last.
local lasts

-- PICTURES is the number of pictures of a puff, and each is in onSheet and edges.
local SMOKE_VERTEX = [[
layout (location = 0) in vec2 corner;
layout (location = 1) in vec4 start; // The foot of what burns, and the tick it starts.
layout (location = 2) in vec4 place; // From the foot in TA's pixels, and the wind so far.

uniform float now;
uniform vec2 wind;
uniform float reach;
uniform vec2 sheetSize;

out vec2 uv;

// What a pixel up TA's screen is from TA's own angle, for one across.
const float SEEN = 0.894;
// How tall what stands up is for each of TA's pixels, and how many a puff rises in a tick.
const float TALL = 2.0;
const float RISES = 0.25;

float chance(float n) {
	return fract(sin(n * 12.9898 + place.x * 78.233 + place.y * 37.719) * 43758.5453);
}

void main() {
	float age = now - start.w;
	// The first picture shows for 6 ticks and each other for 3 to 5. No puff plays them
	// all. It stops after 2 at least, and with 2 to go at most.
	int count = 2 + int(chance(-1.0) * float(PICTURES - 3));
	int n = 0;
	for (float left = age - 6.0; n < count && left >= 0.0; n++) {
		left -= 3.0 + floor(chance(float(n)) * 3.0);
	}
	if (age < 0.0 || n == count || distance(start.xyz, cameraViewInv[3].xyz) > reach) {
		gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
		uv = vec2(0.0);
		return;
	}
	vec3 right = cameraViewInv[0].xyz;
	vec3 up = cameraViewInv[1].xyz;
	vec3 back = cameraViewInv[2].xyz;
	vec2 blown = wind - place.zw;
	vec3 foot = start.xyz + vec3(blown.x, 0.0, blown.y);
	float high = place.y + RISES * age;
	float x = edges[n].x + corner.x * onSheet[n].z;
	float y = edges[n].y - corner.y * onSheet[n].w;
	vec3 at = foot + right * (place.x + x) + up * (high * max(SEEN, TALL * up.y) + y * SEEN);
	gl_Position = cameraViewProj * vec4(at, 1.0);
	// In front of the flames, and of the puffs before it.
	vec3 stands = foot + vec3(0.0, TALL * high, 0.0) + right * place.x;
	vec4 near = cameraViewProj * vec4(stands + back * (60.0 - 0.1 * age), 1.0);
	gl_Position.z = near.z / near.w * gl_Position.w;
	uv = (onSheet[n].xy + corner * onSheet[n].zw) / sheetSize;
}
]]

local UNIFORMS = { "foot", "picture", "onSheet", "rise", "sheetSize" }
local QUAD = { 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1 }

local config, shader, vertices, quad
local loc = {}
-- The fire of each burning feature.
local burning = {}

local smokeShader, puffs, smoke
local smokeLoc = {}
-- Where the next puff goes, how many places have had one, and the tick of the last.
local slot, used, last = 0, 0, -math.huge
-- How far the wind has blown since the start.
local windX, windZ = 0, 0

local function giveUp(why)
	Spring.Log(gadget:GetInfo().name, LOG.WARNING, "Burning trees will have no flames: " .. why)
	config = nil
end

local function makeShader(matrices)
	local header = "#version 420\n" .. matrices .. "\n"
	shader = gl.CreateShader({
		vertex = header .. VERTEX,
		fragment = header .. FRAGMENT,
		uniformInt = { sheet = 0 },
	})
	if not shader then
		return false
	end
	for _, name in ipairs(UNIFORMS) do
		loc[name] = gl.GetUniformLocation(shader, name)
	end
	return true
end

local function makeQuad()
	vertices = gl.GetVBO(GL.ARRAY_BUFFER, false)
	quad = gl.GetVAO()
	if not vertices or not quad then
		return false
	end
	vertices:Define(6, { { id = 0, name = "corner", size = 2 } })
	vertices:Upload(QUAD)
	quad:AttachVertexBuffer(vertices)
	return true
end

-- The smoke is less than the flames, so those go on without it.
local function makeSmoke(matrices)
	local onSheet, edges = {}, {}
	for n, one in ipairs(config.smoke) do
		onSheet[n] = ("vec4(%d.0, %d.0, %d.0, %d.0)"):format(one[1], one[2], one[3], one[4])
		edges[n] = ("vec2(%d.0, %d.0)"):format(one[5], one[6])
	end
	local count = #config.smoke
	if count < 4 then
		return
	end
	local header = "#version 420\n" .. matrices .. "\n"
	local const = ("const int PICTURES = %d;\nconst vec4 onSheet[PICTURES] = vec4[](%s);\n"
		.. "const vec2 edges[PICTURES] = vec2[](%s);\n")
		:format(count, table.concat(onSheet, ", "), table.concat(edges, ", "))
	smokeShader = gl.CreateShader({
		vertex = header .. const .. SMOKE_VERTEX,
		fragment = header .. FRAGMENT,
		uniformInt = { sheet = 0 },
	})
	if not smokeShader then
		Spring.Log(gadget:GetInfo().name, LOG.WARNING, "Burning trees will have no smoke: " .. tostring(gl.GetShaderLog()))
		return
	end
	for _, name in ipairs({ "now", "wind", "reach", "sheetSize" }) do
		smokeLoc[name] = gl.GetUniformLocation(smokeShader, name)
	end
	puffs = gl.GetVBO(GL.ARRAY_BUFFER, true)
	smoke = gl.GetVAO()
	if not puffs or not smoke then
		smoke = nil
		return
	end
	puffs:Define(ROOM, { { id = 1, name = "start", size = 4 }, { id = 2, name = "place", size = 4 } })
	smoke:AttachVertexBuffer(vertices)
	smoke:AttachInstanceBuffer(puffs)
	lasts = 6 + 5 * (count - 3)
end

local function lit(featureID)
	local defID = config and Spring.GetFeatureDefID(featureID)
	burning[featureID] = defID and config.fires[FeatureDefs[defID].name]
end

function gadget:Initialize()
	config = VFS.Include(CONFIG)
	-- Without OpenGL 4 the engine has no matrices to give.
	local matrices = gl.GetEngineUniformBufferDef and gl.GetEngineUniformBufferDef(0)
	if not (matrices and gl.CreateShader and gl.GetVBO and gl.GetVAO) then
		return giveUp("they need OpenGL 4")
	elseif not Spring.GetFeatureFireTime then
		return giveUp("they need a newer engine")
	elseif not makeShader(matrices) then
		return giveUp("the shader did not compile: " .. tostring(gl.GetShaderLog()))
	elseif not makeQuad() then
		return giveUp("there is no vertex buffer")
	end
	makeSmoke(matrices)
	-- Those of a saved game.
	for _, featureID in ipairs(Spring.GetAllFeatures()) do
		if (Spring.GetFeatureFireTime(featureID) or 0) > 0 then
			lit(featureID)
		end
	end
end

function gadget:RecvFromSynced(message, featureID)
	if message == "coilbox_ta_fire" then
		lit(featureID)
	end
end

--- The picture of `fire` with `left` seconds of it to go.
local function shown(fire, left)
	local at = #fire.frames - math.ceil(left * Game.gameSpeed / fire.ticks)
	return fire.frames[math.max(1, math.min(#fire.frames, at + 1))]
end

local function inSight(x, y, z)
	local _, fullView = Spring.GetSpectatingState()
	return fullView or Spring.IsPosInLos(x, y, z, Spring.GetMyAllyTeamID())
end

--- Puts `count` puffs in the buffer, from place `from` in `data`.
local function add(data, from, count)
	local fits = math.min(count, ROOM - slot)
	puffs:Upload(data, -1, slot, from * 8 + 1, (from + fits) * 8)
	used = math.max(used, slot + fits)
	slot = (slot + fits) % ROOM
	if fits < count then
		add(data, from + fits, count - fits)
	end
end

function gadget:GameFrame(frame)
	if not smoke then
		return
	end
	local blowsX, _, blowsZ = Spring.GetWind()
	windX, windZ = windX + blowsX * DRIFT, windZ + blowsZ * DRIFT
	if not config or not next(burning) or frame % EVERY ~= 0 then
		return
	end
	local data, count = {}, 0
	for featureID, fire in pairs(burning) do
		local x, y, z = Spring.GetFeaturePosition(featureID)
		local left = x and Spring.GetFeatureFireTime(featureID) or 0
		if left > 0 and count < ROOM and inSight(x, y, z) then
			local one = shown(fire, left)
			if one[9] > 0 then
				local at = count * 8
				data[at + 1], data[at + 2], data[at + 3], data[at + 4] = x, y, z, frame
				-- In the middle half of the picture.
				data[at + 5] = one[7] + one[9] * (0.25 + 0.5 * math.random())
				data[at + 6] = one[8] - one[10] * (0.25 + 0.5 * math.random())
				data[at + 7], data[at + 8] = windX, windZ
				count = count + 1
			end
		end
	end
	if count > 0 then
		add(data, 0, count)
		last = frame
	end
end

local function drawSmoke(frame, reach)
	if frame > last + lasts then
		slot, used = 0, 0
		return
	end
	gl.UseShader(smokeShader)
	gl.Uniform(smokeLoc.now, frame)
	gl.Uniform(smokeLoc.wind, windX, windZ)
	gl.Uniform(smokeLoc.reach, reach)
	gl.Uniform(smokeLoc.sheetSize, config.size[1], config.size[2])
	smoke:DrawArrays(GL.TRIANGLES, 6, 0, used)
end

function gadget:DrawWorld()
	if not config or not next(burning) and used == 0 then
		return
	end
	-- The engine draws no trees further away than this, so their fires go too.
	local reach = Spring.GetConfigFloat("FeatureDrawDistance", 6000)
	local cx, cy, cz = Spring.GetCameraPosition()
	gl.UseShader(shader)
	gl.Texture(0, config.texture)
	gl.Uniform(loc.sheetSize, config.size[1], config.size[2])
	gl.DepthTest(true)
	gl.DepthMask(true)
	gl.Culling(false)
	gl.Blending(false)
	for featureID, fire in pairs(burning) do
		local x, y, z = Spring.GetFeaturePosition(featureID)
		local left = x and Spring.GetFeatureFireTime(featureID) or 0
		if left <= 0 then
			burning[featureID] = nil
		elseif Spring.IsSphereInView(x, y + 40, z, 120)
			and (x - cx) ^ 2 + (y - cy) ^ 2 + (z - cz) ^ 2 <= reach ^ 2
			and inSight(x, y, z) then
			local one = shown(fire, left)
			-- One with nothing on it has no size.
			if one[3] > 0 then
				gl.Uniform(loc.foot, x, y, z)
				gl.Uniform(loc.rise, fire.rise)
				gl.Uniform(loc.onSheet, one[1], one[2], one[3], one[4])
				gl.Uniform(loc.picture, one[5], one[6], one[3], one[4])
				quad:DrawArrays(GL.TRIANGLES, 6)
			end
		end
	end
	if used > 0 then
		drawSmoke(Spring.GetGameFrame(), reach)
	end
	gl.Blending(true)
	gl.Texture(0, false)
	gl.UseShader(0)
end

function gadget:Shutdown()
	for _, one in pairs({ shader, smokeShader }) do
		gl.DeleteShader(one)
	end
	for _, one in pairs({ quad or false, smoke or false, vertices or false, puffs or false }) do
		if one then
			one:Delete()
		end
	end
end
