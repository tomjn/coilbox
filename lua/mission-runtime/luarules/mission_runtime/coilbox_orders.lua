-- Coilbox mission runtime: what an order is, and who gave it.
--
-- Two things ask: the commands a mission withholds, and `command_given`. The
-- engine answers both questions plainly, but a game stands in between, and three
-- things a game does would make the plain answer wrong (issue #7178).
--
--   * An order can come wrapped in CMD.INSERT, which puts it somewhere in the
--     queue rather than at the end. The command inside is what the unit does.
--   * A game can have a move order of its own. Zero-K and newer Balanced
--     Annihilation builds do, and it is what a right click on the ground gives.
--   * A game's gadget handler can pass on fewer arguments than the engine gives
--     it, because each one lists them by hand and the engine has added some.

local M = {}

-- What a game's own move order calls itself in a unit's command descriptions.
-- The number differs from game to game, and the name is what they share.
local RAW_MOVE_ACTION = "rawmove"

--- @param report called with a key, a level and a message, and logs a key once
-- @return the handle the gadget's AllowCommand and UnitCommand ask
function M.new(report)
	-- The commands the engine has, by number. Anything else is the game's.
	local known = {}
	for _, id in pairs(CMD) do
		if type(id) == "number" then
			known[id] = true
		end
	end

	-- Command id -> the engine command a game's own stands for, or false when it
	-- stands for none. Filled in as orders arrive.
	local standsFor = {}

	-- The last order the engine asked about, and the player it named.
	local askedUnit, askedCommand, askedPlayer

	local handle = {}

	--- The engine command an order comes down to.
	function handle.means(unitID, cmdID, cmdParams)
		if cmdID == CMD.INSERT then
			cmdID = (cmdParams or {})[2] or cmdID
		end
		if cmdID < 0 or known[cmdID] then
			return cmdID
		end
		if standsFor[cmdID] == nil then
			for _, desc in ipairs(Spring.GetUnitCmdDescs(unitID) or {}) do
				if desc.id == cmdID then
					standsFor[cmdID] = desc.action == RAW_MOVE_ACTION and CMD.MOVE or false
				end
			end
		end
		return standsFor[cmdID] or cmdID
	end

	--- Whether synced Lua gave an order, which is the mission or the game ordering
	-- units itself. The engine names no player for one of those, so the player is
	-- enough when the handler left `fromLua` out.
	--
	-- Nil when the handler passed on neither, and then nobody can tell.
	function handle.fromLua(playerID, fromLua)
		if fromLua ~= nil then
			return fromLua
		end
		if type(playerID) == "number" then
			return playerID < 0
		end
		report("order-giver", "warning",
			"this game's gadget handler does not say who gave an order, so command_given never "
				.. "holds and a command the mission withholds is refused to the mission's own groups too")
		return nil
	end

	--- Note who the engine says is giving an order, from AllowCommand.
	function handle.asked(unitID, cmdID, playerID)
		askedUnit, askedCommand, askedPlayer = unitID, cmdID, playerID
	end

	--- The player who gave an order a unit has accepted. The engine calls
	-- UnitCommand right after AllowCommand for the same order, so when the handler
	-- names nobody in the one, the other has just said.
	function handle.giver(unitID, cmdID, playerID)
		if playerID == nil and unitID == askedUnit and cmdID == askedCommand then
			return askedPlayer
		end
		return playerID
	end

	return handle
end

return M
