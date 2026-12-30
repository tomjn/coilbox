-- Written by coilbox from the map project. Edits here are overwritten.
-- GPL only: GNU GPL, version 2 or later.
--
-- Keeps the ground that the author protected at its height. The map marks that
-- ground with terrain types of a very high hardness, which stops the engine's
-- craters without any Lua. This stops the rest: it answers Zero-K, which asks
-- the map before it terraforms, and once a second it puts back what buildings
-- and the game's own Lua changed.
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
local PERIOD = Game.gameSpeed

-- Heights on the last row and column are worked out, and not exact.
local TOLERANCE = 0.01

local floor, abs, min, max = math.floor, math.abs, math.min, math.max
local GetGroundHeight = Spring.GetGroundHeight
local GetGroundOrigHeight = Spring.GetGroundOrigHeight
local SetHeightMap = Spring.SetHeightMap

-- The protected squares of the type map, as squares[z][x].
local squares = {}
-- The first point of each block with protected points in it.
local blockX, blockZ, blocks = {}, {}, 0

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

-- The footprints of the buildings in and round a block, as x1, z1, x2, z2. This
-- does not ask Spring.GetGroundBlocked, which leaves out a factory's open yard.
local function footprintsNear(bx, bz)
	local found = {}
	local x, z = bx * SQUARE, bz * SQUARE
	local side = BLOCK * SQUARE
	local units = Spring.GetUnitsInRectangle(x - longest, z - longest, x + side + longest, z + side + longest)
	for i = 1, #units do
		local def = Spring.GetUnitDefID(units[i])
		local dx, dz = halfX[def], halfZ[def]
		if dx then
			if Spring.GetUnitBuildFacing(units[i]) % 2 == 1 then
				dx, dz = dz, dx
			end
			local ux, _, uz = Spring.GetUnitPosition(units[i])
			found[#found + 1] = { ux - dx, uz - dz, ux + dx, uz + dz }
		end
	end
	return found
end

local function isUnder(footprints, x, z)
	for i = 1, #footprints do
		local f = footprints[i]
		if x >= f[1] and z >= f[2] and x <= f[3] and z <= f[4] then
			return true
		end
	end
	return false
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

local function check(bx, bz)
	local count, x1, x2 = 0, nil, nil
	local footprints
	for pz = bz, min(bz + BLOCK - 1, LAST_Z) do
		local z = pz * SQUARE
		for px = bx, min(bx + BLOCK - 1, LAST_X) do
			local x = px * SQUARE
			local height, original = GetGroundHeight(x, z), GetGroundOrigHeight(x, z)
			if height ~= original and isProtected(px, pz) then
				if px == LAST_X or pz == LAST_Z then
					height, original = edgeHeight(GetGroundHeight, px, pz), edgeHeight(GetGroundOrigHeight, px, pz)
				end
				footprints = footprints or footprintsNear(bx, bz)
				if abs(height - original) > TOLERANCE and not isUnder(footprints, x, z) then
					count = count + 1
					pointX[count], pointZ[count], pointHeight[count] = x, z, original
					x1, x2 = min(x1 or x, x), max(x2 or x, x)
				end
			end
		end
	end
	if count > 0 then
		Spring.SetHeightMapFunc(putBack, count, x1, x2)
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

-- Every block once in each period. Each has a call of its own for its changes,
-- because the engine works out paths and sight again for all the ground between
-- the changes of one call.
function gadget:GameFrame(frame)
	for i = frame % PERIOD + 1, blocks, PERIOD do
		check(blockX[i], blockZ[i])
	end
end
