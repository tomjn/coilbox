-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Plays the glow of TA: Kingdoms' sacred stones over the discs that are stamped
-- on the ground at their brightest. mapconfig/coilbox_ta_glow.lua says where
-- they are, and its texture holds the pictures the game plays, in cells.
--
-- Only the ground has been drawn when DrawPreDecals runs. For each pixel, the
-- shader works out from the ground's own depth which part of a disc it shows,
-- and multiplies its colour by the game's picture over the stamped one. No
-- surface is drawn near the ground's, so the two cannot flicker through each
-- other. Units are drawn later, over the glow. The ground's light and shadows
-- stay, and where the two pictures are the same, nothing changes.

function gadget:GetInfo()
	return {
		name = "Coilbox sacred stones",
		desc = "Plays the glow of TA: Kingdoms' sacred stones",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 0,
		enabled = true,
	}
end

if gadgetHandler:IsSyncedCode() then
	return false
end

local CONFIG = "mapconfig/coilbox_ta_glow.lua"

-- The corners of a box as 12 triangles, each anticlockwise from outside.
local BOX = {
	{ 0, 0, 0 }, { 1, 0, 0 }, { 1, 0, 1 }, { 0, 0, 0 }, { 1, 0, 1 }, { 0, 0, 1 },
	{ 0, 1, 0 }, { 0, 1, 1 }, { 1, 1, 1 }, { 0, 1, 0 }, { 1, 1, 1 }, { 1, 1, 0 },
	{ 0, 0, 0 }, { 0, 0, 1 }, { 0, 1, 1 }, { 0, 0, 0 }, { 0, 1, 1 }, { 0, 1, 0 },
	{ 1, 0, 0 }, { 1, 1, 0 }, { 1, 1, 1 }, { 1, 0, 0 }, { 1, 1, 1 }, { 1, 0, 1 },
	{ 0, 0, 0 }, { 0, 1, 0 }, { 1, 1, 0 }, { 0, 0, 0 }, { 1, 1, 0 }, { 1, 0, 0 },
	{ 0, 0, 1 }, { 1, 0, 1 }, { 1, 1, 1 }, { 0, 0, 1 }, { 1, 1, 1 }, { 0, 1, 1 },
}

local VERTEX = [[
layout (location = 0) in vec3 corner;
layout (location = 1) in vec2 origin;

uniform vec2 discSize;
uniform vec2 groundRange;

flat out vec2 discOrigin;

void main() {
	discOrigin = origin;
	vec2 across = origin + corner.xz * discSize;
	float up = mix(groundRange.x, groundRange.y, corner.y);
	gl_Position = cameraViewProj * vec4(across.x, up, across.y, 1.0);
}
]]

local FRAGMENT = [[
uniform sampler2D groundDepth;
uniform sampler2D pictures;
uniform vec4 screen;
uniform vec2 depthScale;
uniform vec2 discSize;
uniform vec2 frameAt;
uniform vec2 stampAt;
uniform float maxLod;

flat in vec2 discOrigin;

out vec4 fragColor;

// So that a colour that is 0 in both pictures stays as it is.
const float LEAST = 0.5 / 255.0;

void main() {
	vec2 pixel = gl_FragCoord.xy - screen.xy;
	float depth = texelFetch(groundDepth, ivec2(pixel), 0).x;
	vec4 at = vec4(pixel / screen.zw * 2.0 - 1.0, depth * depthScale.x + depthScale.y, 1.0);
	vec4 world = cameraViewProjInv * at;
	vec2 disc = world.xz / world.w - discOrigin;
	vec2 dx = dFdx(disc);
	vec2 dy = dFdy(disc);
	if (any(lessThan(disc, vec2(0.0))) || any(greaterThanEqual(disc, discSize))) {
		discard;
	}
	float wide = max(max(dot(dx, dx), dot(dy, dy)), 1.0);
	float lod = min(0.5 * log2(wide), maxLod);
	vec2 size = vec2(textureSize(pictures, 0));
	vec3 shown = textureLod(pictures, (frameAt + disc) / size, lod).rgb;
	vec3 stamped = textureLod(pictures, (stampAt + disc) / size, lod).rgb;
	// The blend doubles this, so a picture can be up to twice as bright.
	fragColor = vec4(min(0.5 * (shown + LEAST) / (stamped + LEAST), 1.0), 0.5);
}
]]

local config
local shader, vertices, discs, depthTex
local loc = {}
local vsx, vsy, vpx, vpy

local function giveUp(why)
	Spring.Log(gadget:GetInfo().name, LOG.WARNING, "The sacred stones will not glow: " .. why)
	config = nil
end

local function makeShader(matrices)
	local header = "#version 420\n" .. matrices .. "\n"
	shader = gl.CreateShader({
		vertex = header .. VERTEX,
		fragment = header .. FRAGMENT,
		uniformInt = { groundDepth = 0, pictures = 1 },
	})
	if not shader then
		return false
	end
	for _, name in ipairs({
		"discSize", "groundRange", "screen", "depthScale", "frameAt", "stampAt", "maxLod",
	}) do
		loc[name] = gl.GetUniformLocation(shader, name)
	end
	return true
end

