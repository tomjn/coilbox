-- Plays the probe and the walls gadget against a pretend engine, on the tables of the built map.
--
--   luajit scripts/indoor-spike/dry_run.lua [group,group]
--
-- It finds mistakes in the Lua before an engine run does. It says nothing about the engine:
-- units here fly and walk in straight lines, everybody sees everything within reach, and a shot
-- lands on its target at once.

local root = arg[0]:match("^(.*)/[^/]+$") or "."
local MAP = root .. "/../../docs/reports/indoor-spike/coilbox-indoor-spike.sdd/"

local frame = 0
local units, features, projectiles = {}, {}, {}
local nextID = 1
local gadgets = {}
local lines = {}

local function call(name, ...)
	for _, g in ipairs(gadgets) do
		if g[name] then
			g[name](g, ...)
		end
	end
end
-- True when nobody says no.
local function allowed(name, ...)
	local yes = true
	for _, g in ipairs(gadgets) do
		if g[name] and not g[name](g, ...) then
			yes = false
		end
	end
	return yes
end

local function weapon(id, name, kind, range, more)
	local w = { id = id, name = name, type = kind, range = range, damages = { [0] = 100 }, projectilespeed = 12, highTrajectory = 0 }
	for k, v in pairs(more or {}) do
		w[k] = v
	end
	return w
end
local WeaponDefs = {
	weapon(1, "laser", "LaserCannon", 350),
	weapon(2, "howitzer", "Cannon", 1200, { highTrajectory = 1, myGravity = 0.12, projectilespeed = 13 }),
	weapon(3, "mortar", "Cannon", 700, { myGravity = 0.12, projectilespeed = 10 }),
	weapon(4, "climber", "StarburstLauncher", 1300),
	weapon(5, "beam", "BeamLaser", 500),
	weapon(6, "bomb", "AircraftBomb", 100),
	weapon(7, "crash", "Cannon", 10),
}
local UnitDefs, UnitDefNames = {}, {}
local function def(name, more)
	local d = {
		id = #UnitDefs + 1,
		name = name,
		weapons = {},
		speed = 60,
		losHeight = 20,
		health = 5000,
		metalCost = 100,
		buildOptions = {},
		high = 24,
		moveDef = { id = 1, name = "walkertank2", xsize = 4 },
	}
	for k, v in pairs(more) do
		d[k] = v
	end
	UnitDefs[d.id], UnitDefNames[name] = d, d
	return d
end
local function gun(n)
	return { { weaponDef = n } }
end
local function plane(name, speed, bomber)
	def(name, {
		canFly = true,
		isStrafingAirUnit = true,
		isBomberAirUnit = bomber,
		speed = speed * 30,
		weapons = gun(bomber and 6 or 1),
		deathExplosion = "crash",
	})
end
def("fedak", { weapons = gun(1) })
def("fedthud", { weapons = gun(3) })
def("fedbox", { isImmobile = true, levelGround = true, speed = 0, xsize = 6, zsize = 6 })
def("fedcommander", { buildOptions = { 3 }, weapons = gun(5), high = 44, moveDef = { id = 2, name = "walkertank3", xsize = 6 } })
def("fedcommander_up4", { weapons = gun(5), high = 126, moveDef = { id = 3, name = "walkertank7", xsize = 14 } })
def("lozreaper", { weapons = gun(5), moveDef = { id = 4, name = "wheeledtank5", xsize = 10 } })
def("lozmammoth", { weapons = gun(5), moveDef = { id = 5, name = "wheeledtank7", xsize = 14 } })
def("fedjuggernaut", { weapons = gun(4), metalCost = 9000, moveDef = { id = 6, name = "walkertank12", xsize = 24 } })
def("arty", { weapons = gun(2) })
def("fedavalanche", { weapons = gun(2) })
plane("fedsparrow", 11)
plane("fedswift", 9.5)
plane("fedcrow", 8.7, true)
plane("fedfalcon", 14, true)
plane("lozlocust", 6.4, true)
def("fedcondor", { canFly = true, speed = 8.25 * 30, weapons = gun(1), deathExplosion = "crash" })
def("lozdragonfly", { canFly = true, speed = 6 * 30, deathExplosion = "crash" })
def("fedairengineer", { canFly = true, speed = 5 * 30 })
def("fedairplant", { isFactory = true, isImmobile = true, speed = 0, buildOptions = { UnitDefNames.fedsparrow.id } })
def("fedengineer", { buildOptions = { UnitDefNames.fedairplant.id } })

