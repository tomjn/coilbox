-- The walls of an indoor map: what a solid wall stops besides movement.
--
-- The rule (issue #7516): no unit sees over a solid wall, no shot goes over one
-- or into a closed room from outside, and no aircraft flies in or above a
-- building. The ground inside a wall is 48 elmos high and does part of this. The
-- rest is here.
--
-- It reads mapconfig/coilbox_rooms.lua, which says for each quarter of each 64
-- elmo square whether it is land, floor, floor with a roof, solid or a drop, and
-- where the doors are. Without that file it does nothing.
--
-- It runs in LuaGaia, so it works in every game. What other Lua may ask of it is
-- in one table, `asks`, near the end of the file.
--
-- Numbers in the engine's Lua are 32-bit floats, so no id is packed with another
-- and no place is compared for equality.

function gadget:GetInfo()
	return {
		name = "Coilbox walls",
		desc = "Solid walls stop sight, shots and aircraft",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 0,
		enabled = true,
	}
end

local ROOMS = "mapconfig/coilbox_rooms.lua"
-- The message that tells the unsynced half to move a unit's selection volume.
local SELECTION = "coilbox_walls_selection"

if not gadgetHandler:IsSyncedCode() then
	-- The volume that the pointer hits hangs on the unit's middle, as the one that
	-- shots hit does, and only unsynced code can move it.
	function gadget:Initialize()
		gadgetHandler:AddSyncAction(SELECTION, function(_, unitID, up)
			local sx, sy, sz, ox, oy, oz, shape, hit, axis = Spring.GetUnitSelectionVolumeData(unitID)
			if sx then
				Spring.SetUnitSelectionVolumeData(unitID, sx, sy, sz, ox, oy + up, oz, shape, hit, axis)
			end
		end)
	end

	function gadget:Shutdown()
		gadgetHandler:RemoveSyncAction(SELECTION)
	end
	return
end

local floor, ceil, sqrt, abs = math.floor, math.ceil, math.sqrt, math.abs
local max, min, huge = math.max, math.min, math.huge
local sin, cos, rad, atan2 = math.sin, math.cos, math.rad, math.atan2

-- ---------------------------------------------------------------------------
-- The grid of rooms

-- What a quarter of a square is.
local LAND, FLOOR, ROOF, SOLID, DROP = 0, 1, 2, 3, 4
local LETTERS = { ["."] = LAND, f = FLOOR, r = ROOF, s = SOLID, d = DROP }

-- A piece of a line shorter than this, in elmos, is not looked at. A line that
-- only touches the corner of a wall is then not stopped by it.
local TOUCH = 0.5

-- The quarter that a place is in, by its number in `kind`, or nil off the map.
-- The quarters of a square are north, east, south and west, 0 to 3.
local function quarterAt(grid, x, z)
	local u, v = x / grid.cell, z / grid.cell
	local i, j = floor(u), floor(v)
	if i < 0 or j < 0 or i >= grid.across or j >= grid.down then
		return nil
	end
	u, v = u - i, v - j
	local q
	if v < u then
		q = v < 1 - u and 0 or 1
	else
		q = v > 1 - u and 2 or 3
	end
	return (j * grid.across + i) * 4 + q, i, j
end

local function kindAt(grid, x, z)
	local k = quarterAt(grid, x, z)
	return k and grid.kind[k] or LAND
end

-- Reads the table of a rooms file.
--   cell, across, down   the size of a square and how many there are
--   height               the height of the floors
--   ceiling              how high the walls are above the floor
--   rows                 a string for each row of squares, with four letters for
--                        each square, north, east, south, west: `.` land, `f`
--                        floor open to the sky, `r` floor with a roof, `s` solid,
--                        `d` drop
--   doors                { id, x1, z1, x2, z2, state, top }: the line across the
--                        opening, from wall to wall. `state` is open, shut,
--                        barrier or broken, `top` the height of the opening
local function newGrid(data)
	local grid = {
		cell = data.cell,
		across = data.across,
		down = data.down,
		height = data.height,
		ceiling = data.ceiling,
		kind = {},
		doors = {},
		doorsIn = {},
	}
	for j = 0, grid.down - 1 do
		local row = data.rows[j + 1]
		for i = 0, grid.across * 4 - 1 do
			grid.kind[j * grid.across * 4 + i] = LETTERS[row:sub(i + 1, i + 1)] or LAND
		end
	end
	for _, d in ipairs(data.doors or {}) do
		local door = {
			id = d.id,
			x1 = d.x1,
			z1 = d.z1,
			x2 = d.x2,
			z2 = d.z2,
			state = d.state,
			top = d.top or data.ceiling,
		}
		grid.doors[d.id] = door
		-- The squares it touches. It may stand on the line between two.
		local long = sqrt((d.x2 - d.x1) ^ 2 + (d.z2 - d.z1) ^ 2)
		local steps = max(1, ceil(long / 8))
		for s = 0, steps do
			local x = d.x1 + (d.x2 - d.x1) * s / steps
			local z = d.z1 + (d.z2 - d.z1) * s / steps
			for sx = -1, 1, 2 do
				for sz = -1, 1, 2 do
					local q = quarterAt(grid, x + sx, z + sz)
					if q then
						local square = floor(q / 4)
						local list = grid.doorsIn[square] or {}
						grid.doorsIn[square] = list
						if list[#list] ~= door then
							list[#list + 1] = door
						end
					end
				end
			end
		end
	end
	return grid
end

-- Where the line from a to b crosses a door, from 0 at a to 1 at b, or nil.
local function doorCrossing(door, ax, az, dx, dz)
	local ex, ez = door.x2 - door.x1, door.z2 - door.z1
	local across = dx * ez - dz * ex
	if abs(across) < 1e-3 then
		return nil
	end
	local px, pz = door.x1 - ax, door.z1 - az
	local t = (px * ez - pz * ex) / across
	local s = (px * dz - pz * dx) / across
	if t < 0 or t > 1 or s < 0 or s > 1 then
		return nil
	end
	return t
end

-- What the last line went through besides solid: the places, from 0 to 1, where
-- it passed an open door or the edge of a roof, and how high the opening is.
local gateAt, gateTop, gates = {}, {}, 0

-- The line from a to b over the grid, seen from above. Gives the place, from 0 at
-- a to 1 at b, where it first meets solid or a door that stops it, or nil. A
-- barrier stops shots and not sight.
--
-- The sides of all quarters lie on four sets of parallel lines: x, z, x + z and
-- x - z, each at every whole number of squares. So the line changes quarter only
-- where it crosses one of those, and between two crossings its middle says which
-- quarter it is in. That holds at every angle.
local function trace(grid, ax, az, bx, bz, sight, leaving)
	gates = 0
	local dx, dz = bx - ax, bz - az
	local long = sqrt(dx * dx + dz * dz)
	if long < TOUCH then
		return nil
	end
	local touch = TOUCH / long
	local cell = grid.cell
	local p1, d1 = ax / cell, dx / cell
	local p2, d2 = az / cell, dz / cell
	local p3, d3 = p1 + p2, d1 + d2
	local p4, d4 = p1 - p2, d1 - d2
	-- The next line of each set, which way they count, and where it is crossed.
	local s1, s2 = d1 > 0 and 1 or -1, d2 > 0 and 1 or -1
	local s3, s4 = d3 > 0 and 1 or -1, d4 > 0 and 1 or -1
	local k1 = s1 > 0 and floor(p1) + 1 or ceil(p1) - 1
	local k2 = s2 > 0 and floor(p2) + 1 or ceil(p2) - 1
	local k3 = s3 > 0 and floor(p3) + 1 or ceil(p3) - 1
	local k4 = s4 > 0 and floor(p4) + 1 or ceil(p4) - 1
	local t1 = abs(d1) > 1e-4 and (k1 - p1) / d1 or huge
	local t2 = abs(d2) > 1e-4 and (k2 - p2) / d2 or huge
	local t3 = abs(d3) > 1e-4 and (k3 - p3) / d3 or huge
	local t4 = abs(d4) > 1e-4 and (k4 - p4) / d4 or huge

	local kind, doorsIn = grid.kind, grid.doorsIn
	local from, roofed, stop, lastSquare = 0, nil, nil, -1
	while from < 1 do
		local to = min(t1, t2, t3, t4, 1)
		if to - from > touch or (from == 0 and to == 1) then
			local mid = (from + to) / 2
			local q = quarterAt(grid, ax + dx * mid, az + dz * mid)
			if q then
				local square = floor(q / 4)
				local list = square ~= lastSquare and doorsIn[square]
				lastSquare = square
				if list then
					for n = 1, #list do
						local door = list[n]
						local t = doorCrossing(door, ax, az, dx, dz)
						if t then
							if door.state == "shut" or (door.state == "barrier" and not sight) then
								stop = min(stop or 1, t)
							else
								gates = gates + 1
								gateAt[gates], gateTop[gates] = t, door.top
							end
						end
					end
				end
				local k = kind[q]
				if k == SOLID then
					if not leaving then
						return min(stop or 1, from)
					end
				else
					leaving = false
					local roof = k == ROOF
					if roofed ~= nil and roof ~= roofed then
						gates = gates + 1
						gateAt[gates], gateTop[gates] = from, grid.ceiling
					end
					roofed = roof
				end
			elseif roofed then
				gates = gates + 1
				gateAt[gates], gateTop[gates] = from, grid.ceiling
				roofed = false
			end
			if stop and stop <= to then
				return stop
			end
		end
		from = to
		if t1 <= to then
			k1 = k1 + s1
			t1 = (k1 - p1) / d1
		end
		if t2 <= to then
			k2 = k2 + s2
			t2 = (k2 - p2) / d2
		end
		if t3 <= to then
			k3 = k3 + s3
			t3 = (k3 - p3) / d3
		end
		if t4 <= to then
			k4 = k4 + s4
			t4 = (k4 - p4) / d4
		end
	end
	return stop
end

-- ---------------------------------------------------------------------------
-- Shots

-- How a shell flies from one height to another at `long` elmos, aimed as the
-- engine's CCannon aims it, with speed v and gravity g (below 0) for each frame.
-- Gives a and b for its height above the gun at x elmos: a * x + b * x * x. Gives
-- nil when the gun cannot reach.
local function arc(long, dy, v, g, high)
	local across = long * long
	if across < 1 then
		return nil
	end
	local whole = across + dy * dy
	local v2 = v * v
	local root = v2 * v2 + 2 * v2 * g * dy - g * g * across
	if root < 0 then
		return nil
	end
	local square = 2 * across * whole * (v2 + g * dy + (high and -1 or 1) * sqrt(root))
	if square <= 0 then
		return nil
	end
	local vx = sqrt(square) / (2 * whole)
	local vy = vx * dy / long - long * g / (2 * vx)
	return (vy + g * 0.5) / vx, (g * 0.5) / (vx * vx)
end

-- Whether what flies from a to b as `flight` says goes through a gate of the last
-- trace above its opening. Gives the place of the first, from 0 to 1.
--   flight  nil for a straight line, or
--           { climbs = true } for what goes up before it turns to its target,
--           { bow = } for a missile that flies in a bow,
--           { speed =, gravity =, high = } for a shell
local function overGate(grid, ax, ay, az, bx, by, bz, flight)
	if gates == 0 then
		return nil
	end
	local long = sqrt((bx - ax) ^ 2 + (bz - az) ^ 2)
	local a, b
	if flight and flight.speed then
		a, b = arc(long, by - ay, flight.speed, flight.gravity, flight.high)
	end
	local first
	for n = 1, gates do
		local t = gateAt[n]
		local y
		if flight and flight.climbs then
			y = huge
		elseif a then
			y = ay + a * long * t + b * (long * t) ^ 2
		else
			y = ay + (by - ay) * t
			if flight and flight.bow then
				y = y + flight.bow * long * t * (1 - t)
			end
		end
		if y >= grid.height + gateTop[n] and (not first or t < first) then
			first = t
		end
	end
	return first
end

-- Where a shot from a to b is stopped by solid, a shut door or a roof, from 0 at a
-- to 1 at b, or nil when the way is free. Nothing stops a shot between two places
-- that are both above the walls, as in a fight between aircraft.
local function stopped(grid, ax, ay, az, bx, by, bz, flight, leaving)
	local top = grid.height + grid.ceiling
	if ay > top and by > top then
		return nil
	end
	local wall = trace(grid, ax, az, bx, bz, false, leaving)
	local roof = overGate(grid, ax, ay, az, bx, by, bz, flight)
	if wall and roof then
		return min(wall, roof)
	end
	return wall or roof
end

-- Whether an explosion at e hurts a unit at v. `shot` is where the shot started
-- and how it flew, or nil for an explosion that nobody fired, such as a unit that
-- dies.
--
-- A shot that meets a wall on its way counts as exploding there, however far
-- behind it the engine says. So what comes over a wall hurts nobody behind it, and
-- what hits the near side still hurts who stands beside it.
local function hurts(grid, shot, ex, ey, ez, vx, vy, vz)
	local leaving = true
	-- A tall unit is higher than the walls. What hits its head is no fight between
	-- aircraft, so it counts at the height of its feet.
	local top = grid.height + grid.ceiling
	if vy <= top and ey > top then
		ey = vy
	end
	if shot then
		local at = stopped(grid, shot.x, shot.y, shot.z, ex, ey, ez, shot.flight)
		if at then
			local dx, dz = ex - shot.x, ez - shot.z
			-- One elmo back, so that it is on the near side.
			at = max(0, at - 1 / max(1, sqrt(dx * dx + dz * dz)))
			ex, ez = shot.x + dx * at, shot.z + dz * at
			ey = min(ey, top - 1)
		end
		leaving = false
	end
	return stopped(grid, ex, ey, ez, vx, vy, vz, nil, leaving) == nil
end

-- ---------------------------------------------------------------------------
-- Where aircraft may fly

-- How far from the solid their middle stays. Half of the widest aircraft of
-- Splinter Faction is 64.
local EDGE = 64
-- The rules measure from this many elmos before the edge.
local EARLY = 8
-- Planes need this much room between two buildings, two turns of the fastest one.
-- A narrower gap is closed to them.
local PLANE_GAP = 800
-- A turn starts when only a circle smaller than this times the speed still fits: a
-- quarter turn in 45 frames.
local TURN = 28.6
local TURN_EXTRA = 1.15
local TURN_MOST = rad(6)
-- How far the nose goes to the new course in one frame.
local NOSE_MOST = rad(25)
-- How fast a gunship may still fly at the edge: the root of this times the
-- distance.
local BRAKE = 0.8

-- The distance from each square of a field to the nearest one where `marked` is
-- true, squared and in squares. Felzenszwalb and Huttenlocher, one pass down and
-- one across.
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

-- The quarters that are part of a building: every closed room, and all solid that
-- hangs together with one. Solid on its own, such as a pillar between two decks,
-- is none.
local function buildings(grid)
	local kind, across, down = grid.kind, grid.across, grid.down
	local built, queue, count = {}, {}, 0
	local function add(q)
		if not built[q] and (kind[q] == ROOF or kind[q] == SOLID) then
			built[q] = true
			count = count + 1
			queue[count] = q
		end
	end
	for q = 0, across * down * 4 - 1 do
		if kind[q] == ROOF then
			add(q)
		end
	end
	local n = 1
	while n <= count do
		local q = queue[n]
		n = n + 1
		local square = floor(q / 4)
		local side = q - square * 4
		-- The two beside it in its square, and the one over its outer side.
		add(square * 4 + (side + 1) % 4)
		add(square * 4 + (side + 3) % 4)
		local i, j = square % across, floor(square / across)
		if side == 0 and j > 0 then
			add((square - across) * 4 + 2)
		elseif side == 1 and i < across - 1 then
			add((square + 1) * 4 + 3)
		elseif side == 2 and j < down - 1 then
			add((square + across) * 4)
		elseif side == 3 and i > 0 then
			add((square - 1) * 4 + 1)
		end
	end
	return built, count
end

-- A field of distances to the nearest building, in elmos, below 0 inside one. With
-- `gap`, everything narrower than that between buildings counts as built.
local function newField(grid, gap)
	local built, count = buildings(grid)
	if count == 0 then
		return nil
	end
	local wide = grid.across * grid.cell
	local tall = grid.down * grid.cell
	-- Finer than this takes seconds to work out on a large map.
	local step = wide * tall > 4096 * 4096 and 32 or 16
	-- Room beside the map, because aircraft fly past its edge.
	local beside = ceil((gap or 0) / 2 / step) + 4
	local across, down = wide / step + 2 * beside, tall / step + 2 * beside
	local marked = {}
	for j = 0, down - 1 do
		for i = 0, across - 1 do
			local q = quarterAt(grid, (i - beside + 0.5) * step, (j - beside + 0.5) * step)
			marked[j * across + i] = q ~= nil and built[q] == true
		end
	end
	local last = across * down - 1
	if gap then
		-- Grow by half the gap, then shrink by as much. What was narrower stays full.
		local half = gap / 2 / step
		local out = distances(marked, across, down)
		local free = {}
		for n = 0, last do
			free[n] = out[n] >= half * half
		end
		local back = distances(free, across, down)
		for n = 0, last do
			marked[n] = marked[n] or back[n] > half * half
		end
	end
	local out = distances(marked, across, down)
	local free = {}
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

-- The distance from a place to the nearest building.
local function distanceAt(field, x, z)
	local u = min(max(x / field.step + field.beside - 0.5, 0), field.across - 1.001)
	local v = min(max(z / field.step + field.beside - 0.5, 0), field.down - 1.001)
	local i, j = floor(u), floor(v)
	u, v = u - i, v - j
	local n, far = j * field.across + i, field.far
	local north = far[n] * (1 - u) + far[n + 1] * u
	local south = far[n + field.across] * (1 - u) + far[n + field.across + 1] * u
	return north * (1 - v) + south * v
end

-- Which way is out, as x and z with length 1.
local function outward(field, x, z)
	local s = field.step
	local gx = distanceAt(field, x + s, z) - distanceAt(field, x - s, z)
	local gz = distanceAt(field, x, z + s) - distanceAt(field, x, z - s)
	local long = sqrt(gx * gx + gz * gz)
	if long < 1e-3 then
		return 1, 0
	end
	return gx / long, gz / long
end

-- The nearest place to x, z that is `want` elmos from every building and on the
-- map, found by going outwards. Gives nil when it finds none.
local function placeOutside(field, x, z, want, wide, tall)
	for _ = 1, 24 do
		local d = distanceAt(field, x, z)
		if d >= want then
			return x, z
		end
		local nx, nz = outward(field, x, z)
		local go = max(want - d + 1, field.step / 2)
		x, z = x + nx * go, z + nz * go
		if x < 16 or z < 16 or x > wide - 16 or z > tall - 16 then
			x, z = min(max(x, 16), wide - 16), min(max(z, 16), tall - 16)
			if distanceAt(field, x, z) >= want then
				return x, z
			end
			break
		end
	end
	-- Out over the edge of the map or caught in a corner. Look round in rings.
	for r = 64, max(wide, tall), 64 do
		local n = max(8, floor(r / 16))
		for k = 0, n - 1 do
			local a = 2 * math.pi * k / n
			local px, pz = x + cos(a) * r, z + sin(a) * r
			if px > 16 and pz > 16 and px < wide - 16 and pz < tall - 16 and distanceAt(field, px, pz) >= want then
				return px, pz
			end
		end
	end
	return nil
end

-- Whether the straight line from a to b stays `margin` elmos from every building.
-- A line that starts closer than that may leave.
local function lineFree(field, ax, az, bx, bz, margin)
	local dx, dz = bx - ax, bz - az
	local long = sqrt(dx * dx + dz * dz)
	local low = min(margin, distanceAt(field, ax, az) - 1)
	local at = 0
	while at < long do
		local d = distanceAt(field, ax + dx * at / long, az + dz * at / long)
		if d < low then
			return false
		end
		low = min(margin, max(low, d - 1))
		-- Nothing is nearer than d, so go on by what is left of it.
		at = at + max(d - margin, 8)
	end
	return distanceAt(field, bx, bz) >= min(margin, low)
end

-- The coarse grid for the way round, in elmos.
local NODE = 64

-- A place in the coarse grid near x, z that is far enough from every building.
local function freeNode(field, x, z, margin, wide, tall)
	local ci, cj = floor(x / NODE), floor(z / NODE)
	local best, bi, bj
	for r = 0, 6 do
		for j = cj - r, cj + r do
			for i = ci - r, ci + r do
				if max(abs(i - ci), abs(j - cj)) == r and i >= 0 and j >= 0 and i < wide / NODE and j < tall / NODE then
					local px, pz = (i + 0.5) * NODE, (j + 0.5) * NODE
					if distanceAt(field, px, pz) >= margin then
						local d = (px - x) ^ 2 + (pz - z) ^ 2
						if not best or d < best then
							best, bi, bj = d, i, j
						end
					end
				end
			end
		end
		if best then
			return bi, bj
		end
	end
	return nil
end

-- The corners to fly by from a to b, `margin` elmos from every building, or nil
-- when there is no way. A* over the coarse grid, and then only the corners that
-- are needed.
local function wayRound(field, ax, az, bx, bz, margin, wide, tall)
	local across, down = floor(wide / NODE), floor(tall / NODE)
	local si, sj = freeNode(field, ax, az, margin, wide, tall)
	local gi, gj = freeNode(field, bx, bz, margin, wide, tall)
	if not si or not gi then
		return nil
	end
	local start, goal = sj * across + si, gj * across + gi
	local cost, from, done = { [start] = 0 }, {}, {}
	-- A heap of nodes by what they cost so far and at least still will.
	local heap, key, size = { start }, { 0 }, 1
	local function push(n, k)
		size = size + 1
		local c = size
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
	local function pop()
		local n, last, k = heap[1], heap[size], key[size]
		size = size - 1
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
	local passes = {}
	while size > 0 do
		local n = pop()
		if n == goal then
			break
		end
		if not done[n] then
			done[n] = true
			local i, j = n % across, floor(n / across)
			for dj = -1, 1 do
				for di = -1, 1 do
					local ni, nj = i + di, j + dj
					if (di ~= 0 or dj ~= 0) and ni >= 0 and nj >= 0 and ni < across and nj < down then
						local m = nj * across + ni
						if passes[m] == nil then
							passes[m] = distanceAt(field, (ni + 0.5) * NODE, (nj + 0.5) * NODE) >= margin
						end
						if passes[m] and not done[m] then
							local c = cost[n] + (di ~= 0 and dj ~= 0 and 1.4142 or 1)
							if not cost[m] or c < cost[m] then
								cost[m], from[m] = c, n
								local ox, oz = abs(ni - gi), abs(nj - gj)
								push(m, c + max(ox, oz) + 0.4142 * min(ox, oz))
							end
						end
					end
				end
			end
		end
	end
	if goal ~= start and not from[goal] then
		return nil
	end
	local back = {}
	local n = goal
	while n do
		back[#back + 1] = { x = (n % across + 0.5) * NODE, z = (floor(n / across) + 0.5) * NODE }
		n = from[n]
	end
	local corners = {}
	-- The goal may be closer to a building than the corners.
	local last = min(margin, max(EDGE, distanceAt(field, bx, bz) - 1))
	local px, pz = ax, az
	local k = #back
	while k >= 1 do
		if lineFree(field, px, pz, bx, bz, last) then
			return corners
		end
		-- The furthest one that can be reached in a straight line.
		local pick = k
		for m = 1, k do
			if lineFree(field, px, pz, back[m].x, back[m].z, margin) then
				pick = m
				break
			end
		end
		corners[#corners + 1] = back[pick]
		px, pz = back[pick].x, back[pick].z
		k = pick - 1
	end
	return corners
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
		-- The short way round to the outside. Head on both are as short, and then it
		-- is the way that the plane leans.
		local across = (vx * nz - vz * nx) / speed
		if abs(across) < 0.1 and abs(lean) > 0.02 then
			across = (vx * rz - vz * rx) * lean
		end
		side = across >= 0 and 1 or -1
	end
	local turn = circle > 0 and TURN_EXTRA * speed / circle or TURN_MOST
	return side * min(TURN_MOST, turn), side
end

-- The speed over the ground that a gunship may keep, `d` elmos from the edge.
local function gunshipSpeed(d, nx, nz, vx, vz)
	local into = -(vx * nx + vz * nz)
	local most = d > 0 and sqrt(BRAKE * d) or -1
	if into <= most then
		return vx, vz, false
	end
	local less = into - most
	return vx + nx * less, vz + nz * less, true
end

-- ---------------------------------------------------------------------------
-- The gadget

local grid
-- The fields for planes and for everything that can stop in the air.
local planeField, gunshipField
local mapX, mapZ = Game.mapSizeX, Game.mapSizeZ

-- What works. A mission or a test can turn a part off.
local parts = {
	eyes = true, -- tall units get a lower eye
	hide = true, -- units in closed rooms are hidden from teams that only see them from the air
	targets = true, -- units do not choose or keep a target behind solid
	shots = true, -- a shot that would cross solid is taken away
	damage = true, -- damage that came through solid is given back
	approach = true, -- a unit that was ordered to shoot at something behind solid walks on
	air = true, -- aircraft stay out of buildings
	thrown = true, -- a unit that was thrown over a wall is put back
}

-- How often each thing happened since the start.
local counts = {
	eyes = 0,
	eyesTooHigh = 0,
	targetsRefused = 0,
	targetsDropped = 0,
	shotsTaken = 0,
	damageStopped = 0,
	hidden = 0,
	ordersMoved = 0,
	ordersRefused = 0,
	ways = 0,
	noWay = 0,
	turns = 0,
	brakes = 0,
	landings = 0,
	wrecksBurst = 0,
	putBack = 0,
}

local spGetUnitPosition = Spring.GetUnitPosition
local spGetUnitVelocity = Spring.GetUnitVelocity
local spValidUnitID = Spring.ValidUnitID
local spGetUnitCurrentCommand = Spring.GetUnitCurrentCommand
local spGetGroundHeight = Spring.GetGroundHeight
local MoveCtrl = Spring.MoveCtrl

-- Each unit is looked at once in this many frames.
local SWEEP = 15

-- What the gadget knows of each unit.
--   def, ally           its type and its ally team
--   weapons             the numbers and types of its weapons, or nil
--   flies, plane        whether it is an aircraft, and one that cannot stop
--   middle              the height of its middle before the gadget lowered it
--   lowered             by how much
--   sees                how far it sees
--   place               its last place on the ground
--   loose               true from when it leaves the ground until it is back
local units = {}
-- The same in a list for each frame of a sweep, so that their number is known.
local sweeps = {}
for n = 0, SWEEP - 1 do
	sweeps[n] = {}
end
-- Aircraft that are in the air, by id.
local flying = {}

local function drop(list, item)
	for n = 1, #list do
		if list[n] == item then
			list[n] = list[#list]
			list[#list] = nil
			return
		end
	end
end

-- Sight -----------------------------------------------------------------------

-- The highest that the eye of a unit on the floor may be. The ground of a wall is
-- 48 high, and the engine rounds eyes to 4, 12, 20 and so on above a floor whose
-- height is a multiple of 8. This is still 36 then.
local EYE = 36

-- The middle and the aim point of a unit as it sees them itself: to its right, up
-- and to its front.
local function ownPoints(unitID)
	local x, y, z, mx, my, mz, ax, ay, az = spGetUnitPosition(unitID, true, true)
	local front, up, right = Spring.GetUnitVectors(unitID)
	if not x or not front then
		return nil
	end
	local function own(px, py, pz)
		px, py, pz = px - x, py - y, pz - z
		return px * right[1] + py * right[2] + pz * right[3],
			px * up[1] + py * up[2] + pz * up[3],
			px * front[1] + py * front[2] + pz * front[3]
	end
	local a, b, c = own(mx, my, mz)
	local d, e, f = own(ax, ay, az)
	return a, b, c, d, e, f
end

-- Moves a unit's middle by `up`, and the volumes that hang on it the other way, so
-- that shots and the pointer still hit all of the unit.
local function moveMiddle(unitID, up)
	local a, b, c, d, e, f = ownPoints(unitID)
	if not a then
		return false
	end
	local sx, sy, sz, ox, oy, oz, shape, hit, axis = Spring.GetUnitCollisionVolumeData(unitID)
	Spring.SetUnitMidAndAimPos(unitID, a, b + up, c, d, e, f, true)
	if sx then
		Spring.SetUnitCollisionVolumeData(unitID, sx, sy, sz, ox, oy - up, oz, shape, hit, axis)
	end
	SendToUnsynced(SELECTION, unitID, -up)
	return true
end

local function lowerEye(unitID, unit)
	if unit.flies then
		return
	end
	local _, middle = ownPoints(unitID)
	if not middle then
		return
	end
	if unit.lowered and abs(middle - (unit.middle - unit.lowered)) < 1 then
		return
	end
	-- Not lowered yet, or the game has set another middle since.
	unit.lowered = nil
	local def = UnitDefs[unit.def]
	local eye = middle + (def.losHeight or 20)
	if eye <= EYE then
		return
	end
	local down = eye - EYE
	-- The middle may go under the ground: shots and blasts go by the volume, which
	-- stays. Under the water it may not. The engine takes a unit for submerged when its
	-- middle and its radius are, and then many weapons cannot hit it.
	local radius = Spring.GetUnitRadius(unitID) or 0
	local _, y = spGetUnitPosition(unitID)
	if y + middle - down + radius < 4 then
		if not unit.tooHigh then
			unit.tooHigh = true
			counts.eyesTooHigh = counts.eyesTooHigh + 1
			Spring.Echo("Coilbox walls: the eye of " .. def.name .. " is too high to lower, so it sees over walls")
		end
		return
	end
	if moveMiddle(unitID, -down) then
		unit.middle, unit.lowered = middle, down
		counts.eyes = counts.eyes + 1
	end
end

local function raiseEye(unitID, unit)
	if unit.lowered and moveMiddle(unitID, unit.lowered) then
		unit.lowered = nil
	end
end

-- Hides a unit in a closed room from a team, or shows it. The bits for sight are
-- then no longer the engine's, so they have to be given back.
local HIDE_MASK = { los = true, prevLos = true, contRadar = true }
local SHOW_MASK = { los = false, prevLos = false, contRadar = false }

-- Whether a unit on the ground of an ally team sees a place.
local function seenFromGround(ally, x, z)
	for id, unit in pairs(units) do
		if unit.ally == ally and not unit.flies and unit.sees > 0 then
			local ux, _, uz = spGetUnitPosition(id)
			if
				ux
				and (ux - x) ^ 2 + (uz - z) ^ 2 <= unit.sees * unit.sees
				and not trace(grid, ux, uz, x, z, true)
			then
				return true
			end
		end
	end
	return false
end

-- Whether an aircraft of an ally team is near enough to see a place soon.
local SOON = 300
local function aircraftNear(ally, x, z)
	for id in pairs(flying) do
		local unit = units[id]
		if unit and unit.ally == ally then
			local ux, _, uz = spGetUnitPosition(id)
			local reach = unit.sees + SOON
			if ux and (ux - x) ^ 2 + (uz - z) ^ 2 <= reach * reach then
				return true
			end
		end
	end
	return false
end

local allyTeams = {}

local function hideOrShow(unitID, unit, x, y, z)
	-- A game may hide what a transport carries in the same way.
	if Spring.GetUnitTransporter(unitID) then
		unit.hidden = nil
		return
	end
	local inRoom = kindAt(grid, x, z) == ROOF and y < grid.height + grid.ceiling
	for _, ally in ipairs(allyTeams) do
		if ally ~= unit.ally then
			local hidden = unit.hidden and unit.hidden[ally]
			if parts.hide and inRoom and not Spring.GetGlobalLos(ally) and aircraftNear(ally, x, z) then
				if not hidden then
					unit.hidden = unit.hidden or {}
					Spring.SetUnitLosMask(unitID, ally, HIDE_MASK)
					counts.hidden = counts.hidden + 1
				end
				local seen = Spring.IsPosInLos(x, y, z, ally) and seenFromGround(ally, x, z) or false
				unit.hidden[ally] = seen and "seen" or "hidden"
				Spring.SetUnitLosState(unitID, ally, { los = seen })
			elseif hidden then
				unit.hidden[ally] = nil
				Spring.SetUnitLosMask(unitID, ally, SHOW_MASK)
			end
		end
	end
end

-- Shots -----------------------------------------------------------------------

-- How the shots of each type of weapon fly, as `overGate` wants it.
local flights = {}
local GAME_SPEED = Game.gameSpeed or 30

local function flightOf(def)
	if def.type == "StarburstLauncher" then
		return { climbs = true }
	elseif def.type == "MissileLauncher" and (def.trajectoryHeight or 0) > 0 then
		return { bow = def.trajectoryHeight }
	elseif def.type == "Cannon" and (def.projectilespeed or 0) > 0 then
		local own = def.myGravity or 0
		return {
			speed = def.projectilespeed,
			-- Game.gravity is in elmos for each second squared, and points up.
			gravity = own ~= 0 and -own or -Game.gravity / (GAME_SPEED * GAME_SPEED),
			high = def.highTrajectory == 1,
			either = def.highTrajectory == 2,
		}
	end
	return nil
end

-- The flight of a unit's shot. Some guns fire high or low as the unit is set.
local function flightFrom(unitID, weaponDefID)
	local flight = flights[weaponDefID]
	if flight and flight.either then
		local _, _, _, _, _, _, high = Spring.GetUnitStates(unitID, false, true)
		flight.high = high == true
	end
	return flight
end

-- The last answers of `covered`, for one frame. Every weapon of a unit asks about
-- the same target.
local answers, answersFrame = {}, -1

-- Whether solid is between a unit and its target. Lines go from middle to middle,
-- so that every part of the gadget gives the same answer for one pair.
local function covered(unitID, targetID, weaponDefID)
	local flight = weaponDefID and flightFrom(unitID, weaponDefID)
	local now = Spring.GetGameFrame()
	if now ~= answersFrame then
		answers, answersFrame = {}, now
	end
	local mine = answers[unitID]
	if not mine then
		mine = {}
		answers[unitID] = mine
	end
	-- A shot that flies straight gives one answer for all such weapons.
	local key = flight and weaponDefID or "straight"
	local of = mine[key]
	if not of then
		of = {}
		mine[key] = of
	end
	local known = of[targetID]
	if known == nil then
		local ax, ay, az = spGetUnitPosition(unitID)
		local bx, by, bz = spGetUnitPosition(targetID)
		if not ax or not bx then
			return false
		end
		known = stopped(grid, ax, ay + 10, az, bx, by + 10, bz, flight) ~= nil
		of[targetID] = known
	end
	return known
end

-- Shots in the air: where each started and how it flies, by projectile.
local shots = {}
-- Explosions of the last frames, by projectile, and those without one by weapon.
local blasts, looseBlasts = {}, {}
-- The engine keeps damage that travels for up to this many frames.
local KEEP = 128
local oldShots = {}

local function isProjectile(id)
	-- The engine gives -1 for none, in one place as a number without a sign.
	return id and id >= 0 and id < 2 ^ 24
end

-- Lua of a game can hurt who is near a blast for some seconds after it, as burning ground
-- does. The engine then says whose blast it was, and not which. So each unit keeps its
-- blasts for a while, the last one in each square of 64.
local BURNS = 600

local function keepBlast(owner, blast)
	owner.blasts = owner.blasts or {}
	owner.blasts[floor(blast.x / 64) + floor(blast.z / 64) * 1024] = blast
end

-- Whether damage in a unit's name that is from no weapon can have come to x, y, z.
local function burns(attackerID, unitID, x, y, z)
	if not covered(attackerID, unitID, nil) then
		return true
	end
	local now = Spring.GetGameFrame()
	for square, blast in pairs(units[attackerID].blasts or {}) do
		if now - blast.frame > BURNS then
			units[attackerID].blasts[square] = nil
		elseif not blast.wreck and hurts(grid, blast.shot, blast.x, blast.y, blast.z, x, y + 10, z) then
			return true
		end
	end
	return false
end

-- The names of the explosions that a unit makes when it dies.
local function isDeath(weaponDefID, unitDefID)
	local def, weapon = UnitDefs[unitDefID], WeaponDefs[weaponDefID]
	return def and weapon and (weapon.name == def.deathExplosion or weapon.name == def.selfDExplosion)
end

function gadget:ProjectileCreated(id, ownerID, weaponDefID)
	if weaponDefID < 0 then
		return
	end
	local x, y, z = Spring.GetProjectilePosition(id)
	if not x then
		return
	end
	local owner = ownerID >= 0 and units[ownerID]
	if owner then
		local ox, oy, oz = spGetUnitPosition(ownerID)
		-- What a shell lets go in the air starts there, and not at the gun.
		local reach = (Spring.GetUnitRadius(ownerID) or 0) + 100
		if ox and (ox - x) ^ 2 + (oz - z) ^ 2 < reach * reach then
			x, y, z = ox, max(oy + 10, min(y, oy + 40)), oz
		end
		owner.shotAt = Spring.GetGameFrame()
	end
	local flight = owner and flightFrom(ownerID, weaponDefID) or flights[weaponDefID]
	if flight and flight.either then
		flight = { speed = flight.speed, gravity = flight.gravity, high = flight.high }
	end
	shots[id] = { x = x, y = y, z = z, flight = flight }
	if not parts.shots then
		return
	end
	local kind, target = Spring.GetProjectileTarget(id)
	local tx, ty, tz
	if kind == 103 then -- "g", a place
		tx, ty, tz = target[1], target[2], target[3]
	elseif kind == 117 then -- "u", a unit
		tx, ty, tz = spGetUnitPosition(target)
		ty = ty and ty + 10
	elseif kind == 102 then -- "f", a feature
		tx, ty, tz = Spring.GetFeaturePosition(target)
	end
	-- Beams and some others have no target yet, and 0, 0, 0 is none either.
	if tx and (tx ~= 0 or tz ~= 0) and stopped(grid, x, y, z, tx, ty, tz, flight) then
		counts.shotsTaken = counts.shotsTaken + 1
		Spring.DeleteProjectile(id)
	end
end

function gadget:ProjectileDestroyed(id)
	-- Its explosion may still be under way, so it goes a little later.
	if shots[id] then
		oldShots[#oldShots + 1] = { id = id, shot = shots[id], frame = Spring.GetGameFrame() }
	end
end

function gadget:Explosion(weaponDefID, x, y, z, ownerID, projectileID)
	local shot = isProjectile(projectileID) and shots[projectileID] or nil
	local owner = ownerID and units[ownerID]
	local wreck = false
	if not shot and owner then
		if isDeath(weaponDefID, owner.def) then
			-- An aircraft that falls hurts nobody in a closed room, wherever it burst.
			wreck = owner.flies
		else
			local ox, oy, oz = spGetUnitPosition(ownerID)
			if ox then
				shot = { x = ox, y = oy + 10, z = oz, flight = flights[weaponDefID] }
			end
		end
	end
	local blast = { x = x, y = y, z = z, shot = shot, wreck = wreck, frame = Spring.GetGameFrame(), owner = ownerID }
	if owner then
		keepBlast(owner, blast)
	end
	if isProjectile(projectileID) then
		blasts[projectileID] = blast
	else
		looseBlasts[weaponDefID] = blast
	end
	return false
end

-- Damage that came through solid is given back.
--
-- It is not made 0 in UnitPreDamaged. The engine asks the game first and the map
-- last, gives both the damage as it was before either changed it, and takes the
-- last answer. A map that answers there undoes every rule about damage that the
-- game has. The engine looks whether a unit is dead after this call, so nobody
-- dies of a hit that is given back.
function gadget:UnitDamaged(unitID, _, _, damage, paralyzer, weaponDefID, projectileID, attackerID)
	if not parts.damage or damage <= 0 then
		return
	end
	local x, y, z = spGetUnitPosition(unitID)
	if not x then
		return
	end
	local named = attackerID and attackerID ~= unitID and units[attackerID] ~= nil
	-- The engine's own causes, such as a fall or a crash, are below 0 too. They have no
	-- attacker, or one that is right beside the unit.
	local noWeapon = not weaponDefID or weaponDefID < 0
	if noWeapon and not named then
		return
	end
	local blast
	if isProjectile(projectileID) then
		blast = blasts[projectileID]
	else
		blast = looseBlasts[weaponDefID]
		if blast and (Spring.GetGameFrame() - blast.frame > KEEP or (attackerID and blast.owner ~= attackerID)) then
			blast = nil
		end
	end
	local free = true
	if noWeapon then
		free = burns(attackerID, unitID, x, y, z)
	elseif blast then
		if blast.wreck and kindAt(grid, x, z) == ROOF then
			free = false
		else
			free = hurts(grid, blast.shot, blast.x, blast.y, blast.z, x, y + 10, z)
		end
	elseif named then
		free = not covered(attackerID, unitID, nil)
	end
	if free then
		return
	end
	counts.damageStopped = counts.damageStopped + 1
	local health, _, paralysis = Spring.GetUnitHealth(unitID)
	if paralyzer then
		Spring.SetUnitHealth(unitID, { paralyze = max(0, paralysis - damage) })
	else
		Spring.SetUnitHealth(unitID, health + damage)
	end
end

function gadget:AllowWeaponTarget(attackerID, targetID, weaponNum, weaponDefID, priority)
	-- The base handler wants a number back, also where the engine gives none.
	local keep = priority or 1
	-- With no target the engine asks how far to look.
	if not parts.targets or targetID < 0 or not units[attackerID] then
		return true, keep
	end
	if covered(attackerID, targetID, weaponNum >= 0 and weaponDefID or nil) then
		counts.targetsRefused = counts.targetsRefused + 1
		return false, keep
	end
	return true, keep
end

-- A weapon keeps a target that it chose for a while without asking again.
local function dropTargets(unitID, unit)
	for n = 1, #unit.weapons do
		local w = unit.weapons[n]
		local kind, chosen, targetID = Spring.GetUnitWeaponTarget(unitID, w[1])
		if kind == 1 and not chosen and targetID and covered(unitID, targetID, w[2]) then
			counts.targetsDropped = counts.targetsDropped + 1
			Spring.UnitWeaponHoldFire(unitID, w[1])
		end
	end
end

-- The place that an order is about, and the unit when it is about one. Orders for
-- a unit carry its id alone.
local function orderPlace(id, a, b, c)
	if not id or not a then
		return nil
	end
	if not b then
		if a >= 1 and spValidUnitID(a) then
			local x, y, z = spGetUnitPosition(a)
			return x, y, z, a
		end
		return nil
	end
	if c then
		return a, b, c
	end
	return nil
end

-- A unit that was ordered to shoot at something behind solid would stand still,
-- because the engine thinks that a shell can get there. Send it on.
local function approach(unitID, unit)
	local id, _, _, a, b, c = spGetUnitCurrentCommand(unitID)
	if id ~= CMD.ATTACK or UnitDefs[unit.def].isImmobile then
		return
	end
	local x, y, z = orderPlace(id, a, b, c)
	if not x then
		return
	end
	local ux, uy, uz = spGetUnitPosition(unitID)
	-- It stays where it is when one of its weapons can get there.
	for n = 1, #unit.weapons do
		if not stopped(grid, ux, uy + 10, uz, x, y + 10, z, flightFrom(unitID, unit.weapons[n][2])) then
			return
		end
	end
	Spring.SetUnitMoveGoal(unitID, x, y, z, 32)
end

-- Units that leave the ground --------------------------------------------------

-- A unit that an explosion throws, or that a transport loses, does not come down
-- on the other side of a wall. One that Lua moves without lifting it is left
-- alone, because a mission may do that.
local function putBack(unitID, unit, x, y, z)
	if Spring.GetUnitTransporter(unitID) then
		unit.loose, unit.place = false, { x, z }
		return
	end
	if y - spGetGroundHeight(x, z) > 8 then
		unit.loose = true
		return
	end
	local last = unit.place
	if unit.loose and last then
		if trace(grid, last[1], last[2], x, z, true) or kindAt(grid, x, z) == SOLID then
			if not (MoveCtrl.IsEnabled and MoveCtrl.IsEnabled(unitID)) then
				counts.putBack = counts.putBack + 1
				Spring.SetUnitVelocity(unitID, 0, 0, 0)
				Spring.SetUnitPosition(unitID, last[1], last[2])
				unit.loose = false
				return
			end
		end
	end
	unit.loose, unit.place = false, { x, z }
end

-- Aircraft ----------------------------------------------------------------------

local function fieldOf(unit)
	return unit.plane and planeField or gunshipField
end

-- The field for where an aircraft is now. A plane can start in a gap that is closed to
-- planes. Until it is out, the walls of the gap are its edge.
local function fieldAt(unit, x, z)
	local field = fieldOf(unit)
	return distanceAt(field, x, z) > 0 and field or gunshipField
end

-- Whether a place is in or above a building.
local function built(x, z)
	return gunshipField ~= nil and distanceAt(gunshipField, x, z) <= 0
end

local PLACES = { [CMD.MOVE] = true, [CMD.FIGHT] = true, [CMD.PATROL] = true }
local REFUSED = {}
for _, name in ipairs({
	"ATTACK",
	"AREA_ATTACK",
	"MANUALFIRE",
	"LOAD_UNITS",
	"LOAD_ONTO",
	"UNLOAD_UNIT",
	"UNLOAD_UNITS",
}) do
	if CMD[name] then
		REFUSED[CMD[name]] = name
	end
end

-- Whether an order takes an aircraft into a building: "move" when it can end
-- beside it instead, "refuse" when it cannot.
local function orderEndsInside(unit, id, a, b, c)
	if PLACES[id] and c then
		local field = fieldOf(unit)
		if distanceAt(field, a, c) < EDGE + EARLY then
			return "move"
		end
	elseif REFUSED[id] then
		local x, _, z = orderPlace(id, a, b, c)
		if x and built(x, z) then
			return "refuse"
		end
	end
	return nil
end

function gadget:AllowCommand(unitID, _, _, cmdID, params, options)
	local unit = units[unitID]
	if not parts.air or not gunshipField or not unit or not unit.flies then
		return true
	end
	-- An order that is put between others carries the order itself after its place
	-- and its options.
	local skip, id = 0, cmdID
	if cmdID == CMD.INSERT then
		skip, id = 3, params[2]
	end
	local a, b, c = params[skip + 1], params[skip + 2], params[skip + 3]
	local what = orderEndsInside(unit, id, a, b, c)
	if what == "refuse" then
		counts.ordersRefused = counts.ordersRefused + 1
		return false
	elseif what == "move" then
		local x, z = placeOutside(fieldOf(unit), a, c, EDGE + EARLY + 16, mapX, mapZ)
		if not x then
			counts.ordersRefused = counts.ordersRefused + 1
			return false
		end
		counts.ordersMoved = counts.ordersMoved + 1
		local moved = {}
		for n = 1, #params do
			moved[n] = params[n]
		end
		moved[skip + 1], moved[skip + 2], moved[skip + 3] = x, spGetGroundHeight(x, z), z
		Spring.GiveOrderToUnit(unitID, cmdID, moved, options)
		return false
	end
	return true
end

function gadget:AllowUnitTransportLoad(carrierID, _, _, _, _, _, x, _, z)
	local unit = units[carrierID]
	return not (parts.air and unit and unit.flies and x and built(x, z))
end

function gadget:AllowUnitTransportUnload(carrierID, _, _, _, _, _, x, _, z)
	local unit = units[carrierID]
	return not (parts.air and unit and unit.flies and x and built(x, z))
end

-- Whether a type of unit builds aircraft.
local makesAircraft = {}

function gadget:AllowUnitCreation(unitDefID, _, _, x, _, z)
	if parts.air and x and makesAircraft[unitDefID] and built(x, z) then
		return false, true
	end
	return true, true
end

-- How close a unit's own turn takes it to its target. A bomber whose target is
-- nearer to the edge than this turns away before its bombs fall.
local function turnRoom(unit)
	return TURN * unit.speed
end

local function insertMoves(unitID, corners)
	for n = #corners, 1, -1 do
		local p = corners[n]
		-- As an order of the engine's own, so that a unit set to repeat does not take
		-- it into its round.
		Spring.GiveOrderToUnit(
			unitID,
			CMD.INSERT,
			{ 0, CMD.MOVE, CMD.OPT_INTERNAL or 8, p.x, spGetGroundHeight(p.x, p.z), p.z },
			CMD.OPT_ALT
		)
	end
end

local PLANE_MARGINS = { 200, 120, EDGE + 12 }
local GUNSHIP_MARGINS = { 110, EDGE + 12 }
-- How long to wait before looking again for a way that was not there.
local NO_WAY = 150

-- Sends an aircraft round a building that is on the straight line to its goal.
local function goRound(unitID, unit, frame, x, z, gx, gz)
	local field = fieldOf(unit)
	-- A target may stand right beside a wall. Then the goal is the edge near it.
	gx, gz = placeOutside(field, gx, gz, EDGE + EARLY, mapX, mapZ)
	if not gx then
		return
	end
	field = fieldAt(unit, x, z)
	if lineFree(field, x, z, gx, gz, EDGE) or (unit.noWay and frame < unit.noWay) then
		return
	end
	for _, margin in ipairs(unit.plane and PLANE_MARGINS or GUNSHIP_MARGINS) do
		local corners = wayRound(field, x, z, gx, gz, margin, mapX, mapZ)
		if corners then
			if #corners > 0 then
				counts.ways = counts.ways + 1
				insertMoves(unitID, corners)
				corners.goal = { x = gx, z = gz }
				unit.way = corners
			end
			return
		end
	end
	counts.noWay = counts.noWay + 1
	unit.noWay = frame + NO_WAY
end

-- Takes the order for a corner away when what comes after it can be reached in a
-- straight line. A plane with a wide turn would else fly past the corner and come round
-- for it again.
local function passCorner(unitID, unit, x, z, tag, gx, gz)
	local way = unit.way
	local first = way[1]
	if abs(first.x - gx) > 1 or abs(first.z - gz) > 1 then
		-- The engine is done with it, or somebody gave another order.
		table.remove(way, 1)
		if #way == 0 then
			unit.way = nil
		end
		return false
	end
	local next = way[2] or way.goal
	if not lineFree(fieldAt(unit, x, z), x, z, next.x, next.z, EDGE + 12) then
		return false
	end
	table.remove(way, 1)
	if #way == 0 then
		unit.way = nil
	end
	Spring.GiveOrderToUnit(unitID, CMD.REMOVE, { tag }, 0)
	return true
end

-- A bomber flies over its target. When that is close to the edge it has to come
-- along the edge, so send it to one side first. After three runs without a shot
-- the order goes.
local ASIDE = 800
local RUNS = 3

local function bombingRun(unitID, unit, frame, x, z, tag, gx, gz)
	local field = planeField
	local far = distanceAt(field, gx, gz)
	if far <= 0 or far - EDGE >= turnRoom(unit) then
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
		Spring.GiveOrderToUnit(unitID, CMD.REMOVE, { tag }, 0)
		return
	end
	run.count = run.count + 1
	local nx, nz = outward(field, gx, gz)
	-- Along the edge, on the side that the plane is on, or the other if it is not
	-- free.
	local ax, az = -nz, nx
	if (x - gx) * ax + (z - gz) * az < 0 then
		ax, az = -ax, -az
	end
	for way = 1, -1, -2 do
		local px, pz = gx + ax * ASIDE * way, gz + az * ASIDE * way
		if px > 16 and pz > 16 and px < mapX - 16 and pz < mapZ - 16 and lineFree(field, px, pz, gx, gz, EDGE / 2) then
			run.flying, run.nearest = frame, huge
			insertMoves(unitID, { { x = px, z = pz } })
			return
		end
	end
	run.flying, run.nearest = frame, huge
end

-- How long an aircraft may try to do something in a building before its order goes. An
-- attack goes at once.
local STUCK_LIMIT = 300

local function sweepAircraft(unitID, unit, frame, x, z)
	if not gunshipField or MoveCtrl.IsEnabled(unitID) then
		return
	end
	local id, _, tag, a, b, c = spGetUnitCurrentCommand(unitID)
	local gx, _, gz, target = orderPlace(id, a, b, c)
	if not gx or target == unitID then
		return
	end
	if not PLACES[id] and built(gx, gz) then
		-- Orders of the game's own come here too. Splinter Faction puts one in place of
		-- the engine's for loading and unloading.
		if not REFUSED[id] or REFUSED[id]:find("^UNLOAD") then
			if unit.stuckTag ~= tag then
				unit.stuckTag, unit.stuckSince = tag, frame
			end
			if frame - unit.stuckSince < STUCK_LIMIT then
				return
			end
		end
		counts.ordersRefused = counts.ordersRefused + 1
		Spring.GiveOrderToUnit(unitID, CMD.REMOVE, { tag }, 0)
		return
	end
	if unit.way and passCorner(unitID, unit, x, z, tag, gx, gz) then
		return
	end
	if unit.bomber and id == CMD.ATTACK then
		bombingRun(unitID, unit, frame, x, z, tag, gx, gz)
		if select(3, spGetUnitCurrentCommand(unitID)) ~= tag then
			return
		end
	end
	-- The one number of an order of the game's own need not be a unit.
	if not target or REFUSED[id] or id == CMD.GUARD then
		goRound(unitID, unit, frame, x, z, gx, gz)
	end
end

-- The edge, in every frame. The furthest that an aircraft has to look ahead.
local function holdAtEdge(unitID, unit)
	local x, y, z = spGetUnitPosition(unitID)
	if not x or Spring.GetUnitTransporter(unitID) then
		return
	end
	local field = fieldAt(unit, x, z)
	local d = distanceAt(field, x, z) - EDGE
	if d > unit.reach then
		unit.side, unit.climb = nil, nil
		return
	end
	local vx, vy, vz = spGetUnitVelocity(unitID)
	local steered = MoveCtrl.IsEnabled(unitID)
	-- Lua that lets an aircraft fall adds to its speed down in every frame, also while it
	-- still climbs from before. Lua cannot read the engine's own mark for a crash then.
	local drops = steered and unit.climb ~= nil and vy < unit.climb - 0.02
	unit.climb = steered and vy or nil
	if d <= EARLY then
		local falls = steered and (vy < -0.5 or drops)
		if not falls and not steered then
			falls = Spring.GetUnitMoveTypeData(unitID).aircraftState == "crashing"
		end
		if falls then
			counts.wrecksBurst = counts.wrecksBurst + 1
			Spring.DestroyUnit(unitID, false, false)
			return
		end
	end
	if steered then
		return
	end
	local nx, nz = outward(field, x, z)
	if not unit.plane then
		local wx, wz, slower = gunshipSpeed(d, nx, nz, vx, vz)
		if slower then
			counts.brakes = counts.brakes + 1
			Spring.SetUnitVelocity(unitID, wx, vy, wz)
		end
		return
	end
	local front, _, right = Spring.GetUnitVectors(unitID)
	local turn
	turn, unit.side = planeTurn(d, nx, nz, vx, vz, -right[2], right[1], right[3], unit.side)
	if turn ~= 0 then
		counts.turns = counts.turns + 1
		-- About the vertical, so that the plane keeps its bank, its climb and its speed.
		local c, s = cos(turn), sin(turn)
		vx, vz = vx * c - vz * s, vx * s + vz * c
		Spring.SetUnitVelocity(unitID, vx, vy, vz)
		-- The nose goes to where the plane flies and not just as far as the speed turned.
		-- The engine yaws it to the goal in every frame, some planes by more than the turn
		-- here, and pulls the speed after the nose.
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
end

-- Aircraft that have nothing to do look for a place to land, and near a building
-- that place may be in it. Give them one.
local LAND_NEAR = 400
local LAND_PLANE, LAND_GUNSHIP = EDGE + 350, EDGE + 80
local idle = {}

function gadget:UnitIdle(unitID)
	local unit = units[unitID]
	if unit and unit.flies and parts.air and gunshipField then
		idle[unitID] = true
	end
end

local function landIdle()
	for unitID in pairs(idle) do
		idle[unitID] = nil
		local unit = units[unitID]
		if unit and flying[unitID] and not spGetUnitCurrentCommand(unitID) and not MoveCtrl.IsEnabled(unitID) then
			local x, _, z = spGetUnitPosition(unitID)
			local field = fieldOf(unit)
			local states = Spring.GetUnitStates(unitID)
			if x and distanceAt(field, x, z) - EDGE < LAND_NEAR and not (states and states.autoland == false) then
				local lx, lz = placeOutside(field, x, z, unit.plane and LAND_PLANE or LAND_GUNSHIP, mapX, mapZ)
				if not lx then
					lx, lz = placeOutside(gunshipField, x, z, LAND_GUNSHIP, mapX, mapZ)
				end
				if lx then
					counts.landings = counts.landings + 1
					Spring.SetUnitLandGoal(unitID, lx, spGetGroundHeight(lx, lz), lz)
				end
			end
		end
	end
end

-- An aircraft that a mission, a change of type or a cheat makes in a closed room
-- is set down beside the building.
local newAircraft = {}

local function setDown()
	for unitID in pairs(newAircraft) do
		newAircraft[unitID] = nil
		local x, _, z = spGetUnitPosition(unitID)
		if x and not Spring.GetUnitTransporter(unitID) and built(x, z) then
			local ox, oz = placeOutside(gunshipField, x, z, LAND_GUNSHIP, mapX, mapZ)
			if ox then
				counts.putBack = counts.putBack + 1
				Spring.SetUnitVelocity(unitID, 0, 0, 0)
				Spring.SetUnitPosition(unitID, ox, oz)
			end
		end
	end
end

function gadget:UnitEnteredAir(unitID)
	local unit = units[unitID]
	if not unit then
		return
	end
	if unit.flies then
		flying[unitID] = true
	else
		unit.loose = true
	end
end

function gadget:UnitLeftAir(unitID)
	flying[unitID] = nil
end

-- Units come and go -------------------------------------------------------------

local function addUnit(unitID, unitDefID)
	if units[unitID] then
		return
	end
	local def = UnitDefs[unitDefID]
	local unit = {
		def = unitDefID,
		ally = Spring.GetUnitAllyTeam(unitID),
		flies = def.canFly == true,
		plane = def.canFly == true and def.isStrafingAirUnit == true,
		bomber = def.isBomberAirUnit == true,
		sees = Spring.GetUnitSensorRadius(unitID, "los") or def.sightDistance or 0,
		speed = (def.speed or 0) / GAME_SPEED,
	}
	unit.reach = unit.plane and max(500, TURN * unit.speed * 1.2) or 200
	for n = 1, #def.weapons do
		unit.weapons = unit.weapons or {}
		unit.weapons[n] = { n, def.weapons[n].weaponDef }
	end
	units[unitID] = unit
	local sweep = sweeps[unitID % SWEEP]
	sweep[#sweep + 1] = unitID
	if unit.flies then
		local x, y, z = spGetUnitPosition(unitID)
		if x and y - spGetGroundHeight(x, z) > 10 then
			flying[unitID] = true
		end
		if not Spring.GetUnitIsBeingBuilt(unitID) then
			newAircraft[unitID] = true
		end
	end
	return unit
end

function gadget:UnitCreated(unitID, unitDefID)
	addUnit(unitID, unitDefID)
	-- The eye is lowered with the next sweep, when the game's own gadgets have
	-- changed what they want to change.
end

function gadget:UnitFinished(unitID)
	local unit = units[unitID]
	if unit and unit.flies then
		newAircraft[unitID] = true
	end
end

function gadget:UnitGiven(unitID)
	if units[unitID] then
		units[unitID].ally = Spring.GetUnitAllyTeam(unitID)
	end
end

function gadget:UnitDestroyed(unitID)
	if units[unitID] then
		units[unitID] = nil
		drop(sweeps[unitID % SWEEP], unitID)
	end
	flying[unitID], idle[unitID], newAircraft[unitID] = nil, nil, nil
end

local function sweepUnit(unitID, frame)
	local unit = units[unitID]
	local x, y, z = spGetUnitPosition(unitID)
	if not x then
		return
	end
	unit.sees = Spring.GetUnitSensorRadius(unitID, "los") or unit.sees
	if unit.flies then
		if parts.air and flying[unitID] then
			sweepAircraft(unitID, unit, frame, x, z)
		end
	else
		if parts.eyes then
			lowerEye(unitID, unit)
		end
		if parts.thrown then
			putBack(unitID, unit, x, y, z)
		end
	end
	hideOrShow(unitID, unit, x, y, z)
	if unit.weapons then
		if parts.targets then
			dropTargets(unitID, unit)
		end
		if parts.approach and not unit.flies then
			approach(unitID, unit)
		end
	end
end

function gadget:GameFrame(frame)
	local sweep = sweeps[frame % SWEEP]
	for n = #sweep, 1, -1 do
		if sweep[n] then
			sweepUnit(sweep[n], frame)
		end
	end
	if parts.air and gunshipField then
		for unitID in pairs(flying) do
			local unit = units[unitID]
			if unit then
				holdAtEdge(unitID, unit)
			end
		end
		landIdle()
		setDown()
	end
	if frame % KEEP == 0 then
		for id, blast in pairs(blasts) do
			if frame - blast.frame > KEEP then
				blasts[id] = nil
			end
		end
		local later = {}
		for _, old in ipairs(oldShots) do
			if frame - old.frame <= KEEP then
				later[#later + 1] = old
			elseif shots[old.id] == old.shot then
				shots[old.id] = nil
			end
		end
		oldShots = later
	end
end

-- ---------------------------------------------------------------------------
-- What other Lua may ask
--
-- Call it from any synced Lua as Script.LuaGaia.CoilboxWalls(what, ...), after a
-- look at Script.LuaGaia("CoilboxWalls"), which is false on a map without rooms.

local DOOR_STATES = { open = true, shut = true, barrier = true, broken = true }

local function useGrid(data)
	grid = newGrid(data)
	planeField = newField(grid, PLANE_GAP)
	gunshipField = newField(grid)
end

local asks = {}

-- "door", id, state: says that a door is now open, shut, a barrier or broken. It
-- changes what units see through and shoot through from the next line on. The
-- caller moves the ground and the model. Gives false for a door or a state that it
-- does not know.
function asks.door(id, state)
	local door = grid.doors[id]
	if not door or not DOOR_STATES[state] then
		return false
	end
	door.state = state
	answers = {}
	return true
end

-- "doorState", id: the state of a door, or nil.
function asks.doorState(id)
	return grid.doors[id] and grid.doors[id].state
end

-- "free", ax, az, bx, bz: whether nothing solid is between two places.
function asks.free(ax, az, bx, bz)
	return trace(grid, ax, az, bx, bz, false) == nil
end

-- "building", x, z, plane: how far a place is from the nearest building, below 0
-- inside. With `plane`, gaps that are too narrow for planes count as built.
function asks.building(x, z, plane)
	local field = plane and planeField or gunshipField
	return field and distanceAt(field, x, z)
end

-- "part", name, on: turns a part of the gadget on or off. The names are in
-- `parts`.
function asks.part(name, on)
	if parts[name] == nil then
		return false
	end
	parts[name] = on == true
	if name == "eyes" then
		for id, unit in pairs(units) do
			if on then
				lowerEye(id, unit)
			else
				raiseEye(id, unit)
			end
		end
	end
	return true
end

-- "counts": how often each thing happened since the start.
function asks.counts()
	local copy = {}
	for name, count in pairs(counts) do
		copy[name] = count
	end
	return copy
end

-- "grid", data: takes another table of rooms in place of the map's, as `newGrid`
-- reads it.
function asks.grid(data)
	useGrid(data)
	answers = {}
	return true
end

local function CoilboxWalls(what, ...)
	if asks[what] then
		return asks[what](...)
	end
	return nil
end

function gadget:Initialize()
	if not VFS.FileExists(ROOMS, VFS.MAP) then
		gadgetHandler:RemoveGadget()
		return
	end
	useGrid(VFS.Include(ROOMS, {}, VFS.MAP))
	gadgetHandler:RegisterGlobal("CoilboxWalls", CoilboxWalls)
	for _, ally in ipairs(Spring.GetAllyTeamList()) do
		allyTeams[#allyTeams + 1] = ally
	end
	for id, def in pairs(WeaponDefs) do
		flights[id] = flightOf(def)
		Script.SetWatchWeapon(id, true)
	end
	for id, def in pairs(UnitDefs) do
		for _, option in ipairs(def.buildOptions or {}) do
			if def.isFactory and UnitDefs[option] and UnitDefs[option].canFly then
				makesAircraft[id] = true
			end
		end
	end
	for _, unitID in ipairs(Spring.GetAllUnits()) do
		addUnit(unitID, Spring.GetUnitDefID(unitID))
	end
	Spring.Echo("Coilbox walls: on")
end

function gadget:Shutdown()
	gadgetHandler:DeregisterGlobal("CoilboxWalls")
	for unitID, unit in pairs(units) do
		raiseEye(unitID, unit)
		for ally in pairs(unit.hidden or {}) do
			Spring.SetUnitLosMask(unitID, ally, SHOW_MASK)
		end
	end
end

-- For walls_test.lua.
gadget.internals = {
	newGrid = newGrid,
	kindAt = kindAt,
	trace = trace,
	stopped = stopped,
	hurts = hurts,
	arc = arc,
	newField = newField,
	distanceAt = distanceAt,
	outward = outward,
	placeOutside = placeOutside,
	lineFree = lineFree,
	wayRound = wayRound,
	planeTurn = planeTurn,
	gunshipSpeed = gunshipSpeed,
	EDGE = EDGE,
	PLANE_GAP = PLANE_GAP,
}
