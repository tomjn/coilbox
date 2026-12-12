function gadget:GetInfo()
  return {
    name = "Persepolis cover",
    desc = "Stops units picking or keeping a target that a Persepolis building stands in front of",
    author = "AF",
    license = "GNU GPL, v2 or later",
    layer = 10,
    enabled = true,
  }
end

if not gadgetHandler:IsSyncedCode() then
  return
end

-- Some games let weapons fire through features, as Beyond All Reason does by
-- giving most weapons avoidFeature = false, so that wrecks and trees do not
-- block shots. Here a building would take the shot, and units on either side
-- of a corner fire into it rather than moving round, and artillery drops its
-- shells on the towers. So a weapon does not choose a target with a building
-- on its path, and drops one it chose before a building came onto it. A
-- cannon's path is its shell's arc, low or high as the engine aims it, and
-- other weapons' is a straight line. A target the player ordered stays: that
-- is the player's call. Starburst and other climbing missiles, bombs and
-- torpedoes are left alone. The parts of the towers above their plinths let
-- shots through, so only the plinths count.

-- Cells of the grid the buildings are kept in, in elmos.
local CELL = 128
-- The engine's slow update, in frames: each unit's targets are checked once
-- in this many frames, a share of the units on each.
local SWEEP = 15
-- A shell's arc is tested as straight pieces, each at most half a lot long
-- and short enough that the arc bows at most SAG elmos away from it.
local PIECE = 64
local SAG = 8
local MAX_PIECES = 64
local GAME_SPEED = Game.gameSpeed or 30

local PREFIX = "psp_"
local BOLLARDS = "psp_bollards"
local STREET = "psp_street"

local WATCHED_TYPES = {
  Cannon = true,
  BeamLaser = true,
  LaserCannon = true,
  LightningCannon = true,
  EmgCannon = true,
  Flame = true,
  DGun = true,
  Rifle = true,
  MissileLauncher = true,
}

local spGetUnitPosition = Spring.GetUnitPosition
local spGetUnitWeaponVectors = Spring.GetUnitWeaponVectors
local spGetUnitWeaponTarget = Spring.GetUnitWeaponTarget
local spGetUnitStates = Spring.GetUnitStates
local spUnitWeaponHoldFire = Spring.UnitWeaponHoldFire
local floor, max, min, abs = math.floor, math.max, math.min, math.abs

-- Building boxes, world aligned, as x0, y0, z0, x1, y1, z1.
local boxes = {}
-- The boxes in each cell, by cell index.
local cells = {}
local cellsX, cellsZ = 0, 0
local stamp, seen = 0, {}

-- For each weapon def this gadget watches, a table: a cannon has its shell's
-- speed and gravity, per frame, and high: 0 low, 1 high, 2 as the unit is set.
local watched = {}
-- Units with a watched weapon: their weapon numbers and defs.
local armed = {}
local armedList = {}

