# FICSIT Factory Planner

A static GitHub Pages production planner for **Satisfactory**. The user selects an automated product, chooses which special recipes are unlocked, enters normal resource-node output rates and a Power Shard budget, and receives:

- the maximum sustainable final output;
- the exact recipe selected for every production step;
- the number and type of machines to place;
- Power Shards and clock speed for each machine or identical machine subgroup;
- permanent group IDs and explicit upstream/downstream connection instructions;
- a complete belt/pipe connection checklist;
- limiting-resource utilization and optional intermediate flow rates.

No server or build process is required.

## Deploy to GitHub Pages

1. Create a new GitHub repository.
2. Upload the contents of this folder to the repository root.
3. Commit the files.
4. Open **Settings → Pages**.
5. Under **Build and deployment**, select **Deploy from a branch**.
6. Select the `main` branch and `/ (root)`, then save.

GitHub will publish the site at the Pages address shown in the repository settings.

## Game data

The site currently attempts to load this community mirror at runtime:

`https://raw.githubusercontent.com/0xjc/SatisfactoryLP/master/Docs.json`

The source repository documents that file as **Satisfactory v1.2.3.1, Build 495413**, retrieved July 17, 2026. It is parsed from the localized Docs data distributed with the game.

The planner does not bundle the game’s 10 MB Docs file. This keeps the repository small and lets the source mirror be updated independently. If the mirror is unavailable, the site falls back to a clearly labeled reinforced-iron-plate demo. Users can load their own current `en-US.json` or legacy `Docs.json` through the data panel in the interface.

Typical Windows locations include:

- Steam: `C:\Program Files\Steam\steamapps\common\Satisfactory\CommunityResources\Docs\en-US.json`
- Epic: the equivalent `Satisfactory\CommunityResources\Docs\en-US.json` directory under the Epic installation folder.

Uploaded data is parsed locally in the browser and is not sent to a server.

## What “optimal” means

The solver uses a lexicographic production model:

1. Maximize the net output rate of the selected final product under all entered external-resource limits.
2. Among effectively equal maximum-output solutions, minimize total 100%-clock machine equivalents.
3. For the selected production solution, allocate the available Power Shards to minimize the integer number of placed buildings.
4. Among equal building counts, use fewer Power Shards.

Power Shards cannot increase output when raw-resource input is fixed and unlimited additional buildings are allowed. They reduce the number of buildings needed to process that same input. The interface explains this directly and includes a **preserve shards** option.

## Recipe handling

Three recipe modes are available:

- **Normal recipes** — the default. Uses ordinary mined/extracted resources as terminal inputs and excludes both alternate recipes and recipes that manufacture raw resources, such as SAM Converter routes.
- **My unlocked recipes** — normal recipes plus the alternate recipes and resource-conversion recipes selected by the user.
- **Everything unlocked** — every parsed alternate and resource-conversion recipe is eligible.

This distinction matters because Satisfactory's Docs data does not mark Converter resource recipes as alternates. Without the extra classification, a simple Screw factory can incorrectly ask for SAM because the solver sees “make Iron Ore in a Converter” as another ordinary Iron Ore producer. The planner now classifies any automated recipe that outputs a natural resource from another item as an opt-in **resource conversion**.

The recipe graph supports:

- multiple inputs and outputs;
- fluids and gases;
- refinery/blender byproducts;
- explicit AWESOME Sink routing for disposable solid byproducts;
- recycling loops;
- packaging and unpackaging;
- late-game variable-power manufacturers as production machines;
- seasonal recipes, including FICSMAS production chains.

Hand crafting and Build Gun recipes are excluded because the recipe must be associated with a parsed automated manufacturer. If an automated step ultimately depends on a non-automatable item, that item appears as an **external input** for the user to enter.

### Byproduct safety

The planner does not silently assume that unwanted output can accumulate forever. Surplus solid items with an AWESOME Sink point value are given an explicit disposal stage and connection route. Fluids, gases and non-sinkable solids must balance through recipes already present in the selected production network; otherwise that production route is treated as infeasible. This prevents the site from presenting a factory that eventually stalls because an output pipe or belt fills.

The first version intentionally does not add arbitrary unrelated recipes merely to consume a waste fluid, because doing so could flood the input form with resources unrelated to the requested product. A user can still choose alternate recipes that create a balanced chain, and future versions can add an opt-in waste-processing expansion mode.

## Solver architecture

`core.js` contains all pure planning logic:

- UTF-8/UTF-16 Docs decoding;
- Docs class, item, building and recipe parsing;
- relevant backward recipe-graph discovery;
- two-phase simplex linear programming;
- secondary machine-equivalent optimization;
- exact Power Shard/building-count dynamic programming;
- per-machine clock and shard distribution;
- material-flow allocation;
- strongly connected component detection for recycling loops;
- stage assignment and display-plan generation.

`app.js` contains the browser interface, rendering and local/remote data loading.

## Tests

Run the tests with Node.js:

```bash
node tests/core.test.js
```

The tests validate:

- reinforced iron plate output from a fixed iron supply;
- machine count with and without Power Shards;
- required production connections;
- low-resource scaling;
- parsing a synthetic game Docs structure;
- AWESOME Sink routing for solid byproducts;
- rejection of an unconsumed non-sinkable fluid byproduct;
- normal-node behavior that keeps SAM Converter routes out of simple production chains unless explicitly unlocked.

## Important modeling note

The production-rate solution is globally optimal for the linear resource model. The final integer building/shard allocation is exact for that selected rate solution. A single global mixed-integer solve over recipe choice, every individual machine and every shard slot would be substantially heavier in a browser; this implementation instead uses the deterministic lexicographic method above, which remains fast enough for a static client-side site.

## License and attribution

The website source code is released under the MIT License. Satisfactory, FICSIT and related game names are associated with Coffee Stain Studios. This is an unofficial fan-made tool.

The game’s Docs data is distributed with Satisfactory and does not have an explicit license stated in the official community-resource documentation. This project does not redistribute that data file.
