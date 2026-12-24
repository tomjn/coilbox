-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Says which models of Total Annihilation's scenery suit the game that plays the
-- map, as the folder of objects3d/ that they are in. Each feature that is made
-- from a picture asks for `solid`, or for `card` if it has flat cards.
--
-- Every player has the same game, so every player gets the same answer.

-- The engine's own loader shares this between all the features.
local shared = Shared or {}
if shared.coilbox_ta_models then
	return shared.coilbox_ta_models
end

-- The cards are cut to their outline, for a shader that draws clear parts too.
local ANY = { solid = "", card = "" }
-- The cards are plain rectangles, which are faster. The engine's own shader leaves
-- their clear parts out.
local PLAIN = { solid = "", card = "ta_plain/" }
-- The same, with a weaker glow for a game that lights its units more.
local LIT = { solid = "ta_lit/", card = "ta_lit/" }
-- Cut to the outline, with a glow that Beyond All Reason's shader shows as TA's own
-- colours. It reads that from a feature's own second texture only with this key.
local BAR = { solid = "ta_bar/", card = "ta_bar/", cuspbr = "yes" }

-- A gadget needs one of these to draw features with a shader of its own.
local OWN_SHADER = {
	"SetFeatureEngineDrawMask",
	"SetFeatureNoDraw",
	"FeatureRendering",
	"CustomUnitShaders",
}

local function choose()
	-- Metal Factions sets an ambient light of 0.7 when a match starts, whatever the
	-- map says. If it stops, this does too.
	local light = VFS.LoadFile("luarules/gadgets/map_terrain_type_override.lua") or ""
	if light:find("unitAmbientColor = {0.7", 1, true) then
		return LIT
	end
	-- Games with a copy of its shader do not have this part of it, and light their
	-- features in ways of their own.
	local shader = VFS.LoadFile("luarules/gadgets/cus_gl4.lua") or ""
	if shader:find("cus_gl4_editor_features", 1, true) then
		return BAR
	end
	local gadgets = VFS.DirList("luarules/gadgets/", "*.lua", nil, true)
	for _, file in ipairs(gadgets) do
		local text = VFS.LoadFile(file) or ""
		for _, name in ipairs(OWN_SHADER) do
			if text:find(name, 1, true) then
				return ANY
			end
		end
	end
	-- With no gadgets there is no game, as when coilbox reads the map.
	return #gadgets > 0 and PLAIN or ANY
end

shared.coilbox_ta_models = choose()
return shared.coilbox_ta_models
