-- Coilbox rewind history: shows a game's widgets the frames before the time a
-- seek lands on (issue #5781).
--
-- Coilbox generates a game that depends on the game a replay was recorded on,
-- and the player gadget in it plays the replay's track back. A seek moves what
-- the track holds from one time to another between two frames. A widget that
-- works something out from how a value changed, such as an income, reads the
-- jump as something that happened. No call tells a widget to forget what it
-- saw, so the adapter names such widgets in `historyWidgets`, each with how
-- many frames back it looks.
--
-- After a seek this file has their handler load each of them again, and calls
-- its Update for those frames, oldest first. Meanwhile `Spring.GetGameFrame`
-- counts up to the engine's frame and `Spring.GetTeamRulesParam` gives the
-- track's value of that time, so the widget reads as it would had the match
-- played to where it is.
--
-- The player counts the frames reached by a seek or a step in
-- `coilbox_rewind_seeks`, and publishes it after it has written that frame's
-- values, so the last of the calls reads the same as the engine holds.
--
-- With no widget named the file asks not to be loaded.
--
-- Change this in the coilbox repository under lua/rewind-player/.

function widget:GetInfo()
	return {
		name = "Coilbox rewind history",
		desc = "Shows the widgets a game's adapter names the frames before a seek's time in a replay being played back.",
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
		Spring.Echo(PREFIX .. "the track cannot be read, so a widget starts a seek with no history: " .. tostring(why))
		return nil
	end
	local codes = {}
	for j, name in ipairs(info.teamParams or {}) do
		codes[name] = Track.VALUE.PARAMETER + j - 1
	end
	local function valueAt(team, name, frame)
		local window = track:seek(frame)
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

--- Loads `old`'s file again and calls its Update for the `frames` before the
-- time showing.
local function restart(old, known, frames)
	local engineFrame, teamParam, diffTimers = Spring.GetGameFrame, Spring.GetTeamRulesParam, Spring.DiffTimers
	local now = Spring.GetGameRulesParam(FRAME)
	local frame = engineFrame()
	-- How many frames before now the calls answer for, or nil for now.
	local back = 0
	if valueAt then
		back = math.max(0, math.min(frames, math.floor(now - Spring.GetGameRulesParam(FIRST_FRAME))))
	end
	-- The widget keeps these in locals as its file runs, so they stay, and answer
	-- as the engine does once `back` is nil.
	Spring.GetGameFrame = function(...)
		if back then
			return frame - back, 0
		end
		return engineFrame(...)
	end
	Spring.GetTeamRulesParam = function(team, name, ...)
		if back and back > 0 and codes[name] then
			return valueAt(team, name, now - back)
		end
		return teamParam(team, name, ...)
	end
	widgetHandler:RemoveWidget(old)
	-- A file that fails to load is logged by the handler, and inserting nothing
	-- does nothing.
	local widget = widgetHandler:LoadWidget(known.filename, known.fromZip)
	widgetHandler:InsertWidget(widget)
	if widget and widget.Update then
		while back > 0 do
			back = back - 1
			if back == 0 then
				-- A widget that redraws only so often is due, so it does not stand
				-- showing an earlier frame.
				Spring.DiffTimers = function()
					return math.huge
				end
			end
			widget:Update(1 / Game.gameSpeed)
		end
	end
	back = nil
	Spring.GetGameFrame, Spring.GetTeamRulesParam, Spring.DiffTimers = engineFrame, teamParam, diffTimers
end

--- Does that for each named widget that is running. One the viewer has switched
-- off is not running, so it stays off.
local function restartAll()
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
	for _, other in ipairs(running) do
		local known = widgetHandler.knownWidgets[other.whInfo.name]
		if known then
			restart(other, known, named[fileOf(other.whInfo)])
		end
	end
end

local seen

function widget:Update()
	local seeks = Spring.GetGameRulesParam(SEEKS)
	-- 0 until the first frame, which counts as a seek: the playback can open
	-- part of the way through the match.
	if seeks == seen or not seeks or seeks == 0 then
		return
	end
	seen = seeks
	restartAll()
end
