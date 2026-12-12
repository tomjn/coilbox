-- Run: luajit lua/skeleton-widget/tests/panel_test.lua
--
-- The skeleton widget's tab and panel, laid out as the blueprint widget's
-- are, and kept out of the blueprint panel's way.

local support = dofile((arg[0]:match("^(.*)/[^/]+$") or ".") .. "/support.lua")
local check, show = support.check, support.show
local PANEL = support.module("panel.lua")

local VIEW = { w = 1920, h = 1080 }
local WORDS = { title = "BONES" }

local function measure(text, size)
	return #text * size * 0.5
end

local function state(extra)
	local s = {
		showing = false,
		switches = {
			{ label = "Names", on = false, action = "names" },
			{ label = "Others", on = true, action = "others" },
		},
	}
	for k, v in pairs(extra or {}) do
		s[k] = v
	end
	return s
end

local function rectsOf(L, kind)
	local out = {}
	for _, r in ipairs(L.rects) do
		if r.kind == kind then
			out[#out + 1] = r
		end
	end
	return out
end

--------------------------------------------------------------------------------
-- closed
--------------------------------------------------------------------------------

local closed = PANEL.layout(state(), measure, VIEW, WORDS)
local tab = closed.rects[1]
check("closed, there is only the tab", #closed.rects == 1 and tab.kind == "opener", show(closed.rects))
check("the tab is a vertical strip a margin in from the right edge", tab.h > tab.w and tab.x + tab.w == VIEW.w - PANEL.PAD, show(tab))
check("the tab's label reads downward", closed.texts[1].text == "BONES" and closed.texts[1].rotate == -90, show(closed.texts))
check("the tab is rounded all round", tab.radius == PANEL.BUTTON_RADIUS and tab.square == nil, show(tab))
check("clicking the tab shows the bones", PANEL.hit(closed, tab.x + 2, tab.y + 2) == "toggle")
check("the box is the tab", closed.box.x == tab.x and closed.box.w == tab.w and closed.box.h == tab.h)
check("hovered, a closed tab lifts", PANEL.layout(state({ hover = "toggle" }), measure, VIEW, WORDS).rects[1].color[1] > tab.color[1])

--------------------------------------------------------------------------------
-- open
--------------------------------------------------------------------------------

local open = PANEL.layout(state({ showing = true }), measure, VIEW, WORDS)
local panel = rectsOf(open, "panel")[1]
local joined = rectsOf(open, "opener")[1]
check("open, the panel sits a margin in from the right edge", panel ~= nil and panel.x + panel.w == VIEW.w - PANEL.PAD, show(panel))
check("the tab is joined to the panel's left side", joined.x + joined.w == panel.x, show({ joined, panel }))
check("the tab stays at the height it had while closed", joined.y == tab.y, show({ joined, tab }))
check("the tab hangs from the panel's top", joined.y + joined.h == panel.y + panel.h)
check("where they join the corners are square", joined.square == 6 and panel.square == 8, show({ joined.square, panel.square }))
check("the panel is rounded as the blueprint panel is", panel.radius == PANEL.RADIUS)
check("the box holds the tab and the panel", open.box.x == joined.x and open.box.w == joined.w + panel.w and open.box.y == panel.y and open.box.h == panel.h, show(open.box))

local tracks = rectsOf(open, "track")
local knobs = rectsOf(open, "knob")
check("each option is a switch", #tracks == 2 and #knobs == 2)
check("the switches are one under the other", tracks[1].x == tracks[2].x and tracks[1].y > tracks[2].y, show(tracks))
check("a switch that is off has its knob left, and one that is on has it right", knobs[1].x < knobs[2].x, show(knobs))
check("each switch's label is left of it", (function()
	for i, s in ipairs({ "Names", "Others" }) do
		local found = false
		for _, t in ipairs(open.texts) do
			if t.text == s and t.x < tracks[i].x and math.abs(t.y - (tracks[i].y + tracks[i].h / 2)) < 0.001 then
				found = true
			end
		end
		if not found then
			return false
		end
	end
	return true
end)(), show(open.texts))
check("a whole row clicks its switch", PANEL.hit(open, panel.x + 2, tracks[1].y + tracks[1].h / 2) == "names" and PANEL.hit(open, tracks[2].x + 2, tracks[2].y + 2) == "others")
check("the joined tab still hides the bones", PANEL.hit(open, joined.x + 2, joined.y + 2) == "toggle")
check("the panel's background is over the panel", PANEL.hit(open, panel.x + panel.w - 1, panel.y + 1) == "panel")
check("nothing else is", PANEL.hit(open, 10, 10) == nil)

local tinted = PANEL.layout(state({ showing = true, accent = { 0.5, 0.1, 0.1, 1 } }), measure, VIEW, WORDS)
check("a switch that is on takes the accent, one that is off does not", support.same(rectsOf(tinted, "track")[2].color, { 0.5, 0.1, 0.1, 1 }) and not support.same(rectsOf(tinted, "track")[1].color, { 0.5, 0.1, 0.1, 1 }))

local scaled = PANEL.layout(state({ showing = true }), measure, { w = 3840, h = 2160 }, WORDS)
check("sizes follow the view's height", rectsOf(scaled, "panel")[1].h == panel.h * 2, show(rectsOf(scaled, "panel")[1]))

--------------------------------------------------------------------------------
-- packing
--------------------------------------------------------------------------------

local verts = PANEL.pack({ { x = 1, y = 2, w = 3, h = 4, color = { 0.1, 0.2, 0.3, 0.4 }, radius = 2, square = 6 } })
check("a rect is two triangles", #verts == 6 * PANEL.STRIDE)
check("each vertex carries its shape", verts[9] == 3 and verts[10] == 4 and verts[11] == 2 and verts[12] == 6, show({ verts[9], verts[10], verts[11], verts[12] }))
check("the third vertex is the top right corner", verts[2 * PANEL.STRIDE + 1] == 4 and verts[2 * PANEL.STRIDE + 2] == 6)

--------------------------------------------------------------------------------
-- keeping out of the blueprint panel's way
--------------------------------------------------------------------------------

local box = { x = 1800, y = 700, w = 100, h = 60 }
check("with nothing in the way it stays", PANEL.avoid(box, {}, VIEW.h, 4) == 0)
check("a box elsewhere is no reason to move", PANEL.avoid(box, { { x = 0, y = 700, w = 300, h = 300 } }, VIEW.h, 4) == 0)
local down = PANEL.avoid(box, { { x = 1600, y = 720, w = 320, h = 300 } }, VIEW.h, 4)
check("covered near its top, it moves down, the shorter way clear", down == 720 - 4 - 60 - 700, tostring(down))
local up = PANEL.avoid(box, { { x = 1600, y = 600, w = 320, h = 120 } }, VIEW.h, 4)
check("covered near its bottom, it moves up, the shorter way clear", up == 720 + 4 - 700, tostring(up))
local edge = PANEL.avoid({ x = 1800, y = 10, w = 100, h = 60 }, { { x = 1600, y = 0, w = 320, h = 50 } }, VIEW.h, 4)
check("a move that would leave the view is not taken", edge == 50 + 4 - 10, tostring(edge))
local twoOthers = PANEL.avoid(box, { { x = 1600, y = 650, w = 320, h = 100 }, { x = 1600, y = 754, w = 320, h = 100 } }, VIEW.h, 4)
check("it moves past a second box rather than onto it", twoOthers ~= nil and (700 + twoOthers >= 858 or 700 + twoOthers + 60 <= 646), tostring(twoOthers))
local tall, left = PANEL.avoid(box, { { x = 1600, y = 0, w = 320, h = 1080 } }, VIEW.h, 4)
check("with nowhere up or down clear, it moves left of the other", tall == nil and left == 1600 - 4 - 1900, tostring(left))
check("an empty box in the list is skipped", PANEL.avoid(box, { { x = 1800, y = 700, w = 0, h = 0 } }, VIEW.h, 4) == 0)

local nudged = PANEL.layout(state({ showing = true, nudge = -200 }), measure, VIEW, WORDS)
check("a nudge moves the tab and the panel together", rectsOf(nudged, "opener")[1].y == joined.y - 200 and rectsOf(nudged, "panel")[1].y == panel.y - 200)
local shifted = PANEL.layout(state({ showing = true, shift = -300 }), measure, VIEW, WORDS)
check("a shift moves them left", rectsOf(shifted, "panel")[1].x == panel.x - 300 and rectsOf(shifted, "opener")[1].x == joined.x - 300)

support.report()
