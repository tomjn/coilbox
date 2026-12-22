-- The fixture match for scripts/save-games-headless.sh (issue #6375).
--
-- It gives each team a few units, saves the match in both of the engine's
-- formats and quits. When the engine resumes one of those saves, it reports
-- what came back, plays on a little, saves again and quits.
--
-- Nobody is there to type the save commands, so the unsynced part sends them.
-- The test writes a phase file into the engine's write folder before each run.
-- It holds `play` for the match, or `resume <tag>` for a resumed save. A `.ssf`
-- brings back this gadget's Lua state as it was when the save was made, so
-- every decision is made from the phase file and the game frame, never from a
-- flag set in an earlier run.
--
-- Every line it writes starts with `FIXTURE`, and the test reads them back out
-- of the engine's log.

function gadget:GetInfo()
	return {
		name = "Coilbox save fixture",
		desc = "Saves a match in both formats and reports what a resumed save holds",
		author = "coilbox",
		date = "2026",
		license = "MIT or GNU GPL, v2 or later",
		layer = 2000,
		enabled = true,
	}
end

-- The first of these that the game has. Splinter Faction has the first, Metal
-- Factions the second. Splinter Faction refuses any unit whose tech a team has
-- not unlocked, and nothing is unlocked yet, but its commander needs none.
local UNITS = { "fedcommander", "aven_bolter" }
local PER_TEAM = 3
local TEAMS = { 0, 1 }
-- How far apart a team's units stand, in elmos.
local SPACING = 64

-- Frames of the match.
local CREATE_FRAME = 10
local SSF_FRAME = 150
local SLSF_FRAME = 210
local END_FRAME = 270
-- How many frames a resumed save plays before it is saved again, and how many
-- more before the engine quits, so the second save is written first.
local RESUMED_RUN = 90
local QUIT_AFTER_SAVE = 30

local PHASE_FILE = "coilbox-save-fixture.txt"

-- Seconds of the engine's own clock before a run that never gets going is
-- ended. These end a hung run and decide nothing. A resumed save played its 90
-- frames in 3 seconds on the first run of this test.
local MATCH_LIMIT = 300
local RESUME_LIMIT = 120

if gadgetHandler:IsSyncedCode() then
	function gadget:GameFrame(frame)
		if frame ~= CREATE_FRAME then
			return
		end
		local unit
		for _, name in ipairs(UNITS) do
			if UnitDefNames[name] then
				unit = name
				break
			end
		end
		if not unit then
			Spring.Echo("FIXTURE error: the game has none of the fixture's units")
			return
		end
		for _, team in ipairs(TEAMS) do
			local x, _, z = Spring.GetTeamStartPosition(team)
			if not x or x < 0 then
				x = Game.mapSizeX * (team == 0 and 0.25 or 0.75)
				z = Game.mapSizeZ / 2
			end
			local made = {}
			for i = 1, PER_TEAM do
				local ux = x + (i - 2) * SPACING
				local id = Spring.CreateUnit(unit, ux, Spring.GetGroundHeight(ux, z), z, "south", team)
				made[#made + 1] = tostring(id)
				if id then
					-- Hold fire, so what a team has does not depend on combat.
					Spring.GiveOrderToUnit(id, CMD.FIRE_STATE, { 0 }, 0)
				end
			end
			Spring.Echo(string.format("FIXTURE team %d at %.0f,%.0f got %s", team, x, z, table.concat(made, ",")))
		end
		Spring.Echo(string.format("FIXTURE created %d %s for each team at frame %d", PER_TEAM, unit, frame))
	end
else
	local started = Spring.GetTimer()
	local sent = {}
	local resumed = {}
	local lastUnpause = -1

	local function phase()
		local text = VFS.LoadFile(PHASE_FILE, VFS.RAW) or "play"
		local word, tag = text:match("^%s*(%S+)%s*(%S*)")
		return word or "play", tag ~= "" and tag or nil
	end

	local function teams()
		local parts = {}
		for _, team in ipairs(TEAMS) do
			parts[#parts + 1] = string.format("team%d=%d", team, Spring.GetTeamUnitCount(team) or -1)
		end
		return table.concat(parts, " ")
	end

	-- Sends a command once for each key in this run.
	local function once(key, command)
		if sent[key] then
			return
		end
		sent[key] = true
		Spring.Echo("FIXTURE sending " .. command)
		Spring.SendCommands(command)
	end

	-- The phase the clock was started in. A resumed `.ssf` brings back the
	-- clock of the run that saved it, so a new phase starts it again.
	local clockPhase

	function gadget:Update()
		local frame = Spring.GetGameFrame()
		local word, tag = phase()
		local now = word .. " " .. (tag or "")
		if clockPhase ~= now then
			clockPhase = now
			started = Spring.GetTimer()
		end

		-- A loaded save starts paused, and a match with nobody at the keyboard
		-- would stay that way.
		local _, _, paused = Spring.GetGameSpeed()
		if paused and word == "resume" then
			local now = math.floor(Spring.DiffTimers(Spring.GetTimer(), started))
			if now ~= lastUnpause then
				lastUnpause = now
				Spring.Echo("FIXTURE unpausing at frame " .. frame)
				Spring.SendCommands("pause 0")
			end
		end

		if word == "play" then
			if frame >= SSF_FRAME then
				if not sent.ssf then
					Spring.Echo(string.format("FIXTURE units at frame %d %s", frame, teams()))
				end
				once("ssf", "save coilbox-ssf")
			end
			if frame >= SLSF_FRAME then
				if not sent.slsf then
					Spring.Echo(string.format("FIXTURE units at frame %d %s", frame, teams()))
				end
				once("slsf", "luasave coilbox-slsf")
			end
			if frame >= END_FRAME then
				once("quit", "quitforce")
			end
		elseif word == "resume" and tag then
			local run = resumed[tag]
			if not run and frame > 0 then
				local spectator, fullView = Spring.GetSpectatingState()
				run = { first = frame }
				resumed[tag] = run
				Spring.Echo(string.format(
					"FIXTURE resumed %s at frame %d %s spectator=%s fullview=%s team=%d",
					tag, frame, teams(), tostring(spectator), tostring(fullView), Spring.GetMyTeamID()
				))
			end
			if run and frame >= run.first + RESUMED_RUN then
				if not sent[tag] then
					Spring.Echo(string.format("FIXTURE advanced %s to frame %d %s", tag, frame, teams()))
				end
				once(tag, "save coilbox-" .. tag .. "-again")
				if frame >= run.first + RESUMED_RUN + QUIT_AFTER_SAVE then
					once(tag .. "-quit", "quitforce")
				end
			end
		end

		-- A match or a load that never gets going is ended by the clock, so a
		-- broken game cannot hang the test. A resumed save that plays at all
		-- reaches its second save in a few seconds, so it gets less time.
		if Spring.DiffTimers(Spring.GetTimer(), started) > (word == "resume" and RESUME_LIMIT or MATCH_LIMIT) then
			Spring.Echo("FIXTURE gave up at frame " .. frame)
			Spring.SendCommands("quitforce")
		end
	end
end
