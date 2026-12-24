-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Shows the map's own lava in Beyond All Reason, which turns the engine's water
-- off on a lava map to draw lava of its own. `mapconfig/lava.lua` puts that lava
-- away, and this turns the water back on, because the map's lava is painted on
-- the floor to be seen through it.

function gadget:GetInfo()
	return {
		name = "Coilbox lava",
		desc = "Shows the map's own lava in Beyond All Reason",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 0,
		enabled = true,
	}
end

if gadgetHandler:IsSyncedCode() then
	return false
end

-- Beyond All Reason's level for a map with no lava to show.
local NONE = -99999

local shown = false

-- Every frame, because reloading the game's rules turns the water off again.
function gadget:Update()
	if Spring.GetGameRulesParam("lavaLevel") == NONE then
		Spring.SetDrawWater(true)
		shown = true
	elseif shown then
		-- A match option or a command has raised the game's own lava.
		Spring.SetDrawWater(false)
		shown = false
	end
end
