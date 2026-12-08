-- Tests for the widget that starts a game's history widgets afresh after a seek
-- (issue #5781), against a handler with the three calls it makes.

local here = (arg and arg[0] or ""):match("^(.*)/[^/]*$") or "."
local t = dofile(here .. "/support.lua")

local WIDGET = t.root() .. "/luaui/widgets/coilbox_rewind_history.lua"
local SEEKS = "coilbox_rewind_seeks"

local function handlerWith(files)
	local handler = { widgets = {}, knownWidgets = {}, loads = {}, removed = {} }
	local function make(name, filename)
		return { whInfo = { name = name, filename = filename, basename = filename:match("[^/]+$") } }
	end
	for name, filename in pairs(files) do
		handler.widgets[#handler.widgets + 1] = make(name, filename)
		handler.knownWidgets[name] = { filename = filename, fromZip = true }
	end
	function handler:RemoveWidget(widget)
		for i = #self.widgets, 1, -1 do
			if self.widgets[i] == widget then
				table.remove(self.widgets, i)
			end
		end
		self.removed[#self.removed + 1] = widget.whInfo.name
	end
	function handler:LoadWidget(filename, fromZip)
		self.loads[#self.loads + 1] = filename .. " " .. tostring(fromZip)
		for name, known in pairs(self.knownWidgets) do
			if known.filename == filename then
				return make(name, filename)
			end
		end
	end
	function handler:InsertWidget(widget)
		self.widgets[#self.widgets + 1] = widget
	end
	return handler
end

--- The widget file run as a handler runs it. `adapter` is what the playback
-- game's adapter file gives, or nil for none.
local function scene(adapter, handler)
	local params = {}
	local env = t.unsyncedEnv()
	env.widget = {}
	env.widgetHandler = handler
	env.Spring = {
		Echo = function() end,
		GetGameRulesParam = function(name)
			return params[name]
		end,
	}
	env.VFS.ZIP = "z"
	env.VFS.FileExists = function()
		return adapter ~= nil
	end
	env.VFS.Include = function()
		return adapter
	end
	local chunk = assert(loadfile(WIDGET))
	setfenv(chunk, env)
	local returned = chunk()
	local function update(seeks)
		params[SEEKS] = seeks
		env.widget:Update()
	end
	return returned, update, env
end

local FILES = {
	["Resource Bar"] = "LuaUI/Widgets/gui_bastion_resourcebar.lua",
	["Players List"] = "LuaUI/Widgets/gui_bastion_playerslist.lua",
}
local ADAPTER = { historyWidgets = { "GUI_Bastion_ResourceBar.lua", "gui_not_there.lua" } }

do
	local handler = handlerWith(FILES)
	local returned, update, env = scene(ADAPTER, handler)
	t.check("with widgets named it is a widget", returned ~= false)
	t.same("which asks for the handler itself", env.widget:GetInfo().handler, true)
	update(nil)
	update(0)
	update(1)
	t.same("the first frame of a playback is no seek", #handler.loads, 0)
	update(1)
	t.same("nor is a frame with none", #handler.loads, 0)
	update(2)
	t.same("a seek removes the named widget", table.concat(handler.removed, ","), "Resource Bar")
	t.same("and loads its file again, as the handler first did", table.concat(handler.loads, ","), "LuaUI/Widgets/gui_bastion_resourcebar.lua true")
	t.same("so both are there", #handler.widgets, 2)
	update(2)
	t.same("once", #handler.loads, 1)
	update(5)
	t.same("several seeks between two updates are one start", #handler.loads, 2)
end

do
	local handler = handlerWith(FILES)
	local _, update = scene(ADAPTER, handler)
	handler:RemoveWidget(handler.widgets[1])
	handler:RemoveWidget(handler.widgets[1])
	update(1)
	update(2)
	t.same("a widget the viewer has switched off stays off", #handler.loads, 0)
end

for label, adapter in pairs({ ["no adapter"] = false, ["an adapter naming none"] = { name = "BA" } }) do
	local returned = scene(adapter or nil, handlerWith(FILES))
	t.same(label .. ": the file asks not to be loaded", returned, false)
end

do
	local chunk = assert(loadfile(t.root() .. "/adapters/splinter_faction.lua"))
	local named = chunk().historyWidgets or {}
	t.check("Splinter Faction's resource bar keeps a history of research points", table.concat(named, ","):find("gui_bastion_resourcebar.lua", 1, true))
end

t.report()
