-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Lays the pictures of Total Annihilation's flat plants and heaps of wreckage on
-- the ground, where a model would be partly under it. The engine does that for
-- what is made in a match, but not for what is on the map from the start.
--
-- TA shows a place half its height further up the screen. So each picture is
-- slanted to the slope it is on, and looks as it does in TA from TA's angle. One
-- whose feature is turned is turned with it.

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
-- Whether the engine has decals that are not turned yet.
local waiting = false

-- How far a feature is turned, in radians from south to east.
local function angle(featureID)
	return Spring.GetFeatureHeading(featureID) * math.pi / 32768
end

local function lay(featureID, picture)
	local x, _, z = Spring.GetFeaturePosition(featureID)
	local across, along = picture.across, picture.along
	local turned = angle(featureID)
	local sin, cos = math.sin(turned), math.cos(turned)
	-- The place that is this far to the feature's own east and south.
	local function place(u, v)
		return x + u * cos + v * sin, z - u * sin + v * cos
	end
	local function ground(u, v)
		return Spring.GetGroundHeight(place(u, v))
	end
	local east = (ground(across / 2, 0) - ground(-across / 2, 0)) / across
	local south = (ground(0, along / 2) - ground(0, -along / 2)) / along
	-- One that rises to the south by more than this is out of TA's sight.
	local far = 1 / (1 - math.min(south, 1.5) / 2)
	local low, high = math.huge, -math.huge
	local corners = {}
	-- Clockwise from the north west.
	for _, at in ipairs({ { -1, -1 }, { 1, -1 }, { 1, 1 }, { -1, 1 } }) do
		local u, v = at[1] * across, at[2] * along
		local to = (v + east * u / 2) * far
		local height = ground(u, to)
		low, high = math.min(low, height), math.max(high, height)
		corners[#corners + 1], corners[#corners + 2] = place(u, to)
	end
	corners[#corners + 1] = high - low + HEADROOM
	local decal = Spring.CreateGroundDecal()
	if decal then
		Spring.SetGroundDecalTexture(decal, picture.file, true)
		Spring.SetGroundDecalQuadPosAndHeight(decal, unpack(corners))
		decals[featureID] = decal
	end
end

-- The feature that the engine made a decal for, if it did.
local function ownerOf(decal)
	local owner = Spring.GetGroundDecalOwner(decal)
	return owner and owner - Game.maxUnits
end

-- The engine turns its own by whole quarters, and not at all for what a feature that
-- was on the map from the start leaves.
local function turn(decal, featureID)
	Spring.SetGroundDecalRotation(decal, -angle(featureID))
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
		local owner = ownerOf(decal)
		if owner then
			has[owner] = decal
		elseif ours[Spring.GetGroundDecalTexture(decal, true)] then
			-- A saved game keeps those from here, but not whose they are.
			Spring.DestroyGroundDecal(decal)
		end
	end
	for _, featureID in ipairs(Spring.GetAllFeatures()) do
		local picture = pictures[Spring.GetFeatureDefID(featureID)]
		if picture and shown then
			hide(featureID, picture, true)
			if has[featureID] then
				turn(has[featureID], featureID)
			else
				lay(featureID, picture)
			end
		end
	end
end

function gadget:FeatureCreated(featureID)
	local picture = pictures[Spring.GetFeatureDefID(featureID)]
	if picture and shown then
		hide(featureID, picture, true)
		-- The engine makes its decal after this.
		waiting = waiting or Spring.GetFeatureHeading(featureID) ~= 0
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
	if now ~= shown then
		shown, waiting = now, now
		decals = {}
		for _, featureID in ipairs(Spring.GetAllFeatures()) do
			local picture = pictures[Spring.GetFeatureDefID(featureID)]
			if picture then
				hide(featureID, picture, now)
			end
		end
	end
	if not waiting then
		return
	end
	waiting = false
	for _, decal in ipairs(Spring.GetAllGroundDecals()) do
		local owner = ownerOf(decal)
		if owner and owner >= 0 and pictures[Spring.GetFeatureDefID(owner)] then
			turn(decal, owner)
		end
	end
end

function gadget:Shutdown()
	for _, decal in pairs(decals) do
		Spring.DestroyGroundDecal(decal)
	end
end
