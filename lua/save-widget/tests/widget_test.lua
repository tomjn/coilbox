-- Run: luajit lua/save-widget/tests/widget_test.lua
--
-- The widget file itself, against a stand-in for the engine and a widget
-- handler (issue #6382): the action it adds, the key it binds when none is
-- bound, the command it sends, and that it does nothing in a replay.

local support = dofile((arg[0]:match("^(.*)/[^/]+$") or ".") .. "/support.lua")
local check = support.check

local WIDGET = support.root() .. "/luaui/widgets/coilbox_save.lua"
local CLOCK = "2026-12-21 14:03:09"
local NAME = "Tumult_2026-12-21_14_03_09"

--- The widget loaded into a stand-in engine.
-- @param options table? hotkeys (action -> keys already bound), replay, handler
--   ("actions" for a handler with an actionHandler, "standin" for one without),
--   language (the engine config's `language`)
local function scene(options)
	options = options or {}
	local S = {
		commands = {},
		echoed = {},
		added = {},
		removed = {},
		bindings = {},
		hotkeys = options.hotkeys or {},
		removedWidget = false,
	}
	local env = setmetatable({}, { __index = _G })
	env.widget = {}
	env.LOG = { ERROR = "error" }
	env.Game = { mapName = "Tumult" }
	env.os = { date = function() return CLOCK end }
	env.VFS = {
		RAW_FIRST = 1,
		FileExists = function(path)
			local file = io.open(support.root() .. "/" .. path:gsub("^LuaUI/", "luaui/"), "rb")
			if file then
				file:close()
			end
			return file ~= nil
		end,
		Include = function(path)
			local chunk = assert(loadfile(support.root() .. "/" .. path:gsub("^LuaUI/", "luaui/")))
			setfenv(chunk, env)
			return chunk()
		end,
	}
	env.Spring = {
		Log = function() end,
		Echo = function(line)
			S.echoed[#S.echoed + 1] = line
		end,
		SendCommands = function(line)
			S.commands[#S.commands + 1] = line
		end,
		GetActionHotKeys = function(action)
			return S.hotkeys[action] or {}
		end,
		GetModOptions = function()
			return {}
		end,
		GetConfigString = function(key, default)
			if key == "language" and options.language then
				return options.language
			end
			return default
		end,
		IsReplay = function()
			return options.replay == true
		end,
		GetKeySymbol = function(key)
			return ({ [291] = "f8", [102] = "f" })[key]
		end,
		-- What the engine has bound to a key press, as { command = <action> }.
		GetKeyBindings = function(set)
			return S.bindings[set] or {}
		end,
	}
	local actions = {}
	local handler = {}
	function handler:RemoveWidget()
		S.removedWidget = true
	end
	if options.handler == "standin" then
		function handler:AddAction(action, run, data, types)
			S.added[#S.added + 1] = { action = action, types = types }
			actions[action] = run
		end
		function handler:RemoveAction(action)
			S.removed[#S.removed + 1] = action
			actions[action] = nil
		end
	else
		handler.actionHandler = {
			AddAction = function(_, who, action, run, data, types)
				S.added[#S.added + 1] = { action = action, types = types, who = who }
				actions[action] = run
			end,
			RemoveAction = function(_, who, action)
				S.removed[#S.removed + 1] = action
				actions[action] = nil
			end,
		}
	end
	env.widgetHandler = handler

	local chunk = assert(loadfile(WIDGET))
	setfenv(chunk, env)
	chunk()
	S.widget = env.widget
	S.actions = actions
	-- `/savegame` in the console, or the key through a handler that routes it.
	function S.run(isRepeat)
		return actions.savegame("savegame", "", {}, nil, isRepeat)
	end
	S.widget:Initialize()
	return S
end

local function count(list, item)
	local n = 0
	for _, value in ipairs(list) do
		n = n + (value == item and 1 or 0)
	end
	return n
end

--------------------------------------------------------------------------------
-- The widget's own details
--------------------------------------------------------------------------------

do
	local S = scene()
	local info = S.widget:GetInfo()
	check("it is offered under MIT or GPL v2 or later", info.license == "MIT or GNU GPL, v2 or later", tostring(info.license))
	check("it asks for the handler itself", info.handler == true)
	check("it loads", not S.removedWidget)
end

--------------------------------------------------------------------------------
-- The action
--------------------------------------------------------------------------------

do
	local S = scene()
	check("it adds the engine's savegame action", S.actions.savegame ~= nil)
	check("and no other", S.added[1] and #S.added == 1 and S.added[1].action == "savegame")
	check("as a console command and a key press", S.added[1].types == "tp", tostring(S.added[1].types))
	check("it is added for this widget", S.added[1].who == S.widget)
end

do
	local S = scene({ handler = "standin" })
	check("a handler with no actionHandler gets the action through its own AddAction", S.actions.savegame ~= nil and #S.added == 1)
	S.widget:Shutdown()
	check("and has it removed the same way", S.actions.savegame == nil and S.removed[1] == "savegame")
end

do
	local S = scene()
	local took = S.run()
	check("the action says it took the key", took == true)
	local sent = {}
	for _, line in ipairs(S.commands) do
		if line:match("^save ") then
			sent[#sent + 1] = line
		end
	end
	check("it sends one save command", #sent == 1, #sent .. " sent")
	check("named for the map, the date and the time", sent[1] == "save " .. NAME, tostring(sent[1]))
	check("without -y, so a file is never overwritten", not sent[1]:find("%-y"))
	check("it echoes one line", #S.echoed == 1, #S.echoed .. " lines")
	check("saying the game was saved and under what name", S.echoed[1] == "Coilbox: game saved as " .. NAME .. ".", tostring(S.echoed[1]))
end

do
	local S = scene()
	S.run()
	S.run()
	local sent = {}
	for _, line in ipairs(S.commands) do
		if line:match("^save ") then
			sent[#sent + 1] = line
		end
	end
	check("a second save in the same second has another name", sent[1] == "save " .. NAME and sent[2] == "save " .. NAME .. "_2", tostring(sent[2]))
end

do
	local S = scene()
	S.run(true)
	check("a held key does not save again", #S.echoed == 0 and count(S.commands, "save " .. NAME) == 0)
end

do
	local S = scene({ language = "fr" })
	S.run()
	check("it says it in the player's language", S.echoed[1] == "Coilbox : partie sauvegardée sous le nom " .. NAME .. ".", tostring(S.echoed[1]))
end

--------------------------------------------------------------------------------
-- A replay
--------------------------------------------------------------------------------

do
	local S = scene({ replay = true })
	local took = S.run()
	check("in a replay nothing is sent", #S.commands <= 1 and count(S.commands, "save " .. NAME) == 0, table.concat(S.commands, " | "))
	check("nothing is echoed", #S.echoed == 0)
	check("and the key is left for the engine", took == false)
end

--------------------------------------------------------------------------------
-- The key
--------------------------------------------------------------------------------

do
	local S = scene()
	check("with no key bound it binds the engine's own", count(S.commands, "bind Ctrl+Shift+f8 savegame") == 1, table.concat(S.commands, " | "))
	S.widget:Shutdown()
	check("and unbinds it on shutdown", count(S.commands, "unbind Ctrl+Shift+f8 savegame") == 1, table.concat(S.commands, " | "))
	check("the action goes on shutdown too", S.actions.savegame == nil and S.removed[1] == "savegame")
end

do
	local S = scene({ hotkeys = { savegame = { "Ctrl+Shift+f8" } } })
	check("with the engine's key still bound it binds nothing", #S.commands == 0, table.concat(S.commands, " | "))
	S.widget:Shutdown()
	check("and unbinds nothing", #S.commands == 0, table.concat(S.commands, " | "))
end

do
	local S = scene({ hotkeys = { savegame = { "Ctrl+F9" } } })
	check("a key the player chose is left alone", #S.commands == 0, table.concat(S.commands, " | "))
end

--------------------------------------------------------------------------------
-- A handler that does not route a key to the action
--------------------------------------------------------------------------------

do
	local S = scene()
	S.bindings["Ctrl+Shift+f8"] = { { command = "savegame" } }
	local took = S.widget:KeyPress(291, { ctrl = true, shift = true }, false)
	check("the key press saves through KeyPress", took == true and count(S.commands, "save " .. NAME) == 1, table.concat(S.commands, " | "))
	check("and echoes", #S.echoed == 1)
end

do
	local S = scene()
	S.bindings["Ctrl+Shift+f8"] = { { command = "savegame" } }
	local took = S.widget:KeyPress(291, { shift = true }, false)
	check("another key set is not the save key", took == false and count(S.commands, "save " .. NAME) == 0)
	check("a key with no symbol is ignored", S.widget:KeyPress(5, {}, false) == false)
	check("a key bound to another action is ignored", S.widget:KeyPress(102, { ctrl = true }, false) == false)
end

do
	local S = scene({ replay = true })
	S.bindings["Ctrl+Shift+f8"] = { { command = "savegame" } }
	local took = S.widget:KeyPress(291, { ctrl = true, shift = true }, false)
	check("in a replay KeyPress takes nothing", took == false and count(S.commands, "save " .. NAME) == 0)
end

support.report()
