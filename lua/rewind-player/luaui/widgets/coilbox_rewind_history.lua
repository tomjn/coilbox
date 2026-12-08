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

--- The adapter's `historyWidgets`, frames by lowercase path inside
-- luaui/widgets/, or nil when there are none.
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
	if type(adapter) ~= "table" or type(adapter.historyWidgets) ~= "table" then
		return nil
	end
	local named = {}
	for name, frames in pairs(adapter.historyWidgets) do
		named[name:lower()] = frames
	end
	return next(named) and named
end

local named = readNames()
if not named then
	return false
end

--- The track's team rules parameters at a frame, as a function of a team, a
-- name and a frame, and the set of names it has. Nil when the track cannot be
-- read, which is said once.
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
	return valueAt, codes
end

local valueAt, codes, opened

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

--- Brings each named widget that is running to the time showing, loading it
-- again after a jump. One the viewer has switched off is not running, so it
-- stays off.
local function follow(jumped)
	if not opened then
		opened = true
		valueAt, codes = openTrack()
	end
	local running = {}
	for _, other in ipairs(widgetHandler.widgets) do
		if other.whInfo and named[fileOf(other.whInfo)] then
			running[#running + 1] = other
		end
	end
	local now = math.floor(Spring.GetGameRulesParam(FRAME))
	for _, other in ipairs(running) do
		local state = followed[other]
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
			restart(other, known, named[fileOf(other.whInfo)])
		end
	end
end

local seen, shown

function widget:Update()
	local seeks = Spring.GetGameRulesParam(SEEKS)
	-- 0 until the first frame, which counts as a seek: the playback can open
	-- part of the way through the match.
	if not seeks or seeks == 0 then
		return
	end
	local frame = math.floor(Spring.GetGameRulesParam(FRAME))
	local jumped = seeks ~= seen
	if jumped or frame ~= shown then
		seen, shown = seeks, frame
		follow(jumped)
	end
end

--- The widgets loaded here read the engine again.
function widget:Shutdown()
	off = true
end
