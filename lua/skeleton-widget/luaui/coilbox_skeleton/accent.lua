-- The colour coilbox's in game panels draw a pressed button or an on switch
-- in. The blueprint widget and the skeleton widget each ship a copy, so they
-- match whichever of them is installed.
--
-- Games keep their own interface colours where Lua cannot read them, such as
-- Splinter Faction's in an RmlUi stylesheet, so the panels take the player's
-- team colour, which every game's interface shows. It is darkened so white
-- text reads on it.

local M = {}

-- For a team colour too dark to tell apart from the panel
M.FALLBACK = { 0.22, 0.52, 0.60, 1 }

-- The brightest a channel gets, and the most light the colour gives off, so
-- white text keeps its contrast on a yellow or white team colour.
local TOP = 0.62
local LIGHT = 0.32

--- The accent for a team colour.
-- @param r number? 0 to 1, as Spring.GetTeamColor gives it
-- @param g number?
-- @param b number?
-- @return table { r, g, b, 1 }
function M.fromTeam(r, g, b)
	if type(r) ~= "number" or type(g) ~= "number" or type(b) ~= "number" then
		return M.FALLBACK
	end
	local top = math.max(r, g, b)
	if top < 0.05 then
		return M.FALLBACK
	end
	local light = 0.2126 * r + 0.7152 * g + 0.0722 * b
	local k = math.min(TOP / top, LIGHT / math.max(light, 0.001))
	return { r * k, g * k, b * k, 1 }
end

--- Whether two colours are the same, so a panel lays out again only when
-- the accent changes.
function M.same(a, b)
	return a[1] == b[1] and a[2] == b[2] and a[3] == b[3] and a[4] == b[4]
end

return M
