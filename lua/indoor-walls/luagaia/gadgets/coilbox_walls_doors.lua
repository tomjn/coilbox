-- Written by coilbox from the map project. Edits here are overwritten.
--
-- Opens and shuts the doors of an indoor map. A door has one feature for its leaves, one for the
-- foot of its barrier and one for each colour of its lamps. All of them stay for the whole match,
-- and what does not show is under the floor. The ground behind the leaves rises and sinks with
-- them, because it is what stops units.
--
-- Nothing in the map asks for that. A mission does, or other Lua:
--
--   Script.LuaGaia.CoilboxWalls("moveDoor", id, state, how)
--     state  "open", "shut" or "barrier"
--     how    may be left out. { blocked = "crush" } destroys what stands in the doorway, where a
--            door waits for it otherwise. { now = true } moves the door in one frame, and does not
--            look at what is in the doorway
--     Gives false for a door that is not there or is broken, for another state, and on a map whose
--     ground cannot change. An order takes the place of the last one, also on the way.
--   Script.LuaGaia.CoilboxWalls("doorIs", id)
--     Gives { state =, going = }, or nil. `going` is the state that it is on the way to.
--
-- In some games bots walk over ground of the height of a barrier. So while the ground of a door is
-- up it also has the terrain type "Coilbox barrier", on which no unit moves. Compile adds that to
-- the types in mapinfo.lua. Without it the height alone has to do.
--
-- The state of a door is in the game's rules parameter coilbox_door_<id>, and the one that it is
-- on the way to in coilbox_door_<id>_going.
--
-- It works on the grid that `coilbox_walls.lua` reads, and does nothing without that gadget. It
-- needs two more fields of each door in mapconfig/coilbox_rooms.lua:
--
--   leaf    the ground that rises, as the corners of a rectangle in order, { { x, z }, ... }. The
--           first two are on one side of the door, from jamb to jamb
--   parts   { leaf =, bar =, open =, shut =, broken = }, the last three for the lamps. Each is a
--           feature of the map, { name, x, z }

function gadget:GetInfo()
	return {
		name = "Coilbox walls: doors",
		desc = "Opens and shuts the doors of an indoor map",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		-- After the one for aircraft, which counts the changes of doors.
		layer = 2,
		enabled = true,
	}
end

if not gadgetHandler:IsSyncedCode() then
	return false
end

local ROOMS = "mapconfig/coilbox_rooms.lua"
local PARAM = "coilbox_door_"
local BARRIER = "Coilbox barrier"

local abs, min, max, sqrt = math.abs, math.min, math.max, math.sqrt
local ceil, floor = math.ceil, math.floor

local SQUARE = Game.squareSize
-- The side of a square of the map of terrain types.
local TYPED = SQUARE * 2

-- How high the ground of a door is over the floor in each state, in elmos. That of a barrier stops
-- units, and nobody's view.
local RAISED = { open = 0, broken = 0, barrier = 16, shut = 48 }
-- The ground moves by this much at a time, always behind what hides it.
local STEP = 16
-- How far a leaf and a bar move in a frame. The door that a cargo hall has is heavier than others.
-- The ground of a door goes from jamb to jamb, and from this length on it is such a door. That of
-- a door of 192 is 254 long, and that of one of 320 is 382.
local SPEED, HEAVY_SPEED, HEAVY = 2, 1, 320
-- How high the two hide the ground, and how far they sink. The leaves are 54 high and the bar 24,
-- of which the last 4 are only a strip of light.
local LEAF_HIGH, LEAF_DOWN = 54, 56
local BAR_HIGH, BAR_DOWN = 20, 26
-- The lamps of the widest door reach 92.
local LAMP_DOWN = 95

-- How far from the line of a door its ground reaches: half of what rises, and the slope down to
-- the next point of the heightmap.
local REACH = 12 + SQUARE
-- A door that waits looks again after this many frames.
local LOOK = 10
-- The ground of a map is off by less than this, because its file has 65,536 heights.
local NEARLY = 0.1

