-- Compiled by coilbox from a scenario document.
-- Do not edit: change the scenario and compile again.
return {
  schemaVersion = 1,
  runtimeVersion = 26,
  id = "airlock",
  name = "Airlock",
  description = "A base with an inner gate. Proves a mission can start a door shut, open it when the player reaches it, and shut it again as a barrier that crushes what is in the way.",
  game = "Test Game",
  map = "Comet Catcher Redux",
  teams = {
    player = { team = 0, noCommander = true },
    raiders = { team = 1, noCommander = true },
  },
  zones = {
    {
      id = "approach",
      name = "Approach",
      shape = "circle",
      center = { x = 1200, z = 1000 },
      radius = 150,
    },
  },
  actors = {
    {
      id = "salvager",
      unitDef = "armck",
      team = "player",
      pos = { x = 1000, z = 1000 },
      facing = 0,
    },
  },
  doors = {
    { id = "gate", door = "door-1", starts = "shut" },
    { id = "field", door = "door-2" },
  },
  groups = {},
  prefabs = {},
  restrictions = {},
  vars = { gate_open = 0 },
  triggers = {
    {
      id = "at-the-gate",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "units_in_zone",
            params = { team = "player", zone = "approach" },
          },
        },
      },
      actions = {
        {
          type = "open_door",
          params = { door = "gate" },
        },
      },
    },
    {
      id = "inside",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "door_open",
            params = { door = "gate" },
          },
        },
      },
      actions = {
        {
          type = "set_var",
          params = { name = "gate_open", value = 1 },
        },
        {
          type = "complete_objective",
          params = { objective = "enter" },
        },
      },
    },
    {
      id = "sealed",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "time_elapsed",
            params = { seconds = 60 },
          },
        },
      },
      actions = {
        {
          type = "shut_door",
          params = { as = "barrier", door = "gate", ifBlocked = "crush" },
        },
        {
          type = "shut_door",
          params = { door = "field" },
        },
      },
    },
  },
  objectives = {
    {
      id = "enter",
      kind = "primary",
      text = "Get into the base.",
      hidden = false,
    },
  },
  dialogue = {},
}
