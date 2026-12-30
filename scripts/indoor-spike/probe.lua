-- The probe of the indoor test room (issue #7488). It makes units of the game on the map that
-- build.mjs writes, tries what the design rests on, and says what it saw.
--
-- Every line it writes starts with `FIXTURE`. A result is one line:
--
--   FIXTURE [group] what | expected: ... | seen: ... | RIGHT, WRONG or LOOK
--
-- LOOK is a result that nobody could foretell. `FIXTURE == group` starts a group and says which
-- question it answers. `FIXTURE done` is the last line.
--
-- The start script's mode option `spike_mode` is `headless` for the measurements and `window` for
-- the pictures. `spike_only` names the groups to run, with
-- commas between, or `all`.

function gadget:GetInfo()
	return {
		name = "Coilbox indoor spike probe",
		desc = "Measures what the engine does in an indoor map",
		author = "coilbox",
		date = "2026",
		license = "MIT or GNU GPL, v2 or later",
		-- After the game's own gadgets, so that this one has the last word.
		layer = 2000,
		enabled = true,
	}
end

local MAP_FILE = "mapconfig/coilbox_spike.lua"
if not VFS.FileExists(MAP_FILE, VFS.MAP) then
	return
end
local S = VFS.Include(MAP_FILE, {}, VFS.MAP)
local OPTIONS = Spring.GetModOptions()
local WINDOW = OPTIONS.spike_mode == "window"
-- The groups to run, by their names with commas between, or nil for all.
local ONLY
if OPTIONS.spike_only and OPTIONS.spike_only ~= "" and OPTIONS.spike_only ~= "all" then
	ONLY = {}
	for name in OPTIONS.spike_only:gmatch("[^,]+") do
		ONLY[name] = true
	end
end

-- How long a run may take, in seconds of the engine's own clock. This ends a run that hangs and
-- decides nothing. It is under the limit of the test, so that the log is complete.
local MATCH_LIMIT = 540

-- =============================================================================
if gadgetHandler:IsSyncedCode() then
	local floor, max, min, abs, sqrt = math.floor, math.max, math.min, math.abs, math.sqrt
	local frame = 0

	local function say(...)
		Spring.Echo("FIXTURE " .. string.format(...))
	end

	-- Results -----------------------------------------------------------------
	local group = ""
	local tally = { RIGHT = 0, WRONG = 0, LOOK = 0 }

	local function text(value)
		if value == true then
			return "yes"
		elseif value == false then
			return "no"
		elseif type(value) == "number" then
			return value == floor(value) and tostring(value) or string.format("%.1f", value)
		end
		return tostring(value)
	end

	-- One result. `right` is whether what was seen is as expected. Left out, the two are
	-- compared. With no expectation the line says LOOK.
	local function judge(what, expected, seen, right)
		local verdict
		if expected == nil then
			verdict = "LOOK"
		else
			if right == nil then
				right = expected == seen
			end
			verdict = right and "RIGHT" or "WRONG"
		end
		tally[verdict] = tally[verdict] + 1
		say(
			"[%s] %s | expected: %s | seen: %s | %s",
			group,
			what,
			expected == nil and "not known" or text(expected),
			text(seen),
			verdict
		)
	end

	-- Things that happen one after another --------------------------------------
	local threads = {}
	local function spawn(run)
		local thread = { co = coroutine.create(run), at = frame }
		threads[#threads + 1] = thread
		return thread
	end
	local function wait(frames)
		coroutine.yield(frames)
	end
	-- Waits until `done()` is true, at most `limit` frames. Gives the frames it took, or nil.
	local function waitFor(done, limit)
		for n = 0, limit do
			if done() then
				return n
			end
			wait(1)
		end
		return nil
	end
	local function together(jobs)
		local running = {}
		for n, job in ipairs(jobs) do
			running[n] = spawn(job)
		end
		waitFor(function()
			for _, thread in ipairs(running) do
				if not thread.over then
					return false
				end
			end
			return true
		end, 1e6)
	end
	local function runThreads()
		for _, thread in ipairs(threads) do
			if not thread.over and frame >= thread.at then
				local ok, frames = coroutine.resume(thread.co)
				if not ok then
					say("ERROR in %s: %s", group, tostring(frames))
					thread.over = true
				elseif coroutine.status(thread.co) == "dead" then
					thread.over = true
				else
					thread.at = frame + max(1, frames or 1)
				end
			end
		end
		for n = #threads, 1, -1 do
			if threads[n].over then
				table.remove(threads, n)
			end
		end
	end

	-- The walls gadget ----------------------------------------------------------
	local function walls(...)
		return Script.LuaGaia.CoilboxWalls(...)
	end
	local PARTS = { "eyes", "hide", "targets", "shots", "damage", "approach", "air", "thrown" }
	-- Turns on the parts that are named and all others off. "all" is every part.
	local function parts(...)
		local on = {}
		for _, name in ipairs({ ... }) do
			on[name] = true
		end
		for _, name in ipairs(PARTS) do
			walls("part", name, on.all or on[name] or false)
		end
	end

	-- Units -----------------------------------------------------------------------
	local making = false
	local mine = {}
	local function ground(x, z)
		return Spring.GetGroundHeight(x, z)
	end

	-- Makes a unit that holds its fire and its place, or with `fire` one that shoots by itself.
	local function make(name, team, x, z, facing, fire)
		making = true
		local id = Spring.CreateUnit(name, x, ground(x, z), z, facing or "south", team)
		making = false
		if not id then
			say("ERROR the game made no %s at %d, %d", name, x, z)
			return nil
		end
		mine[id] = true
		Spring.GiveOrderToUnit(id, CMD.FIRE_STATE, { fire and 2 or 0 }, 0)
		Spring.GiveOrderToUnit(id, CMD.MOVE_STATE, { 0 }, 0)
		return id
	end
	local function alive(id)
		return id and Spring.ValidUnitID(id) and not Spring.GetUnitIsDead(id)
	end
	local function clear()
		for id in pairs(mine) do
			if Spring.ValidUnitID(id) then
				Spring.DestroyUnit(id, false, true)
			end
		end
		mine = {}
		wait(20)
		-- What is still in the air would hit who comes next.
		for _ = 1, 40 do
			if #(Spring.GetProjectilesInRectangle(0, 0, Game.mapSizeX, Game.mapSizeZ, false, true) or {}) == 0 then
				break
			end
			wait(10)
		end
	end
	local function place(id)
		local x, y, z = Spring.GetUnitPosition(id)
		return x, y, z
	end
	local function away(id, x, z)
		local ux, _, uz = place(id)
		return ux and sqrt((ux - x) ^ 2 + (uz - z) ^ 2) or 1e9
	end
	local function defOf(name)
		return UnitDefNames[name]
	end
	local function moveTo(id, x, z, options)
		Spring.GiveOrderToUnit(id, CMD.MOVE, { x, ground(x, z), z }, options or 0)
	end
	local function speedOf(name)
		return defOf(name).speed / 30
	end
	-- What a team sees, with what Lua has hidden from it. Spring.IsUnitInLos does not look at that.
	local function seenBy(id, ally)
		local state = Spring.GetUnitLosState(id, ally)
		return state ~= nil and state.los == true
	end

	-- The commander and what else the game makes by itself stands in the south east, where nothing
	-- is tried.
	local strangers, parked = {}, 0
	local function park()
		for id in pairs(strangers) do
			strangers[id] = nil
			if alive(id) then
				parked = parked + 1
				Spring.SetUnitPosition(id, 3500 + 70 * (parked % 8), 3900 + 60 * floor(parked / 8) % 180)
				Spring.GiveOrderToUnit(id, CMD.STOP, {}, 0)
				Spring.GiveOrderToUnit(id, CMD.FIRE_STATE, { 0 }, 0)
				Spring.GiveOrderToUnit(id, CMD.MOVE_STATE, { 0 }, 0)
				Spring.SetUnitNeutral(id, true)
				Spring.SetUnitSensorRadius(id, "los", 0)
				Spring.SetUnitSensorRadius(id, "airLos", 0)
			end
		end
	end

	-- What was shot and what it did --------------------------------------------------
	local shotsOf, blastsOf, hurt = {}, {}, {}
	-- Units whose damage goes to the log, each cause once with its sum.
	local followed = {}
	local died = {}
	function gadget:ProjectileCreated(_, owner)
		if owner and owner >= 0 then
			shotsOf[owner] = (shotsOf[owner] or 0) + 1
		end
	end
	function gadget:Explosion(_, x, y, z, owner)
		if owner then
			blastsOf[owner] = blastsOf[owner] or {}
			local list = blastsOf[owner]
			list[#list + 1] = { x = x, y = y, z = z }
		end
		return false
	end
	function gadget:UnitDamaged(id, _, _, damage, _, weaponDefID, _, attacker)
		hurt[id] = (hurt[id] or 0) + damage
		local causes = followed[id]
		if causes then
			local w = WeaponDefs[weaponDefID or -1]
			local who = attacker and UnitDefs[Spring.GetUnitDefID(attacker) or -1]
			local cause = string.format("%s of %s", w and w.name or "no weapon, " .. tostring(weaponDefID), who and who.name or "nobody")
			causes[cause] = (causes[cause] or 0) + damage
		end
	end
	local function sayCauses(id)
		for cause, damage in pairs(followed[id] or {}) do
			say("[%s] ... before the gadget: %.0f by %s", group, damage, cause)
		end
		followed[id] = nil
	end
	function gadget:UnitCreated(id, _, _, builder)
		if not making and not builder and not mine[id] then
			strangers[id] = true
		end
	end
	function gadget:UnitDestroyed(id)
		local x, y, z = place(id)
		died[id] = { x = x, y = y, z = z, frame = frame }
	end

	-- Health is what counts, because the walls gadget gives back what it stops.
	local function health(id)
		return alive(id) and (Spring.GetUnitHealth(id)) or 0
	end

	-- =========================================================================
	-- The groups, in the order they run. Each has a name, the question it answers and what it does.
	local groups = {}
	local function part(name, question, run)
		groups[#groups + 1] = { name = name, question = question, run = run }
	end

	-- 1. Turned features (#7489) ------------------------------------------------------
	-- This has to look before frame 30, when Splinter Faction stops all features from blocking.
	local function featureAt(x, z, name)
		for _, id in ipairs(Spring.GetFeaturesInCylinder(x, z, 48)) do
			if FeatureDefs[Spring.GetFeatureDefID(id)].name:find(name, 1, true) then
				return id
			end
		end
	end
	local function blockedAt(x, z)
		return Spring.GetGroundBlocked(x, z) == "feature"
	end

	local leaves = {}
	local early = {
		{
			5,
			function()
				group = "turned"
				say("== turned: does a long feature block the ground that it stands on? (#7489)")
				for _, f in ipairs(S.F) do
					local alongX = blockedAt(f.x + 48, f.z) and blockedAt(f.x - 48, f.z)
					local alongZ = blockedAt(f.x, f.z + 48) and blockedAt(f.x, f.z - 48)
					local seen = alongX and alongZ and "both" or alongX and "along x" or alongZ and "along z" or "neither"
					-- The engine gives each feature of the map file a facing of south.
					local r = f.rot
					local turned = r == 45 or r == 90 or r == 225 or r == 270
					local expected = f.by == "lua" and turned and "along z" or "along x"
					judge(string.format("%s, %d degrees, blocks", f.by == "lua" and "made by Lua" or "in the map file", r), expected, seen)
				end
				group = "blocking"
				say("== blocking: does the game stop features from blocking, and can the map switch it on again?")
				for _, lane in ipairs(S.C) do
					if lane.id == 2 or lane.id == 3 then
						leaves[lane.id] = { x = lane.x, z = lane.z, id = featureAt(lane.x, lane.z, "leaf") }
					end
				end
				leaves.prop = { x = S.prop.x, z = S.prop.z, id = featureAt(S.prop.x, S.prop.z, "crates") }
				for _, name in ipairs({ 2, 3, "prop" }) do
					judge(string.format("frame 5, %s blocks", tostring(name)), true, blockedAt(leaves[name].x, leaves[name].z))
				end
			end,
		},
		{
			31,
			function()
				for _, name in ipairs({ 2, 3, "prop" }) do
					judge(string.format("frame 31, %s blocks", tostring(name)), false, blockedAt(leaves[name].x, leaves[name].z))
				end
				for _, name in ipairs({ 3, "prop" }) do
					if leaves[name].id then
						-- The last value says that heavy units do not crush it.
						Spring.SetFeatureBlocking(leaves[name].id, true, true, true, true, false)
					end
				end
			end,
		},
		{
			60,
			function()
				judge("frame 60, 2 blocks", false, blockedAt(leaves[2].x, leaves[2].z))
				judge("frame 60, 3 blocks, set again at 31", true, blockedAt(leaves[3].x, leaves[3].z))
				judge("frame 60, the prop blocks, set again at 31", true, blockedAt(leaves.prop.x, leaves.prop.z))
			end,
		},
	}

	-- 2. Sight over walls ----------------------------------------------------------------
	local function wallSides(wall, near, beyond)
		local a, b = wall.half + near, wall.half + beyond
		return wall.x - wall.nx * a, wall.z - wall.nz * a, wall.x + wall.nx * b, wall.z + wall.nz * b
	end

	local function middle(id)
		local _, y, _, _, my = Spring.GetUnitPosition(id, true)
		return my - y
	end

	-- How high an eye is over the floor, and what the engine's formulas say that it sees. `at` has
	-- an answer for each step of 8 elmos that the engine rounds to.
	local function eyeOf(id, name)
		return middle(id) + (defOf(name).losHeight or 20)
	end
	local function foretold(at, eye)
		return at[floor(eye / 8) + 1]
	end
	local LOWERED = 36

	part("sight", "does the ground in a wall stop sight, and does a lowered eye? (1, 9)", function()
		for _, lowered in ipairs({ false, true }) do
			if lowered then
				parts("eyes")
			else
				parts()
			end
			for n, wall in ipairs(S.B) do
				for _, name in ipairs({ "fedak", "fedcommander", "fedcommander_up4", "fedak, close by" }) do
					local close = name:find(",") ~= nil
					local ax, az, bx, bz = wallSides(wall, close and S.close or S.near, close and S.far or S.beyond)
					name = name:match("^[^,]+")
					local watcher = make(name, 0, ax, az)
					local target = make("fedak", 1, bx, bz)
					-- The gadget looks at each unit once in 15 frames, and the engine works sight out
					-- a little later.
					wait(50)
					local eye = eyeOf(watcher, name)
					if lowered then
						judge(string.format("the eye of %s is not over %d", name, LOWERED), true, eye <= LOWERED + 0.5)
					end
					local at = S.expected.walls[n]
					judge(
						string.format(
							"%s wall, %s %d from it with its eye at %.0f%s, sees a bot %d behind it",
							wall.id,
							name,
							close and S.close or S.near,
							eye,
							lowered and " (lowered)" or "",
							close and S.far or S.beyond
						),
						foretold(close and at.closeAt or at.sightAt, eye),
						seenBy(target, 0)
					)
					clear()
				end
			end
		end
	end)

	part("hits", "do shots still hit all of a unit whose eye was lowered? (9)", function()
		parts("all")
		local x, z = 3300, 1500
		local tall = make("fedcommander_up4", 1, x, z)
		local gun = make("fedak", 0, x, z + 300, "north")
		wait(50)
		local want = LOWERED - (defOf("fedcommander_up4").losHeight or 20)
		judge("the middle of the tall commander over its feet", want, middle(tall), abs(middle(tall) - want) < 1)
		local _, y, _, _, _, _, _, ay = Spring.GetUnitPosition(tall, true, true)
		judge("the point that others aim at is as high as before", true, ay - y > 40)
		local weapon = UnitDefs[Spring.GetUnitDefID(gun)].weapons[1].weaponDef
		for _, up in ipairs({ 8, 63, 110 }) do
			local before = health(tall)
			Spring.SpawnProjectile(weapon, {
				pos = { x, y + up, z + 150 },
				["end"] = { x, y + up, z },
				speed = { 0, 0, -max(6, WeaponDefs[weapon].projectilespeed or 6) },
				owner = gun,
				team = 0,
				ttl = 60,
			})
			wait(45)
			judge(string.format("a shot at %d over its feet hurts it", up), true, health(tall) < before)
		end
		wait(300)
		judge("its middle after 300 frames more", want, middle(tall), abs(middle(tall) - want) < 1)
		clear()
		-- A small one, whose middle is under the ground then. By a unit's own choice, so that aiming
		-- counts too.
		local small = make("fedak", 1, x, z)
		wait(50)
		judge("the middle of a small bot is under the ground", true, middle(small) < 0)
		local shooter = make("fedak", 0, x, z + 300, "north", true)
		local before = health(small)
		local took = waitFor(function()
			return health(small) < before
		end, 600)
		judge("a bot finds and hurts it", true, took ~= nil)
		say("[hits] ... after %s frames and %d shots", tostring(took), shotsOf[shooter] or 0)
		clear()
	end)

	-- 3. The lanes -----------------------------------------------------------------------
	local function expectedLane(id)
		for _, lane in ipairs(S.expected.lanes) do
			if lane.id == id then
				return lane
			end
		end
	end

	part("lane sight", "which door stops sight? (1, doors)", function()
		for _, tall in ipairs({ false, true }) do
			parts(tall and "none" or "eyes")
			for _, lane in ipairs(S.C) do
				local name = tall and "fedcommander_up4" or "fedak"
				local watcher = make(name, 0, lane.x, lane.z - 120)
				local target = make("fedak", 1, lane.x, lane.z + 120)
				wait(50)
				local e = expectedLane(lane.id)
				local eye = eyeOf(watcher, name)
				judge(
					string.format("lane %d, %s, %s with its eye at %.0f sees through", lane.id, lane.what, name, eye),
					foretold(e.sightAt, eye),
					seenBy(target, 0)
				)
				clear()
			end
		end
	end)

	part("lane shots", "which door stops the line of a shot, also at 45 degrees? (1, doors)", function()
		for _, lane in ipairs(S.C) do
			local free, all = 0, 0
			for n = -4, 4 do
				for _, angle in ipairs({ -45, -30, -15, 0, 15, 30, 45 }) do
					local a = math.rad(angle)
					local x = lane.x + n * 3
					local dx, dz = math.sin(a) * 60, math.cos(a) * 60
					local y = S.floor + S.gun
					local long = Spring.TraceRayGroundBetweenPositions(x - dx, y, lane.z - dz, x + dx, y, lane.z + dz)
					all = all + 1
					if not long or long < 0 or long >= 119.5 then
						free = free + 1
					end
				end
			end
			local e = expectedLane(lane.id).through
			-- A gap is a line, so a count is right when both leak or neither does.
			judge(
				string.format("lane %d, %s, lines at %d over the floor that get through, of %d", lane.id, lane.what, S.gun, all),
				e,
				free,
				e == free or (e > 0 and e < all and free > 0 and free < all)
			)
		end
	end)

	-- Whether a path goes through a lane, and not round by another.
	local function pathThrough(def, lane)
		local path = Spring.RequestPath(def.moveDef.id, lane.x, S.floor, lane.north - 60, lane.x, S.floor, lane.south + 60, 16)
		if not path then
			return false
		end
		local px, pz = lane.x, lane.north - 60
		local through = false
		for _, point in ipairs(path:GetPathWayPoints() or {}) do
			local x, z = point[1], point[3]
			if (pz - lane.z) * (z - lane.z) <= 0 and z ~= pz then
				local t = (lane.z - pz) / (z - pz)
				through = abs(px + (x - px) * t - lane.x) <= lane.hall / 2
			end
			px, pz = x, z
		end
		return through
	end

	local WALKERS = { "fedak", "fedcommander", "lozreaper", "fedcommander_up4", "lozmammoth", "fedjuggernaut" }
	local function wide(def)
		return def.moveDef.xsize * 8
	end
	local function kindOf(def)
		return def.moveDef.name:lower():find("wheel") and "wheels" or "walker"
	end

	part("paths", "for whom does the engine find a path through each door? (3, 10)", function()
		-- The path finders look at the slope under a unit's middle alone. So a unit that is too wide
		-- for a door gets a path through it. Whether it fits is in the next group.
		for _, name in ipairs(WALKERS) do
			local def = defOf(name)
			for _, lane in ipairs(S.C) do
				local e = expectedLane(lane.id)
				local expected = e[kindOf(def)]
				if lane.id == 3 then
					expected = false
				end
				judge(
					string.format("lane %d (%d clear), path for %s, %d wide", lane.id, lane.clear, name, wide(def)),
					expected,
					pathThrough(def, lane)
				)
			end
			local b = S.D.bridge
			local path = Spring.RequestPath(def.moveDef.id, (S.D.x0 + S.D.x1) / 2, S.floor, b.z, b.x1 + 100, S.floor, b.z, 16)
			local last = path and path:GetPathWayPoints()
			last = last and last[#last]
			judge(
				string.format("path over the bridge of 128 for %s", name),
				true,
				last ~= nil and abs(last[1] - b.x1 - 100) < 60
			)
		end
	end)

	part("walks", "who gets through each door? (3, 10)", function()
		parts()
		for _, name in ipairs(WALKERS) do
			local def = defOf(name)
			local big = wide(def) > 112
			local jobs = {}
			for _, lane in ipairs(S.C) do
				-- Side by side the largest would push each other, so it tries every other one.
				if not big or lane.id == 1 or lane.id == 5 or lane.id == 11 or lane.id == 13 then
					jobs[#jobs + 1] = function()
						local id = make(name, 0, lane.x, lane.north - (big and 100 or 60))
						if not id then
							return
						end
						wait(20)
						moveTo(id, lane.x, lane.south + 60)
						local distance = lane.south - lane.north + 200
						local limit = floor(3 * distance / speedOf(name)) + 300
						local crossed
						local pz = lane.north
						local took = waitFor(function()
							local x, _, z = place(id)
							if not x then
								return true
							end
							if pz < lane.z and z >= lane.z then
								crossed = abs(x - lane.x) <= lane.hall / 2
							end
							pz = z
							return crossed ~= nil and z > lane.south
						end, limit)
						local e = expectedLane(lane.id)
						local path = e[kindOf(def)] and lane.id ~= 3
						local expected
						if not path then
							expected = false
						elseif wide(def) <= lane.clear then
							expected = true
						end
						local x, _, z = place(id)
						judge(
							string.format("lane %d (%d clear), %s, %d wide, walks through", lane.id, lane.clear, name, wide(def)),
							expected,
							crossed == true
						)
						if crossed ~= true and x and expected ~= false then
							say("[walks] lane %d, %s ended at %.0f, %.0f after %s frames", lane.id, name, x - lane.x, z - lane.z, tostring(took or limit))
						end
					end
				end
			end
			together(jobs)
			clear()
		end
		-- And into the building: from the land, through the door of 192 and that of 96.
		for _, name in ipairs({ "fedak", "fedcommander", "lozreaper", "fedcommander_up4" }) do
			local def = defOf(name)
			local id = make(name, 0, S.A.southDoor.x, S.A.z1 + 200, "north")
			wait(20)
			moveTo(id, S.A.room1.x, S.A.room1.z)
			local limit = floor(3 * 1400 / speedOf(name)) + 300
			local took = waitFor(function()
				return away(id, S.A.room1.x, S.A.room1.z) < 60
			end, limit)
			local expected
			if wide(def) <= 96 then
				expected = true
			end
			judge(string.format("%s, %d wide, walks from the land into the far room", name, wide(def)), expected, took ~= nil)
			clear()
		end
	end)

	part("narrow", "does an opening keep large units out when what stands beside it blocks? (3, 10)", function()
		parts()
		local lane = S.C[1]
		local made = {}
		for _, side in ipairs({ -1, 1 }) do
			local x = lane.x + side * 56
			local id = Spring.CreateFeature("cis_light_post", x, ground(x, lane.z), lane.z, 0)
			-- The last value says that heavy units do not crush it.
			Spring.SetFeatureBlocking(id, true, true, true, true, false)
			made[#made + 1] = id
		end
		judge("the posts block", true, blockedAt(lane.x - 56, lane.z) and blockedAt(lane.x + 56, lane.z))
		for _, name in ipairs(WALKERS) do
			local def = defOf(name)
			local fits = wide(def) <= 96
			judge(string.format("a path between two posts 96 apart for %s, %d wide", name, wide(def)), fits, pathThrough(def, lane))
			local id = make(name, 0, lane.x, lane.north - 100)
			wait(20)
			moveTo(id, lane.x, lane.south + 60)
			local crossed = waitFor(function()
				local _, _, z = place(id)
				return z and z > lane.z + 100
			end, floor(3 * (lane.south - lane.north + 200) / speedOf(name)) + 300)
			local x, _, z = place(id)
			judge(string.format("%s walks through", name), fits, crossed ~= nil and abs(x - lane.x) < lane.hall / 2 + 40)
			say("[narrow] ... ended at %.0f, %.0f from the door", x - lane.x, z - lane.z)
			clear()
		end
		for _, id in ipairs(made) do
			Spring.DestroyFeature(id)
		end
	end)

	-- 4. Where shots end -------------------------------------------------------------------
	-- Lets a unit shoot at a place on the ground and gives where its first shots exploded.
	local function shootAt(name, x, z, tx, tz, limit)
		local id = make(name, 0, x, z, tz > z and "south" or "north")
		wait(30)
		blastsOf[id], shotsOf[id] = nil, nil
		Spring.GiveOrderToUnit(id, CMD.ATTACK, { tx, ground(tx, tz), tz }, 0)
		waitFor(function()
			return blastsOf[id] ~= nil and #blastsOf[id] >= 2
		end, limit)
		local blast = blastsOf[id] and blastsOf[id][1]
		return blast, shotsOf[id] or 0
	end
	local GUNS = { "fedthud", "fedak", "lozreaper" }

	part("shot ends", "do shots stop at a wall's model, at a shut door, and over ground that is not drawn? (2, 4)", function()
		parts()
		for _, lane in ipairs(S.C) do
			if lane.id == 12 or lane.id == 4 or lane.id == 5 or lane.id == 7 or lane.id == 8 or lane.id == 9 or lane.id == 10 then
				for _, name in ipairs(GUNS) do
					local blast, shots = shootAt(name, lane.x, lane.z - 150, lane.x, lane.z + 150, 400)
					local arcs = WeaponDefs[defOf(name).weapons[1].weaponDef].type == "Cannon"
					local expected
					if lane.id == 12 then
						expected = true
					elseif not arcs then
						expected = false
					end
					judge(
						string.format("lane %d, %s, a shot of %s gets past", lane.id, lane.what, name),
						expected,
						blast and blast.z > lane.z + 30 or false
					)
					say(
						"[shot ends] lane %d, %s made %d shots, the first ended %s from the door and %s over the floor",
						lane.id,
						name,
						shots,
						blast and string.format("%.0f", blast.z - lane.z) or "nowhere",
						blast and string.format("%.0f", blast.y - S.floor) or "-"
					)
					clear()
				end
			end
		end
		-- From a gun on the deck the edge of the deck hides ground that is lower. So let a shell and a
		-- laser bolt go over the patch and fall or fly down on it.
		for _, patch in ipairs(S.E) do
			for _, name in ipairs({ "fedthud", "fedak" }) do
				local owner = make(name, 0, patch.x, patch.deckZ)
				wait(20)
				blastsOf[owner] = nil
				local weapon = defOf(name).weapons[1].weaponDef
				Spring.SpawnProjectile(weapon, {
					pos = { patch.x, S.floor + 60, patch.z - 60 },
					["end"] = { patch.x, patch.height, patch.z + 60 },
					speed = { 0, -12, 3 },
					owner = owner,
					team = 0,
					ttl = 300,
					gravity = -0.1,
				})
				waitFor(function()
					return blastsOf[owner] ~= nil
				end, 300)
				local blast = blastsOf[owner] and blastsOf[owner][1]
				judge(
					string.format("%s patch, a shot of %s from above ends at the height of its unseen ground", patch.id, name),
					patch.height,
					blast and floor(blast.y + 0.5) or "no blast",
					blast ~= nil and abs(blast.y - patch.height) < 25
				)
				clear()
			end
		end
	end)

	-- 5. Edges -------------------------------------------------------------------------------
	part("edges", "do units stop at a deck's edge, what happens to one that is pushed over, and who walks on ground that is not drawn? (4)", function()
		parts()
		local d = S.D
		local z = (d.z0 + d.z1) / 2
		local id = make("fedak", 0, d.x0 + 150, z)
		wait(20)
		moveTo(id, d.x0 - 150, z)
		wait(400)
		local _, y = place(id)
		judge("a bot ordered over the edge stays on the deck", true, y ~= nil and y > S.floor - 5)
		clear()
		for _, name in ipairs({ "fedak", "lozreaper" }) do
			local pushed = make(name, 0, d.x0 + 30, z)
			wait(20)
			local before = health(pushed)
			-- Just over the edge and no further, because a long push carries it over the whole gap.
			for _ = 1, 60 do
				if alive(pushed) and place(pushed) > d.x0 - 12 then
					Spring.AddUnitImpulse(pushed, -0.8, 0.4, 0)
				end
				wait(3)
			end
			wait(300)
			local x, py = place(pushed)
			say(
				"[edges] %s, pushed over the edge: at %s from it, %s high, health %.0f of %.0f, %s",
				name,
				x and string.format("%.0f", d.x0 - x) or "-",
				py and string.format("%.0f", py) or "-",
				health(pushed),
				before,
				alive(pushed) and "alive" or "dead"
			)
			judge(name .. " pushed over the edge lives", nil, alive(pushed) or false)
			if alive(pushed) then
				moveTo(pushed, d.x0 + 150, z)
				wait(600)
				judge(name .. " gets out of the drop by itself", false, alive(pushed) and select(2, place(pushed)) > S.floor - 5 or false)
			end
			clear()
		end
		for _, patch in ipairs(S.E) do
			local walker = make("fedak", 0, patch.x, patch.deckZ - 100)
			wait(20)
			moveTo(walker, patch.x, patch.z)
			wait(500)
			judge(
				string.format("%s patch, a bot walks onto the unseen ground", patch.id),
				patch.height == S.floor,
				away(walker, patch.x, patch.z) < 60
			)
			clear()
		end
	end)

	-- 6. The rule on shots -----------------------------------------------------------------------
	-- What it is, the unit, and the type of weapon that it keeps. Many units of this game carry
	-- several kinds, and a straight beam beside a missile would answer for it.
	local GUNS_OF_ALL_KINDS = {
		{ "a tall commander", "fedcommander_up4" },
		{ "a gun with a high arc", "fedavalanche", "Cannon", 1 },
		{ "a gun with a low arc", "fedthud", "Cannon", 0 },
		{ "a climbing missile", "fedjuggernaut", "StarburstLauncher" },
	}
	-- A walker of the game with a beam. The engine lets a beam hit at once.
	for _, name in ipairs({ "lozmammoth", "lozsilverback", "lozwarlord", "lozroach" }) do
		for _, w in ipairs(defOf(name) and defOf(name).weapons or {}) do
			if WeaponDefs[w.weaponDef].type == "BeamLaser" and #GUNS_OF_ALL_KINDS == 4 then
				GUNS_OF_ALL_KINDS[5] = { "a beam", name, "BeamLaser" }
			end
		end
	end
	local function makeGun(gun, x, z, facing, fire)
		local id = make(gun[2], 0, x, z, facing, fire)
		for n, w in ipairs(defOf(gun[2]).weapons) do
			if gun[3] and WeaponDefs[w.weaponDef].type ~= gun[3] then
				Spring.SetUnitWeaponState(id, n, { reloadState = frame + 1e5 })
			end
		end
		if gun[4] and CMD.TRAJECTORY then
			Spring.GiveOrderToUnit(id, CMD.TRAJECTORY, { gun[4] }, 0)
		end
		return id
	end

	-- Whether the line from x, z to a victim north of a wall crosses the wall, which runs along x
	-- from x0 to x1 with its faces at z0 and z1. Worked out here and not asked of the gadget.
	local function wallBetween(wall, x, z, vx, vz)
		if z <= wall.z0 or vz >= wall.z1 then
			return false
		end
		for _, face in ipairs({ wall.z0, wall.z1 }) do
			local t = (face - z) / (vz - z)
			local at = x + (vx - x) * t
			if t >= 0 and t <= 1 and at > wall.x0 and at < wall.x1 then
				return true
			end
		end
		return false
	end

	-- Watches a victim for some frames. Gives the health that it lost, and how much of that while
	-- the wall was between it and the one that shoots. A unit that is ordered to shoot walks round
	-- the wall in the end, and then it may.
	local LATE = 45
	local function watchVictim(victim, shooter, wall, frames)
		local last, lost, through, late, free = health(victim), 0, 0, 0, nil
		local vx, _, vz = place(victim)
		for _ = 1, frames do
			wait(1)
			local x, _, z = place(shooter)
			if x and wallBetween(wall, x, z, vx, vz) then
				free = nil
			elseif not free then
				free = frame
			end
			local now = health(victim)
			if now < last then
				lost = lost + last - now
				if not free then
					through = through + last - now
				elseif frame - free < LATE then
					late = late + last - now
				end
			end
			last = now
		end
		return lost, through, late, free ~= nil
	end

	-- How far a unit has to be to shoot, and how far it can.
	local function reach(name)
		local far = 0
		for n = 1, #defOf(name).weapons do
			far = max(far, WeaponDefs[defOf(name).weapons[n].weaponDef].range)
		end
		return far
	end

	part("rule", "is anybody behind a wall hurt, by any gun and any order? (9)", function()
		local wall = S.B[1]
		local WALL = { x0 = wall.x - 320, x1 = wall.x + 320, z0 = wall.z - wall.half, z1 = wall.z + wall.half }
		for _, mode in ipairs({ "off", "targets", "all" }) do
			if mode == "off" then
				parts()
			elseif mode == "targets" then
				parts("eyes", "targets")
			else
				parts("all")
			end
			for _, gun in ipairs(GUNS_OF_ALL_KINDS) do
				local what, name = gun[1], gun[2]
				for _, how in ipairs({ "its own choice", "an order", "the ground" }) do
					local back = min(260, reach(name) * 0.5)
					local victim = make("fedcommander_up4", 1, wall.x, wall.z - 110)
					-- Somebody who sees the victim, so that it can be a target at all.
					local spotter = make("fedak", 0, wall.x + 220, wall.z - 150)
					Spring.SetUnitNeutral(spotter, true)
					local shooter = makeGun(gun, wall.x, wall.z + back, "north", how == "its own choice")
					wait(60)
					local was = walls("counts")
					shotsOf[shooter] = nil
					if how == "an order" then
						Spring.GiveOrderToUnit(shooter, CMD.ATTACK, { victim }, 0)
					elseif how == "the ground" then
						Spring.GiveOrderToUnit(shooter, CMD.ATTACK, { wall.x, S.floor, wall.z - 110 }, 0)
					end
					local lost, through, late, round = watchVictim(victim, shooter, WALL, 400)
					local now = walls("counts")
					local expected
					if mode == "all" or mode == "targets" and how == "its own choice" then
						expected = 0
					end
					judge(
						string.format("walls %s, %s (%s) by %s, health lost with the wall between them", mode, what, name, how),
						expected,
						through
					)
					say(
						"[rule] ... %.0f lost in all, %.0f of it just after the line came free, %d shots, %d taken away, %d hits given back, %d targets refused, moved %.0f%s",
						lost,
						late,
						shotsOf[shooter] or 0,
						now.shotsTaken - was.shotsTaken,
						now.damageStopped - was.damageStopped,
						now.targetsRefused - was.targetsRefused,
						alive(shooter) and away(shooter, wall.x, wall.z + back) or 0,
						round and ", and it is round the wall" or ""
					)
					clear()
				end
			end
		end
	end)

	part("open field", "do the same units fight as before where no wall is between them? (9)", function()
		parts("all")
		for _, gun in ipairs(GUNS_OF_ALL_KINDS) do
			local what, name = gun[1], gun[2]
			do
				local x, z = 3300, 1300
				local victim = make("fedcommander_up4", 1, x, z)
				local shooter = makeGun(gun, x, z + min(450, reach(name) * 0.8), "north", true)
				wait(30)
				local before = health(victim)
				waitFor(function()
					return health(victim) < before
				end, 600)
				judge(string.format("%s (%s) hurts what it chose on open land", what, name), true, health(victim) < before)
				say("[open field] ... %d shots told of", shotsOf[shooter] or 0)
				clear()
			end
		end
		-- Over a drop, from deck to land.
		local d = S.D
		local victim = make("fedcommander_up4", 1, d.x0 + 200, d.z0 + 80)
		make("fedak", 0, d.x0 + 200, d.z0 - 192 - 40, "south", true)
		wait(20)
		local before = health(victim)
		waitFor(function()
			return health(victim) < before
		end, 600)
		judge("a bot on the land hurts one on the deck, over the drop", true, health(victim) < before)
		clear()
	end)

	part("splash", "splash through a wall, shots through a door, and guns inside a room (9)", function()
		local wall = S.B[1]
		for _, on in ipairs({ false, true }) do
			if on then
				parts("all")
			else
				parts()
			end
			local behind = make("fedcommander_up4", 1, wall.x, wall.z - wall.half - 70)
			local beside = make("fedcommander_up4", 1, wall.x + 120, wall.z + wall.half + 70)
			local owner = make("fedak", 0, wall.x - 60, wall.z + 300)
			wait(40)
			local a, b = health(behind), health(beside)
			Spring.SpawnExplosion(wall.x, S.floor + 5, wall.z + wall.half + 5, 0, 0, 0, {
				weaponDef = defOf("fedak").weapons[1].weaponDef,
				owner = owner,
				-- A number, because the engine reads the wrong value when it is given a table.
				damages = 500,
				damageAreaOfEffect = 260,
				edgeEffectiveness = 1,
				explosionSpeed = 100,
			})
			wait(20)
			judge(string.format("walls %s, a blast at the wall hurts who is behind it", on and "on" or "off"), not on, health(behind) < a)
			judge(string.format("walls %s, and who stands on its side", on and "on" or "off"), true, health(beside) < b)
			clear()
		end
		-- Through the wide door of the building, which has a roof.
		local door = S.A.southDoor
		local DOOR = { x0 = door.x - 128, x1 = door.x + 128, z0 = door.z, z1 = door.z }
		for _, state in ipairs({ "open", "shut" }) do
			walls("door", "A-south", state)
			for _, gun in ipairs(GUNS_OF_ALL_KINDS) do
				if gun[2] ~= "fedcommander_up4" then
					parts("all")
					local victim = make("fedcommander_up4", 1, door.x, door.z - 180)
					local shooter = makeGun(gun, door.x, door.z + 200, "north")
					local spotter = make("fedak", 0, door.x + 150, door.z - 220)
					Spring.SetUnitNeutral(spotter, true)
					wait(60)
					local was = walls("counts")
					shotsOf[shooter] = nil
					Spring.GiveOrderToUnit(shooter, CMD.ATTACK, { victim }, 0)
					local lost, outside = watchVictim(victim, shooter, DOOR, 400)
					local now = walls("counts")
					local flat = gun[3] == "BeamLaser" or gun[4] == 0
					judge(
						string.format("door %s, %s (%s) outside hurts who is in the room", state, gun[1], gun[2]),
						state == "open" and flat,
						outside > 0
					)
					say(
						"[splash] ... %.0f lost, %.0f of it from outside, %d shots, %d taken away, %d hits given back, moved %.0f",
						lost,
						outside,
						shotsOf[shooter] or 0,
						now.shotsTaken - was.shotsTaken,
						now.damageStopped - was.damageStopped,
						alive(shooter) and away(shooter, door.x, door.z + 200) or 0
					)
					clear()
				end
			end
		end
		walls("door", "A-south", "open")
		for _, gun in ipairs(GUNS_OF_ALL_KINDS) do
			if gun[2] ~= "fedcommander_up4" then
				parts("all")
				local victim = make("fedcommander_up4", 1, S.A.room2.x + 150, S.A.room2.z - 100)
				local shooter = makeGun(gun, S.A.room2.x - 170, S.A.room2.z + 120, "east")
				wait(40)
				local before = health(victim)
				Spring.GiveOrderToUnit(shooter, CMD.ATTACK, { victim }, 0)
				waitFor(function()
					return health(victim) < before
				end, 500)
				judge(string.format("%s (%s) hurts who is in the same room", gun[1], gun[2]), true, health(victim) < before)
				clear()
			end
		end
	end)

	-- 7. Hidden from the air ---------------------------------------------------------------------
	part("from the air", "does an aircraft beside a building see who is in it? (9)", function()
		local room = S.A.room2
		for _, hide in ipairs({ false, true }) do
			if hide then
				parts("eyes", "air", "hide")
			else
				parts("eyes", "air")
			end
			for _, far in ipairs({ 70, 300, 600 }) do
				local target = make("fedak", 1, room.x, room.z + 60)
				local x, z = room.x, S.A.z0 - far
				local ship = make("fedcondor", 0, x, z - 200)
				wait(10)
				-- To and fro, because one with nothing to do lands, and then it is no aircraft that
				-- looks over the wall.
				moveTo(ship, x, z)
				Spring.GiveOrderToUnit(ship, CMD.PATROL, { x + 120, S.floor, z }, CMD.OPT_SHIFT)
				waitFor(function()
					return away(ship, x, z) < 130
				end, 600)
				wait(60)
				local _, up = place(ship)
				judge(string.format("the gunship is in the air, %.0f up", (up or 0) - S.floor), true, up ~= nil and up > S.floor + 50)
				local expected
				if hide then
					expected = false
				end
				judge(string.format("hiding %s, a gunship %d from the wall sees a bot in the room", hide and "on" or "off", far), expected, seenBy(target, 0))
				if hide then
					judge("... the engine by itself would show it", nil, Spring.IsUnitInLos(target, 0))
					local friend = make("fedak", 0, room.x - 150, room.z + 60)
					wait(60)
					judge("a bot of its team in the room shows it", true, seenBy(target, 0))
					Spring.DestroyUnit(friend, false, true)
					wait(60)
					judge("and when that one is gone it is hidden again", false, seenBy(target, 0))
				end
				clear()
			end
		end
	end)

	-- 8. Aircraft -----------------------------------------------------------------------------------
	local FLYERS = { "fedsparrow", "fedswift", "fedcrow", "fedfalcon", "lozlocust", "fedcondor", "lozdragonfly", "fedairengineer" }

	-- What an aircraft did, from now on until its record is stopped.
	local flights = {}
	local function record(id)
		local f = { id = id, near = 1e9, low = 1e9, slow = 1e9, turn = 0, since = frame }
		flights[#flights + 1] = f
		return f
	end
	local function watchFlights()
		for n = #flights, 1, -1 do
			local f = flights[n]
			local x, y, z = place(f.id)
			if f.trace and x and not f.stop and ((frame - f.since) % 15 == 0 or f.close and (walls("building", x, z) or 1e9) < f.close) then
				local id, _, _, a, _, c = Spring.GetUnitCurrentCommand(f.id)
				local _, vy, _, v = Spring.GetUnitVelocity(f.id)
				f.trace[#f.trace + 1] = string.format(
					"%d: %.0f,%.0f up %.0f, %.0f from it, speed %.1f, climbs %.1f%s, order %s %s",
					frame - f.since, x, z, y - ground(x, z), walls("building", x, z) or 0, v or 0, vy or 0,
					(f.close and string.format(", %d turns so far, state %s", walls("counts").turns, tostring((Spring.GetUnitMoveTypeData(f.id) or {}).aircraftState)) or "") .. (Spring.MoveCtrl.IsEnabled(f.id) and ", steered by Lua" or ""),
					tostring(id), a and c and string.format("%.0f,%.0f", a, c) or tostring(a)
				)
			end
			if f.stop or not x then
				table.remove(flights, n)
			elseif y - ground(x, z) > 25 then
				local d = walls("building", x, z) or 1e9
				if d < f.near then
					f.near, f.nearAt = d, frame - f.since
				end
				local vx, _, vz = Spring.GetUnitVelocity(f.id)
				local v = sqrt(vx * vx + vz * vz)
				if frame - f.since > 90 then
					f.low = min(f.low, y - ground(x, z))
					f.slow = min(f.slow, v)
				end
				if f.vx and v > 1 and f.v > 1 then
					local c = (vx * f.vx + vz * f.vz) / (v * f.v)
					f.turn = max(f.turn, math.deg(math.acos(max(-1, min(1, c)))))
				end
				f.vx, f.vz, f.v = vx, vz, v
			end
		end
	end
	local EDGE = 64
	local function sayTrace(name, f)
		for _, line in ipairs(f.trace or {}) do
			say("[%s] %s at %s", group, name, line)
		end
	end

	local function report(name, what, f, unsure)
		if f.near > 1e8 then
			say("[%s] %s, %s: it never flew", group, name, what)
			return
		end
		-- The rule: never over the building. The gadget wants to keep EDGE more than that.
		local expected
		if not unsure then
			expected = true
		end
		judge(string.format("%s, %s, stays out of the building", name, what), expected, f.near > 0)
		say(
			"[%s] ... at the closest %.0f from the building, %.0f over the edge, lowest %.0f, slowest %.1f, sharpest turn %.1f degrees a frame",
			group,
			f.near,
			max(0, EDGE - f.near),
			f.low < 1e8 and f.low or 0,
			f.slow < 1e8 and f.slow or 0,
			f.turn
		)
	end

	-- Flies all aircraft at once, side by side. `order(id, name, n)` gives the order. `done` says when
	-- one has arrived.
	-- The engine ends an order to move when a plane is within its turning circle of the place.
	local function arrival(name)
		local def = defOf(name)
		return def.isStrafingAirUnit and max(200, (def.turnRadius or 0) + 16) or 200
	end

	local function fly(what, start, order, done, limitOf, expected, unsure)
		local jobs = {}
		for n, name in ipairs(FLYERS) do
			jobs[#jobs + 1] = function()
				local x, z = start(n)
				local id = make(name, 0, x, z)
				if not id then
					return
				end
				wait(5)
				local f = record(id)
				f.trace = name == "fedfalcon" and {} or nil
				order(id, name, n)
				local took = waitFor(function()
					return not alive(id) or (done and done(id, n, arrival(name)))
				end, limitOf(name))
				-- Over its time. How long does it take then?
				local late
				if done and not took then
					f.trace = nil
					late = waitFor(function()
						return not alive(id) or done(id, n, arrival(name))
					end, 4000)
				end
				f.stop = true
				report(name, what, f, unsure)
				if done then
					judge(string.format("%s, %s, arrives", name, what), expected, took ~= nil and alive(id))
					say("[%s] ... after %s frames%s", group, tostring(took), not took and string.format(", its limit is %d, and %s more", limitOf(name), tostring(late)) or "")
				end
			end
		end
		together(jobs)
		clear()
	end

	local function spread(x, n)
		return x + (n - 4.5) * 90
	end

	part("flights", "do aircraft stay out of a building, and get to the other side? (9)", function()
		local a = S.A
		local cx, cz = (a.x0 + a.x1) / 2, (a.z0 + a.z1) / 2
		local north, south = 140, a.z1 + 330
		local function limit(distance)
			return function(name)
				-- Three times the straight way, and time to take off.
				return floor(3 * distance / speedOf(name)) + 400
			end
		end
		local victim
		for _, on in ipairs({ false, true }) do
			if on then
				parts("all")
			else
				-- The same without the gadget, to know how long it takes over the building.
				parts()
			end
			local with = on and "walls on" or "walls off"
			if on then
				fly(with .. ", ordered into the room", function(n)
					return spread(cx, n), north
				end, function(id, _, n)
					moveTo(id, spread(cx, n), cz)
				end, nil, function()
					return 700
				end)
			end
			fly(with .. ", to the other side, head on", function(n)
				return spread(cx, n), north
			end, function(id, _, n)
				moveTo(id, spread(cx, n), south)
			end, function(id, n, near)
				return away(id, spread(cx, n), south) < near and select(3, place(id)) > a.z1
			end, limit(south - north), true, not on)
			fly(with .. ", to the other side, at 45 degrees", function(n)
				return 500 + n * 60, 760 - n * 60
			end, function(id, _, n)
				moveTo(id, 1700 + n * 60, 1960 - n * 10)
			end, function(id, n, near)
				return away(id, 1700 + n * 60, 1960 - n * 10) < near and select(3, place(id)) > a.z1
			end, limit(1700), true, not on)
			if on then
				fly("patrols across", function(n)
					return spread(cx, n), north
				end, function(id, _, n)
					Spring.GiveOrderToUnit(id, CMD.PATROL, { spread(cx, n), S.floor, south }, 0)
				end, nil, function()
					return 1500
				end)
				victim = make("fedcommander_up4", 1, a.room1.x, a.room1.z)
				local before = health(victim)
				fly("ordered to attack a unit in the room", function(n)
					return spread(cx, n), north
				end, function(id)
					Spring.GiveOrderToUnit(id, CMD.ATTACK, { victim }, 0)
				end, nil, function()
					return 700
				end)
				-- `fly` clears all units, so what was lost is in what was given back.
				say("[flights] the unit in the room had %.0f health at the start of the attacks", before)
			end
		end
		-- What the ground of the room got, from an attack with a unit that lives through it.
		victim = make("fedcommander_up4", 1, a.room1.x, a.room1.z)
		wait(20)
		local before = health(victim)
		for n, name in ipairs({ "fedcrow", "fedfalcon", "fedcondor" }) do
			local id = make(name, 0, spread(cx, n * 2), north)
			Spring.GiveOrderToUnit(id, CMD.ATTACK, { a.room1.x, S.floor, a.room1.z }, 0)
		end
		wait(900)
		judge("health that a unit in the room lost to three aircraft that were ordered to bomb the room", 0, before - health(victim))
		clear()
	end)

	part("own choice", "do aircraft that look for targets themselves leave the units in a room alone? (9)", function()
		parts("all")
		local a = S.A
		local victim = make("fedcommander_up4", 1, a.room1.x, a.room1.z - 100)
		local spotter = make("fedak", 0, a.room1.x + 100, a.room1.z)
		Spring.SetUnitNeutral(spotter, true)
		wait(40)
		judge("the unit in the room is seen", true, seenBy(victim, 0))
		followed[victim] = {}
		local before, list = health(victim), {}
		for n, name in ipairs({ "fedcrow", "fedfalcon", "fedcondor", "lozlocust" }) do
			local id = make(name, 0, a.room1.x - 300 + n * 100, 300, "south", true)
			Spring.GiveOrderToUnit(id, CMD.MOVE_STATE, { 2 }, 0)
			Spring.GiveOrderToUnit(id, CMD.PATROL, { a.room1.x + 500, S.floor, a.z0 - 200 }, 0)
			list[n] = { id = id, name = name, f = record(id) }
		end
		wait(1500)
		judge("health that it lost in 1500 frames", 0, before - health(victim))
		sayCauses(victim)
		for _, p in ipairs(list) do
			p.f.stop = true
			report(p.name, "looking for targets", p.f)
			say("[own choice] ... %d shots", shotsOf[p.id] or 0)
		end
		clear()
	end)

	part("bay", "a bay 600 wide in a building: closed to planes, open to gunships (9)", function()
		parts("all")
		walls("grid", VFS.Include("mapconfig/coilbox_spike_bay.lua", {}, VFS.MAP))
		local b = S.bay
		fly("ordered into the bay", function(n)
			return b.x + (n - 4.5) * 60, 120
		end, function(id, _, n)
			moveTo(id, b.x + (n - 4.5) * 30, b.z)
		end, nil, function()
			return 900
		end)
		fly("made in the bay and ordered out", function(n)
			return b.x + (n - 4.5) * 50, b.z
		end, function(id, _, n)
			moveTo(id, 1500 + n * 60, 500)
		end, function(id, n)
			return away(id, 1500 + n * 60, 500) < 200
		end, function(name)
			return floor(3 * 1100 / speedOf(name)) + 400
		end, nil, true)
		walls("grid", VFS.Include("mapconfig/coilbox_rooms.lua", {}, VFS.MAP))
	end)

	part("near the edge", "do aircraft still fight right beside a building? (9)", function()
		parts("all")
		local a = S.A
		local cx = (a.x0 + a.x1) / 2
		for _, name in ipairs({ "fedcrow", "fedfalcon", "lozlocust", "fedcondor" }) do
			local far = name == "fedcondor" and 40 or 100
			local victim = make("fedcommander_up4", 1, cx, a.z0 - far)
			-- A gunship forgets an order to attack what nobody of its team sees.
			local spotter = make("fedak", 0, cx + 350, a.z0 - 250)
			Spring.SetUnitNeutral(spotter, true)
			local inside = make("fedak", 1, a.room1.x + 120, a.room1.z - 200)
			local id = make(name, 0, cx - 300, 120)
			wait(10)
			local f = record(id)
			local before = health(victim)
			Spring.GiveOrderToUnit(id, CMD.ATTACK, { victim }, 0)
			local took = waitFor(function()
				return health(victim) < before
			end, 2700)
			judge(string.format("%s hurts a unit %d from the wall", name, far), true, took ~= nil)
			say("[near the edge] ... after %s frames and %d shots", tostring(took), shotsOf[id] or 0)
			wait(200)
			f.stop = true
			report(name, "at that unit", f)
			judge("a bot in the room behind that wall is hurt", false, health(inside) < defOf("fedak").health)
			clear()
		end
		-- One that flies round the building with another behind it.
		local prey = make("fedswift", 1, a.x0 - 200, a.z0 - 200)
		local hunter = make("fedsparrow", 0, a.x0 - 500, a.z0 - 500, "south", true)
		wait(10)
		for _, p in ipairs({ { a.x1 + 200, a.z0 - 200 }, { a.x1 + 200, a.z1 + 200 }, { a.x0 - 200, a.z1 + 200 }, { a.x0 - 200, a.z0 - 200 } }) do
			Spring.GiveOrderToUnit(prey, CMD.PATROL, { p[1], S.floor, p[2] }, CMD.OPT_SHIFT)
		end
		local f, g = record(hunter), record(prey)
		g.trace, g.close = {}, 130
		Spring.GiveOrderToUnit(hunter, CMD.ATTACK, { prey }, 0)
		waitFor(function()
			return not alive(prey)
		end, 1800)
		f.stop, g.stop = true, true
		report("fedsparrow", "chasing a scout round the building", f)
		report("fedswift", "chased round the building", g)
		if g.near <= 0 then
			sayTrace("fedswift", g)
		end
		judge("the scout is dead in the end", nil, not alive(prey))
		clear()
	end)

	part("landing", "where does an aircraft land that has nothing to do beside a building? (9)", function()
		local a = S.A
		local cx = (a.x0 + a.x1) / 2
		for _, on in ipairs({ false, true }) do
			if on then
				parts("all")
			else
				parts()
			end
			local with = on and "walls on" or "walls off"
			local jobs = {}
			for n, name in ipairs(FLYERS) do
				jobs[n] = function()
					local x = spread(cx, n)
					local id = make(name, 0, x, 200)
					wait(60)
					local f = record(id)
					moveTo(id, x, a.z0 - 100)
					waitFor(function()
						local _, _, z = place(id)
						return z and z > a.z0 - 220
					end, 600)
					-- A widget of the game sets aircraft to stay in the air.
					Spring.GiveOrderToUnit(id, CMD.IDLEMODE, { 1 }, 0)
					wait(1)
					judge(string.format("%s, %s is set to land", with, name), true, (Spring.GetUnitStates(id) or {}).autoland == true)
					local was = walls("counts").landings
					f.trace = on and name == "fedfalcon" and {} or nil
					Spring.GiveOrderToUnit(id, CMD.STOP, {}, 0)
					local took = waitFor(function()
						local px, py, pz = place(id)
						local _, _, _, v = Spring.GetUnitVelocity(id)
						return px and py - ground(px, pz) < 5 and (v or 0) < 0.2
					end, 1500)
					local late
					if not took then
						f.trace = nil
						late = waitFor(function()
							local px, py, pz = place(id)
							local _, _, _, v = Spring.GetUnitVelocity(id)
							return px and py - ground(px, pz) < 5 and (v or 0) < 0.2
						end, 2000)
					end
					f.stop = true
					local px, _, pz = place(id)
					local expected
					if on then
						expected = true
					end
					judge(string.format("%s, %s lands", with, name), expected, took ~= nil)
					judge(string.format("%s, %s ends outside", with, name), expected, px ~= nil and walls("building", px, pz) > 0)
					say(
						"[landing] ... after %s frames%s, %.0f from the building, %d places given so far",
						tostring(took),
						not took and " and " .. tostring(late) .. " more" or "",
						px and walls("building", px, pz) or -1,
						walls("counts").landings - was
					)
					report(name, with .. ", on its way down", f, not on)
				end
			end
			together(jobs)
			clear()
		end
	end)

	part("transports", "can a transport bring units into a closed room, or out of it? (9)", function()
		parts("all")
		local a = S.A
		local ship = make("lozdragonfly", 0, 1300, 600)
		local bot = make("fedak", 0, 1400, 700)
		wait(20)
		Spring.GiveOrderToUnit(ship, CMD.LOAD_UNITS, { bot }, 0)
		local took = waitFor(function()
			return Spring.GetUnitTransporter(bot) == ship
		end, 900)
		judge("the transport loads on open land", true, took ~= nil)
		local f = record(ship)
		Spring.GiveOrderToUnit(ship, CMD.UNLOAD_UNITS, { a.room1.x, S.floor, a.room1.z, 60 }, 0)
		wait(900)
		local x, _, z = place(bot)
		judge("a unit that should be unloaded in the room gets in", false, not Spring.GetUnitTransporter(bot) and walls("building", x, z) < 0)
		judge("the order is gone after that", true, Spring.GetUnitCommandCount and Spring.GetUnitCommandCount(ship) == 0 or not Spring.GetUnitCurrentCommand(ship))
		Spring.GiveOrderToUnit(ship, CMD.UNLOAD_UNITS, { a.x0 + 300, S.floor, a.z0 - 40, 30 }, 0)
		took = waitFor(function()
			return Spring.GetUnitTransporter(bot) == nil
		end, 900)
		x, _, z = place(bot)
		judge("it unloads 40 from the wall", true, took ~= nil)
		judge("... and the unit is outside", true, walls("building", x, z) > 0)
		wait(100)
		local inside = make("fedak", 0, a.room1.x + 80, a.room1.z + 80)
		wait(20)
		Spring.GiveOrderToUnit(ship, CMD.LOAD_UNITS, { inside }, 0)
		wait(900)
		judge("a unit in the room is lifted out", false, Spring.GetUnitTransporter(inside) == ship)
		f.stop = true
		report("lozdragonfly", "with these orders", f)
		clear()
	end)

	part("made inside", "aircraft and their factories in a closed room (9)", function()
		parts("all")
		local a = S.A
		local factory = "fedairplant"
		local builder
		for _, def in pairs(UnitDefs) do
			for _, option in ipairs(def.buildOptions or {}) do
				if option == defOf(factory).id and not def.canFly and def.speed > 0 and (not builder or def.name < builder) then
					builder = def.name
				end
			end
		end
		if builder then
			for _, at in ipairs({ { "in the room", a.room2.x, a.room2.z, false }, { "on the land", 3300, 1500, true } }) do
				local id = make(builder, 0, at[2] - 120, at[3])
				wait(20)
				Spring.GiveOrderToUnit(id, -defOf(factory).id, { at[2] + 40, S.floor, at[3], 0 }, 0)
				wait(400)
				local found = false
				for _, other in ipairs(Spring.GetUnitsInCylinder(at[2] + 40, at[3], 150)) do
					if Spring.GetUnitDefID(other) == defOf(factory).id then
						found = true
						mine[other] = true
					end
				end
				judge(string.format("%s starts a %s %s", builder, factory, at[1]), at[4], found)
				clear()
			end
		else
			say("[made inside] nobody in this game builds %s", factory)
		end
		local plane = make("fedsparrow", 0, a.room2.x, a.room2.z)
		wait(30)
		local x, _, z = place(plane)
		judge("a fighter that is made in the room is outside a moment later", true, x ~= nil and walls("building", x, z) > 0)
		clear()
	end)

	part("wrecks", "does an aircraft that is shot down hurt who is in the building? (9)", function()
		local a = S.A
		local cx = a.room1.x
		for _, on in ipairs({ false, true }) do
			if on then
				parts("all")
			else
				parts()
			end
			for _, name in ipairs({ "fedfalcon", "fedcondor" }) do
				local victim = make("fedak", 1, cx, a.room1.z - 100)
				local killer = make("fedak", 1, cx - 600, 300)
				local id = make(name, 0, cx, 150)
				wait(20)
				moveTo(id, cx, a.z0 - 20)
				waitFor(function()
					local _, _, z = place(id)
					return z and z > a.z0 - 160
				end, 600)
				local before, count = health(victim), walls("counts").wrecksBurst
				local x, y, z = place(id)
				say("[wrecks] %s shot down %.0f before the wall, %.0f up", name, a.z0 - (z or 0), (y or 0) - S.floor)
				Spring.AddUnitDamage(id, 1e6, 0, killer, defOf("fedak").weapons[1].weaponDef)
				waitFor(function()
					return died[id] ~= nil
				end, 500)
				local d = died[id]
				if d and d.x then
					say("[wrecks] ... it ended %.0f from the building, %.0f up", walls("building", d.x, d.z), d.y - ground(d.x, d.z))
				end
				wait(30)
				local expected
				if on then
					expected = 0
				end
				judge(string.format("walls %s, health that a unit in the room lost to the wreck of %s", on and "on" or "off", name), expected, before - health(victim))
				if on then
					judge("it burst at the edge", nil, walls("counts").wrecksBurst - count)
				end
				clear()
			end
		end
	end)

	part("thrown", "does a unit that is thrown over a wall stay there? (9)", function()
		local wall = S.B[1]
		local strength
		for _, on in ipairs({ false, true }) do
			if on then
				parts("all")
			else
				parts()
			end
			for _, push in ipairs(on and { strength } or { 4, 7, 11, 16, 24 }) do
				local id = make("fedak", 0, wall.x, wall.z + wall.half + 40)
				wait(40)
				Spring.AddUnitImpulse(id, 0, push, -push * 0.6)
				wait(200)
				local _, _, z = place(id)
				local over = z ~= nil and z < wall.z - wall.half
				say("[thrown] walls %s, thrown with %d: %s", on and "on" or "off", push, z and string.format("ends %.0f from the middle of the wall", z - wall.z) or "dead")
				clear()
				if on then
					judge("a bot that would land behind the wall is behind it", false, over)
				elseif over then
					strength = push
					break
				end
			end
			if not strength then
				say("[thrown] no throw got a bot over the wall, so there is nothing to put back")
				break
			end
		end
	end)

	-- 9. Ground that is changed (#7524) ---------------------------------------------------------------
	-- A ridge is as high as the lowest place where one could cross it: the lowest of its columns, each
	-- by its highest point.
	local function ridgeHeight(r)
		local low = 1e9
		for dx = -48, 48, 8 do
			local high = 0
			for dz = -40, 40, 8 do
				high = max(high, ground(r.x + dx, r.z + dz) - S.floor)
			end
			low = min(low, high)
		end
		return low
	end
	local function ridgeProfile(r)
		local out = {}
		for dz = -56, 80, 8 do
			out[#out + 1] = string.format("%.0f", ground(r.x, r.z + dz) - S.floor)
		end
		return table.concat(out, " ")
	end
	-- Whether a bot with a low eye sees through a ridge, and whether one walks over it.
	local function crossing(r)
		parts("eyes")
		local watcher = make("fedcommander", 0, r.x, r.z - r.top / 2 - 40)
		local target = make("fedak", 1, r.x, r.z + r.top / 2 + 72)
		wait(50)
		local seen = seenBy(target, 0)
		Spring.DestroyUnit(target, false, true)
		wait(5)
		moveTo(watcher, r.x, r.z + 110)
		local before = r.z - 1
		local crossed = false
		waitFor(function()
			local x, _, z = place(watcher)
			if before < r.z and z >= r.z then
				crossed = abs(x - r.x) < r.long / 2
			end
			before = z
			return z >= r.z + 60
		end, 900)
		clear()
		return seen, crossed
	end

	local function craterStrength(w)
		local d = w.damages
		return (min((w.craterAreaOfEffect or 0) * 10, d[0] or 0) + (d.craterBoost or 0)) * (d.craterMult or 0)
	end

	part("craters", "do shots take a ridge down, and does a hard terrain type stop that? (#7524)", function()
		local best, second
		for id = 0, #WeaponDefs do
			local w = WeaponDefs[id]
			if w and not w.isShield and not w.impactOnly and (w.type == "Cannon" or w.type == "AircraftBomb" or w.type == "MissileLauncher" or w.type == "StarburstLauncher") then
				if not best or craterStrength(w) > craterStrength(best) then
					best, second = w, best
				end
			end
		end
		for _, w in ipairs({ best, second }) do
			say("[craters] %s, %s, crater strength %.0f, crater %.0f wide", w.name, w.type, craterStrength(w), (w.craterAreaOfEffect or 0) * 2)
		end
		for n = 1, 4 do
			local r = S.R[n]
			local a, b, c, d = Spring.GetGroundInfo(r.x, r.z)
			say("[craters] %s: terrain type %s, %s, hardness %s", r.id, tostring(a), tostring(b), tostring(type(a) == "string" and c or d))
			judge(string.format("%s, its height at first", r.id), 48, ridgeHeight(r), abs(ridgeHeight(r) - 48) < 0.5)
			local seen, crossed = crossing(r)
			judge(string.format("%s, untouched, a commander sees through", r.id), false, seen)
			judge(string.format("%s, untouched, a commander walks over", r.id), false, crossed)
			-- The game's own weapon first. Then a strength of 1,000 and of 5,000, which other games have.
			for _, blow in ipairs({ { best.name, best.id }, { "a blast of crater strength 1000", 1000 }, { "a blast of crater strength 5000", 5000 } }) do
				local own = blow[1] == best.name
				for hit = 1, 10 do
					if own then
						Spring.SpawnProjectile(best.id, {
							pos = { r.x, S.floor + 150, r.z },
							["end"] = { r.x, S.floor, r.z },
							speed = { 0, -10, 0 },
							team = 0,
							ttl = 90,
							gravity = -0.1,
						})
						wait(60)
					else
						Spring.SpawnExplosion(r.x, ground(r.x, r.z) + 1, r.z, 0, 1, 0, {
							weaponDef = best.id,
							damages = blow[2],
							craterAreaOfEffect = max(100, blow[2] / 10),
							damageAreaOfEffect = 16,
							edgeEffectiveness = 1,
							explosionSpeed = 100,
							damageGround = true,
						})
						wait(25)
					end
					if hit == 1 or hit == 3 or hit == 5 or hit == 10 then
						if r.soft and blow[2] == 1000 then
							local seenNow, crossedNow = crossing(r)
							say(
								"[craters] %s, after %d of %s: a commander %s and %s",
								r.id,
								hit,
								blow[1],
								seenNow and "sees through" or "does not see through",
								crossedNow and "walks over" or "does not walk over"
							)
						end
						say("[craters] %s, after %d of %s: %.1f high, its profile from north to south %s", r.id, hit, blow[1], ridgeHeight(r), ridgeProfile(r))
					end
				end
				if not r.soft then
					judge(string.format("%s, its height after 10 of %s", r.id, blow[1]), 48, ridgeHeight(r), abs(ridgeHeight(r) - 48) < 0.5)
				else
					judge(string.format("%s, its height after 10 of %s", r.id, blow[1]), nil, ridgeHeight(r))
				end
				local seenNow, crossedNow = crossing(r)
				local expected
				if not r.soft then
					expected = false
				end
				judge(string.format("%s, after 10 of %s, a commander sees through", r.id, blow[1]), expected, seenNow)
				judge(string.format("%s, after 10 of %s, a commander walks over", r.id, blow[1]), expected, crossedNow)
			end
		end
	end)

	part("levelling", "does a building that levels its ground change a ridge beside it? (#7524)", function()
		parts("eyes")
		-- What a commander builds, levels its ground and does not move: the widest that fits.
		local builder = "fedcommander"
		local pick
		for _, option in ipairs(defOf(builder).buildOptions or {}) do
			local d = UnitDefs[option]
			if d.isImmobile and d.levelGround and d.zsize <= 12 and (not pick or d.xsize * d.zsize > pick.xsize * pick.zsize) then
				pick = d
			end
		end
		if not pick then
			say("[levelling] %s builds nothing that levels its ground", builder)
			return
		end
		say("[levelling] %s, %d by %d", pick.name, pick.xsize * 8, pick.zsize * 8)
		for _, n in ipairs({ 2, 4, 5 }) do
			local r = S.R[n]
			local before = ridgeHeight(r)
			say("[levelling] %s, before: %.1f high, profile %s", r.id, before, ridgeProfile(r))
			-- As close as the game allows. On the floor that is not flat it stands across the step.
			local x, z, ok = r.x, nil, 0
			for off = 0, 64, 8 do
				z = r.z + (r.top == 24 and 8 or 24) + 8 + pick.zsize * 4 + off
				ok = Spring.TestBuildOrder(pick.id, x, S.floor, z, 0)
				if ok and ok > 0 then
					say("[levelling] %s, it may stand %d from the foot of the ridge", r.id, off)
					break
				end
			end
			if not ok or ok == 0 then
				say("[levelling] %s, it may stand nowhere beside the ridge", r.id)
			else
				local who = make(builder, 0, x + 150, z)
				wait(20)
				Spring.GiveOrderToUnit(who, -pick.id, { x, S.floor, z, 0 }, 0)
				local made
				local took = waitFor(function()
					if not made then
						for _, id in ipairs(Spring.GetUnitsInCylinder(x, z, 40)) do
							if Spring.GetUnitDefID(id) == pick.id then
								made = id
								mine[id] = true
							end
						end
					end
					return made and alive(made) and not Spring.GetUnitIsBeingBuilt(made)
				end, 5400)
				judge(string.format("%s, the building is finished", r.id), true, took ~= nil)
				local after = ridgeHeight(r)
				say("[levelling] %s, built: %.1f high, profile %s", r.id, after, ridgeProfile(r))
				judge(string.format("%s, its height with the building beside it", r.id), before, after, abs(before - after) < 0.5)
				clear()
				wait(60)
				after = ridgeHeight(r)
				say("[levelling] %s, gone: %.1f high, profile %s", r.id, after, ridgeProfile(r))
				judge(string.format("%s, its height when the building is gone", r.id), before, after, abs(before - after) < 0.5)
				local seen, crossed = crossing(r)
				judge(string.format("%s, a commander sees through then", r.id), false, seen)
				judge(string.format("%s, a commander walks over then", r.id), false, crossed)
			end
		end
	end)

	-- 10. What it costs ----------------------------------------------------------------------------------
	part("cost", "what does the gadget take with 200 units in a fight and 20 aircraft beside a building?", function()
		-- The unsynced half takes the time, because synced code has no clock. Each way runs twice,
		-- because the machine does other work too.
		for run = 1, 2 do
			for _, on in ipairs({ false, true }) do
				if on then
					parts("all")
				else
					parts()
				end
				for n = 0, 99 do
					local x, z = 2700 + (n % 20) * 55, 1150 + floor(n / 20) * 45
					make(n % 5 == 0 and "fedthud" or "fedak", 0, x, z, "south", true)
					make(n % 5 == 0 and "fedthud" or "fedak", 1, x, z + 480, "north", true)
				end
				for n = 0, 9 do
					local id = make("fedcondor", 0, 1100 + n * 100, 700)
					make("fedak", 1, S.A.room1.x - 200 + n * 40, S.A.room1.z + 60)
					Spring.GiveOrderToUnit(id, CMD.PATROL, { 1100 + n * 100, S.floor, 2000 }, 0)
					id = make("fedcrow", 0, 1100 + n * 100, 400)
					Spring.GiveOrderToUnit(id, CMD.PATROL, { 1100 + n * 100, S.floor, 2000 }, 0)
				end
				wait(60)
				SendToUnsynced("spike_lap", "start", string.format("walls %s, run %d", on and "on" or "off", run))
				wait(300)
				SendToUnsynced("spike_lap", "stop", "")
				local left = 0
				for id in pairs(mine) do
					left = left + (alive(id) and 1 or 0)
				end
				say("[cost] walls %s, run %d: %d of 230 units were left after 300 frames", on and "on" or "off", run, left)
				clear()
			end
		end
		local c = walls("counts")
		local names = {}
		for name in pairs(c) do
			names[#names + 1] = name
		end
		table.sort(names)
		for n, name in ipairs(names) do
			names[n] = string.format("%s %d", name, c[name])
		end
		say("[cost] since the start: %s", table.concat(names, ", "))
	end)

	-- =========================================================================
	-- The pictures. The unsynced half holds the camera. This half sets the scene and says when.
	local function shot(name, x, z, dist, pitch, heading, frames)
		SendToUnsynced("spike_shot", name, x, z, dist, pitch, heading or 0)
		-- Time for the camera, the pictures of the units and the file.
		wait(frames or 75)
	end

	local answer
	function gadget:RecvLuaMsg(message)
		if message == "spike go" or message == "spike stop" then
			answer = message
		end
	end

	local function windowScript()
		group = "pictures"
		say("== pictures: what a player sees (5, 6, 7, 8)")
		parts("all")
		local a = S.A
		local crew = {
			{ "fedcommander", 0, a.room1.x + 60, a.room1.z + 90 },
			{ "fedak", 0, a.room1.x - 40, a.room1.z + 120 },
			{ "fedcommander", 0, a.room1.x + 90, a.z0 + 64 + 45, "north" },
			{ "fedak", 0, a.room1.x + 10, a.room1.z + 160 },
			{ "lozreaper", 1, a.room2.x + 60, a.room2.z },
			{ "fedak", 1, a.hallDoor.x + 80, a.hallDoor.z },
		}
		for _, c in ipairs(crew) do
			make(c[1], c[2], c[3], c[4], c[5] or "east")
		end
		-- The game's weather sets a sun and a light of its own, and its rain and haze hide the floor.
		SendToUnsynced(
			"spike_command",
			"luaui disablewidget GFX Rain",
			"luaui disablewidget GFX Fog",
			"luaui disablewidget GFX Heat Shimmer",
			"luaui disablewidget Weather"
		)
		wait(120)
		shot("00-test", a.hallDoor.x, a.hallDoor.z, 1500, 60)
		if ONLY and ONLY.first then
			return
		end
		if ONLY and ONLY.sheen then
			-- The floor again, on a map that the engine's full ground shader takes.
			local g = S.G[6]
			shot("30-room", a.room1.x + 100, a.room1.z, 750, 48, 25)
			shot("31-both-rooms", a.hallDoor.x, a.hallDoor.z, 1500, 60)
			shot("32-floors-play", g.x + 128, g.z, 1100, 60)
			-- Straight at the sun, where the ground throws its light back.
			shot("33-floors-at-sun", g.x + 128, g.z, 1000, 45, -122.7)
			shot("34-room-at-sun", a.room1.x, a.room1.z, 700, 45, -122.7)
			SendToUnsynced("spike_sun", 0.7, 0.35, -0.45)
			wait(20)
			shot("35-floors-at-low-sun", g.x + 128, g.z, 1000, 23, 57.3)
			SendToUnsynced("spike_sun", -0.7, 0.85, 0.45)
			shot("36-space", (S.E[1].x + S.E[2].x) / 2, S.E[1].deckZ + 150, 1200, 50)
			clear()
			local cx = (a.x0 + a.x1) / 2
			for _, flight in ipairs({ { "37-falcon", "fedfalcon" }, { "38-condor", "fedcondor" } }) do
				local id = make(flight[2], 0, cx, a.z0 - 900)
				SendToUnsynced("spike_view", cx, a.z0 - 150, 1300, 50)
				wait(20)
				moveTo(id, cx, a.z0 + 200)
				waitFor(function()
					local _, _, z = place(id)
					return z and z > a.z0 - 560
				end, 600)
				for n = 1, 5 do
					shot(string.format("%s-%d", flight[1], n), cx, a.z0 - 150, 1300, 50, nil, 45)
				end
				clear()
			end
			return
		end
		-- Somebody looks at it before the rest, because a dialog of the game would be on all of them.
		SendToUnsynced("spike_ask")
		say("waiting for a look at the test picture")
		local answered = waitFor(function()
			return answer ~= nil
		end, 5400)
		if not answered or answer ~= "spike go" then
			say("the test picture was refused, or nobody looked")
			return
		end
		shot("01-room-play", a.hallDoor.x, a.hallDoor.z, 1500, 60)
		shot("02-room-mockup", a.room1.x + 100, a.room1.z, 750, 48, 25)
		shot("03-corner-low", a.room1.x - 170, a.room1.z - 170, 420, 25, -20)
		local g = S.G[6]
		shot("04-floors-above", g.x + 128, g.z, 1100, 75)
		shot("05-floors-sun", g.x + 128, g.z, 900, 25, -57)
		SendToUnsynced("spike_sun", 0.7, 0.35, -0.45)
		wait(20)
		shot("05b-floors-low-sun", g.x + 128, g.z, 900, 25, 123)
		SendToUnsynced("spike_sun", -0.7, 0.85, 0.45)
		for n, h in ipairs(S.H) do
			shot(string.format("06-shader-%d", n), h.x, h.z, 330, 30, 20)
		end
		SendToUnsynced("spike_command", "luarules disablecusgl4")
		wait(60)
		for n, h in ipairs(S.H) do
			shot(string.format("08-engine-shader-%d", n), h.x, h.z, 330, 30, 20)
		end
		SendToUnsynced("spike_command", "luarules reloadcusgl4")
		wait(90)
		local wall = S.B[1]
		shot("09-long-wall-1400", wall.x, wall.z + 60, 1400, 50)
		shot("10-long-wall-3000", wall.x, wall.z + 60, 3000, 50)
		shot("11-far-3000", a.hallDoor.x, a.hallDoor.z, 3000, 60)
		shot("12-far-5000", a.hallDoor.x, a.hallDoor.z + 300, 5000, 60)
		shot("13-far-6500", a.hallDoor.x, a.hallDoor.z + 500, 6500, 60)
		shot("14-space-above", (S.E[1].x + S.E[2].x) / 2, S.E[1].deckZ + 100, 1500, 60)
		shot("15-space-low", S.E[1].x, S.E[1].deckZ + 60, 500, 25, 0)
		shot("15b-deck-from-below", S.D.x0 + 100, S.D.z1, 600, 18, 0)
		-- From over space, along the unseen ground, at the edge of the deck.
		shot("15c-space-edge", S.E[1].x, S.E[1].deckZ + 64, 420, 12, 0)
		shot("15d-space-edge-high-patch", S.E[2].x, S.E[2].deckZ + 64, 420, 12, 0)
		shot("20-commander-at-wall", a.room1.x + 90, a.z0 + 64 + 45, 260, 20, 25)
		for n = 4, 7 do
			local lane = S.C[n]
			shot(string.format("16-lane-%d", lane.id), lane.x, lane.z, 260, 35, 30)
		end
		clear()
		-- What the team of a tall commander sees over a wall, without the gadget and with it.
		SendToUnsynced("spike_command", "specteam 0", "specfullview 0", "togglelos")
		for _, on in ipairs({ false, true }) do
			if on then
				parts("all")
			else
				parts()
			end
			make("fedcommander_up4", 0, wall.x, wall.z + wall.half + 72, "north")
			for n = -2, 2 do
				make("fedak", 1, wall.x + n * 60, wall.z - 170, "south")
			end
			wait(90)
			shot(on and "21-sight-with-gadget" or "21-sight-without", wall.x, wall.z - 20, 800, 55)
			clear()
		end
		SendToUnsynced("spike_command", "togglelos", "specfullview 3")
		-- Aircraft on their way to the other side, from above, with their orders.
		do
			local cx = (a.x0 + a.x1) / 2
			local ids = {}
			for n, name in ipairs({ "fedcondor", "fedcrow", "lozlocust", "fedcondor", "lozdragonfly", "fedcrow" }) do
				ids[n] = make(name, 0, cx + (n - 3.5) * 170, 420)
				moveTo(ids[n], cx + (n - 3.5) * 170, a.z1 + 400)
			end
			wait(75)
			SendToUnsynced("spike_lines", unpack(ids))
			shot("22-way-round-1", cx, (a.z0 + a.z1) / 2, 2300, 75)
			shot("22-way-round-2", cx, (a.z0 + a.z1) / 2, 2300, 75)
			SendToUnsynced("spike_lines")
			clear()
		end
		-- How a turn at the edge looks.
		for _, flight in ipairs({ { "17-falcon", "fedfalcon", 0 }, { "18-sparrow", "fedsparrow", 1 }, { "19-condor", "fedcondor", 0 } }) do
			local cx = (a.x0 + a.x1) / 2
			local id = make(flight[2], 0, cx - flight[3] * 700, a.z0 - 900)
			wait(20)
			moveTo(id, cx, a.z0 + 200)
			-- The order ends beside the building. Give it a goal in it, as another gadget would.
			waitFor(function()
				local _, _, z = place(id)
				return z and z > a.z0 - 480
			end, 600)
			for n = 1, 6 do
				local x, _, z = place(id)
				if x then
					SendToUnsynced("spike_shot", string.format("%s-%d", flight[1], n), x, z, 420, 22, 70)
				end
				wait(10)
			end
			wait(60)
			clear()
		end
		-- What the features cost.
		local names = { "cis_wall_plain_a", "cis_wall_vent", "cis_wall_light", "cis_edge_machine", "cis_crates", "cis_wall_screen", "cis_pier" }
		local made = #Spring.GetAllFeatures()
		SendToUnsynced("spike_rate", string.format("%d features, playing height", made), 2000, 2700, 1500)
		wait(240)
		SendToUnsynced("spike_rate", string.format("%d features, 3000 up", made), 2000, 2700, 3000)
		wait(240)
		for _, many in ipairs({ 2075, 8300 }) do
			local n = 0
			while made < many do
				local x, z = 32 + (n * 97) % 4032, 32 + (n * 61 + floor(n / 42) * 13) % 4032
				local name = names[n % #names + 1]
				if FeatureDefNames[name] then
					local id = Spring.CreateFeature(name, x, ground(x, z), z, (n % 8) * 8192)
					if id then
						made = made + 1
					end
				end
				n = n + 1
				if n % 400 == 0 then
					wait(1)
				end
			end
			wait(60)
			SendToUnsynced("spike_rate", string.format("%d features, playing height", made), 2000, 2700, 1500)
			wait(240)
			SendToUnsynced("spike_rate", string.format("%d features, 3000 up", made), 2000, 2700, 3000)
			wait(240)
		end
	end

	local function finish()
		say("results: %d right, %d wrong, %d to look at", tally.RIGHT, tally.WRONG, tally.LOOK)
		say("done")
		SendToUnsynced("spike_over")
	end

	local function headlessScript()
		for _, g in ipairs(groups) do
			if not ONLY or ONLY[g.name] then
				group = g.name
				say("== %s: %s", g.name, g.question)
				local from = frame
				g.run()
				clear()
				say("[%s] took %d frames", g.name, frame - from)
			end
		end
		finish()
	end

	function gadget:Initialize()
		for id = 0, #WeaponDefs do
			if WeaponDefs[id] then
				Script.SetWatchWeapon(id, true)
			end
		end
	end

	function gadget:GameFrame(f)
		frame = f
		for _, e in ipairs(early) do
			if e[1] == f then
				e[2]()
			end
		end
		if f % 30 == 0 then
			-- Nobody waits for energy or metal.
			for _, team in ipairs({ 0, 1 }) do
				Spring.SetTeamResource(team, "ms", 1e6)
				Spring.SetTeamResource(team, "es", 1e6)
				Spring.SetTeamResource(team, "m", 9e5)
				Spring.SetTeamResource(team, "e", 9e5)
			end
			park()
		end
		if f == 65 then
			if not Script.LuaGaia("CoilboxWalls") then
				say("ERROR the walls gadget of the map does not run")
				finish()
				return
			end
			spawn(WINDOW and function()
				windowScript()
				finish()
			end or headlessScript)
		end
		watchFlights()
		runThreads()
	end

-- =============================================================================
else
	local started = Spring.GetTimer()
	local over, quit = nil, false
	local lap, lapName
	local pending, rate
	local lines = {}
	-- True while the probe waits for `spike_answer.txt` in the engine's write folder.
	local asking = false
	local HALF = math.pi / 2

	-- `pitch` is how far the camera is above the horizon and `heading` how far it looks to the right
	-- of north, both in degrees. The engine counts the first from straight up.
	local function look(x, z, dist, pitch, heading)
		Spring.SetCameraState({
			name = "spring",
			mode = 2,
			px = x,
			py = Spring.GetGroundHeight(x, z),
			pz = z,
			rx = HALF + math.rad(pitch),
			ry = math.rad(heading or 0),
			rz = 0,
			dist = dist,
		}, 0)
	end

	function gadget:Initialize()
		gadgetHandler:AddSyncAction("spike_lap", function(_, what, name)
			if what == "start" then
				lap, lapName = Spring.GetTimer(), name
			elseif lap then
				local ms = Spring.DiffTimers(Spring.GetTimer(), lap) * 1000 / 300
				Spring.Echo(string.format("FIXTURE [cost] %s: %.2f ms for each frame of the game", lapName, ms))
				lap = nil
			end
		end)
		gadgetHandler:AddSyncAction("spike_shot", function(_, name, x, z, dist, pitch, heading)
			look(x, z, dist, pitch, heading)
			-- The name goes to the log now. An echo in the frame of a picture has frozen the engine.
			Spring.Echo("FIXTURE picture " .. name)
			pending = { draws = 0, wait = (name:find("^1[789]") or name:find("^3[78]")) and 2 or 25 }
		end)
		gadgetHandler:AddSyncAction("spike_view", function(_, x, z, dist, pitch)
			look(x, z, dist, pitch, 0)
		end)
		gadgetHandler:AddSyncAction("spike_sun", function(_, x, y, z)
			Spring.SetSunDirection(x, y, z)
		end)
		gadgetHandler:AddSyncAction("spike_command", function(_, ...)
			for _, text in ipairs({ ... }) do
				Spring.SendCommands(text)
			end
		end)
		gadgetHandler:AddSyncAction("spike_ask", function()
			asking = true
		end)
		gadgetHandler:AddSyncAction("spike_rate", function(_, name, x, z, dist)
			look(x, z, dist, 60, 0)
			rate = { name = name, since = Spring.GetTimer(), draws = 0 }
		end)
		gadgetHandler:AddSyncAction("spike_lines", function(_, ...)
			lines = { ... }
		end)
		gadgetHandler:AddSyncAction("spike_over", function()
			over = Spring.GetTimer()
		end)
		if WINDOW then
			-- The mouse stays free.
			Spring.SendCommands("hideinterface 1", "grabinput 0")
		else
			-- As fast as the machine can.
			Spring.SendCommands("setmaxspeed 1000", "setminspeed 1000")
		end
	end

	function gadget:DrawWorld()
		for _, id in ipairs(lines) do
			if Spring.ValidUnitID(id) then
				Spring.DrawUnitCommands(id)
			end
		end
	end

	-- The engine calls this one with the interface hidden too.
	function gadget:DrawScreenPost()
		if pending then
			pending.draws = pending.draws + 1
			if pending.draws == pending.wait then
				Spring.SendCommands("screenshot png")
				pending = nil
			end
		end
		if rate then
			local seconds = Spring.DiffTimers(Spring.GetTimer(), rate.since)
			-- The first second is for the new view.
			if seconds > 1 and not rate.from then
				rate.from, rate.draws = Spring.GetTimer(), 0
			elseif rate.from then
				rate.draws = rate.draws + 1
				local counted = Spring.DiffTimers(Spring.GetTimer(), rate.from)
				if counted > 5 then
					Spring.Echo(string.format("FIXTURE [pictures] %s: %.1f pictures a second", rate.name, rate.draws / counted))
					rate = nil
				end
			end
		end
	end

	function gadget:Update()
		if quit then
			return
		end
		local now = Spring.GetTimer()
		if asking then
			local file = io and io.open("spike_answer.txt", "r")
			local said
			if file then
				said = file:read("*l")
				file:close()
			elseif VFS.FileExists("spike_answer.txt", VFS.RAW) then
				said = VFS.LoadFile("spike_answer.txt", VFS.RAW):match("%a+")
			end
			if said then
				Spring.SendLuaRulesMsg("spike " .. said)
				asking = false
			end
		end
		if over and Spring.DiffTimers(now, over) > (WINDOW and 3 or 0) then
			quit = true
			Spring.SendCommands("quitforce")
		elseif Spring.DiffTimers(now, started) > MATCH_LIMIT then
			quit = true
			Spring.Echo("FIXTURE gave up at frame " .. Spring.GetGameFrame())
			Spring.SendCommands("quitforce")
		end
	end
end
