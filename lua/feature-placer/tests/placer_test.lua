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
	local seen = { created = {}, echoed = {}, included = {} }
	local env = {
		tostring = tostring,
		ipairs = ipairs,
		gadget = {},
		gadgetHandler = {
			IsSyncedCode = function()
				return options.synced ~= false
			end,
		},
		FeatureDefNames = { rock = {}, geovent = {} },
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
				seen.created[#seen.created + 1] = { ... }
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
