# Branching campaigns

Status: idea, not scheduled. Captured during galactic conquest planning (2026-07-07). Cut down on 2026-12-14, once campaigns could be put on a map.

## What is left

A campaign can already sit on a map, with each mission on a location and a route drawn in list order. See [Put a campaign on a map](developers/campaigns.md#put-a-campaign-on-a-map). What it cannot do is branch. Missions still unlock one after another.

The idea is explicit unlock edges between missions. Branching paths, optional side missions and more than one ending then become possible with no new game systems. It is still "play authored missions, track completion".

## Why it fits coilbox

- `CampaignMission.id` is documented in `src/campaign/model.ts` as a stable node id for a future graph of missions.
- Progress logic is pure and kept apart in `progress.ts` and `results.ts`. The linear rule, "the previous mission is complete", generalises to "all or any of these mission ids are complete".
- The map, the route, automatic win and loss detection, the briefing media and the builder all carry over.

## Sketch

- Missions gain `requires?: string[]`, a list of mission ids. A campaign with no `requires` keeps today's behaviour exactly.
- `missionStates()` moves from list order to reading the edges.
- The route in `src/campaign/map/route.ts` draws each edge rather than following list order.
- The builder gains a way to draw prerequisite edges between missions.
