-- Written by coilbox from the map project. Edits here are overwritten.
--
-- What the walls and the deck edges of an indoor map hold back besides sight and shots.
-- Nobody builds on a wall, over a drop or in a doorway. A unit on the ground that is thrown
-- or pushed stops at a wall and at the edge of its deck, and stays on it.
--
-- It works on the grid that `coilbox_walls.lua` reads, and does nothing without that gadget.

function gadget:GetInfo()
	return {
		name = "Coilbox walls: units and buildings",
		desc = "Keeps units on their deck and buildings off the walls",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 1,
		enabled = true,
	}
end

if not gadgetHandler:IsSyncedCode() then
	return false
end

local floor, ceil, sqrt, abs = math.floor, math.ceil, math.sqrt, math.abs
local max = math.max

-- What `coilbox_walls.lua` gives. Its grid can be replaced, so it is read from here each time.
local walls, kindAt, trace, SOLID, DROP
local parts, counts

-- ---------------------------------------------------------------------------
-- Buildings

-- Elmos of a side of the squares that the engine keeps a mask for.
local SQUARE = 16
-- How far to each side of a door's line nobody builds, in elmos.
local DOORWAY = 32
-- A square that a doorway covers by less than this, in elmos, is free.
local TOUCH = 0.5

-- The squares where nobody builds, by x + z * wide, and the grid that they are of.
local closed, closedOf = {}, nil
local wide, deep = Game.mapSizeX / SQUARE, Game.mapSizeZ / SQUARE

local function close(sx, sz)
	if sx >= 0 and sz >= 0 and sx < wide and sz < deep then
		closed[sx + sz * wide] = true
	end
end

-- Closes the squares under the opening of a door and in front of it.
local function closeDoorway(door)
	local dx, dz = door.x2 - door.x1, door.z2 - door.z1
	local long = sqrt(dx * dx + dz * dz)
	if long < TOUCH then
		return
	end
	local ux, uz = abs(dx / long), abs(dz / long)
	local mx, mz = (door.x1 + door.x2) / 2, (door.z1 + door.z2) / 2
	local half = SQUARE / 2
	-- How far from its middle the doorway reaches along x and z.
	local rx, rz = long / 2 * ux + DOORWAY * uz, long / 2 * uz + DOORWAY * ux
	-- How far apart the middles of a square and of the doorway may be along the door's line
	-- and across it.
	local reach = half * (ux + uz) - TOUCH
	for sz = floor((mz - rz + TOUCH) / SQUARE), floor((mz + rz - TOUCH) / SQUARE) do
		for sx = floor((mx - rx + TOUCH) / SQUARE), floor((mx + rx - TOUCH) / SQUARE) do
			local x, z = sx * SQUARE + half - mx, sz * SQUARE + half - mz
			local along = abs(x * dx + z * dz) / long
			local across = abs(x * dz - z * dx) / long
			if along < long / 2 + reach and across < DOORWAY + reach then
				close(sx, sz)
			end
		end
	end
end

-- A place on each side of a square of 16, in squares. A diagonal of the grid goes through the
-- corners of such a square, so these are in both halves.
local SIDES = { { 0.5, 0.1 }, { 0.9, 0.5 }, { 0.5, 0.9 }, { 0.1, 0.5 } }

local function isBlocked(kind)
	return kind == SOLID or kind == DROP
end

-- Works out the squares of a grid: all that have a part in solid or in a drop, and the
-- doorways, whether the door is open or shut.
local function closeSquares(grid)
	closed, closedOf = {}, grid
	local kind, per = grid.kind, grid.cell / SQUARE
	for j = 0, grid.down - 1 do
		for i = 0, grid.across - 1 do
			local first, blocked = (j * grid.across + i) * 4, 0
			for q = first, first + 3 do
				if isBlocked(kind[q]) then
					blocked = blocked + 1
				end
			end
			if blocked > 0 then
				for sz = j * per, (j + 1) * per - 1 do
					for sx = i * per, (i + 1) * per - 1 do
						for _, side in ipairs(SIDES) do
							if blocked == 4 or isBlocked(kindAt(grid, (sx + side[1]) * SQUARE, (sz + side[2]) * SQUARE)) then
								close(sx, sz)
								break
							end
						end
					end
				end
			end
		end
	end
	for _, door in pairs(grid.doors) do
		closeDoorway(door)
	end
