<div align="center">

# 镜湖校园 · Campus Town

[![English](https://img.shields.io/static/v1?label=Lang&message=English&color=2563eb&style=for-the-badge)](./README.md)&nbsp;&nbsp;[![简体中文](https://img.shields.io/static/v1?label=%E8%AF%AD%E8%A8%80&message=%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87&color=6b7280&style=for-the-badge)](./README.zh-CN.md)

**English** · [简体中文](./README.zh-CN.md)

</div>

A standalone HD-2D university sandbox. Six students share a walkable campus with private dorm rooms, a classroom, a library, a dining hall, a café, a running track and a lakeshore. The Three.js scene and camera run in the browser. An optional deterministic Node.js kernel plans and simulates the six students. The viewer also works as a standalone offline demo.

## Run locally

Use Node.js 24 and pnpm. In this directory, install dependencies with `pnpm install --frozen-lockfile`. Start the kernel and viewer in separate terminals.

```sh
pnpm run server
```

```sh
pnpm dev
```

Open the URL printed by Vite in a browser with WebGL 2. The viewer connects to `ws://127.0.0.1:8789` and falls back to the offline demo if the connection is unavailable. Set `PORT` to change the server port and use `?ws=ws://127.0.0.1:PORT` on the viewer URL. `GET /health` reports the kernel clock and planning status.

Day 1 starts at 07:30 (tick 45). To start at midnight or 07:00, run `START_TICK=0 pnpm run server` or `START_TICK=42 pnpm run server`. Playback begins when the first viewer connects. The campus handbook controls the shared clock, speed and weather. Select a student to see needs, upcoming steps and recent actions. Use **测试打断重排** during a walk to see the remaining route resume.

Run `pnpm test:kernel` for the kernel suite, `pnpm typecheck` for both client and server, and `pnpm build` for the static viewer. Serve `dist/` at the web root or inspect it with `pnpm preview`.

## Explore

Drag with the left mouse button to pan, scroll to zoom, and drag with the right button to rotate or tilt. Hover over a roof to see the furnished room. Select a student to follow them, choose a destination and press **移动前往**. **测试气泡** shows a message over the selected student. The offline demo also has a time slider for exploring the lighting.

## Map and walking times

The checked-in `public/campus_map.json` contains the sealed scene document. `public/campus_topology.json` supplies named destinations, their arrival nodes and props, an undirected walking graph, and three locale-to-locale matrices. Both files use the same map identity and content hash. Edge polylines and graph node positions use unfolded map coordinates, including indoor doors.

Look up `minutes[origin][destination]` for shortest walking time. `slots_5min` and `slots_10min` give the count of discrete ticks, rounded up once for the complete trip. A trip to the same locale takes zero ticks. Physical road lengths use the upstream map scale of 144 map units per walking minute. Door passages use their explicit graph cost.

To change the layout, edit `scripts/build-campus-map.mjs`. Regeneration uses the sibling `../my_ai_town/` checkout for the map builder, document sealer, furniture templates and library book titles. The committed JSON is sufficient for development, builds and deployment.

```sh
node scripts/build-campus-map.mjs
(cd ../my_ai_town && target/debug/town-map validate) < public/campus_map.json
```

Run the validator from its upstream working directory so it can read its own `config/application.json`. It prints `{"ok":true}` for this map.

## Kernel and transport

A day has 144 ten-minute ticks. Each step occupies a half-open interval ending at or before tick 144. The kernel validates all six schedules before running the day, using the shared event registry and the topology’s `slots_10min` matrix. The planner receives structured errors on retry. After the attempt limit, the validator repairs the schedule and validates it again.

`src/shared/simContracts.ts` defines the planner interface, schedule, world metadata and wire messages. To supply another planner, pass a `PlannerPort` to `CampusSimulationEngine.create({ planner })`. The default planner runs locally with deterministic student routines.

`src/wsCampusBridge.ts` delivers full snapshots at clock or command boundaries and smaller display frames during walks. Frame sequence numbers order transport updates. Only `WorldMeta.tickInDay` advances the simulation clock. Both bridges use `src/campusRoutes.ts` to support the same campus geometry.

## Attribution and license

The HD-2D scene and procedural pixel-character rendering, map construction helpers and interior templates are derived from **mewamew/my_ai_town**. Copyright 2026 mewamew and contributors. The upstream PolyForm Noncommercial License 1.0.0 and required notice are included verbatim in this project and in production builds. [Upstream project](https://github.com/mewamew/my_ai_town) · [LICENSE](./LICENSE) · [NOTICE](./NOTICE)

This campus builds on the research setting of **Stanford Generative Agents**, by Joon Sung Park, Joseph C. O’Brien, Carrie J. Cai, Meredith Ringel Morris, Percy Liang and Michael S. Bernstein. Their paper *Generative Agents: Interactive Simulacra of Human Behavior* appeared at UIST '23. [Research repository](https://github.com/joonspk-research/generative_agents) · [Paper](https://arxiv.org/abs/2304.03442)
