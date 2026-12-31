-- Written by coilbox from the map project. Edits here are overwritten.
--
-- What the walls of an indoor map do to aircraft. No aircraft crosses a wall, at any height and
-- from either side. An open door is a way through for one whose wings fit, and a shut door or a
-- barrier is wall. Over decks, drops and land they fly as they like.
--
-- Gunships, transports and air engineers fly in rooms by themselves, low, and are slowed down in
-- front of a wall. A plane needs 800 elmos to turn in. In less it is parked on the floor, and on
-- an order the gadget moves it out through the halls and the doors, and lets it go outside.
-- `CoilboxWalls("part", "planeWays", false)` turns the moving off. Planes then stay parked.
--
-- What aircraft see and shoot is in `coilbox_walls.lua`, whose grid this works on. Without that
-- gadget it does nothing.

function gadget:GetInfo()
	return {
		name = "Coilbox walls: aircraft",
		desc = "Keeps aircraft from flying through walls",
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
local max, min, huge = math.max, math.min, math.huge
local sin, cos, atan2, rad = math.sin, math.cos, math.atan2, math.rad

-- What `coilbox_walls.lua` gives. Its grid can be replaced, so it is read from here each time.
local walls, kindAt, trace, ROOF, SOLID, DROP
local parts, counts
-- The grid that the lists below are made from.
local grid
local mapX, mapZ = Game.mapSizeX, Game.mapSizeZ

-- ---------------------------------------------------------------------------
-- How far it is to a wall

-- Nothing looks further than this for a wall, in elmos.
local REACH = 192

-- The faces of the solid, for each square of the grid those within REACH of it. A face is a list
-- { x, z, dx, dz, one over its length squared }. Faces of doors have two more, the door and
-- whether it counts while the door is shut, or while it is open.
local near, nearDoors = {}, {}

-- The lines between solid and what is not, joined where they go straight on.
local function facesOf(g)
	local kind, across, down, cell = g.kind, g.across, g.down, g.cell
	local faces = {}
	local function solid(i, j, q)
		return i >= 0 and j >= 0 and i < across and j < down and kind[(j * across + i) * 4 + q] == SOLID
	end
	local function face(x1, z1, x2, z2)
		local dx, dz = x2 - x1, z2 - z1
		faces[#faces + 1] = { x1, z1, dx, dz, 1 / (dx * dx + dz * dz) }
	end
	-- Goes along a line in `count` steps and takes each run of steps that have a face.
	local function along(count, x, z, dx, dz, isFace)
		local from
		for n = 0, count do
			local is = n < count and isFace(n)
			if is and not from then
				from = n
			elseif from and not is then
				face(x + from * dx, z + from * dz, x + n * dx, z + n * dz)
				from = nil
			end
		end
	end
	for j = 0, down do
		along(across, 0, j * cell, cell, 0, function(i)
			return solid(i, j, 0) ~= solid(i, j - 1, 2)
		end)
	end
	for i = 0, across do
		along(down, i * cell, 0, 0, cell, function(j)
			return solid(i, j, 3) ~= solid(i - 1, j, 1)
		end)
	end
	-- The diagonals, in halves, because the middle of a square cuts them.
	for k = 1 - down, across - 1 do
		along(down * 2, k * cell, 0, cell / 2, cell / 2, function(n)
			local j = floor(n / 2)
			if n % 2 == 0 then
				return solid(k + j, j, 0) ~= solid(k + j, j, 3)
			end
			return solid(k + j, j, 1) ~= solid(k + j, j, 2)
		end)
	end
	for k = 0, across + down - 2 do
		along(down * 2, (k + 1) * cell, 0, -cell / 2, cell / 2, function(n)
			local j = floor(n / 2)
			if n % 2 == 0 then
				return solid(k - j, j, 0) ~= solid(k - j, j, 1)
			end
			return solid(k - j, j, 3) ~= solid(k - j, j, 2)
		end)
	end
	return faces
end

-- The faces of a door: its whole line while it is shut, and its posts while it is open.
local function facesOfDoor(door)
	local dx, dz = door.x2 - door.x1, door.z2 - door.z1
	local long = sqrt(dx * dx + dz * dz)
	if long < 1 then
		return {}
	end
	local whole = 1 / (long * long)
	local faces = { { door.x1, door.z1, dx, dz, whole, door, true } }
	local post = (long - door.clear) / 2 / long
	if post * long > 0.5 then
		local px, pz = dx * post, dz * post
		faces[2] = { door.x1, door.z1, px, pz, whole / (post * post), door, false }
		faces[3] = { door.x2, door.z2, -px, -pz, whole / (post * post), door, false }
	end
	return faces
end

local function isShut(door)
	return door.state == "shut" or door.state == "barrier"
end

-- How far a place is from a face, squared, and the nearest place of the face.
local function toFace(face, x, z)
	local fx, fz, dx, dz = face[1], face[2], face[3], face[4]
	local t = ((x - fx) * dx + (z - fz) * dz) * face[5]
	t = t < 0 and 0 or t > 1 and 1 or t
	fx, fz = fx + dx * t, fz + dz * t
	return (x - fx) * (x - fx) + (z - fz) * (z - fz), fx, fz
end

local function squareOf(x, z)
	local i, j = floor(x / grid.cell), floor(z / grid.cell)
	i = i < 0 and 0 or i >= grid.across and grid.across - 1 or i
	j = j < 0 and 0 or j >= grid.down and grid.down - 1 or j
	return j * grid.across + i
end

local function putNear(lists, face)
	local cell = grid.cell
	-- To the corner of a square from its middle.
	local far = REACH + cell * 0.7072
	local x1, x2 = face[1], face[1] + face[3]
	local z1, z2 = face[2], face[2] + face[4]
	for j = max(0, floor((min(z1, z2) - REACH) / cell)), min(grid.down - 1, floor((max(z1, z2) + REACH) / cell)) do
		for i = max(0, floor((min(x1, x2) - REACH) / cell)), min(grid.across - 1, floor((max(x1, x2) + REACH) / cell)) do
			if toFace(face, (i + 0.5) * cell, (j + 0.5) * cell) <= far * far then
				local square = j * grid.across + i
				local list = lists[square] or {}
				lists[square] = list
				list[#list + 1] = face
			end
		end
	end
end

-- The nearest of the faces in a list, as `clearance` gives it.
local function nearest(list, x, z, best, bx, bz)
	for n = 1, #list do
		local face = list[n]
		local door = face[6]
		if not door or isShut(door) == face[7] then
			local d, fx, fz = toFace(face, x, z)
			if d < best then
				best, bx, bz = d, fx, fz
			end
		end
	end
	return best, bx, bz
end

-- How far a place is from the nearest wall, shut door or post, and where that is. It is REACH
-- when there is none so near. A place in a wall gives how deep it is, above 0 too.
local function clearance(x, z)
	local square = squareOf(x, z)
	local best, bx, bz = REACH * REACH, nil, nil
	if near[square] then
		best, bx, bz = nearest(near[square], x, z, best)
	end
	if nearDoors[square] then
		best, bx, bz = nearest(nearDoors[square], x, z, best, bx, bz)
	end
	return sqrt(best), bx, bz
end

-- ---------------------------------------------------------------------------
-- Where planes fly

-- How far from the solid the middle of a plane stays, in elmos.
local EDGE = 64
-- The rules for its turns measure from this many elmos before that.
local EARLY = 8
-- Planes need this much room between two walls, two turns of the fastest one. A narrower gap is
-- closed to them, so most rooms are.
local PLANE_GAP = 800
-- A turn starts when only a circle smaller than this times the speed still fits: a quarter turn
-- in 45 frames.
local TURN = 28.6
local TURN_EXTRA = 1.15
local TURN_MOST = rad(6)
-- How far the nose goes to the new course in one frame.
local NOSE_MOST = rad(25)

local planeField, newField
do
	-- The distance from each square of a field to the nearest one where `marked` is true, squared
	-- and in squares. Felzenszwalb and Huttenlocher, one pass down and one across.
	local FAR = 1e7
	local function distances(marked, across, down)
		local out = {}
		local line, at, edge = {}, {}, {}
		local function pass(first, step, count)
			for n = 0, count - 1 do
				line[n] = out[first + n * step]
			end
			local k = 0
			at[0], edge[0], edge[1] = 0, -huge, huge
			for n = 1, count - 1 do
				local s
				repeat
					local m = at[k]
					s = ((line[n] + n * n) - (line[m] + m * m)) / (2 * n - 2 * m)
					if s > edge[k] then
						break
					end
					k = k - 1
				until k < 0
				k = k + 1
				at[k], edge[k], edge[k + 1] = n, s, huge
			end
			k = 0
			for n = 0, count - 1 do
				while edge[k + 1] < n do
					k = k + 1
				end
				local m = at[k]
				out[first + n * step] = (n - m) * (n - m) + line[m]
			end
		end
		for n = 0, across * down - 1 do
			out[n] = marked[n] and 0 or FAR
		end
		for i = 0, across - 1 do
			pass(i, across, down)
		end
		for j = 0, down - 1 do
			pass(j * across, 1, across)
		end
		return out
	end

	-- For each square of a coarse grid how far it is to what is closed to planes, in elmos, and
	-- below 0 in it. Closed is all solid, and everything between two walls that is narrower than
	-- `gap`.
	newField = function(g, gap)
		local wide, tall = g.across * g.cell, g.down * g.cell
		-- Finer than this takes seconds to work out on a large map.
		local step = wide * tall > 4096 * 4096 and 32 or 16
		local half = gap / 2 / step
		-- Room beside the map, because aircraft fly past its edge.
		local beside = ceil(half) + 4
		local across, down = wide / step + 2 * beside, tall / step + 2 * beside
		local last = across * down - 1
		local marked, free = {}, {}
		for j = 0, down - 1 do
			for i = 0, across - 1 do
				marked[j * across + i] = kindAt(g, (i - beside + 0.5) * step, (j - beside + 0.5) * step) == SOLID
			end
		end
		-- Grow by half the gap, then shrink by as much. What was narrower stays full.
		local out = distances(marked, across, down)
		for n = 0, last do
			free[n] = out[n] >= half * half
		end
		local back = distances(free, across, down)
		for n = 0, last do
			marked[n] = marked[n] or back[n] > half * half
		end
		out = distances(marked, across, down)
		for n = 0, last do
			free[n] = not marked[n]
		end
		local inside = distances(free, across, down)
		for n = 0, last do
			if marked[n] then
				out[n] = -(sqrt(inside[n]) - 0.5) * step
			else
				out[n] = (sqrt(out[n]) - 0.5) * step
			end
		end
		return { step = step, beside = beside, across = across, down = down, far = out }
	end
end

-- How far a place is from what is closed to planes, below 0 in it.
local function planeRoom(x, z)
	local field = planeField
	local u = min(max(x / field.step + field.beside - 0.5, 0), field.across - 1.001)
	local v = min(max(z / field.step + field.beside - 0.5, 0), field.down - 1.001)
	local i, j = floor(u), floor(v)
	u, v = u - i, v - j
	local n, far = j * field.across + i, field.far
	local north = far[n] * (1 - u) + far[n + 1] * u
	local south = far[n + field.across] * (1 - u) + far[n + field.across + 1] * u
	return north * (1 - v) + south * v
end

-- Which way is out of what is closed to planes, as x and z with length 1.
local function outward(x, z)
	local s = planeField.step
	local gx = planeRoom(x + s, z) - planeRoom(x - s, z)
	local gz = planeRoom(x, z + s) - planeRoom(x, z - s)
	local long = sqrt(gx * gx + gz * gz)
	if long < 1e-3 then
		return 1, 0
	end
	return gx / long, gz / long
end

-- Whether a place is on the map, and not at its very edge.
local function onMap(x, z)
	return x >= 16 and z >= 16 and x <= mapX - 16 and z <= mapZ - 16
end

-- The nearest place to x, z on the map where a plane has `want` elmos, or nil.
local function placeOutside(x, z, want)
	for _ = 1, 24 do
		local d = planeRoom(x, z)
		if d >= want then
			return x, z
		end
		local nx, nz = outward(x, z)
		local go = max(want - d + 1, planeField.step / 2)
		x, z = x + nx * go, z + nz * go
		if not onMap(x, z) then
			x, z = min(max(x, 16), mapX - 16), min(max(z, 16), mapZ - 16)
			if planeRoom(x, z) >= want then
				return x, z
			end
			break
		end
	end
	-- Out over the edge of the map or caught in a corner. Look round in rings.
	for r = 64, max(mapX, mapZ), 64 do
		local n = max(8, floor(r / 16))
		for k = 0, n - 1 do
			local a = 2 * math.pi * k / n
			local px, pz = x + cos(a) * r, z + sin(a) * r
			if onMap(px, pz) and planeRoom(px, pz) >= want then
				return px, pz
			end
		end
	end
	return nil
end

-- How far a plane has to turn in this frame, in radians, and which way it turns.
--   d       how far it is from the edge
--   nx, nz  which way is out
--   vx, vz  its speed over the ground
--   lean    above 0 when it leans to its right, below 0 to its left
--   rx, rz  its right
--   side    1 or -1 while a turn goes on, else nil
-- A turn by a above 0 takes x to z.
local function planeTurn(d, nx, nz, vx, vz, lean, rx, rz, side)
	local speed = sqrt(vx * vx + vz * vz)
	if speed < 0.1 then
		return 0, nil
	end
	local into = -(vx * nx + vz * nz) / speed
	if into <= 0.01 then
		return 0, nil
	end
	local left = 1 - sqrt(max(0, 1 - into * into))
	d = d - EARLY
	local circle = d > 0 and d / left or 0
	if circle >= TURN * speed then
		return 0, side
	end
	if not side then
		-- The short way round to the outside. Head on both are as short, and then it is the way
		-- that the plane leans.
		local across = (vx * nz - vz * nx) / speed
		if abs(across) < 0.1 and abs(lean) > 0.02 then
			across = (vx * rz - vz * rx) * lean
		end
		side = across >= 0 and 1 or -1
	end
	local turn = circle > 0 and TURN_EXTRA * speed / circle or TURN_MOST
	return side * min(TURN_MOST, turn), side
end

-- ---------------------------------------------------------------------------
-- The way round, and through doors

-- Room that is left beside the wings, in elmos.
local SIDE = 4

-- Whether the straight line from a to b stays `margin` elmos from every wall. A line that starts
-- closer than that may leave. `far` is `clearance` or `planeRoom`.
local function lineFree(far, ax, az, bx, bz, margin)
	local dx, dz = bx - ax, bz - az
	local long = sqrt(dx * dx + dz * dz)
	if far == clearance and trace(grid, ax, az, bx, bz, false, kindAt(grid, ax, az) == SOLID) then
		return false
	end
	local low = min(margin, (far(ax, az)) - 1)
	local at = 0
	while at < long do
		local d = far(ax + dx * at / long, az + dz * at / long)
		if d < low then
			return false
		end
		low = min(margin, max(low, d - 1))
		-- Nothing is nearer than d, so go on by what is left of it.
		at = at + max(d - margin, 4)
	end
	return (far(bx, bz)) >= low
end

-- The places that a way goes over: the corners and the middles of the squares. The middle of
-- every hall of 64, 128, 192 and so on is on some of them, straight and at 45 degrees.
local function nodePlace(n)
	local half = n % 2
	n = (n - half) / 2
	local i = n % (grid.across + 1)
	return (i + half / 2) * grid.cell, ((n - i) / (grid.across + 1) + half / 2) * grid.cell
end

-- Calls `take` for each place round a node, with how far that is.
local function eachBeside(n, take)
	local half = n % 2
	local i = (n - half) / 2 % (grid.across + 1)
	local j = ((n - half) / 2 - i) / (grid.across + 1)
	local wide, cell = grid.across + 1, grid.cell
	-- Middles go up to one less than corners.
	local lastI, lastJ = grid.across - half, grid.down - half
	if i > 0 then
		take(n - 2, cell)
	end
	if i < lastI then
		take(n + 2, cell)
	end
	if j > 0 then
		take(n - 2 * wide, cell)
	end
	if j < lastJ then
		take(n + 2 * wide, cell)
	end
	local slant = cell * 0.70711
	for dj = half - 1, half do
		for di = half - 1, half do
			local oi, oj = i + di, j + dj
			local other = 1 - half
			if oi >= 0 and oj >= 0 and oi <= grid.across - other and oj <= grid.down - other then
				take((oj * wide + oi) * 2 + other, slant)
			end
		end
	end
end

-- Where planes fly every gap is wide, so a way there goes in steps of this many squares, over the
-- corners alone.
local STRIDE = 4
local function eachFar(n, take)
	local wide, cell = grid.across + 1, grid.cell * STRIDE
	local i = n / 2 % wide
	local j = (n / 2 - i) / wide
	for dj = -STRIDE, STRIDE, STRIDE do
		for di = -STRIDE, STRIDE, STRIDE do
			local oi, oj = i + di, j + dj
			if (di ~= 0 or dj ~= 0) and oi >= 0 and oj >= 0 and oi <= grid.across and oj <= grid.down then
				take((oj * wide + oi) * 2, (di == 0 or dj == 0) and cell or cell * 1.41421)
			end
		end
	end
end

-- Calls `take` for the 16 of those places round x, z.
local function eachFarRound(x, z, take)
	local wide = grid.across + 1
	local i, j = floor(x / grid.cell / STRIDE), floor(z / grid.cell / STRIDE)
	for oj = max(0, j - 1), min(floor(grid.down / STRIDE), j + 2) do
		for oi = max(0, i - 1), min(floor(grid.across / STRIDE), i + 2) do
			take((oj * wide + oi) * STRIDE * 2)
		end
	end
end

-- Calls `take` for the nodes whose squares are r squares from x, z. Stops when it gives true.
local function eachInRing(x, z, r, take)
	local ci, cj = floor(x / grid.cell), floor(z / grid.cell)
	local wide = grid.across + 1
	for j = max(0, cj - r), min(grid.down, cj + r) do
		-- Between the first and the last row of a ring only its two ends.
		local step = (j == cj - r or j == cj + r) and 1 or max(1, 2 * r)
		for i = ci - r, ci + r, step do
			if i >= 0 and i <= grid.across then
				local n = (j * wide + i) * 2
				if take(n) then
					return
				end
				if i < grid.across and j < grid.down and take(n + 1) then
					return
				end
			end
		end
	end
end

-- How far each node is from solid, worked out when it is first asked for. Doors are left out,
-- because they open and shut.
local nodeWalls = {}
local function nodeClear(n)
	local x, z = nodePlace(n)
	local square = squareOf(x, z)
	local d = nodeWalls[n]
	if not d then
		d = near[square] and nearest(near[square], x, z, REACH * REACH) or REACH * REACH
		d = kindAt(grid, x, z) == SOLID and 0 or sqrt(d)
		nodeWalls[n] = d
	end
	if nearDoors[square] then
		d = min(d, sqrt((nearest(nearDoors[square], x, z, REACH * REACH))))
	end
	return d
end

-- A way costs up to twice as much where it is closer to a wall than this, so that it goes along
-- the middle of a hall and not along its side.
local COMFORT = 128
-- A plane is let go this far from every wall.
local LET_GO = EDGE + EARLY

local function isOpen(x, z)
	return planeRoom(x, z) >= LET_GO and (clearance(x, z)) >= LET_GO
end

-- Starts the search for a way from a to b, `margin` elmos from every wall. `far` is as for
-- `lineFree`, and with `planeRoom` the way is only where planes fly. With `leaves` it ends as soon
-- as it is there.
local function newSearch(far, ax, az, bx, bz, margin, leaves)
	local s = {
		far = far,
		ax = ax,
		az = az,
		bx = bx,
		bz = bz,
		margin = margin,
		leaves = leaves,
		clear = {},
		cost = {},
		from = {},
		done = {},
		goals = {},
		heap = {},
		key = {},
		size = 0,
	}
	return s
end

local function push(s, n, k)
	local heap, key = s.heap, s.key
	s.size = s.size + 1
	local c = s.size
	while c > 1 do
		local p = floor(c / 2)
		if key[p] <= k then
			break
		end
		heap[c], key[c] = heap[p], key[p]
		c = p
	end
	heap[c], key[c] = n, k
end

local function pop(s)
	local heap, key = s.heap, s.key
	local n, last, k = heap[1], heap[s.size], key[s.size]
	local size = s.size - 1
	s.size = size
	local c = 1
	while c * 2 <= size do
		local d = c * 2
		if d < size and key[d + 1] < key[d] then
			d = d + 1
		end
		if key[d] >= k then
			break
		end
		heap[c], key[c] = heap[d], key[d]
		c = d
	end
	heap[c], key[c] = last, k
	return n
end

-- Which part of the map each node is in. Walls and doors divide the parts, whether the doors are
-- open or not.
local partOf = {}

-- How far a node is from every wall in a search, and 0 when it is too close or not on the map.
local function clearIn(s, n)
	local d = s.clear[n]
	if not d then
		local x, z = nodePlace(n)
		if not onMap(x, z) then
			d = 0
		elseif s.far == clearance then
			d = nodeClear(n)
		else
			d = s.far(x, z)
		end
		-- On the line of a door a node is in no part.
		if d < s.margin or (s.among and partOf[n] and not s.among[partOf[n]]) then
			d = 0
		end
		d = min(d, REACH)
		s.clear[n] = d
	end
	return d
end

-- What the way from a node to the goal costs at least, times a little more than 1. With that a
-- search looks at far fewer places, and its way is at most that much longer than the best.
local HASTE = 1.1
-- How much the way outside counts for which door a way out goes by.
local ONWARD = 0.5
-- How far each node is from where planes fly, by halls and doors, whether they are open or not.
local toOutside = {}
local function toGoal(s, n)
	local x, z = nodePlace(n)
	x, z = abs(x - s.bx), abs(z - s.bz)
	local long = max(x, z) + 0.41421 * min(x, z)
	if s.leaves then
		return HASTE * (toOutside[n] or 0) + ONWARD * long
	end
	return HASTE * long
end

local function start(s)
	s.started = true
	local function begin(n)
		if clearIn(s, n) > 0 then
			local x, z = nodePlace(n)
			if lineFree(s.far, s.ax, s.az, x, z, s.margin) then
				s.cost[n] = sqrt((x - s.ax) ^ 2 + (z - s.az) ^ 2)
				push(s, n, s.cost[n] + toGoal(s, n))
			end
		end
	end
	local function finish(n)
		if clearIn(s, n) > 0 then
			local x, z = nodePlace(n)
			s.goals[n] = lineFree(s.far, x, z, s.bx, s.bz, min(s.margin, (s.far(s.bx, s.bz)) - 1))
		end
	end
	if s.far == planeRoom then
		eachFarRound(s.ax, s.az, begin)
		eachFarRound(s.bx, s.bz, finish)
		return
	end
	for r = 0, 1 do
		eachInRing(s.ax, s.az, r, begin)
		if not s.leaves then
			eachInRing(s.bx, s.bz, r, finish)
		end
	end
end

-- Goes on with a search for at most `budget` places. Gives nil while it is not done, false when
-- there is no way, and else the places on the way, the goal last. The second value is how many
-- places are left of the budget.
local function goOn(s, budget)
	if not s.started then
		start(s)
		budget = budget - 10
	end
	local n, cost, clear = nil, s.cost, nil
	local each = s.far == planeRoom and eachFar or eachBeside
	local function take(m, long)
		if s.done[m] then
			return
		end
		local d = clearIn(s, m)
		if d == 0 then
			return
		end
		local c = cost[n] + long * (1 + max(0, COMFORT - d) / COMFORT)
		if cost[m] and c >= cost[m] then
			return
		end
		if clear + d - 2 * s.margin < long then
			local ax, az = nodePlace(n)
			local bx, bz = nodePlace(m)
			if not lineFree(s.far, ax, az, bx, bz, s.margin) then
				return
			end
		end
		cost[m], s.from[m] = c, n
		push(s, m, c + toGoal(s, m))
	end
	while s.size > 0 do
		if budget <= 0 then
			return nil, 0
		end
		n = pop(s)
		if not s.done[n] then
			budget = budget - 1
			s.done[n] = true
			if s.goals[n] or (s.leaves and isOpen(nodePlace(n))) then
				local back = {}
				if not s.leaves then
					back[1] = { x = s.bx, z = s.bz }
				end
				while n do
					local x, z = nodePlace(n)
					back[#back + 1] = { x = x, z = z }
					n = s.from[n]
				end
				local way = {}
				for k = #back, 1, -1 do
					way[#way + 1] = back[k]
				end
				return way, budget
			end
			clear = clearIn(s, n)
			each(n, take)
		end
	end
	return false, budget
end

-- The corners that are needed of a way that starts at x, z. A straight line may leave places
-- out when it does not come closer to a wall than they were.
local function corners(far, x, z, way, margin)
	local out = {}
	local k = 1
	while k <= #way do
		local room = min(COMFORT, (far(way[k].x, way[k].z)))
		-- In large steps first, because each look costs.
		local step = 8
		while step >= 1 and k < #way do
			local p = way[k + step]
			local less = room
			for n = k + 1, p and k + step or 0 do
				less = min(less, (far(way[n].x, way[n].z)))
			end
			if p and lineFree(far, x, z, p.x, p.z, max(margin, less - 2)) then
				room, k = less, k + step
			else
				step = step / 2
			end
		end
		out[#out + 1] = way[k]
		x, z = way[k].x, way[k].z
		k = k + 1
	end
	return out
end

-- Parts of the map with a door between ----------------------------------------

-- For each part the doors at its side, as { the other part, the door }.
local doorsOf = {}
-- The parts where planes fly.
local isOutside = {}

-- Whether a line crosses solid or the line of a door.
local function crosses(ax, az, bx, bz)
	local list = nearDoors[squareOf(ax, az)]
	for n = 1, list and #list or 0 do
		local face = list[n]
		if face[7] then
			local dx, dz = bx - ax, bz - az
			local across = dx * face[4] - dz * face[3]
			if abs(across) > 1e-3 then
				local px, pz = face[1] - ax, face[2] - az
				local t = (px * face[4] - pz * face[3]) / across
				local s = (px * dz - pz * dx) / across
				if t >= 0 and t <= 1 and s >= 0 and s <= 1 then
					return true
				end
			end
		end
	end
	return trace(grid, ax, az, bx, bz, true) ~= nil
end

-- The part that a place is in, or nil in a wall. A plane that turns wide can be beside the map.
local function partAt(x, z)
	x, z = max(1, min(grid.across * grid.cell - 1, x)), max(1, min(grid.down * grid.cell - 1, z))
	local best, part = huge, nil
	for r = 0, 1 do
		eachInRing(x, z, r, function(n)
			if partOf[n] then
				local nx, nz = nodePlace(n)
				local d = (nx - x) ^ 2 + (nz - z) ^ 2
				if d < best and not crosses(x, z, nx, nz) then
					best, part = d, partOf[n]
				end
			end
		end)
		if part then
			return part
		end
	end
end

local function divide()
	partOf, doorsOf, isOutside = {}, {}, {}
	local count = 0
	for first = 0, (grid.across + 1) * (grid.down + 1) * 2 - 1 do
		local half = first % 2
		local i = (first - half) / 2 % (grid.across + 1)
		local j = ((first - half) / 2 - i) / (grid.across + 1)
		if i <= grid.across - half and j <= grid.down - half and not partOf[first] and nodeClear(first) >= 1 then
			count = count + 1
			doorsOf[count] = {}
			partOf[first] = count
			local queue, last, at = { first }, 1, 0
			local n, x, z, clear
			local function take(m, long)
				if partOf[m] then
					return
				end
				local d = nodeClear(m)
				if d < 1 then
					return
				end
				local mx, mz = nodePlace(m)
				if (clear + d <= long or nearDoors[squareOf(x, z)]) and crosses(x, z, mx, mz) then
					return
				end
				partOf[m] = count
				last = last + 1
				queue[last] = m
			end
			while at < last do
				at = at + 1
				n = queue[at]
				x, z = nodePlace(n)
				clear = nodeClear(n)
				isOutside[count] = isOutside[count] or isOpen(x, z)
				eachBeside(n, take)
			end
		end
	end
	-- From the outside inwards.
	toOutside = {}
	local s, isDone = { heap = {}, key = {}, size = 0 }, {}
	for n = 0, (grid.across + 1) * (grid.down + 1) * 2 - 1 do
		if partOf[n] and isOutside[partOf[n]] and isOpen(nodePlace(n)) then
			toOutside[n] = 0
			eachBeside(n, function(m)
				if partOf[m] and not isOpen(nodePlace(m)) and not toOutside[m] then
					toOutside[m] = grid.cell
					push(s, m, grid.cell)
				end
			end)
		end
	end
	while s.size > 0 do
		local n = pop(s)
		if not isDone[n] then
			isDone[n] = true
			eachBeside(n, function(m, long)
				if nodeWalls[m] and nodeWalls[m] >= 1 and (not toOutside[m] or toOutside[n] + long < toOutside[m]) then
					toOutside[m] = toOutside[n] + long
					push(s, m, toOutside[m])
				end
			end)
		end
	end
	for _, door in pairs(grid.doors) do
		local dx, dz = door.x2 - door.x1, door.z2 - door.z1
		local long = sqrt(dx * dx + dz * dz)
		if long >= 1 then
			local mx, mz = (door.x1 + door.x2) / 2, (door.z1 + door.z2) / 2
			local nx, nz = dz / long * 16, -dx / long * 16
			local a, b = partAt(mx + nx, mz + nz), partAt(mx - nx, mz - nz)
			if a and b and a ~= b then
				doorsOf[a][#doorsOf[a] + 1] = { b, door }
				doorsOf[b][#doorsOf[b] + 1] = { a, door }
			end
		end
	end
end

-- The parts that an aircraft can get to by open doors that are wide enough. The second value has
-- for each of them the part before it.
local function partsFrom(part, margin)
	local reach, queue, before = { [part] = true }, { part }, {}
	local at = 0
	while at < #queue do
		at = at + 1
		for _, way in ipairs(doorsOf[queue[at]] or {}) do
			local other, door = way[1], way[2]
			if not reach[other] and not isShut(door) and door.clear / 2 >= margin then
				reach[other] = true
				before[other] = queue[at]
				queue[#queue + 1] = other
			end
		end
	end
	return reach, before
end

-- The parts on the way from one to another through the fewest doors, or nil.
local function partsBetween(from, to, margin)
	if not from or not to then
		return nil
	end
	local reach, before = partsFrom(from, margin)
	if not reach[to] then
		return nil
	end
	local among = {}
	while to do
		among[to] = true
		to = before[to]
	end
	return among
end

-- How many squares away a free place is looked for.
local RINGS = 24

-- The nearest node to x, z that is in one of the parts of `reach` and is `fits`, or nil.
local function nearestNode(x, z, margin, reach, fits)
	local best, bx, bz = huge, nil, nil
	for r = 0, RINGS do
		-- A node in this ring is at least that far away.
		if best <= (max(0, r - 1) * grid.cell) ^ 2 then
			break
		end
		eachInRing(x, z, r, function(n)
			if reach[partOf[n] or 0] and nodeClear(n) >= margin then
				local nx, nz = nodePlace(n)
				local d = (nx - x) ^ 2 + (nz - z) ^ 2
				if d < best and onMap(nx, nz) and (not fits or fits(nx, nz)) then
					best, bx, bz = d, nx, nz
				end
			end
		end)
	end
	return bx, bz
end

-- The nearest place to x, z that is `margin` elmos from every wall, on the same side of them.
-- For a place in a wall it may be on any side.
local function placeFree(x, z, margin)
	local solid = kindAt(grid, x, z) == SOLID
	local d, fx, fz = clearance(x, z)
	if d >= margin and not solid then
		return x, z
	end
	if not solid then
		local px, pz = x, z
		for _ = 1, 8 do
			local go = margin - d + 0.5
			if d < 0.01 then
				-- On the line itself. One side is as good as the other.
				px = px + go
			else
				px, pz = px + (px - fx) / d * go, pz + (pz - fz) / d * go
			end
			d, fx, fz = clearance(px, pz)
			if d >= margin then
				if onMap(px, pz) and not trace(grid, x, z, px, pz, false) then
					return px, pz
				end
				break
			end
		end
		local part = partAt(x, z)
		return nearestNode(x, z, margin, part and { [part] = true } or {})
	end
	local all = {}
	for part = 1, #doorsOf do
		all[part] = true
	end
	return nearestNode(x, z, margin, all)
end

-- ---------------------------------------------------------------------------
-- The gadget

local spGetUnitPosition = Spring.GetUnitPosition
local spGetUnitVelocity = Spring.GetUnitVelocity
local spSetUnitVelocity = Spring.SetUnitVelocity
local spGetUnitCurrentCommand = Spring.GetUnitCurrentCommand
local spGetGroundHeight = Spring.GetGroundHeight
local spValidUnitID = Spring.ValidUnitID
local MoveCtrl = Spring.MoveCtrl
local GAME_SPEED = Game.gameSpeed or 30

-- Each aircraft is looked at once in this many frames.
local SWEEP = 15
-- How high aircraft fly in a room, over its floor. At their own height they seem to be over the
-- next room.
local LOW = 60
-- How far over the floor the sphere round a gunship stays, in elmos. When that touches the ground, the
-- engine only lifts the gunship, and it goes nowhere.
local FREE = 4
-- How fast a gunship may still fly at a wall: the root of this times the distance.
local BRAKE = 0.8

-- The aircraft.
--   def            its type
--   plane, bomber  whether it cannot stop in the air, and whether it drops bombs
--   margin         how close to a wall its middle may come: half of its wings and SIDE
--   speed          the most it flies, in elmos a frame
--   need           a gunship that is further from a wall than this can fly on
--   look           the frame in which it has to be looked at again
--   x, z, clear    where it was then, and how far from a wall
--   low            true while it is set to fly low
--   lowest         how high it flies then
--   way            the corners it still has to pass, with its goal in `goal`
--   search         a search for a way that is not done
--   held           what the gadget does with a plane that it moves, as `take` says
--   inbound        how a plane comes into a room, as `comeIn` says
local units = {}
local sweeps = {}
for n = 0, SWEEP - 1 do
	sweeps[n] = {}
end
-- Those that are in the air, and the planes that the gadget holds.
local flying, holding = {}, {}
-- Planes with our tag that something else moves, or that nobody does. Each has the speed that was
-- seen last and for how many frames it has been the same.
local lost = {}
-- Factories, because a plane must not park in front of one.
local factories = {}
-- Counts up when a door opens or shuts.
local doorChange = 0

-- Half of the wings of each type, from its model. The footprint is wrong for this.
local halves = {}
local function halfOf(unitDefID)
	if not halves[unitDefID] then
		local def = UnitDefs[unitDefID]
		local model = def.model
		local half = model and max(-(model.minx or 0), model.maxx or 0) or 0
		halves[unitDefID] = half > 0 and half or def.radius or 0
	end
	return halves[unitDefID]
end

-- Orders ----------------------------------------------------------------------

-- The place that an order is about, and the unit when it is about one. Orders for a unit carry
-- its id alone.
local function orderPlace(id, a, b, c)
	if not id or not a then
		return nil
	end
	if not b then
		if a >= 1 and spValidUnitID(a) then
			local x, _, z = spGetUnitPosition(a)
			return x, z, a
		end
		return nil
	end
	if c then
		return a, c
	end
	return nil
end

local PLACES = { [CMD.MOVE] = true, [CMD.FIGHT] = true, [CMD.PATROL] = true }
local function named(names)
	local set = {}
	for _, name in ipairs(names) do
		if CMD[name] then
			set[CMD[name]] = true
		end
	end
	return set
end
local ATTACKS = named({ "ATTACK", "AREA_ATTACK", "MANUALFIRE" })
-- Orders that make no sense from beside a wall.
local REFUSED = named({
	"ATTACK",
	"AREA_ATTACK",
	"MANUALFIRE",
	"LOAD_UNITS",
	"LOAD_ONTO",
	"UNLOAD_UNIT",
	"UNLOAD_UNITS",
})
-- Orders of the engine whose one number is a unit. That of an order of the game's own need not
-- be one.
local AT_UNITS = named({ "GUARD", "REPAIR", "RECLAIM", "CAPTURE" })
for id in pairs(REFUSED) do
	AT_UNITS[id] = true
end

-- The mark of a move that the engine or this gadget put in by itself. No player's order has it.
local INTERNAL = CMD.OPT_INTERNAL or 8
local function isInternal(options)
	return floor((options or 0) / INTERNAL) % 2 == 1
end

-- Whether a place is one that the gadget sends a unit by.
local function isOnWay(unit, x, z)
	local line = unit.inbound and unit.inbound.line
	if line and abs(line.x - x) <= 1 and abs(line.z - z) <= 1 then
		return true
	end
	for _, p in ipairs(unit.way or {}) do
		if abs(p.x - x) <= 1 and abs(p.z - z) <= 1 then
			return true
		end
	end
	return false
end

-- The order that an aircraft has now, with its place, or nil. The last value is the unit. A plane
-- that guards gets a new move from the engine every 60 frames, and there the guard counts.
local function orderOf(unitID)
	local id, options, tag, a, b, c = spGetUnitCurrentCommand(unitID)
	if id == CMD.MOVE and c and isInternal(options) and not isOnWay(units[unitID], a, c) then
		local next, _, nextTag, target, more = spGetUnitCurrentCommand(unitID, 2)
		if next == CMD.GUARD then
			id, tag, a, b, c = next, nextTag, target, more, nil
		end
	end
	local x, z, target = orderPlace(id, a, b, c)
	if not x or target == unitID or (target and not AT_UNITS[id]) then
		return nil
	end
	return id, tag, x, z, target
end

-- True while the gadget gives an order, which is then not looked at.
local giving = false
local function give(unitID, id, params, options)
	giving = true
	Spring.GiveOrderToUnit(unitID, id, params, options)
	giving = false
end

local function removeOrder(unitID, tag)
	give(unitID, CMD.REMOVE, { tag }, 0)
end

-- Puts moves in front of the order that a unit has.
local function insertMoves(unitID, way)
	for n = #way, 1, -1 do
		local p = way[n]
		-- As orders of the engine's own, so that a unit set to repeat does not take them into its
		-- round.
		give(
			unitID,
			CMD.INSERT,
			{ 0, CMD.MOVE, INTERNAL, p.x, spGetGroundHeight(p.x, p.z), p.z },
			CMD.OPT_ALT
		)
	end
end

-- Takes away the moves that `insertMoves` put in.
local function dropWay(unitID, unit)
	local way = unit.way
	unit.way = nil
	for n, order in ipairs(Spring.GetUnitCommands(unitID, #way) or {}) do
		local p, place = way[n], order.params
		if order.id ~= CMD.MOVE or not place[3] or abs(place[1] - p.x) > 1 or abs(place[3] - p.z) > 1 then
			return
		end
		removeOrder(unitID, order.tag)
	end
end

-- How long an aircraft may try to get to a place that it cannot get to before its order goes.
local STUCK_LIMIT = 300

-- Counts how long a unit has been as near to its goal as it gets.
local function waitThenDrop(unitID, unit, frame, tag, isNear)
	if unit.stuckTag ~= tag then
		unit.stuckTag, unit.stuckSince = tag, nil
	end
	if not isNear then
		return
	end
	unit.stuckSince = unit.stuckSince or frame
	if frame - unit.stuckSince >= STUCK_LIMIT then
		counts.ordersRefused = counts.ordersRefused + 1
		unit.stuckTag, unit.stuckSince = nil, nil
		removeOrder(unitID, tag)
	end
end

-- Searches are done one after another, with this many places in a frame for all of them.
local BUDGET = 40
local queue = {}

-- The last ways that were found. A group that is ordered somewhere shares one.
local RECENT = 8
-- How far apart two goals outside may be for one way out of a building.
local SAME = 1000
local recent = {}

-- The way of an earlier search that will do for this one, or nil.
local function sharedWay(s)
	for _, old in ipairs(recent) do
		if
			old.doors == s.doors
			and old.far == s.far
			and old.margin >= s.margin
			and old.leaves == s.leaves
			and (old.bx - s.bx) ^ 2 + (old.bz - s.bz) ^ 2 < SAME * SAME
		then
			local way = old.way
			-- The last one before the goal has to see the new goal too.
			local last = s.leaves and #way or #way - 1
			local first
			for n = min(6, last), 1, -1 do
				if lineFree(s.far, s.ax, s.az, way[n].x, way[n].z, s.margin) then
					first = n
					break
				end
			end
			if first and (s.leaves or lineFree(s.far, way[last].x, way[last].z, s.bx, s.bz, s.margin)) then
				local new = {}
				for n = first, last do
					new[#new + 1] = way[n]
				end
				if not s.leaves then
					new[#new + 1] = { x = s.bx, z = s.bz }
				end
				return new
			end
		end
	end
end

-- Starts a search for a unit. `found` gets its way, or false.
local function searchFor(unitID, unit, tag, search, found)
	search.unitID, search.unit, search.tag, search.found = unitID, unit, tag, found
	search.doors = doorChange
	unit.search = search
	queue[#queue + 1] = search
end

local function goOnSearching()
	local left = BUDGET
	while queue[1] and left > 0 do
		local s = queue[1]
		local way
		if s.unit.search == s and units[s.unitID] == s.unit then
			if s.doors ~= doorChange then
				-- A door has opened or shut since. Begin again.
				local again = newSearch(s.far, s.ax, s.az, s.bx, s.bz, s.margin, s.leaves)
				again.unitID, again.unit, again.tag, again.found = s.unitID, s.unit, s.tag, s.found
				again.doors = doorChange
				s.unit.search, queue[1], s = again, again, again
			end
			way = not s.started and sharedWay(s)
			if not way then
				way, left = goOn(s, left)
				if way == nil then
					return
				elseif way then
					table.insert(recent, 1, {
						doors = s.doors,
						far = s.far,
						margin = s.margin,
						leaves = s.leaves,
						bx = s.bx,
						bz = s.bz,
						way = way,
					})
					recent[RECENT + 1] = nil
				end
			end
			s.unit.search = nil
			table.remove(queue, 1)
			counts[way and "ways" or "noWay"] = counts[way and "ways" or "noWay"] + 1
			s.found(way)
		else
			table.remove(queue, 1)
		end
	end
end

-- How far a plane stays from what is closed to it on its way, in elmos.
local WIDE = EDGE + 12

-- Finds the way over open ground, where planes fly. `found` gets the corners with b last, or false.
local function goAcross(unitID, unit, tag, ax, az, bx, bz, found)
	if lineFree(planeRoom, ax, az, bx, bz, EDGE) then
		found({ { x = bx, z = bz } })
		return
	end
	searchFor(unitID, unit, tag, newSearch(planeRoom, ax, az, bx, bz, WIDE), function(way)
		found(way and corners(planeRoom, ax, az, way, WIDE))
	end)
end

local goRound
do
	local function join(way, rest)
		for _, p in ipairs(rest) do
			way[#way + 1] = p
		end
		return way
	end

	-- Finds the way from a to b by halls and doors, in small steps. With `among` it looks only in those
	-- parts first. `found` is as above.
	local goInside
	goInside = function(unitID, unit, tag, ax, az, bx, bz, among, found)
		local search = newSearch(clearance, ax, az, bx, bz, unit.margin)
		search.among = among
		searchFor(unitID, unit, tag, search, function(way)
			if not way and among then
				goInside(unitID, unit, tag, ax, az, bx, bz, nil, found)
				return
			end
			found(way and corners(clearance, ax, az, way, unit.margin))
		end)
	end

	-- Finds the way from a room at a to the place where planes fly that is nearest on the way to b.
	-- `found` gets that place too, and with `isBack` the way goes from there to a.
	local function goOutside(unitID, unit, tag, ax, az, bx, bz, isBack, found)
		if isOpen(ax, az) then
			found({}, { x = ax, z = az })
			return
		end
		searchFor(unitID, unit, tag, newSearch(clearance, ax, az, bx, bz, unit.margin, true), function(way)
			if not way then
				found(false)
				return
			end
			local out = way[#way]
			if not isBack then
				found(corners(clearance, ax, az, way, unit.margin), out)
				return
			end
			local back = {}
			for n = #way - 1, 1, -1 do
				back[#back + 1] = way[n]
			end
			back[#back + 1] = { x = ax, z = az }
			found(corners(clearance, out.x, out.z, back, unit.margin), out)
		end)
	end

	-- Finds the way from a to b for a gunship. Outside it is looked for in large steps.
	goRound = function(unitID, unit, tag, ax, az, bx, bz, found)
		local among = partsBetween(partAt(ax, az), partAt(bx, bz), unit.margin)
		local isIn = among ~= nil
		for part in pairs(among or {}) do
			isIn = isIn and not isOutside[part]
		end
		if isIn then
			goInside(unitID, unit, tag, ax, az, bx, bz, among, found)
			return
		end
		local function inSmallSteps()
			goInside(unitID, unit, tag, ax, az, bx, bz, nil, found)
		end
		goOutside(unitID, unit, tag, ax, az, bx, bz, false, function(first, a)
			if not first then
				inSmallSteps()
				return
			end
			goOutside(unitID, unit, tag, bx, bz, a.x, a.z, true, function(last, b)
				if not last then
					inSmallSteps()
					return
				end
				goAcross(unitID, unit, tag, a.x, a.z, b.x, b.z, function(middle)
					if middle then
						found(join(join(first, middle), last))
					else
						inSmallSteps()
					end
				end)
			end)
		end)
	end
end

-- Flying low ------------------------------------------------------------------

-- Sets how high an aircraft flies. The engine measures from a smooth ground of its own for most,
-- which is up to the height of the walls in a room, so that is off in one.
local function setHeight(unitID, unit, low)
	if unit.low == low or MoveCtrl.IsEnabled(unitID) then
		return
	end
	-- One that lands has a height of its own for that.
	if Spring.GetUnitMoveTypeData(unitID).aircraftState == "landing" then
		return
	end
	local def = UnitDefs[unit.def]
	local own = def.wantedHeight or LOW
	if unit.plane then
		-- As CStrafeAirMoveType has it.
		own = own * 1.5
	end
	local set = unit.plane and MoveCtrl.SetAirMoveTypeData or MoveCtrl.SetGunshipMoveTypeData
	if low then
		local _, y, _, _, middle = spGetUnitPosition(unitID, true)
		unit.lowest = max(min(own, LOW), unit.plane and 0 or (Spring.GetUnitRadius(unitID) or 0) - (middle - y) + FREE)
	end
	set(unitID, {
		wantedHeight = low and unit.lowest or own,
		useSmoothMesh = not low and def.useSmoothMesh == true,
	})
	unit.low = low
end

-- Whether an aircraft is in a room, or will be soon.
local AHEAD = 45
local function isInside(unitID, x, z)
	if kindAt(grid, x, z) == ROOF then
		return true
	end
	local vx, _, vz = spGetUnitVelocity(unitID)
	local ax, az = x + vx * AHEAD, z + vz * AHEAD
	return kindAt(grid, ax, az) == ROOF and trace(grid, x, z, ax, az, false) == nil
end

-- Where a wall stops it -------------------------------------------------------

-- The mark that the engine and games put on an aircraft that falls.
local CRASHING = 1024

local function isFalling(unitID, isSteered, vy)
	local state = Spring.GetUnitPhysicalState and Spring.GetUnitPhysicalState(unitID)
	if state and math.bit_and(state, CRASHING) ~= 0 then
		return true
	end
	return isSteered and vy < -0.5
end

-- An aircraft that falls bursts at a wall. Gives true when it did.
local function burst(unitID, unit, clear, isSteered, vx, vy, vz)
	if clear > unit.margin + sqrt(vx * vx + vz * vz) or not isFalling(unitID, isSteered, vy) then
		return false
	end
	counts.wrecksBurst = counts.wrecksBurst + 1
	Spring.DestroyUnit(unitID, false, false)
	return true
end

-- The speed that a gunship may keep, for all the walls in a list.
local function slowed(list, x, z, vx, vz, margin, far)
	local less = false
	for n = 1, #list do
		local face = list[n]
		local door = face[6]
		if not door or isShut(door) == face[7] then
			local d, fx, fz = toFace(face, x, z)
			if d < far * far then
				d = sqrt(d)
				local nx, nz = 1, 0
				if d > 0.01 then
					nx, nz = (x - fx) / d, (z - fz) / d
				end
				local into = -(vx * nx + vz * nz)
				-- One that is too close is moved away, by up to 2 elmos a frame.
				local most = d > margin and sqrt(BRAKE * (d - margin)) or max(-2, (d - margin) / 4)
				if into > most + 1e-3 then
					vx, vz, less = vx + nx * (into - most), vz + nz * (into - most), true
				end
			end
		end
	end
	return vx, vz, less
end

-- In a room it is looked at once in this many frames, so that it does not go up too far.
local CEILING = 4

-- Keeps a gunship, a transport or an air engineer off the walls.
local function holdGunship(unitID, unit, frame)
	local x, y, z = spGetUnitPosition(unitID)
	if not x then
		return
	end
	local clear = clearance(x, z)
	local inRoom = kindAt(grid, x, z) == ROOF
	if unit.x and not (Spring.GetUnitTransporter(unitID)) then
		local went = (x - unit.x) ^ 2 + (z - unit.z) ^ 2
		if went > unit.clear * unit.clear and trace(grid, unit.x, unit.z, x, z, false) and not MoveCtrl.IsEnabled(unitID) then
			-- A blast can throw it. One that went further than its speed says was moved by Lua.
			local vx, _, vz = spGetUnitVelocity(unitID)
			local most = max(unit.speed, sqrt(vx * vx + vz * vz)) * unit.frames + 32
			if went <= most * most then
				counts.airPutBack = counts.airPutBack + 1
				spSetUnitVelocity(unitID, 0, 0, 0)
				Spring.SetUnitPosition(unitID, unit.x, y, unit.z)
				return
			end
		end
	end
	unit.x, unit.z, unit.clear, unit.frames = x, z, clear, 1
	local isHigh = inRoom and y > grid.height + unit.lowest + 3
	if clear > unit.need and not isHigh then
		-- It cannot be at a wall before that.
		unit.frames = max(1, min(inRoom and CEILING or SWEEP, floor((clear - unit.need) / max(1, unit.speed))))
		unit.look = frame + unit.frames
		return
	end
	local vx, vy, vz = spGetUnitVelocity(unitID)
	local isSteered = MoveCtrl.IsEnabled(unitID)
	if burst(unitID, unit, clear, isSteered, vx, vy, vz) or isSteered or Spring.GetUnitTransporter(unitID) then
		return
	end
	local wx, wz, less = vx, vz, false
	-- What is slow enough for the nearest wall is slow enough for all.
	local again = clear <= unit.margin + (vx * vx + vz * vz) / BRAKE
	local square = squareOf(x, z)
	-- Twice, because what one wall leaves of the speed can go into the next.
	for _ = 1, 2 do
		if not again then
			break
		end
		again = false
		for n = 1, 2 do
			local list = (n == 1 and near or nearDoors)[square]
			if list then
				local isLess
				wx, wz, isLess = slowed(list, x, z, wx, wz, unit.margin, unit.need)
				again = again or isLess
			end
		end
		less = less or again
	end
	if less then
		counts.brakes = counts.brakes + 1
	end
	-- The engine lifts it over the ground of a wall that it flies at. Nothing has to go over one.
	if isHigh then
		local over = y - max(grid.height, spGetGroundHeight(x, z)) - unit.lowest
		local down = -min(2, over / 8)
		if over > 3 and vy > down then
			vy, less = down, true
		end
	end
	if less then
		spSetUnitVelocity(unitID, wx, vy, wz)
	end
end

local take

-- Turns a plane that flies by itself away from what is closed to it.
local function holdPlane(unitID, unit, frame)
	local x, _, z = spGetUnitPosition(unitID)
	if not x or Spring.GetUnitTransporter(unitID) then
		return
	end
	local room = planeRoom(x, z)
	local d = room - EDGE
	if d > unit.reach then
		unit.side = nil
		-- One that is on its way in is waited for in every frame.
		if not unit.inbound then
			unit.look = frame + max(1, min(SWEEP, floor((d - unit.reach) / max(1, unit.speed))))
		end
		return
	end
	local vx, vy, vz = spGetUnitVelocity(unitID)
	local isSteered = MoveCtrl.IsEnabled(unitID)
	if burst(unitID, unit, (clearance(x, z)), isSteered, vx, vy, vz) or isSteered then
		return
	end
	if room <= 0 then
		take(unitID, unit)
		return
	end
	local nx, nz = outward(x, z)
	local front, _, right = Spring.GetUnitVectors(unitID)
	local turn
	turn, unit.side = planeTurn(d, nx, nz, vx, vz, -right[2], right[1], right[3], unit.side)
	if turn == 0 then
		return
	end
	counts.turns = counts.turns + 1
	-- About the vertical, so that the plane keeps its bank, its climb and its speed.
	local c, s = cos(turn), sin(turn)
	vx, vz = vx * c - vz * s, vx * s + vz * c
	spSetUnitVelocity(unitID, vx, vy, vz)
	-- The nose goes to where the plane flies and not just as far as the speed turned. The engine
	-- yaws it to the goal in every frame, some planes by more than the turn here, and pulls the
	-- speed after the nose.
	local yaw = atan2(front[1] * vz - front[3] * vx, front[1] * vx + front[3] * vz)
	yaw = max(-NOSE_MOST, min(NOSE_MOST, yaw))
	c, s = cos(yaw), sin(yaw)
	Spring.SetUnitDirection(
		unitID,
		front[1] * c - front[3] * s,
		front[2],
		front[1] * s + front[3] * c,
		right[1] * c - right[3] * s,
		right[2],
		right[1] * s + right[3] * c
	)
end

-- Places to park --------------------------------------------------------------

local freePlace
do
	-- Whether a place is in front of a factory, where its next unit comes out.
	local function isBeforeFactory(x, z, half)
		for _, f in pairs(factories) do
			local ahead = (x - f.x) * f.dx + (z - f.z) * f.dz
			local aside = abs((x - f.x) * f.dz - (z - f.z) * f.dx)
			if ahead > -f.half - half and ahead < f.half + 128 and aside < f.half + half then
				return true
			end
		end
		return false
	end

	-- Whether nothing stands at a place, and no other plane is on its way to it.
	local function isEmpty(unitID, unit, x, z)
		local def = UnitDefs[unit.def]
		local half = max(unit.margin, max(def.xsize or 0, def.zsize or 0) * 4)
		local what, id = Spring.GetGroundBlocked(x - half, z - half, x + half, z + half)
		if what and not (what == "unit" and id == unitID) then
			return false
		end
		for otherID, other in pairs(holding) do
			local place = other.held.place
			if otherID ~= unitID and place then
				local apart = unit.margin + other.margin
				if (place.x - x) ^ 2 + (place.z - z) ^ 2 < apart * apart then
					return false
				end
			end
		end
		return true
	end

	local function isInDoorway(x, z, half)
		for _, face in ipairs(nearDoors[squareOf(x, z)] or {}) do
			if face[7] and toFace(face, x, z) < (half + 32) ^ 2 then
				return true
			end
		end
		return false
	end

	-- Whether what stands at a place is in the way in a hall. The narrowest room has 256, so a place
	-- between two walls that are closer than this is in a hall, and so is one that is not near the
	-- middle of something wider, as where a hall turns.
	local HALL = 224
	local ACROSS = { { 1, 0 }, { 0, 1 }, { 0.7071, 0.7071 }, { 0.7071, -0.7071 } }
	local function isBetween(x, z)
		for n = 1, 4 do
			local dx, dz = ACROSS[n][1] * HALL, ACROSS[n][2] * HALL
			local one = trace(grid, x, z, x + dx, z + dz, true) or 1
			if one < 1 and one + (trace(grid, x, z, x - dx, z - dz, true) or 1) < 1 then
				return true
			end
		end
		return false
	end
	local function isInHall(x, z)
		-- A place is often on the line where a hall begins, so look on both sides of that.
		if isBetween(x + 7, z + 5) or isBetween(x - 5, z - 7) then
			return true
		end
		local isRoom = false
		for r = 0, 3 do
			eachInRing(x, z, r, function(n)
				local clear = nodeClear(n)
				if clear > HALL / 2 then
					local nx, nz = nodePlace(n)
					isRoom = (nx - x) ^ 2 + (nz - z) ^ 2 < 2 * clear * clear and not trace(grid, x, z, nx, nz, true)
				end
				return isRoom
			end)
			if isRoom then
				return false
			end
		end
		return true
	end

	-- The nearest place to x, z where an aircraft can stand, or nil when the floor is full. It is in
	-- a hall only when x, z is in one.
	freePlace = function(unitID, unit, x, z)
		local part = partAt(x, z)
		if not part then
			return nil
		end
		local half, inHall = unit.margin, isInHall(x, z)
		local function stands(px, pz)
			return not isInDoorway(px, pz, half)
				and kindAt(grid, px, pz) ~= DROP
				and isEmpty(unitID, unit, px, pz)
				and (inHall or not isInHall(px, pz))
		end
		local fx, fz = nearestNode(x, z, half, { [part] = true }, function(px, pz)
			return not isBeforeFactory(px, pz, half) and stands(px, pz)
		end)
		if fx then
			return fx, fz
		end
		return nearestNode(x, z, half, { [part] = true }, stands)
	end
end

-- Planes that the gadget moves --------------------------------------------------

-- How fast a plane is moved, in elmos a frame, and by how much that changes in a frame.
local PACE = 6
local GAIN = 0.15
-- How many times as fast it gets on its run before it takes off.
local RUN = 2
-- How fast it slows down when it comes in, in elmos a frame.
local SLOW = 0.3
-- How fast it goes up and down, in elmos a frame.
local CLIMB = 1.5
-- How far it turns in a frame.
local YAW = rad(3)
-- It stands still while its nose points further away from its course than this.
local AWRY = rad(45)
-- Marks the planes that are ours, for a game that is loaded.
local TAG = 7516

-- Takes a plane over from the engine. Its orders stay in its queue. `held` has:
--   state         "parked"   on the floor
--                 "moves"    along `way`
--                 "glides"   through `glide`, from its flight to the start of `way`
--                 "settles"  goes down to the floor
--                 "touches"  the engine has it for a frame, to land it
--                 "waits"    in the air, for a way or for a place to park
--   way           the corners it still has to pass
--   tag           the order that it is on its way for
--   leaves        whether it is let go at the end of its way
--   place         where it is or will be parked
--   speed         how fast it moves
--   fx, fy, fz    its nose
--   lean          how far its right side is up
--   vx, vy, vz    the speed that the gadget gave it in the last frame
--   mayMove       true when it stands where it cannot stay, as in a factory
take = function(unitID, unit)
	local vx, vy, vz = spGetUnitVelocity(unitID)
	local front, _, right = Spring.GetUnitVectors(unitID)
	local x, y, z = spGetUnitPosition(unitID)
	local state = Spring.GetUnitMoveTypeData(unitID).aircraftState
	MoveCtrl.Enable(unitID)
	MoveCtrl.SetTag(unitID, TAG)
	-- In the air it is in nobody's way.
	MoveCtrl.SetNoBlocking(unitID, true)
	MoveCtrl.SetVelocity(unitID, vx, vy, vz)
	local isDown = y - spGetGroundHeight(x, z) < 1
	unit.held = {
		state = isDown and "parked" or "waits",
		landed = state == "landed",
		speed = sqrt(vx * vx + vz * vz),
		fx = front[1],
		fy = front[2],
		fz = front[3],
		lean = right[2],
		vx = vx,
		vy = vy,
		vz = vz,
	}
	if isDown then
		unit.held.vx, unit.held.vy, unit.held.vz, unit.held.speed = 0, 0, 0, 0
		unit.held.place = { x = x, z = z }
		MoveCtrl.SetVelocity(unitID, 0, 0, 0)
		MoveCtrl.SetNoBlocking(unitID, false)
	end
	unit.side, unit.search = nil, nil
	if unit.way then
		dropWay(unitID, unit)
	end
	unit.held.again = true
	holding[unitID] = unit
	counts.planesTaken = counts.planesTaken + 1
	return unit.held
end

-- Gives a plane back to the engine. With a place it takes off for it.
local function letGo(unitID, unit, x, z)
	local held = unit.held
	unit.held, holding[unitID], unit.look = nil, nil, 0
	unit.search = nil
	MoveCtrl.Disable(unitID)
	if x then
		spSetUnitVelocity(unitID, held.vx, 0, held.vz)
		-- The engine would get to its order within 15 frames, and let it fall until then.
		Spring.SetUnitMoveGoal(unitID, x, spGetGroundHeight(x, z), z)
	end
end

-- The height that a plane is moved at.
local function moveHeight(x, z)
	local y = spGetGroundHeight(x, z)
	if kindAt(grid, x, z) == DROP then
		y = max(y, grid.height)
	end
	return max(y, 0) + LOW
end

local function setSpeed(unitID, held, vx, vy, vz)
	held.vx, held.vy, held.vz = vx, vy, vz
	MoveCtrl.SetVelocity(unitID, vx, vy, vz)
end

-- Turns the nose to a course by up to YAW, and gives how far it is still off.
local function turnNose(unitID, held, ux, uz)
	local fx, fz = held.fx, held.fz
	local long = sqrt(fx * fx + fz * fz)
	fx, fz = fx / long, fz / long
	local off = atan2(fx * uz - fz * ux, fx * ux + fz * uz)
	local turn = max(-YAW, min(YAW, off))
	if abs(off) < 1e-3 and abs(held.fy) < 1e-3 and abs(held.lean) < 1e-3 then
		return 0
	end
	local c, s = cos(turn), sin(turn)
	held.fx, held.fz = fx * c - fz * s, fx * s + fz * c
	-- What it had of a climb and a bank goes away on the way.
	held.fy, held.lean = held.fy * 0.93, held.lean * 0.93
	-- The engine stops with an error when the right side is not at right angles to the nose.
	fx, fz = held.fx, held.fz
	local rise = sqrt(1 + held.fy * held.fy)
	local up = max(-1, min(1, held.lean * rise))
	local flat, tilt = sqrt(1 - up * up), up * held.fy / rise
	Spring.SetUnitDirection(unitID, fx, held.fy, fz, -fz * flat - fx * tilt, up / rise, fx * flat - fz * tilt)
	return abs(off - turn)
end

local function setWay(unitID, unit, way)
	local held = unit.held
	held.way = way
	if held.state ~= "glides" then
		held.state = "moves"
	end
	MoveCtrl.SetNoBlocking(unitID, true)
end

-- Goes along the way of a plane.
local function moveOn(unitID, unit, x, y, z)
	local held = unit.held
	local way = held.way
	local p = way[1]
	while p and (p.x - x) ^ 2 + (p.z - z) ^ 2 < 0.25 do
		table.remove(way, 1)
		p = way[1]
	end
	local top = moveHeight(x, z)
	-- Out of the last door it takes a run, so that it does not stop to take off.
	local isOut = held.leaves and not way[2] and kindAt(grid, x, z) ~= ROOF
	if isOut then
		top = top + LOW / 2
	end
	local vy = max(-CLIMB, min(CLIMB, top - y))
	if not p and held.leaves then
		-- It goes on as fast until the engine has it, in the next frame.
		held.arrived, held.again, held.way = true, true, nil
		return
	end
	if not p then
		setSpeed(unitID, held, 0, 0, 0)
		held.speed, held.way = 0, nil
		held.arrived = true
		held.again = true
		return
	end
	local dx, dz = p.x - x, p.z - z
	local long = sqrt(dx * dx + dz * dz)
	dx, dz = dx / long, dz / long
	-- It goes up first.
	local off = y < top - LOW / 2 and AWRY or turnNose(unitID, held, dx, dz)
	local want = PACE * (isOut and RUN or 1) * max(0, 1 - off / AWRY)
	if not way[2] and not held.leaves then
		want = min(want, 0.3 + long * 0.05)
	end
	if held.speed < want then
		held.speed = min(want, held.speed + GAIN * (isOut and RUN or 1))
	else
		held.speed = max(want, held.speed - SLOW)
	end
	local go = min(held.speed, long)
	if held.leaves and not way[2] and long <= held.speed then
		-- It flies on from here, so its last step is a whole one. The engine gets the speed of that.
		go = held.speed
		way[1] = nil
	end
	-- No step goes through a door that has just shut.
	if trace(grid, x, z, x + dx * (go + 1), z + dz * (go + 1), false, kindAt(grid, x, z) == SOLID) then
		held.speed, go = 0, 0
		held.again, held.tag = true, nil
	end
	setSpeed(unitID, held, dx * go, vy, dz * go)
end

-- Brings a plane from its flight to the start of its way: slower, lower, and with its nose to
-- the door.
local GLIDE_LONGEST = 600
local function glideOn(unitID, unit, x, y, z)
	local held = unit.held
	local glide = held.glide
	local p = glide[1]
	local dx, dz = p.x - x, p.z - z
	local long = sqrt(dx * dx + dz * dz)
	if glide[2] and long < 96 then
		table.remove(glide, 1)
		p = glide[1]
		dx, dz = p.x - x, p.z - z
		long = sqrt(dx * dx + dz * dz)
	end
	held.glides = (held.glides or 0) + 1
	if (not glide[2] and long < max(8, held.speed * 1.5)) or held.speed <= PACE or held.glides > GLIDE_LONGEST then
		held.state, held.glide = "moves", nil
		-- From where it is now, and not from where it should be.
		table.insert(held.way, 1, { x = p.x, z = p.z })
		moveOn(unitID, unit, x, y, z)
		return
	end
	local off = turnNose(unitID, held, dx / long, dz / long)
	-- No faster than the circle to that place allows, and slower towards the door.
	local want = off < 0.01 and huge or YAW * long / (2 * sin(min(off, rad(90))))
	if not glide[2] then
		want = min(want, sqrt(PACE * PACE + 2 * SLOW * long))
	end
	held.speed = max(PACE, min(held.speed, max(held.speed - SLOW, want)))
	local flat = sqrt(held.fx * held.fx + held.fz * held.fz)
	local vx, vz = held.fx / flat * held.speed, held.fz / flat * held.speed
	if (clearance(x + vx, z + vz)) < unit.margin or trace(grid, x, z, x + vx, z + vz, false) then
		-- It is too close to a wall to fly on. From here it turns on the spot.
		held.speed = 0
		vx, vz = 0, 0
	end
	local vy = (moveHeight(x, z) - y) * min(1, held.speed / max(1, long))
	setSpeed(unitID, held, vx, max(-3, min(3, vy)), vz)
end

-- Lets the engine land a plane that was taken in the air, so that it counts as landed. The
-- engine does that in the frame after it gets the order, at a place that is right under it.
local TOUCH_LONGEST = 10
local function touchDown(unitID, unit, x, z)
	local held = unit.held
	held.touches = (held.touches or 0) + 1
	if held.touches == 1 then
		MoveCtrl.Disable(unitID)
		spSetUnitVelocity(unitID, 0, 0, 0)
		Spring.SetUnitLandGoal(unitID, x, spGetGroundHeight(x, z), z, 16)
		return
	end
	local isDown = Spring.GetUnitMoveTypeData(unitID).aircraftState == "landed"
	if not isDown and held.touches < TOUCH_LONGEST then
		return
	end
	held.touches, held.landed = nil, isDown
	MoveCtrl.Enable(unitID)
	MoveCtrl.SetTag(unitID, TAG)
	MoveCtrl.SetNoBlocking(unitID, false)
	setSpeed(unitID, held, 0, 0, 0)
	if not isDown then
		-- An order came in that frame, and it has begun to take off.
		held.state = "waits"
		MoveCtrl.SetNoBlocking(unitID, true)
		return
	end
	held.state = "parked"
	counts.planesParked = counts.planesParked + 1
end

local plan

-- Gives a plane up that other Lua moves. It stays under MoveCtrl, because what lets it fall needs
-- that, and is watched.
local function giveUp(unitID, unit)
	unit.held, holding[unitID], unit.search = nil, nil, nil
	lost[unitID] = { same = 0 }
end

-- After this many frames with one speed nobody moves a plane any more. One that falls gets faster.
local SAME_SPEED = 15

-- Takes back a plane that is still ours and that nobody moves, or lets it go where planes fly.
local function findLost(unitID, seen)
	local unit = units[unitID]
	if not MoveCtrl.IsEnabled(unitID) or MoveCtrl.GetTag(unitID) ~= TAG then
		lost[unitID] = nil
		return
	end
	local vx, vy, vz = spGetUnitVelocity(unitID)
	local isSame = seen.vx and abs(vx - seen.vx) + abs(vy - seen.vy) + abs(vz - seen.vz) < 0.01
	seen.same = isSame and seen.same + 1 or 0
	seen.vx, seen.vy, seen.vz = vx, vy, vz
	if seen.same < SAME_SPEED or Spring.GetUnitTransporter(unitID) then
		return
	end
	lost[unitID] = nil
	take(unitID, unit)
	local x, _, z = spGetUnitPosition(unitID)
	if isOpen(x, z) then
		local _, _, gx, gz = orderOf(unitID)
		letGo(unitID, unit, gx, gz)
	end
end

-- Moves a plane by a frame.
local function carry(unitID, unit, frame)
	local held = unit.held
	local x, y, z = spGetUnitPosition(unitID)
	if not x then
		return
	end
	if held.state == "touches" then
		touchDown(unitID, unit, x, z)
		return
	end
	if Spring.GetUnitTransporter(unitID) then
		if not held.isCarried then
			held.isCarried = true
			setSpeed(unitID, held, 0, 0, 0)
		end
		return
	elseif held.isCarried then
		-- It was put down somewhere else, so nothing that it was about to do holds any more.
		local isDown = y - spGetGroundHeight(x, z) < 1
		unit.search = nil
		held.isCarried, held.way, held.glide, held.tag, held.aside, held.arrived = nil, nil, nil, nil, nil, nil
		held.state, held.speed, held.leaves, held.again = isDown and "parked" or "waits", 0, false, true
		held.place = { x = x, z = z }
		setSpeed(unitID, held, 0, 0, 0)
	end
	if held.state ~= "parked" or held.again then
		-- Blasts do not move it, so another speed than ours means that other Lua has it now, as
		-- when it is shot down.
		local vx, vy, vz = spGetUnitVelocity(unitID)
		if abs(vx - held.vx) + abs(vy - held.vy) + abs(vz - held.vz) <= 0.1 then
			held.isStrange = nil
		elseif held.isStrange then
			giveUp(unitID, unit)
			return
		else
			-- Once can be a push. It goes on as before, from where it is now.
			held.isStrange = true
			setSpeed(unitID, held, held.vx, held.vy, held.vz)
			if held.state == "parked" then
				held.state = "waits"
				MoveCtrl.SetNoBlocking(unitID, true)
			end
			return
		end
	end
	if held.doors ~= doorChange then
		-- A door opened or shut. Its way may be shut, or it may stand in the doorway.
		held.doors = doorChange
		local first = held.way and held.way[1]
		if
			(clearance(x, z)) < unit.margin - 1
			or (first and held.state == "moves" and not lineFree(clearance, x, z, first.x, first.z, unit.margin - 1))
		then
			held.again, held.tag, held.way, held.aside = true, nil, nil, nil
			if held.state ~= "parked" then
				held.state = "waits"
			end
		end
	end
	if held.again then
		plan(unitID, unit, frame)
		held = unit.held
		if not held then
			return
		end
	end
	if held.state == "moves" then
		if select(2, Spring.GetUnitIsStunned(unitID)) then
			held.speed = 0
			setSpeed(unitID, held, 0, 0, 0)
			return
		end
		moveOn(unitID, unit, x, y, z)
	elseif held.state == "glides" then
		glideOn(unitID, unit, x, y, z)
	elseif held.state == "waits" then
		held.speed = max(0, held.speed - SLOW)
		local flat = sqrt(held.fx * held.fx + held.fz * held.fz)
		local vx, vz = held.fx / flat * held.speed, held.fz / flat * held.speed
		if held.speed == 0 or (clearance(x + vx, z + vz)) < unit.margin or trace(grid, x, z, x + vx, z + vz, false) then
			held.speed, vx, vz = 0, 0, 0
		end
		setSpeed(unitID, held, vx, max(-CLIMB, min(CLIMB, moveHeight(x, z) - y)), vz)
		turnNose(unitID, held, held.fx / flat, held.fz / flat)
	elseif held.state == "settles" then
		local down = y - max(0, spGetGroundHeight(x, z))
		setSpeed(unitID, held, 0, -min(CLIMB, down), 0)
		if down <= 0.01 then
			if held.landed then
				held.state = "parked"
				MoveCtrl.SetNoBlocking(unitID, false)
				counts.planesParked = counts.planesParked + 1
			else
				held.state = "touches"
			end
		end
	end
end

-- How long a plane waits before it looks again for a free place on a full floor.
local FULL = 150
-- The last place that was free, by the part of the map.
local lastPlace = {}
-- The parts where a plane has found no place, with until when that counts and for which width.
local fullParts = {}
-- The last frame in which one looked. To look at a full floor is slow, so one does in a frame.
local lookedIn = -1

-- Looks for a place to park near x, z and goes there.
local function park(unitID, unit, frame, x, z)
	local held = unit.held
	if held.fullUntil and frame < held.fullUntil then
		return
	end
	local part = partAt(x, z)
	local full = fullParts[part or 0]
	local px, pz
	if not (full and frame < full.till and unit.margin >= full.margin) then
		if lookedIn == frame then
			held.again = true
			return
		end
		lookedIn = frame
		px, pz = freePlace(unitID, unit, x, z)
		fullParts[part or 0] = not px and { till = frame + FULL, margin = unit.margin } or nil
	end
	held.isFull = not px
	if px then
		lastPlace[part or 0] = { x = px, z = pz }
		held.place = { x = px, z = pz }
	else
		-- It stays in the air over the place that was free last.
		held.fullUntil = frame + FULL
		held.place = nil
		local last = lastPlace[part or 0]
		if not last then
			return
		end
		px, pz = last.x, last.z
	end
	held.mayMove, held.leaves, held.tag = nil, false, nil
	if (px - x) ^ 2 + (pz - z) ^ 2 < 1 then
		held.state = held.isFull and "waits" or "settles"
		return
	end
	if lineFree(clearance, x, z, px, pz, unit.margin) then
		setWay(unitID, unit, { { x = px, z = pz } })
		return
	end
	searchFor(unitID, unit, nil, newSearch(clearance, x, z, px, pz, unit.margin), function(way)
		if way and unit.held == held then
			setWay(unitID, unit, corners(clearance, x, z, way, unit.margin))
		else
			held.fullUntil = frame + FULL
			held.place = nil
		end
	end)
end

-- Takes the order away that a plane has carried out. The engine cannot see that, because it
-- does not move the plane. An order to patrol goes to the end of the queue, as the engine does.
local function finishOrder(unitID, tag)
	local id, _, now, a, b, c = spGetUnitCurrentCommand(unitID)
	if now ~= tag then
		return
	end
	local states = Spring.GetUnitStates(unitID)
	local again = (id == CMD.PATROL or (states and states["repeat"])) and spGetUnitCurrentCommand(unitID, 2)
	removeOrder(unitID, tag)
	if again and c then
		give(unitID, id, { a, b, c }, CMD.OPT_SHIFT or 32)
	end
end

-- Looks for the way of a plane to its goal at px, pz. With `leaves` that is only as far as the
-- outside, and with `among` it looks in those parts first.
local lookForWay
lookForWay = function(unitID, unit, tag, x, z, px, pz, leaves, among)
	local held = unit.held
	local search = newSearch(clearance, x, z, px, pz, unit.margin, leaves)
	search.among = among
	searchFor(unitID, unit, tag, search, function(way)
		if unit.held ~= held then
			return
		elseif not way then
			if among then
				lookForWay(unitID, unit, tag, x, z, px, pz, leaves, nil)
			else
				held.tag, held.noWayTag, held.noWay = nil, tag, Spring.GetGameFrame() + FULL
				held.again = true
			end
			return
		end
		held.leaves = leaves
		local part = {}
		for n, p in ipairs(way) do
			part[n] = p
			if isOpen(p.x, p.z) then
				-- From here it flies.
				held.leaves, held.place = true, nil
				break
			end
		end
		setWay(unitID, unit, corners(clearance, x, z, part, unit.margin))
	end)
end

-- Sends a plane that is held on its way to the place of an order. Gives false when it cannot get
-- there, and takes the order away after a while.
local function setOut(unitID, unit, frame, tag, x, z, gx, gz)
	local held, margin = unit.held, unit.margin
	if held.noWayTag ~= tag or frame >= held.noWay then
		held.noWayTag = nil
		local leaves = isOpen(gx, gz)
		local px, pz = gx, gz
		if not leaves then
			px, pz = placeFree(gx, gz, margin)
		end
		local from, to = partAt(x, z), px and partAt(px, pz)
		local among = parts.planeWays and partsBetween(from, to, margin)
		if among then
			-- To another building it flies, and comes in there.
			for part in pairs(among) do
				leaves = leaves or (from ~= to and isOutside[part] == true)
			end
			held.place = nil
			if not leaves then
				-- It parks at the end of its way, so that has to be a place where it can.
				local fx, fz = freePlace(unitID, unit, px, pz)
				if fx and planeRoom(px, pz) <= 0 then
					px, pz = fx, fz
					held.place = { x = fx, z = fz }
				end
			end
			held.tag = tag
			lookForWay(unitID, unit, tag, x, z, px, pz, leaves, not leaves and among or nil)
			-- It goes on with what it does until the way is there. One on its way elsewhere stops.
			if held.state == "moves" then
				held.state, held.way = "waits", nil
			end
			return true
		end
		held.noWayTag, held.noWay = tag, frame + FULL
	end
	waitThenDrop(unitID, unit, frame, tag, true)
	return false
end

-- How far a unit goes before a plane that guards it follows, in elmos.
local FOLLOW = 300

-- Decides what a plane that the gadget holds does next.
plan = function(unitID, unit, frame)
	local held = unit.held
	held.again = nil
	if held.state == "touches" or held.state == "glides" then
		return
	end
	local x, _, z = spGetUnitPosition(unitID)
	local margin = unit.margin
	if held.arrived then
		held.arrived = nil
		if held.leaves then
			local _, _, gx, gz = orderOf(unitID)
			counts.planesOut = counts.planesOut + 1
			letGo(unitID, unit, gx or x + held.fx * 400, gz or z + held.fz * 400)
			return
		end
		if held.tag then
			local id, tag, gx, gz = orderOf(unitID)
			if tag == held.tag and not PLACES[id] then
				-- An order about a unit goes on for as long as the unit lives.
				held.stays = { tag = tag, x = gx, z = gz }
			else
				finishOrder(unitID, held.tag)
			end
			held.tag = nil
			held.state = "waits"
		elseif held.aside then
			held.state = "waits"
		else
			held.state = held.isFull and "waits" or "settles"
			return
		end
		held.aside = nil
	end
	if held.aside then
		return
	end
	if (clearance(x, z)) < margin - 1 then
		-- A door shut on it, or it was made beside a wall.
		local px, pz = placeFree(x, z, margin)
		if px then
			held.aside, held.place, held.tag, held.leaves = true, nil, nil, false
			unit.search = nil
			setWay(unitID, unit, { { x = px, z = pz } })
			return
		end
	end
	local id, tag, gx, gz = orderOf(unitID)
	if id and ATTACKS[id] and kindAt(grid, gx, gz) == ROOF then
		counts.ordersRefused = counts.ordersRefused + 1
		removeOrder(unitID, tag)
		held.again = true
		return
	end
	-- One beside the unit that its order is about stays there until the unit is further away.
	local stays = held.stays
	if stays and (stays.tag ~= tag or (gx - stays.x) ^ 2 + (gz - stays.z) ^ 2 > FOLLOW * FOLLOW) then
		stays, held.stays = nil, nil
	end
	if id and not stays and (held.tag == tag or setOut(unitID, unit, frame, tag, x, z, gx, gz)) then
		return
	end
	-- Nothing to do, or nothing that it can do.
	if held.tag then
		-- Its order is gone.
		held.tag, held.leaves, held.way, held.place = nil, false, nil, nil
		unit.search = nil
		held.state = "waits"
	end
	if held.state == "parked" and not held.mayMove then
		return
	end
	if held.state == "settles" or (held.state == "moves" and held.way) or unit.search then
		return
	end
	park(unitID, unit, frame, x, z)
end

-- A plane that comes in ---------------------------------------------------------

-- A plane turns by YAW a frame when it comes in, so it needs a circle of this times its speed.
local CIRCLE = 1 / YAW
-- Which ways it may come from, away from straight in front of the door. From the side it comes only
-- when nothing else is free, because it then flies along the wall and turns on the spot.
local ANGLES = { { 0, rad(30), rad(-30) }, { rad(60), rad(-60) } }

-- Sends a plane that has an order into a room to a place in front of the door. `back` is the way
-- from its goal to the outside. Keeps in `inbound` how it goes on: `line`, that place, `door`, the
-- first place where planes fly, and `way` from there. Gives false when it cannot come in there.
local function comeIn(unitID, unit, tag, back, goalX, goalZ, fromX, fromZ)
	local door = back[#back]
	-- A way that another plane found can begin right at the door.
	local inside = back[2] and back[max(1, #back - 3)] or { x = goalX, z = goalZ }
	local nx, nz = door.x - inside.x, door.z - inside.z
	local long = sqrt(nx * nx + nz * nz)
	nx, nz = nx / long, nz / long
	local far = unit.speed * CIRCLE
	-- The one on the side that it comes from.
	local best, line = huge, nil
	for _, angles in ipairs(ANGLES) do
		for _, a in ipairs(line and {} or angles) do
			local c, s = cos(a), sin(a)
			local x, z = door.x + (nx * c - nz * s) * far, door.z + (nx * s + nz * c) * far
			local d = (x - fromX) ^ 2 + (z - fromZ) ^ 2
			if
				d < best
				and onMap(x, z)
				and planeRoom(x, z) >= LET_GO
				and lineFree(planeRoom, x, z, door.x, door.z, EDGE)
			then
				best, line = d, { x = x, z = z }
			end
		end
	end
	if not line then
		return false
	end
	local rest = {}
	for n = #back - 1, 1, -1 do
		rest[#rest + 1] = back[n]
	end
	rest[#rest + 1] = { x = goalX, z = goalZ }
	unit.inbound = {
		tag = tag,
		line = line,
		door = door,
		way = corners(clearance, door.x, door.z, rest, unit.margin),
	}
	insertMoves(unitID, { line })
	return true
end

-- Takes a plane that is within two circles of the place in front of the door. One with a wide
-- turn would else fly round that place without ever getting there.
local function catch(unitID, unit)
	local inbound = unit.inbound
	local x, _, z = spGetUnitPosition(unitID)
	local line = inbound.line
	if not x or MoveCtrl.IsEnabled(unitID) then
		return
	end
	local far = sqrt((x - line.x) ^ 2 + (z - line.z) ^ 2) / (unit.speed * CIRCLE)
	local _, options, now = spGetUnitCurrentCommand(unitID)
	local isLast = now == inbound.tag
	-- Not while it does something else that a player put in front.
	if not isLast and not (now and isInternal(options) and far < 2 and lineFree(planeRoom, x, z, line.x, line.z, EDGE)) then
		return
	end
	-- The moves in front of its order have done their work.
	local before, isThere = {}, false
	for _, order in ipairs(Spring.GetUnitCommands(unitID, 20) or {}) do
		if order.tag == inbound.tag then
			isThere = true
			break
		elseif not isInternal(type(order.options) == "table" and order.options.coded or order.options) then
			return
		end
		before[#before + 1] = order.tag
	end
	unit.inbound, unit.way = nil, nil
	-- Without its order it stays outside. From far away it has to come to the door again.
	if not isThere or far > 4 or not parts.planeWays then
		return
	end
	for _, tag in ipairs(before) do
		removeOrder(unitID, tag)
	end
	local held = take(unitID, unit)
	held.again, held.doors = nil, doorChange
	held.state, held.glide = "glides", { line, inbound.door }
	held.way, held.tag, held.leaves = inbound.way, inbound.tag, false
	local last = inbound.way[#inbound.way]
	held.place = { x = last.x, z = last.z }
	counts.planesIn = counts.planesIn + 1
end

-- The orders of aircraft that fly by themselves --------------------------------

-- Takes the order for a corner away when what comes after it can be reached in a straight line.
-- A plane with a wide turn would else fly past the corner and come round for it again. Gives
-- true when it is still on its way.
local function followWay(unitID, unit, far, margin, x, z, tag, gx, gz)
	local way = unit.way
	while way[1] and (abs(way[1].x - gx) > 1 or abs(way[1].z - gz) > 1) do
		-- The engine is done with it, or somebody gave another order.
		table.remove(way, 1)
	end
	local first = way[1]
	if not first then
		unit.way = nil
		return false
	end
	local next = way[2] or way.goal
	if lineFree(far, x, z, next.x, next.z, margin) then
		table.remove(way, 1)
		if #way == 0 then
			unit.way = nil
		end
		removeOrder(unitID, tag)
		return true
	end
	if not lineFree(far, x, z, first.x, first.z, margin - 1) and (far(x, z)) >= margin then
		-- A door has shut, or it was pushed off its way.
		dropWay(unitID, unit)
		unit.look = 0
	end
	return true
end

-- A gunship that is this close to where it goes, in elmos, is there.
local NEAR = 160

-- Sends a gunship by the doors when a wall is on the straight line to its goal.
local function sweepGunship(unitID, unit, frame, x, z)
	local id, tag, gx, gz = orderOf(unitID)
	if not id then
		unit.way, unit.search, unit.stuckTag = nil, nil, nil
		return
	end
	local margin = unit.margin
	if unit.way and followWay(unitID, unit, clearance, margin, x, z, tag, gx, gz) then
		return
	end
	if unit.search then
		if unit.search.tag == tag then
			return
		end
		unit.search = nil
	end
	local px, pz = placeFree(gx, gz, margin)
	local isWall = kindAt(grid, gx, gz) == SOLID
	if px and not isWall and lineFree(clearance, x, z, px, pz, margin) then
		unit.stuckTag = nil
		return
	end
	local part = partAt(x, z)
	if not part then
		return
	end
	local isShort = false
	local reach = partsFrom(part, margin)
	if not px or isWall or not reach[partAt(px, pz) or 0] or (unit.noWayTag == tag and frame < unit.noWay) then
		if REFUSED[id] then
			counts.ordersRefused = counts.ordersRefused + 1
			removeOrder(unitID, tag)
			return
		end
		-- As near as it gets, and then the order goes.
		px, pz = nearestNode(gx, gz, margin, reach)
		local _, _, _, speed = spGetUnitVelocity(unitID)
		local isNear = not px or (px - x) ^ 2 + (pz - z) ^ 2 < NEAR * NEAR or (speed or 0) < 1
		waitThenDrop(unitID, unit, frame, tag, isNear)
		if not px or unit.nearTag == tag or lineFree(clearance, x, z, px, pz, margin) then
			return
		end
		unit.nearTag, isShort = tag, true
	end
	goRound(unitID, unit, tag, x, z, px, pz, function(way)
		if not way then
			unit.noWayTag, unit.noWay = tag, frame + FULL
			return
		end
		local _, now = orderOf(unitID)
		if now ~= tag then
			return
		end
		if not isShort then
			-- Its own order goes to the goal.
			way[#way] = nil
		end
		if #way > 0 then
			insertMoves(unitID, way)
			way.goal = { x = px, z = pz }
			unit.way = way
		end
	end)
end

local bombingRun
do
	-- A bomber flies over its target. When that is close to the edge it has to come along the edge,
	-- so send it to one side first. After three runs without a shot the order goes.
	local ASIDE = 800
	local RUNS = 3

	bombingRun = function(unitID, unit, frame, x, z, tag, gx, gz)
		local far = planeRoom(gx, gz)
		-- How close its own turn takes it to its target. When that is more room than there is, it
		-- turns away before its bombs fall.
		if far <= 0 or far - EDGE >= TURN * unit.speed then
			unit.run = nil
			return
		end
		local run = unit.run
		if not run or run.tag ~= tag then
			run = { tag = tag, count = 0 }
			unit.run = run
		end
		local distance = sqrt((gx - x) ^ 2 + (gz - z) ^ 2)
		if run.flying then
			if unit.shotAt and unit.shotAt >= run.flying then
				run.count = 0
				run.flying = nil
			elseif distance < run.nearest then
				run.nearest = distance
				return
			elseif distance < run.nearest + 200 then
				return
			else
				-- Past it without a shot.
				run.flying = nil
			end
		end
		if run.count >= RUNS then
			unit.run = nil
			counts.ordersRefused = counts.ordersRefused + 1
			removeOrder(unitID, tag)
			return
		end
		run.count = run.count + 1
		local nx, nz = outward(gx, gz)
		-- Along the edge, on the side that the plane is on, or the other if it is not free.
		local ax, az = -nz, nx
		if (x - gx) * ax + (z - gz) * az < 0 then
			ax, az = -ax, -az
		end
		for side = 1, -1, -2 do
			local px, pz = gx + ax * ASIDE * side, gz + az * ASIDE * side
			if onMap(px, pz) and lineFree(planeRoom, px, pz, gx, gz, EDGE / 2) then
				run.flying, run.nearest = frame, huge
				insertMoves(unitID, { { x = px, z = pz } })
				return
			end
		end
		run.flying, run.nearest = frame, huge
	end
end

-- Sends a plane that flies round the buildings, or to a door when it is ordered into one.
local function sweepPlane(unitID, unit, frame, x, z)
	local id, tag, gx, gz = orderOf(unitID)
	if not id then
		unit.way, unit.search, unit.inbound, unit.stuckTag = nil, nil, nil, nil
		return
	end
	if ATTACKS[id] and kindAt(grid, gx, gz) == ROOF and planeRoom(gx, gz) <= 0 then
		counts.ordersRefused = counts.ordersRefused + 1
		removeOrder(unitID, tag)
		return
	end
	if unit.way and followWay(unitID, unit, planeRoom, WIDE, x, z, tag, gx, gz) then
		return
	end
	if unit.search then
		if unit.search.tag == tag then
			return
		end
		unit.search = nil
	end
	if unit.bomber and id == CMD.ATTACK then
		bombingRun(unitID, unit, frame, x, z, tag, gx, gz)
		local _, now = orderOf(unitID)
		if now ~= tag then
			return
		end
	end
	if planeRoom(gx, gz) <= 0 then
		-- Its goal is where no plane flies.
		if (PLACES[id] or id == CMD.GUARD) and unit.noWayTag ~= tag and parts.planeWays then
			local margin = unit.margin
			local px, pz = placeFree(gx, gz, margin)
			local part = partAt(x, z)
			if px and part and partsFrom(part, margin)[partAt(px, pz) or 0] then
				local fx, fz = freePlace(unitID, unit, px, pz)
				if fx then
					-- From its goal to the outside. The rest of the way it flies.
					searchFor(unitID, unit, tag, newSearch(clearance, fx, fz, x, z, margin, true), function(back)
						local _, now = orderOf(unitID)
						if now == tag and not (back and comeIn(unitID, unit, tag, back, fx, fz, x, z)) then
							unit.noWayTag = tag
						end
					end)
					return
				end
			end
			unit.noWayTag = tag
		end
		gx, gz = placeOutside(gx, gz, LET_GO)
		-- A plane cannot stop beside it, so within two of its turns it is there.
		local isNear = gx and (gx - x) ^ 2 + (gz - z) ^ 2 < (2 * TURN * unit.speed) ^ 2
		waitThenDrop(unitID, unit, frame, tag, isNear)
	else
		gx, gz = placeOutside(gx, gz, LET_GO)
	end
	if not gx or lineFree(planeRoom, x, z, gx, gz, EDGE) or (unit.roundAgain and frame < unit.roundAgain) then
		return
	end
	goAcross(unitID, unit, tag, x, z, gx, gz, function(way)
		local _, now = orderOf(unitID)
		if not way then
			unit.roundAgain = frame + FULL
		elseif now == tag then
			way[#way] = nil
			if #way > 0 then
				insertMoves(unitID, way)
				way.goal = { x = gx, z = gz }
				unit.way = way
			end
		end
	end)
end

do
	-- What an order becomes for an aircraft: true when it stays, false when it goes, and else the
	-- place that it gets.
	local function orderFor(unitID, unit, id, a, b, c)
		if REFUSED[id] then
			local x, z = orderPlace(id, a, b, c)
			if not x then
				return true
			end
			if unit.plane then
				return not (ATTACKS[id] and kindAt(grid, x, z) == ROOF and planeRoom(x, z) <= 0)
			end
			local ux, _, uz = spGetUnitPosition(unitID)
			local px, pz = placeFree(x, z, unit.margin)
			local part = partAt(ux, uz)
			if not part then
				return true
			end
			return px ~= nil and partsFrom(part, unit.margin)[partAt(px, pz) or 0] == true
		elseif PLACES[id] and c then
			local x, z
			if unit.plane and planeRoom(a, c) > 0 then
				if planeRoom(a, c) >= LET_GO then
					return true
				end
				x, z = placeOutside(a, c, LET_GO + 16)
			else
				x, z = placeFree(a, c, unit.margin)
				if x == a and z == c then
					return true
				end
			end
			if not x then
				return false
			end
			return nil, x, z
		end
		return true
	end

	-- How close two orders are for the engine to take the second as taking back the first.
	local CANCEL = 17

	local function hasShift(options)
		if type(options) == "table" then
			return options.shift == true
		end
		return floor((options or 0) / 32) % 2 == 1
	end

	function gadget:AllowCommand(unitID, _, _, cmdID, params, options)
		local unit = units[unitID]
		if not unit or giving or not parts.air then
			return true
		end
		-- An order that is put between others carries the order itself after its place and its
		-- options.
		local skip, id = 0, cmdID
		if cmdID == CMD.INSERT then
			skip, id = 3, params[2]
		end
		local stays, x, z = orderFor(unitID, unit, id, params[skip + 1], params[skip + 2], params[skip + 3])
		if stays == true then
			return true
		elseif stays == false then
			counts.ordersRefused = counts.ordersRefused + 1
			return false
		end
		counts.ordersMoved = counts.ordersMoved + 1
		-- The engine takes a second order at one place for a wish to take the first back. Two places
		-- behind a wall can become one, and then the order that is there will do.
		if cmdID ~= CMD.INSERT and hasShift(options) then
			for _, order in ipairs(Spring.GetUnitCommands(unitID, -1) or {}) do
				local place = order.params
				if order.id == id and place[3] and (place[1] - x) ^ 2 + (place[3] - z) ^ 2 < CANCEL * CANCEL then
					return false
				end
			end
		end
		local moved = {}
		for n = 1, #params do
			moved[n] = params[n]
		end
		moved[skip + 1], moved[skip + 2], moved[skip + 3] = x, spGetGroundHeight(x, z), z
		give(unitID, cmdID, moved, options)
		return false
	end

	-- A transport loads and unloads on its own side of a wall.
	local function reachesOver(unitID, x, z)
		if not units[unitID] or not parts.air or not x then
			return true
		end
		local ux, _, uz = spGetUnitPosition(unitID)
		return trace(grid, ux, uz, x, z, false) == nil
	end

	function gadget:AllowUnitTransportLoad(carrierID, _, _, _, _, _, x, _, z)
		return reachesOver(carrierID, x, z)
	end

	function gadget:AllowUnitTransportUnload(carrierID, _, _, _, _, _, x, _, z)
		return reachesOver(carrierID, x, z)
	end
end

-- A plane that the gadget holds does not fight. Without a priority the engine asks for an order to
-- attack that it gives an idle unit, and a plane cannot make a run at what is in a room.
function gadget:AllowWeaponTarget(attackerID, targetID, _, _, priority)
	if holding[attackerID] then
		return false, priority or 1
	end
	local unit = units[attackerID]
	if unit and unit.plane and not priority and targetID >= 0 and parts.air then
		local x, _, z = spGetUnitPosition(targetID)
		if x and kindAt(grid, x, z) == ROOF and planeRoom(x, z) <= 0 then
			return false, 1
		end
	end
	return true, priority or 1
end

function gadget:ProjectileCreated(_, ownerID)
	local unit = ownerID and units[ownerID]
	if unit and unit.bomber then
		unit.shotAt = Spring.GetGameFrame()
	end
end

-- Landing -----------------------------------------------------------------------

-- Aircraft that have nothing to do look for a place to land, up to 300 elmos away, and near a
-- wall that may be behind it. Give them one.
local LAND_NEAR = 400
local LAND_PLANE = EDGE + 350
local idle = {}

function gadget:UnitIdle(unitID)
	if units[unitID] and parts.air then
		idle[unitID] = true
	end
end

local function landIdle()
	for unitID in pairs(idle) do
		idle[unitID] = nil
		local unit = units[unitID]
		if unit and flying[unitID] and not unit.held and not spGetUnitCurrentCommand(unitID) and not MoveCtrl.IsEnabled(unitID) then
			local x, _, z = spGetUnitPosition(unitID)
			local states = Spring.GetUnitStates(unitID)
			local lx, lz
			if states and states.autoland == false then
				lx = nil
			elseif unit.plane then
				if planeRoom(x, z) - EDGE < LAND_NEAR then
					lx, lz = placeOutside(x, z, LAND_PLANE)
				end
			elseif (clearance(x, z)) < REACH then
				lx, lz = freePlace(unitID, unit, x, z)
			end
			if lx then
				counts.landings = counts.landings + 1
				Spring.SetUnitLandGoal(unitID, lx, spGetGroundHeight(lx, lz), lz)
			end
		end
	end
end

-- Units come and go -------------------------------------------------------------

local FACING = { [0] = { 0, 1 }, { 1, 0 }, { 0, -1 }, { -1, 0 } }

local function addUnit(unitID, unitDefID)
	local def = UnitDefs[unitDefID]
	if units[unitID] then
		return
	end
	local x, y, z = spGetUnitPosition(unitID)
	if def.isFactory and x then
		local way = FACING[Spring.GetUnitBuildFacing(unitID) or 0]
		factories[unitID] = { x = x, z = z, dx = way[1], dz = way[2], half = max(def.xsize, def.zsize) * 4 }
	end
	if not def.canFly then
		return
	end
	local unit = {
		def = unitDefID,
		plane = def.isStrafingAirUnit == true,
		bomber = def.isBomberAirUnit == true,
		margin = halfOf(unitDefID) + SIDE,
		speed = (def.speed or 0) / GAME_SPEED,
		look = 0,
		low = false,
		lowest = LOW,
	}
	unit.need = min(REACH - 1, unit.margin + unit.speed * unit.speed / BRAKE)
	-- Further from the edge than this no plane has to turn.
	unit.reach = TURN * unit.speed + EARLY
	units[unitID] = unit
	local sweep = sweeps[unitID % SWEEP]
	sweep[#sweep + 1] = unitID
	if x and y - spGetGroundHeight(x, z) > 10 then
		flying[unitID] = true
	end
	-- One that was ours before this gadget started, and that nobody has moved since.
	if unit.plane and MoveCtrl.IsEnabled(unitID) and MoveCtrl.GetTag(unitID) == TAG then
		lost[unitID] = { same = 0 }
	end
	return unit
end

function gadget:UnitCreated(unitID, unitDefID)
	addUnit(unitID, unitDefID)
end

function gadget:UnitDestroyed(unitID)
	factories[unitID] = nil
	if not units[unitID] then
		return
	end
	if holding[unitID] and MoveCtrl.IsEnabled(unitID) then
		-- The engine moves it on until its death script ends.
		MoveCtrl.SetVelocity(unitID, 0, 0, 0)
	end
	units[unitID], flying[unitID], holding[unitID], idle[unitID], lost[unitID] = nil, nil, nil, nil, nil
	local sweep = sweeps[unitID % SWEEP]
	for n = 1, #sweep do
		if sweep[n] == unitID then
			sweep[n] = sweep[#sweep]
			sweep[#sweep] = nil
			return
		end
	end
end

function gadget:UnitEnteredAir(unitID)
	if units[unitID] then
		flying[unitID], units[unitID].look = true, 0
	end
end

function gadget:UnitLeftAir(unitID)
	if units[unitID] then
		flying[unitID], units[unitID].x = nil, nil
	end
end

-- Takes a plane that stands where no plane flies, unless something else has it.
local function takeInRoom(unitID, unit, x, z)
	if unit.held or lost[unitID] or not unit.plane or planeRoom(x, z) > 0 then
		return
	end
	if MoveCtrl.IsEnabled(unitID) and MoveCtrl.GetTag(unitID) ~= TAG then
		return
	end
	if Spring.GetUnitIsBeingBuilt(unitID) or Spring.GetUnitTransporter(unitID) then
		return
	end
	take(unitID, unit)
end

-- Without a goal of its own the engine sends a new unit some way in front of the factory, and
-- for aircraft it does not look what is there.
function gadget:UnitFromFactory(unitID, _, _, factoryID)
	local unit = units[unitID]
	if not unit or not parts.air then
		return
	end
	local x, _, z = spGetUnitPosition(unitID)
	local hasGoal = spGetUnitCurrentCommand(factoryID) ~= nil
	if unit.plane then
		takeInRoom(unitID, unit, x, z)
		if unit.held then
			unit.held.mayMove = true
			if not hasGoal then
				give(unitID, CMD.STOP, {}, 0)
			end
		end
		return
	end
	local _, _, gx, gz = orderOf(unitID)
	if hasGoal or not gx or lineFree(clearance, x, z, gx, gz, unit.margin) then
		return
	end
	local px, pz = freePlace(unitID, unit, x, z)
	if px then
		give(unitID, CMD.MOVE, { px, spGetGroundHeight(px, pz), pz }, 0)
	end
end

local function sweepUnit(unitID, unit, frame)
	local x, _, z = spGetUnitPosition(unitID)
	if not x or Spring.GetUnitIsBeingBuilt(unitID) then
		return
	end
	if unit.held then
		unit.held.again = true
		return
	end
	takeInRoom(unitID, unit, x, z)
	if unit.held then
		return
	end
	setHeight(unitID, unit, isInside(unitID, x, z))
	if not flying[unitID] or MoveCtrl.IsEnabled(unitID) then
		return
	end
	if unit.plane then
		sweepPlane(unitID, unit, frame, x, z)
	else
		sweepGunship(unitID, unit, frame, x, z)
	end
end

-- ---------------------------------------------------------------------------

-- Gives all aircraft back to the engine as they were.
local function letAllGo()
	for unitID, unit in pairs(units) do
		if lost[unitID] then
			lost[unitID] = nil
			MoveCtrl.Disable(unitID)
		end
		if unit.held then
			local isTouching = unit.held.state == "touches"
			letGo(unitID, unit)
			if isTouching then
				spSetUnitVelocity(unitID, 0, 0, 0)
			end
		end
		if unit.way then
			dropWay(unitID, unit)
		end
		unit.search, unit.inbound = nil, nil
		if unit.low then
			setHeight(unitID, unit, false)
		end
	end
end

local function useGrid()
	grid = walls.grid
	near, nearDoors, nodeWalls, recent = {}, {}, {}, {}
	for _, face in ipairs(facesOf(grid)) do
		putNear(near, face)
	end
	for _, door in pairs(grid.doors) do
		for _, face in ipairs(facesOfDoor(door)) do
			putNear(nearDoors, face)
		end
	end
	planeField = newField(grid, PLANE_GAP)
	divide()
	lastPlace, fullParts = {}, {}
	doorChange = doorChange + 1
end

local wasOn = true

function gadget:GameFrame(frame)
	if not parts.air then
		if wasOn then
			letAllGo()
			wasOn = false
		end
		return
	end
	wasOn = true
	if next(units) == nil then
		return
	end
	if grid ~= walls.grid then
		useGrid()
	end
	local sweep = sweeps[frame % SWEEP]
	for n = #sweep, 1, -1 do
		local unitID = sweep[n]
		if unitID then
			sweepUnit(unitID, units[unitID], frame)
		end
	end
	if queue[1] then
		goOnSearching()
	end
	for unitID in pairs(flying) do
		local unit = units[unitID]
		if unit.inbound then
			catch(unitID, unit)
		end
		if frame >= unit.look and not unit.held then
			if unit.plane then
				holdPlane(unitID, unit, frame)
			else
				holdGunship(unitID, unit, frame)
			end
		end
	end
	for unitID, seen in pairs(lost) do
		findLost(unitID, seen)
	end
	for unitID, unit in pairs(holding) do
		carry(unitID, unit, frame)
	end
	if next(idle) then
		landIdle()
	end
end

function gadget:Initialize()
	walls = GG.CoilboxWalls
	if not walls then
		gadgetHandler:RemoveGadget()
		return
	end
	kindAt, trace = walls.kindAt, walls.trace
	ROOF, SOLID, DROP = walls.kinds.roof, walls.kinds.solid, walls.kinds.drop
	parts, counts = walls.parts, walls.counts
	parts.air, parts.planeWays = true, true
	for _, name in ipairs({
		"ordersMoved",
		"ordersRefused",
		"ways",
		"noWay",
		"turns",
		"brakes",
		"landings",
		"wrecksBurst",
		"airPutBack",
		"planesTaken",
		"planesParked",
		"planesIn",
		"planesOut",
	}) do
		counts[name] = 0
	end
	-- A door that opens or shuts changes the ways.
	local door = walls.asks.door
	walls.asks.door = function(...)
		doorChange = doorChange + 1
		return door(...)
	end
	-- "wall", x, z, plane: how far a place is from the nearest wall, up to 192, and 0 in one. With
	-- `plane` it is how far it is from where no plane flies, below 0 there.
	walls.asks.wall = function(x, z, plane)
		if grid ~= walls.grid then
			useGrid()
		end
		if plane then
			return planeRoom(x, z)
		end
		return kindAt(grid, x, z) == SOLID and 0 or (clearance(x, z))
	end
	useGrid()
	for _, unitID in ipairs(Spring.GetAllUnits()) do
		addUnit(unitID, Spring.GetUnitDefID(unitID))
	end
end

function gadget:Shutdown()
	if grid then
		letAllGo()
	end
end

-- For the tests.
gadget.internals = {
	facesOf = facesOf,
	clearance = clearance,
	planeRoom = planeRoom,
	outward = outward,
	placeOutside = placeOutside,
	placeFree = placeFree,
	lineFree = lineFree,
	newSearch = newSearch,
	goOn = goOn,
	corners = corners,
	partAt = partAt,
	partsFrom = partsFrom,
	planeTurn = planeTurn,
	units = units,
	EDGE = EDGE,
	LOW = LOW,
}
