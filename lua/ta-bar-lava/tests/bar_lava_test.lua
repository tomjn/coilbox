-- The gadget that shows a map's own lava in Beyond All Reason, run against stub
-- engine calls.

local root = (arg[0]:match("^(.*)/tests/[^/]+$") or ".")
local GADGET = root .. "/luagaia/gadgets/coilbox_ta_bar_lava.lua"

local failures = 0
local function check(what, got, want)
	if got ~= want then
		failures = failures + 1
		print(("FAIL %s: got %s, wanted %s"):format(what, tostring(got), tostring(want)))
	end
end

-- The water starts as `water`, and `level` is what the game says of its lava.
local function load(synced, water, level)
	local game = { water = water, level = level }
	local env = {
		gadget = {},
		gadgetHandler = {
			IsSyncedCode = function()
				return synced
			end,
		},
		Spring = {
			GetGameRulesParam = function(name)
				return name == "lavaLevel" and game.level or nil
			end,
			SetDrawWater = function(on)
				game.water = on
			end,
		},
	}
	local chunk = assert(loadfile(GADGET))
	setfenv(chunk, env)
	return chunk(), env.gadget, game
end

local _, gadget, game = load(false, false, -99999)
gadget:Update()
check("the water is back on where the game's lava is put away", game.water, true)
game.water = false
gadget:Update()
check("and again after the game's rules are reloaded", game.water, true)
game.level = 4
gadget:Update()
check("the game's own lava is drawn without water over it", game.water, false)

_, gadget, game = load(false, false, nil)
gadget:Update()
check("a game with no such lava keeps the water it chose", game.water, false)
_, gadget, game = load(false, true, 4)
gadget:Update()
check("and so does one that shows its own", game.water, true)

check("nothing runs synced", load(true, true, nil), false)

if failures > 0 then
	os.exit(1)
end
print("all passed")