end

-- A building with the usual mask of 1 is refused on a square with 0. The engine asks this
-- itself, for the picture at the pointer, for orders, for builders and for computer players.
--
-- Only 0 is ever written, and only on these squares. Games write masks of their own, such as 4
-- round a metal spot, and nobody could give those back.
local function maskSquares()
	for square in pairs(closed) do
		local sx = square % wide
		Spring.SetSquareBuildingMask(sx, (square - sx) / wide, 0)
	end
end

-- Whether a building would stand on a closed square.
local function standsOnClosed(unitDefID, x, y, z, facing)
	local def = UnitDefs[unitDefID]
	x, y, z = Spring.Pos2BuildPos(unitDefID, x, y, z, facing)
	-- A footprint counts in squares of 8, and a building that faces east or west lies across.
	local halfX, halfZ = def.xsize * 4, def.zsize * 4
	if facing % 2 == 1 then
		halfX, halfZ = halfZ, halfX
	end
	for sz = floor((z - halfZ) / SQUARE), ceil((z + halfZ) / SQUARE) - 1 do
		for sx = floor((x - halfX) / SQUARE), ceil((x + halfX) / SQUARE) - 1 do
			if closed[sx + sz * wide] then
				return true
			end
		end
	end
	return false
end

-- For types with a mask of 0, which the engine lets through on every square. A factory asks
-- without a place.
function gadget:AllowUnitCreation(unitDefID, _, _, x, y, z, facing)
	if x and standsOnClosed(unitDefID, x, y, z, facing or 0) then
		counts.buildsRefused = counts.buildsRefused + 1
		return false, true
	end
	return true, true
end

-- ---------------------------------------------------------------------------
-- Units that are thrown or pushed

-- Each unit is looked at once in this many frames.
local SWEEP = 15
-- More than this over or under the ground that it was on, in elmos, a unit is off it.
local OFF = 8
-- A unit that is higher than this over the ground, in elmos, does not stand on it. One that
-- flies past the ground is never as close to it for two frames, because gravity is more.
local AIR = 0.01
-- After this many frames with no flight and no slide a unit walks. A push along the ground looks
-- calm from the first frame. In that one the engine has it fly, in the next it lands, and in the
-- third it slides on for the last time.
local CALM = 3
-- How far from a wall or an edge a unit is held, in elmos.
local SHORT = 1
-- How far from the line of a shut door its raised ground reaches, in elmos. A unit that is stopped
-- on top of that comes down on either side of the door.
local RIDGE = 24
-- How far a walking unit may step over an edge, in elmos. On the first part of a slope it can still
-- walk, so nobody is moved there.
local STEP = 8
-- How far over an edge the way back to the nearest floor is looked for, in elmos.
local OVER = 16

-- The units on the ground that can move.
--   def     its type
--   x, z    its last place that was no wall and no drop, or nil when it had none
--   y       how high it was there
--   calm    for one in `thrown`, for how many frames it has neither flown nor slid
--   fell    true from when a transport lets go of it until it has a place
local units = {}
local sweeps = {}
for n = 0, SWEEP - 1 do
	sweeps[n] = {}
end
-- Those that fly or slide now. Only these are looked at in every frame.
local thrown = {}

-- How far a unit can be pushed between two looks, by the fastest unit on the ground.
local pushedFar = 0

local spGetUnitPosition = Spring.GetUnitPosition
local spGetUnitVelocity = Spring.GetUnitVelocity
local spGetGroundHeight = Spring.GetGroundHeight

local function isFree(x, z)
	return not isBlocked(kindAt(walls.grid, x, z))
end

-- Whether something else decides where the unit is.
local function isHeld(unitID)
	return Spring.GetUnitTransporter(unitID) or Spring.MoveCtrl.IsEnabled(unitID)
end

-- The height that a unit stands or swims at.
local function surface(x, z)
	return max(spGetGroundHeight(x, z), 0)
end

