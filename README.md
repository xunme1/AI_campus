<div align="center">

# 镜湖校园 · Campus Town

[![English](https://img.shields.io/static/v1?label=Lang&message=English&color=2563eb&style=for-the-badge)](./README.md)&nbsp;&nbsp;[![简体中文](https://img.shields.io/static/v1?label=%E8%AF%AD%E8%A8%80&message=%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87&color=6b7280&style=for-the-badge)](./README.zh-CN.md)

**English** · [简体中文](./README.zh-CN.md)

</div>

A standalone HD-2D university sandbox. Six students share a walkable campus with private dorm rooms, a classroom, a library, a dining hall, a café, a running track and a lakeshore. The Three.js scene and camera run in the browser. The optional Node.js kernel lets each student plan with a local routine or an OpenAI-compatible model. The viewer also runs as a standalone offline demo.

## Run locally

Use Node.js 24 and pnpm. In this directory, install dependencies with `pnpm install --frozen-lockfile`. Start the kernel and viewer in separate terminals.

```sh
pnpm run server
```

```sh
pnpm dev
```

Open the URL printed by Vite in a browser with WebGL 2. The viewer connects to `ws://127.0.0.1:8789` and falls back to the offline demo if the connection is unavailable. Set `PORT` to change the server port and use `?ws=ws://127.0.0.1:PORT` on the viewer URL. `GET /health` reports the kernel clock and planning status.

A new campus starts at 07:30 (tick 45). Run `START_TICK=0 pnpm run server` to start a new campus at midnight. The server resumes existing state from `.local/world_state/`. To try another starting time with a separate save, set `CAMPUS_STATE_DIR` to a new directory inside this project.

Playback begins when the first viewer connects. In **校园手册**, select a student and switch between **日程**, **记忆与梦境**, and **关系与人设** to inspect plans, experiences, dreams and classmates, or edit the student's persona. **模型配置** sets up named providers, a campus default and individual assignments. Use **重排** during a walk to see the remaining route resume after an interruption.

### Model configuration

To use a local OpenAI-compatible server, point `LLM_BASE_URL` at its API root (for example `http://127.0.0.1:11434/v1`) and set `LLM_MODEL` to a model that server has loaded. Loopback endpoints can run keyless. For a hosted endpoint, set `LLM_API_KEY` as well. Setting `OPENAI_API_KEY` alone registers an OpenAI default. `LLM_MAX_CONCURRENCY` sets the initial shared request limit (default 3).

The server loads `llm-config.json` from the state directory on startup. Saved settings take precedence. Each provider has an `id`, `name`, `baseUrl` and `model`. To keep a secret in an environment variable, set the provider's `apiKeyEnv` in this local file and export the named variable before starting the server. The handbook saves edits through `PUT /api/llm/config`. It shows a masked key preview and preserves the stored key when you leave the field blank for the same provider ID and URL. Enter a new credential when changing the service URL. `studentProviders` maps student IDs such as `student_01` to provider IDs. Unassigned students use `defaultProviderId`. Selecting local planning as the default keeps unassigned students on deterministic routines.

Run `pnpm test:kernel` for the Stage 1 and Stage 2 suites, including provider routing with mocked network requests and persistence in isolated state directories. Run `pnpm typecheck` for both client and server and `pnpm build` for the static viewer. Serve `dist/` at the web root or inspect it with `pnpm preview`.

## Explore

Drag with the left mouse button to pan, scroll to zoom, and drag with the right button to rotate or tilt. Hover over a roof to see the furnished room. Select **街区** to explore the surrounding city and **居中** to return to campus. The south and west gates in `src/renderer/cityLayout.ts` line up with the existing path network. Off-campus areas are currently scenery only.

Select a student to follow them. **取消跟随** frees the camera while keeping the student selected. Choose a destination to preview walking time and press **前往** to start walking. **气泡** shows a message over the selected student. The offline demo also has a time slider for exploring the lighting.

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

A day has 144 ten-minute ticks. The server asks for a short segment at wake-up and whenever the student reaches an open gap. The class timetable guides those decisions. The kernel records actual attendance and checks each proposed segment against event durations, walking times and commitments already on the calendar. It returns validation feedback to the planner for up to three attempts. If a provider is unconfigured or unavailable, or a segment still fails validation, a deterministic local planner supplies the next segment.

Students sleeping at midnight continue to their own wake time. Overnight consolidation archives the previous day's schedule and experiences, writes a short dream summary, and updates directional relationship memories. The next planning prompt includes recent dream summaries and today's experiences.

The shared schedule and wire contracts live in `src/shared/simContracts.ts`. `CampusSimulationEngine.create({ planner })` accepts a Stage 1 full-day `PlannerPort` or a Stage 2 `SparsePlannerPort` with `planWakeUp` and `planGap`. The student instructions, context formatters and schedule tool definitions are in `server/llm/prompts.ts`.

`src/wsCampusBridge.ts` delivers full snapshots at clock or command boundaries and smaller display frames during walks. Frame sequence numbers order transport updates. Only `WorldMeta.tickInDay` advances the simulation clock. Both bridges use `src/campusRoutes.ts` to support the same campus geometry.

## Attribution and license

The HD-2D scene and procedural pixel-character rendering, map construction helpers and interior templates are derived from **mewamew/my_ai_town**. Copyright 2026 mewamew and contributors. The upstream PolyForm Noncommercial License 1.0.0 and required notice are included verbatim in this project and in production builds. [Upstream project](https://github.com/mewamew/my_ai_town) · [LICENSE](./LICENSE) · [NOTICE](./NOTICE)

This campus builds on the research setting of **Stanford Generative Agents**, by Joon Sung Park, Joseph C. O’Brien, Carrie J. Cai, Meredith Ringel Morris, Percy Liang and Michael S. Bernstein. Their paper *Generative Agents: Interactive Simulacra of Human Behavior* appeared at UIST '23. [Research repository](https://github.com/joonspk-research/generative_agents) · [Paper](https://arxiv.org/abs/2304.03442)
