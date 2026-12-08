-- The timeline (issue #3798): the keys, the knob, the buttons, what it shows,
-- where it sits and what it remembers. The engine here is a stand-in, so this
-- shows the logic and the arithmetic and nothing about how the bar looks.

-- The engine runs plain Lua 5.1, which has no tracing compiler. LuaJIT's builds
-- traces as a loop gets hot, and those are memory the count of what a draw
-- allocates would show.
if jit then
	jit.off()
end

local here = arg[0]:match("^(.*)/[^/]+$") or "."
local t = dofile(here .. "/support.lua")

local MODULE = t.root() .. "/luaui/rewind_timeline/coilbox_timeline.lua"
-- What the timeline says, in English.
local TEXT = dofile(t.root() .. "/luaui/rewind_timeline/strings.lua").en
local WIDGET = t.root() .. "/luaui/widgets/coilbox_rewind_timeline.lua"

-- Key codes as `widget:KeyPress` is given them, from
-- cont/LuaUI/Headers/keysym.h.lua in RecoilEngine. A printable key's code is
-- its character's.
local CODES = { space = 32, left = 276, right = 275, home = 278, ["end"] = 279, escape = 27, shift = 304 }
for _, char in ipairs({ "r", "p", "a", "g", ",", ".", "[", "]", "-", "=", "+" }) do
	CODES[char] = char:byte()
end
local NAMES = {}
for name, code in pairs(CODES) do
	NAMES[code] = name
end

local NONE = { alt = false, ctrl = false, meta = false, shift = false }
local SHIFT = { alt = false, ctrl = false, meta = false, shift = true }

--- A track of 3,000 frames at 30 a second, which is 100 seconds, starting at
-- frame 600 as a recording that began 20 seconds into a match would.
local function params()
	return {
		coilbox_rewind_frame = 600,
		coilbox_rewind_playing = 1,
		coilbox_rewind_direction = 1,
		coilbox_rewind_speed = 1,
		coilbox_rewind_first_frame = 600,
		coilbox_rewind_last_frame = 3600,
		coilbox_rewind_frames_per_second = 30,
	}
end

--- The slice of the engine the timeline uses. `e.sent` is every message, and
-- `e.box` is the rectangle that holds everything drawn since `e.clear()`.
local function engine(values, files)
	local e = { params = values, sent = {}, mouseX = 0, mouseY = 0, texts = {}, box = {} }
	function e.clear()
		e.texts = {}
		e.box.x1, e.box.y1, e.box.x2, e.box.y2 = math.huge, math.huge, -math.huge, -math.huge
		e.shapes = 0
	end
	e.clear()
	local box = e.box
	local function cover(x, y)
		if x < box.x1 then
			box.x1 = x
		end
		if x > box.x2 then
			box.x2 = x
		end
		if y < box.y1 then
			box.y1 = y
		end
		if y > box.y2 then
			box.y2 = y
		end
	end
	e.Spring = {
		GetGameRulesParam = function(name)
			return e.params[name]
		end,
		SendLuaRulesMsg = function(message)
			e.sent[#e.sent + 1] = message
		end,
		GetMouseState = function()
			return e.mouseX, e.mouseY, false, false, false
		end,
		GetKeyCode = function(name)
			return CODES[name] or -1
		end,
		GetKeySymbol = function(code)
			return NAMES[code] or string.format("0x%x", code)
		end,
		-- Where the widget reads the language from (issue #4597).
		GetModOptions = function()
			return e.modOptions or {}
		end,
		GetConfigString = function(_, default)
			return e.configLanguage or default
		end,
	}
	e.gl = {
		Color = function() end,
		Texture = function() end,
		Rect = function(x1, y1, x2, y2)
			e.shapes = e.shapes + 1
			cover(x1, y1)
			cover(x2, y2)
		end,
		Vertex = cover,
		BeginEnd = function(_, emit, ...)
			e.shapes = e.shapes + 1
			emit(...)
		end,
		-- A width in multiples of the font size, as the engine gives it.
		GetTextWidth = function(text)
			return #text * 0.5
		end,
		-- The height of the text and how far it hangs below the baseline, in
		-- multiples of the font size. A capital of the stand-in font is 0.7.
		GetTextHeight = function()
			return 0.7, 0, 1
		end,
		Text = function(text, x, y, size, options)
			-- Where the text's baseline was put, which `x` says `y` is.
			e.texts[text] = options:find("x", 1, true) and y or true
			local width = #text * 0.5 * size
			local left = x
			if options:find("c", 1, true) then
				left = x - width / 2
			elseif options:find("r", 1, true) then
				left = x - width
			end
			cover(left, y - 0.2 * size)
			cover(left + width, y + 0.8 * size)
		end,
	}
	e.GL = { TRIANGLE_FAN = 6, LINE_LOOP = 2, TRIANGLES = 4 }
	e.VFS = {
		ZIP = "z",
		FileExists = function(path)
			return files ~= nil and files[path] ~= nil
		end,
		Include = function(path)
			return files[path]()
		end,
	}
	return e
end

local Timeline
do
	local chunk = assert(loadfile(MODULE))
	setfenv(chunk, t.unsyncedEnv())
	Timeline = chunk()
end

--- A timeline in a view of `vsx` by `vsy`, having read the parameters.
local function timeline(e, vsx, vsy)
	local tl = Timeline.new({ text = TEXT, Spring = e.Spring, gl = e.gl, GL = e.GL, VFS = e.VFS })
	tl:resize(vsx or 1920, vsy or 1080)
	tl:read()
	return tl
end

local function middle(rect)
	return (rect.x1 + rect.x2) / 2, (rect.y1 + rect.y2) / 2
end

local function click(tl, rect)
	local x, y = middle(rect)
	local taken = tl:mousePress(x, y, 1)
	tl:mouseRelease(x, y, 1)
	return taken
end

-- Every key of the replay page's table sends the player its message.

do
	local rows = {
		{ "Space", "space", NONE, "toggle" },
		{ "R", "r", NONE, "reverse" },
		{ "Left", "left", NONE, "step -30" },
		{ "Right", "right", NONE, "step 30" },
		{ "Shift and Left", "left", SHIFT, "step -300" },
		{ "Shift and Right", "right", SHIFT, "step 300" },
		{ "Comma", ",", NONE, "step -1" },
		{ "Full stop", ".", NONE, "step 1" },
		{ "Home", "home", NONE, "seek 600" },
		{ "End", "end", NONE, "seek 3600" },
		{ "Minus", "-", NONE, "slower" },
		{ "Equals", "=", NONE, "faster" },
		{ "Plus", "+", NONE, "faster" },
		{ "Shift and equals, which types a plus", "=", SHIFT, "faster" },
		{ "Shift and R", "r", SHIFT, "reverse" },
	}
	for _, row in ipairs(rows) do
		local e = engine(params())
		local tl = timeline(e)
		t.same(row[1] .. " is taken", tl:keyPress(CODES[row[2]], row[3], false), true)
		t.same(row[1] .. " sends one message", #e.sent, 1)
		t.same(row[1] .. " sends " .. row[4], e.sent[1], "coilbox_rewind:" .. row[4])
	end
end

-- A key held with Ctrl, Alt or Meta is somebody else's, and so is a key the
-- table does not have.

do
	local e = engine(params())
	local tl = timeline(e)
	for _, held in ipairs({ "ctrl", "alt", "meta" }) do
		local mods = { alt = false, ctrl = false, meta = false, shift = false }
		mods[held] = true
		t.same("Space with " .. held .. " is left alone", tl:keyPress(CODES.space, mods, false), false)
		t.same("Left with " .. held .. " is left alone", tl:keyPress(CODES.left, mods, false), false)
	end
	t.same("a key the table does not have is left alone", tl:keyPress(CODES.a, NONE, false), false)
	t.same("and none of them sent anything", #e.sent, 0)
end

-- A held key repeats a step and does not repeat a toggle, and is taken either
-- way so that the game's binding does not get the repeats.

do
	local e = engine(params())
	local tl = timeline(e)
	t.same("a repeat of Space is taken", tl:keyPress(CODES.space, NONE, true), true)
	t.same("a repeat of R is taken", tl:keyPress(CODES.r, NONE, true), true)
	t.same("and neither toggles again", #e.sent, 0)
	t.same("a repeat of Right is taken", tl:keyPress(CODES.right, NONE, true), true)
	t.same("and steps again", e.sent[1], "coilbox_rewind:step 30")
end

-- The key that switches the queued building ghosts (issue #3804). The ghosts
-- are another widget's, which offers its switch in WG. The timeline sends the
-- player nothing for it.

do
	local e = engine(params())
	local switched = 0
	local WG = {}
	local function made()
		local tl = Timeline.new({ text = TEXT, Spring = e.Spring, gl = e.gl, GL = e.GL, VFS = e.VFS, WG = WG })
		tl:resize(1920, 1080)
		tl:read()
		return tl
	end
	local tl = made()
	t.same("with no ghosts widget G is left to the game", tl:keyPress(CODES.g, NONE, false), false)
	WG.coilboxRewindGhosts = {
		toggle = function()
			switched = switched + 1
			return true
		end,
	}
	t.same("with one G is taken", tl:keyPress(CODES.g, NONE, false), true)
	t.same("and switches the ghosts", switched, 1)
	t.same("a held G is taken", tl:keyPress(CODES.g, NONE, true), true)
	t.same("and does not switch them again", switched, 1)
	t.same("G with Ctrl is left alone", tl:keyPress(CODES.g, { alt = false, ctrl = true, meta = false, shift = false }, false), false)
	t.same("the player is sent nothing", #e.sent, 0)
	t.same("a timeline given no WG leaves G alone", Timeline.new({ text = TEXT, Spring = e.Spring, gl = e.gl, GL = e.GL }):keyPress(CODES.g, NONE, false), false)

	tl:draw()
	click(tl, tl.rects.help)
	e.clear()
	tl:draw()
	t.check("the key list says what G does", e.texts["Show queued buildings"])
	t.check("and the key", e.texts["G"])
	e.clear()
	click(tl, tl.rects["row:ghosts"])
	t.same("a click on its row waits for a key", tl.listening, "ghosts")
	tl:keyPress(CODES.a, NONE, false)
	t.same("the next key is the new one", tl:keyPress(CODES.a, NONE, false), true)
	t.same("and it switches the ghosts", switched, 2)
	t.same("G no longer does", tl:keyPress(CODES.g, NONE, false), false)
	t.check("the new key is saved with the others", tl:config().keys.ghosts[1].key == "a")
end

-- A game with no player has no timeline.

do
	local e = engine({})
	local tl = timeline(e)
	t.same("with no player, the read says so", tl:read(), false)
	t.same("a key is left alone", tl:keyPress(CODES.space, NONE, false), false)
	t.same("the pointer is over nothing", tl:isAbove(960, 40), false)
	t.same("a press is left alone", tl:mousePress(960, 40, 1), false)
	tl:draw()
	t.same("and nothing is drawn", e.shapes, 0)
	t.same("nothing is sent", #e.sent, 0)
end

-- Dragging the knob seeks: both ends, the middle, and past either end.

do
	local e = engine(params())
	local tl = timeline(e)
	local bar = tl.rects.bar
	local y = (bar.y1 + bar.y2) / 2
	t.same("a press on the bar is taken", tl:mousePress(bar.x1, y, 1), true)
	t.same("the player is told a drag has begun before the first seek of it (issue #4009)", e.sent[#e.sent - 1], "coilbox_rewind:drag 1")
	t.same("the left end is the first frame", e.sent[#e.sent], "coilbox_rewind:seek 600")
	tl:mouseMove(bar.x2, y)
	t.same("the right end is the last frame", e.sent[#e.sent], "coilbox_rewind:seek 3600")
	tl:mouseMove((bar.x1 + bar.x2) / 2, y)
	t.same("the middle is the middle frame", e.sent[#e.sent], "coilbox_rewind:seek 2100")
	tl:mouseMove(bar.x1 + (bar.x2 - bar.x1) / 4, y + 400)
	t.same("a quarter along is a quarter in, wherever the pointer is up and down", e.sent[#e.sent], "coilbox_rewind:seek 1350")
	tl:mouseMove(bar.x1 - 500, y)
	t.same("left of the bar is held at the first frame", e.sent[#e.sent], "coilbox_rewind:seek 600")
	tl:mouseMove(bar.x2 + 500, y)
	t.same("right of the bar is held at the last frame", e.sent[#e.sent], "coilbox_rewind:seek 3600")
	local before = #e.sent
	tl:mouseMove(bar.x2 + 600, y)
	t.same("a move that lands on the same frame sends nothing", #e.sent, before)
	tl:mouseRelease(bar.x2, y, 1)
	t.same("letting go tells the player the drag has ended", e.sent[#e.sent], "coilbox_rewind:drag 0")
	t.same("and that is all it sends", #e.sent, before + 1)
	before = #e.sent
	tl:mouseMove(bar.x1, y)
	t.same("a move after the release seeks nothing", #e.sent, before)
	t.same("a right click on the bar does not seek", tl:mousePress(bar.x1, y, 3) and #e.sent, before)
	tl:mouseRelease(bar.x1, y, 3)
	t.same("and a release with no drag says nothing of one", #e.sent, before)

	local drags = 0
	for _, text in ipairs(e.sent) do
		if text == "coilbox_rewind:drag 1" then
			drags = drags + 1
		end
	end
	t.same("a drag begins once, however far the knob goes", drags, 1)
end

-- Moving the panel is not a drag of the knob.

do
	local e = engine(params())
	local tl = timeline(e)
	local panel = tl.rects.panel
	tl:mousePress(panel.x1 + 2, panel.y1 + 2, 1)
	tl:mouseMove(panel.x1 + 40, panel.y1 + 40)
	tl:mouseRelease(panel.x1 + 40, panel.y1 + 40, 1)
	t.same("moving the panel sends the player nothing", #e.sent, 0)
end

-- The knob is where the frame is.

do
	local e = engine(params())
	local tl = timeline(e)
	local bar = tl.rects.bar
	t.same("at the first frame the knob is at the left end", tl:knobX(), bar.x1)
	e.params.coilbox_rewind_frame = 3600
	tl:read()
	t.same("at the last frame it is at the right end", tl:knobX(), bar.x2)
	e.params.coilbox_rewind_frame = 2100
	tl:read()
	t.same("half way it is in the middle", tl:knobX(), (bar.x1 + bar.x2) / 2)

	local one = params()
	one.coilbox_rewind_last_frame = 600
	local single = timeline(engine(one))
	t.same("a track of one frame puts the knob at the left end", single:knobX(), single.rects.bar.x1)
end

-- The buttons.

do
	local e = engine(params())
	local tl = timeline(e)
	for _, row in ipairs({ { "toggle", "toggle" }, { "reverse", "reverse" }, { "slower", "slower" }, { "faster", "faster" } }) do
		t.same("the " .. row[1] .. " button takes the click", click(tl, tl.rects[row[1]]), true)
		t.same("and sends " .. row[2], e.sent[#e.sent], "coilbox_rewind:" .. row[2])
	end
	t.same("four clicks, four messages", #e.sent, 4)
	local x, y = middle(tl.rects.toggle)
	t.same("the pointer is over the panel", tl:isAbove(x, y), true)
	t.same("and not over the middle of the view", tl:isAbove(960, 540), false)
	t.same("a press away from the panel is left alone", tl:mousePress(960, 540, 1), false)
	t.check("a button says what it does and its key", tl:tooltip(x, y) == "Play or pause (Space)", tl:tooltip(x, y))
end

-- What it shows follows the parameters.

do
	local e = engine(params())
	local tl = timeline(e)
	tl:draw()
	t.check("the time starts at nothing, of the match's length", e.texts["0:00 / 1:40"], next(e.texts))
	t.check("the speed is shown", e.texts["1x"])
	e.params.coilbox_rewind_frame = 2715.5
	e.params.coilbox_rewind_speed = 0.5
	e.clear()
	tl:draw()
	t.check("the time is the frame's, in whole seconds", e.texts["1:10 / 1:40"], next(e.texts))
	t.check("half speed is shown", e.texts["0.5x"])
	e.params.coilbox_rewind_speed = 32
	e.params.coilbox_rewind_last_frame = 600 + 30 * 3725
	e.params.coilbox_rewind_frame = 600 + 30 * 3600
	e.clear()
	tl:draw()
	t.check("past an hour it shows hours", e.texts["1:00:00 / 1:02:05"], next(e.texts))
	t.check("the top speed is shown", e.texts["32x"])
	t.same("the timeline holds no playing state: it is the parameter", tl.playing, true)
	e.params.coilbox_rewind_playing = 0
	e.params.coilbox_rewind_direction = -1
	tl:draw()
	t.same("paused is read", tl.playing, false)
	t.same("backward is read", tl.direction, -1)
end

-- The note of issue #3802 is a parameter, and is drawn when the player sets it.

do
	local e = engine(params())
	local tl = timeline(e)
	tl:draw()
	local without = e.shapes
	e.params.coilbox_rewind_note = "Aiming is off on this engine"
	e.clear()
	tl:draw()
	t.check("a note is drawn", e.texts["Aiming is off on this engine"])
	t.check("in a panel of its own", e.shapes > without, e.shapes .. " against " .. without)
end

-- When playback refuses to start there is no player, and the note is all there
-- is to show (issue #3802).

do
	local note = "Playback needs engine 105.0 or later: no Spring.CreateUnit"
	local e = engine(params())
	e.params.coilbox_rewind_first_frame = nil
	e.params.coilbox_rewind_note = note
	local tl = timeline(e)
	tl:draw()
	t.check("with no player the note is drawn", e.texts[note])
	t.check("and nothing else is", e.texts["1x"] == nil and e.texts["?"] == nil)
	t.check("inside the view", e.box.x1 >= 0 and e.box.x2 <= 1920 and e.box.y1 >= 0 and e.box.y2 <= 1080)
	t.same("the timeline takes no press", tl:mousePress(960, 40, 1), false)
	t.same("and is not above anything", tl:isAbove(960, 40), false)
	e.params.coilbox_rewind_note = ""
	e.clear()
	tl:draw()
	t.same("an empty note takes it away, and nothing is drawn", next(e.texts), nil)
	e.params.coilbox_rewind_first_frame = 600
	tl:draw()
	t.check("the timeline comes back with a player", e.texts["1x"])
end

-- Where it sits: bottom centre, and inside the view at any size.

do
	for _, size in ipairs({ { 640, 480 }, { 1280, 720 }, { 1920, 1080 }, { 3840, 2160 }, { 1080, 1920 } }) do
		local vsx, vsy = size[1], size[2]
		local what = vsx .. " by " .. vsy
		local e = engine(params())
		e.params.coilbox_rewind_note = "Aiming is off on this engine"
		e.params.coilbox_rewind_last_frame = 600 + 30 * 36000
		local tl = timeline(e, vsx, vsy)
		local panel = tl.rects.panel
		t.same("at " .. what .. " the panel is centred", (panel.x1 + panel.x2) / 2, vsx / 2)
		t.check("at " .. what .. " it is near the bottom", panel.y1 > 0 and panel.y2 < vsy / 4, panel.y1 .. " to " .. panel.y2)
		tl:draw()
		local box = e.box
		t.check(
			"at " .. what .. " everything drawn is inside the view",
			box.x1 >= 0 and box.y1 >= 0 and box.x2 <= vsx and box.y2 <= vsy,
			string.format("%g, %g to %g, %g", box.x1, box.y1, box.x2, box.y2)
		)
		for _, id in ipairs({ "reverse", "toggle", "slower", "faster", "help", "bar" }) do
			local r = tl.rects[id]
			t.check(
				"at " .. what .. " " .. id .. " is inside the panel",
				r.x1 >= panel.x1 and r.x2 <= panel.x2 and r.y1 >= panel.y1 and r.y2 <= panel.y2 and r.x2 > r.x1 and r.y2 > r.y1
			)
		end
		local time = tl.rects.time
		t.check("at " .. what .. " the time does not run into the help button", time.x2 <= tl.rects.help.x1, time.x2 .. " against " .. tl.rects.help.x1)

		click(tl, tl.rects.help)
		e.clear()
		tl:draw()
		t.check(
			"at " .. what .. " the key list is inside the view too",
			box.x1 >= 0 and box.y1 >= 0 and box.x2 <= vsx and box.y2 <= vsy,
			string.format("%g, %g to %g, %g", box.x1, box.y1, box.x2, box.y2)
		)
	end
end

-- It stays to the right of the game's own panels along the bottom left of the
-- view (issue #5026). The game says how far they reach, and the timeline keeps a
-- margin clear of that. It does not shrink below what its buttons need, and a
-- panel the player has moved is where they put it.

do
	local function placed(vsx, vsy, reach, long)
		local e = engine(params())
		if long then
			e.params.coilbox_rewind_last_frame = 600 + 30 * 36000
		end
		local game = { reach = reach }
		local tl = Timeline.new({
			text = TEXT,
			Spring = e.Spring,
			gl = e.gl,
			GL = e.GL,
			VFS = e.VFS,
			keepClear = function()
				return game.reach
			end,
		})
		tl:resize(vsx, vsy)
		tl:read()
		return tl, e, game
	end

	local function buttons(tl)
		local left = math.huge
		for _, id in ipairs({ "reverse", "toggle", "slower", "faster", "help", "bar", "time" }) do
			left = math.min(left, tl.rects[id].x1)
		end
		return left
	end

	-- 1472 by 900 is the size the overlap was seen at, where the game's tooltip
	-- panel reached 505 pixels and the centred panel began at 469. The margin is
	-- 16 at 1080 high, and 13 at 900.
	local tl = placed(1472, 900, 505)
	t.same("the panel begins a margin to the right of the game's panels", tl.rects.panel.x1, 505 + 13)
	t.check("so every button is clear of them", buttons(tl) > 505, buttons(tl))
	t.check("and the panel is inside the view", tl.rects.panel.x2 <= 1472, tl.rects.panel.x2)

	local full = placed(1920, 1080, 658)
	t.same("at 1920 by 1080 it begins a margin past them", full.rects.panel.x1, 658 + 16)
	t.same("with the width it has centred", full.rects.panel.x2 - full.rects.panel.x1, 640)

	local free = placed(1920, 1080, 300)
	t.same("panels that end before the centred panel begins leave it centred", (free.rects.panel.x1 + free.rects.panel.x2) / 2, 960)
	for _, none in ipairs({ 0, -5, "wide", false }) do
		local tl2 = placed(1920, 1080, none)
		t.same("a reach of " .. tostring(none) .. " is no reach", (tl2.rects.panel.x1 + tl2.rects.panel.x2) / 2, 960)
	end
	local silent = placed(1920, 1080, nil)
	t.same("a game that says nothing leaves it centred", (silent.rects.panel.x1 + silent.rects.panel.x2) / 2, 960)

	-- The game's panels move, as when the viewer drags them in the game's layout
	-- mode, and the timeline follows on its next draw with no resize.
	local moving, e, game = placed(1472, 900, 505)
	moving:draw()
	game.reach = 120
	moving:draw()
	t.same("when the game's panels move away the panel comes back to the centre", (moving.rects.panel.x1 + moving.rects.panel.x2) / 2, 736)
	game.reach = 505
	e.clear()
	moving:draw()
	t.same("and goes out again when they come back", moving.rects.panel.x1, 505 + 13)
	t.check("everything drawn is inside the view", e.box.x1 >= 505 and e.box.x2 <= 1472, e.box.x1 .. " to " .. e.box.x2)

	-- Little room: the panel gives up width before it gives up the margin, down
	-- to what its buttons and a long time need, and then it stays centred.
	-- 640 by 480 is 0.75 scale, so a panel of 400 is 300 pixels.
	local narrow = placed(640, 480, 300, true)
	t.same("with less room the panel is narrower", narrow.rects.panel.x2 - narrow.rects.panel.x1, 640 - 12 - (300 + 12))
	t.check("and its time still ends before the help button", narrow.rects.time.x2 <= narrow.rects.help.x1, narrow.rects.time.x2 .. " against " .. narrow.rects.help.x1)
	t.check("and it is inside the view", narrow.rects.panel.x2 <= 640)
	local cramped = placed(640, 480, 340, true)
	t.same("with too little room it stays centred", (cramped.rects.panel.x1 + cramped.rects.panel.x2) / 2, 320)

	-- The key list and a note stay with the panel.
	local help = placed(1472, 900, 505)
	click(help, help.rects.help)
	help:draw()
	t.check("the key list is to the right of the game's panels too", help.rects.helpPanel.x1 > 505, help.rects.helpPanel.x1)

	-- A panel the viewer has moved is where they put it.
	local kept = placed(1472, 900, 505)
	kept:setConfig({ x = 0.2, y = 0.05 })
	t.same("a panel the viewer moved is not pushed", (kept.rects.panel.x1 + kept.rects.panel.x2) / 2, math.floor(0.2 * 1472 + 0.5))
end

-- It can be moved, and remembers where to.

do
	local e = engine(params())
	local tl = timeline(e)
	local panel = tl.rects.panel
	t.same("a fresh timeline has nothing to remember about its place", tl:config().x, nil)
	-- The gap between the time and the help button is empty panel.
	local gx, gy = (tl.rects.time.x2 + tl.rects.help.x1) / 2, (tl.rects.help.y1 + tl.rects.help.y2) / 2
	local x1, y1 = panel.x1, panel.y1
	t.same("a press on the panel itself is taken", tl:mousePress(gx, gy, 1), true)
	tl:mouseMove(gx + 300, gy + 500)
	tl:mouseRelease(gx + 300, gy + 500, 1)
	t.same("the panel moves across with the pointer", panel.x1, x1 + 300)
	t.same("and up with it", panel.y1, y1 + 500)
	t.same("moving it sends the player nothing", #e.sent, 0)

	local kept = tl:config()
	local again = timeline(engine(params()))
	again:setConfig(kept)
	t.same("the place is remembered across", again.rects.panel.x1, x1 + 300)
	t.same("and up", again.rects.panel.y1, y1 + 500)

	again:resize(800, 600)
	local small = again.rects.panel
	t.check("in a smaller view it is still inside", small.x1 >= 0 and small.y1 >= 0 and small.x2 <= 800 and small.y2 <= 600)

	tl:mousePress(gx + 300, gy + 500, 1)
	tl:mouseMove(gx + 5000, gy + 5000)
	tl:mouseRelease(gx + 5000, gy + 5000, 1)
	t.check("it cannot be dragged out of the view", panel.x2 <= 1920 and panel.y2 <= 1080, panel.x2 .. ", " .. panel.y2)

	again:setConfig({ x = "left", y = {} })
	t.same("a remembered place that is not a number is ignored", (again.rects.panel.x1 + again.rects.panel.x2) / 2, 400)
end

-- The keys can be changed.

do
	local e = engine(params())
	local tl = timeline(e)
	tl:setConfig({ keys = { toggle = { { key = "p" } }, back = { { key = "a", shift = true } } } })
	t.same("a key from the saved bindings is taken", tl:keyPress(CODES.p, NONE, false), true)
	t.same("and does its action", e.sent[1], "coilbox_rewind:toggle")
	t.same("the key it replaced is left alone", tl:keyPress(CODES.space, NONE, false), false)
	t.same("a binding that wants Shift is not taken without it", tl:keyPress(CODES.a, NONE, false), false)
	t.same("and is with it", tl:keyPress(CODES.a, SHIFT, false), true)
	t.same("an action the saved bindings do not name keeps its key", tl:keyPress(CODES.r, NONE, false), true)
	t.same("the saved bindings come back out", tl:config().keys.toggle[1].key, "p")

	local fresh = timeline(engine(params()))
	fresh:setConfig({ keys = { toggle = "space", reverse = { { key = 7 } }, nonsense = { { key = "p" } } } })
	t.same("saved bindings that are not bindings are ignored", fresh:keyPress(CODES.space, NONE, false), true)
	t.same("for each action", fresh:keyPress(CODES.r, NONE, false), true)
	t.same("and an action that does not exist binds nothing", fresh:keyPress(CODES.p, NONE, false), false)
end

-- Changing a key from the list: open it, click the row, press the key.

do
	local e = engine(params())
	local tl = timeline(e)
	t.same("the key list is closed to start with", tl.helpOpen, false)
	click(tl, tl.rects.help)
	t.same("the help button opens it", tl.helpOpen, true)
	tl:draw()
	t.check("it lists what a key does", e.texts["Play or pause"])
	t.check("and the key", e.texts["Space"])
	t.check("with both keys of an action that has two", e.texts["= or +"])
	t.check("and Shift where it is needed", e.texts["Shift+Left"])
	t.check("a key whose character is a speck is spelled out", e.texts["Comma"] and e.texts["Full stop"] and e.texts["Minus"])

	-- Every label of a row is on one baseline, half a capital below the row's
	-- middle, whatever letters it has. Centring each on its own letters put a
	-- comma where an apostrophe goes.
	local row = tl.rects["row:back"]
	local baseline = (row.y1 + row.y2) / 2 - 0.35 * tl.smallSize
	t.same("what a key does is on the row's baseline", e.texts["Back 1 second"], baseline)
	t.same("and so is the key", e.texts["Left"], baseline)

	-- Two rows share an edge, and a point on it is in one of them.
	local upper, lower = tl.rects["row:toggle"], tl.rects["row:reverse"]
	t.same("the rows of the list touch", upper.y1, lower.y2)
	tl:mousePress((upper.x1 + upper.x2) / 2, upper.y1, 1)
	t.same("a press on the edge two rows share is the lower row's", tl.listening, "reverse")
	tl:mousePress((upper.x1 + upper.x2) / 2, upper.y1, 1)
	t.same("and a second press there stops the wait", tl.listening, nil)

	click(tl, tl.rects["row:toggle"])
	t.same("a click on a row waits for a key", tl.listening, "toggle")
	t.same("Shift alone is not the key", tl:keyPress(CODES.shift, SHIFT, false), true)
	t.same("and it goes on waiting", tl.listening, "toggle")
	t.same("the next key is taken", tl:keyPress(CODES.p, NONE, false), true)
	t.same("without doing anything", #e.sent, 0)
	t.same("and it stops waiting", tl.listening, nil)
	tl:keyPress(CODES.p, NONE, false)
	t.same("the new key does the action", e.sent[1], "coilbox_rewind:toggle")
	t.same("the old key is left alone", tl:keyPress(CODES.space, NONE, false), false)
	e.clear()
	tl:draw()
	t.check("the list shows the new key", e.texts["P"])

	-- A key that another action has is taken from it.
	click(tl, tl.rects["row:reverse"])
	tl:keyPress(CODES.p, NONE, false)
	local sent = #e.sent
	tl:keyPress(CODES.p, NONE, false)
	t.same("a key given to a second action does only that one", e.sent[sent + 1], "coilbox_rewind:reverse")
	t.same("and nothing else", #e.sent, sent + 1)
	t.same("the first action is left with no key", #tl:config().keys.toggle, 0)

	click(tl, tl.rects["row:slower"])
	t.same("Escape is taken while waiting", tl:keyPress(CODES.escape, NONE, false), true)
	t.same("and stops the wait", tl.listening, nil)
	t.same("leaving the key as it was", tl:config().keys.slower[1].key, "-")

	click(tl, tl.rects.reset)
	t.same("the reset puts Space back", tl:keyPress(CODES.space, NONE, false), true)
	t.same("on play and pause", e.sent[#e.sent], "coilbox_rewind:toggle")
	t.same("and a timeline with the table's keys has none to remember", tl:config().keys, nil)

	t.same("Escape closes the list", tl:keyPress(CODES.escape, NONE, false), true)
	t.same("which is then closed", tl.helpOpen, false)
	t.same("and with the list closed Escape is the game's", tl:keyPress(CODES.escape, NONE, false), false)
end

-- Marks: the playback game can hold a list of them, and the keys go between.

do
	local files = {
		["coilbox_rewind/marks.lua"] = function()
			return { { frame = 2400 }, { frame = 900 }, { frame = 905 }, { frame = 3000 }, { frame = 99999 }, { frame = "x" }, 7 }
		end,
	}
	local e = engine(params(), files)
	local tl = timeline(e)
	e.params.coilbox_rewind_frame = 1000
	t.same("] is taken", tl:keyPress(CODES["]"], NONE, false), true)
	t.same("and seeks to the next mark", e.sent[#e.sent], "coilbox_rewind:seek 2400")
	t.same("[ is taken", tl:keyPress(CODES["["], NONE, false), true)
	t.same("and seeks to the mark before, which is the first of two that share a place on the bar", e.sent[#e.sent], "coilbox_rewind:seek 900")
	e.params.coilbox_rewind_frame = 3000
	local sent = #e.sent
	t.same("] at the last mark is taken", tl:keyPress(CODES["]"], NONE, false), true)
	t.same("and goes to the track's end, where a mark past it is held", e.sent[#e.sent], "coilbox_rewind:seek 3600")
	e.params.coilbox_rewind_frame = 3600
	sent = #e.sent
	tl:keyPress(CODES["]"], NONE, false)
	t.same("past which there is none", #e.sent, sent)
end

do
	local e = engine(params(), {
		["coilbox_rewind/marks.lua"] = function()
			return { { frame = -1, lane = "chat", text = "gl hf" } }
		end,
	})
	local tl = timeline(e)
	e.params.coilbox_rewind_frame = 900
	tl:keyPress(CODES["["], NONE, false)
	t.same("chat from before the match is a mark at the first frame", e.sent[#e.sent], "coilbox_rewind:seek 600")
end

do
	local e = engine(params())
	local tl = timeline(e)
	t.same("with no marks ] is left alone", tl:keyPress(CODES["]"], NONE, false), false)
	t.same("and so is [", tl:keyPress(CODES["["], NONE, false), false)
	t.same("neither seeks", #e.sent, 0)

	local broken = timeline(engine(params(), {
		["coilbox_rewind/marks.lua"] = function()
			error("not Lua")
		end,
	}))
	t.same("a marks file that fails to load is no marks", broken:keyPress(CODES["]"], NONE, false), false)
end

-- Drawing allocates nothing once what it shows has been seen.

do
	local e = engine(params())
	e.params.coilbox_rewind_note = "Aiming is off on this engine"
	local tl = timeline(e)
	click(tl, tl.rects.help)
	local bar = tl.rects.bar
	e.mouseX, e.mouseY = middle(tl.rects.toggle)
	local frames = 300
	local function play()
		for frame = 1, frames do
			-- Every frame of one second of the match, over and over, with the
			-- pointer moving across the bar. The time's text is made when the
			-- second it shows changes, which is not on a frame of these.
			e.params.coilbox_rewind_frame = 600 + frame % 30
			e.mouseX = bar.x1 + frame
			tl:draw()
		end
	end
	play()
	collectgarbage("collect")
	collectgarbage("stop")
	local before = collectgarbage("count")
	play()
	local grew = collectgarbage("count") - before
	collectgarbage("restart")
	t.same("300 draws inside one shown second allocate nothing, in kilobytes", grew, 0)
end

-- What it says comes from the table it is handed (issue #4597). A fixture
-- French table, with keys left out, stands for a half translated one.

do
	local I18N = dofile(t.root() .. "/luaui/rewind_timeline/coilbox_i18n.lua")
	local tables = dofile(t.root() .. "/luaui/rewind_timeline/strings.lua")
	tables.fr = { toggle = "Lecture ou pause", keySpace = "Espace", keys = "Touches", withShift = "Maj+%s" }
	local e = engine(params())
	local tl = Timeline.new({
		text = I18N.pick(tables, { coilbox_lang = "fr" }, ""),
		Spring = e.Spring,
		gl = e.gl,
		GL = e.GL,
	})
	tl:resize(1920, 1080)
	tl:read()
	t.same("a button's tooltip is in the language picked", tl:tooltip(middle(tl.rects.toggle)), "Lecture ou pause (Espace)")
	t.same("and so is the help button's", tl:tooltip(middle(tl.rects.help)), "Touches")
	t.same("a key the table lacks is in English", tl:tooltip(middle(tl.rects.reverse)), "Play the other way (R)")
	click(tl, tl.rects.help)
	e.clear()
	tl:draw()
	t.check("the key list says Shift the French way", e.texts["Maj+Left"], next(e.texts))
	t.check("and the reset button, which the table lacks, in English", e.texts["Reset keys"])

	-- The pseudo-locale is longer than English, and the key list widens to fit.
	local english = timeline(engine(params()))
	click(english, english.rects.help)
	local long = Timeline.new({ text = I18N.pick(tables, { coilbox_lang = "en-XA" }, ""), Spring = e.Spring, gl = e.gl, GL = e.GL })
	long:resize(1920, 1080)
	long:read()
	click(long, long.rects.help)
	local function width(r)
		return r.x2 - r.x1
	end
	t.check("a longer language gets a wider key list", width(long.rects.helpPanel) > width(english.rects.helpPanel),
		width(long.rects.helpPanel) .. " against " .. width(english.rects.helpPanel))
end

-- The widget file, loaded the way a widget handler loads one.

do
	local e = engine(params())
	local env = t.unsyncedEnv()
	env.widget = {}
	env.WG = {}
	env.Spring = e.Spring
	env.Spring.GetViewGeometry = function()
		return 1920, 1080
	end
	-- The playback's log file, which takes the widget's lines (issue #4032),
	-- and the engine's log, which the console shows.
	local opened, echoed = {}, 0
	env.Spring.Echo = function(line)
		echoed = echoed + 1
		e.line = line
	end
	env.io = {
		open = function(path, mode)
			opened[#opened + 1] = path .. " " .. mode
			return {
				write = function(_, line)
					e.line = line
				end,
				flush = function() end,
				close = function() end,
			}
		end,
	}
	env.gl, env.GL = e.gl, e.GL
	env.VFS = {
		ZIP = "z",
		FileExists = e.VFS.FileExists,
		Include = function(path, _, mode)
			assert(mode == "z", "the widget reads its module from somewhere other than the game")
			local chunk = assert(loadfile(t.root() .. "/" .. path))
			setfenv(chunk, env)
			return chunk()
		end,
	}
	local chunk = assert(loadfile(WIDGET))
	setfenv(chunk, env)
	chunk()
	local widget = env.widget
	local info = widget:GetInfo()
	t.same("the widget names itself", info.name, "Coilbox rewind timeline")
	t.same("it is on unless the player turns it off", info.enabled, true)
	t.same("it offers MIT or GPL", info.license, "MIT or GNU GPL, v2 or later")

	t.same("before it starts a key is left alone", widget:KeyPress(CODES.space, NONE, false), false)
	widget:SetConfigData({ keys = { toggle = { { key = "p" } } } })
	e.modOptions = { coilbox_lang = "en-XA" }
	widget:Initialize()
	local tip
	for y = 20, 80, 4 do
		for x = 0, 1920, 4 do
			tip = tip or (widget:GetTooltip(x, y) ~= "" and widget:GetTooltip(x, y)) or nil
		end
	end
	t.check("the widget draws in the language the mod option names", tip and tip:find("Þĺáý ţĥé óţĥéŕ ŵáý", 1, true), tip)
	t.same("a key reaches the timeline and is taken", widget:KeyPress(CODES.p, NONE, false), true)
	t.same("its message goes to the player", e.sent[1], "coilbox_rewind:toggle")
	t.same("the bindings set before it started are kept", widget:KeyPress(CODES.space, NONE, false), false)
	t.same("and are handed back to be saved", widget:GetConfigData().keys.toggle[1].key, "p")
	widget:DrawScreen()
	t.check("it draws", e.shapes > 0)
	t.same("the pointer over the bottom centre is over it", widget:IsAbove(960, 40), true)
	t.same("a press there is taken", widget:MousePress(960, 40, 1), true)
	widget:MouseMove(960, 300, 0, 260, 1)
	widget:MouseRelease(960, 300, 1)
	widget:ViewResize(1280, 720)
	widget:DrawScreen()
	local saved = widget:GetConfigData()
	t.check("its place is handed back to be saved", type(saved.x) == "number" and type(saved.y) == "number")
	widget:ViewResize()
	t.same("a resize that names no size asks the engine", widget:IsAbove(5, 5), false)

	-- From the top of the panel down, the first press that begins a drag is on
	-- the bar.
	local began = false
	for y = 1080, 1, -1 do
		local n = #e.sent
		widget:MousePress(960, y, 1)
		if e.sent[n + 1] == "coilbox_rewind:drag 1" then
			began = true
			break
		end
		widget:MouseRelease(960, y, 1)
	end
	t.same("a press on the bar begins a drag", began, true)
	widget:Shutdown()
	t.same("a widget switched off in the middle of a drag ends it", e.sent[#e.sent], "coilbox_rewind:drag 0")
end

-- The widget asks the game's adapter how far its panels reach (issue #5026),
-- through a hook that runs in the widget's environment, so `WG` is there.

do
	local ADAPTER = "coilbox_rewind/adapter.lua"
	local function started(adapter, vsx, vsy)
		local files = {}
		if adapter then
			files[ADAPTER] = adapter
		end
		local e = engine(params(), files)
		local env = t.unsyncedEnv()
		env.widget, env.WG = {}, {}
		env.Spring = e.Spring
		env.Spring.GetViewGeometry = function()
			return vsx, vsy
		end
		e.lines = {}
		env.Spring.Echo = function(line)
			e.lines[#e.lines + 1] = line
		end
		-- The widget's lines go to the playback's own log file.
		env.io = {
			open = function()
				return {
					write = function(_, line)
						e.lines[#e.lines + 1] = line
					end,
					flush = function() end,
					close = function() end,
				}
			end,
		}
		env.gl, env.GL = e.gl, e.GL
		env.VFS = {
			ZIP = "z",
			FileExists = e.VFS.FileExists,
			Include = function(path, _, mode)
				if files[path] then
					-- The engine runs the adapter in the widget's environment.
					local made = files[path]()
					for _, hook in pairs(type(made) == "table" and made.hooks or {}) do
						setfenv(hook, env)
					end
					return made
				end
				local chunk = assert(loadfile(t.root() .. "/" .. path))
				setfenv(chunk, env)
				return chunk()
			end,
		}
		local chunk = assert(loadfile(WIDGET))
		setfenv(chunk, env)
		chunk()
		env.widget:Initialize()
		return env, e
	end

	-- The hook reads the game's layout, as Splinter Faction's does.
	local env, e = started(function()
		return {
			hooks = {
				timelineClearance = function()
					return WG.reach
				end,
			},
		}
	end, 1472, 900)
	env.WG.reach = 505
	e.clear()
	env.widget:DrawScreen()
	t.check("a panel the adapter says is there keeps the timeline right of it", e.box.x1 >= 505 + 13, e.box.x1)
	env.WG.reach = 0
	e.clear()
	env.widget:DrawScreen()
	t.check("and with it gone the timeline is centred again", e.box.x1 < 505, e.box.x1)

	env, e = started(function()
		return { hooks = { timelineClearance = function() error("no layout here") end } }
	end, 1472, 900)
	e.clear()
	env.widget:DrawScreen()
	env.widget:DrawScreen()
	t.check("a hook that raises leaves the timeline centred", e.box.x1 < 505, e.box.x1)
	local raised = 0
	for _, line in ipairs(e.lines) do
		if line:find("timelineClearance hook raised", 1, true) then
			raised = raised + 1
		end
	end
	t.same("and is logged once", raised, 1)

	env, e = started(function()
		return { hooks = {} }
	end, 1472, 900)
	e.clear()
	env.widget:DrawScreen()
	t.check("an adapter with no such hook leaves it centred", e.box.x1 < 505, e.box.x1)

	env, e = started(function()
		error("not Lua")
	end, 1472, 900)
	e.clear()
	env.widget:DrawScreen()
	t.check("an adapter that cannot be read leaves it centred", e.box.x1 < 505, e.box.x1)

	env, e = started(nil, 1472, 900)
	e.clear()
	env.widget:DrawScreen()
	t.check("a game with no adapter leaves it centred", e.box.x1 < 505, e.box.x1)
end

-- What the widget needs from the engine (issue #3802). The table is the
-- widget's own, since the synced gadget cannot look at `gl` or the unsynced
-- `Spring`. The tests are made from it as the gadget's are.

do
	local Scan = dofile(here .. "/scan.lua")
	local PREFIX = "COILBOX_REWIND_TIMELINE "
	local ENGINE = t.root() .. "/luaui/rewind_timeline/coilbox_timeline_engine.lua"
	local chunk = assert(loadfile(ENGINE))
	setfenv(chunk, t.unsyncedEnv())
	local Table = chunk()

	local ids = {}
	for _, row in ipairs(Table.ROWS) do
		local label = "widget row " .. tostring(row.id)
		t.check(label .. " has an id nobody else has", type(row.id) == "string" and not ids[row.id])
		ids[row.id] = true
		t.check(label .. " names its calls", type(row.calls) == "table" and #row.calls > 0)
		t.check(label .. " says how it is checked", row.how == "presence" or row.how == "behaviour")
		t.check(label .. " says whether it is required", type(row.required) == "boolean")
		t.check(label .. " says what it is for, what happens without it and where", row.feature and row.without and row.used and true)
		t.check(label .. " names the engine that has it", type(row.since) == "string")
	end

	-- Every engine name the widget uses has a row, and every row is used.
	local allowed = Scan.setOf(Scan.callsOf(Table.ROWS), Table.ASSUMED)
	local used = {}
	-- The timeline's files only: the ghosts widget has a table of its own.
	local files = Scan.filesUnder(t.root() .. "/luaui/rewind_timeline")
	files[#files + 1] = WIDGET
	t.check("the scan found the widget's files", #files >= 3, #files)
	for _, path in ipairs(files) do
		for name in pairs(Scan.usedBy(path)) do
			used[name] = true
			t.check(path:match("[^/]+$") .. " uses " .. name .. ", which has a row", allowed[name], "add " .. name .. " to coilbox_timeline_engine.lua")
		end
	end
	for _, call in ipairs(Scan.callsOf(Table.ROWS)) do
		t.check(call .. " has a row and the widget uses it", used[call])
	end

	local function removeFrom(env, name)
		local parts = {}
		for part in name:gmatch("[^.]+") do
			parts[#parts + 1] = part
		end
		local holder = rawget(env, parts[1])
		for i = 2, #parts - 1 do
			holder = holder[parts[i]]
		end
		holder[parts[#parts]] = nil
	end

	--- The widget file, loaded as a handler loads it, on an engine without
	-- `removed`. Gives the widget, the stand-in engine and the lines logged.
	local MARKS = { ["coilbox_rewind/marks.lua"] = function()
		return { { frame = 1000 } }
	end }
	local function widgetScene(removed)
		local e = engine(params(), MARKS)
		local lines = {}
		local env = t.unsyncedEnv()
		env.widget = {}
		env.WG = {}
		env.Spring = e.Spring
		env.Spring.GetViewGeometry = function()
			return 1920, 1080
		end
		local opened = {}
		env.Spring.Echo = function(line)
			lines[#lines + 1] = line
			lines.echoed = (lines.echoed or 0) + 1
		end
		env.io = {
			open = function(path, mode)
				opened[#opened + 1] = path .. " " .. mode
				return {
					write = function(_, line)
						lines[#lines + 1] = line
					end,
					flush = function() end,
					close = function() end,
				}
			end,
		}
		env.gl, env.GL = e.gl, e.GL
		env.VFS = {
			ZIP = "z",
			FileExists = e.VFS.FileExists,
			Include = function(path, _, mode)
				assert(mode == env.VFS.ZIP, "the widget reads its module from somewhere other than the game")
				if MARKS[path] then
					return MARKS[path]()
				end
				local module = assert(loadfile(t.root() .. "/" .. path))
				setfenv(module, env)
				return module()
			end,
		}
		if removed then
			removeFrom(env, removed)
		end
		local file = assert(loadfile(WIDGET))
		setfenv(file, env)
		file()
		return env.widget, e, lines
	end

	do
		local widget, e, lines = widgetScene()
		widget:Initialize()
		widget:DrawScreen()
		t.same("with every call there the widget logs nothing", #lines, 0)
		t.check("and draws", e.shapes > 0)
		t.same("and marks are on", widget:KeyPress(CODES["]"], NONE, false), true)
		t.same("so the mark key seeks to the mark", e.sent[1], "coilbox_rewind:seek 1000")
	end

	for _, row in ipairs(Table.ROWS) do
		for _, call in ipairs(row.calls) do
			local label = "widget without " .. call
			local widget, e, lines = widgetScene(call)
			local ok, err = pcall(function()
				widget:Initialize()
				widget:DrawScreen()
				widget:ViewResize(1280, 720)
				widget:DrawScreen()
				widget:KeyPress(CODES.space, NONE, false)
				widget:IsAbove(960, 40)
				widget:MousePress(960, 40, 1)
				widget:MouseRelease()
			end)
			t.check(label .. " raises nothing", ok, err)
			local line = lines[1]
			t.same(label .. " logs one line", #lines, 1)
			t.same(label .. " in the playback's log file and not on the engine's log", lines.echoed, nil)
			t.check(label .. " starting with the widget's prefix", line ~= nil and line:sub(1, #PREFIX) == PREFIX, line)
			t.check(label .. " naming the call", line ~= nil and line:find("this engine has no " .. call, 1, true) ~= nil, line)
			t.check(label .. " and the engine that has it", line ~= nil and line:find("Engine " .. row.since .. " and later have it", 1, true) ~= nil, line)
			if row.required then
				t.check(label .. " the line says it cannot start", line ~= nil and line:find("cannot start", 1, true) ~= nil, line)
				t.same(label .. " nothing is drawn", e.shapes, 0)
				t.same(label .. " a key is left to the game", widget:KeyPress(CODES.space, NONE, false), false)
				t.same(label .. " the pointer is not over it", widget:IsAbove(960, 40), false)
				t.same(label .. " nothing is sent to the player", #e.sent, 0)
			else
				t.check(label .. " the line says " .. row.feature .. " is switched off", line ~= nil and line:find("Switched off: " .. row.feature .. ".", 1, true) ~= nil, line)
				t.check(label .. " the timeline still draws", e.shapes > 0)
				if row.id == "marks" then
					t.same(label .. " the mark key is left to the game", widget:KeyPress(CODES["]"], NONE, false), false)
				end
			end
		end
	end
end

t.report()
