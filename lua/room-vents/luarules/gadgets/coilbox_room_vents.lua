-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Splinter Faction puts up to 8 geothermal vents of its own on every map, at random places. On a
-- map with rooms they would come up through the floor of a room or a hall. The game leaves that out
-- when its rules parameters already say where the vents of the map are, as in a loaded save. So this
-- writes the places of the map's own vents there before the game looks:
--
--   customGeovent_<i>_x, customGeovent_<i>_z    the place of a vent
--   customGeovent_count                         how many there are
--
-- The game takes a count of 0 as no count at all, so a map with no vent has a count of 1 and no
-- place. Other games do not read these.
--
-- It makes no vent. `coilbox_feature_placer.lua` does, from the same list.

function gadget:GetInfo()
	return {
		name = "Coilbox room vents",
		desc = "Keeps a game from adding vents of its own to an indoor map",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		-- Before Splinter Faction's game_geovent_spot_generator.lua, which is at 0.
		layer = -1000,
		enabled = true,
	}
end

if not gadgetHandler:IsSyncedCode() then
	return false
end

local ROOMS = "mapconfig/coilbox_rooms.lua"
local LIST = "mapconfig/featureplacer/config.lua"

--- Whether the feature placer makes a vent of a feature with this name.
local function isVent(name)
	name = tostring(name):lower()
	local def = FeatureDefNames[name]
	if def then
		return def.geoThermal == true
	end
	return name:find("geovent", 1, true) ~= nil
end

function gadget:Initialize()
	if not VFS.FileExists(ROOMS, VFS.MAP) then
		return
	end
	-- A loaded save has them, and so has a match whose LuaRules were loaded again.
	if Spring.GetGameRulesParam("customGeovent_count") then
		return
	end

	local rows = {}
	if VFS.FileExists(LIST, VFS.MAP) then
		-- With what this gadget can call, because the list includes another file with VFS.
		rows = VFS.Include(LIST, nil, VFS.MAP).objectlist or {}
	end
	local count = 0
	for _, row in ipairs(rows) do
		if isVent(row.name) then
			count = count + 1
			Spring.SetGameRulesParam("customGeovent_" .. count .. "_x", row.x)
			Spring.SetGameRulesParam("customGeovent_" .. count .. "_z", row.z)
		end
	end
	Spring.SetGameRulesParam("customGeovent_count", math.max(count, 1))
end
