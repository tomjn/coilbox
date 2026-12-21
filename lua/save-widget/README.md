# Coilbox save

A Recoil engine widget that makes the engine's save key work. Issue https://github.com/tomjn/coilbox/issues/6382, design in `docs/superpowers/specs/2026-12-21-save-games-page-design.md`.

The engine binds Ctrl+Shift+F8 to an action named `savegame` (`rts/Game/UI/KeyBindings.cpp`) and nothing in the engine handles it. This widget adds that action through the game's widget handler. Typing `/savegame` in the console runs it too.

The action sends `save <name>`, which writes `Saves/<name>.ssf`. The name is the map's name, the date and the time, with every character outside letters, digits, `-` and `_` replaced, for example `Tumult_2026-12-21_14_03_09`. It never sends `-y`, so a save never overwrites another. A second save in the same second gets `_2` on the end. The widget echoes one line to the console with the name. It does nothing in a replay.

A game can clear the engine's default keys. When no key is bound to `savegame` as the widget starts, it binds Ctrl+Shift+F8 itself and unbinds it on shutdown. A key the player bound is left alone.

A game whose widget handler refuses a player's widgets does not load it.

## Layout

- `luaui/widgets/coilbox_save.lua` is the widget. It reads the engine and sends the command.
- `luaui/coilbox_save/save.lua` builds the name and the command.
- `luaui/coilbox_save/strings.lua` and `coilbox_i18n.lua` carry the console line in the player's language. `coilbox_i18n.lua` is a copy of `lua/mission-runtime/luaui/mission_ui/coilbox_i18n.lua`.
- `tests/` is not installed.

Coilbox installs `luaui/` into the content root's `LuaUI/` when the player presses Add the save key on the Save games page.

## Tests

```sh
luajit lua/save-widget/tests/save_test.lua
luajit lua/save-widget/tests/widget_test.lua
```

`scripts/mission-tests.sh` runs both. They use a stand-in for the engine, so they do not press a key in a game. A real key press has not been tried.

## Licence

MIT or GNU GPL, v2 or later, as `lua/LICENSE.md` says of all Lua that runs in the engine.
