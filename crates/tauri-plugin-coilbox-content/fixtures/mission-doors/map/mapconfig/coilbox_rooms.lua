-- Three rooms in a row, from west to east, with a door between each two. Squares are 64 elmos.

-- What reads this gives it no globals.

local ACROSS, DOWN = 32, 14
local land, wall = ("."):rep(ACROSS * 4), ("."):rep(16) .. ("s"):rep(88) .. ("."):rep(24)
local room = ("."):rep(16) .. "ssss" .. ("r"):rep(80) .. "ssss" .. ("."):rep(24)
local rows = { land, land, land, land, wall, room, room, room, room, wall, land, land, land, land }

-- `x` is where its line is. The walls beside a door are left out: its opening is 256 wide.
local function door(id, x, state)
	return {
		id = id, x1 = x, z1 = 320, x2 = x, z2 = 576, state = state, top = 57, clear = 256,
		leaf = { { x + 12, 321 }, { x + 12, 575 }, { x - 12, 575 }, { x - 12, 321 } },
	}
end

return {
	cell = 64,
	across = ACROSS,
	down = DOWN,
	height = 200,
	ceiling = 57,
	doors = { door("outer", 736, "open"), door("inner", 1184, "open") },
	rows = rows,
}
