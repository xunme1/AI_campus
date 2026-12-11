<div align="center">

# 镜湖校园 · Campus Town

[![English](https://img.shields.io/static/v1?label=Lang&message=English&color=6b7280&style=for-the-badge)](./README.md)&nbsp;&nbsp;[![简体中文](https://img.shields.io/static/v1?label=%E8%AF%AD%E8%A8%80&message=%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87&color=2563eb&style=for-the-badge)](./README.zh-CN.md)

[English](./README.md) · **简体中文**

</div>

一个独立的 HD-2D 大学校园沙盒。六名学生共享一座可自由步行的校园，内有独立宿舍、教室、图书馆、食堂、咖啡厅、操场跑道与镜湖畔。Three.js 场景与镜头在浏览器中运行。可选的 Node.js 内核支持为每位学生绑定 OpenAI 兼容模型，也可使用本地作息规划。查看器还可独立运行离线演示。

## 本地运行

请使用 Node.js 24 与 pnpm。在项目目录下运行 `pnpm install --frozen-lockfile` 安装依赖，并在两个独立终端中分别启动仿真内核与前端查看器：

```sh
pnpm run server
```

```sh
pnpm dev
```

在支持 WebGL 2 的浏览器中打开 Vite 输出的地址。查看器默认连接 `ws://127.0.0.1:8789`，若连接不可用则自动降级为离线演示模式。可通过环境变量 `PORT` 修改服务端端口，并在查看器 URL 中附加 `?ws=ws://127.0.0.1:PORT` 指定连接地址。访问 `GET /health` 可查看内核时钟与规划状态。

新校园从第 1 天 07:30（第 45 帧）开始。用 `START_TICK=0 pnpm run server` 可从午夜创建新校园。服务启动时会恢复 `.local/world_state/` 中的已有进度。要保留原存档并尝试其他起始时刻，将 `CAMPUS_STATE_DIR` 指向本项目中的新目录即可。

首个查看器连接后仿真开始播放。在「校园手册」中选中学生，可通过「日程」「记忆与梦境」「关系与人设」查看安排、经历、梦境和同学关系，也可直接编辑人设。「模型配置」可添加模型服务、设置校园默认服务并为个别学生绑定模型。学生步行时点击 **重排**，可观察打断后剩余路线的衔接。

### 模型配置

接入本地 OpenAI 兼容服务时，将 `LLM_BASE_URL` 设为接口根地址（例如 `http://127.0.0.1:11434/v1`），将 `LLM_MODEL` 设为该服务已加载的模型名。本机回环地址可留空密钥。接入托管服务时可通过 `LLM_API_KEY` 提供密钥。只设置 `OPENAI_API_KEY` 也能注册 OpenAI 默认服务。`LLM_MAX_CONCURRENCY` 设置初始并发上限，默认同时处理 3 个请求。

服务启动时优先载入存档目录的 `llm-config.json`。每个服务有独立的 `id`、`name`、`baseUrl` 和 `model`。如需使用环境变量保存密钥，可在本地文件中给服务填写 `apiKeyEnv`，并在启动前设置对应环境变量。手册通过 `PUT /api/llm/config` 保存编辑，只显示掩码预览。服务 ID 与地址相同时，密钥栏留空可保留原密钥。更换服务地址后请重新填写所需凭据。`studentProviders` 将 `student_01` 等学生 ID 映射到服务 ID，其余学生使用 `defaultProviderId`。将默认服务选为「本地确定性规划」即可让未单独绑定的学生使用本地作息。

运行 `pnpm test:kernel` 可执行两个阶段的内核测试，模型请求使用模拟响应，存档使用隔离目录或内存。运行 `pnpm typecheck` 检查前后端类型，运行 `pnpm build` 构建静态查看器。可直接部署 `dist/`，也可通过 `pnpm preview` 本地预览。

## 探索与交互

按住鼠标左键拖拽可平移视角，滚轮可缩放画面，按住鼠标右键拖拽可旋转或俯仰镜头。悬停屋顶可查看室内。点击 **街区** 可浏览校园周边的城市，点击 **居中** 回到校园全景。南门和西门在 `src/renderer/cityLayout.ts` 中对齐校内路口，校外区域仅供浏览。

选中学生后镜头会跟随移动，点击 **取消跟随** 可保留选中状态并自由浏览。选择目的地可查看预计步行时间，点击 **前往** 开始移动。点击 **气泡** 可在学生头顶显示消息。离线演示模式还提供时间滑块，便于浏览不同时间的光照变化。

## 地图与步行耗时

仓库内置的 `public/campus_map.json` 包含已封签的场景文档。`public/campus_topology.json` 提供所有命名目的地及其到达节点与交互道具、无向步行路网图以及三张地点间耗时矩阵。两个文件共享相同的地图标识与内容哈希。边折线与图节点坐标均采用展开后的地图坐标，并包含室内门洞节点。

查询 `minutes[origin][destination]` 可获取两地间的最短步行分钟数；`slots_5min` 与 `slots_10min` 分别给出对应离散时间片的帧数（按整段行程统一向上取整一次）。目的地与出发地相同时耗时为 0 帧。物理道路长度沿用上游地图比例（每步行 1 分钟对应 144 地图单位），门洞通行采用图上显式定义的通行代价。

如需调整校园布局，请编辑 `scripts/build-campus-map.mjs`。重新生成地图需依赖同级目录 `../my_ai_town/` 中的地图构建器、文档封签器、家具模板与图书馆藏书数据；常规开发、构建与部署直接使用仓库已提交的 JSON 文件即可。

```sh
node scripts/build-campus-map.mjs
(cd ../my_ai_town && target/debug/town-map validate) < public/campus_map.json
```

请在上游工作目录下运行校验器，以便其正确读取自身的 `config/application.json`。校验通过时将输出 `{"ok":true}`。

## 仿真内核与通信传输

每天有 144 个十分钟时间片。学生起床或遇到日程空档时，会参考今日课表、身体状态和已有约定安排接下来一段时间。内核记录实际出勤情况，并根据事件耗时、步行路程和已承诺的后续安排校验日程。规划器最多尝试三次，校验失败时会收到具体的中文修正提示。服务未配置、暂时不可用或日程仍未通过校验时，内核会用本地规则接续安排。

午夜时已经睡着的学生会继续休息，直到各自的起床时间。夜间整理会将前一天的日程和经历存档，写下简短的梦境摘要并更新对同学的印象。次日规划会参考近期梦境和当天的新经历。

`src/shared/simContracts.ts` 定义了日程结构与通信消息。`CampusSimulationEngine.create({ planner })` 既可接收第一阶段的整日规划器 `PlannerPort`，也可接收实现 `planWakeUp` 和 `planGap` 的第二阶段 `SparsePlannerPort`。学生提示词、上下文格式和日程工具定义集中在 `server/llm/prompts.ts`。

`src/wsCampusBridge.ts` 在时钟或指令边界下发全量快照，并在学生步行过程中推送更轻量的展示帧，同时通过帧序号保证传输顺序。仅 `WorldMeta.tickInDay` 推进仿真时钟。在线桥接与离线桥接均复用 `src/campusRoutes.ts`，确保两者共享一致的校园几何与路网逻辑。

## 致谢与许可协议

本项目的 HD-2D 场景与程序化像素角色渲染、地图构建辅助工具及室内模板衍生自 **mewamew/my_ai_town**（Copyright 2026 mewamew and contributors）。上游项目的 PolyForm Noncommercial License 1.0.0 许可协议及必需的版权声明均已原样包含在本项目及生产构建产物中。[上游项目](https://github.com/mewamew/my_ai_town) · [LICENSE](./LICENSE) · [NOTICE](./NOTICE)

本校园沙盒基于 **Stanford Generative Agents** 的研究设定构建（作者：Joon Sung Park、Joseph C. O’Brien、Carrie J. Cai、Meredith Ringel Morris、Percy Liang 与 Michael S. Bernstein），原论文 *Generative Agents: Interactive Simulacra of Human Behavior* 发表于 UIST '23。[研究仓库](https://github.com/joonspk-research/generative_agents) · [原论文](https://arxiv.org/abs/2304.03442)
