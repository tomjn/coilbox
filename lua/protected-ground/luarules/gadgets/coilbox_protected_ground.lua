-- Written by coilbox from the map project. Edits here are overwritten.
-- GPL only: GNU GPL, version 2 or later.
--
-- Keeps the ground that the author protected at its height. The map marks that
-- ground with terrain types of a very high hardness, which stops the engine's
-- craters without any Lua. This stops the rest: it answers Zero-K, which asks
-- the map before it terraforms, and it puts back what buildings and the game's
-- own Lua changed.
--
-- It looks at a part of the ground in each frame. A look at a block reads every
-- fourth point in both directions, so a change 32 elmos wide or more is seen the
-- first time round. The next time round it reads other points, and after 16 times
-- it has read all of them. A block with a change is then checked in full.
--
-- The height it puts back is the original height. Lua that moves protected
-- ground on purpose, such as a door, sets the original height and then the
-- height in the same frame.

function gadget:GetInfo()
	return {
		name = "Coilbox protected ground",
		desc = "Keeps the ground that the map protects at its height",
		author = "coilbox",
		license = "GNU GPL, v2 or later",
		-- After Zero-K's game_map_border.lua (100), which sets the function
		-- that this one passes the question on to.
		layer = 1000,
		enabled = true,
	}
end

if not gadgetHandler:IsSyncedCode() then
	return false
end

-- No Lua can change the ground of a map that is not deformable.
if not Game.mapDamage then
	return false
end

-- A terrain type at least this hard is protected ground.
local MARK = 1000000000

local SQUARE = Game.squareSize
-- The points of the heightmap go from 0 to these.
local LAST_X = Game.mapSizeX / SQUARE
local LAST_Z = Game.mapSizeZ / SQUARE
-- The points along one side of a block.
local BLOCK = 16
-- A look at a block reads each point that is this many further on, and starts
-- from another one each time round.
local STEP = 4
local STARTS = {
	{ 0, 0 }, { 2, 2 }, { 2, 0 }, { 0, 2 }, { 1, 1 }, { 3, 3 }, { 3, 1 }, { 1, 3 },
	{ 1, 0 }, { 3, 2 }, { 3, 0 }, { 1, 2 }, { 0, 1 }, { 2, 3 }, { 2, 1 }, { 0, 3 },
}
-- The most looks and the most full checks in a frame, whatever the size of the
-- map. In engine 2026.11.08 on an M-series Mac, a look took about 1.4
-- microseconds, and a full check that puts a block back about 70.
local MOST_LOOKS = 320
local MOST_CHECKS = 10

-- Heights on the last row and column are worked out, and not exact.
local TOLERANCE = 0.01

local floor, ceil, abs, min, max = math.floor, math.ceil, math.abs, math.min, math.max
local GetGroundHeight = Spring.GetGroundHeight
local GetGroundOrigHeight = Spring.GetGroundOrigHeight
local SetHeightMap = Spring.SetHeightMap

-- The protected squares of the type map, as squares[z][x].
local squares = {}
-- The first point of each block with protected points in it.
local blockX, blockZ, blocks = {}, {}, 0
-- The number of a block by its place.
local blockAt = {}
local ACROSS = floor(LAST_X / BLOCK) + 1
-- The looks and the full checks of a frame.
local looks, checks

-- A point is protected if one of the squares that meet at it is.
local function isProtected(px, pz)
	local x1, x2 = floor((px - 1) / 2), floor(px / 2)
	local above, below = squares[floor((pz - 1) / 2)], squares[floor(pz / 2)]
	return (above and (above[x1] or above[x2])) or (below and (below[x1] or below[x2])) or false
end

local function findSquares()
	for tz = 0, LAST_Z / 2 - 1 do
		for tx = 0, LAST_X / 2 - 1 do
			-- The engine gives the type's index first, and then name, metal and
			-- hardness. Zero-K moves the index to the end, and engine 104 has none.
			local first, _, third, fourth = Spring.GetGroundInfo((tx * 2 + 1) * SQUARE, (tz * 2 + 1) * SQUARE)
			local hardness = type(first) == "string" and third or fourth
			if hardness >= MARK then
				squares[tz] = squares[tz] or {}
				squares[tz][tx] = true
			end
		end
	end
end

local function findBlocks()
	local points = 0
	for bz = 0, LAST_Z, BLOCK do
		for bx = 0, LAST_X, BLOCK do
			local before = points
			for pz = bz, min(bz + BLOCK - 1, LAST_Z) do
				for px = bx, min(bx + BLOCK - 1, LAST_X) do
					if isProtected(px, pz) then
						points = points + 1
					end
				end
			end
			if points > before then
				blocks = blocks + 1
				blockX[blocks], blockZ[blocks] = bx, bz
				blockAt[bz / BLOCK * ACROSS + bx / BLOCK] = blocks
			end
		end
	end
	return points
