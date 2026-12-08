-- Coilbox rewind history: starts a game's widgets afresh after a seek (issue
-- #5781).
--
-- Coilbox generates a game that depends on the game a replay was recorded on,
-- and the player gadget in it plays the replay's track back. A seek moves what
-- the track holds from one time to another between two frames. A widget that
-- works something out from how a value changed, such as an income, reads the
-- jump as something that happened. No call tells a widget to forget what it
-- saw, so the adapter names such widgets in `historyWidgets`, and after a seek
-- this file has their handler load each of them again.
--
-- The player counts the frames reached by a seek or a step in
-- `coilbox_rewind_seeks`, and publishes it after it has written that frame's
-- values, so a widget loaded now reads only the new time.
--
-- With no widget named the file asks not to be loaded.
--
-- Change this in the coilbox repository under lua/rewind-player/.

function widget:GetInfo()
	return {
		name = "Coilbox rewind history",
		desc = "Starts the widgets a game's adapter names afresh after a seek in a replay being played back.",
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
local WIDGETS = "luaui/widgets/"

--- The adapter's `historyWidgets` as a set of lowercase paths inside
-- luaui/widgets/, and how many there are.
local function readNames()
	local named, count = {}, 0
	if not VFS.FileExists(ADAPTER_PATH, VFS.ZIP) then
		return named, count
	end
	-- Include runs the file in the environment of the function that calls it, so
	-- it is read in this file's.
	local ok, adapter = pcall(function()
		return VFS.Include(ADAPTER_PATH, nil, VFS.ZIP)
	end)
	if not ok then
		Spring.Echo(PREFIX .. "the game's adapter could not be read, so no widget is started afresh after a seek: " .. tostring(adapter))
	elseif type(adapter) == "table" and type(adapter.historyWidgets) == "table" then
		for _, name in ipairs(adapter.historyWidgets) do
			named[name:lower()] = true
			count = count + 1
		end
	end
	return named, count
end

local named, count = readNames()
if count == 0 then
	return false
end

--- The file a widget was loaded from, inside luaui/widgets/ and in lowercase.
local function fileOf(info)
	local path = tostring(info.filename):lower():gsub("\\", "/")
	local at = path:find(WIDGETS, 1, true)
	return at and path:sub(at + #WIDGETS) or tostring(info.basename):lower()
end

--- Removes each named widget that is running and loads its file again. One the
-- viewer has switched off is not running, so it stays off.
local function restart()
	local running = {}
	for _, other in ipairs(widgetHandler.widgets) do
		if other.whInfo and named[fileOf(other.whInfo)] then
			running[#running + 1] = other
		end
	end
	for _, other in ipairs(running) do
		local known = widgetHandler.knownWidgets[other.whInfo.name]
		if known then
			widgetHandler:RemoveWidget(other)
			-- A file that fails to load is logged by the handler, and inserting
			-- nothing does nothing.
			widgetHandler:InsertWidget(widgetHandler:LoadWidget(known.filename, known.fromZip))
		end
	end
end

local seen

function widget:Update()
	local seeks = Spring.GetGameRulesParam(SEEKS)
	if seeks == seen then
		return
	end
	-- The count is 1 from the first frame, which shows the time the playback
	-- opened on and jumps from nothing.
	local opening = not seen or seen == 0
	seen = seeks
	if not opening then
		restart()
	end
end
