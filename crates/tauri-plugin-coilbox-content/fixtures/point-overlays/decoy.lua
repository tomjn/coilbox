-- An overlay in the game, at mapconfig/overlays/decoy.lua. The gadget reads the
-- map's overlays alone, so this feature must not be on the ground.

return {
	key = "decoy",
	points = {
		{ x = 4608, z = 3584, feature = "treetype2", heading = 0 },
	},
}