-- What `coilbox_walls.lua` gives. Its grid can be replaced, so it is read from here each time.
local walls
-- The grid that all doors were last put into their state on.
local settledFor

-- The doors in the order of the file, and by their id.
--   x, z            the middle of the ground that rises
--   ux, uz, half    the way along the door, and half of how long that ground is
--   speed           how far its leaf and its bar move in a frame
--   points          the points of the heightmap in it: x, z, x, z and so on
--   squares         the middles of the squares of the type map round those, in the same way
--   floorType       the terrain type of its floor
--   state           what the grid of the walls has
--   goal            what it is on the way to, or the same
--   moves           whether it is on the way
--   waits           true while something is in the doorway, and then `lookAt` is the next look
--   crush           whether it destroys what is in the doorway
--   ground          how high its ground is over the floor
--   leaf, bar, open, shut, broken
--                   its features: { x =, z =, y = height over the floor, v = speed, id = }
local doors, byId = {}, {}
local KINDS = { "leaf", "bar", "open", "shut", "broken" }
local LAMPS = { "open", "shut", "broken" }
-- How many of them move.
local moving = 0
-- The parts by the number of their FeatureDef, and by the feature that is there now.
local partsOf, partAt = {}, {}

-- ---------------------------------------------------------------------------
-- The ground

