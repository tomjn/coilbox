-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Does for Total Annihilation's scenery what the engine does not. A tree that is
-- hit by what starts fires burns, and becomes its own burnt picture. A reclaimed
-- one leaves its mark, and a plant drawn as several pictures plays them.

function gadget:GetInfo()
	return {
		name = "Coilbox TA scenery",
		desc = "Burns, reclaims and plays Total Annihilation's scenery",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 1,
		enabled = true,
	}
end

if not gadgetHandler:IsSyncedCode() then
	return false
end

-- A feature burns for at least 200 frames, so one look at each in that time
-- finds every fire.
local LOOKS = 150

local burns, burnt, reclaimed, plays = {}, {}, {}, {}
for id, def in pairs(FeatureDefs) do
	local custom = def.customParams or {}
	burns[id] = tonumber(custom.ta_burn)
	burnt[id] = custom.ta_burnt
	reclaimed[id] = custom.ta_reclaimed
	if custom.ta_frames then
		plays[id] = {
			frames = tonumber(custom.ta_frames),
			ticks = tonumber(custom.ta_ticks),
			shown = 0,
			-- The pieces of each feature, by feature.
			pieces = {},
		}
	end
end

-- The features that can burn, in one of LOOKS lists each.
local watched = {}
for n = 0, LOOKS - 1 do
	watched[n] = {}
end
local onFire = {}
-- What to put in the place of what is gone, once it is gone.
local coming = {}

local function started(featureID)
	local defID = Spring.GetFeatureDefID(featureID)
	if burnt[defID] then
		watched[featureID % LOOKS][featureID] = true
	end
	local play = plays[defID]
	if play then
		local pieces = Spring.GetFeaturePieceMap(featureID)
		local all = {}
		for n = 0, play.frames - 1 do
			all[n] = pieces["frame" .. n]
			Spring.SetFeaturePieceVisible(featureID, all[n], n == play.shown)
		end
		play.pieces[featureID] = all
	end
end

function gadget:Initialize()
	for _, featureID in ipairs(Spring.GetAllFeatures()) do
		started(featureID)
	end
end

function gadget:FeatureCreated(featureID)
	started(featureID)
end

-- TA's trees have no health, so any hit destroys one. But what starts a fire
-- does no damage to it, however strong it is, and nothing else does while it burns.
-- What crushes a tree has no weapon.
function gadget:FeaturePreDamaged(featureID, defID, _, damage, weaponDefID)
	local ticks = burns[defID]
	if not ticks or not weaponDefID or weaponDefID < 0 then
		return damage
	end
	if (Spring.GetFeatureFireTime(featureID) or 0) > 0 then
		return 0, 0
	end
	-- This is the same for every player, as gadgets share the match's own numbers.
	if math.random() >= WeaponDefs[weaponDefID].fireStarter then
		return damage
	end
	Spring.SetFeatureFireTime(featureID, ticks / Game.gameSpeed)
	onFire[featureID] = true
	SendToUnsynced("coilbox_ta_fire", featureID)
	return 0, 0
end

function gadget:FeatureDestroyed(featureID)
	local defID = Spring.GetFeatureDefID(featureID)
	watched[featureID % LOOKS][featureID] = nil
	local burning = onFire[featureID]
	onFire[featureID] = nil
	if plays[defID] then
		plays[defID].pieces[featureID] = nil
	end

	local into
	local _, _, _, _, left = Spring.GetFeatureResources(featureID)
	if left and left <= 0 then
		into = reclaimed[defID]
	elseif burning and (Spring.GetFeatureHealth(featureID) or 0) > 0 then
		into = burnt[defID]
	end
	if into then
		local x, y, z = Spring.GetFeaturePosition(featureID)
		coming[#coming + 1] = { into, x, y, z, Spring.GetFeatureHeading(featureID) }
	end
end

function gadget:GameFrame(frame)
	if #coming > 0 then
		local now = coming
		coming = {}
		for _, one in ipairs(now) do
			Spring.CreateFeature(one[1], one[2], one[3], one[4], one[5])
		end
	end

	for featureID in pairs(watched[frame % LOOKS]) do
		onFire[featureID] = (Spring.GetFeatureFireTime(featureID) or 0) > 0 or nil
	end

	for _, play in pairs(plays) do
		if frame % play.ticks == 0 then
			local shown = (frame / play.ticks) % play.frames
			if shown ~= play.shown then
				for featureID, pieces in pairs(play.pieces) do
					Spring.SetFeaturePieceVisible(featureID, pieces[play.shown], false)
					Spring.SetFeaturePieceVisible(featureID, pieces[shown], true)
				end
				play.shown = shown
			end
		end
	end
end