-- ---------------------------------------------------------------------------
local CMD = {
	STOP = 0,
	INSERT = 1,
	REMOVE = 2,
	MOVE = 10,
	PATROL = 15,
	FIGHT = 16,
	ATTACK = 20,
	GUARD = 25,
	FIRE_STATE = 45,
	MOVE_STATE = 50,
	TRAJECTORY = 120,
	IDLEMODE = 145,
	LOAD_UNITS = 75,
	UNLOAD_UNITS = 80,
	UNLOAD_UNIT = 81,
	OPT_ALT = 128,
	OPT_SHIFT = 32,
	OPT_INTERNAL = 8,
}

local function kill(id)
	local u = units[id]
	if not u or u.dead then
		return
	end
	u.dead = true
	if u.def.deathExplosion then
		for _, g in ipairs(gadgets) do
			if g.Explosion then
				g:Explosion(7, u.x, u.y, u.z, id, -1)
			end
		end
	end
	call("UnitDestroyed", id, u.def.id, u.team)
	units[id] = nil
end

local function hurt(id, damage, weaponDefID, projectileID, attacker)
	local u = units[id]
	if not u then
		return
	end
	u.health = u.health - damage
	call("UnitDamaged", id, u.def.id, u.team, damage, false, weaponDefID, projectileID, attacker)
	if units[id] and u.health <= 0 then
		kill(id)
	end
end

