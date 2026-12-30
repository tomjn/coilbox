-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Keeps the pieces of an indoor map standing. Some games switch blocking off
-- for every map feature, or delete each feature near a new building. This
-- switches blocking back on and puts deleted pieces back.
--
-- It only touches features whose definition has the custom parameter
-- coilbox_piece, and only makes those block that have coilbox_blocks as well.
--
-- To take a piece away for good, set the rules parameter coilbox_let_go on it
-- first: Spring.SetFeatureRulesParam(featureID, "coilbox_let_go", 1)

function gadget:GetInfo()
	return {
		name = "Coilbox piece keeper",
		desc = "Keeps the pieces of an indoor map standing and blocking",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 0,
		enabled = true,
	}
end

if not gadgetHandler:IsSyncedCode() then
	return false
end

-- How often to look at the pieces that block, in frames.
local LOOK = 30
-- A piece that is deleted this many times in a row, each time within
-- SHORT_LIFE frames of coming back, stays away.
local SHORT_LIFE = 30
local TRIES = 3

local isPiece = {}
local isBlocker = {}
for defID, def in pairs(FeatureDefs) do
	if def.customParams.coilbox_piece then
		isPiece[defID] = true
		isBlocker[defID] = def.customParams.coilbox_blocks ~= nil
	end
end

-- The features on the map that have to block.
local blockers = {}
-- The pieces to put back in the next frame.
local gone = {}
-- For each feature put back: the frame, and how many short lives came before.
local returned = {}
local reported = {}
local scanned = false

local function letGo(featureID)
	return (Spring.GetFeatureRulesParam(featureID, "coilbox_let_go") or 0) ~= 0
end

local function block(featureID)
	local blocking, solid, _, _, crushable = Spring.GetFeatureBlocking(featureID)
	-- Every feature starts out crushable, so heavy units would drive over it.
	if (not blocking or not solid or crushable) and not letGo(featureID) then
		Spring.SetFeatureBlocking(featureID, true, true, true, true, false)
	end
end

--- Puts `piece` on the list, unless the game keeps deleting it.
local function lose(piece)
	if piece.short < TRIES then
		gone[#gone + 1] = piece
	elseif not reported[piece.defID] then
		reported[piece.defID] = true
		Spring.Echo("Coilbox piece keeper: this game keeps deleting " .. FeatureDefs[piece.defID].name)
	end
end

--- Whether the game, or a save it loaded, already put `piece` back. Another of
--- its kind can stand above or below it.
local function stands(piece)
	local x, z = piece.x, piece.z
	-- The engine lifts a new feature out of the ground only later in the frame.
	local ground = Spring.GetGroundHeight(x, z)
	local height = math.max(piece.y, ground)
	for _, id in ipairs(Spring.GetFeaturesInRectangle(x - 1, z - 1, x + 1, z + 1)) do
		if Spring.GetFeatureDefID(id) == piece.defID and Spring.GetFeatureHeading(id) == piece.heading then
			local _, y = Spring.GetFeaturePosition(id)
			if math.abs(math.max(y, ground) - height) <= 1 then
				return true
			end
		end
	end
	return false
end

function gadget:FeatureCreated(featureID)
	if isBlocker[Spring.GetFeatureDefID(featureID)] then
		blockers[featureID] = true
		block(featureID)
	end
end

function gadget:FeatureDestroyed(featureID)
	local defID = Spring.GetFeatureDefID(featureID)
	if not isPiece[defID] then
		return
	end
	local last = returned[featureID]
	-- The engine gives the number to another feature later.
	blockers[featureID] = nil
	returned[featureID] = nil
	if letGo(featureID) then
		return
	end
	local frame = Spring.GetGameFrame()
	local x, y, z = Spring.GetFeaturePosition(featureID)
	lose({
		defID = defID,
		x = x,
		y = y,
		z = z,
		heading = Spring.GetFeatureHeading(featureID),
		short = last and frame - last.frame < SHORT_LIFE and last.short + 1 or 0,
	})
end

function gadget:GameFrame(frame)
	if not scanned then
		-- Features of the map file, or those that stood before a reload. This
		-- waits for a frame because a save restores its features after the
		-- gadgets have started.
		scanned = true
		for _, featureID in ipairs(Spring.GetAllFeatures()) do
			gadget:FeatureCreated(featureID)
		end
	end

	if gone[1] then
		-- The engine is still going through its features in FeatureDestroyed, so
		-- pieces come back here.
		local pieces = gone
		gone = {}
		for _, piece in ipairs(pieces) do
			if not stands(piece) then
				local id = Spring.CreateFeature(piece.defID, piece.x, piece.y, piece.z, piece.heading)
				if id then
					returned[id] = { frame = frame, short = piece.short }
				else
					piece.short = piece.short + 1
					lose(piece)
				end
			end
		end
	end

	-- Splinter Faction switches blocking off in frame 30.
	if frame % LOOK == 1 then
		for featureID in pairs(blockers) do
			block(featureID)
		end
	end
end
