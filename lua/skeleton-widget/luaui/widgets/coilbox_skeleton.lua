-- Coilbox skeleton: see the bones of the selected units (issue #5179).
--
-- Installed into the content root by coilbox when the player asks. Change it
-- in the coilbox repository under lua/skeleton-widget/ and install again, or
-- the next update will overwrite the edit.
--
-- For every selected unit it draws, through the model, a dot at each piece's
-- origin, a dim line from it to its parent's origin and a bright bone to the
-- far end of the piece's geometry. Everything comes from the engine: the
-- piece tree, each piece's box and its live matrix. Nothing is set up in
-- coilbox.
--
-- When coilbox has written a body plan for the unit (issue #5181), in
-- LuaUI/Config/coilbox_skeletons/<Game.gameShortName>.json, the pieces in the
-- plan are drawn in full with their role label beside them, and the others
-- dimmed, or hidden with the Others button. A plan read off a model rather
-- than made by coilbox is drawn dashed. A game with no such file, or a unit
-- with no entry in it, gets the engine's skeleton alone, and nothing is logged.
--
-- Test in game (issue #5182) also writes a `coilbox_test_unit` into that file.
-- When it is there, the widget selects the player's unit of that definition the
-- first time it exists and shows the skeleton, once. Nothing in the file, nothing
-- done.
--
-- LuaUI/coilbox_skeleton/skeleton.lua holds the rules and is tested there,
-- as are plan.lua, which reads the file, and panel.lua, which lays out the
-- tab and its switches. This file reads the engine, uploads and draws.
--
-- No immediate mode: one vertex buffer, refilled each frame, drawn as lines
-- and as dots through one shader, and another for the panel's rounded boxes.
-- Text is gl.Text, which the engine batches. The tab's label is turned on
-- its side with the matrix calls the blueprint widget's tab uses, since the
-- engine's text has no other way to turn.

local WIDGET_NAME = "Coilbox skeleton"
local LOG_SECTION = "coilbox-skeleton"
local MODULE_DIR = "LuaUI/coilbox_skeleton/"

local ACTION_TOGGLE = "coilbox_skeleton"
local ACTION_NAMES = "coilbox_skeleton_names"
local ACTION_OTHERS = "coilbox_skeleton_others"

local keyActions = {}
local me = nil

-- As the blueprint widget does: go through the handler's actionHandler when
-- there is one, and through the stand-in otherwise.
local function addAction(action, run)
	if widgetHandler.actionHandler then
		widgetHandler.actionHandler:AddAction(me, action, run, nil, "tp")
	else
		widgetHandler:AddAction(action, run, nil, "tp")
	end
end

local function removeAction(action)
	if widgetHandler.actionHandler then
		widgetHandler.actionHandler:RemoveAction(me, action)
	else
		widgetHandler:RemoveAction(action)
	end
end

function widget:GetInfo()
	return {
		name = WIDGET_NAME,
		desc = "Draw the bones of the selected units from the engine's piece data",
		version = "1.1",
		author = "coilbox",
		date = "2026",
		license = "MIT or GNU GPL, v2 or later",
		layer = 0,
		enabled = true,
		handler = true,
	}
end

local function log(level, message)
	Spring.Log(LOG_SECTION, level, message)
end

local function include(name)
	local path = MODULE_DIR .. name
	if not VFS.FileExists(path, VFS.RAW_FIRST) then
		return nil, path .. " is missing"
	end
	local ok, value = pcall(VFS.Include, path, nil, VFS.RAW_FIRST)
	if not ok then
		return nil, path .. " failed to load: " .. tostring(value)
	end
	if type(value) ~= "table" then
		return nil, path .. " did not return a table"
	end
	return value
end

local SKELETON, PLAN, JSON, I18N, STRINGS, TESTUNIT, PANEL, ACCENT
local TEXT = nil

--------------------------------------------------------------------------------
-- State
--------------------------------------------------------------------------------

-- Whether the skeleton is shown, whether every piece is named, and whether the
-- pieces outside a unit's plan are drawn. Kept in the widget's config.
local showing = false
-- Whether the skeleton is showing because Test in game asked for it, not the
-- player, so it is not kept in the config as the player's choice.
local shownByTest = false
local naming = false
local others = true
local saved = nil

-- Each unit's bones from coilbox's file, by lowercase unit definition name
local plans = {}

-- Picks the unit the file names for Test in game, or nil when it names none
local testUnit = nil
local tracker
-- The poses drawn last, in the world, for the names DrawScreen writes.
local drawn = {}
-- Where each piece of those poses is on screen
local marks = {}
-- Each unit def's piece tree, read from the first unit of it selected.
local skeletons = {}

local vsx, vsy = 0, 0
local capHeight = 1
-- The tab and its panel as last laid out by PANEL.layout, the action under
-- the cursor, and the colour of a switch that is on
local panelLayout = nil
local hover = nil
local accent = nil

--------------------------------------------------------------------------------
-- GL objects
--------------------------------------------------------------------------------

local VERTEX_LAYOUT = {
	{ id = 0, name = "pos", size = 3 },
	{ id = 1, name = "color", size = 4 },
	{ id = 2, name = "corner", size = 2 },
	{ id = 3, name = "other", size = 4 },
	{ id = 4, name = "extra", size = 2 },
}

local VERTEX_SHADER = [[
#version 130
#extension GL_ARB_explicit_attrib_location : require
layout(location = 0) in vec3 pos;
layout(location = 1) in vec4 color;
layout(location = 2) in vec2 corner;
layout(location = 3) in vec4 other;
// x: 1 for a dashed line. y: the unit's grain, how many elmos one pixel of
// width may cover, 0 for no limit
layout(location = 4) in vec2 extra;
uniform mat4 proj;
uniform mat4 view;
uniform vec2 viewport;
uniform float dotRadius;
uniform float pxScale;
out vec4 vColor;
out vec2 vCorner;
out float vLine;
out float vDash;
// how far along a line the vertex is, in pixels, on screen
noperspective out float vAlong;
// the least a far away unit's lines and dots shrink to, so they stay visible
const float SMALLEST = 0.6;
void main() {
	vec4 p = proj * view * vec4(pos, 1.0);
	vLine = other.w > 0.0 ? 1.0 : 0.0;
	vDash = extra.x;
	vAlong = 0.0;
	// a unit that is small on screen gets narrower lines and smaller dots
	float shrink = 1.0;
	if (extra.y > 0.0 && pxScale > 0.0 && p.w > 0.0) {
		float pixelsPerElmo = proj[1][1] * viewport.y * 0.5 / p.w;
		shrink = clamp(extra.y * pixelsPerElmo / pxScale, SMALLEST, 1.0);
	}
	if (other.w > 0.0) {
		// a line: moved across itself on screen, by its half width in pixels
		vec4 q = proj * view * vec4(other.xyz, 1.0);
		vec2 d = (q.xy / q.w - p.xy / p.w) * viewport;
		float len = length(d);
		vec2 across = len > 0.0 ? vec2(-d.y, d.x) / len : vec2(0.0, 1.0);
		// at the far end the other end is behind, so the direction turns round
		if (corner.y > 0.5) {
			across = -across;
		}
		p.xy += across * corner.x * other.w * shrink * pxScale * 2.0 / viewport * p.w;
		// d spans the view's width as 2, so half of it is in pixels
		vAlong = corner.y * len * 0.5;
	} else {
		// a dot's corner moves it a number of pixels
		p.xy += corner * dotRadius * shrink * 2.0 / viewport * p.w;
	}
	gl_Position = p;
	vColor = color;
	vCorner = corner;
}
]]

local FRAGMENT_SHADER = [[
#version 130
in vec4 vColor;
in vec2 vCorner;
in float vLine;
in float vDash;
noperspective in float vAlong;
uniform float pxScale;
out vec4 fragColor;
void main() {
	// a line's x runs from side to side, a dot's corner from its middle
	float d = vLine > 0.5 ? abs(vCorner.x) : length(vCorner);
	if (d > 1.0) {
		discard;
	}
	if (vDash > 0.5) {
		// a dashed line is drawn for the first half of each period
		float period = 16.0 * pxScale;
		if (mod(vAlong, period) > period * 0.5) {
			discard;
		}
	}
	vec4 c = vColor;
	if (vLine > 0.5) {
		// a line has a dark edge, so it reads against any unit and any sky,
		// and fades out past it rather than stopping hard
		c.rgb *= mix(1.0, 0.3, smoothstep(0.45, 0.7, d));
		c.a *= 1.0 - smoothstep(0.8, 1.0, d);
	} else if (d > 0.7) {
		// a dot gets a darker rim, so it reads against the lines
		c.rgb *= 0.45;
	}
	fragColor = c;
}
]]

-- The panel's boxes: each a rect in screen pixels with its corners rounded
-- in the fragment shader, as the blueprint widget draws its panel
local UI_LAYOUT = {
	{ id = 0, name = "pos", size = 2 },
	{ id = 1, name = "uv", size = 2 },
	{ id = 2, name = "color", size = 4 },
	{ id = 3, name = "shape", size = 4 },
}

local UI_VERTEX_SHADER = [[
#version 130
#extension GL_ARB_explicit_attrib_location : require
layout(location = 0) in vec2 pos;
layout(location = 1) in vec2 uv;
layout(location = 2) in vec4 color;
layout(location = 3) in vec4 shape;
uniform vec2 viewport;
out vec2 vUv;
out vec4 vColor;
out vec4 vShape;
void main() {
	gl_Position = vec4(pos / viewport * 2.0 - 1.0, 0.0, 1.0);
	vUv = uv;
	vColor = color;
	vShape = shape;
}
]]

local UI_FRAGMENT_SHADER = [[
#version 130
in vec2 vUv;
in vec4 vColor;
in vec4 vShape;
out vec4 fragColor;
void main() {
	// shape: width, height, corner radius, and the corners left square where
	// the tab joins the panel: 1 bottom left, 2 bottom right, 4 top right,
	// 8 top left
	vec2 halfSize = vShape.xy * 0.5;
	float r = min(vShape.z, min(halfSize.x, halfSize.y));
	int square = int(vShape.w + 0.5);
	int corner = vUv.x < 0.5 ? (vUv.y < 0.5 ? 1 : 8) : (vUv.y < 0.5 ? 2 : 4);
	if ((square & corner) != 0) {
		r = 0.0;
	}
	vec2 q = abs((vUv - 0.5) * vShape.xy) - halfSize + r;
	float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
	fragColor = vec4(vColor.rgb, vColor.a * clamp(0.5 - d, 0.0, 1.0));
}
]]

local shader, locProj, locView, locViewport, locDotRadius, locPxScale
local uiShader, locUiViewport
local set = { capacity = 0, layout = VERTEX_LAYOUT }
local uiSet = { capacity = 0, layout = UI_LAYOUT }
local glReady = false

local function dropSet(s)
	if s.vao then
		s.vao:Delete()
	end
	if s.vbo then
		s.vbo:Delete()
	end
	s.vao, s.vbo, s.capacity = nil, nil, 0
end

--- Grow a buffer to hold `count` vertices. False when the engine gives
-- no buffer, as spring-headless does.
local function reserve(count, s)
	s = s or set
	if s.capacity >= count then
		return true
	end
	dropSet(s)
	local capacity = math.max(count, 256)
	local vbo = gl.GetVBO(GL.ARRAY_BUFFER, true)
	if not vbo then
		return false
	end
	vbo:Define(capacity, s.layout)
	local vao = gl.GetVAO()
	if not vao then
		vbo:Delete()
		return false
	end
	vao:AttachVertexBuffer(vbo)
	s.vbo, s.vao, s.capacity = vbo, vao, capacity
	return true
end

local function makeGL()
	if not (gl and gl.CreateShader and gl.GetVBO and gl.GetVAO) then
		return false
	end
	shader = gl.CreateShader({ vertex = VERTEX_SHADER, fragment = FRAGMENT_SHADER })
	if not shader then
		log(LOG.WARNING, "shader failed: " .. tostring(gl.GetShaderLog()))
		return false
	end
	locProj = gl.GetUniformLocation(shader, "proj")
	locView = gl.GetUniformLocation(shader, "view")
	locViewport = gl.GetUniformLocation(shader, "viewport")
	locDotRadius = gl.GetUniformLocation(shader, "dotRadius")
	locPxScale = gl.GetUniformLocation(shader, "pxScale")
	uiShader = gl.CreateShader({ vertex = UI_VERTEX_SHADER, fragment = UI_FRAGMENT_SHADER })
	if not uiShader then
		log(LOG.WARNING, "panel shader failed: " .. tostring(gl.GetShaderLog()))
		return false
	end
	locUiViewport = gl.GetUniformLocation(uiShader, "viewport")
	return reserve(256) and reserve(64, uiSet)
end

local function dropGL()
	dropSet(set)
	dropSet(uiSet)
	if shader then
		gl.DeleteShader(shader)
		shader = nil
	end
	if uiShader then
		gl.DeleteShader(uiShader)
		uiShader = nil
	end
end

--------------------------------------------------------------------------------
-- Reading the engine
--------------------------------------------------------------------------------

local function pack16(...)
	if select("#", ...) < 16 then
		return nil
	end
	return { ... }
end

local function readSkeleton(unitID)
	local defID = Spring.GetUnitDefID(unitID)
	if not defID then
		return nil
	end
	if skeletons[defID] then
		return skeletons[defID]
	end
	local names = Spring.GetUnitPieceList(unitID)
	if type(names) ~= "table" or #names == 0 then
		return nil
	end
	local def = UnitDefs[defID]
	local pieces = SKELETON.build(names, function(i)
		return Spring.GetUnitPieceInfo(unitID, i)
	end, def and plans[def.name:lower()])
	skeletons[defID] = pieces
	return pieces
end

--------------------------------------------------------------------------------
-- Actions and buttons
--------------------------------------------------------------------------------

local function toggle()
	showing = not showing
	shownByTest = false
	if not showing then
		tracker.update({}, -1)
		drawn = {}
		marks = {}
	end
	return true
end

local function toggleNames()
	naming = not naming
	return true
end

local function toggleOthers()
	others = not others
	return true
end

-- Sizes for a view 1080 pixels tall, scaled with its height, as the
-- blueprint widget's panel is.
local NAME_FONT = 13
local DOT_RADIUS = 4

local function scale()
	return vsy / 1080
end

-- What each of the panel's actions runs
local panelActions = {
	toggle = toggle,
	names = toggleNames,
	others = toggleOthers,
}

local function measure(text, size)
	return gl.GetTextWidth(text) * size
end

--- Lay the tab and its panel out, moved out of the blueprint widget's way.
-- The blueprint panel can be dragged anywhere, so this one is the one that
-- moves, up or down the edge, or left when neither is clear.
local function layoutPanel()
	local view = { w = vsx, h = vsy }
	local state = {
		showing = showing,
		switches = {
			{ label = TEXT.names, on = naming, action = "names" },
			{ label = TEXT.others, on = others, action = "others" },
		},
		hover = hover,
		accent = accent,
	}
	local L = PANEL.layout(state, measure, view, { title = TEXT.bones })
	local blueprints = WG.CoilboxBlueprints
	local boxes = blueprints and blueprints.boxes and blueprints.boxes() or {}
	local dy, dx = PANEL.avoid(L.box, boxes, vsy, PANEL.GAP * scale())
	if dy ~= 0 then
		state.nudge, state.shift = dy or 0, dy and 0 or dx
		L = PANEL.layout(state, measure, view, { title = TEXT.bones })
	end
	return L
end

--------------------------------------------------------------------------------
-- Callins
--------------------------------------------------------------------------------

function widget:SetConfigData(data)
	saved = data
end

function widget:GetConfigData()
	return { showing = showing and not shownByTest, naming = naming, others = others }
end

function widget:Initialize()
	local err
	SKELETON, err = include("skeleton.lua")
	if SKELETON then
		PLAN, err = include("plan.lua")
	end
	if PLAN then
		JSON, err = include("json.lua")
	end
	if JSON then
		I18N, err = include("coilbox_i18n.lua")
	end
	if I18N then
		STRINGS, err = include("strings.lua")
	end
	if STRINGS then
		TESTUNIT, err = include("testunit.lua")
	end
	if TESTUNIT then
		PANEL, err = include("panel.lua")
	end
	if PANEL then
		ACCENT, err = include("accent.lua")
	end
	if not ACCENT then
		log(LOG.ERROR, err)
		widgetHandler:RemoveWidget(self)
		return
	end
	TEXT = I18N.pick(STRINGS, Spring.GetModOptions(), I18N.config(Spring))

	if type(saved) == "table" then
		showing = saved.showing == true
		naming = saved.naming == true
		others = saved.others ~= false
	end

	-- A game coilbox has written nothing for has no file, which is not worth a
	-- line. One that is there and will not read is.
	local read, problem, testName = PLAN.read({
		exists = function(path)
			return VFS.FileExists(path, VFS.RAW)
		end,
		load = function(path)
			return VFS.LoadFile(path, VFS.RAW)
		end,
	}, JSON.decode, Game.gameShortName)
	plans = read
	if problem then
		log(LOG.WARNING, problem)
	end

	-- Only a match Test in game started has a unit to select. Another match
	-- gets no picker and does nothing here.
	testUnit = TESTUNIT.new(testName, {
		defID = function(name)
			local def = UnitDefNames[name]
			return def and def.id
		end,
		units = function(defID)
			return Spring.GetTeamUnitsByDefs(Spring.GetMyTeamID(), defID)
		end,
		select = function(unitID)
			Spring.SelectUnitArray({ unitID })
		end,
	})

	tracker = SKELETON.tracker({
		skeleton = readSkeleton,
		matrix = function(unitID, i)
			return pack16(Spring.GetUnitPieceMatrix(unitID, i))
		end,
		unitMatrix = function(unitID)
			return pack16(Spring.GetUnitTransformMatrix(unitID))
		end,
		radius = Spring.GetUnitRadius,
	})

	-- spring-headless gives no buffers. The widget stays loaded and draws
	-- nothing, so a headless match runs it without an error.
	glReady = makeGL()
	if not glReady then
		dropGL()
		log(LOG.INFO, "no vertex buffers here, so nothing is drawn")
	end

	vsx, vsy = Spring.GetViewGeometry()
	if gl and gl.GetTextHeight then
		capHeight = gl.GetTextHeight("H")
	end

	keyActions = {
		[ACTION_TOGGLE] = toggle,
		[ACTION_NAMES] = toggleNames,
		[ACTION_OTHERS] = toggleOthers,
	}
	me = self
	for action, run in pairs(keyActions) do
		addAction(action, run)
	end

	-- for a game's own interface, and for a test match to drive
	WG.CoilboxSkeleton = {
		toggle = toggle,
		toggleNames = toggleNames,
		toggleOthers = toggleOthers,
		showing = function()
			return showing
		end,
		others = function()
			return others
		end,
	}

	Spring.Echo(string.format(TEXT.help, ACTION_TOGGLE, ACTION_NAMES))
end

function widget:Shutdown()
	for action in pairs(keyActions) do
		removeAction(action)
	end
	WG.CoilboxSkeleton = nil
	dropGL()
end

-- How often, in sim frames, to look for the test unit until it exists
local TEST_UNIT_EVERY = 15

function widget:GameFrame(frame)
	if not (testUnit and testUnit.pending()) or frame % TEST_UNIT_EVERY ~= 0 then
		return
	end
	local result = testUnit.step()
	if result == "selected" then
		-- Shown for this match without changing what the player chose to keep
		if not showing then
			showing = true
			shownByTest = true
		end
		Spring.Echo("Coilbox skeleton: selected the test unit and showing its skeleton")
	elseif result == "unknown" then
		log(LOG.WARNING, "the skeleton file names a test unit this game does not have")
	end
end

function widget:ViewResize(x, y)
	vsx, vsy = x, y
end

function widget:Update()
	if not glReady then
		return
	end
	-- the team colour can change in a match, and a spectator can switch teams
	accent = ACCENT.fromTeam(Spring.GetTeamColor(Spring.GetMyTeamID()))
	panelLayout = layoutPanel()
	local mx, my = Spring.GetMouseState()
	local over = PANEL.hit(panelLayout, mx, my)
	hover = over ~= "panel" and over or nil
end

function widget:IsAbove(x, y)
	return glReady and panelLayout ~= nil and PANEL.hit(panelLayout, x, y) ~= nil
end

function widget:MousePress(x, y, button)
	local over = glReady and panelLayout and PANEL.hit(panelLayout, x, y)
	if not over then
		return false
	end
	if button == 1 and panelActions[over] then
		panelActions[over]()
		panelLayout = layoutPanel()
	end
	return true
end

-- Splinter Faction's handler never runs a widget action from a key, so a key
-- bound to one is looked up here, as the blueprint widget does.
local function keySet(key, mods)
	local name = Spring.GetKeySymbol(key)
	if not name then
		return nil
	end
	local prefix = ""
	if mods then
		prefix = (mods.alt and "Alt+" or "") .. (mods.ctrl and "Ctrl+" or "") .. (mods.meta and "Meta+" or "") .. (mods.shift and "Shift+" or "")
	end
	return prefix .. name
end

function widget:KeyPress(key, mods, isRepeat)
	if isRepeat then
		return false
	end
	local name = keySet(key, mods)
	if not name then
		return false
	end
	for _, action in ipairs(Spring.GetKeyBindings(name) or {}) do
		local run = keyActions[action.command]
		if run then
			return run()
		end
	end
	return false
end

--------------------------------------------------------------------------------
-- Drawing
--------------------------------------------------------------------------------

--- Where each piece of the drawn poses is on screen.
local function placeMarks()
	local out = {}
	for _, pose in ipairs(drawn) do
		for i, piece in ipairs(pose.pieces) do
			local o = pose.origins[i]
			if o then
				local sx, sy, sz = Spring.WorldToScreenCoords(o[1], o[2], o[3])
				if sx and sz and sz < 1 then
					out[#out + 1] = {
						x = sx,
						y = sy,
						pose = pose,
						piece = i,
						text = piece.planned and piece.planned.label or piece.name,
						planned = piece.planned ~= nil,
						drawn = SKELETON.style(pose.pieces, i, others) ~= nil,
					}
				end
			end
		end
	end
	return out
end

function widget:DrawWorld()
	if not (glReady and showing) then
		return
	end
	tracker.update(Spring.GetSelectedUnits(), Spring.GetGameFrame())
	drawn = tracker.world(Spring.GetFrameTimeOffset())
	marks = placeMarks()
	-- the piece under the cursor and its way to the root stay in full, and
	-- the rest dims, which is what picks one bone out of a crowd
	local mx, my = Spring.GetMouseState()
	local focus = SKELETON.focus(marks, mx, my, 3 * DOT_RADIUS * scale())
	local verts, lines, dots = SKELETON.pack(drawn, others, focus)
	if lines + dots == 0 or not reserve(lines + dots) then
		return
	end
	set.vbo:Upload(verts)

	-- through the model: the bones are what is wanted, and they sit inside it
	gl.DepthTest(false)
	gl.Blending(GL.SRC_ALPHA, GL.ONE_MINUS_SRC_ALPHA)
	gl.UseShader(shader)
	gl.UniformMatrix(locProj, "projection")
	gl.UniformMatrix(locView, "view")
	gl.Uniform(locViewport, vsx, vsy)
	gl.Uniform(locDotRadius, DOT_RADIUS * scale())
	gl.Uniform(locPxScale, scale())
	set.vao:DrawArrays(GL.TRIANGLES, lines + dots, 0)
	gl.UseShader(0)
	gl.DepthTest(true)
end

local function colourCode(c)
	return string.char(255, math.floor(c[1] * 254) + 1, math.floor(c[2] * 254) + 1, math.floor(c[3] * 254) + 1)
end

--- The names to write: a planned piece's role label always, and the others'
-- names as SKELETON.names says.
local function names()
	local mx, my = Spring.GetMouseState()
	return SKELETON.names(marks, naming, mx, my, 3 * DOT_RADIUS * scale())
end

function widget:DrawScreen()
	if not (glReady and panelLayout) then
		return
	end
	local verts = PANEL.pack(panelLayout.rects)
	local count = #verts / PANEL.STRIDE
	if count > 0 and reserve(count, uiSet) then
		uiSet.vbo:Upload(verts)
		gl.Blending(GL.SRC_ALPHA, GL.ONE_MINUS_SRC_ALPHA)
		gl.UseShader(uiShader)
		gl.Uniform(locUiViewport, vsx, vsy)
		uiSet.vao:DrawArrays(GL.TRIANGLES, count, 0)
		gl.UseShader(0)
	end
	for _, t in ipairs(panelLayout.texts) do
		local drop = capHeight * t.size / 2
		if t.rotate then
			gl.PushMatrix()
			gl.Translate(t.x, t.y, 0)
			gl.Rotate(t.rotate, 0, 0, 1)
			gl.Text(colourCode(t.color) .. t.text, 0, -drop, t.size, "x")
			gl.PopMatrix()
		else
			gl.Text(colourCode(t.color) .. t.text, t.x, t.y - drop, t.size, "x")
		end
	end
	if showing then
		local size = NAME_FONT * scale()
		local colour = colourCode(SKELETON.COLOR)
		for _, mark in ipairs(names()) do
			gl.Text(colour .. mark.text, mark.x + DOT_RADIUS * scale() * 2, mark.y, size, "o")
		end
	end
end
