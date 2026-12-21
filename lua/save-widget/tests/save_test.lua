-- Run: luajit lua/save-widget/tests/save_test.lua
--
-- The name a save gets and the command that writes it (issue #6382).

local support = dofile((arg[0]:match("^(.*)/[^/]+$") or ".") .. "/support.lua")
local check = support.check
local SAVE = support.module("save.lua")

local DATE = "2026-12-21 14:03:09"

check("the action is the one the engine binds", SAVE.ACTION == "savegame")
check("the key is the one the engine binds", SAVE.KEY == "Ctrl+Shift+f8")

check("a name is the map, the date and the time", SAVE.name("Tumult", DATE) == "Tumult_2026-12-21_14_03_09", SAVE.name("Tumult", DATE))
check("a space in the map's name is replaced", SAVE.name("Red Comet v1.2", DATE) == "Red_Comet_v1_2_2026-12-21_14_03_09", SAVE.name("Red Comet v1.2", DATE))
check("a path separator is replaced", SAVE.name("a/b\\c", DATE) == "a_b_c_2026-12-21_14_03_09", SAVE.name("a/b\\c", DATE))
check("- and _ stay", SAVE.name("my-map_2", DATE) == "my-map_2_2026-12-21_14_03_09", SAVE.name("my-map_2", DATE))
check("a quote and a dot are replaced", SAVE.name('x".sd7', DATE) == "x__sd7_2026-12-21_14_03_09", SAVE.name('x".sd7', DATE))
check("a name has only letters, digits, - and _", SAVE.name("Ünï cödé !?*", DATE):match("^[A-Za-z0-9_%-]+$") ~= nil, SAVE.name("Ünï cödé !?*", DATE))

check("no map name falls back to game", SAVE.name(nil, DATE) == "game_2026-12-21_14_03_09", SAVE.name(nil, DATE))
check("an empty map name falls back to game", SAVE.name("", DATE) == "game_2026-12-21_14_03_09", SAVE.name("", DATE))

local first = SAVE.name("Tumult", DATE)
local second = SAVE.name("Tumult", DATE, first)
local third = SAVE.name("Tumult", DATE, second)
check("a second save in the same second gets a number", second == first .. "_2", second)
check("and a third the next", third == first .. "_3", third)
check("a later second needs none", SAVE.name("Tumult", "2026-12-21 14:03:10", third) == "Tumult_2026-12-21_14_03_10")
check("another map in the same second needs none", SAVE.name("Other", DATE, first) == "Other_2026-12-21_14_03_09")

check("the command is save and the name", SAVE.command("Tumult_x") == "save Tumult_x")
check("the command never overwrites", not SAVE.command("Tumult_x"):find("%-y"))

support.report()
