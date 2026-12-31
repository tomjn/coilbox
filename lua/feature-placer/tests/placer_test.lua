-- The feature placer gadget, run against stub engine calls.

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local GADGET = root .. "/luagaia/gadgets/coilbox_feature_placer.lua"

local failures = 0
local function check(what, got, want)
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

--- Loads the gadget as the handler would, and answers what it did.
local function load(options)
	local seen = { created = {}, params = {}, echoed = {}, included = {} }
	local env = {
		tostring = tostring,
		ipairs = ipairs,
		gadget = {},
		gadgetHandler = {
			IsSyncedCode = function()
				return options.synced ~= false
			end,
		},
		FeatureDefNames = {
			rock = {},
			geovent = { geoThermal = true },
			steam = { geoThermal = true },
			geoventless = { geoThermal = false },
		},
		VFS = {
			Include = function(path)
				seen.included[#seen.included + 1] = path
				return { objectlist = options.rows }
			end,
		},
		Spring = {
			GetGameFrame = function()
				return options.frame or -1
			end,
			GetGroundHeight = function(x, z)
				return x + z
			end,
			CreateFeature = function(...)
				if options.full then
					return nil
				end
				seen.created[#seen.created + 1] = { ... }
				return #seen.created
			end,
			SetFeatureRulesParam = function(id, name, value, access)
				seen.params[id] = { name, value, access.public }
			end,
			Echo = function(text)
				seen.echoed[#seen.echoed + 1] = text
			end,
		},
	}
	local chunk = assert(loadfile(GADGET))
	setfenv(chunk, env)
	seen.returned = chunk()
	seen.gadget = env.gadget
	return seen
end

local seen = load({
	rows = {
		{ name = "Rock", x = 100, z = 200, rot = 16384 },
		{ name = "nosuch", x = 1, z = 2, rot = 0 },
		{ name = "geovent", x = 300, z = 400, rot = -8192 },
		{ name = "nosuch", x = 3, z = 4, rot = 0 },
	},
})
seen.gadget:GameStart()

check("the list read", seen.included[1], "mapconfig/featureplacer/config.lua")
check("features created", #seen.created, 2)
local rock = seen.created[1]
check("name", rock[1], "Rock")
check("x", rock[2], 100)
check("y is the ground's height", rock[3], 300)
check("z", rock[4], 200)
check("heading", rock[5], 16384)
check("second name", seen.created[2][1], "geovent")
check("second heading", seen.created[2][5], -8192)
check("an unknown name is reported once", #seen.echoed, 1)
check("and named", seen.echoed[1]:match("nosuch"), "nosuch")

local vents = load({
	rows = {
		{ name = "Steam", x = 1, z = 1, rot = 0 },
		{ name = "GeoVent2", x = 2, z = 2, rot = 0 },
		{ name = "geoventless", x = 3, z = 3, rot = 0 },
		{ name = "rock", x = 4, z = 4, rot = 0 },
	},
})
vents.gadget:GameStart()
check("all four are placed", #vents.created, 4)
check("a vent of the author's own is marked", vents.params[1] and vents.params[1][1], "customGeovent")
check("with the number that the game asks for", vents.params[1] and vents.params[1][2], 1)
check("for every player to read", vents.params[1] and vents.params[1][3], true)
check("a vent only the map file defines is a plain one", vents.created[2][1], "geovent")
check("and marked", vents.params[2] ~= nil, true)
check("one that is no vent keeps its name", vents.created[3][1], "geoventless")
check("and has no mark", vents.params[3], nil)
check("nor has a rock", vents.params[4], nil)

local full = load({ rows = { { name = "geovent", x = 1, z = 1 } }, full = true })
full.gadget:GameStart()
check("a vent the engine has no room for is passed over", next(full.params), nil)

local loaded = load({ rows = { { name = "rock", x = 1, z = 1 } }, frame = 900 })
loaded.gadget:GameStart()
check("nothing is placed again in a loaded save", #loaded.created, 0)

local unsynced = load({ rows = {}, synced = false })
check("the unsynced half is turned down", unsynced.returned, false)

local info = load({ rows = {} }).gadget:GetInfo()
check("licence", info.license, "MIT or GNU GPL, v2 or later")

if failures > 0 then
	print(failures .. " failed")
	os.exit(1)
end
print("all passed")
