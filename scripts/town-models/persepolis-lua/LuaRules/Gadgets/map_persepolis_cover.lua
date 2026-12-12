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
-- of a corner fire into it rather than moving round. So a weapon that fires
-- in a straight line does not choose a target with a building between them,
-- and drops one it chose before a building came between. A target the player
-- ordered stays: that is the player's call. Arcing weapons, such as artillery
-- and starburst missiles, go over the buildings and are left alone.

-- Cells of the grid the buildings are kept in, in elmos.
local CELL = 128
-- The engine's slow update, in frames: each unit's targets are checked once
-- in this many frames, a share of the units on each.
local SWEEP = 15

local PREFIX = "psp_"
local TOP = "pst_"
local BOLLARDS = "psp_bollards"
local STREET = "psp_street"

local STRAIGHT = {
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

-- For each weapon def this gadget watches: 0 straight, 1 always arcs, 2 arcs
-- when the unit is set to high trajectory.
local watched = {}
-- Units with a watched weapon: their weapon numbers and defs.
local armed = {}
local armedList = {}

local function isBuilding(name)
  if name:sub(1, #TOP) == TOP then return true end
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

local function arcs(unitID, weaponDefID)
  local kind = watched[weaponDefID]
  if kind == 1 then return true end
  if kind == 2 then
    local _, _, _, _, _, _, high = spGetUnitStates(unitID, false, true)
    return high == true
  end
  return false
end

-- Whether a building stands between a unit's weapon and a target unit.
local function covered(unitID, weaponNum, weaponDefID, targetID)
  if arcs(unitID, weaponDefID) then return false end
  local ax, ay, az = spGetUnitWeaponVectors(unitID, weaponNum)
  if not ax then return false end
  local _, _, _, bx, by, bz = spGetUnitPosition(targetID, false, true)
  if not bx then return false end
  return blocked(ax, ay, az, bx, by, bz)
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
    if wd and STRAIGHT[wd.type] and not wd.waterWeapon then
      local kind = 0
      if wd.type == "Cannon" and wd.highTrajectory ~= 0 then
        kind = wd.highTrajectory == 1 and 1 or 2
      elseif wd.type == "MissileLauncher" and (wd.trajectoryHeight or 0) > 0 then
        kind = 1
      end
      if kind ~= 1 then
        watched[id] = kind
        watch(id)
        count = count + 1
      end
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