-- Whether a unit moves in a way that it does not by itself, as the engine tells it: off to a
-- side, or away from the ground.
local function slides(unitID, x, z)
	local vx, vy, vz = spGetUnitVelocity(unitID)
	local speed = vx * vx + vy * vy + vz * vz
	if speed <= 0.01 then
		return false
	end
	local dx, dy, dz = Spring.GetUnitDirection(unitID)
	local ahead = vx * dx + vy * dy + vz * dz
	if ahead * abs(ahead) + 0.01 < speed * 0.95 then
		return true
	end
	-- That of the square, as the engine takes it here, and not the smooth one.
	local nx, ny, nz = Spring.GetGroundNormal(x, z, true)
	return vx * nx + vy * ny + vz * nz > 0.2
end

-- The way out of a wall or a drop at a place on its line, or nil in a corner and at a door. No
-- line of the grid runs in one of these directions, so for a straight edge it is exact. It
-- looks no further than a unit is held from a wall, so that the wall beside one does not count.
local AROUND = {}
for n = 0, 7 do
	local angle = math.rad(22.5 + 45 * n)
	AROUND[n + 1] = { 0.8 * SHORT * math.cos(angle), 0.8 * SHORT * math.sin(angle) }
end
local function wayOut(x, z)
	local nx, nz, free = 0, 0, 0
	for n = 1, 8 do
		local a = AROUND[n]
		if isFree(x + a[1], z + a[2]) then
			nx, nz, free = nx + a[1], nz + a[2], free + 1
		end
	end
	if free >= 4 and free < 8 then
		local long = sqrt(nx * nx + nz * nz)
		return nx / long, nz / long
	end
end

-- Whether nothing on the ground gets through a door.
local function isClosed(door)
	return door.state == "shut" or door.state == "barrier"
end

-- Where a place is beside a door: how far in front of its line, below 0 behind it, and the way
-- there. Nil when it is beside the opening and not in front of it.
local function beforeDoor(door, x, z)
	local dx, dz = door.x2 - door.x1, door.z2 - door.z1
	local long = sqrt(dx * dx + dz * dz)
	if long < TOUCH then
		return nil
	end
	dx, dz = dx / long, dz / long
	local along = (x - door.x1) * dx + (z - door.z1) * dz
	if along < 0 or along > long then
		return nil
	end
	return (x - door.x1) * dz - (z - door.z1) * dx, dz, -dx
end

-- The speed that a unit may keep in front of the doors that are shut.
local function doorSpeed(x, z, vx, vz)
	local less = false
	for _, door in pairs(walls.grid.doors) do
		if isClosed(door) then
			local far, nx, nz = beforeDoor(door, x, z)
			if far then
				if far < 0 then
					far, nx, nz = -far, -nx, -nz
				end
				-- One that is on it already may go down, and no further up.
				local over = -(vx * nx + vz * nz) - max(0, far - RIDGE - SHORT)
				if over > 0 then
					vx, vz, less = vx + nx * over, vz + nz * over, true
				end
			end
		end
	end
	return vx, vz, less
end

-- The speed that a unit at x, z may keep, so that it ends its next frame in front of what is
-- in its way. It goes on along a wall or an edge. The third value is whether it is less.
local function wallSpeed(x, z, vx, vz)
	local less = false
	-- Twice, because it can slide from one wall into the next.
	for _ = 1, 2 do
		local at = 0
		if isFree(x, z) then
			at = trace(walls.grid, x, z, x + vx, z + vz, false, false, true) or 1
			if at == 1 and isFree(x + vx, z + vz) then
				return vx, vz, less
			end
		end
		local nx, nz = wayOut(x + vx * at, z + vz * at)
		local into = nx and -(vx * nx + vz * nz) or 0
		if into <= 0 then
			break
		end
		local over = into - max(0, into * at - SHORT)
		vx, vz, less = vx + nx * over, vz + nz * over, true
	end
	-- It is in a corner or at a door. It goes straight on and stops in front of it.
	local at = trace(walls.grid, x, z, x + vx, z + vz, false, false, true) or 1
	if at == 1 and isFree(x + vx, z + vz) then
		return vx, vz, less
	end
	at = max(0, at - SHORT / sqrt(vx * vx + vz * vz))
	return vx * at, vz * at, true
