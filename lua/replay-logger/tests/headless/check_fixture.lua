-- What the logger must write for each fixture in this folder. Every claim is a
-- count or a named unit, so a run that wrote nothing fails.
--
--   luajit lua/replay-logger/tests/headless/check_fixture.lua <fixture> <events.jsonl>
--
-- <fixture> is "building", "two_gadgets", "transfer" or "type_damage". logger_test.lua holds the same claims
-- against the stub engine, and scripts/replay-logger-headless.sh against a real one.

local M = {}

local KILLED_BY_SCRIPT = -21

local function read(lines, json)
	local byKind = {
		replaced = {}, created = { [0] = {}, [1] = {} }, destroyed = {}, transfers = {}, totals = {},
		typeDamage = {}, unitDamage = {},
		definitions = 0, withIconType = 0, listed = 0,
	}
	for _, text in ipairs(lines) do
		local line = json.decode(text)
		if line.kind == "header" then
			byKind.listed = line.unitDefs
		elseif line.kind == "unit_def" then
			byKind.definitions = byKind.definitions + 1
			if type(line.iconType) == "string" and line.iconType ~= "" then
				byKind.withIconType = byKind.withIconType + 1
			end
		elseif line.kind == "start_unit_replaced" then
			byKind.replaced[#byKind.replaced + 1] = line
		elseif line.kind == "unit_created" and byKind.created[line.team] then
			local list = byKind.created[line.team]
			list[#list + 1] = line
		elseif line.kind == "unit_destroyed" then
			byKind.destroyed[line.unit] = line
		elseif line.kind == "unit_type_damage" then
			byKind.typeDamage[#byKind.typeDamage + 1] = line
		elseif line.kind == "unit_damage" then
			byKind.unitDamage[#byKind.unitDamage + 1] = line
		elseif line.kind == "resource_transfer" then
			byKind.transfers[#byKind.transfers + 1] = line
		elseif line.kind == "game_over" then
			for _, team in ipairs(line.teams or {}) do
				byKind.totals[team.team] = team
			end
		end
	end
	return byKind
end

local function ofTeam(replaced, team)
	local found = {}
	for _, line in ipairs(replaced) do
		if line.team == team then
			found[#found + 1] = line
		end
	end
	return found
end

-- A unit's id, or nothing when the run never made that many.
local function id(list, index)
	return list[index] and list[index].unit
end

local CLAIMS = {}

-- The engine hands the unsynced half every definition's icon type, "default"
-- when the definition names none, so no definition may be without one.
local function claimIconTypes(log, claim)
	claim("the logger wrote the engine's unit definitions", log.definitions > 0, true)
	claim("the header counts them all", log.definitions, log.listed)
	claim("every unit definition has an icon type", log.withIconType, log.definitions)
end

function CLAIMS.building(log, claim)
	claimIconTypes(log, claim)
	local first, second = log.created[0], log.created[1]
	local followed = ofTeam(log.replaced, 0)
	claim("team 0 made its start building and two replacements", #first, 3)
	claim("team 0 was followed through both", #followed, 2)
	claim("the first replacement took over from the start building", followed[1] and followed[1].unit, id(first, 1))
	claim("by being the second building", followed[1] and followed[1].by, id(first, 2))
	claim("on the frame of the swap", followed[1] and followed[1].frame, 120)
	claim("the second took over from the first", followed[2] and followed[2].unit, id(first, 2))
	claim("by being the third building", followed[2] and followed[2].by, id(first, 3))
	claim("on the frame the old one went", followed[2] and followed[2].frame, 241)
	if first[1] and first[2] then
		claim("the first replacement was snapped away from the start building",
			first[1].x ~= first[2].x and first[1].z ~= first[2].z, true)
		claim("to a building of another definition", first[1].def ~= first[2].def, true)
	end
	local gone = log.destroyed[id(first, 2) or -1]
	claim("the first replacement was a start unit by the time it went", gone and gone.startUnit, true)

	claim("team 1 made its start building and one too far away", #second, 2)
	claim("team 1 was not followed", #ofTeam(log.replaced, 1), 0)
	local lost = log.destroyed[id(second, 1) or -1]
	claim("its start building went to a script", lost and lost.weapon, KILLED_BY_SCRIPT)
	claim("and was a start unit", lost and lost.startUnit, true)
end

function CLAIMS.two_gadgets(log, claim)
	claimIconTypes(log, claim)
	local first, second = log.created[0], log.created[1]
	local followed = ofTeam(log.replaced, 0)
	-- The start unit, the spawner's unit, the upgrade, the spawner's unit, the
	-- upgrade, the spawner's unit.
	claim("team 0 made six units", #first, 6)
	claim("team 0 was followed through both upgrades", #followed, 2)
	claim("the first went from the start unit", followed[1] and followed[1].unit, id(first, 1))
	claim("to the morph gadget's unit and not the spawner's", followed[1] and followed[1].by, id(first, 3))
	claim("the second went from that unit", followed[2] and followed[2].unit, id(first, 3))
	claim("to the morph gadget's next unit, with the spawner's either side", followed[2] and followed[2].by, id(first, 5))
	claim("on the frame the old one went", followed[2] and followed[2].frame, 241)
	for _, index in ipairs({ 2, 4, 6 }) do
		claim("the spawner's unit " .. index .. " is not a start unit", first[index] and first[index].startUnit, nil)
	end

	claim("team 1 made its start unit and two more", #second, 3)
	claim("two from the gadget that destroyed the start unit are not followed", #ofTeam(log.replaced, 1), 0)
	local lost = log.destroyed[id(second, 1) or -1]
	claim("its start unit went to a script", lost and lost.weapon, KILLED_BY_SCRIPT)
end

-- The frames fixture_transfer.lua asks for each share on, and ends the match on.
-- The request reaches the engine some frames after it is sent, so a line's
-- frame is claimed to fall between its share and the next.
local SHARE_FRAMES = { 30, 60, 90, 150 }

function CLAIMS.transfer(log, claim)
	local moved = log.transfers
	claim("each of the three shares is one line", #moved, 3)
	for index, line in ipairs(moved) do
		claim("share " .. index .. " went from team 0", line.from, 0)
		claim("share " .. index .. " went to team 1", line.team, 1)
		claim("share " .. index .. " was asked for after it was sent and before the next",
			line.frame >= SHARE_FRAMES[index] and line.frame < SHARE_FRAMES[index + 1], true)
	end
	claim("the first was metal", moved[1] and moved[1].resource, "metal")
	claim("all 10 of it", moved[1] and moved[1].amount, 10)
	claim("the second was energy", moved[2] and moved[2].resource, "energy")
	claim("all 20 of it", moved[2] and moved[2].amount, 20)
	claim("the third was metal", moved[3] and moved[3].resource, "metal")
	claim("cut down to some of what team 0 had", moved[3] and moved[3].amount > 0 and moved[3].amount < 1000000, true)

	-- The two teams are enemies, so the engine shares no full store between
	-- them and everything team 0 sent is in these lines. Each line is written to
	-- a tenth, so the sum can be off by half a tenth for each.
	local sent = log.totals[0]
	for _, resource in ipairs({ "metal", "energy" }) do
		local sum, lines = 0, 0
		for _, line in ipairs(moved) do
			if line.resource == resource then
				sum, lines = sum + line.amount, lines + 1
			end
		end
		local total = sent and sent[resource .. "Sent"]
		claim("the " .. resource .. " lines add up to what team 0 sent by the end",
			total ~= nil and math.abs(sum - total) <= 0.05 * lines, true)
	end
end

function CLAIMS.type_damage(log, claim)
	local first, second = log.created[0][1], log.created[1][1]
	claim("each team made its one unit", #log.created[0] + #log.created[1], 2)
	claim("of two unit types", first and second and first.def ~= second.def, true)
	claim("one unit_type_damage line", #log.typeDamage, 1)
	local flat = log.typeDamage[1] and log.typeDamage[1].pairs or {}
	claim("holding two pairs of six numbers", #flat, 12)
	local entries = {}
	for index = 1, #flat, 6 do
		entries[#entries + 1] = { unpack(flat, index, index + 5) }
	end
	local kill, back = entries[1] or {}, entries[2] or {}
	claim("first, team 0's type against team 1's", first and second
		and kill[1] == 0 and kill[2] == first.def and kill[3] == 1 and kill[4] == second.def, true)
	claim("which killed it once", kill[6], 1)
	claim("and hit it", (kill[5] or 0) > 0, true)
	claim("then team 1's type against team 0's", first and second
		and back[1] == 1 and back[2] == second.def and back[3] == 0 and back[4] == first.def, true)
	claim("which hit it and killed nothing", (back[5] or 0) > 0 and back[6] == 0, true)
	local gone = log.destroyed[second and second.unit or -1]
	claim("the kill is the destroyed line's attacker", gone and gone.attacker, first and first.unit)

	-- Each team's pairs add up to the dealt of its unit_damage lines, each line
	-- written to a tenth.
	for team = 0, 1 do
		local fromPairs, dealt, lines = 0, 0, 0
		for _, pair in ipairs(entries) do
			if pair[1] == team then
				fromPairs, lines = fromPairs + pair[5], lines + 1
			end
		end
		for _, line in ipairs(log.unitDamage) do
			if line.team == team and line.dealt then
				dealt, lines = dealt + line.dealt, lines + 1
			end
		end
		claim("team " .. team .. "'s pairs add up to what its units dealt",
			dealt > 0 and math.abs(fromPairs - dealt) <= 0.05 * lines, true)
	end
end

--- Every claim as { name, actual, expected }, for a run's lines.
function M.claims(fixture, lines, json)
	local found = {}
	CLAIMS[fixture](read(lines, json), function(name, actual, expected)
		found[#found + 1] = { name = name, actual = actual, expected = expected }
	end)
	return found
end

if arg and arg[0] and arg[0]:match("check_fixture%.lua$") then
	local here = arg[0]:match("^(.*)/[^/]+$") or "."
	local json = dofile(here .. "/../../../blueprint-widget/luaui/coilbox_blueprints/json.lua")
	local lines = {}
	for line in io.lines(arg[2]) do
		lines[#lines + 1] = line
	end
	local failures = 0
	for _, claim in ipairs(M.claims(arg[1], lines, json)) do
		if claim.actual == claim.expected then
			print("  ok " .. claim.name)
		else
			failures = failures + 1
			print("  fail " .. claim.name .. ": expected " .. tostring(claim.expected) .. ", got " .. tostring(claim.actual))
		end
	end
	if failures > 0 then
		os.exit(1)
	end
end

return M
