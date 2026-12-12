-- The skeleton widget's panel, laid out the way the blueprint widget lays out
-- its own: a vertical tab against the right edge of the view that shows the
-- bones, and while they show, a panel joined to the tab's right holding a
-- switch for each option, one under the other.
--
-- Nothing here calls the engine. layout() returns rects, texts and hits in
-- screen pixels, measured up from the bottom of the view, for the widget to
-- draw, and avoid() says how far to move them out of another panel's way.

local M = {}

-- Sizes for a view 1080 pixels tall, as the blueprint widget's are
M.PAD = 8
M.GAP = 4
M.LINE = 24
M.SMALL = 10
M.RADIUS = 8
M.BUTTON_RADIUS = 4
M.BASE_HEIGHT = 1080
-- A switch's track and the knob inside it
M.TRACK_W = 26
M.TRACK_H = 14
M.KNOB = 10
-- Where the tab's bottom sits, as a share of the view's height: where the
-- Bones button sat before the panel
M.TAB_BOTTOM = 0.68

-- The blueprint widget's colours, so the two panels match
local C = {
	panel = { 0.07, 0.08, 0.10, 0.94 },
	track = { 0.16, 0.18, 0.22, 1 },
	text = { 1, 1, 1, 1 },
	title = { 0.66, 0.68, 0.72, 1 },
	dim = { 0.72, 0.74, 0.78, 1 },
}
M.COLORS = C

local function lift(color)
	return { math.min(1, color[1] + 0.1), math.min(1, color[2] + 0.1), math.min(1, color[3] + 0.1), color[4] }
end

