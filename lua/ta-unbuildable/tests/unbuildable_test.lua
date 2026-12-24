-- The unbuildable ground gadget, run against stub engine calls.

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local GADGET = root .. "/luagaia/gadgets/coilbox_ta_unbuildable.lua"

local failures = 0
local function check(what, got, want)
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

-- The speeds of tanks, kbots, hovercraft and ships over each letter's ground.
local SPEEDS = {
	["."] = { 1, 1, 1, 1 },
	L = { 0, 0, 0, 0 },
	-- Ground that only ships cannot cross can still be built on.
	S = { 1, 1, 1, 0 },
}

--- Loads the gadget over `rows` of letters, a letter for each 16 elmos.
local function load(rows, synced)
	local masks = {}
	local env = {
		gadget = {},
		gadgetHandler = {
			IsSyncedCode = function()
				return synced ~= false
			end,
		},
		Game = { mapSizeX = #rows[1] * 16, mapSizeZ = #rows * 16 },
		Spring = {
			GetGroundInfo = function(x, z)
				local letter = rows[math.floor(z / 16) + 1]:sub(x / 16 + 1, x / 16 + 1)
				local speeds = SPEEDS[letter]
				return 0, "name", 0, 1, speeds[1], speeds[2], speeds[3], speeds[4], true
			end,
			SetSquareBuildingMask = function(x, z, mask)
				masks[x .. "," .. z] = mask
			end,
		},
	}
	local chunk = assert(loadfile(GADGET))
	setfenv(chunk, env)
	return chunk(), env.gadget, masks
end

local _, gadget, masks = load({ ".L.", "S.L" })
gadget:Initialize()
check("lava cannot be built on", masks["1,0"], 0)
check("nor in the last corner", masks["2,1"], 0)
local count = 0
for _ in pairs(masks) do
	count = count + 1
end
check("the rest is left alone", count, 2)

check("nothing runs unsynced", load({ "." }, false), false)

if failures > 0 then
	os.exit(1)
end
print("all passed")
