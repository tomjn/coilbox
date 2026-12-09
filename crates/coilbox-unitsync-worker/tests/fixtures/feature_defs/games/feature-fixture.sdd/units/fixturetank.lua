-- A unit that leaves a corpse and a heap. The engine's featuredefs_post.lua turns
-- each entry of featuredefs into a feature named <unit>_<entry>.
return {
  fixturetank = {
    name = "Fixture Tank",
    description = "Leaves wreckage",
    objectname = "fixturetank.s3o",
    corpse = "dead",
    featuredefs = {
      dead = {
        description = "Fixture Tank wreckage",
        object = "fixturetank_dead.s3o",
        featuredead = "heap",
        footprintX = 2,
        footprintZ = 2,
        metal = 60,
        energy = 0,
        blocking = true,
        reclaimable = true,
      },
      heap = {
        description = "Fixture Tank heap",
        object = "fixturetank_heap.s3o",
        footprintX = 2,
        footprintZ = 2,
        metal = 30,
        energy = 0,
        blocking = false,
        reclaimable = true,
      },
    },
  },
}
