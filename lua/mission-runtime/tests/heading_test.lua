-- Proves an actor turned to any angle (issue #5845): the unit is created at the
-- facing nearest its heading, then turned to the heading itself. An actor with
-- no heading is created at its facing and not turned. Run it with:
--
--   luajit lua/mission-runtime/tests/heading_test.lua
--
-- This directory is not part of the runtime a game vendors. Only luarules/,
-- luaui/ and missions/ are installed into a game.

local support = dofile((arg[0]:match("^(.*)/[^/]+$") or ".") .. "/support.lua")
local check, load = support.check, support.load
local missionFiles, compiled = support.missionFiles, support.compiled

local ANGLE = math.rad(37.5)

local MISSION = compiled({
	runtimeVersion = 23,
	teams = { player = { team = 0 } },
	actors = {
		{ id = "turned", unitDef = "armcom", team = "player", pos = { x = 100, z = 200 },
			facing = 0, heading = ANGLE },
		{ id = "square", unitDef = "armcom", team = "player", pos = { x = 300, z = 400 },
			facing = 1 },
	},
})

local engine = load({ coilbox_mission = "demo" }, missionFiles(MISSION))
engine.env:Initialize()
engine.env:GameStart()

local units = engine.GG.CoilboxMission.units
local turned = engine.units[units.turned]
local square = engine.units[units.square]

local function near(a, b)
	return math.abs(a - b) < 1e-12
end

check("a unit with a heading is created", turned ~= nil)
check("at the facing nearest its heading", turned and turned.facing == 0)
check("and turned to the heading", turned and turned.direction ~= nil)
check("with a front of sin and cos of the heading, flat on the ground",
	turned and turned.direction
		and near(turned.direction[1], math.sin(ANGLE))
		and turned.direction[2] == 0
		and near(turned.direction[3], math.cos(ANGLE)))
check("which at 37.5 degrees leans toward +x from +z",
	turned and turned.direction and turned.direction[1] > 0
		and turned.direction[3] > turned.direction[1])

local createdAt, turnedAt
for index, event in ipairs(engine.events) do
	if event[1] == "unit" and event[2] == "armcom" and not createdAt then
		createdAt = index
	elseif event[1] == "direction" and event[2] == units.turned then
		turnedAt = index
	end
end
check("the turn comes after the unit is created",
	createdAt ~= nil and turnedAt ~= nil and createdAt < turnedAt)

check("a unit with no heading is created at its facing", square and square.facing == 1)
check("and is not turned", square and square.direction == nil)

support.report()
