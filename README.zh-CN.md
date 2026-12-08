<div align="center">

# 镜湖校园 · Campus Town

[![English](https://img.shields.io/static/v1?label=Lang&message=English&color=6b7280&style=for-the-badge)](./README.md)&nbsp;&nbsp;[![简体中文](https://img.shields.io/static/v1?label=%E8%AF%AD%E8%A8%80&message=%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87&color=2563eb&style=for-the-badge)](./README.zh-CN.md)

[English](./README.md) · **简体中文**

</div>

一个独立的 HD-2D 大学校园沙盒。六名学生共享一座可自由步行的校园，内有独立宿舍、教室、图书馆、食堂、咖啡厅、操场跑道与镜湖畔。Three.js 场景与镜头在浏览器中运行；可选的确定性 Node.js 世界内核负责为六名学生规划日程并推进仿真；前端查看器也可作为独立离线演示直接运行。

## 本地运行

请使用 Node.js 24 与 pnpm。在项目目录下运行 `pnpm install --frozen-lockfile` 安装依赖，并在两个独立终端中分别启动仿真内核与前端查看器：

```sh
pnpm run server
```

```sh
pnpm dev
```

在支持 WebGL 2 的浏览器中打开 Vite 输出的地址。查看器默认连接 `ws://127.0.0.1:8789`，若连接不可用则自动降级为离线演示模式。可通过环境变量 `PORT` 修改服务端端口，并在查看器 URL 中附加 `?ws=ws://127.0.0.1:PORT` 指定连接地址。访问 `GET /health` 可查看内核时钟与规划状态。

第 1 天默认从 07:30（第 45 帧）开始。如需从 00:00 或 07:00 启动，可分别运行 `START_TICK=0 pnpm run server` 或 `START_TICK=42 pnpm run server`。首个查看器连接后仿真即开始播放。右侧「校园手册」可控制全局时钟、倍速与天气；选中任意学生可查看其状态需求、后续日程与近期行动记录。在学生步行途中点击 **测试打断重排**，可实时观察剩余路线的衔接续走。

运行 `pnpm test:kernel` 可执行内核自动化测试，运行 `pnpm typecheck` 可同时对前后端进行类型检查，运行 `pnpm build` 可构建静态查看器产物。可直接部署 `dist/` 目录，或通过 `pnpm preview` 本地预览构建结果。

## 探索与交互

按住鼠标左键拖拽可平移视角，滚轮可缩放画面，按住鼠标右键拖拽可旋转或俯仰镜头。鼠标悬停在建筑屋顶上方即可透视查看完整布置的室内房间。选中一名学生可开启跟随视角，选择目的地并点击 **移动前往** 可指挥其步行前往。点击 **测试气泡** 可在当前选中学生头顶显示一条气泡消息。离线演示模式还提供时间滑块，便于自由浏览不同时段的光照变化。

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

每天划分为 144 个 10 分钟时间片（tick）。每个日程步骤占用一个左闭右开的时间区间，且结束帧不超过 144。内核会在每天开跑前，依据共享事件注册表与拓扑图的 `slots_10min` 矩阵校验全部六名学生的日程；校验失败时会向规划器返回结构化错误信息以便重试，超过重试上限后则由校验器自动修复并再次校验通过。

`src/shared/simContracts.ts` 定义了规划器接口、日程结构、世界元数据与通信消息协议。如需接入自定义规划器，只需向 `CampusSimulationEngine.create({ planner })` 传入一个 `PlannerPort` 实现即可。默认规划器在本地运行，采用确定性学生日常作息。

`src/wsCampusBridge.ts` 在时钟或指令边界下发全量快照，并在学生步行过程中推送更轻量的展示帧，同时通过帧序号保证传输顺序。仅 `WorldMeta.tickInDay` 推进仿真时钟。在线桥接与离线桥接均复用 `src/campusRoutes.ts`，确保两者共享一致的校园几何与路网逻辑。

## 致谢与许可协议

本项目的 HD-2D 场景与程序化像素角色渲染、地图构建辅助工具及室内模板衍生自 **mewamew/my_ai_town**（Copyright 2026 mewamew and contributors）。上游项目的 PolyForm Noncommercial License 1.0.0 许可协议及必需的版权声明均已原样包含在本项目及生产构建产物中。[上游项目](https://github.com/mewamew/my_ai_town) · [LICENSE](./LICENSE) · [NOTICE](./NOTICE)

本校园沙盒基于 **Stanford Generative Agents** 的研究设定构建（作者：Joon Sung Park、Joseph C. O’Brien、Carrie J. Cai、Meredith Ringel Morris、Percy Liang 与 Michael S. Bernstein），原论文 *Generative Agents: Interactive Simulacra of Human Behavior* 发表于 UIST '23。[研究仓库](https://github.com/joonspk-research/generative_agents) · [原论文](https://arxiv.org/abs/2304.03442)
