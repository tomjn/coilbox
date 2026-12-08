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
		GetMyTeamID = function()
			return 0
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

-- A widget that keeps every sample it takes, as Splinter Faction's economy
-- graph does (issue #5784).
local GRAPH = "LuaUI/Widgets/gui_bastion_econgraph.lua"
local EVERY = 30

--- The team's metal income at a frame of the match.
local function incomeAt(frame, team)
	return math.floor(frame / 300) + (team or 0) * 1000
end

--- The graph's way of sampling: its locals, its GameFrame, wrapped as the
-- game's handler wraps a call-in, and a limit after which it drops its oldest.
local function economyGraph(env, limit)
	local secondsOf, resourcesOf = env.Spring.GetGameSeconds, env.Spring.GetTeamResources
	local unitsOf, teamOf = env.Spring.GetTeamUnits, env.Spring.GetMyTeamID
	local samples, sampleN = {}, 0
	local function TakeSample()
		local team = teamOf()
		local _, _, _, income = resourcesOf(team, "metal")
		sampleN = sampleN + 1
		samples[sampleN] = { t = secondsOf(), income = income, units = #unitsOf(team) }
		if sampleN > limit then
			local keep = {}
			for i = 3, sampleN do
				keep[#keep + 1] = samples[i]
			end
			samples, sampleN = keep, #keep
		end
	end
	local graph = { refreshes = 0 }
	local function gameFrame(_, n)
		if n % EVERY ~= 0 then
			return
		end
		TakeSample()
		graph.refreshes = graph.refreshes + 1
		graph.drawn = {}
		for i = 1, sampleN do
			graph.drawn[i] = samples[i]
		end
	end
	function graph:GameFrame(n)
		return gameFrame(self, n)
	end
	--- What it draws, if its samples are not the match's every second up to
	-- `last`.
	function graph:wrong(last, team)
		local drawn = self.drawn or {}
		if #drawn == 0 or drawn[#drawn].t ~= last / 30 then
			return "ends at " .. tostring(drawn[#drawn] and drawn[#drawn].t)
		end
		for i, sample in ipairs(drawn) do
			local frame = last - (#drawn - i) * EVERY
			if sample.t ~= frame / 30 or sample.income ~= incomeAt(frame, team) or sample.units ~= 0 then
				return "sample " .. i .. " reads " .. sample.t .. " " .. sample.income
			end
		end
	end
	return graph
end

local function graphScene(limit)
	local s = scene({ adapter = { sampledWidgets = { ["gui_bastion_econgraph.lua"] = { every = EVERY, sample = "TakeSample", count = "sampleN" } } } })
	local env, handler = s.env, s.handler
	s.team = 0
	env.debug = debug
	env.Spring.GetMyTeamID = function()
		return s.team
	end
	env.Spring.GetGameSeconds = function()
		return s.engine / 30
	end
	env.Spring.GetTeamUnits = function()
		return { 1, 2 }
	end
	env.Spring.GetTeamResources = function()
		return 0, 0, 0, -1, 0, 0, 0, 0, 0
	end
	local load = handler.LoadWidget
	function handler:LoadWidget(filename, fromZip)
		if filename ~= GRAPH then
			return load(self, filename, fromZip)
		end
		local graph = economyGraph(env, limit or 100000)
		graph.whInfo = { name = "Economy Graph", filename = GRAPH, basename = "gui_bastion_econgraph.lua" }
		self.loads = self.loads + 1
		return graph
	end
	handler.knownWidgets["Economy Graph"] = { filename = GRAPH, fromZip = true }
	handler:InsertWidget(handler:LoadWidget(GRAPH, true))
	handler.loads = 0
	-- The track: each team's metal income, and windows of 600 frames.
	local include = env.VFS.Include
	env.VFS.Include = function(path, ...)
		local given = include(path, ...)
		if path:find("coilbox_track.lua", 1, true) then
			given.VALUE = { HELD = 0, STORAGE = 1, PULL = 2, INCOME = 3, EXPENSE = 4, SHARE = 5, SENT = 6, RECEIVED = 7, EXCESS = 8, ENERGY = 16, PARAMETER = 256 }
			local track = given.open()
			track.windowOf = function(_, frame)
				return math.floor(frame / 600)
			end
			track.seek = function(_, frame)
				s.decoded = (s.decoded or 0) + 1
				return {
					index = math.floor(frame / 600),
					valueOf = function(_, team, code)
						return code == 3 and { team = team } or nil
					end,
					sampleValue = function(_, v, at)
						return incomeAt(at, v.team)
					end,
				}
			end
		end
		return given
	end
	function s.graph()
		for _, widget in ipairs(handler.widgets) do
			if widget.whInfo.filename == GRAPH then
				return widget
			end
		end
	end
	--- A draw frame, with the engine's own call to the graph's GameFrame.
	local draw = s.draw
	function s.draw()
		draw()
		s.graph():GameFrame(s.engine)
	end
	function s.wait(frames)
		for _ = 1, frames do
			s.engine = s.engine + 1
			s.draw()
		end
	end
	return s
end

do
	local s = graphScene()
	local calls = { s.env.Spring.GetGameSeconds, s.env.Spring.GetTeamResources, s.env.Spring.GetTeamUnits }
	s.draw()
	s.wait(10)
	local graph = s.graph()
	t.same("the graph's calls are put back", table.concat({
		tostring(s.env.Spring.GetGameSeconds == calls[1]),
		tostring(s.env.Spring.GetTeamResources == calls[2]),
		tostring(s.env.Spring.GetTeamUnits == calls[3]),
	}, " "), "true true true")
	t.same("as it opens, the graph has the match up to the time", graph:wrong(1860), nil)
	t.same("from the match's start", #graph.drawn, 1860 / EVERY + 1)

	s.seek(2760)
	s.wait(10)
	t.same("after a seek it ends at the time showing", graph:wrong(2760), nil)
	t.check("without being loaded again", s.graph() == graph and s.handler.loads == 1)
	t.same("with every second of the match", #graph.drawn, 2760 / EVERY + 1)

	local wrong = {}
	for _ = 1, 600 do
		s.play(1, -4)
		s.graph():GameFrame(s.engine)
		local why = graph:wrong(math.floor(s.frame / EVERY) * EVERY)
		if why then
			wrong[#wrong + 1] = s.frame .. " " .. why
		end
	end
	t.same("played backward it ends at the time showing", table.concat(wrong, ", "), "")
	t.same("and is never loaded again", s.handler.loads, 1)

	local refreshes = graph.refreshes
	s.wait(30)
	t.same("paused, the engine's frames add nothing", graph.refreshes, refreshes)

	s.play(300, 4)
	s.wait(10)
	t.same("forward again at 4x", graph:wrong(math.floor(s.frame / EVERY) * EVERY), nil)

	s.team = 1
	s.wait(10)
	t.same("watching another team, the graph is that team's", graph:wrong(math.floor(s.frame / EVERY) * EVERY, 1), nil)

	s.env.widget:Shutdown()
	s.graph():GameFrame(9000)
	t.same("switched off, the graph samples the engine again", graph.drawn[#graph.drawn].t, s.engine / 30)
end

do
	local s = graphScene()
	s.draw()
	s.wait(5)
	s.decoded = 0
	s.seek(18000)
	t.check("a long seek is not all taken at once", s.graph():wrong(18000) ~= nil)
	s.wait(40)
	t.same("but is within a draw frame for each window", s.graph():wrong(18000), nil)
end

do
	local s = graphScene(50)
	s.draw()
	s.wait(5)
	s.seek(3000)
	s.wait(10)
	t.same("a graph that drops its oldest samples still ends at the time", s.graph():wrong(3000), nil)
	s.seek(2700)
	s.wait(10)
	t.same("and after a seek back", s.graph():wrong(2700), nil)
	s.seek(300)
	s.wait(10)
	t.same("and after one to before the oldest it kept", s.graph():wrong(300), nil)
end

t.same("no adapter: the file asks not to be loaded", scene({ adapter = false }).returned, false)
t.same("an adapter naming none: the same", scene({ adapter = { name = "BA" } }).returned, false)

do
	local chunk = assert(loadfile(t.root() .. "/adapters/splinter_faction.lua"))
	local named = chunk().historyWidgets or {}
	t.same("Splinter Faction's resource bar looks 150 frames back", named["gui_bastion_resourcebar.lua"], 150)
	local sampled = chunk().sampledWidgets or {}
	t.same("and its economy graph is sampled every second", (sampled["gui_bastion_econgraph.lua"] or {}).every, 30)
end

t.report()
