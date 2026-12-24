-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Stops building on ground that only aircraft can cross, such as lava. A map's
-- terrain types say how fast each kind of unit is, and nothing about building.

function gadget:GetInfo()
	return {
		name = "Coilbox unbuildable ground",
		desc = "Stops building on lava, cloud and void",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 0,
		enabled = true,
	}
end

if not gadgetHandler:IsSyncedCode() then
	return false
end

-- Elmos of a side of the squares of a type map.
local SQUARE = 16

function gadget:Initialize()
	for x = 0, Game.mapSizeX / SQUARE - 1 do
		for z = 0, Game.mapSizeZ / SQUARE - 1 do
			local _, _, _, _, tank, kbot, hover, ship = Spring.GetGroundInfo(x * SQUARE, z * SQUARE)
			if tank == 0 and kbot == 0 and hover == 0 and ship == 0 then
				Spring.SetSquareBuildingMask(x, z, 0)
			end
		end
	end
end
