-- Written by coilbox from the map project. Edits here are overwritten.
-- GPL only: GNU GPL, version 2 or later.
--
-- The walls of an indoor map: what a solid wall stops besides movement. No unit
-- sees over one, no shot goes over one or into a closed room from outside, and no
-- blast hurts through one. The ground inside a wall is 48 elmos high and does part
-- of this. The rest is here.
--
-- `coilbox_walls_holds.lua` keeps units on their deck and buildings off the walls, and
-- `coilbox_walls_air.lua` keeps aircraft from crossing one. `GG.CoilboxWalls`, near the end, is
-- what this file gives to them.
-- What a mission may ask is in `asks`, also near the end.
--
-- It runs in LuaGaia, so it works in every game. Without a file of rooms in the map
-- it does nothing.
--
-- The file of rooms is mapconfig/coilbox_rooms.lua. It returns a table:
--
--   cell      the side of a square of the grid, in elmos: 64
--   across    how many squares there are from west to east
--   down      how many from north to south
--   height    the height of the floors, in elmos as the engine counts it
--   ceiling   how high the walls are above the floor: 57
--   rows      a string for each row of squares, from north to south. The diagonals of
--             a square cut it into four quarters. Each square has four letters, for
--             its north, east, south and west quarter:
--               .  land outside, and all that is none of the others
--               f  floor with no walls round it, a deck
--               r  floor of a room, which is closed from above
--               s  solid
--               d  a drop
--   doors     a list, which may be left out. Each door is a table:
--               id              a name or a number that no other door has
--               x1, z1, x2, z2  the ends of a line across the opening, in elmos, from
--                               solid to solid. The floor on both sides of it is `r`
--                               or `f`, also when the door is shut
--               state           "open", "shut", "barrier" or "broken"
--               top             how high the opening is above the floor. It is
--                               `ceiling` if left out
--               clear           how wide the way through is between the posts, for the
--                               wings of an aircraft. It is the length of the line if
--                               left out
--
-- Numbers in the engine's Lua are 32-bit floats, so no id is packed with another
-- and no place is compared for equality.