-- The points of the heightmap in a rectangle or on its side. It has to find the same ones as
-- `is_inside` in room_ground/heights.rs, which raises the ground of a door that starts shut. Both
-- are tested against shared/door-ground.json.
local function pointsIn(corners)
	local x1, z1, x2, z2 = math.huge, math.huge, -math.huge, -math.huge
	for n = 1, 4 do
		x1, x2 = min(x1, corners[n][1]), max(x2, corners[n][1])
		z1, z2 = min(z1, corners[n][2]), max(z2, corners[n][2])
	end
	local points = {}
	for z = ceil(z1 / SQUARE) * SQUARE, floor(z2 / SQUARE) * SQUARE, SQUARE do
		for x = ceil(x1 / SQUARE) * SQUARE, floor(x2 / SQUARE) * SQUARE, SQUARE do
			local left, right = false, false
			for n = 1, 4 do
				local a, b = corners[n], corners[n % 4 + 1]
				local turn = (b[1] - a[1]) * (z - a[2]) - (b[2] - a[2]) * (x - a[1])
				left, right = left or turn > 0, right or turn < 0
			end
			if left ~= right then
				points[#points + 1] = x
				points[#points + 1] = z
			end
		end
	end
	return points
end

local function setAll(set, points, y)
	for n = 1, #points, 2 do
		set(points[n], points[n + 1], y)
	end
end

-- The number of the terrain type that no unit can enter, or nil.
local barrierType

local function findBarrierType()
	for n = 0, 255 do
		-- The number comes first, and an older engine gives the name alone.
		local a, b = Spring.GetTerrainTypeData(n)
		if a == BARRIER or b == BARRIER then
			return n
		end
	end
end

-- The squares of 16 with any ground that is up or slopes down from it, so that no unit slips
-- through at a corner.
local function squaresOf(points)
	local squares, has = {}, {}
	for n = 1, #points, 2 do
		for dz = -4, 4, 8 do
			for dx = -4, 4, 8 do
				local x, z = floor((points[n] + dx) / TYPED), floor((points[n + 1] + dz) / TYPED)
				local key = x .. " " .. z
				if not has[key] and x >= 0 and z >= 0 and x * TYPED < Game.mapSizeX and z * TYPED < Game.mapSizeZ then
					has[key] = true
					squares[#squares + 1] = (x + 0.5) * TYPED
					squares[#squares + 1] = (z + 0.5) * TYPED
				end
			end
		end
	end
	return squares
end

-- Opens or closes the ground of a door for units.
local function close(door, isUp)
	if not barrierType or door.closed == isUp then
		return
	end
	door.closed = isUp
	local squares = door.squares
	if not door.floorType then
		-- The engine tells what was there. It is kept, because later that can be the barrier itself.
		local name = PARAM .. door.id .. "_floor"
		door.floorType = Spring.GetGameRulesParam(name)
		if not door.floorType and not isUp then
			return
		elseif not door.floorType then
			local x, z = squares[1], squares[2]
			door.floorType = Spring.SetMapSquareTerrainType(x, z, barrierType)
			Spring.SetMapSquareTerrainType(x, z, door.floorType)
			Spring.SetGameRulesParam(name, door.floorType)
		end
	end
	for n = 1, #squares, 2 do
		Spring.SetMapSquareTerrainType(squares[n], squares[n + 1], isUp and barrierType or door.floorType)
	end
end

-- Whether some ground sank since the players' pictures of it were last brought up to date.
local hasSunk = false

-- Puts the ground of a door at a height over the floor.
--
-- The original height comes first and in the same frame. The gadget that keeps the ground of the
-- map as it was puts back what differs from that.
local function lay(door, high)
	local y = walls.grid.height + high
	door.ground = high
	close(door, high > 0)
	Spring.SetOriginalHeightMapFunc(setAll, Spring.SetOriginalHeightMap, door.points, y)
	Spring.SetHeightMapFunc(setAll, Spring.SetHeightMap, door.points, y)
end

-- Whether the ground of a door is where the gadget has it.
local function isLaid(door)
	local y, points = walls.grid.height + door.ground, door.points
	for n = 1, #points, 2 do
		local x, z = points[n], points[n + 1]
		if abs(Spring.GetGroundHeight(x, z) - y) > NEARLY or abs(Spring.GetGroundOrigHeight(x, z) - y) > NEARLY then
			return false
		end
	end
	return true
end

-- A player sees the ground as it was when they last looked at it, and the features as they are. So
-- a door that opened out of their sight would be a bare ridge. A team that sees everything for a
-- moment gets the ground as it is now. No unit is seen by that, because it ends in the same call.
local function showGround()
	for _, ally in ipairs(Spring.GetAllyTeamList()) do
		if not Spring.GetGlobalLos(ally) then
			Spring.SetGlobalLos(ally, true)
			Spring.SetGlobalLos(ally, false)
		end
	end
	hasSunk = false
end

-- ---------------------------------------------------------------------------
-- The features

-- With MoveCtrl on, the engine neither lifts a feature out of the ground nor lets it fall.
local function put(part, y)
	part.y, part.v = y, 0
	if part.id then
		Spring.SetFeatureMoveCtrl(part.id, true, 0, 0, 0, 0, 0, 0)
		Spring.SetFeaturePosition(part.id, part.x, walls.grid.height + y, part.z)
	end
end

local function drive(part, v)
	if v == part.v then
		return
	elseif v == 0 then
		put(part, part.y)
		return
	end
	part.v = v
	if part.id then
		Spring.SetFeatureMoveCtrl(part.id, true, 0, v, 0, 0, 0, 0)
	end
end

local function light(door, lit)
	if door.lit ~= lit then
		door.lit = lit
		for _, kind in ipairs(LAMPS) do
			put(door[kind], kind == lit and 0 or -LAMP_DOWN)
		end
	end
end

-- A piece that a game deleted comes back as a new feature on the floor.
function gadget:FeatureCreated(featureID)
	local list = partsOf[Spring.GetFeatureDefID(featureID)]
	if not list then
		return
	end
	local x, _, z = Spring.GetFeaturePosition(featureID)
	for n = 1, #list do
		local part = list[n]
		if abs(part.x - x) < 1 and abs(part.z - z) < 1 then
			part.id, partAt[featureID] = featureID, part
			local v = part.v
			put(part, part.y)
			drive(part, v)
			return
		end
	end
end

function gadget:FeatureDestroyed(featureID)
	local part = partAt[featureID]
	if part then
		partAt[featureID] = nil
		if part.id == featureID then
			part.id = nil
		end
	end
end

-- ---------------------------------------------------------------------------
-- The doorway

-- Whether something is over the ground of a door, by its middle and how far it reaches along the
-- door and across it.
local function isOver(door, x, z, along, across)
	local dx, dz = x - door.x, z - door.z
	return abs(dx * door.ux + dz * door.uz) < door.half + along and abs(dx * door.uz - dz * door.ux) < REACH + across
end

-- The rectangle round the ground of a door, and `more` on each side.
local function around(door, more)
	local rx = door.half * abs(door.ux) + REACH * abs(door.uz) + more
	local rz = door.half * abs(door.uz) + REACH * abs(door.ux) + more
	return door.x - rx, door.z - rz, door.x + rx, door.z + rz
end

-- The longest side of all units. The radius of a unit is less.
local longest = 0

-- Whether a unit is in the doorway. The ground may not rise under one, because it would be stuck
-- on top.
local function isInDoorway(door, unitID)
	local x, y, z = Spring.GetUnitPosition(unitID)
	if not x or Spring.GetUnitIsDead(unitID) then
		return false
	end
	local def = UnitDefs[Spring.GetUnitDefID(unitID)]
	-- A gunship in a room flies a little higher than a door, and reaches down into it.
	local radius = Spring.GetUnitRadius(unitID)
	if y - (def.canFly and radius or 0) >= walls.grid.height + door.top then
		return false
	elseif not def.isImmobile then
		-- A tall unit has a radius of up to three times its footprint. That of an aircraft can be far
		-- smaller than its wings.
		local reach = def.canFly and radius or min(radius, max(def.xsize, def.zsize) * SQUARE / 2)
		return isOver(door, x, z, reach, reach)
	end
	-- Nobody builds closer than 32 to the line of a door. The radius of a building is more than its
	-- footprint, so by that one beside the doorway would hold the door open.
	local hx, hz = def.xsize * SQUARE / 2, def.zsize * SQUARE / 2
	if (Spring.GetUnitBuildFacing(unitID) or 0) % 2 == 1 then
		hx, hz = hz, hx
	end
	local ux, uz = abs(door.ux), abs(door.uz)
	return isOver(door, x, z, hx * ux + hz * uz, hx * uz + hz * ux)
end

-- Whether the door has to wait. One that crushes never does.
local function isBlocked(door)
	local found = {}
	local x1, z1, x2, z2 = around(door, longest)
	for _, unitID in ipairs(Spring.GetUnitsInRectangle(x1, z1, x2, z2)) do
		if isInDoorway(door, unitID) then
			if not door.crush then
				return true
			end
			found[#found + 1] = unitID
		end
	end
	for _, unitID in ipairs(found) do
		-- One can take another with it.
		if Spring.ValidUnitID(unitID) then
			Spring.DestroyUnit(unitID)
		end
	end
	return false
end

-- Destroys what lies in the doorway. It would ride up on the ground and stand on the leaves.
local function clearWrecks(door)
	local x1, z1, x2, z2 = around(door, 0)
	for _, featureID in ipairs(Spring.GetFeaturesInRectangle(x1, z1, x2, z2)) do
		local x, _, z = Spring.GetFeaturePosition(featureID)
		if
			x
			and isOver(door, x, z, 0, 0)
			and not FeatureDefs[Spring.GetFeatureDefID(featureID)].customParams.coilbox_piece
		then
			Spring.DestroyFeature(featureID)
		end
	end
end

-- ---------------------------------------------------------------------------
-- How a door moves

local function setState(door, state)
	door.state = state
	-- The gadget for aircraft puts its own function in here, so it is read each time.
	walls.asks.door(door.id, state)
	Spring.SetGameRulesParam(PARAM .. door.id, state)
end

local function noteGoing(door)
	Spring.SetGameRulesParam(PARAM .. door.id .. "_going", door.goal ~= door.state and door.goal or nil)
end

local function setMoves(door, moves)
	if door.moves ~= moves then
		door.moves = moves
		moving = moving + (moves and 1 or -1)
	end
end

local isFixedSaid = false
local function sayFixed()
	if not isFixedSaid then
		isFixedSaid = true
		Spring.Echo("Coilbox walls: the ground of this map cannot change, so its doors stay as they are")
	end
end

-- Puts the features of a door where its state has them.
local function pose(door)
	put(door.leaf, door.state == "shut" and 0 or -LEAF_DOWN)
	put(door.bar, door.state == "barrier" and 0 or -BAR_DOWN)
	door.lit = nil
	light(door, door.state == "barrier" and "shut" or door.state)
end

-- Puts all of a door into its state at once. A map has no ground under a barrier.
local function place(door)
	setState(door, door.state)
	noteGoing(door)
	pose(door)
	door.ground = RAISED[door.state]
	close(door, door.ground > 0)
	if isLaid(door) then
		return
	elseif not Game.mapDamage then
		sayFixed()
		return
	end
	if door.ground > 0 then
		clearWrecks(door)
	end
	hasSunk = true
	lay(door, door.ground)
end

-- One frame of a door on its way.
local function step(door, frame)
	local leaf, bar, goal = door.leaf, door.bar, door.goal
	-- What the engine did since the last frame.
	leaf.y, bar.y = leaf.y + leaf.v, bar.y + bar.v
	local leafTop, barTop = leaf.y + LEAF_HIGH, bar.y + BAR_HIGH
	local top = max(leafTop, barTop)

	-- The ground is down, so a unit can be in the doorway. The door looks before it starts, and again
	-- before the ground rises.
	if goal == "open" or door.ground > 0 then
		door.waits = false
	elseif door.waits then
		if frame >= door.lookAt then
			door.waits, door.lookAt = isBlocked(door), frame + LOOK
		end
	elseif top >= STEP and isBlocked(door) then
		door.waits, door.lookAt = true, frame + LOOK
	end
	if door.waits then
		goal = "open"
	end

	local want = RAISED[goal]
	if door.ground < want and top >= door.ground + STEP then
		clearWrecks(door)
		lay(door, door.ground + STEP)
	elseif door.ground > want and top <= door.ground then
		lay(door, door.ground - STEP)
		-- A leaf hides what is left until then.
		hasSunk = hasSunk or door.ground == want
	end

	-- The state changes here alone, for all that ask. Whenever the ground is up it is a state that
	-- keeps units at a distance.
	local state = door.state
	if goal == "open" then
		state = door.ground == 0 and "open" or state
	elseif goal == "barrier" then
		state = door.ground == STEP and "barrier" or state
	elseif door.ground >= STEP and leafTop >= STEP then
		state = "shut"
	end
	if state ~= door.state then
		setState(door, state)
		noteGoing(door)
	end

	-- Of the leaf and the bar one takes the place of the other only when that one hides the ground.
	local speed, leafV, barV = door.speed, 0, 0
	if goal == "shut" then
		leafV = leaf.y < 0 and speed or 0
	elseif leaf.y > -LEAF_DOWN and (goal == "open" or barTop >= STEP) then
		leafV = -speed
	end
	if goal == "barrier" then
		barV = bar.y < 0 and speed or 0
	elseif bar.y > -BAR_DOWN and (goal == "open" or leafTop >= BAR_HIGH) then
		barV = -speed
	end
	drive(leaf, leafV)
	drive(bar, barV)
	light(door, goal == "open" and "open" or "shut")

	if door.state == door.goal and not door.waits and leafV == 0 and barV == 0 then
		setMoves(door, false)
	end
end

local function moveDoor(id, state, how)
	local door = byId[id]
	if not door or not RAISED[state] or state == "broken" or door.state == "broken" then
		return false
	end
	if not Game.mapDamage then
		sayFixed()
		return false
	end
	door.goal = state
	door.crush = how ~= nil and how.blocked == "crush"
	if how and how.now then
		door.state, door.waits = state, false
		setMoves(door, false)
		place(door)
	elseif door.moves or door.state ~= state then
		door.waits, door.lookAt = door.ground == 0 and state ~= "open", 0
		setMoves(door, true)
		noteGoing(door)
	end
	return true
end

local function doorIs(id)
	local door = byId[id]
	if door then
		return { state = door.state, going = door.goal ~= door.state and door.goal or nil }
	end
	local state = walls.asks.doorState(id)
	return state and { state = state }
end

function gadget:GameFrame(frame)
	if settledFor ~= walls.grid then
		-- The first frame, or the first after somebody gave the walls another grid.
		settledFor = walls.grid
		for n = 1, #doors do
			place(doors[n])
		end
	end
	if moving > 0 then
		for n = 1, #doors do
			if doors[n].moves then
				step(doors[n], frame)
			end
		end
	end
	if hasSunk then
		showGround()
	end
end

-- ---------------------------------------------------------------------------
-- When the gadget starts again

-- The engine's own kind of saved game keeps all of this. The kind that Lua writes brings no synced
-- Lua back, so on that one no gadget of any game runs.

-- Takes a door up where it was. The next frame puts it into its state, and then it moves on.
local function restore(door, state, goal, crush)
	if not RAISED[state] or not RAISED[goal] then
		return
	end
	door.state, door.goal, door.crush, door.waits = state, goal, crush, false
	door.ground = RAISED[state]
	settledFor = nil
	setMoves(door, false)
	if goal ~= state then
		door.waits, door.lookAt = goal ~= "open" and door.ground == 0, 0
		setMoves(door, true)
	end
end

-- ---------------------------------------------------------------------------

local function newDoor(data)
	local a, b, c, d = data.leaf[1], data.leaf[2], data.leaf[3], data.leaf[4]
	local dx, dz = b[1] - a[1], b[2] - a[2]
	local long = sqrt(dx * dx + dz * dz)
	local door = {
		id = data.id,
		x = (a[1] + b[1] + c[1] + d[1]) / 4,
		z = (a[2] + b[2] + c[2] + d[2]) / 4,
		ux = dx / long,
		uz = dz / long,
		half = long / 2,
		speed = long >= HEAVY and HEAVY_SPEED or SPEED,
		points = pointsIn(data.leaf),
		squares = squaresOf(pointsIn(data.leaf)),
		top = data.top or walls.grid.ceiling,
		state = data.state,
		goal = data.state,
		moves = false,
		waits = false,
		lookAt = 0,
		crush = false,
		ground = RAISED[data.state],
	}
	for _, kind in ipairs(KINDS) do
		local own = data.parts and data.parts[kind]
		local part = { x = own and own[2], z = own and own[3], y = 0, v = 0 }
		door[kind] = part
		local def = own and FeatureDefNames[own[1]:lower()]
		if def then
			partsOf[def.id] = partsOf[def.id] or {}
			table.insert(partsOf[def.id], part)
		end
	end
	return door
end

function gadget:Initialize()
	walls = GG.CoilboxWalls
	if not walls then
		gadgetHandler:RemoveGadget()
		return
	end
	barrierType = findBarrierType()
	for _, data in ipairs(VFS.Include(ROOMS, {}, VFS.MAP).doors or {}) do
		if data.leaf and RAISED[data.state] then
			local door = newDoor(data)
			doors[#doors + 1], byId[door.id] = door, door
			-- They are there when this gadget starts again in the middle of a match.
			local state = Spring.GetGameRulesParam(PARAM .. door.id)
			if state then
				restore(door, state, Spring.GetGameRulesParam(PARAM .. door.id .. "_going") or state, false)
			end
		end
	end
	if not doors[1] then
		gadgetHandler:RemoveGadget()
		return
	end
	for _, def in pairs(UnitDefs) do
		longest = max(longest, (def.xsize or 0) * SQUARE, (def.zsize or 0) * SQUARE)
	end
	-- The features move now, so that nobody sees an open door with its leaves up before the first
	-- frame. The ground waits for that.
	for n = 1, #doors do
		pose(doors[n])
	end
	for _, featureID in ipairs(Spring.GetAllFeatures()) do
		gadget:FeatureCreated(featureID)
	end
	walls.asks.moveDoor, walls.asks.doorIs = moveDoor, doorIs
end

function gadget:Shutdown()
	if walls then
		walls.asks.moveDoor, walls.asks.doorIs = nil, nil
	end
end

-- For the tests.
gadget.internals = { pointsIn = pointsIn, doors = doors, partsOf = partsOf }