--- Lay the tab and the panel out.
-- @param state table showing, and switches, a list of { label, on, action };
--   hover the action under the cursor, accent the colour of a switch that is
--   on, and nudge pixels up or down out of another panel's way
-- @param measure function(text, size) -> width in pixels
-- @param view table w, h of the screen
-- @param words table title, what the tab says
-- @return table rects, texts and hits, and box round all of it. Each rect is
--   { x, y, w, h, color, kind, radius, square? } with square the corners left
--   unrounded: 1 bottom left, 2 bottom right, 4 top right and 8 top left. Each
--   text is { x, y, size, text, color, rotate? } with y the middle of its
--   capitals, each hit { x, y, w, h, action }.
function M.layout(state, measure, view, words)
	local L = { rects = {}, texts = {}, hits = {} }
	local S = view.h / M.BASE_HEIGHT
	local PAD, GAP, LINE, SMALL = M.PAD * S, M.GAP * S, M.LINE * S, M.SMALL * S
	local TRACK_W, TRACK_H, KNOB = M.TRACK_W * S, M.TRACK_H * S, M.KNOB * S
	local nudge = state.nudge or 0

	local function hovered(action)
		return state.hover ~= nil and state.hover == action
	end
	local function rect(x, y, w, h, color, kind, radius, square)
		L.rects[#L.rects + 1] = { x = x, y = y, w = w, h = h, color = color, kind = kind, radius = radius, square = square }
	end
	local function hit(x, y, w, h, action)
		L.hits[#L.hits + 1] = { x = x, y = y, w = w, h = h, action = action }
	end

	-- Edges on whole pixels, so the tab and the panel share an edge with no
	-- seam where each would half cover the pixel between them.
	local tabW = math.floor(LINE + 0.5)
	local tabH = math.floor(measure(words.title, SMALL) + 2 * PAD + 0.5)
	-- moved left, when no move up or down clears another panel
	local right = math.floor(view.w - PAD + (state.shift or 0))
	local tabX = right - tabW
	local tabY = math.floor(math.max(0, math.min(view.h - tabH, view.h * M.TAB_BOTTOM + nudge)))

	local panelW, panelH, px, py = 0, 0, 0, 0
	if state.showing then
		local labelW = 0
		for _, s in ipairs(state.switches) do
			labelW = math.max(labelW, measure(s.label, SMALL))
		end
		panelW = math.floor(PAD + labelW + 3 * GAP + TRACK_W + PAD)
		-- at least as tall as the tab, so the tab joins it along its whole side
		panelH = math.max(tabH, math.floor(2 * PAD + #state.switches * LINE + 0.5))
		px = right - panelW
		py = tabY + tabH - panelH
		if py < 0 then
			py = 0
		end
		tabX = px - tabW
		rect(px, py, panelW, panelH, C.panel, "panel", M.RADIUS * S, py + panelH == tabY + tabH and 8 or nil)
	end

	-- the tab: on its own it is rounded all round and lifts under the cursor,
	-- and joined to the panel its right corners are square and only its label
	-- lifts, so it reads as part of the panel
	local toggle = "toggle"
	local fill = (hovered(toggle) and not state.showing) and lift(C.panel) or C.panel
	rect(tabX, tabY, tabW, tabH, fill, "opener", M.BUTTON_RADIUS * S, state.showing and 6 or nil)
	L.texts[#L.texts + 1] = {
		x = tabX + tabW / 2,
		y = tabY + tabH - PAD,
		size = SMALL,
		text = words.title,
		color = hovered(toggle) and C.text or C.title,
		rotate = -90,
	}
	hit(tabX, tabY, tabW, tabH, toggle)

	if state.showing then
		-- each option a row: its label, and a switch at the right, the knob
		-- right and the track in the accent when on. The whole row clicks.
		local top = py + panelH - PAD
		for i, s in ipairs(state.switches) do
			local rowY = top - i * LINE
			local mid = rowY + LINE / 2
			local hot = hovered(s.action)
			L.texts[#L.texts + 1] = { x = px + PAD, y = mid, size = SMALL, text = s.label, color = (s.on or hot) and C.text or C.dim }
			local trackX = px + panelW - PAD - TRACK_W
			local base = s.on and (state.accent or C.track) or C.track
			rect(trackX, mid - TRACK_H / 2, TRACK_W, TRACK_H, hot and lift(base) or base, "track", TRACK_H / 2)
			local inset = (TRACK_H - KNOB) / 2
			local knobX = s.on and trackX + TRACK_W - inset - KNOB or trackX + inset
			rect(knobX, mid - KNOB / 2, KNOB, KNOB, s.on and C.text or C.dim, "knob", KNOB / 2)
			hit(px, rowY, panelW, LINE, s.action)
		end
		L.box = { x = tabX, y = py, w = tabW + panelW, h = panelH }
	else
		L.box = { x = tabX, y = tabY, w = tabW, h = tabH }
	end
	return L
end

--- What a point is over: the action of a hit, "panel" over the panel's
-- background, or nil.
function M.hit(L, x, y)
	for i = #L.hits, 1, -1 do
		local h = L.hits[i]
		if x >= h.x and x < h.x + h.w and y >= h.y and y < h.y + h.h then
			return h.action
		end
	end
	local b = L.box
	if b and x >= b.x and x < b.x + b.w and y >= b.y and y < b.y + b.h then
		return "panel"
	end
	return nil
end

--- Floats per vertex in pack(): position 2, uv 2, colour 4, shape 4.
M.STRIDE = 12

--- Flatten rects into triangles for the vertex buffer, six vertices each.
-- The shape is the rect's width, height, corner radius and square corners,
-- which the shader rounds the corners with.
-- @return number[] vertices, STRIDE floats each
function M.pack(rects)
	local out = {}
	local n = 0
	for _, r in ipairs(rects) do
		local c = r.color
		local x1, y1 = r.x + r.w, r.y + r.h
		for _, p in ipairs({ { r.x, r.y, 0, 0 }, { x1, r.y, 1, 0 }, { x1, y1, 1, 1 }, { r.x, r.y, 0, 0 }, { x1, y1, 1, 1 }, { r.x, y1, 0, 1 } }) do
			out[n + 1], out[n + 2], out[n + 3], out[n + 4] = p[1], p[2], p[3], p[4]
			out[n + 5], out[n + 6], out[n + 7], out[n + 8] = c[1], c[2], c[3], c[4]
			out[n + 9], out[n + 10], out[n + 11], out[n + 12] = r.w, r.h, r.radius or 0, r.square or 0
			n = n + M.STRIDE
		end
	end
	return out
end

local function overlaps(a, b)
	return a.x < b.x + b.w and b.x < a.x + a.w and a.y < b.y + b.h and b.y < a.y + a.h
end

--- How far to move a box up or down so that it covers none of the others:
-- 0 when it is clear where it is, otherwise the nearest move that keeps it in
-- the view, which puts it just above or just below one of the others.
-- @param box table x, y, w, h where the box is with no move
-- @param others table[] the boxes to keep clear of, nil ones skipped
-- @param viewH number the view's height
-- @param gap number pixels to leave between the box and another
-- @return number the move up, or nil when nowhere up or down is clear
-- @return number the move left when nowhere up or down is clear: to just
--   left of every other box the box covers
function M.avoid(box, others, viewH, gap)
	local list = {}
	for _, o in pairs(others) do
		if type(o) == "table" and o.w and o.w > 0 and o.h > 0 then
			list[#list + 1] = o
		end
	end
	local function clear(dy)
		local moved = { x = box.x, y = box.y + dy, w = box.w, h = box.h }
		if moved.y < 0 or moved.y + moved.h > viewH then
			return false
		end
		for _, o in ipairs(list) do
			if overlaps(moved, o) then
				return false
			end
		end
		return true
	end
	if clear(0) then
		return 0
	end
	local tries = {}
	for _, o in ipairs(list) do
		tries[#tries + 1] = o.y + o.h + gap - box.y
		tries[#tries + 1] = o.y - gap - box.h - box.y
	end
	-- the bottom and top of the view as well, for a box pushed past an edge
	tries[#tries + 1] = -box.y
	tries[#tries + 1] = viewH - box.h - box.y
	table.sort(tries, function(a, b)
		return math.abs(a) < math.abs(b)
	end)
	for _, dy in ipairs(tries) do
		if clear(dy) then
			return dy
		end
	end
	local dx = 0
	for _, o in ipairs(list) do
		if overlaps(box, o) then
			dx = math.min(dx, o.x - gap - (box.x + box.w))
		end
	end
	return nil, dx
end

return M
