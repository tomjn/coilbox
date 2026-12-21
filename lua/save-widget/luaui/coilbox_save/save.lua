-- What the save widget decides without the engine (issue #6382): the name a
-- save gets and the command that writes it. Tested in lua/save-widget/tests/.
--
-- Offered as MIT or GNU GPL, v2 or later, as lua/LICENSE.md says of all Lua
-- that runs in the engine.

local M = {}

--- The engine's action for the save key, bound to Ctrl+Shift+F8 in
-- rts/Game/UI/KeyBindings.cpp. Nothing in the engine handles it.
M.ACTION = "savegame"

--- The key the engine binds to M.ACTION, spelt as KeyBindings.cpp spells it.
M.KEY = "Ctrl+Shift+f8"

--- What a save is called when the map has no name to give it.
M.FALLBACK = "game"

--- `text` with every character outside letters, digits, `-` and `_` replaced by
-- `_`, so the name is safe as a file name on every system. Letters are the
-- ASCII ones, so each byte of any other character is replaced.
function M.clean(text)
	return (tostring(text):gsub("[^A-Za-z0-9_%-]", "_"))
end

--- The name of a save: the map's name, the date and the time, cleaned. The
-- engine writes Saves/<name>.ssf. When `last` is the name just built, as when
-- the key is pressed twice in one second, a number follows it: the engine
-- never overwrites a save without `-y`, which this widget does not send.
-- @param mapName string? the map's name
-- @param date string the local date and time, as os.date("%Y-%m-%d %H:%M:%S")
-- @param last string? the name this returned last
-- @return string
function M.name(mapName, date, last)
	local map = mapName
	if type(map) ~= "string" or map == "" then
		map = M.FALLBACK
	end
	local name = M.clean(map .. " " .. date)
	if last == name then
		return name .. "_2"
	end
	if last and last:sub(1, #name + 1) == name .. "_" then
		local n = tonumber(last:sub(#name + 2))
		if n then
			return name .. "_" .. (n + 1)
		end
	end
	return name
end

--- The console command that writes the save. No `-y`, so a file is never
-- overwritten.
function M.command(name)
	return "save " .. name
end

return M
