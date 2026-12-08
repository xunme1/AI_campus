# 镜湖校园 · Campus Town

A standalone HD-2D university sandbox. Six students share a walkable campus with private dorm rooms, a classroom, a library, a dining hall, a café, a running track and a lakeshore. The Three.js scene, student simulation and camera run in the browser. Serve the two generated JSON files alongside the client.

## Run locally

Use Node.js 22.18 or newer and pnpm. In this directory, run

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL printed by Vite in a browser with WebGL 2. For production, run `pnpm build` and serve `dist/` at the web root. Use `pnpm preview` to inspect that build locally. `pnpm typecheck` runs TypeScript independently.

## Explore

Drag with the left mouse button to pan, scroll to zoom, and drag with the right button to rotate or tilt. Hover over a roof to see the furnished room. Select a student to follow them, choose a destination and press **移动前往**. **测试气泡** shows a message over the selected student. The time slider and weather selector change the scene lighting and atmosphere.

## Map and walking times

The checked-in `public/campus_map.json` contains the sealed scene document. `public/campus_topology.json` supplies named destinations, their arrival nodes and props, an undirected walking graph, and three locale-to-locale matrices. Both files use the same map identity and content hash. Edge polylines and graph node positions use unfolded map coordinates, including indoor doors.

Look up `minutes[origin][destination]` for shortest walking time. `slots_5min` and `slots_10min` give the count of discrete ticks, rounded up once for the complete trip. A trip to the same locale takes zero ticks. Physical road lengths use the upstream map scale of 144 map units per walking minute. Door passages use their explicit graph cost.

To change the layout, edit `scripts/build-campus-map.mjs`. Regeneration uses the sibling `../my_ai_town/` checkout for the map builder, document sealer, furniture templates and library book titles. The committed JSON is sufficient for development, builds and deployment.

```sh
node scripts/build-campus-map.mjs
(cd ../my_ai_town && target/debug/town-map validate) < public/campus_map.json
```

Run the validator from its upstream working directory so it can read its own `config/application.json`. It prints `{"ok":true}` for this map.

## Connect an agent simulation

`src/campusBridge.ts` defines the transport boundary. The local bridge starts the six students in their respective dorms. One graph minute takes 0.8 real seconds in the preview. `src/campusRoutes.ts` samples the graph polylines in either direction and can replan from a position between two nodes.

For a WebSocket integration, supply a `CampusBridge` in place of `LocalCampusBridge` at the composition point in `src/main.ts`. Its `subscribe` method delivers a full `CampusWorldFrame` with an increasing tick number, campus minutes, weather and the student array. Each `StudentFrame` includes an ID, look, locale, unfolded position and planned edge IDs. The viewer maps those frames to the render roster. A backend with five- or ten-minute decision ticks can use the route sampler in its adapter to publish intermediate positions during each walk.

`dispatch` accepts time, weather, movement and speech commands from the controls. The function returned by `subscribe` detaches a listener, and `dispose` releases the transport. A WebSocket implementation can live entirely on the bridge side of this interface.

## Attribution and license

The HD-2D scene and procedural pixel-character rendering, map construction helpers and interior templates are derived from **mewamew/my_ai_town**. Copyright 2026 mewamew and contributors. The upstream PolyForm Noncommercial License 1.0.0 and required notice are included verbatim in this project and in production builds. [Upstream project](https://github.com/mewamew/my_ai_town) · [LICENSE](./LICENSE) · [NOTICE](./NOTICE)

This campus builds on the research setting of **Stanford Generative Agents**, by Joon Sung Park, Joseph C. O’Brien, Carrie J. Cai, Meredith Ringel Morris, Percy Liang and Michael S. Bernstein. Their paper *Generative Agents: Interactive Simulacra of Human Behavior* appeared at UIST '23. [Research repository](https://github.com/joonspk-research/generative_agents) · [Paper](https://arxiv.org/abs/2304.03442)
