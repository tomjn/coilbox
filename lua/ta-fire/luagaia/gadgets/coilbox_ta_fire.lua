-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Draws the fire of a burning tree or plant from Total Annihilation, which the
-- engine gives no picture. mapconfig/coilbox_ta_fire.lua says where each of TA's
-- pictures of it is in the texture. They face the camera, and stand on the
-- ground the way TA's own do when seen from TA's angle.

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

local UNIFORMS = { "foot", "picture", "onSheet", "rise", "sheetSize" }
local QUAD = { 0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1 }

local config, shader, vertices, quad
local loc = {}
-- The fire of each burning feature.
local burning = {}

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

function gadget:DrawWorld()
	if not config or not next(burning) then
		return
	end
	local _, fullView = Spring.GetSpectatingState()
	local allyTeam = Spring.GetMyAllyTeamID()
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
			and (fullView or Spring.IsPosInLos(x, y, z, allyTeam)) then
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
	gl.Blending(true)
	gl.Texture(0, false)
	gl.UseShader(0)
end

function gadget:Shutdown()
	if shader then
		gl.DeleteShader(shader)
	end
	if quad then
		quad:Delete()
	end
	if vertices then
		vertices:Delete()
	end
end
