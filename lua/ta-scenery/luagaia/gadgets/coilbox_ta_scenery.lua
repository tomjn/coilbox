-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Does for Total Annihilation's scenery what the engine does not. A tree that is
-- hit by what starts fires burns, lights others near it, and becomes its own burnt
-- picture. A reclaimed one leaves its mark, and a plant drawn as several pictures
-- plays them.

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

-- Older engines can not start a fire from here, so trees only fall there.
local canBurn = Spring.GetFeatureFireTime ~= nil and Spring.SetFeatureFireTime ~= nil

-- What a fire lights is within 3 of TA's cells of 16, each way. So its middle is less
-- than 3 and a half away.
local REACH = 56

local burns, burnt, reclaimed, plays = {}, {}, {}, {}
-- For how many frames each burns at most before it lights others, and how likely each
-- is to catch fire then.
local sparks, catches = {}, {}
for id, def in pairs(FeatureDefs) do
	local custom = def.customParams or {}
	if canBurn then
		burns[id] = tonumber(custom.ta_burn)
		burnt[id] = custom.ta_burnt
		sparks[id] = custom.ta_spark and tonumber(custom.ta_spark) * Game.gameSpeed
		catches[id] = tonumber(custom.ta_catches or 0) / 100
	end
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
-- The fires that light others, by the frame when they do.
local due = {}
-- What to put in the place of what is gone, once it is gone.
local coming = {}

-- As in TA, each fire lights others once, at any time in the second half of its
-- sparktime. This is the same for every player, as gadgets share the match's own
-- numbers.
local function burning(featureID)
	onFire[featureID] = true
	local most = sparks[Spring.GetFeatureDefID(featureID)]
	if most then
		local frame = Spring.GetGameFrame() + math.random(math.floor(most / 2), most)
		due[frame] = due[frame] or {}
		table.insert(due[frame], featureID)
	end
end

-- Only ever marks one, as the fire is out a frame before the tree is gone.
local function look(featureID)
	if not onFire[featureID] and Spring.GetFeatureFireTime(featureID) > 0 then
		burning(featureID)
	end
end

local function light(featureID, defID)
	Spring.SetFeatureFireTime(featureID, burns[defID] / Game.gameSpeed)
	burning(featureID)
	SendToUnsynced("coilbox_ta_fire", featureID)
end

-- How likely each is to catch fire is its own, and not that of what lights it.
local function spread(featureID)
	local x, _, z = Spring.GetFeaturePosition(featureID)
	for _, other in ipairs(Spring.GetFeaturesInRectangle(x - REACH, z - REACH, x + REACH, z + REACH)) do
		local defID = Spring.GetFeatureDefID(other)
		if burns[defID] and Spring.GetFeatureFireTime(other) <= 0 then
			local ox, _, oz = Spring.GetFeaturePosition(other)
			local near = math.abs(ox - x) < REACH and math.abs(oz - z) < REACH
			if near and math.random() < catches[defID] then
				light(other, defID)
			end
		end
	end
end

local function started(featureID)
	local defID = Spring.GetFeatureDefID(featureID)
	if burnt[defID] then
		watched[featureID % LOOKS][featureID] = true
		look(featureID)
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
-- The engine looks at the health after this, so one that gets it back lives.
-- What crushes a tree has no weapon.
function gadget:FeatureDamaged(featureID, defID, _, damage, weaponDefID)
	if not burns[defID] or not weaponDefID or weaponDefID < 0 then
		return
	end
	if Spring.GetFeatureFireTime(featureID) <= 0 then
		if math.random() >= WeaponDefs[weaponDefID].fireStarter then
			return
		end
		light(featureID, defID)
	end
	-- The engine gives no feature less health than this.
	Spring.SetFeatureHealth(featureID, math.max(0.1, Spring.GetFeatureHealth(featureID) + damage))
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

	for _, featureID in ipairs(due[frame] or {}) do
		-- One that is gone lights nothing.
		if onFire[featureID] and Spring.GetFeatureFireTime(featureID) > 0 then
			spread(featureID)
		end
	end
	due[frame] = nil

	for featureID in pairs(watched[frame % LOOKS]) do
		look(featureID)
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
