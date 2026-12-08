# 如何扩展一个新事件（给同学 & AI 的统一注册入口）

本项目所有校园事件与动态 Function Calling 工具均通过 `src/events/` 统一注册，**新增事件无需修改主引擎或手动拼接 OpenAI JSON Schema**。

## 1. 只需 3 步新增一个事件

1. 打开 `src/events/catalog/` 下对应分类文件（或新建一个文件并在 `src/events/index.ts` 里 `.registerAll(...)`）。
2. 复制下面的模板，填好 **参数、地点作用域、时间片规则**，以及最关键的 **`visual.visualNotes`（写清楚你希望小人在画面上长什么样）**，把 `status` 先标为 `'draft'`。
3. 直接把该文件交给 AI / Codex，说一句：
   > “请帮我把 `src/events/catalog/xxx.ts` 里 `status: 'draft'` 的事件 `<event_id>` 按 `visualNotes` 和 `effects` 补全 `handlers` 逻辑及对应前端画面表现，并把 `status` 改为 `'ready'`。”

## 2. 事件注册模板（复制即用）

```ts
import { defineEvent } from '../registry'

export const myNewEvent = defineEvent<{ slots: number; partner_id?: string }>({
  id: 'sketch_by_lake',                       // 唯一 snake_case，直接作为 LLM function name
  name: '在镜湖边写生',                        // 中文展示名
  category: 'solo',                           // basic | solo | social | group | world
  description: '坐在镜湖南岸观景椅上画速写，放松心情并记录校园风景。',
  scope: {
    kind: 'locales',
    locales: ['outdoor_mirror_lake'],         // 对齐 public/campus_topology.json 的地点 ID
    props: ['lake_promenade_bench'],          // 可选：需要该地点有此道具
  },
  timing: { kind: 'bounded', minSlots: 2, maxSlots: 8 }, // fixed / bounded / dynamic
  interruptible: true,
  parameters: {
    // 注：timing 为 bounded 时，注册中心会自动生成 slots 整数参数，无需手写！
    partner_id: { type: 'string', description: '可选：一起写生的同学 ID' },
  },
  effects: {
    energyDeltaPerSlot: 2,
    hungerDeltaPerSlot: 1,
  },
  visual: {
    verb: '写作',                              // 自动匹配 villagerPose.ts 内置 24 种像素姿势
    poseHint: 'write',
    propAnchor: 'lake_promenade_bench',
    bubbleTemplate: '今天的镜湖光线真好看～',
    visualNotes:
      '小人走到镜湖南岸观景椅坐下、面朝湖面，触发画画/写字姿势，每隔 2 帧在头顶冒出一句关于湖景的心声气泡。',
  },
  status: 'draft',                            // 交给 AI 补完逻辑和画面后改为 'ready'
})
```

## 3. 注册后自动获得的能力
- **自动动态工具裁剪**：调用 `campusEventRegistry.toOpenAITools(ctx)` 时，只暴露智能体当前所在地点**合法且可用**的 Function。
- **自动日程合法校验**：调用 `campusEventRegistry.validateCall(id, ctx, args)`，统一校验地点、参数、时间片上下界与自定义规则，直接接入每日日程的 Dry-Run 校验器。
- **自动映射内置姿势**：只要 `visual.verb` 包含关键词（如 `睡`、`吃`、`喝`、`读`、`写`、`张贴`、`坐`、`躺`、`眺望`、`整理`），渲染层 `villagerPose.ts` 会自动匹配对应像素动画，零额外美术成本。
