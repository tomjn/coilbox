-- A feature the game ships in its own features/ folder. The keys are written in
-- mixed case on purpose: the engine lowercases them, and so must the read.
return {
  Fixture_Rock = {
    description = "A boulder",
    object = "rocks/boulder.s3o",
    footprintX = 3,
    footprintZ = 2,
    metal = 12,
    energy = 4.5,
    reclaimable = false,
    blocking = true,
  },
}