local function explode(weaponDefID, x, y, z, owner, projectileID, reach, damage)
	for _, g in ipairs(gadgets) do
		if g.Explosion then
			g:Explosion(weaponDefID, x, y, z, owner, projectileID)
		end
	end
	local list = {}
	for id, u in pairs(units) do
		if id ~= owner and (u.x - x) ^ 2 + (u.z - z) ^ 2 < reach * reach and math.abs(u.y - y) < reach then
			list[#list + 1] = id
		end
	end
	for _, id in ipairs(list) do
		hurt(id, damage, weaponDefID, projectileID, owner)
	end
end

local function shoot(id, targetID, x, y, z)
	local u = units[id]
	local w = u.def.weapons[1] and WeaponDefs[u.def.weapons[1].weaponDef]
	if not w or (u.reload or 0) > frame then
		return
	end
	if (u.x - x) ^ 2 + (u.z - z) ^ 2 > w.range * w.range then
		return
	end
	u.reload = frame + 60
	nextID = nextID + 1
	local p = nextID + 100000
	projectiles[p] = { x = u.x, y = u.y + 15, z = u.z, target = targetID, at = { x, y, z } }
	call("ProjectileCreated", p, id, w.id)
	if not projectiles[p].deleted then
		explode(w.id, x, y, z, id, p, 60, 100)
	end
	call("ProjectileDestroyed", p)
	projectiles[p] = nil
end

local tags = 0
local function giveOrder(id, cmd, params, opts)
	local u = units[id]
	if not u then
		return
	end
	if type(opts) == "table" then
		opts = 0
	end
	if not allowed("AllowCommand", id, u.def.id, u.team, cmd, params, { coded = opts }, 0) then
		return
	end
	if cmd == CMD.FIRE_STATE then
		u.fire = params[1]
	elseif cmd == CMD.STOP then
		u.orders = {}
		u.idle = true
	elseif cmd == CMD.INSERT then
		tags = tags + 1
		table.insert(u.orders, params[1] + 1, { id = params[2], tag = tags, unpack(params, 4) })
	elseif cmd == CMD.REMOVE then
		for n = #u.orders, 1, -1 do
			if u.orders[n].tag == params[1] then
				table.remove(u.orders, n)
			end
		end
		u.idle = #u.orders == 0
	elseif cmd ~= CMD.MOVE_STATE and cmd ~= CMD.TRAJECTORY and cmd ~= CMD.IDLEMODE then
		tags = tags + 1
		if (opts or 0) % 64 < 32 then
			u.orders = {}
		end
		u.orders[#u.orders + 1] = { id = cmd, tag = tags, unpack(params) }
	end
end

local function groundAt(x, z)
	return 400
end

local Spring = {
	Echo = function(text)
		lines[#lines + 1] = text
		print(text)
	end,
	GetModOptions = function()
		return { spike_mode = "headless", spike_only = arg[1] or "" }
	end,
	GetGameFrame = function()
		return frame
	end,
	GetGroundHeight = groundAt,
	GetGroundBlocked = function()
		return "feature", 1
	end,
	GetAllyTeamList = function()
		return { 0, 1 }
	end,
	GetAllUnits = function()
		return {}
	end,
	GetAllFeatures = function()
		return features
	end,
	GetFeaturesInCylinder = function()
		return { 1 }
	end,
	GetFeatureDefID = function()
		return 1
	end,
	SetFeatureBlocking = function() end,
	CreateFeature = function()
		return 1
	end,
	DestroyFeature = function() end,
	SetUnitWeaponState = function() end,
	GetGlobalLos = function()
		return false
	end,
	IsPosInLos = function()
		return true
	end,
	ValidUnitID = function(id)
		return units[id] ~= nil
	end,
	GetUnitIsDead = function(id)
		return units[id] == nil
	end,
	GetUnitDefID = function(id)
		return units[id] and units[id].def.id
	end,
	GetUnitAllyTeam = function(id)
		return units[id].team
	end,
	GetUnitPosition = function(id, mid)
		local u = units[id]
		if not u then
			return nil
		end
		if mid then
			return u.x, u.y, u.z, u.x, u.y + u.mid, u.z, u.x, u.y + u.aim, u.z
		end
		return u.x, u.y, u.z
	end,
	GetUnitVelocity = function(id)
		local u = units[id]
		if u then
			return u.vx, u.vy, u.vz, math.sqrt(u.vx ^ 2 + u.vz ^ 2)
		end
	end,
	SetUnitVelocity = function(id, x, y, z)
		units[id].vx, units[id].vy, units[id].vz = x, y, z
	end,
	SetUnitDirection = function() end,
	GetUnitVectors = function(id)
		local u = units[id]
		local v = math.max(1e-3, math.sqrt(u.vx ^ 2 + u.vz ^ 2))
		local fx, fz = u.vx / v, u.vz / v
		if v < 0.01 then
			fx, fz = 0, 1
		end
		return { fx, 0, fz }, { 0, 1, 0 }, { -fz, 0, fx }
	end,
	GetUnitCollisionVolumeData = function()
		return 20, 30, 20, 0, 0, 0, 1, 1, 1
	end,
	SetUnitCollisionVolumeData = function() end,
	SetUnitMidAndAimPos = function(id, _, my, _, _, ay)
		units[id].mid, units[id].aim = my, ay
	end,
	GetUnitRadius = function()
		return 30
	end,
	GetUnitSensorRadius = function()
		return 600
	end,
	SetUnitSensorRadius = function() end,
	SetUnitNeutral = function() end,
	SetTeamResource = function() end,
	GetUnitTransporter = function(id)
		return units[id] and units[id].carrier
	end,
	GetUnitIsBeingBuilt = function()
		return false
	end,
	GetUnitHealth = function(id)
		return units[id].health, 5000, 0
	end,
	SetUnitHealth = function(id, to)
		units[id].health = to
	end,
	GetUnitStates = function(_, asTable)
		if asTable == false then
			return 2, 1, 0, false, false, true, false
		end
		return { autoland = true }
	end,
	GetUnitWeaponTarget = function()
		return 0
	end,
	UnitWeaponHoldFire = function() end,
	GetUnitCurrentCommand = function(id)
		local o = units[id] and units[id].orders[1]
		if o then
			return o.id, 0, o.tag, unpack(o)
		end
	end,
	GetUnitCommandCount = function(id)
		return units[id] and #units[id].orders or 0
	end,
	GiveOrderToUnit = giveOrder,
	SetUnitMoveGoal = function(id, x, _, z)
		units[id].goal = { x, z }
	end,
	SetUnitLandGoal = function(id, x, _, z)
		units[id].land = { x, z }
	end,
	SetUnitPosition = function(id, x, z)
		units[id].x, units[id].z, units[id].y = x, z, 400
	end,
	GetUnitMoveTypeData = function()
		return { aircraftState = "flying" }
	end,
	DestroyUnit = function(id, _, quiet)
		if quiet and units[id] then
			units[id].def = setmetatable({ deathExplosion = false }, { __index = units[id].def })
		end
		kill(id)
	end,
	SetUnitLosMask = function(id, ally, mask)
		units[id].mask = units[id].mask or {}
		units[id].mask[ally] = mask.los or nil
	end,
	SetUnitLosState = function(id, ally, state)
		units[id].los = units[id].los or {}
		units[id].los[ally] = state.los
	end,
	GetUnitLosState = function(id, ally)
		local u = units[id]
		if u.mask and u.mask[ally] then
			return { los = u.los[ally] }
		end
		return { los = true }
	end,
	IsUnitInLos = function()
		return true
	end,
	GetUnitsInCylinder = function(x, z, r)
		local out = {}
		for id, u in pairs(units) do
			if (u.x - x) ^ 2 + (u.z - z) ^ 2 < r * r then
				out[#out + 1] = id
			end
		end
		return out
	end,
	GetProjectilePosition = function(id)
		local p = projectiles[id]
		return p.x, p.y, p.z
	end,
	GetProjectileTarget = function(id)
		local p = projectiles[id]
		if p.target then
			return 117, p.target
		end
		return 103, p.at
	end,
	DeleteProjectile = function(id)
		projectiles[id].deleted = true
	end,
	SpawnProjectile = function(weaponDefID, p)
		nextID = nextID + 1
		local id = nextID + 100000
		projectiles[id] = { x = p.pos[1], y = p.pos[2], z = p.pos[3], at = p["end"] }
		call("ProjectileCreated", id, p.owner or -1, weaponDefID)
		if not projectiles[id].deleted then
			explode(weaponDefID, p["end"][1], p["end"][2], p["end"][3], p.owner, id, 130, 100)
		end
	end,
	SpawnExplosion = function(x, y, z, _, _, _, p)
		explode(p.weaponDef, x, y, z, p.owner, 4294967295, p.damageAreaOfEffect, p.damages)
	end,
	AddUnitDamage = function(id, damage, _, attacker, weaponDefID)
		hurt(id, damage, weaponDefID, -1, attacker)
	end,
	AddUnitImpulse = function(id, x, y, z)
		local u = units[id]
		u.vx, u.vy, u.vz, u.thrown = u.vx + x, u.vy + y, u.vz + z, true
	end,
	TraceRayGroundBetweenPositions = function() end,
	GetProjectilesInRectangle = function()
		return {}
	end,
	GetGroundInfo = function()
		return 0, "Protected", 0, 1e9
	end,
	TestBuildOrder = function()
		return 2
	end,
	RequestPath = function(_, x, _, z, bx, _, bz)
		return {
			GetPathWayPoints = function()
				return { { x, 400, z }, { bx, 400, bz } }
			end,
		}
	end,
	MoveCtrl = {
		IsEnabled = function()
			return false
		end,
	},
}
Spring.CreateUnit = function(name, x, y, z, _, team)
	nextID = nextID + 1
	local d = assert(UnitDefNames[name], name)
	units[nextID] = {
		def = d,
		team = team,
		x = x,
		y = y,
		z = z,
		vx = 0,
		vy = 0,
		vz = 0,
		mid = d.high / 2,
		aim = d.high / 2,
		health = 5000,
		orders = {},
		fire = 0,
	}
	local id = nextID
	call("UnitCreated", id, d.id, team, nil)
	return id
end

-- ---------------------------------------------------------------------------
local handlers = {}
local function load(path)
	local env = setmetatable({
		gadget = {},
		Spring = Spring,
		CMD = CMD,
		UnitDefs = UnitDefs,
		UnitDefNames = UnitDefNames,
		WeaponDefs = WeaponDefs,
		FeatureDefs = { { name = "cis_leaf crates" } },
		FeatureDefNames = {},
		Game = { mapSizeX = 4096, mapSizeZ = 4096, gravity = 130, gameSpeed = 30 },
		SendToUnsynced = function() end,
		VFS = {
			MAP = "m",
			FileExists = function(name)
				local f = io.open(MAP .. name)
				if f then
					f:close()
				end
				return f ~= nil
			end,
			Include = function(name)
				return assert(loadfile(MAP .. name))()
			end,
		},
		Script = {
			SetWatchWeapon = function() end,
			LuaGaia = setmetatable({}, {
				__call = function(_, name)
					return handlers[name] ~= nil
				end,
				__index = function(_, name)
					return handlers[name]
				end,
			}),
		},
		gadgetHandler = {
			IsSyncedCode = function()
				return true
			end,
			RegisterGlobal = function(_, name, value)
				handlers[name] = value
			end,
			DeregisterGlobal = function() end,
			RemoveGadget = function() end,
		},
	}, { __index = _G })
	local chunk = assert(loadfile(path))
	setfenv(chunk, env)
	chunk()
	gadgets[#gadgets + 1] = env.gadget
	if env.gadget.Initialize then
		env.gadget:Initialize()
	end
end
load(root .. "/probe.lua")
load(root .. "/walls.lua")

local function place(o)
	if #o == 1 then
		local t = units[o[1]]
		if t then
			return t.x, t.y, t.z, o[1]
		end
		return nil
	end
	return o[1], o[2], o[3]
end

local function move(id, u)
	local o = u.orders[1]
	local speed = u.def.speed / 30
	local gx, gy, gz, target
	if o and o.id > 0 then
		gx, gy, gz, target = place(o)
		if not gx then
			table.remove(u.orders, 1)
			return
		end
	elseif u.goal then
		gx, gz = u.goal[1], u.goal[2]
	elseif u.land then
		gx, gz = u.land[1], u.land[2]
	end
	if u.idle then
		u.idle = false
		call("UnitIdle", id, u.def.id, u.team)
		return
	end
	if o and o.id == CMD.ATTACK then
		shoot(id, target, gx, gy, gz)
	end
	if u.def.canFly then
		local up = u.y > 410
		if gx and not up and not u.landed then
			u.y = 550
			call("UnitEnteredAir", id, u.def.id, u.team)
		end
		if gx then
			local dx, dz = gx - u.x, gz - u.z
			local long = math.max(1, math.sqrt(dx * dx + dz * dz))
			if long < math.max(30, speed * 2) and u.land and not o then
				u.y, u.vx, u.vz, u.land, u.landed = 400, 0, 0, nil, true
				call("UnitLeftAir", id, u.def.id, u.team)
			elseif long < 60 and o and o.id ~= CMD.ATTACK then
				local done = table.remove(u.orders, 1)
				if done.id == CMD.PATROL then
					u.orders[#u.orders + 1] = done
				elseif done.id == CMD.LOAD_UNITS then
					units[done[1]].carrier = id
				elseif done.id == CMD.UNLOAD_UNITS then
					for _, c in pairs(units) do
						if c.carrier == id then
							c.carrier, c.x, c.z = nil, u.x, u.z
						end
					end
				end
				u.idle = #u.orders == 0
			elseif u.def.isStrafingAirUnit then
				local v = math.max(0.1, math.sqrt(u.vx ^ 2 + u.vz ^ 2))
				if v < speed / 2 then
					u.vx, u.vz = dx / long * speed, dz / long * speed
				else
					local cross = (u.vx * dz - u.vz * dx) / (v * long)
					local dot = (u.vx * dx + u.vz * dz) / (v * long)
					local t = math.max(-0.035, math.min(0.035, math.atan2(cross, dot)))
					u.vx, u.vz = u.vx * math.cos(t) - u.vz * math.sin(t), u.vx * math.sin(t) + u.vz * math.cos(t)
				end
			else
				u.vx = u.vx + math.max(-0.3, math.min(0.3, dx / long * speed - u.vx))
				u.vz = u.vz + math.max(-0.3, math.min(0.3, dz / long * speed - u.vz))
			end
		elseif not u.def.isStrafingAirUnit then
			u.vx, u.vz = u.vx * 0.8, u.vz * 0.8
		end
	elseif u.carrier then
		local c = units[u.carrier]
		if c then
			u.x, u.y, u.z = c.x, c.y, c.z
		end
	elseif u.thrown then
		u.vy = u.vy - 0.144
		u.y = u.y + u.vy
		if u.y <= 400 then
			u.y, u.vx, u.vy, u.vz, u.thrown = 400, 0, 0, 0, false
		end
	elseif gx then
		local dx, dz = gx - u.x, gz - u.z
		local long = math.max(1, math.sqrt(dx * dx + dz * dz))
		local stay = o and o.id == CMD.ATTACK and long < WeaponDefs[u.def.weapons[1].weaponDef].range
		if long < speed * 2 or stay then
			u.vx, u.vz = 0, 0
			if o and o.id ~= CMD.ATTACK then
				table.remove(u.orders, 1)
			end
		else
			u.vx, u.vz = dx / long * speed, dz / long * speed
		end
	end
	if u.def.isFactory == nil and u.fire == 2 then
		for other, t in pairs(units) do
			if t.team ~= u.team and (u.reload or 0) <= frame then
				local ok = true
				for _, g in ipairs(gadgets) do
					if g.AllowWeaponTarget and not g:AllowWeaponTarget(id, other, 1, u.def.weapons[1].weaponDef, 10) then
						ok = false
					end
				end
				if ok then
					shoot(id, other, t.x, t.y, t.z)
					break
				end
			end
		end
	end
	u.x, u.z = u.x + u.vx, u.z + u.vz
end

while frame < 400000 do
	frame = frame + 1
	call("GameFrame", frame)
	local list = {}
	for id in pairs(units) do
		list[#list + 1] = id
	end
	table.sort(list)
	for _, id in ipairs(list) do
		if units[id] then
			move(id, units[id])
		end
	end
	if lines[#lines] == "FIXTURE done" then
		print("ended at frame " .. frame)
		local bad = 0
		for _, line in ipairs(lines) do
			bad = bad + (line:find("ERROR") and 1 or 0)
		end
		print(bad .. " errors in the Lua")
		os.exit(bad == 0 and 0 or 1)
	end
end
print("it never ended")
os.exit(1)
