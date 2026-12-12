-- Run: luajit lua/skeleton-widget/tests/accent_test.lua
--
-- The accent both coilbox panels draw an on switch or a pressed button in,
-- from the player's team colour.

local support = dofile((arg[0]:match("^(.*)/[^/]+$") or ".") .. "/support.lua")
local check, same, show = support.check, support.same, support.show
local ACCENT = support.module("accent.lua")

local function light(c)
	return 0.2126 * c[1] + 0.7152 * c[2] + 0.0722 * c[3]
end

local red = ACCENT.fromTeam(1, 0, 0, 1)
check("a red team gets a darker red", red[1] > 0 and red[2] == 0 and red[3] == 0 and red[1] < 1, show(red))
local yellow = ACCENT.fromTeam(1, 1, 0)
check("a yellow team is darkened until white text reads on it", light(yellow) <= 0.32 + 1e-6 and yellow[1] == yellow[2] and yellow[3] == 0, show(yellow))
local white = ACCENT.fromTeam(1, 1, 1)
check("a white team gets a grey", white[1] == white[2] and white[2] == white[3] and light(white) <= 0.32 + 1e-6, show(white))
local blue = ACCENT.fromTeam(0, 0, 1)
check("a pure blue keeps its hue", blue[1] == 0 and blue[2] == 0 and blue[3] > 0.5, show(blue))
check("a black team, or none, gets the fallback", same(ACCENT.fromTeam(0, 0, 0), ACCENT.FALLBACK) and same(ACCENT.fromTeam(nil), ACCENT.FALLBACK))
check("the accent is opaque", red[4] == 1 and ACCENT.FALLBACK[4] == 1)
check("same compares colours by value", ACCENT.same({ 1, 2, 3, 4 }, { 1, 2, 3, 4 }) and not ACCENT.same({ 1, 2, 3, 4 }, { 1, 2, 3, 5 }))

-- The blueprint widget ships the same file, so the two panels match whichever
-- is installed.
local function read(path)
	local f = assert(io.open(path, "rb"))
	local text = f:read("*a")
	f:close()
	return text
end
local root = support.root()
check("the blueprint widget's copy is the same file", read(root .. "/luaui/coilbox_skeleton/accent.lua") == read(root .. "/../blueprint-widget/luaui/coilbox_blueprints/accent.lua"))

support.report()