function gadget:GetInfo()
	return {
		name = "Coilbox walls",
		desc = "Solid walls stop sight and shots",
		author = "coilbox",
		license = "GNU GPL, v2 or later",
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

-- How far beside a shut door the engine can still take a line for one through it. Its map of sight
-- may have squares of 64, and it looks from the middle of one to the middle of another. So a line
-- is off by up to half the diagonal of a square, which is 45.
local BESIDE = 64

-- The line of a door, longer by `a` at its start and by `b` at its end.
local function longer(door, long, a, b)
	local ux, uz = (door.x2 - door.x1) / long, (door.z2 - door.z1) / long
	return { x1 = door.x1 - ux * a, z1 = door.z1 - uz * a, x2 = door.x2 + ux * b, z2 = door.z2 + uz * b }
end

-- How far solid goes on past the end of a door, along its line.
local function solidPast(grid, x, z, ux, uz)
	local far = 0
	while kindAt(grid, x + ux * (far + 2), z + uz * (far + 2)) == SOLID do
		far = far + 4
	end
	return far
end

-- Reads the table of a rooms file, as the top of this file describes it.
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
		local long = sqrt((d.x2 - d.x1) ^ 2 + (d.z2 - d.z1) ^ 2)
		local door = {
			id = d.id,
			x1 = d.x1,
			z1 = d.z1,
			x2 = d.x2,
			z2 = d.z2,
			state = d.state,
			top = d.top or data.ceiling,
			clear = d.clear or long,
		}
		grid.doors[d.id] = door
		if long > 0 then
			local ux, uz = (d.x2 - d.x1) / long, (d.z2 - d.z1) / long
			-- Where a line may go through it for the engine, and where none does while it is shut.
			door.near = longer(door, long, BESIDE, BESIDE)
			door.wall = longer(
				door,
				long,
				solidPast(grid, d.x1, d.z1, -ux, -uz),
				solidPast(grid, d.x2, d.z2, ux, uz)
			)
		end
		-- The squares it touches. It may stand on the line between two.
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
-- barrier stops shots and not sight. With `edges` a drop stops the line as solid does.
--
-- The sides of all quarters lie on four sets of parallel lines: x, z, x + z and
-- x - z, each at every whole number of squares. So the line changes quarter only
-- where it crosses one of those, and between two crossings its middle says which
-- quarter it is in. That holds at every angle.
local function trace(grid, ax, az, bx, bz, sight, leaving, edges)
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
				if k == SOLID or (edges and k == DROP) then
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
			else
				-- Beside the map is open to the sky.
				if roofed then
					gates = gates + 1
					gateAt[gates], gateTop[gates] = from, grid.ceiling
				end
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
-- that are both above the walls, as in a fight between aircraft. That does not hold
-- for an aircraft in a closed room, which is above the walls there too. The second
-- value is true when it is the roof that stops it, or the wall over a door. With `sight`
-- it is a look and not a shot, so it goes through a barrier.
local function stopped(grid, ax, ay, az, bx, by, bz, flight, leaving, sight)
	local top = grid.height + grid.ceiling
	if ay > top and by > top and kindAt(grid, ax, az) ~= ROOF and kindAt(grid, bx, bz) ~= ROOF then
		return nil
	end
	local wall = trace(grid, ax, az, bx, bz, sight, leaving)
	local roof = overGate(grid, ax, ay, az, bx, by, bz, flight)
	if roof and (not wall or roof <= wall) then
		return roof, true
	end
	return wall
end

-- Whether an explosion at e hurts a unit at v. `shot` is where the shot started
-- and how it flew, or nil for an explosion that nobody fired, such as a unit that
-- dies.
--
-- A shot that meets a wall on its way counts as exploding there, however far
-- behind it the engine says. So what comes over a wall hurts nobody behind it, and
-- what hits the near side still hurts who stands beside it.
local OVER = { climbs = true }
local function hurts(grid, shot, ex, ey, ez, vx, vy, vz)
	local leaving, spread = true, nil
	-- A tall unit is higher than the walls. What hits its head is no fight between
	-- aircraft, so it counts at the height of its feet.
	local top = grid.height + grid.ceiling
	if vy <= top and ey > top then
		ey = vy
	end
	if shot then
		local at, over = stopped(grid, shot.x, shot.y, shot.z, ex, ey, ez, shot.flight)
		if at then
			local dx, dz = ex - shot.x, ez - shot.z
			-- One elmo back, so that it is on the near side.
			at = max(0, at - 1 / max(1, sqrt(dx * dx + dz * dz)))
			ex, ez = shot.x + dx * at, shot.z + dz * at
			ey = min(ey, top - 1)
			-- What bursts on the wall over an opening does not reach through it.
			spread = over and OVER or nil
		end
		leaving = false
	end
	return stopped(grid, ex, ey, ez, vx, vy, vz, spread, leaving) == nil
end

-- Whether what is at a sees what is at b. An aircraft over open ground is in sight of
-- all that is outside too, as the engine has it. For the rest the line counts, and an
-- aircraft sees no more than a unit on the ground at the same place.
local function inSight(grid, ax, ay, az, bx, by, bz)
	if by > grid.height + grid.ceiling and kindAt(grid, ax, az) ~= ROOF and kindAt(grid, bx, bz) ~= ROOF then
		return true
	end
	return stopped(grid, ax, ay, az, bx, by, bz, nil, false, true) == nil
end

-- ---------------------------------------------------------------------------
-- The gadget

local grid

-- What works. A mission or a test can turn a part off.
local parts = {
	eyes = true, -- tall units get a lower eye
	hide = true, -- units are hidden from teams that only see them over a wall, from an aircraft
	doors = true, -- and from teams that only see them through a shut door, from the ground
	targets = true, -- units do not choose or keep a target behind solid
	shots = true, -- a shot that would cross solid is taken away
	damage = true, -- damage that came through solid is given back
	approach = true, -- a unit that was ordered to shoot at something behind solid walks on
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
}

local spGetUnitPosition = Spring.GetUnitPosition
local spValidUnitID = Spring.ValidUnitID
local spGetUnitCurrentCommand = Spring.GetUnitCurrentCommand

-- Each unit is looked at once in this many frames.
local SWEEP = 15

-- What the gadget knows of each unit.
--   def, ally           its type and its ally team
--   weapons             the numbers and types of its weapons, or nil
--   flies               whether it is an aircraft
--   middle              the height of its middle before the gadget lowered it
--   lowered             by how much
--   sees, seesAir       how far it sees units on the ground and units in the air
--   x, y, z, askedIn    where it was in the frame `askedIn`, as a viewer. That is never longer
--                       ago than a sweep
--   hidden              the ally teams that the gadget hides it from
--   carried             true while a transport has it
local units = {}
-- The same in a list for each frame of a sweep, so that their number is known.
local sweeps = {}
for n = 0, SWEEP - 1 do
	sweeps[n] = {}
end
-- The aircraft among them.
local aircraft = {}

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

-- The height that counts for a unit in a line to or from it. An aircraft in a closed room
-- flies above the walls and the doors, and still sees and shoots what a unit on the floor
-- there does. So it counts at no more than the height of an eye.
local function lineHeight(x, y, z)
	if kindAt(grid, x, z) == ROOF then
		return min(y, grid.height + EYE)
	end
	return y
end

-- Where a line to or from a unit starts or ends.
local function placeOf(unitID)
	local x, y, z = spGetUnitPosition(unitID)
	if x then
		return x, lineHeight(x, y + 10, z), z
	end
end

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

-- Hides a unit from a team, or gives it back to the engine. While it is hidden the bits
-- for sight are not the engine's.
local HIDE_MASK = { los = true, prevLos = true, contRadar = true }
local SHOW_MASK = { los = false, prevLos = false, contRadar = false }
local UNSEEN = { los = false }

-- How far one unit sees another. The engine looks for a unit in the air in a map of
-- its own. It may still take one that has just landed for one in the air, or the other
-- way round, so for an aircraft the longer way counts.
local function reachOf(viewer, unit)
	return unit.flies and max(viewer.sees, viewer.seesAir) or viewer.sees
end

-- Where a viewer is. Every unit asks about all of them, so it is asked once in a frame.
local sightFrame = 0
local function viewerPlace(id, viewer)
	if viewer.askedIn ~= sightFrame then
		viewer.askedIn = sightFrame
		viewer.x, viewer.y, viewer.z = placeOf(id)
	end
	return viewer.x, viewer.y, viewer.z
end

-- Whether the engine shows a unit to an ally team over a wall, or will soon. It lets
-- every aircraft see over walls, and lets everybody see an aircraft over them.
local SOON = 300
local function seenOverWall(ally, unit, x, y, z)
	for id, viewer in pairs(unit.flies and units or aircraft) do
		if viewer.ally == ally then
			local vx, vy, vz = viewerPlace(id, viewer)
			local reach = reachOf(viewer, unit)
			if
				vx
				and reach > 0
				and (vx - x) ^ 2 + (vz - z) ^ 2 <= (reach + SOON) ^ 2
				and not inSight(grid, vx, vy, vz, x, y, z)
			then
				return true
			end
		end
	end
	return false
end

-- Sight through a shut door. The ground in it is 24 deep, and some games have a map of sight with
-- squares of 64. Where the two do not lie well, no square is high enough to hide anything, and the
-- engine sees through the door. A wall is thick enough for every game.
--
-- Lua cannot ask how large the squares are, so this holds in every game. Where the engine hides the
-- unit itself it changes nothing that a player sees.

-- The doors that are shut now, and the furthest that any unit has seen another on the ground.
local shutDoors, furthest = {}, 0

local function findShutDoors()
	shutDoors = {}
	for _, door in pairs(grid.doors) do
		if door.state == "shut" and door.near then
			shutDoors[#shutDoors + 1] = door
		end
	end
end

-- The shut doors that a unit can be seen through, for the unit that is looked at.
local closeDoors, closeCount = {}, 0

local function findCloseDoors(x, z)
	closeCount = 0
	for n = 1, #shutDoors do
		local door = shutDoors[n]
		local line = door.near
		local dx, dz = (line.x1 + line.x2) / 2 - x, (line.z1 + line.z2) / 2 - z
		local reach = furthest + SOON + (abs(line.x2 - line.x1) + abs(line.z2 - line.z1)) / 2
		if dx * dx + dz * dz <= reach * reach then
			closeCount = closeCount + 1
			closeDoors[closeCount] = door
		end
	end
end

-- Whether the engine may show a unit to an ally team through a shut door, or will soon. It goes by
-- where each viewer was in its last sweep, so it asks the engine nothing.
local function seenThroughDoor(ally, x, z)
	for _, viewer in pairs(units) do
		if viewer.ally == ally and viewer.sees > 0 and not viewer.flies and viewer.x then
			local dx, dz, reach = viewer.x - x, viewer.z - z, viewer.sees + SOON
			if dx * dx + dz * dz <= reach * reach then
				for n = 1, closeCount do
					if doorCrossing(closeDoors[n].near, x, z, dx, dz) then
						return true
					end
				end
			end
		end
	end
	return false
end

-- How far a unit on the ground may have moved since its last sweep.
local MOVED = 64

-- Whether a viewer was too far away in its last sweep to see a unit near a shut door, or behind the
-- door or the solid that it stands in. `inSight` says the same of the second, and takes far longer.
local function isOutOfView(viewer, x, y, z)
	if not viewer.x or y > grid.height + grid.ceiling then
		return false
	end
	local dx, dz, reach = viewer.x - x, viewer.z - z, viewer.sees + MOVED
	if not viewer.flies and dx * dx + dz * dz > reach * reach then
		return true
	end
	for n = 1, closeCount do
		if doorCrossing(closeDoors[n].wall, x, z, dx, dz) then
			return true
		end
	end
	return false
end

-- Whether any unit of an ally team sees a unit with no wall between them.
local function seenByAny(ally, unit, x, y, z)
	for id, viewer in pairs(units) do
		if viewer.ally == ally and not (closeCount > 0 and isOutOfView(viewer, x, y, z)) then
			local vx, vy, vz = viewerPlace(id, viewer)
			local reach = reachOf(viewer, unit)
			if
				vx
				and (vx - x) ^ 2 + (vz - z) ^ 2 <= reach * reach
				and inSight(grid, vx, vy, vz, x, y, z)
			then
				return true
			end
		end
	end
	return false
end

local allyTeams = {}

local function show(unitID, unit, ally)
	if unit.hidden and unit.hidden[ally] then
		unit.hidden[ally] = nil
		Spring.SetUnitLosMask(unitID, ally, SHOW_MASK)
	end
end

-- The gadget only takes sight away. When a team has a free line to a unit, the engine
-- decides, because it knows about cloaks and sonar.
local function hideOrShow(unitID, unit)
	local x, y, z = viewerPlace(unitID, unit)
	-- A game may hide what a transport carries in the same way.
	if Spring.GetUnitTransporter(unitID) then
		unit.carried = true
		return
	end
	if unit.carried then
		unit.carried = nil
		for _, ally in ipairs(allyTeams) do
			show(unitID, unit, ally)
		end
	end
	closeCount = 0
	if parts.doors and not unit.flies then
		findCloseDoors(x, z)
	end
	for _, ally in ipairs(allyTeams) do
		if ally ~= unit.ally then
			if
				parts.hide
				and not Spring.GetGlobalLos(ally)
				and (seenOverWall(ally, unit, x, y, z) or closeCount > 0 and seenThroughDoor(ally, x, z))
				and not seenByAny(ally, unit, x, y, z)
			then
				unit.hidden = unit.hidden or {}
				if not unit.hidden[ally] then
					unit.hidden[ally] = true
					Spring.SetUnitLosMask(unitID, ally, HIDE_MASK)
					counts.hidden = counts.hidden + 1
				end
				Spring.SetUnitLosState(unitID, ally, UNSEEN)
			else
				show(unitID, unit, ally)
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
		local ax, ay, az = placeOf(unitID)
		local bx, by, bz = placeOf(targetID)
		if not ax or not bx then
			return false
		end
		known = stopped(grid, ax, ay, az, bx, by, bz, flight) ~= nil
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
-- does. The engine then says whose blast it was, and not which. So the blasts of each unit are
-- kept for a while, the last one in each square of 64.
--
-- They are kept by the number of the unit and outlive it, because the engine names a dead unit
-- until its death script ends. If another unit then gets the number, what burns is named for that
-- one, and the blasts of both count. When nobody has the number the engine names no attacker, and
-- that damage cannot be told from any other that Lua does.
local BURNS = 600
local burning = {}

local function keepBlast(ownerID, blast)
	local all = burning[ownerID] or {}
	burning[ownerID] = all
	all[floor(blast.x / 64) + floor(blast.z / 64) * 1024] = blast
end

local function dropBurntOut(now)
	for ownerID, all in pairs(burning) do
		for square, blast in pairs(all) do
			if now - blast.frame > BURNS then
				all[square] = nil
			end
		end
		if next(all) == nil then
			burning[ownerID] = nil
		end
	end
end

-- Whether damage in a unit's name that is from no weapon can have come to x, y, z.
local function burns(attackerID, unitID, x, y, z)
	if placeOf(attackerID) and not covered(attackerID, unitID, nil) then
		return true
	end
	local now = Spring.GetGameFrame()
	for _, blast in pairs(burning[attackerID] or {}) do
		if now - blast.frame <= BURNS and hurts(grid, blast.shot, blast.x, blast.y, blast.z, x, y, z) then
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
			if owner.flies then
				y = lineHeight(x, y, z)
			end
		end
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
		tx, ty, tz = placeOf(target)
	elseif kind == 102 then -- "f", a feature
		tx, ty, tz = Spring.GetFeaturePosition(target)
	end
	-- Beams and some others have no target yet. The engine then gives the place 0, 0, 0.
	if tx and (kind ~= 103 or tx ~= 0 or tz ~= 0) and stopped(grid, x, y, z, tx, ty, tz, flight) then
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
	if not shot and owner and not isDeath(weaponDefID, owner.def) then
		local ox, oy, oz = placeOf(ownerID)
		if ox then
			shot = { x = ox, y = oy, z = oz, flight = flights[weaponDefID] }
		end
	end
	local blast = { x = x, y = y, z = z, shot = shot, frame = Spring.GetGameFrame(), owner = ownerID }
	if ownerID then
		keepBlast(ownerID, blast)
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
	local x, y, z = placeOf(unitID)
	if not x then
		return
	end
	local other = attackerID and attackerID ~= unitID
	local named = other and units[attackerID] ~= nil
	-- The engine's own causes, such as a fall or a crash, are below 0 too. They have no
	-- attacker, or one that is right beside the unit.
	local noWeapon = not weaponDefID or weaponDefID < 0
	if noWeapon and not named and not (other and burning[attackerID]) then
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
		free = hurts(grid, blast.shot, blast.x, blast.y, blast.z, x, y, z)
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
		sees = 0,
		seesAir = 0,
	}
	for n = 1, #def.weapons do
		unit.weapons = unit.weapons or {}
		unit.weapons[n] = { n, def.weapons[n].weaponDef }
	end
	units[unitID] = unit
	if unit.flies then
		aircraft[unitID] = unit
	end
	local sweep = sweeps[unitID % SWEEP]
	sweep[#sweep + 1] = unitID
end

function gadget:UnitCreated(unitID, unitDefID)
	addUnit(unitID, unitDefID)
	-- The eye is lowered with the next sweep, when the game's own gadgets have
	-- changed what they want to change.
end

function gadget:UnitGiven(unitID)
	local unit = units[unitID]
	if unit then
		unit.ally = Spring.GetUnitAllyTeam(unitID)
		-- The engine has set the bits for every ally team anew, so it is hidden from none.
		unit.hidden = nil
	end
end

function gadget:UnitDestroyed(unitID)
	if units[unitID] then
		units[unitID], aircraft[unitID] = nil, nil
		drop(sweeps[unitID % SWEEP], unitID)
	end
end

local function sweepUnit(unitID)
	local unit = units[unitID]
	if not spGetUnitPosition(unitID) then
		return
	end
	-- What is still being built sees nothing.
	local built = not Spring.GetUnitIsBeingBuilt(unitID)
	unit.sees = built and Spring.GetUnitSensorRadius(unitID, "los") or 0
	furthest = max(furthest, unit.sees)
	unit.seesAir = built and Spring.GetUnitSensorRadius(unitID, "airLos") or 0
	if parts.eyes then
		lowerEye(unitID, unit)
	end
	hideOrShow(unitID, unit)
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
	sightFrame = frame
	for n = #sweep, 1, -1 do
		if sweep[n] then
			sweepUnit(sweep[n])
		end
	end
	if frame % KEEP == 0 then
		dropBurntOut(frame)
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

local asks = {}

-- What another gadget of the map may use. It has to have a higher layer than this one,
-- and read the table in its Initialize.
--   grid      the grid as `newGrid` made it. "grid" puts another in its place, so read
--             it from here each time. A door is in `grid.doors` by its id, with the
--             fields of the file. Its `state` changes in place
--   kindAt    kindAt(grid, x, z): what a place is, one of the numbers in `kinds`
--   kinds     { land, floor, roof, solid, drop }
--   trace     trace(grid, ax, az, bx, bz, sight, leaving, edges): where a line first
--             meets solid or a door that stops it, from 0 to 1, or nil. With `leaving` a
--             line that starts in solid may leave it. With `edges` a drop counts as solid
--   asks      what a mission may ask. A function that is put in here can be asked too
--   parts     what "part" turns on and off. Add a name for each part of your own
--   counts    what "counts" gives. Add to it in the same way
local walls = {
	kindAt = kindAt,
	kinds = { land = LAND, floor = FLOOR, roof = ROOF, solid = SOLID, drop = DROP },
	trace = trace,
	asks = asks,
	parts = parts,
	counts = counts,
}

local function useGrid(data)
	grid = newGrid(data)
	walls.grid = grid
	findShutDoors()
end

-- "door", id, state: says that a door is now open, shut, a barrier or broken. It
-- changes what units see through and shoot through from the next line on. Gives false
-- for a door or a state that it does not know.
--
-- The caller moves the ground and the model. It has to change at least 2 by 2 points
-- of the heightmap in one call of Spring.SetHeightMapFunc, or the engine updates
-- neither paths nor sight. It sets the original height to the same.
function asks.door(id, state)
	local door = grid.doors[id]
	if not door or not DOOR_STATES[state] then
		return false
	end
	door.state = state
	findShutDoors()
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
	GG.CoilboxWalls = walls
	gadgetHandler:RegisterGlobal("CoilboxWalls", CoilboxWalls)
	for _, ally in ipairs(Spring.GetAllyTeamList()) do
		allyTeams[#allyTeams + 1] = ally
	end
	for id, def in pairs(WeaponDefs) do
		flights[id] = flightOf(def)
		Script.SetWatchWeapon(id, true)
	end
	for _, unitID in ipairs(Spring.GetAllUnits()) do
		addUnit(unitID, Spring.GetUnitDefID(unitID))
	end
	Spring.Echo("Coilbox walls: on")
end

function gadget:Shutdown()
	gadgetHandler:DeregisterGlobal("CoilboxWalls")
	GG.CoilboxWalls = nil
	for unitID, unit in pairs(units) do
		raiseEye(unitID, unit)
		for ally in pairs(unit.hidden or {}) do
			Spring.SetUnitLosMask(unitID, ally, SHOW_MASK)
		end
	end
end

-- For the tests.
gadget.internals = {
	newGrid = newGrid,
	kindAt = kindAt,
	trace = trace,
	stopped = stopped,
	inSight = inSight,
	hurts = hurts,
	arc = arc,
	findCloseDoors = findCloseDoors,
	isOutOfView = isOutOfView,
}
