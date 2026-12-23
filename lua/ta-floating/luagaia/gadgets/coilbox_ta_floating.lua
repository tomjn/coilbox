-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Lifts Total Annihilation's floating dragon's teeth to the top of the water.
-- The engine stands every feature of a map on the ground, which is the sea bed
-- there, and a floating feature stays at the height it was put at.

function gadget:GetInfo()
	return {
		name = "Coilbox floating features",
		desc = "Lifts Total Annihilation's floating features to the water",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		-- After the feature placer, which works in GameStart too.
		layer = 1,
		enabled = true,
	}
end

if not gadgetHandler:IsSyncedCode() then
	return false
end

local function lift()
	-- A loaded save has its features where they were.
	if Spring.GetGameFrame() > 0 then
		return
	end
	for _, id in ipairs(Spring.GetAllFeatures()) do
		local def = FeatureDefs[Spring.GetFeatureDefID(id)]
		-- Every feature coilbox makes from TA's own is named this way.
		if def.floating and def.name:sub(1, 3) == "ta_" then
			local x, y, z = Spring.GetFeaturePosition(id)
			if y < 0 then
				Spring.SetFeaturePosition(id, x, 0, z)
			end
		end
	end
end

function gadget:Initialize()
	lift()
end

function gadget:GameStart()
	lift()
end
