-- Proves that the end of mission summary goes away when it is clicked and stays
-- away (issue #6780). Run it with:
--
--   luajit lua/mission-runtime/tests/debrief_test.lua
--
-- The real widget is loaded with the real panel model, under a stub of the slice
-- of LuaUI it touches. The stub has no vertex buffers, as spring-headless has
-- none, so the widget draws text alone.
--
-- This directory is not part of the runtime a game vendors. Only luarules/,
-- luaui/ and missions/ are installed into a game.

local support = dofile((arg[0]:match("^(.*)/[^/]+$") or ".") .. "/support.lua")
local check = support.check

local MODEL = dofile(support.root() .. "/luaui/mission_ui/coilbox_panel_model.lua")
local TEXT = dofile(support.root() .. "/luaui/mission_ui/strings.lua").en

local MISSION = {
	objectives = { { id = "first", kind = "primary", text = "Hold on.", hidden = false } },
	dialogue = {},
}

local WIDTH, HEIGHT = 1000, 800

--- The widget, initialised in a running mission, with what it has drawn in
-- `drawn` and the rules params it reads in `params`.
local function newWidget()
	local ui = { params = {}, drawn = {} }
	local env = {
		Spring = {
			Log = function() end,
			GetGameRulesParam = function(name)
				return ui.params[name]
			end,
			GetModOptions = function()
				return { coilbox_mission = "demo" }
			end,
			GetConfigString = function(_, default)
				return default
			end,
			GetMyAllyTeamID = function()
				return 0
			end,
			GetViewGeometry = function()
				return WIDTH, HEIGHT
			end,
			GetSpectatingState = function()
				return false
			end,
		},
		Game = { gameSpeed = 30 },
		GL = {},
		gl = {
			GetTextWidth = function(value)
				return #value * 0.5
			end,
			GetVBO = function() end,
			Text = function(value)
				ui.drawn[#ui.drawn + 1] = value
			end,
		},
		VFS = {
			ZIP = 1,
			FileExists = function()
				return true
			end,
			Include = function(path)
				if path == "missions/demo/mission.lua" then
					return MISSION
				end
				return dofile(support.root() .. "/" .. path)
			end,
		},
		widgetHandler = {
			RemoveWidget = function()
				error("the widget removed itself")
			end,
			RegisterGlobal = function()
				return true
			end,
		},
	}
	env.widget = env
	setmetatable(env, { __index = _G })

	local chunk = assert(loadfile(support.root() .. "/luaui/widgets/coilbox_mission_ui.lua"))
	setfenv(chunk, env)()
	env:Initialize()
	ui.env = env
	return ui
end

--- Whether the summary is on screen, read off what the widget draws.
local function showing(ui)
	ui.drawn = {}
	ui.env:DrawScreen()
	for _, value in ipairs(ui.drawn) do
		if value:find(TEXT.victory, 1, true) then
			return true
		end
	end
	return false
end

local function finish(ui)
	ui.params[MODEL.OVER_PARAM] = 1
	ui.params[MODEL.WINNERS_PARAM] = 1
	ui.params[MODEL.WINNER_PREFIX .. 0] = 1
end

local ui = newWidget()
ui.env:GameFrame()
check("a mission still running has no summary", not showing(ui))

finish(ui)
ui.env:GameFrame()
check("the summary shows once the mission is over", showing(ui))

check("a click outside it is not the summary's", ui.env:MousePress(1, 1) == false)
ui.env:GameFrame()
check("and leaves it on screen", showing(ui))

check("a click on it is", ui.env:MousePress(WIDTH / 2, HEIGHT / 2) == true)
check("and closes it", not showing(ui))
ui.env:GameFrame()
check("it stays closed on the next game frame", not showing(ui))
ui.env:GameOver()
check("and when the engine says the game is over", not showing(ui))
check("a click where it was goes to the map", ui.env:MousePress(WIDTH / 2, HEIGHT / 2) == false)

-- The other way in: the engine's callin before the next game frame.
ui = newWidget()
finish(ui)
ui.env:GameOver()
check("the summary shows when the engine says the game is over", showing(ui))
ui.env:MousePress(WIDTH / 2, HEIGHT / 2)
ui.env:GameFrame()
check("and stays closed after a click then too", not showing(ui))

support.report()
