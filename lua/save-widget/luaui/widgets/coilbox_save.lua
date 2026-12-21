-- Coilbox save: makes the engine's save key work (issue #6382).
--
-- Installed into the content root by coilbox when the player asks. Change it
-- in the coilbox repository under lua/save-widget/ and install again, or the
-- next update will overwrite the edit.
--
-- The engine binds Ctrl+Shift+F8 to an action named `savegame` and has nothing
-- that handles it, so the key does nothing unless a game's Lua takes it. This
-- widget does. The action, which `/savegame` in the console runs too, sends
-- `save <name>`, and the engine writes Saves/<name>.ssf. The name is the map,
-- the date and the time, so a save is never overwritten. Nothing happens in a
-- replay, which has no game to save.
--
-- LuaUI/coilbox_save/save.lua builds the name and the command and is tested
-- there. This file reads the engine and sends the command.

local WIDGET_NAME = "Coilbox save"
local LOG_SECTION = "coilbox-save"
local MODULE_DIR = "LuaUI/coilbox_save/"

local SAVE, I18N, STRINGS
local TEXT = nil

-- Whether this widget bound the key, to unbind it on shutdown.
local boundKey = false
-- The name the last save was given, so a second press in the same second does
-- not reuse it.
local lastName = nil
-- The action as the handler runs it, by name. See KeyPress.
local keyActions = {}
-- This widget, for the handler calls that name it.
local me = nil

-- As the blueprint widget does: go through the handler's actionHandler when
-- there is one, and through the stand-in otherwise.
local function addAction(action, run)
	if widgetHandler.actionHandler then
		widgetHandler.actionHandler:AddAction(me, action, run, nil, "tp")
	else
		widgetHandler:AddAction(action, run, nil, "tp")
	end
end

local function removeAction(action)
	if widgetHandler.actionHandler then
		widgetHandler.actionHandler:RemoveAction(me, action)
	else
		widgetHandler:RemoveAction(action)
	end
end

function widget:GetInfo()
	return {
		name = WIDGET_NAME,
		desc = "Saves the game with the engine's save key, Ctrl+Shift+F8, or /savegame",
		version = "1.0",
		author = "coilbox",
		date = "2026",
		license = "MIT or GNU GPL, v2 or later",
		-- Ahead of game widgets that answer a key outright, behind the Chili
		-- framework's -1000 so a text box still gets its keys first.
		layer = -600,
		enabled = true,
		handler = true,
	}
end

local function log(level, message)
	Spring.Log(LOG_SECTION, level, message)
end

local function include(name)
	local path = MODULE_DIR .. name
	if not VFS.FileExists(path, VFS.RAW_FIRST) then
		return nil, path .. " is missing"
	end
	local ok, value = pcall(VFS.Include, path, nil, VFS.RAW_FIRST)
	if not ok then
		return nil, path .. " failed to load: " .. tostring(value)
	end
	if type(value) ~= "table" then
		return nil, path .. " did not return a table"
	end
	return value
end

--- Bind the engine's key when no key is bound to the action. A game can clear
-- the engine's defaults, as Splinter Faction's game_resetHotkeys.lua does for
-- the keys it replaces.
local function bindDefault()
	local current = Spring.GetActionHotKeys(SAVE.ACTION)
	if not current or #current == 0 then
		Spring.SendCommands("bind " .. SAVE.KEY .. " " .. SAVE.ACTION)
		boundKey = true
	end
end

--- Save the game. Returns true so the key stops here. A replay has no game to
-- save, so it returns false and the key goes on as it would without the widget.
local function save(_, _, _, _, isRepeat)
	if Spring.IsReplay() then
		return false
	end
	if isRepeat then
		-- A held key saves once.
		return true
	end
	local name = SAVE.name(Game.mapName, os.date("%Y-%m-%d %H:%M:%S"), lastName)
	lastName = name
	Spring.SendCommands(SAVE.command(name))
	Spring.Echo(string.format(TEXT.saved, name))
	return true
end

function widget:Initialize()
	local err
	SAVE, err = include("save.lua")
	if SAVE then
		I18N, err = include("coilbox_i18n.lua")
	end
	if I18N then
		STRINGS, err = include("strings.lua")
	end
	if not STRINGS then
		log(LOG.ERROR, err)
		widgetHandler:RemoveWidget(self)
		return
	end
	TEXT = I18N.pick(STRINGS, Spring.GetModOptions(), I18N.config(Spring))

	keyActions = { [SAVE.ACTION] = save }
	me = self
	for action, run in pairs(keyActions) do
		addAction(action, run)
	end
	bindDefault()
end

function widget:Shutdown()
	for action in pairs(keyActions) do
		removeAction(action)
	end
	if boundKey then
		Spring.SendCommands("unbind " .. SAVE.KEY .. " " .. SAVE.ACTION)
		boundKey = false
	end
end

-- The action runs from KeyPress when the widget handler has not run it.
-- Splinter Faction's handler calls actionHandler:KeyAction without the key's
-- bound actions, so no key bound to a widget action reaches it, and the engine
-- runs the key's first engine action instead, which for this key is nothing. A
-- handler that does route a key has run the action already and stopped the key
-- there.
--- The engine's name for a key press with its modifiers, as a bind uses it.
local function keySet(key, mods)
	local name = Spring.GetKeySymbol(key)
	if not name then
		return nil
	end
	local prefix = ""
	if mods then
		prefix = (mods.alt and "Alt+" or "") .. (mods.ctrl and "Ctrl+" or "") .. (mods.meta and "Meta+" or "") .. (mods.shift and "Shift+" or "")
	end
	return prefix .. name
end

function widget:KeyPress(key, mods, isRepeat)
	local set = keySet(key, mods)
	if not set then
		return false
	end
	for _, action in ipairs(Spring.GetKeyBindings(set) or {}) do
		local run = keyActions[action.command]
		if run and run(nil, nil, nil, nil, isRepeat) then
			return true
		end
	end
	return false
end