end

local function heldSpeed(x, z, vx, vz)
	local slowed, held, again
	vx, vz, slowed = doorSpeed(x, z, vx, vz)
	vx, vz, held = wallSpeed(x, z, vx, vz)
	-- What it has left can go along a wall into a door.
	vx, vz, again = doorSpeed(x, z, vx, vz)
	return vx, vz, slowed or held or again
end

-- The nearest place on the floor for a unit that is a little over an edge or on the foot of a wall,
-- with how far that is, or nil when it is further than OVER. It is on the side that the unit came
-- from.
local function nearestSide(unit, x, z)
	for far = 1, OVER do
		for n = 0, 15 do
			local dx, dz = math.cos(math.rad(22.5 * n)), math.sin(math.rad(22.5 * n))
			local px, pz = x + dx * far, z + dz * far
			if isFree(px, pz) and not trace(walls.grid, unit.x, unit.z, px, pz, false, false, true) then
				if isFree(px + dx * SHORT, pz + dz * SHORT) then
					px, pz = px + dx * SHORT, pz + dz * SHORT
				end
				return px, pz, far
			end
		end
	end
end

-- Puts a unit that has crossed a wall or an edge back. From a step or two over it that is to the
-- nearest place, because it may have walked a long way beside the edge since the last look. From
-- further away it is to where it crossed it.
local function putBack(unitID, unit, at, x, y, z)
	local bx, bz
	if not isFree(x, z) then
		bx, bz = nearestSide(unit, x, z)
	end
	if not bx then
		local dx, dz = x - unit.x, z - unit.z
		at = max(0, at - SHORT / sqrt(dx * dx + dz * dz))
		bx, bz = unit.x + dx * at, unit.z + dz * at
	end
	for _, door in pairs(walls.grid.doors) do
		local far, nx, nz = beforeDoor(door, bx, bz)
		if far and isClosed(door) and abs(far) < RIDGE + SHORT then
			local side = beforeDoor(door, unit.x, unit.z) or far
			local to = (side < 0 and -1 or 1) * (RIDGE + SHORT)
			bx, bz = bx + nx * (to - far), bz + nz * (to - far)
		end
	end
	counts.putBack = counts.putBack + 1
	Spring.SetUnitPosition(unitID, bx, max(y, surface(bx, bz)), bz)
	return bx, bz
end

-- The middle of a quarter of a square, in squares.
local MIDDLES = { [0] = { 1 / 2, 1 / 6 }, { 5 / 6, 1 / 2 }, { 1 / 2, 5 / 6 }, { 1 / 6, 1 / 2 } }

-- The nearest place that a unit of this type can stand at, or nil. It goes from quarter to
-- quarter and not through walls, so it does not find the inside of a room from a drop beside it.
local function nearestFloor(unitDefID, x, z)
	local grid = walls.grid
	local cell, across, down = grid.cell, grid.across, grid.down
	local i, j = floor(x / cell), floor(z / cell)
	if i < 0 or j < 0 or i >= across or j >= down then
		return nil
	end
	local best, bx, bz
	local seen, queue, last = {}, {}, 0
	local inSolid = kindAt(grid, x, z) == SOLID
	local function reach(ci, cj, q)
		if ci < 0 or cj < 0 or ci >= across or cj >= down then
			return
		end
		local number = (cj * across + ci) * 4 + q
		if seen[number] or (grid.kind[number] == SOLID and not inSolid) then
			return
		end
		seen[number] = true
		local px, pz = (ci + MIDDLES[q][1]) * cell, (cj + MIDDLES[q][2]) * cell
		local far = (px - x) ^ 2 + (pz - z) ^ 2
		if best and far >= best then
			return
		end
		if not isBlocked(grid.kind[number]) then
			local y = spGetGroundHeight(px, pz)
			-- The ground at its middle, and what stands within its footprint.
			if
				Spring.TestMoveOrder(unitDefID, px, y, pz, 0, 0, 0, true, false, true)
				and Spring.TestMoveOrder(unitDefID, px, y, pz, 0, 0, 0, false, true, false)
			then
				best, bx, bz = far, px, pz
				return
			end
		end
		last = last + 1
		queue[last] = { ci, cj, q }
	end
	for q = 0, 3 do
		reach(i, j, q)
	end
	local n = 0
	while n < last do
		n = n + 1
		local ci, cj, q = queue[n][1], queue[n][2], queue[n][3]
		reach(ci, cj, (q + 1) % 4)
		reach(ci, cj, (q + 3) % 4)
		if q == 0 then
			reach(ci, cj - 1, 2)
		elseif q == 1 then
			reach(ci + 1, cj, 3)
		elseif q == 2 then
			reach(ci, cj + 1, 0)
		else
			reach(ci - 1, cj, 1)
		end
	end
	return bx, bz
