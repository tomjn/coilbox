-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Stands the features listed by mapconfig/featureplacer/config.lua on the map
-- when the match starts. A row is { name, x, z, rot }, where rot is the
-- engine's 16-bit heading.

function gadget:GetInfo()
	return {
		name = "Coilbox feature placer",
		desc = "Places the features listed in mapconfig/featureplacer/",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 0,
		enabled = true,
	}
end

if not gadgetHandler:IsSyncedCode() then
	return false
end

local LIST = "mapconfig/featureplacer/config.lua"

function gadget:GameStart()
	-- A loaded save already has its features.
	if Spring.GetGameFrame() > 0 then
		return
	end

	local reported = {}
	for _, row in ipairs(VFS.Include(LIST).objectlist or {}) do
		local name = tostring(row.name)
		if FeatureDefNames[name:lower()] then
			local y = Spring.GetGroundHeight(row.x, row.z)
			Spring.CreateFeature(name, row.x, y, row.z, row.rot)
		elseif not reported[name] then
			reported[name] = true
			Spring.Echo("Coilbox feature placer: this game has no feature named " .. name)
		end
	end
end