--- One box for each disc, those with the same pictures together.
local function makeDiscs()
	local data = {}
	local count = 0
	for _, glow in ipairs(config.glows) do
		glow.start = count
		glow.total = 0
		for _, ticks in ipairs(glow.ticks) do
			glow.total = glow.total + ticks
		end
		for _, at in ipairs(glow.at) do
			for _, corner in ipairs(BOX) do
				for i = 1, 3 do
					data[#data + 1] = corner[i]
				end
				data[#data + 1] = at[1]
				data[#data + 1] = at[2]
				count = count + 1
			end
		end
		glow.length = count - glow.start
	end
	vertices = gl.GetVBO(GL.ARRAY_BUFFER, false)
	discs = gl.GetVAO()
	if not vertices or not discs then
		return false
	end
	vertices:Define(count, {
		{ id = 0, name = "corner", size = 3 },
		{ id = 1, name = "origin", size = 2 },
	})
	vertices:Upload(data)
	discs:AttachVertexBuffer(vertices)
	return true
end

--- A texture for the ground's depth, the size of the view.
local function fitView()
	local x, y, left, bottom = Spring.GetViewGeometry()
	vpx, vpy = left, bottom
	if depthTex and x == vsx and y == vsy then
		return true
	end
	vsx, vsy = x, y
	if depthTex then
		gl.DeleteTexture(depthTex)
	end
	depthTex = gl.CreateTexture(vsx, vsy, {
		format = GL.DEPTH_COMPONENT24,
		min_filter = GL.NEAREST,
		mag_filter = GL.NEAREST,
		wrap_s = GL.CLAMP_TO_EDGE,
		wrap_t = GL.CLAMP_TO_EDGE,
	})
	return depthTex ~= nil
end

function gadget:Initialize()
	config = VFS.Include(CONFIG)
	-- Without OpenGL 4 the engine has no matrices to give.
	local matrices = gl.GetEngineUniformBufferDef and gl.GetEngineUniformBufferDef(0)
	if not (matrices and gl.CreateShader and gl.GetVBO and gl.GetVAO) then
		giveUp("they need OpenGL 4")
	elseif not makeShader(matrices) then
		giveUp("the shader did not compile: " .. tostring(gl.GetShaderLog()))
	elseif not makeDiscs() then
		giveUp("there is no vertex buffer")
	end
end

--- The number of the picture `glow` shows, from 0, `tick` ticks into the match.
local function shownAt(glow, tick)
	local left = tick % glow.total
	for number, ticks in ipairs(glow.ticks) do
		if left < ticks then
			return number - 1
		end
		left = left - ticks
	end
	return glow.stamped
end

--- The pixel of the texture that picture `number` starts at.
local function cell(number)
	local column = number % config.across
	local row = (number - column) / config.across
	return column * config.cell[1] + config.pad, row * config.cell[2] + config.pad
end

local function inView(glow)
	local x, z = glow.width / 2, glow.height / 2
	local radius = math.sqrt(x * x + z * z)
	for _, at in ipairs(glow.at) do
		local y = Spring.GetGroundHeight(at[1] + x, at[2] + z)
		if Spring.IsSphereInView(at[1] + x, y, at[2] + z, radius) then
			return true
		end
	end
	return false
end

function gadget:DrawPreDecals()
	if not config then
		return
	end
	-- Found first, so that the depth is only copied when it is needed.
	local tick = math.max(Spring.GetGameFrame(), 0)
	local drawn = {}
	for _, glow in ipairs(config.glows) do
		local number = shownAt(glow, tick)
		if number ~= glow.stamped and inView(glow) then
			drawn[#drawn + 1] = { glow, number }
		end
	end
	if #drawn == 0 then
		return
	end
	if not fitView() then
		giveUp("there is no depth texture")
		return
	end
	gl.CopyToTexture(depthTex, 0, 0, vpx, vpy, vsx, vsy)

	gl.DepthTest(false)
	gl.DepthMask(false)
	-- The far sides, so each pixel is drawn once and the camera can be inside.
	gl.Culling(GL.FRONT)
	-- Twice the shader's colour times what is there.
	gl.Blending(GL.DST_COLOR, GL.SRC_COLOR)
	gl.UseShader(shader)
	gl.Texture(0, depthTex)
	gl.Texture(1, config.texture)
	gl.Uniform(loc.screen, vpx, vpy, vsx, vsy)
	if Platform.glSupportClipSpaceControl then
		gl.Uniform(loc.depthScale, 1, 0)
	else
		gl.Uniform(loc.depthScale, 2, -1)
	end
	gl.Uniform(loc.maxLod, config.lod)
	-- As tall as all of the ground, because the engine draws it with fewer
	-- corners far away. The 1 gives a flat map's boxes a height.
	local _, _, low, high = Spring.GetGroundExtremes()
	gl.Uniform(loc.groundRange, low - 1, high + 1)
	for _, one in ipairs(drawn) do
		local glow, number = one[1], one[2]
		gl.Uniform(loc.discSize, glow.width, glow.height)
		gl.Uniform(loc.frameAt, cell(glow.first + number))
		gl.Uniform(loc.stampAt, cell(glow.first + glow.stamped))
		discs:DrawArrays(GL.TRIANGLES, glow.length, glow.start)
	end
	gl.Texture(1, false)
	gl.Texture(0, false)
	gl.UseShader(0)
	gl.Blending("disable")
	gl.Culling(GL.BACK)
	gl.Culling(false)
	gl.DepthMask(true)
	gl.DepthTest(true)
end

function gadget:Shutdown()
	if shader then
		gl.DeleteShader(shader)
	end
	if depthTex then
		gl.DeleteTexture(depthTex)
	end
	if discs then
		discs:Delete()
	end
	if vertices then
		vertices:Delete()
	end
end