end

-- Looks after a unit that flies or slides, before the engine moves it on. Gives true when it
-- does neither now.
local function hold(unitID, unit)
	local x, y, z = spGetUnitPosition(unitID)
	if not x or isHeld(unitID) then
		thrown[unitID] = nil
		return
	end
	if unit.x then
		local at = trace(walls.grid, unit.x, unit.z, x, z, false, false, true)
		if at then
			x, z = putBack(unitID, unit, at, x, y, z)
			y = max(y, surface(x, z))
		end
	end
	local down = y - surface(x, z) <= AIR
	if isFree(x, z) then
		unit.x, unit.y, unit.z, unit.fell = x, y, z, nil
	elseif not unit.x then
		-- It came out of a transport. It falls as far as the deck is high and no further.
		if unit.fell and (down or y < walls.grid.height) then
			unit.fell = nil
			local nx, nz = nearestFloor(unit.def, x, z)
			if nx then
				counts.putBack = counts.putBack + 1
				Spring.SetUnitVelocity(unitID, 0, 0, 0)
				Spring.SetUnitPosition(unitID, nx, surface(nx, nz), nz)
				unit.x, unit.y, unit.z = nx, surface(nx, nz), nz
				return
			end
		end
	end
	if unit.x then
		local vx, vy, vz = spGetUnitVelocity(unitID)
		local hx, hz, less = heldSpeed(x, z, vx, vz)
		if less then
			counts.held = counts.held + 1
			Spring.SetUnitVelocity(unitID, hx, vy, hz)
		end
	end
	return down and not slides(unitID, x, z)
end

-- A blast has changed the unit's speed already when this comes, and the engine may move the
-- unit before the next frame of the game starts.
function gadget:UnitDamaged(unitID)
	local unit = units[unitID]
	if not unit or not parts.thrown then
		return
	end
	if not thrown[unitID] then
		local x, y, z = spGetUnitPosition(unitID)
		if not x or not slides(unitID, x, z) or isHeld(unitID) then
			return
		end
		thrown[unitID] = unit
		-- It walked here since the last look.
		if isFree(x, z) then
			unit.x, unit.y, unit.z = x, y, z
		end
	end
	hold(unitID, unit)
	unit.calm = 0
end

function gadget:UnitEnteredAir(unitID)
	local unit = units[unitID]
	if not unit or thrown[unitID] or not parts.thrown or Spring.GetUnitIsBeingBuilt(unitID) or isHeld(unitID) then
		return
	end
	thrown[unitID], unit.calm = unit, 0
	-- Where it was before its last step.
	local x, y, z = spGetUnitPosition(unitID)
	local vx, _, vz = spGetUnitVelocity(unitID)
	if unit.x and isFree(x - vx, z - vz) then
		unit.x, unit.y, unit.z = x - vx, y, z - vz
	end
end

function gadget:UnitUnloaded(unitID)
	local unit = units[unitID]
	if unit and parts.thrown then
		unit.x, unit.fell, unit.calm = nil, true, 0
		thrown[unitID] = unit
	end
end