-- Only the plinths: shots pass through the parts above them.
local function isBuilding(name)
  return name:sub(1, #PREFIX) == PREFIX and name:sub(1, #BOLLARDS) ~= BOLLARDS and name:sub(1, #STREET) ~= STREET
end

-- Each building's collision box, which the engine centres on the model's
-- middle and turns with the feature, as the box round it.
local function buildGrid()
  cellsX = floor(Game.mapSizeX / CELL) + 1
  cellsZ = floor(Game.mapSizeZ / CELL) + 1
  for _, id in ipairs(Spring.GetAllFeatures()) do
    local fd = FeatureDefs[Spring.GetFeatureDefID(id)]
    if fd and isBuilding(fd.name) then
      local sx, sy, sz, ox, oy, oz = Spring.GetFeatureCollisionVolumeData(id)
      local _, _, _, mx, my, mz = Spring.GetFeaturePosition(id, true)
      local fx, _, fz, rx, _, rz = Spring.GetFeatureDirection(id)
      if sx and mx and fx then
        local hx, hy, hz = sx / 2, sy / 2, sz / 2
        local cx = mx + rx * ox + fx * oz
        local cz = mz + rz * ox + fz * oz
        local cy = my + oy
        local ex = abs(rx) * hx + abs(fx) * hz
        local ez = abs(rz) * hx + abs(fz) * hz
        local b = { cx - ex, cy - hy, cz - ez, cx + ex, cy + hy, cz + ez }
        boxes[#boxes + 1] = b
        for j = max(0, floor(b[3] / CELL)), min(cellsZ - 1, floor(b[6] / CELL)) do
          for i = max(0, floor(b[1] / CELL)), min(cellsX - 1, floor(b[4] / CELL)) do
            local k = j * cellsX + i
            local list = cells[k]
            if not list then
              list = {}
              cells[k] = list
            end
            list[#list + 1] = #boxes
          end
        end
      end
    end
  end
end

-- The part t0..t1 of a segment, starting at a and moving d, inside lo..hi on
-- one axis, or nil when there is none.
local function clip(t0, t1, a, d, lo, hi)
  if abs(d) < 1e-6 then
    if a < lo or a > hi then return nil end
    return t0, t1
  end
  local u0, u1 = (lo - a) / d, (hi - a) / d
  if u0 > u1 then u0, u1 = u1, u0 end
  t0, t1 = max(t0, u0), min(t1, u1)
  if t0 > t1 then return nil end
  return t0, t1
end

-- Whether the segment from a to b passes through a box.
local function crosses(box, ax, ay, az, bx, by, bz)
  local t0, t1 = clip(0, 1, ax, bx - ax, box[1], box[4])
  if not t0 then return false end
  t0, t1 = clip(t0, t1, az, bz - az, box[3], box[6])
  if not t0 then return false end
  return clip(t0, t1, ay, by - ay, box[2], box[5]) ~= nil
end

local function testCell(i, j, ax, ay, az, bx, by, bz)
  if i < 0 or j < 0 or i >= cellsX or j >= cellsZ then return false end
  local list = cells[j * cellsX + i]
  if not list then return false end
  for n = 1, #list do
    local k = list[n]
    if seen[k] ~= stamp then
      seen[k] = stamp
      if crosses(boxes[k], ax, ay, az, bx, by, bz) then return true end
    end
  end
  return false
end

-- Whether a building stands on the line from a to b. The line walks the grid
-- cell by cell, testing each building box in the cells it passes once.
local function blocked(ax, ay, az, bx, by, bz)
  -- Lua numbers are 32-bit floats here, which stop counting at 2^24.
  if stamp >= 1000000 then
    stamp, seen = 0, {}
  end
  stamp = stamp + 1
  local i, j = floor(ax / CELL), floor(az / CELL)
  local ei, ej = floor(bx / CELL), floor(bz / CELL)
  local dx, dz = bx - ax, bz - az
  local si = dx > 0 and 1 or -1
  local sj = dz > 0 and 1 or -1
  local tx = abs(dx) > 1e-6 and (((si > 0 and (i + 1) or i) * CELL - ax) / dx) or math.huge
  local tz = abs(dz) > 1e-6 and (((sj > 0 and (j + 1) or j) * CELL - az) / dz) or math.huge
  local stepX = abs(dx) > 1e-6 and (CELL / abs(dx)) or math.huge
  local stepZ = abs(dz) > 1e-6 and (CELL / abs(dz)) or math.huge
  local steps = abs(ei - i) + abs(ej - j)
  if testCell(i, j, ax, ay, az, bx, by, bz) then return true end
  for _ = 1, steps do
    if tx < tz then
      i = i + si
      tx = tx + stepX
    else
      j = j + sj
      tz = tz + stepZ
    end
    if testCell(i, j, ax, ay, az, bx, by, bz) then return true end
  end
  return false
end

-- Whether a building stands on a shell's arc from a to b, aimed as the
-- engine's CCannon::CalcWantedDir aims it, with speed v and gravity g (below
-- 0) per frame. A target out of reach is never covered: the cannon cannot
-- fire at it anyway.
local function arcBlocked(ax, ay, az, bx, by, bz, v, g, high)
  local dx, dy, dz = bx - ax, by - ay, bz - az
  local dxzSq = dx * dx + dz * dz
  if dxzSq < 1 then return blocked(ax, ay, az, bx, by, bz) end
  local dSq = dxzSq + dy * dy
  local vSq = v * v
  local root1 = vSq * vSq + 2 * vSq * g * dy - g * g * dxzSq
  if root1 < 0 then return false end
  local root2 = 2 * dxzSq * dSq * (vSq + g * dy + (high and -1 or 1) * math.sqrt(root1))
  if root2 < 0 then return false end
  local dxz = math.sqrt(dxzSq)
  local vxz = math.sqrt(root2) / (2 * dSq)
  if vxz <= 0 then return false end
  local vy = vxz * dy / dxz - dxz * g / (2 * vxz)
  -- The engine's own path for the shell, with its step for gravity applied
  -- once a frame: height ay + lin * x + qdr * x^2 at x elmos along.
  local lin = (vy + g * 0.5) / vxz
  local qdr = (g * 0.5) / (vxz * vxz)
  local piece = PIECE
  if qdr ~= 0 then piece = min(piece, math.sqrt(4 * SAG / abs(qdr))) end
  local n = min(MAX_PIECES, math.ceil(dxz / piece))
  local ux, uz = dx / dxz, dz / dxz
  local px, py, pz = ax, ay, az
  for i = 1, n do
    local x = dxz * i / n
    local qx, qy, qz = ax + ux * x, ay + lin * x + qdr * x * x, az + uz * x
    if i == n then qx, qy, qz = bx, by, bz end
    if blocked(px, py, pz, qx, qy, qz) then return true end
    px, py, pz = qx, qy, qz
  end
  return false
end

-- Whether a building stands on the path from a unit's weapon to a target unit.
local function covered(unitID, weaponNum, weaponDefID, targetID)
  local w = watched[weaponDefID]
  local ax, ay, az = spGetUnitWeaponVectors(unitID, weaponNum)
  if not ax then return false end
  local _, _, _, bx, by, bz = spGetUnitPosition(targetID, false, true)
  if not bx then return false end
  if not w.speed then return blocked(ax, ay, az, bx, by, bz) end
  local high = w.high == 1
  if w.high == 2 then
    local _, _, _, _, _, _, trajectory = spGetUnitStates(unitID, false, true)
    high = trajectory == true
  end
  return arcBlocked(ax, ay, az, bx, by, bz, w.speed, w.gravity, high)
end

local function watch(weaponDefID)
  -- Beyond All Reason replaced Script.SetWatchAllowTarget with this.
  if gadgetHandler.RegisterWeaponTarget then
    gadgetHandler:RegisterWeaponTarget(weaponDefID)
  elseif Script.SetWatchAllowTarget then
    Script.SetWatchAllowTarget(weaponDefID, true)
  else
    Script.SetWatchWeapon(weaponDefID, true)
  end
end

local function addUnit(unitID, unitDefID)
  local weapons = UnitDefs[unitDefID].weapons
  local list
  for n = 1, #weapons do
    local wd = weapons[n].weaponDef
    if watched[wd] then
      list = list or {}
      list[#list + 1] = { n, wd }
    end
  end
  if list and not armed[unitID] then
    armed[unitID] = list
    armedList[#armedList + 1] = unitID
  end
end

function gadget:Initialize()
  buildGrid()
  if #boxes == 0 then
    Spring.Echo("Persepolis cover: off, no buildings found")
    gadgetHandler:RemoveGadget(gadget)
    return
  end
  local count = 0
  for id = 0, #WeaponDefs do
    local wd = WeaponDefs[id]
    -- A missile that climbs first does not fly at its target in a line.
    local climbs = wd and wd.type == "MissileLauncher" and (wd.trajectoryHeight or 0) > 0
    if wd and WATCHED_TYPES[wd.type] and not wd.waterWeapon and not climbs then
      local w = {}
      if wd.type == "Cannon" and (wd.projectilespeed or 0) > 0 then
        w.speed = wd.projectilespeed
        -- Game.gravity is in elmos per second squared and upward.
        w.gravity = (wd.myGravity or 0) ~= 0 and -wd.myGravity or -Game.gravity / (GAME_SPEED * GAME_SPEED)
        w.high = wd.highTrajectory
      end
      watched[id] = w
      watch(id)
      count = count + 1
    end
  end
  for _, unitID in ipairs(Spring.GetAllUnits()) do
    addUnit(unitID, Spring.GetUnitDefID(unitID))
  end
  Spring.Echo(string.format("Persepolis cover: on, %d building boxes, %d weapons hold fire behind them", #boxes, count))
end

function gadget:UnitCreated(unitID, unitDefID)
  addUnit(unitID, unitDefID)
end

function gadget:UnitDestroyed(unitID)
  if not armed[unitID] then return end
  armed[unitID] = nil
  for n = 1, #armedList do
    if armedList[n] == unitID then
      armedList[n] = armedList[#armedList]
      armedList[#armedList] = nil
      break
    end
  end
end

-- Auto-targeting: a target behind a building is not chosen. The engine also
-- asks for a search radius with no target, which passes through unchanged.
function gadget:AllowWeaponTarget(attackerID, targetID, attackerWeaponNum, attackerWeaponDefID, defPriority)
  if targetID < 0 or attackerWeaponNum < 0 or not watched[attackerWeaponDefID] then
    return true, defPriority
  end
  if covered(attackerID, attackerWeaponNum, attackerWeaponDefID, targetID) then
    return false, defPriority
  end
  return true, defPriority
end

-- A weapon keeps a target it chose for a while without asking again, so one
-- that a building has come in front of is dropped, and the weapon picks again.
function gadget:GameFrame(f)
  local slot = f % SWEEP
  for n = 1 + slot, #armedList, SWEEP do
    local unitID = armedList[n]
    for _, w in ipairs(armed[unitID]) do
      local kind, user, targetID = spGetUnitWeaponTarget(unitID, w[1])
      if kind == 1 and not user and targetID and covered(unitID, w[1], w[2], targetID) then
        spUnitWeaponHoldFire(unitID, w[1])
      end
    end
  end
end