end

-- The height of a point on the last row or column. The engine reads heights no
-- further than 1 elmo inside the edge, so what it gives there is 7/8 of the
-- point and 1/8 of the one before it.
local function edgeHeight(get, px, pz)
	local x, z = px * SQUARE, pz * SQUARE
	local height = get(x, z)
	if px == LAST_X and pz == LAST_Z then
		return (8 * height - edgeHeight(get, px - 1, pz) - edgeHeight(get, px, pz - 1)) / 6
	end
	local inner = px == LAST_X and get(x - SQUARE, z) or get(x, z - SQUARE)
	return inner + (height - inner) * 8 / 7
end

-- Half the footprint of each kind of building, in elmos, and the longest side.
local halfX, halfZ, longest = {}, {}, 0
for id, def in pairs(UnitDefs) do
	if def.isImmobile then
		halfX[id], halfZ[id] = def.xsize * SQUARE / 2, def.zsize * SQUARE / 2
		longest = max(longest, def.xsize * SQUARE, def.zsize * SQUARE)
	end
end

local function halfOf(unit, def)
	if Spring.GetUnitBuildFacing(unit) % 2 == 1 then
		return halfZ[def], halfX[def]
	end
	return halfX[def], halfZ[def]
end

-- The footprints of the buildings in and round a block, as x1, z1, x2, z2, and
-- then the building and its place. This does not ask Spring.GetGroundBlocked,
-- which leaves out a factory's open yard.
local function footprintsNear(bx, bz)
	local found = {}
	local x, z = bx * SQUARE, bz * SQUARE
	local side = BLOCK * SQUARE
	local units = Spring.GetUnitsInRectangle(x - longest, z - longest, x + side + longest, z + side + longest)
	for i = 1, #units do
		local unit = units[i]
		local def = Spring.GetUnitDefID(unit)
		if halfX[def] and not Spring.GetUnitIsDead(unit) then
			local dx, dz = halfOf(unit, def)
			local ux, _, uz = Spring.GetUnitPosition(unit)
			found[#found + 1] = { ux - dx, uz - dz, ux + dx, uz + dz, unit, ux, uz }
		end
	end
	return found
end

local function buildingOver(footprints, x, z)
	for i = 1, #footprints do
		local f = footprints[i]
		if x >= f[1] and z >= f[2] and x <= f[3] and z <= f[4] then
			return f
		end
	end
end

-- What the last full check of a block left as it was: how far each such point is
-- from its original height, and the buildings that stand on them. Without these a
-- block with a building would be checked in full on every look.
local left, holders = {}, {}

local function isStillHeld(block)
	for f in pairs(holders[block]) do
		local x, _, z = Spring.GetUnitPosition(f[5])
		if x ~= f[6] or z ~= f[7] or Spring.GetUnitIsDead(f[5]) then
			return false
		end
	end
	return true
end

local pointX, pointZ, pointHeight = {}, {}, {}

local function putBack(count, x1, x2)
	for i = 1, count do
		SetHeightMap(pointX[i], pointZ[i], pointHeight[i])
	end
	-- The engine works out paths and sight again for the rectangle round what
	-- was set, and not at all if that has no area, as for one point or one row.
	-- Adding nothing to a point on each side widens it.
	Spring.AddHeightMap(max(x1 - SQUARE, 0), max(pointZ[1] - SQUARE, 0), 0)
	Spring.AddHeightMap(min(x2 + SQUARE, Game.mapSizeX), min(pointZ[count] + SQUARE, Game.mapSizeZ), 0)
end

-- The blocks that wait for a full check, from first to last.
local queue, first, last = {}, 1, 0
local isQueued = {}

local function enqueue(block)
	if not isQueued[block] then
		isQueued[block] = true
		last = last + 1
		queue[last] = block
	end
end

-- Has the blocks beside this one checked where a change in it, from x1 to x2 and
-- from z1 to z2, goes up to its edge. A look can miss the little that lies there.
local function enqueueBeside(bx, bz, x1, x2, z1, z2)
	local west = x1 == bx * SQUARE and -1 or 0
	local east = x2 == (bx + BLOCK - 1) * SQUARE and 1 or 0
	local north = z1 == bz * SQUARE and -1 or 0
	local south = z2 == (bz + BLOCK - 1) * SQUARE and 1 or 0
	local column, row = bx / BLOCK, bz / BLOCK
	for r = row + north, row + south do
		for c = max(column + west, 0), min(column + east, ACROSS - 1) do
			local beside = blockAt[r * ACROSS + c]
			if beside and (r ~= row or c ~= column) then
				enqueue(beside)
			end
		end
	end
end

local function check(block)
	local bx, bz = blockX[block], blockZ[block]
	local count, x1, x2 = 0, nil, nil
	local footprints
	local leaves, holds = {}, {}
	for pz = bz, min(bz + BLOCK - 1, LAST_Z) do
		local z = pz * SQUARE
		for px = bx, min(bx + BLOCK - 1, LAST_X) do
			local x = px * SQUARE
			local height, original = GetGroundHeight(x, z), GetGroundOrigHeight(x, z)
			if height ~= original and isProtected(px, pz) then
				local change = height - original
				if px == LAST_X or pz == LAST_Z then
					height, original = edgeHeight(GetGroundHeight, px, pz), edgeHeight(GetGroundOrigHeight, px, pz)
				end
				footprints = footprints or footprintsNear(bx, bz)
				local building = buildingOver(footprints, x, z)
				if building or abs(height - original) <= TOLERANCE then
					leaves[(pz - bz) * BLOCK + px - bx] = change
					if building then
						holds[building] = true
					end
				else
					count = count + 1
					pointX[count], pointZ[count], pointHeight[count] = x, z, original
					x1, x2 = min(x1 or x, x), max(x2 or x, x)
				end
			end
		end
	end
	left[block], holders[block] = leaves, holds
	if count > 0 then
		Spring.SetHeightMapFunc(putBack, count, x1, x2)
		enqueueBeside(bx, bz, x1, x2, pointZ[1], pointZ[count])
	end
end

-- Whether some of the points of a block have changed since its last full check.
local function hasChanged(block, startX, startZ)
	local bx, bz = blockX[block], blockZ[block]
	local leaves = left[block]
	local isHeld = false
	for pz = bz + startZ, min(bz + BLOCK - 1, LAST_Z), STEP do
		local z = pz * SQUARE
		for px = bx + startX, min(bx + BLOCK - 1, LAST_X), STEP do
			local x = px * SQUARE
			local height, original = GetGroundHeight(x, z), GetGroundOrigHeight(x, z)
			if height ~= original and isProtected(px, pz) then
				if not leaves or leaves[(pz - bz) * BLOCK + px - bx] ~= height - original then
					return true
				end
				isHeld = isHeld or isStillHeld(block)
				if not isHeld then
					return true
				end
			end
		end
	end
	return false
end

-- Has the ground of a building checked next, and one square round it, which
-- levelling can move as well.
local function enqueueUnder(unit, def)
	if not halfX[def] then
		return
	end
	local dx, dz = halfOf(unit, def)
	local x, _, z = Spring.GetUnitPosition(unit)
	local side = BLOCK * SQUARE
	for bz = floor((z - dz - SQUARE) / side), floor((z + dz + SQUARE) / side) do
		for bx = max(floor((x - dx - SQUARE) / side), 0), min(floor((x + dx + SQUARE) / side), ACROSS - 1) do
			local block = blockAt[bz * ACROSS + bx]
			if block then
				enqueue(block)
			end
		end
	end
end

local askBefore, ask

function gadget:Initialize()
	findSquares()
	local points = next(squares) and findBlocks() or 0
	Spring.Echo(("Coilbox protected ground: %d points of the heightmap"):format(points))
	if points == 0 then
		gadgetHandler:RemoveGadget()
		return
	end

	-- All of a small map is read once a second.
	looks = min(ceil(blocks * #STARTS / Game.gameSpeed), MOST_LOOKS)
	checks = min(ceil(blocks / Game.gameSpeed), MOST_CHECKS)

	askBefore = GG.map_AllowPositionTerraform
	ask = function(x, z)
		if isProtected(floor(x / SQUARE), floor(z / SQUARE)) then
			return false
		end
		return not askBefore or askBefore(x, z)
	end
	GG.map_AllowPositionTerraform = ask
end

function gadget:Shutdown()
	if ask and GG.map_AllowPositionTerraform == ask then
		GG.map_AllowPositionTerraform = askBefore
	end
end

function gadget:UnitFinished(unit, def)
	enqueueUnder(unit, def)
end

function gadget:UnitDestroyed(unit, def)
	enqueueUnder(unit, def)
end

local block, start = 0, 1

-- Each block has a call of its own for its changes, because the engine works out
-- paths and sight again for all the ground between the changes of one call.
function gadget:GameFrame()
	for _ = 1, looks do
		block = block + 1
		if block > blocks then
			block, start = 1, start % #STARTS + 1
		end
		if hasChanged(block, STARTS[start][1], STARTS[start][2]) then
			enqueue(block)
		end
	end
	for _ = 1, min(checks, last - first + 1) do
		local changed = queue[first]
		queue[first] = nil
		first = first + 1
		isQueued[changed] = nil
		check(changed)
	end
end
