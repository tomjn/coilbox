-- Coilbox rewind history: shows a game's widgets the match's frames in the
-- order a match has them (issues #5781 and #5782).
--
-- Coilbox generates a game that depends on the game a replay was recorded on,
-- and the player gadget in it plays the replay's track back. A widget that works
-- something out from how a value changed over game frames, such as an income,
-- goes wrong there: the engine's frames count up at one speed while the playback
-- moves the match's values faster, slower or backward, and a seek moves them
-- from one time to another. The adapter names such widgets in `historyWidgets`,
-- each with how many frames back it looks.
--
-- This file has their handler load each of them again with its own
-- `Spring.GetGameFrame` and `Spring.GetTeamRulesParam`, which give the match's
-- frame and the track's value of that frame, and calls its Update for the frames
-- before the time showing. After that:
--
--   * Playing forward, it calls Update for each frame of the match as the time
--     passes it, so the widget sees every one at any speed.
--   * No call tells a widget to forget what it saw, and a value that falls reads
--     as spent. So playing backward it loads the widget again, but only when a
--     value the widget reads has changed, now or at the far end of its look back.
--   * After a seek it loads the widget again. The player counts the frames
--     reached by a seek or a step in `coilbox_rewind_seeks`.
--
-- A widget that only ever adds to what it has seen, such as a graph over the
-- whole match, is named in `sampledWidgets` instead (issue #5784). Loading it
-- again would close its window and lose the viewer's choices, so it is loaded
-- once and kept. The adapter gives the name of its function that takes one
-- sample, the name of its count of samples and the frames from one sample to
-- the next. This file calls that function for the frames of the match, with
-- `Spring.GetGameSeconds` and `Spring.GetTeamResources` giving the match's, and
-- moves the count to the sample of the time showing. The widget's GameFrame is
-- called for that last one, so it draws it. The track has no unit's own make
-- and use, so its `Spring.GetTeamUnits` gives no units.
--
-- With no widget named the file asks not to be loaded.
--
-- Change this in the coilbox repository under lua/rewind-player/.

function widget:GetInfo()
	return {
		name = "Coilbox rewind history",
		desc = "Shows the widgets a game's adapter names the frames of the match in a replay being played back.",
		author = "coilbox",
		date = "2026",
		license = "MIT or GNU GPL, v2 or later",
		layer = 0,
		enabled = true,
		-- The widget handler itself, which loads and removes widgets.
		handler = true,
	}
end

local PREFIX = "COILBOX_REWIND_HISTORY "
local ADAPTER_PATH = "coilbox_rewind/adapter.lua"
local SEEKS = "coilbox_rewind_seeks"
local FRAME = "coilbox_rewind_frame"
local FIRST_FRAME = "coilbox_rewind_first_frame"
local WIDGETS = "luaui/widgets/"

--- The adapter's `historyWidgets` and `sampledWidgets`, by lowercase path
-- inside luaui/widgets/: a number of frames for the first and a table for the
-- second. Nil when there are none.
local function readNames()
	if not VFS.FileExists(ADAPTER_PATH, VFS.ZIP) then
		return nil
	end
	-- Include runs the file in the environment of the function that calls it, so
	-- it is read in this file's.
	local ok, adapter = pcall(function()
		return VFS.Include(ADAPTER_PATH, nil, VFS.ZIP)
	end)
	if not ok then
		Spring.Echo(PREFIX .. "the game's adapter could not be read, so no widget is shown the frames before a seek: " .. tostring(adapter))
		return nil
	end
	if type(adapter) ~= "table" then
		return nil
	end
	local named = {}
	for _, key in ipairs({ "historyWidgets", "sampledWidgets" }) do
		if type(adapter[key]) == "table" then
			for name, entry in pairs(adapter[key]) do
				named[name:lower()] = entry
			end
		end
	end
	return next(named) and named
end

local named = readNames()
if not named then
	return false
end

--- The track's team rules parameters at a frame, as a function of a team, a
-- name and a frame, the set of names it has, a function giving what
-- `Spring.GetTeamResources` gave at a frame, and one giving the number of the
-- window a frame is in. Nil when the track cannot be read, which is said once.
local function openTrack()
	local readers, Track = pcall(VFS.Include, "luarules/rewind_player/coilbox_track.lua", nil, VFS.ZIP)
	local fetchers, Fetch = pcall(VFS.Include, "luarules/rewind_player/coilbox_track_fetch.lua", nil, VFS.ZIP)
	local track, why
	if readers and fetchers then
		local fetch
		fetch, why = Fetch.fromVFS()
		if fetch then
			track, why = Track.open(fetch)
		end
	else
		why = not readers and Track or Fetch
	end
	local info
	if track then
		info, why = track:info()
	end
	if not info then
		Spring.Echo(PREFIX .. "the track cannot be read, so a widget reads the engine's frames and has no history: " .. tostring(why))
		return nil
	end
	local codes = {}
	for j, name in ipairs(info.teamParams or {}) do
		codes[name] = Track.VALUE.PARAMETER + j - 1
	end
	-- The track keeps one window, and a look back can cross into the one before,
	-- so the last two are kept here.
	local newer, older
	local function windowAt(frame)
		local k = track:windowOf(frame)
		if newer and newer.index == k then
			return newer
		end
		local window = older and older.index == k and older or track:seek(frame)
		newer, older = window, newer
		return window
	end
	local function valueAt(team, name, frame)
		local window = windowAt(frame)
		local v = window and window:valueOf(team, codes[name])
		if v then
			return window:sampleValue(v, frame)
		end
	end
	local CODE = Track.VALUE
	local order = { CODE.HELD, CODE.STORAGE, CODE.PULL, CODE.INCOME, CODE.EXPENSE, CODE.SHARE, CODE.SENT, CODE.RECEIVED, CODE.EXCESS }
	local function resourcesAt(team, resource, frame)
		local window = windowAt(frame)
		-- The engine reads the first letter of a resource's name.
		local base = tostring(resource):sub(1, 1) == "e" and CODE.ENERGY or 0
		local out = {}
		for i = 1, #order do
			local v = window and window:valueOf(team, base + order[i])
			out[i] = v and window:sampleValue(v, frame) or 0
		end
		return unpack(out, 1, #order)
	end
	local function windowOf(frame)
		return track:windowOf(frame)
	end
	return valueAt, codes, resourcesAt, windowOf
end

local valueAt, codes, resourcesAt, windowOf, opened

--- The file a widget was loaded from, inside luaui/widgets/ and in lowercase.
local function fileOf(info)
	local path = tostring(info.filename):lower():gsub("\\", "/")
	local at = path:find(WIDGETS, 1, true)
	return at and path:sub(at + #WIDGETS) or tostring(info.basename):lower()
end

-- What each widget this file loaded reads, by the widget: `at` is the match's
-- frame it is shown, `frames` how far back it looks and `read` the team of each
-- parameter it has asked the track for.
local followed = setmetatable({}, { __mode = "k" })
local off = false

--- The frame `frames` before `frame`, but not before the track's first.
local function before(frame, frames)
	return math.max(math.ceil(Spring.GetGameRulesParam(FIRST_FRAME)), frame - frames)
end

--- Calls the widget's Update for each frame after the one it is shown, up to
-- `to`. `last` is what `Spring.DiffTimers` gives in the last call, or nil for
-- the engine's.
local function show(widget, state, to, dt, last)
	if not widget.Update then
		state.at = to
		return
	end
	local diffTimers = Spring.DiffTimers
	-- A widget that redraws only so often must not draw an earlier frame.
	local function notDue()
		return 0
	end
	while state.at < to do
		state.at = state.at + 1
		if state.at < to then
			Spring.DiffTimers = notDue
		else
			Spring.DiffTimers = last or diffTimers
		end
		-- An error must not leave the calls swapped for the whole of LuaUI.
		local ok, why = pcall(widget.Update, widget, dt)
		if not ok then
			Spring.Echo(PREFIX .. "a widget's Update failed on a frame of the match: " .. tostring(why))
			state.at = to
		end
	end
	Spring.DiffTimers = diffTimers
end

--- Loads `old`'s file again and calls its Update for the `frames` before the
-- time showing.
local function restart(old, known, frames)
	local engineFrame, teamParam = Spring.GetGameFrame, Spring.GetTeamRulesParam
	local now = math.floor(Spring.GetGameRulesParam(FRAME))
	local state = { frames = frames, at = valueAt and before(now, frames) or now, read = {} }
	-- The widget keeps these in locals as its file runs, so they stay with it.
	Spring.GetGameFrame = function(...)
		if valueAt and not off then
			return state.at, 0
		end
		return engineFrame(...)
	end
	Spring.GetTeamRulesParam = function(team, name, ...)
		if valueAt and not off and codes[name] then
			state.read[name] = team
			return valueAt(team, name, state.at)
		end
		return teamParam(team, name, ...)
	end
	widgetHandler:RemoveWidget(old)
	-- A file that fails to load is logged by the handler, and inserting nothing
	-- does nothing.
	local widget = widgetHandler:LoadWidget(known.filename, known.fromZip)
	widgetHandler:InsertWidget(widget)
	if widget then
		followed[widget] = state
		-- The last call is due a redraw, so the widget does not stand showing an
		-- earlier frame.
		show(widget, state, now, 1 / Game.gameSpeed, function()
			return math.huge
		end)
	end
	Spring.GetGameFrame, Spring.GetTeamRulesParam = engineFrame, teamParam
end

--- The function `name` that `from` calls, directly or through the functions it
-- holds: a handler may have wrapped a widget's call-in.
local function heldFunction(from, name, seen)
	seen[from] = true
	local i = 1
	while true do
		local held, value = debug.getupvalue(from, i)
		if not held then
			return nil
		end
		if type(value) == "function" then
			if held == name then
				return value
			end
			local found = not seen[value] and heldFunction(value, name, seen)
			if found then
				return found
			end
		end
		i = i + 1
	end
end

--- Where `fn` keeps its local `name`, as two functions that read and write it.
local function heldNumber(fn, name)
	local i = 1
	while true do
		local held = debug.getupvalue(fn, i)
		if not held then
			return nil
		end
		if held == name then
			return function()
				local _, value = debug.getupvalue(fn, i)
				return value
			end, function(value)
				debug.setupvalue(fn, i, value)
			end
		end
		i = i + 1
	end
end

--- Loads a sampled widget's file again, so that it keeps this file's calls, and
-- takes its GameFrame so the engine's frames sample nothing.
local function adopt(old, known, entry)
	local engineSeconds, teamResources, teamUnits = Spring.GetGameSeconds, Spring.GetTeamResources, Spring.GetTeamUnits
	-- `base` is past every frame, so the first call starts the samples.
	local state = { every = entry.every, at = 0, base = math.huge }
	Spring.GetGameSeconds = function(...)
		if not off then
			return state.at / Game.gameSpeed
		end
		return engineSeconds(...)
	end
	Spring.GetTeamResources = function(team, resource, ...)
		if not off then
			return resourcesAt(team, resource, state.at)
		end
		return teamResources(team, resource, ...)
	end
	Spring.GetTeamUnits = function(...)
		if not off then
			return {}
		end
		return teamUnits(...)
	end
	widgetHandler:RemoveWidget(old)
	local widget = widgetHandler:LoadWidget(known.filename, known.fromZip)
	widgetHandler:InsertWidget(widget)
	Spring.GetGameSeconds, Spring.GetTeamResources, Spring.GetTeamUnits = engineSeconds, teamResources, teamUnits
	if not widget then
		return
	end
	followed[widget] = state
	local gameFrame = widget.GameFrame
	local sample = gameFrame and heldFunction(gameFrame, entry.sample, {})
	if sample then
		state.count, state.setCount = heldNumber(sample, entry.count)
	end
	if not state.count then
		Spring.Echo(PREFIX .. "a widget has no " .. entry.sample .. " with a " .. entry.count .. ", so it charts the engine's frames: " .. known.filename)
		return
	end
	state.sample, state.gameFrame = sample, gameFrame
	widget.GameFrame = function() end
end

--- Brings a sampled widget's samples to the time showing. Its samples are of
-- the frames that divide by `every`, from `base` on, and `have` of them are
-- taken. Going back only lowers the count. Going on takes the missing ones, one
-- window of the track a call so that a long seek does not stop the game. Gives
-- true when there are more to take.
local function catchUp(widget, state, now)
	if not state.sample then
		return false
	end
	local every = state.every
	local origin = math.ceil(math.ceil(Spring.GetGameRulesParam(FIRST_FRAME)) / every) * every
	local last = math.floor(now / every) * every
	local team = Spring.GetMyTeamID()
	-- Another team's economy, or a time before the oldest sample the widget kept.
	if team ~= state.team or last < state.base then
		state.team, state.base, state.have, state.shown = team, origin, 0, nil
		state.setCount(0)
	end
	if last < state.base then
		return false
	end
	local function wanted()
		return (last - state.base) / every + 1
	end
	if wanted() == state.shown then
		return false
	end
	--- Takes the sample after the `n` before it, and follows the widget when it
	-- drops its oldest ones, which takes the samples past the count with them.
	local function take(n, call, ...)
		state.setCount(n)
		state.at = state.base + n * every
		local ok, why = pcall(call, ...)
		if not ok then
			Spring.Echo(PREFIX .. "a widget's sample failed on a frame of the match: " .. tostring(why))
			state.sample = nil
			return false
		end
		local count = state.count()
		if count == n + 1 then
			state.have = math.max(state.have, count)
		else
			state.base = state.base + (n + 1 - count) * every
			state.have = count
		end
		return true
	end
	local window = windowOf(state.base + state.have * every)
	while state.have < wanted() - 1 do
		if windowOf(state.base + state.have * every) ~= window then
			return true
		end
		if not take(state.have, state.sample) then
			return false
		end
	end
	if take(wanted() - 1, state.gameFrame, widget, last) then
		state.shown = wanted()
	end
	return false
end

--- Whether a value the widget reads differs at `now` from at the frame it is
-- shown, at that time or at the far end of its look back.
local function changed(state, now)
	local at, frames = state.at, state.frames
	for name, team in pairs(state.read) do
		if
			valueAt(team, name, now) ~= valueAt(team, name, at)
			or valueAt(team, name, before(now, frames)) ~= valueAt(team, name, before(at, frames))
		then
			return true
		end
	end
	return false
end

--- Brings each named widget that is running to the time showing, loading one
-- with a history again after a jump. One the viewer has switched off is not
-- running, so it stays off. Gives true when a sampled one has more to take.
local function follow(jumped)
	if not opened then
		opened = true
		valueAt, codes, resourcesAt, windowOf = openTrack()
	end
	local running = {}
	for _, other in ipairs(widgetHandler.widgets) do
		if other.whInfo and named[fileOf(other.whInfo)] then
			running[#running + 1] = other
		end
	end
	local now = math.floor(Spring.GetGameRulesParam(FRAME))
	local behind = false
	for _, other in ipairs(running) do
		local state = followed[other]
		local entry = named[fileOf(other.whInfo)]
		if type(entry) == "table" then
			local known = not state and valueAt and widgetHandler.knownWidgets[other.whInfo.name]
			if known then
				adopt(other, known, entry)
			elseif state then
				behind = catchUp(other, state, now) or behind
			end
			-- The one just loaded is caught up on the next call.
			behind = behind or known and true or false
		else
			local again = jumped or not state
			if not again and valueAt and now ~= state.at then
				if now > state.at and now - state.at <= state.frames then
					show(other, state, now, 0)
				else
					again = now > state.at or changed(state, now)
				end
			end
			local known = again and widgetHandler.knownWidgets[other.whInfo.name]
			if known then
				restart(other, known, entry)
			end
		end
	end
	return behind
end

local seen, shown, viewed, behind

function widget:Update()
	local seeks = Spring.GetGameRulesParam(SEEKS)
	-- 0 until the first frame, which counts as a seek: the playback can open
	-- part of the way through the match.
	if not seeks or seeks == 0 then
		return
	end
	local frame = math.floor(Spring.GetGameRulesParam(FRAME))
	local jumped = seeks ~= seen
	local team = Spring.GetMyTeamID()
	if jumped or frame ~= shown or team ~= viewed or behind then
		seen, shown, viewed = seeks, frame, team
		behind = follow(jumped)
	end
end

--- The widgets loaded here read the engine again.
function widget:Shutdown()
	off = true
	for other, state in pairs(followed) do
		if state.gameFrame then
			other.GameFrame = state.gameFrame
		end
	end
end
