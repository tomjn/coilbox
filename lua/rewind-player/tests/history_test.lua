-- Tests for the widget that shows a game's history widgets the frames before
-- the time a seek lands on (issue #5781), against a handler with the three
-- calls it makes and a resource bar that works an income out as Splinter
-- Faction's does.

local here = (arg and arg[0] or ""):match("^(.*)/[^/]*$") or "."
local t = dofile(here .. "/support.lua")

local WIDGET = t.root() .. "/luaui/widgets/coilbox_rewind_history.lua"
local BAR = "LuaUI/Widgets/gui_bastion_resourcebar.lua"

-- The match: 2 points until frame 1900, then 5 more at the start of each second.
local function pointsAt(frame)
	if frame < 1900 then
		return 2
	end
	return 2 + 5 * (math.floor((frame - 1900) / 30) + 1)
end

--- The resource bar's way of working an income out, over 150 frames.
local function resourceBar(env)
	local frameOf, paramOf = env.Spring.GetGameFrame, env.Spring.GetTeamRulesParam
	local bar = { samples = {}, last = -1, rate = 0, spends = 0, flash = 0 }
	local previous
	local function sample()
		local value = paramOf(0, "researchPoints") or 0
		if previous and value < previous then
			bar.spends = bar.spends + 1
			bar.flash = 1.5
			bar.samples = {}
		end
		previous = value
		local frame = frameOf()
		if frame ~= bar.last then
			bar.last = frame
			bar.samples[#bar.samples + 1] = { frame, value }
			while #bar.samples > 1 and frame - bar.samples[1][1] > 150 do
				table.remove(bar.samples, 1)
			end
			local first = bar.samples[1]
			if frame > first[1] then
				bar.rate = (value - first[2]) / ((frame - first[1]) / 30)
			end
		end
		return value
	end
	function bar:Initialize()
		self.shown = sample()
	end
	function bar:Update(dt)
		local value = sample()
		self.flash = math.max(0, self.flash - (dt or 0))
		-- It redraws only so often.
		if env.Spring.DiffTimers(0, 0) >= 0.1 then
			self.shown = value
		end
	end
	return bar
end

--- A playback with the history widget and a resource bar in it.
local function scene(options)
	options = options or {}
	local state = { engine = 1000, frame = 1860, seeks = 1 }
	local env = t.unsyncedEnv()
	env.widget = {}
	env.Game = { gameSpeed = 30 }
	env.Spring = {
		Echo = function(line)
			state.echoed = line
		end,
		GetGameFrame = function()
			return state.engine, 0
		end,
		-- No time passes for a widget's redraw unless a test says one has.
		DiffTimers = function()
			return state.due or 0
		end,
		GetTeamRulesParam = function(_, name)
			if name == "researchPoints" then
				return pointsAt(state.frame)
			end
		end,
		GetGameRulesParam = function(name)
			return ({
				coilbox_rewind_seeks = state.seeks,
				coilbox_rewind_frame = state.frame,
				coilbox_rewind_first_frame = 0,
			})[name]
		end,
	}

	local handler = { widgets = {}, knownWidgets = {}, loads = 0 }
	local function load(name, filename)
		local made = filename == BAR and resourceBar(env) or {}
		made.whInfo = { name = name, filename = filename, basename = filename:match("[^/]+$") }
		return made
	end
	function handler:RemoveWidget(widget)
		for i = #self.widgets, 1, -1 do
			if self.widgets[i] == widget then
				table.remove(self.widgets, i)
			end
		end
	end
	function handler:LoadWidget(filename, fromZip)
		assert(fromZip == true, "the file is loaded from where it was first loaded")
		self.loads = self.loads + 1
		for name, known in pairs(self.knownWidgets) do
			if known.filename == filename then
				return load(name, filename)
			end
		end
	end
	function handler:InsertWidget(widget)
		self.widgets[#self.widgets + 1] = widget
		if widget.Initialize then
			widget:Initialize()
		end
	end
	for name, filename in pairs({ ["Resource Bar"] = BAR, ["Players List"] = "LuaUI/Widgets/gui_bastion_playerslist.lua" }) do
		handler.knownWidgets[name] = { filename = filename, fromZip = true }
		handler:InsertWidget(load(name, filename))
	end
	env.widgetHandler = handler

	local track = {
		info = function()
			return { teamParams = { "supplyUsed", "researchPoints" } }
		end,
		windowOf = function()
			return 0
		end,
		seek = function()
			return {
				valueOf = function(_, _, code)
					return code == 257 and "points" or nil
				end,
				sampleValue = function(_, _, frame)
					return pointsAt(frame)
				end,
			}
		end,
	}
	env.VFS.ZIP = "z"
	env.VFS.FileExists = function()
		return options.adapter ~= false
	end
	env.VFS.Include = function(path)
		if path == "coilbox_rewind/adapter.lua" then
			return options.adapter or { historyWidgets = { ["GUI_Bastion_ResourceBar.lua"] = 150, ["gui_not_there.lua"] = 1 } }
		elseif path:find("coilbox_track_fetch", 1, true) then
			return {
				fromVFS = function()
					if options.noTrack then
						return nil, "the game holds no file"
					end
					return function() end
				end,
			}
		end
		return {
			VALUE = { PARAMETER = 256 },
			open = function()
				return track
			end,
		}
	end

	local chunk = assert(loadfile(WIDGET))
	setfenv(chunk, env)
	state.returned = chunk()
	state.env, state.handler = env, handler

	--- The bar the handler has now.
	function state.bar()
		for _, widget in ipairs(handler.widgets) do
			if widget.whInfo.filename == BAR then
				return widget
			end
		end
	end
	--- A draw frame of every widget, the history widget first.
	function state.draw()
		env.widget:Update()
		local bar = state.bar()
		if bar then
			bar:Update()
		end
	end
	--- Frames of play, at a speed of the track's frames each, backward when it is
	--- below 0.
	function state.play(frames, speed)
		for _ = 1, frames do
			state.engine, state.frame = state.engine + 1, state.frame + (speed or 1)
			state.draw()
		end
	end
	function state.seek(frame)
		state.engine, state.frame, state.seeks = state.engine + 1, frame, state.seeks + 1
		state.draw()
	end
	return state
end

do
	local played = scene()
	t.check("with widgets named it is a widget", played.returned ~= false)
	t.same("which asks for the handler itself", played.env.widget:GetInfo().handler, true)
	played.draw()
	played.play(2940 - 1860)
	local wanted = played.bar().rate
	t.same("played to, the income is the match's", wanted, 5)

	local seeked = scene()
	local frameCall, paramCall, timerCall = seeked.env.Spring.GetGameFrame, seeked.env.Spring.GetTeamRulesParam, seeked.env.Spring.DiffTimers
	seeked.draw()
	seeked.play(30)
	local old, loads = seeked.bar(), seeked.handler.loads
	seeked.seek(2850)
	t.check("a seek loads the bar again", seeked.bar() ~= old)
	t.same("and no other widget", seeked.handler.loads, loads + 1)
	t.same("which at once reads the income of the time", seeked.bar().rate, 5)
	t.same("and shows the points of the time", seeked.bar().shown, pointsAt(2850))
	seeked.play(90)
	t.same("three seconds on it reads as it does played to", seeked.bar().rate, wanted)
	t.same("the engine's frame call is put back", seeked.env.Spring.GetGameFrame, frameCall)
	t.same("and its parameter call", seeked.env.Spring.GetTeamRulesParam, paramCall)
	t.same("and its timer call", seeked.env.Spring.DiffTimers, timerCall)

	seeked.seek(1860)
	t.same("a seek back is no spend", seeked.bar().spends, 0)
	t.same("with the income of that time", seeked.bar().rate, 0)
	loads = seeked.handler.loads
	seeked.play(5)
	t.same("play loads nothing", seeked.handler.loads, loads)
	seeked.seek(60)
	t.same("a seek to near the start shows no frame before it", #seeked.bar().samples, 61)
end

-- Play at other speeds and backward (issue #5782).
do
	local fast = scene()
	fast.due = 1
	fast.draw()
	fast.play(60, 4)
	local loads = fast.handler.loads
	fast.play(120, 4)
	t.same("at 4x the income is the match's", fast.bar().rate, 5)
	t.same("and the points shown are those of the time", fast.bar().shown, pointsAt(fast.frame))
	t.same("with the bar kept", fast.handler.loads, loads)

	for _, speed in ipairs({ 0.5, 32 }) do
		local s = scene()
		s.draw()
		s.seek(2400)
		s.play(120, speed)
		t.same("the income is the match's at " .. speed .. "x", s.bar().rate, 5)
	end

	for _, speed in ipairs({ 1, 4 }) do
		local back = scene()
		back.due = 1
		back.draw()
		back.seek(3000)
		back.play(30, speed)
		local wrong = {}
		for _ = 1, 200 / speed do
			back.play(1, -speed)
			local bar = back.bar()
			if bar.rate ~= 5 or bar.shown ~= pointsAt(back.frame) or bar.flash > 0 then
				wrong[#wrong + 1] = back.frame .. " " .. bar.rate .. " " .. tostring(bar.shown)
			end
		end
		t.same("played backward at " .. speed .. "x it reads the match, with no spend", table.concat(wrong, ", "), "")
	end

	local back = scene()
	back.due = 1
	back.draw()
	back.seek(2400)
	loads = back.handler.loads
	back.play(60, -1)
	t.same("backward, the bar is only loaded again when what it reads changes", back.handler.loads - loads, 2)
	back.play(600, -1)
	t.same("back before the income began, it reads none", back.bar().rate, 0)
	back.play(120, 1)
	t.same("and playing forward again reads the match", back.bar().shown, pointsAt(back.frame))

	local off = scene()
	local engineFrame = off.env.Spring.GetGameFrame
	off.draw()
	off.seek(2400)
	off.env.widget:Shutdown()
	off.bar():Update()
	t.same("switched off, the bar reads the engine again", off.bar().last, engineFrame())

	local toggled = scene()
	toggled.draw()
	toggled.seek(2400)
	toggled.handler:RemoveWidget(toggled.bar())
	toggled.handler:InsertWidget(toggled.handler:LoadWidget(BAR, true))
	toggled.play(30, 4)
	t.same("a bar the viewer switched off and on reads the match", toggled.bar().rate, 5)
end

do
	local s = scene()
	local timer = s.env.Spring.DiffTimers
	s.draw()
	s.seek(2400)
	s.bar().Update = function()
		error("broken")
	end
	s.frame, s.engine = s.frame + 4, s.engine + 1
	s.env.widget:Update()
	t.same("a widget whose Update fails leaves the timer call as it was", s.env.Spring.DiffTimers, timer)
	t.check("and is named in the log", s.echoed and s.echoed:find("broken", 1, true), s.echoed)
end

do
	local s = scene()
	s.handler:RemoveWidget(s.bar())
	s.draw()
	s.seek(2850)
	t.same("a widget the viewer has switched off stays off", s.handler.loads, 0)
end

do
	local s = scene({ noTrack = true })
	s.draw()
	s.seek(2850)
	t.same("with no track to read the bar still starts afresh", #s.bar().samples, 1)
	t.check("and the widget says why it has no history", s.echoed and s.echoed:find("the game holds no file", 1, true), s.echoed)
end

t.same("no adapter: the file asks not to be loaded", scene({ adapter = false }).returned, false)
t.same("an adapter naming none: the same", scene({ adapter = { name = "BA" } }).returned, false)

do
	local chunk = assert(loadfile(t.root() .. "/adapters/splinter_faction.lua"))
	local named = chunk().historyWidgets or {}
	t.same("Splinter Faction's resource bar looks 150 frames back", named["gui_bastion_resourcebar.lua"], 150)
end

t.report()
