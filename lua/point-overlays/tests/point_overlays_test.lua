-- The point overlay gadget, run against stub engine calls.

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local GADGET = root .. "/luarules/gadgets/point_overlays.lua"
local FOLDER = "mapconfig/overlays/"

local failures = 0
local function check(what, got, want)
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

--- Loads the gadget as the handler would. `files` is the text of the map's
--- overlay files, by key.
local function load(options)
	local seen = { created = {}, echoed = {}, modes = {} }
	local files = options.files or {}
	local function text_of(path)
		return files[path:match("^mapconfig/overlays/(.+)%.lua$")]
	end
	local world
	world = {
		ipairs = ipairs,
		math = math,
		pairs = pairs,
		pcall = pcall,
		tostring = tostring,
		type = type,
		gadget = {},
		gadgetHandler = {
			IsSyncedCode = function()
				return options.synced ~= false
			end,
		},
		FeatureDefNames = { oilpatch = {}, rock = {} },
		VFS = {
			MAP = "m",
			DirList = function(folder, pattern, mode)
				seen.modes[#seen.modes + 1] = mode or "none"
				check("the folder listed", folder, FOLDER)
				check("the pattern listed", pattern, "*.lua")
				local paths = {}
				for key in pairs(files) do
					paths[#paths + 1] = FOLDER .. key .. ".lua"
				end
				table.sort(paths)
				return paths
			end,
			FileExists = function(path, mode)
				seen.modes[#seen.modes + 1] = mode or "none"
				return text_of(path) ~= nil
			end,
			-- As in the engine, a file that is not there raises an error, and one with
			-- no table for its globals gets the gadget's.
			Include = function(path, globals, mode)
				seen.modes[#seen.modes + 1] = mode or "none"
				local text = assert(text_of(path), "File not seen by VFS")
				return setfenv(assert(loadstring(text, path)), globals or world)()
			end,
		},
		Spring = {
			GetGameFrame = function()
				return options.frame or 0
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
	seen.gadget = world.gadget
	local chunk = assert(loadfile(GADGET))
	setfenv(chunk, world)
	seen.returned = chunk()
	seen.world = world
	return seen
end

local function start(options)
	local seen = load(options)
	seen.gadget:Initialize()
	seen.gadget:GameStart()
	return seen
end

--- What the gadget's own loadOverlay answers for `key`.
local function read(files, key)
	local initialize = load({ files = files }).gadget.Initialize
	for i = 1, math.huge do
		local name, value = debug.getupvalue(initialize, i)
		if name == "loadOverlay" then
			return value(key)
		end
		assert(name, "Initialize does not use loadOverlay")
	end
end

-- Two overlays, one of them as coilbox writes it.
local OIL = [[
-- Written by coilbox from the map project. Edits here are overwritten.
-- project=p overlay=o digest=0
return {
	key = "oil",
	name = "Oil",
	description = "Where derricks stand",
	valueName = "Barrels",
	points = {
		{ x = 100, z = 200, value = 2.5, feature = "OilPatch", heading = -16384 },
		{ x = 300, z = 400, value = -4 },
		{ x = 500, z = 600, feature = "rock", heading = 0 },
		{ x = 1, z = 2, feature = "nosuch", heading = 0 },
		{ x = 3, z = 4, feature = "nosuch", heading = 0 },
	},
}
]]
local GAS = [[return { key = "gas", points = { { x = 700, z = 800, feature = "rock", heading = 90 } } }]]

local seen = start({ files = { oil = OIL, gas = GAS } })
check("features created", #seen.created, 3)
check("overlays are taken in the order of their names", seen.created[1][2], 700)
local patch = seen.created[2]
check("feature", patch[1], "OilPatch")
check("x", patch[2], 100)
check("y is the ground's height", patch[3], 300)
check("z", patch[4], 200)
check("heading", patch[5], -16384)
check("a point with a feature and no value", seen.created[3][2], 500)
check("an unknown feature is reported once", #seen.echoed, 1)
check("and named", seen.echoed[1]:match("nosuch"), "nosuch")
check("the list, and a check and a read of each file", #seen.modes, 5)
for _, mode in ipairs(seen.modes) do
	check("files are looked for in the map alone", mode, "m")
end

local oil = read({ oil = OIL }, "oil")
check("key", oil.key, "oil")
check("name", oil.name, "Oil")
check("description", oil.description, "Where derricks stand")
check("value name", oil.valueName, "Barrels")
check("points", #oil.points, 5)
check("a value", oil.points[1].value, 2.5)
check("a point with no feature", oil.points[2].feature, nil)
check("has its value", oil.points[2].value, -4)
check("a point with no value", oil.points[3].value, nil)
check("an overlay the map does not have", read({ oil = OIL }, "gas"), nil)

local none = start({ files = {} })
check("nothing is placed on a map with no overlays", #none.created, 0)
check("and nothing is said", #none.echoed, 0)

-- Files that do not run, beside a good one.
local broken = start({
	files = {
		calls = "return { points = { { x = math.floor(1.5), z = 1 } } }",
		gas = GAS,
		number = "return 7",
		syntax = "return {",
	},
})
check("the good file is still read", #broken.created, 1)
check("each bad one is reported", #broken.echoed, 3)
for i, key in ipairs({ "calls", "number", "syntax" }) do
	check("by its path", broken.echoed[i]:match("mapconfig/overlays/" .. key .. "%.lua") ~= nil, true)
end

-- Fields of the wrong type.
local odd = read({
	odd = [[return {
		key = 5, name = {}, description = 1, valueName = true,
		points = {
			7,
			{ x = "10", z = 10 },
			{ x = 10 },
			{ x = 1/0, z = 10 },
			{ x = 0/0, z = 10 },
			{ x = 20, z = 30, value = "5", feature = 9, heading = "90" },
			{ x = 40, z = 50, value = 0/0, feature = "rock", heading = {} },
		},
	}]],
}, "odd")
check("the key is the file's name", odd.key, "odd")
check("a name that is no text", odd.name, nil)
check("a description that is no text", odd.description, nil)
check("a value name that is no text", odd.valueName, nil)
check("points with no place are passed over", #odd.points, 2)
check("the first that is left", odd.points[1].x, 20)
check("a value that is no number", odd.points[1].value, nil)
check("a feature that is no text", odd.points[1].feature, nil)
check("a heading that is no number", odd.points[1].heading, nil)
check("a value that is not finite", odd.points[2].value, nil)
check("a good field beside a bad one", odd.points[2].feature, "rock")
check("points that are no table", #read({ odd = "return { points = 3 }" }, "odd").points, 0)

local reach = start({ files = { bad = "gadget = nil return { points = {} }", oil = OIL } })
check("a file cannot change the gadget's globals", reach.world.gadget, reach.gadget)
check("and the next file is read as ever", #reach.created, 2)

local later = start({ files = { oil = OIL }, frame = 900 })
check("nothing is placed after the start of the match", #later.created, 0)

local unsynced = load({ synced = false })
check("the unsynced half is turned down", unsynced.returned, false)
check("licence", load({}).gadget:GetInfo().license, "MIT or GNU GPL, v2 or later")

if failures > 0 then
	print(failures .. " failed")
	os.exit(1)
end
print("all passed")
