-- The probe of the match for scripts/point-overlays-headless.sh (issue #7247).
--
-- lua/point-overlays/luarules/gadgets/point_overlays.lua says nothing about what
-- it reads, so this gadget makes the same VFS calls and reports what they give.
-- It then reports the trees on the map, and ends the match. The map has no trees
-- of these names, so each was made from an overlay.
--
-- Every line it writes starts with `FIXTURE`, and the test reads them back out
-- of the engine's log.

function gadget:GetInfo()
	return {
		name = "Coilbox overlay probe",
		desc = "Reports the map's point overlays and the features made from them",
		author = "coilbox",
		date = "2026",
		license = "MIT or GNU GPL, v2 or later",
		layer = 2000,
		enabled = true,
	}
end

local FOLDER = "mapconfig/overlays/"

-- Late enough that the game's own gadgets had their chance to move or remove
-- a feature made at the start.
local REPORT_FRAME = 90
local END_FRAME = 120

-- Seconds of the engine's own clock before a match that never gets going is
-- ended. This ends a hung run and decides nothing.
local MATCH_LIMIT = 300

if gadgetHandler:IsSyncedCode() then
	local function say(...)
		Spring.Echo("FIXTURE " .. string.format(...))
	end

	-- The fields named, as `x=1 value=nil`.
	local function fields(from, names)
		local parts = {}
		for i, name in ipairs(names) do
			parts[i] = name .. "=" .. tostring(from[name])
		end
		return table.concat(parts, " ")
	end

	function gadget:GameFrame(frame)
		if frame ~= REPORT_FRAME then
			return
		end
		local paths = VFS.DirList(FOLDER, "*.lua", VFS.MAP)
		say("map lists %s", table.concat(paths, " "))
		say("all lists %s", table.concat(VFS.DirList(FOLDER, "*.lua"), " "))
		for _, path in ipairs(paths) do
			local file = VFS.Include(path, {}, VFS.MAP)
			say("overlay %s", fields(file, { "key", "name", "valueName", "description" }))
			for i, point in ipairs(file.points) do
				say("point %s %d %s", file.key, i, fields(point, { "x", "z", "value", "feature", "heading" }))
			end
		end
		for _, id in ipairs(Spring.GetAllFeatures()) do
			local name = FeatureDefs[Spring.GetFeatureDefID(id)].name
			if name:find("^treetype") then
				local x, y, z = Spring.GetFeaturePosition(id)
				local above = y - Spring.GetGroundHeight(x, z)
				say("feature %s x=%s z=%s heading=%s above=%.1f", name, x, z, Spring.GetFeatureHeading(id), above)
			end
		end
		say("done")
	end
else
	local started = Spring.GetTimer()
	local ended = false

	function gadget:Update()
		if ended then
			return
		end
		local late = Spring.DiffTimers(Spring.GetTimer(), started) > MATCH_LIMIT
		if late then
			Spring.Echo("FIXTURE gave up at frame " .. Spring.GetGameFrame())
		end
		if late or Spring.GetGameFrame() >= END_FRAME then
			ended = true
			Spring.SendCommands("quitforce")
		end
	end
end
