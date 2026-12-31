-- Compiled by coilbox from a scenario document.
-- Do not edit: change the scenario and compile again.
return {
  schemaVersion = 1,
  runtimeVersion = 26,
  id = "stop-the-launch",
  name = "Stop the launch",
  description = "A Federation of Kala strike team lands on a cliff and fights its way through a Loz base to the silo before the missile leaves it. Plays on the sample map Canyon Base.",
  game = "SplinterFaction 0.2.26",
  map = "Canyon Base 1.0",
  teams = {
    kala = { team = 0, noCommander = true },
    loz = { team = 1, noCommander = true },
  },
  zones = {
    {
      id = "zone-fuel",
      name = "Fuel deck",
      shape = "box",
      min = { x = 2368, z = 832 },
      max = { x = 3264, z = 1600 },
    },
    {
      id = "zone-hangar",
      name = "Hangar",
      shape = "box",
      min = { x = 1664, z = 2048 },
      max = { x = 2752, z = 3072 },
    },
    {
      id = "zone-hall",
      name = "Main hall",
      shape = "box",
      min = { x = 3008, z = 1984 },
      max = { x = 4160, z = 3136 },
    },
    {
      id = "zone-radio",
      name = "Radio deck",
      shape = "box",
      min = { x = 3456, z = 832 },
      max = { x = 4480, z = 1600 },
    },
  },
  actors = {
    {
      id = "warden",
      unitDef = "lozreaper",
      team = "loz",
      pos = { x = 4224, z = 352 },
      facing = 0,
      state = { name = "Silo Warden" },
    },
  },
  doors = {
    {
      id = "Gate",
      door = "d1f86c4b-3d29-4e17-b786-695415cc3691",
      starts = "shut",
    },
    {
      id = "Hall door",
      door = "98f88bc8-7627-415c-b850-e117641adf67",
      starts = "open",
    },
    {
      id = "Silo door",
      door = "c74bb770-7791-4231-9b7a-f73cc78d14b9",
      starts = "shut",
    },
  },
  groups = {
    {
      id = "strike-team",
      team = "kala",
      units = {
        { def = "fedstorm", count = 8 },
        { def = "fedak", count = 4 },
        { def = "fedthud", count = 4 },
      },
      pos = { x = 768, z = 2432 },
      orders = {},
      dormant = false,
    },
    {
      id = "second-wave",
      team = "kala",
      units = {
        { def = "fedstorm", count = 10 },
        { def = "fedthud", count = 4 },
      },
      pos = { x = 768, z = 2752 },
      orders = {},
      dormant = true,
    },
    {
      id = "deck-guard",
      team = "loz",
      units = {
        { def = "lozroach", count = 2 },
        { def = "lozflea", count = 2 },
      },
      pos = { x = 2816, z = 1216 },
      orders = {},
      dormant = false,
      startsAsleep = true,
    },
    {
      id = "hangar-crew",
      team = "loz",
      units = {
        { def = "lozroach", count = 4 },
      },
      pos = { x = 2304, z = 2560 },
      orders = {},
      dormant = false,
      startsAsleep = true,
    },
    {
      id = "hall-garrison",
      team = "loz",
      units = {
        { def = "lozroach", count = 5 },
        { def = "lozscorpion", count = 2 },
      },
      pos = { x = 3712, z = 2816 },
      orders = {
        {
          kind = "patrol",
          waypoints = {
            { x = 3264, z = 2368 },
            { x = 3904, z = 2816 },
          },
        },
      },
      dormant = false,
      startsAsleep = true,
    },
    {
      id = "radio-crew",
      team = "loz",
      units = {
        { def = "lozscorpion", count = 2 },
        { def = "lozroach", count = 2 },
      },
      pos = { x = 4096, z = 1088 },
      orders = {},
      dormant = false,
      startsAsleep = true,
    },
    {
      id = "counter-attack",
      team = "loz",
      units = {
        { def = "lozroach", count = 3 },
      },
      pos = { x = 4992, z = 2560 },
      orders = {
        {
          kind = "fight",
          waypoints = {
            { x = 3584, z = 2560 },
            { x = 3840, z = 1728 },
            { x = 3968, z = 1216 },
          },
        },
      },
      dormant = true,
    },
  },
  prefabs = {},
  restrictions = {
    commands = { "selfd" },
  },
  vars = {},
  triggers = {
    {
      id = "landing",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {},
      },
      actions = {
        {
          type = "dialogue",
          params = { line = "brief-gate" },
        },
        {
          type = "dialogue",
          params = { line = "brief-deck" },
        },
        {
          type = "map_marker",
          params = {
            pos = { x = 2816, z = 1216 },
            team = "kala",
            text = "Fuel deck",
          },
        },
      },
    },
    {
      id = "fuel-alarm",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "units_in_zone",
            params = { min = 1, team = "kala", zone = "zone-fuel" },
          },
        },
      },
      actions = {
        {
          type = "wake_group",
          params = { group = "deck-guard" },
        },
      },
    },
    {
      id = "fuel-taken",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "group_dead",
            params = { group = "deck-guard" },
          },
          {
            type = "units_in_zone",
            params = { min = 1, team = "kala", zone = "zone-fuel" },
          },
        },
      },
      actions = {
        {
          type = "dialogue",
          params = { line = "gate-opens" },
        },
        {
          type = "open_door",
          params = { door = "Gate" },
        },
        {
          type = "complete_objective",
          params = { objective = "take-fuel" },
        },
        {
          type = "wake_group",
          params = { group = "second-wave" },
        },
        {
          type = "map_marker",
          params = {
            pos = { x = 1664, z = 2560 },
            team = "kala",
            text = "Gate",
          },
        },
      },
    },
    {
      id = "hangar-alarm",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "units_in_zone",
            params = { min = 1, team = "kala", zone = "zone-hangar" },
          },
        },
      },
      actions = {
        {
          type = "wake_group",
          params = { group = "hangar-crew" },
        },
      },
    },
    {
      id = "hall-alarm",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "units_in_zone",
            params = { min = 1, team = "kala", zone = "zone-hall" },
          },
        },
      },
      actions = {
        {
          type = "dialogue",
          params = { line = "hall-contact" },
        },
        {
          type = "wake_group",
          params = { group = "hall-garrison" },
        },
      },
    },
    {
      id = "radio-alarm",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "units_in_zone",
            params = { min = 1, team = "kala", zone = "zone-radio" },
          },
        },
      },
      actions = {
        {
          type = "wake_group",
          params = { group = "radio-crew" },
        },
      },
    },
    {
      id = "hall-taken",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "group_dead",
            params = { group = "hall-garrison" },
          },
        },
      },
      actions = {
        {
          type = "dialogue",
          params = { line = "hall-clear" },
        },
        {
          type = "complete_objective",
          params = { objective = "clear-hall" },
        },
        {
          type = "map_marker",
          params = {
            pos = { x = 3968, z = 1216 },
            team = "kala",
            text = "Radio deck",
          },
        },
        {
          type = "enable_trigger",
          params = { trigger = "radio-held" },
        },
      },
    },
    {
      id = "radio-held",
      enabled = false,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "zone_held_for",
            params = {
              seconds = 20,
              team = "kala",
              uncontested = true,
              zone = "zone-radio",
            },
          },
        },
      },
      actions = {
        {
          type = "dialogue",
          params = { line = "silo-opens" },
        },
        {
          type = "open_door",
          params = { door = "Silo door" },
        },
        {
          type = "shut_door",
          params = { door = "Hall door", ifBlocked = "wait" },
        },
        {
          type = "complete_objective",
          params = { objective = "hold-radio" },
        },
        {
          type = "wake_group",
          params = { group = "counter-attack" },
        },
        {
          type = "map_marker",
          params = {
            pos = { x = 4224, z = 352 },
            team = "kala",
            text = "Silo",
          },
        },
      },
    },
    {
      id = "clock-half",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "time_elapsed",
            params = { seconds = 300 },
          },
        },
      },
      actions = {
        {
          type = "dialogue",
          params = { line = "five-minutes" },
        },
      },
    },
    {
      id = "clock-late",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "time_elapsed",
            params = { seconds = 480 },
          },
        },
      },
      actions = {
        {
          type = "dialogue",
          params = { line = "two-minutes" },
        },
      },
    },
    {
      id = "launch",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "time_elapsed",
            params = { seconds = 600 },
          },
        },
      },
      actions = {
        {
          type = "dialogue",
          params = { line = "launched" },
        },
        {
          type = "fail_objective",
          params = { objective = "stop-launch" },
        },
        {
          type = "defeat",
          params = { team = "kala" },
        },
      },
    },
    {
      id = "warden-down",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "unit_dead",
            params = { actor = "warden" },
          },
        },
      },
      actions = {
        {
          type = "dialogue",
          params = { line = "won" },
        },
        {
          type = "complete_objective",
          params = { objective = "stop-launch" },
        },
        {
          type = "disable_trigger",
          params = { trigger = "launch" },
        },
        {
          type = "victory",
          params = { team = "kala" },
        },
      },
    },
    {
      id = "team-lost",
      enabled = true,
      ["repeat"] = false,
      conditions = {
        op = "all",
        conditions = {
          {
            type = "unit_count",
            params = { max = 0, team = "kala" },
          },
          {
            type = "time_elapsed",
            params = { seconds = 30 },
          },
        },
      },
      actions = {
        {
          type = "dialogue",
          params = { line = "lost" },
        },
        {
          type = "fail_objective",
          params = { objective = "stop-launch" },
        },
        {
          type = "defeat",
          params = { team = "kala" },
        },
      },
    },
  },
  objectives = {
    {
      id = "stop-launch",
      kind = "primary",
      text = "Destroy the Silo Warden before the missile leaves.",
      hidden = false,
    },
    {
      id = "take-fuel",
      kind = "secondary",
      text = "Take the fuel deck to open the gate.",
      hidden = false,
    },
    {
      id = "clear-hall",
      kind = "secondary",
      text = "Clear the main hall.",
      hidden = false,
    },
    {
      id = "hold-radio",
      kind = "secondary",
      text = "Hold the radio deck for 20 seconds to open the silo.",
      hidden = false,
    },
  },
  dialogue = {
    {
      id = "brief-gate",
      speaker = "Kala Command",
      text = "You are on the cliff west of the base. A missile leaves its silo in 10 minutes. The gate in front of you is locked.",
    },
    {
      id = "brief-deck",
      speaker = "Kala Command",
      text = "Cross the bridge to the north and take the fuel deck. The gate gets its power from there.",
    },
    {
      id = "gate-opens",
      speaker = "Kala Command",
      text = "The gate is open. A second team has landed behind you. Go through the hangar.",
    },
    {
      id = "hall-contact",
      speaker = "Loz Warden",
      text = "They are in the hall. Every unit to the hall.",
    },
    {
      id = "hall-clear",
      speaker = "Kala Command",
      text = "The hall is yours. Go north to the radio deck. The silo door answers to it.",
    },
    {
      id = "silo-opens",
      speaker = "Kala Command",
      text = "The silo door is open. They are shutting the hall behind you. Finish it.",
    },
    {
      id = "five-minutes",
      speaker = "Kala Command",
      text = "Five minutes until the launch.",
    },
    {
      id = "two-minutes",
      speaker = "Kala Command",
      text = "Two minutes. Get into that silo.",
    },
    {
      id = "launched",
      speaker = "Kala Command",
      text = "The missile is away. We are too late.",
    },
    {
      id = "won",
      speaker = "Kala Command",
      text = "The Warden is down and the launch is off. Good work.",
    },
    {
      id = "lost",
      speaker = "Kala Command",
      text = "We have lost the strike team.",
    },
  },
}
