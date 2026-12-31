-- The room vents gadget, run against stub engine calls, and then what Splinter Faction 0.2.26 reads
-- of it.

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local GADGET = root .. "/luarules/gadgets/coilbox_room_vents.lua"
local ROOMS = "mapconfig/coilbox_rooms.lua"
local LIST = "mapconfig/featureplacer/config.lua"

local failures = 0
local function check(what, got, want)
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

--- Loads the gadget as the handler would and starts it. `rows` is the list of the feature placer,
--- and without it the map has none. `params` is what a loaded save brings.
local function load(options)
	local seen = { params = options.params or {}, writes = 0 }
	local files = { [ROOMS] = options.rooms ~= false, [LIST] = options.rows ~= nil }
	local env = {
		tostring = tostring,
		ipairs = ipairs,
		math = math,
		gadget = {},
		gadgetHandler = {
			IsSyncedCode = function()
				return options.synced ~= false
			end,
		},
		FeatureDefNames = {
			rock = {},
			geovent = { geoThermal = true },
			cbi_metal_socket_vent = { geoThermal = true },
			geoventless = { geoThermal = false },
		},
		VFS = {
			MAP = "m",
			-- The game could have a file with one of these names, and only the map's counts.
			FileExists = function(path, mode)
				return mode ~= "m" or files[path] == true
			end,
			Include = function(path, with, mode)
				check("the file that is read", path, LIST)
				-- It includes `set.lua` itself, so an empty environment stops all of LuaRules.
				check("and that it can call what the gadget can", with, nil)
				check("and where it is read from", mode, "m")
				return { objectlist = options.rows }
			end,
		},
		Spring = {
			GetGameRulesParam = function(name)
				return seen.params[name]
			end,
			SetGameRulesParam = function(name, value)
				seen.writes = seen.writes + 1
				seen.params[name] = value
			end,
		},
	}
	local chunk = assert(loadfile(GADGET))
	setfenv(chunk, env)
	seen.returned = chunk()
	seen.gadget = env.gadget
	if seen.returned ~= false then
		seen.gadget:Initialize()
	end
	return seen
end

--- The places the game takes, or nil where it makes vents of its own. As
--- `loadGeoventsFromRulesParams` in its game_geovent_spot_generator.lua.
local function game(params)
	local count = params.customGeovent_count or 0
	if count == 0 then
		return nil
	end
	local places = {}
	for i = 1, count do
		local x, z = params["customGeovent_" .. i .. "_x"], params["customGeovent_" .. i .. "_z"]
		if x and z then
			places[#places + 1] = x .. "," .. z
		end
	end
	return table.concat(places, " ")
end

local seen = load({
	rows = {
		{ name = "rock", x = 1, z = 2, rot = 0 },
		{ name = "cbi_metal_socket_vent", x = 640, z = 1024, rot = 0 },
		{ name = "GeoVent", x = 2000, z = 304, rot = 0 },
		{ name = "geoventless", x = 3, z = 4, rot = 0 },
		{ name = "nosuch", x = 5, z = 6, rot = 0 },
		{ name = "GeoVent2", x = 48, z = 64, rot = 0 },
	},
})
check("the game takes the vents of the map", game(seen.params), "640,1024 2000,304 48,64")
check("and their number", seen.params.customGeovent_count, 3)

check("no vent on the map is none in the game", game(load({ rows = {} }).params), "")
check("nor is a map without features", game(load({}).params), "")
check("a map without rooms is left to the game", game(load({ rooms = false, rows = {} }).params), nil)

local saved = load({
	rows = { { name = "geovent", x = 1, z = 1 } },
	params = { customGeovent_count = 1, customGeovent_1_x = 8, customGeovent_1_z = 16 },
})
check("a loaded save keeps what it has", game(saved.params), "8,16")
check("and nothing is written", saved.writes, 0)

check("the unsynced half is turned down", load({ synced = false }).returned, false)

local info = seen.gadget:GetInfo()
check("it starts before the game's gadget", info.layer < 0, true)
check("licence", info.license, "MIT or GNU GPL, v2 or later")

if failures > 0 then
	print(failures .. " failed")
	os.exit(1)
end
print("all passed")
