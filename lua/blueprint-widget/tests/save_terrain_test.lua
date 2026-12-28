-- Run: luajit lua/blueprint-widget/tests/save_terrain_test.lua
--
-- Saving in a match with terraform takes the ground too, whether or not the
-- panel has been opened (issue #6747). This loads the widget file itself, so
-- the stub answers what the widget asks of the engine as it loads, and any
-- gl call it has no answer of its own for does nothing.

local support = dofile((arg[0]:match("^(.*)/[^/]+$") or ".") .. "/support.lua")
local check, show = support.check, support.show
local JSON = support.module("json.lua")
local MODEL = support.module("model.lua")
local LUAUI = support.root() .. "/luaui/"
local SPOOL = "LuaUI/Config/coilbox_blueprints_spool.json"

local LEVEL = { id = 39736, action = "levelground" }
local SOLAR = support.def(1, "energysolar", { isBuilding = true, xsize = 8, zsize = 8 })
local FACTORY = support.def(2, "factorycloak", { isBuilding = true, xsize = 12, zsize = 12, buildOptions = { 10 } })
local CON = support.def(10, "cloakcon", { buildOptions = { 1, 2 } })

local function nothing() end

--- Load the widget into a match whose team has no units yet, with a pad
-- raised by 40 from 256 to 384 each way. It has run before, so the panel
-- stays shut.
-- @return table the engine stub with the widget, its key actions, what it
--   uploaded, and saved(), the entries it saved
local function load()
	local E = support.engine({ SOLAR, FACTORY, CON }, {
		mapSizeX = 1024,
		mapSizeZ = 1024,
		ground = function(x, z)
			return x >= 256 and x <= 384 and z >= 256 and z <= 384 and 40 or 0
		end,
	})
	local S = E.Spring
	S.GetGroundOrigHeight = function()
		return 0
	end
	S.GetTeamUnits = function()
		local out = {}
		for id in pairs(E.units) do
			out[#out + 1] = id
		end
		table.sort(out)
		return out
	end
	S.GetTeamUnitsCounts = function()
		return {}
	end
	S.GetUnitsInRectangle = function(x0, z0, x1, z1)
		local out = {}
		for _, id in ipairs(S.GetTeamUnits()) do
			local u = E.units[id]
			if u.x >= x0 and u.x <= x1 and u.z >= z0 and u.z <= z1 then
				out[#out + 1] = id
			end
		end
		return out
	end
	S.GetSpectatingState = function()
		return false
	end
	S.GetViewGeometry = function()
		return 1920, 1080
	end
	S.GetActionHotKeys = function()
		return { "x" }
	end
	S.TraceScreenRay = function(x, y)
		return "ground", { x, 0, y }
	end
	S.GetModOptions = function()
		return {}
	end
	S.DiffTimers = function()
		return 0
	end
	S.GetConfigString, S.GetConfigInt, S.GetTimer, S.GetTimerMicros = nothing, nothing, nothing, nothing
	S.Log, S.SendCommands = nothing, nothing

	E.uploads, E.actions, E.widget = {}, {}, {}
	local buffer = {
		Define = nothing,
		Delete = nothing,
		AttachVertexBuffer = nothing,
		AttachIndexBuffer = nothing,
		DrawElements = nothing,
		Upload = function(_, numbers)
			E.uploads[#E.uploads + 1] = numbers
		end,
	}
	local gl = {
		CreateShader = function()
			return 1
		end,
		GetVBO = function()
			return buffer
		end,
		GetVAO = function()
			return buffer
		end,
		GetTextHeight = function()
			return 0.7
		end,
	}
	setmetatable(gl, { __index = function()
		return nothing
	end })

	local files = {}
	local env = {
		widget = E.widget,
		widgetHandler = {
			AddAction = function(_, name, run)
				E.actions[name] = run
			end,
		},
		Spring = S,
		UnitDefs = E.UnitDefs,
		UnitDefNames = E.UnitDefNames,
		Game = E.Game,
		WG = E.WG,
		LOG = {},
		GL = {},
		gl = gl,
		VFS = {
			FileExists = function(path)
				return path:find("^LuaUI/coilbox_blueprints/") ~= nil
			end,
			Include = function(path)
				return dofile(LUAUI .. path:sub(#"LuaUI/" + 1))
			end,
		},
		-- the spool, kept in memory
		io = {
			open = function(path, mode)
				if mode == "r" and not files[path] then
					return nil
				end
				return {
					read = function()
						return files[path]
					end,
					write = function(_, text)
						files[path] = text
					end,
					close = nothing,
				}
			end,
		},
	}
	setfenv(assert(loadfile(LUAUI .. "widgets/coilbox_blueprints.lua")), setmetatable(env, { __index = _G }))()

	E.saved = function()
		return files[SPOOL] and JSON.decode(files[SPOOL]).blueprints or {}
	end
	E.widget:SetConfigData({ seen = true })
	E.widget:Initialize()
	return E
end

--- The match has started: a builder that can terraform, a solar collector on
-- the pad and a factory beside it.
local function start(E)
	E.units[100] = { def = 10, x = 800, z = 800, cmdDescs = { LEVEL } }
	E.units[200] = { def = 1, x = 320, z = 320 }
	E.units[201] = { def = 2, x = 320, z = 448 }
end

local function savedTerrain(E)
	local saved = E.saved()
	return #saved == 1 and saved[1].terrain ~= nil and #saved[1].terrain > 0, show(saved)
end

local E = load()
start(E)
E.WG.CoilboxBlueprints.capture(240, 240, 400, 400)
check("capturing takes the ground when the panel was never opened", savedTerrain(E))

E = load()
E.units[100] = { def = 10, x = 800, z = 800, cmdDescs = { LEVEL } }
E.WG.CoilboxBlueprints.capture(240, 240, 400, 400)
check("so does capturing ground with no buildings on it", savedTerrain(E))

E = load()
start(E)
E.selected = { 200 }
E.actions.coilbox_blueprints_save()
check("the save key takes the ground under the selection", savedTerrain(E))

E = load()
start(E)
E.selected = { 200, 201 }
E.actions.coilbox_blueprints_save()
check("so it does with a factory selected, which cannot terraform itself", savedTerrain(E))

E = load()
E.units[100] = { def = 10, x = 800, z = 800 }
E.units[200] = { def = 1, x = 320, z = 320 }
E.selected = { 200 }
E.actions.coilbox_blueprints_save()
check("a match with no terraform saves the building alone", #E.saved() == 1 and E.saved()[1].terrain == nil, show(E.saved()))

-- the box dragged after Capture's key is coloured for what it will take
E = load()
start(E)
E.actions.coilbox_blueprints_save_ground()
E.widget:MousePress(240, 240, 1)
E.widget:MouseMove(400, 400)
E.uploads = {}
E.widget:DrawWorld()
local raised = MODEL.COLORS.raised
local coloured = false
for _, numbers in ipairs(E.uploads) do
	for i = 1, #numbers - 2 do
		coloured = coloured or (numbers[i] == raised[1] and numbers[i + 1] == raised[2] and numbers[i + 2] == raised[3])
	end
end
check("the box dragged after the capture key is the colour of raised ground", coloured, #E.uploads .. " uploads")
E.widget:MouseRelease()
check("and letting go saves the ground", savedTerrain(E))

support.report()