-- Finds a unit that another one pushed over an edge, or onto a wall, and that never flew.
-- One that is further from its last place than it can have been pushed was moved by Lua, and
-- stays there, because a mission may want that.
local function look(unitID, unit)
	local x, y, z = spGetUnitPosition(unitID)
	if not x then
		return
	end
	if isFree(x, z) then
		unit.x, unit.y, unit.z = x, y, z
	elseif unit.x and not isHeld(unitID) then
		if abs(y - unit.y) <= OFF then
			-- A drop that is not deep: it is off the deck when it is more than a step over the edge.
			local _, _, far = nearestSide(unit, x, z)
			if far and far <= STEP then
				return
			end
		end
		local at = trace(walls.grid, unit.x, unit.z, x, z, false, false, true)
		local _, _, _, speed = spGetUnitVelocity(unitID)
		if not at then
			return
		elseif (x - unit.x) ^ 2 + (z - unit.z) ^ 2 <= (pushedFar + speed * SWEEP) ^ 2 then
			-- From the height of its deck and not from that of the wall.
			unit.x, unit.z = putBack(unitID, unit, at, x, unit.y, z)
			Spring.SetUnitVelocity(unitID, 0, 0, 0)
		else
			unit.x = nil
		end
	end
end

local function addUnit(unitID, unitDefID)
	local def = UnitDefs[unitDefID]
	if units[unitID] or def.canFly or def.isImmobile then
		return
	end
	local x, y, z = spGetUnitPosition(unitID)
	local unit = { def = unitDefID }
	if x and isFree(x, z) then
		unit.x, unit.y, unit.z = x, y, z
	end
	units[unitID] = unit
	local sweep = sweeps[unitID % SWEEP]
	sweep[#sweep + 1] = unitID
	return unit
end

function gadget:UnitCreated(unitID, unitDefID)
	addUnit(unitID, unitDefID)
	local def = UnitDefs[unitDefID]
	if not def.isImmobile then
		return
	end
	-- The builders have been refused, so this one was made by Lua, which asks nobody.
	local x, y, z = spGetUnitPosition(unitID)
	if standsOnClosed(unitDefID, x, y, z, Spring.GetUnitBuildFacing(unitID) or 0) then
		Spring.Echo(("Coilbox walls: %s was made on a wall, an edge or a doorway, at %d, %d"):format(def.name, x, z))
	end
end

function gadget:UnitDestroyed(unitID)
	if not units[unitID] then
		return
	end
	units[unitID], thrown[unitID] = nil, nil
	local sweep = sweeps[unitID % SWEEP]
	for n = 1, #sweep do
		if sweep[n] == unitID then
			sweep[n] = sweep[#sweep]
			sweep[#sweep] = nil
			return
		end
	end
end

-- ---------------------------------------------------------------------------

-- Whether the masks were written in a frame of the game. A game may write its own later than
-- its Initialize, and after a saved game is loaded this frame is not the first of the match.
local masked = false

function gadget:GameFrame(frame)
	if not masked or closedOf ~= walls.grid then
		if closedOf ~= walls.grid then
			closeSquares(walls.grid)
		end
		maskSquares()
		masked = true
	end
	if not parts.thrown then
		return
	end
	for unitID, unit in pairs(thrown) do
		unit.calm = hold(unitID, unit) and unit.calm + 1 or 0
		if unit.calm == CALM then
			thrown[unitID] = nil
		end
	end
	local sweep = sweeps[frame % SWEEP]
	for n = 1, #sweep do
		look(sweep[n], units[sweep[n]])
	end
end

function gadget:Initialize()
	walls = GG.CoilboxWalls
	if not walls then
		gadgetHandler:RemoveGadget()
		return
	end
	kindAt, trace = walls.kindAt, walls.trace
	SOLID, DROP = walls.kinds.solid, walls.kinds.drop
	parts, counts = walls.parts, walls.counts
	parts.thrown = true
	counts.held, counts.putBack, counts.buildsRefused = 0, 0, 0
	closeSquares(walls.grid)
	maskSquares()
	local fastest = 0
	for _, def in pairs(UnitDefs) do
		if not def.canFly then
			fastest = max(fastest, def.speed or 0)
		end
	end
	pushedFar = fastest / Game.gameSpeed * SWEEP
	for _, unitID in ipairs(Spring.GetAllUnits()) do
		local unit = addUnit(unitID, Spring.GetUnitDefID(unitID))
		if unit then
			-- It may be in the air. If it is not, the first frame finds that.
			thrown[unitID], unit.calm = unit, 0
		end
	end
end
