-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Lays the pictures of Total Annihilation's flat plants and heaps of wreckage on
-- the ground, where a model would be partly under it. The engine does that for
-- what is made in a match, but not for what is on the map from the start.
--
-- TA shows a place half its height further up the screen. So each picture is
-- slanted to the slope it is on, and looks as it does in TA from TA's angle.

function gadget:GetInfo()
	return {
		name = "Coilbox TA ground pictures",
		desc = "Lays Total Annihilation's plants and heaps on the ground",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 3,
		enabled = true,
	}
end

if gadgetHandler:IsSyncedCode() then
	return false
end

-- What the engine adds to the most that the ground rises under a decal.
local HEADROOM = 25

-- The picture of each kind of feature, and how far it goes from the middle.
local pictures = {}
-- The files of those pictures.
local ours = {}
for id, def in pairs(FeatureDefs) do
	local custom = def.customParams or {}
	local file, across, along = (custom.ta_ground or ""):match("^(%S+) (%d+) (%d+)$")
	if file then
		ours[file] = true
		pictures[id] = {
			file = file,
			across = tonumber(across) * 8,
			along = tonumber(along) * 8,
			flat = custom.ta_flat ~= nil,
		}
	end
end

-- The decal of each feature that has one from here.
local decals = {}
local shown

local function lay(featureID, picture)
	local x, _, z = Spring.GetFeaturePosition(featureID)
	local across, along = picture.across, picture.along
	local ground = Spring.GetGroundHeight
	local east = (ground(x + across / 2, z) - ground(x - across / 2, z)) / across
	local south = (ground(x, z + along / 2) - ground(x, z - along / 2)) / along
	-- One that rises to the south by more than this is out of TA's sight.
	local far = 1 / (1 - math.min(south, 1.5) / 2)
	local low, high = math.huge, -math.huge
	local corners = {}
	-- Clockwise from the north west.
	for _, at in ipairs({ { -1, -1 }, { 1, -1 }, { 1, 1 }, { -1, 1 } }) do
		local u, v = at[1] * across, at[2] * along
		local to = z + (v + east * u / 2) * far
		local height = ground(x + u, to)
		low, high = math.min(low, height), math.max(high, height)
		corners[#corners + 1] = x + u
		corners[#corners + 1] = to
	end
	corners[#corners + 1] = high - low + HEADROOM
	local decal = Spring.CreateGroundDecal()
	if decal then
		Spring.SetGroundDecalTexture(decal, picture.file, true)
		Spring.SetGroundDecalQuadPosAndHeight(decal, unpack(corners))
		decals[featureID] = decal
	end
end

-- A flat plant is all in its picture, so its model shows only without that.
local function hide(featureID, picture, on)
	if picture.flat then
		Spring.SetFeatureNoDraw(featureID, on)
	end
end

local function wanted()
	return Spring.CreateGroundDecal ~= nil and Spring.GetConfigInt("GroundDecals", 1) ~= 0
end

function gadget:Initialize()
	if not next(pictures) then
		return gadgetHandler:RemoveGadget(self)
	end
	shown = wanted()
	local has = {}
	for _, decal in ipairs(shown and Spring.GetAllGroundDecals() or {}) do
		local owner = Spring.GetGroundDecalOwner(decal)
		if owner then
			has[owner - Game.maxUnits] = true
		elseif ours[Spring.GetGroundDecalTexture(decal, true)] then
			-- A saved game keeps those from here, but not whose they are.
			Spring.DestroyGroundDecal(decal)
		end
	end
	for _, featureID in ipairs(Spring.GetAllFeatures()) do
		local picture = pictures[Spring.GetFeatureDefID(featureID)]
		if picture and shown then
			hide(featureID, picture, true)
			if not has[featureID] then
				lay(featureID, picture)
			end
		end
	end
end

function gadget:FeatureCreated(featureID)
	local picture = pictures[Spring.GetFeatureDefID(featureID)]
	if picture and shown then
		hide(featureID, picture, true)
	end
end

function gadget:FeatureDestroyed(featureID)
	if decals[featureID] then
		Spring.DestroyGroundDecal(decals[featureID])
		decals[featureID] = nil
	end
end

-- A player can turn decals off and on. The engine then drops those from here, and
-- gives every feature one itself when they are on again.
function gadget:Update()
	local now = wanted()
	if now == shown then
		return
	end
	shown = now
	decals = {}
	for _, featureID in ipairs(Spring.GetAllFeatures()) do
		local picture = pictures[Spring.GetFeatureDefID(featureID)]
		if picture then
			hide(featureID, picture, now)
		end
	end
end

function gadget:Shutdown()
	for _, decal in pairs(decals) do
		Spring.DestroyGroundDecal(decal)
	end
end
