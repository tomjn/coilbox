-- Shares between the two teams, sent the way a player's share dialog sends
-- them. scripts/replay-logger-headless.sh plays this in a real engine and
-- check_fixture.lua reads what the logger made of it.
--
-- The unsynced half asks for each share with Spring.ShareResources, which puts
-- the request in the replay, so the logger sees the engine ask about it while
-- the replay plays. The local player is on team 0, so every share goes from 0
-- to 1. Playing the replay back, the player is a spectator and the same call
-- does nothing.
--
-- Team 1 starts full, and Splinter Faction refuses a share that does not fit,
-- so the synced half spends some of team 1's store first. The last share asks
-- for far more than team 0 holds, which the game or the engine cuts down.

function gadget:GetInfo()
	return {
		name = "Coilbox logger fixture, transfer",
		desc = "Shares metal and energy from team 0 to team 1",
		author = "coilbox",
		license = "MIT or GNU GPL, v2 or later",
		layer = 0,
		enabled = true,
	}
end

local ROOM_FRAME = 10
-- The frames the unsynced half asks for each share on.
local SHARES = {
	{ frame = 30, resource = "metal", amount = 10 },
	{ frame = 60, resource = "energy", amount = 20 },
	{ frame = 90, resource = "metal", amount = 1000000 },
}
local END_FRAME = 150
-- What the synced half spends of team 1's store, to give the shares room.
local ROOM = 500

-- The analysis run checks that a unit was made and one destroyed.
local CREATE_FRAME = 5
local DESTROY_FRAME = 120

if gadgetHandler:IsSyncedCode() then
	local unitID

	function gadget:GameFrame(frame)
		if frame == CREATE_FRAME then
			unitID = Spring.CreateUnit(UnitDefs[1].name, 100, Spring.GetGroundHeight(100, 100), 100, "south", 0)
		elseif frame == DESTROY_FRAME and unitID then
			Spring.DestroyUnit(unitID, false, true)
		elseif frame == ROOM_FRAME then
			Spring.UseTeamResource(1, "metal", ROOM)
			Spring.UseTeamResource(1, "energy", ROOM)
			Spring.Echo("FIXTURE created room in team 1's store")
		elseif frame == END_FRAME then
			Spring.Echo("FIXTURE done " .. frame)
			Spring.GameOver({ 0 })
		end
	end
else
	local started = Spring.GetTimer()
	local next = 1

	function gadget:Update()
		local frame = Spring.GetGameFrame()
		local share = SHARES[next]
		if share and frame >= share.frame then
			Spring.ShareResources(1, share.resource, share.amount)
			next = next + 1
		end
		-- Ends the engine a little after the match so that it writes its replay. A
		-- match that never starts is ended by the clock instead.
		if frame >= END_FRAME + 45 or Spring.DiffTimers(Spring.GetTimer(), started) > 300 then
			Spring.SendCommands("quitforce")
		end
	end
end
