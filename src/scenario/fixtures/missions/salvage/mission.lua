-- Compiled by coilbox from a scenario document.
-- Do not edit: change the scenario and compile again.
return {
  schemaVersion = 1,
  runtimeVersion = 24,
  id = "salvage",
  name = "Salvage",
  description = "A crashed ship the player is sent to salvage. Proves reclaiming a placed feature completes the objective, destroying it fails the objective instead, and either way a var records that it has gone.",
  game = "Test Game",
  map = "Comet Catcher Redux",
  teams = {
    player = { team = 0, noCommander = true },
    raiders = { team = 1, noCommander = true },
  },
  zones = {},
  actors = {
    {
      id = "salvager",
      unitDef = "armck",
      team = "player",
      pos = { x = 1000, z = 1000 },
      facing = 0,
    },
  },
  features = {
    {
      id = "shipwreck",
      featureDef = "armcom_dead",
      pos = { x = 1200, z = 1100 },
      heading = 0.6544984694978736,
    },
  },
  groups = {},
  prefabs = {},
  restrictions = {},
  vars = { wreck_gone = 0 },
  triggers = {
    {
      id = "salvaged",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "feature_reclaimed",
            params = { feature = "shipwreck" },
          },
        },
      },
      actions = {
        {
          type = "complete_objective",
          params = { objective = "salvage" },
        },
      },
    },
    {
      id = "lost",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "feature_destroyed",
            params = { feature = "shipwreck" },
          },
        },
      },
      actions = {
        {
          type = "fail_objective",
          params = { objective = "salvage" },
        },
      },
    },
    {
      id = "gone",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "feature_gone",
            params = { feature = "shipwreck" },
          },
        },
      },
      actions = {
        {
          type = "set_var",
          params = { name = "wreck_gone", value = 1 },
        },
      },
    },
  },
  objectives = {
    {
      id = "salvage",
      kind = "primary",
      text = "Reclaim the crashed ship before anything destroys it.",
      hidden = false,
    },
  },
  dialogue = {},
}
