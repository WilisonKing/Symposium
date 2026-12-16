# M0 骨架 · 验证记录

> 状态：Host 侧全通；Client 侧（群聊卡片）待一次页面刷新后确认
> 验证方式：真实安装 + 真实调用，不是纸面推断

---

## 1. M0 的三个验收目标

| 目标 | 结果 | 证据 |
|---|---|---|
| 建角色、跑一轮、发言落在会话里 | ✅ 通过 | 三个角色、三条不同路由、并行盲评一轮全部发言 |
| 刷新后发言仍在（持久化） | ✅ 通过 | 会话日志 `seq=1353` 起，`user/message` + `source.kind=symposium/speech` + 角色名/头衔/路由/轮次 |
| 确定哪条渲染路径可用 | ⏳ 待定 | 见第 4 节 |

---

## 2. 一个关键技术结论（推翻了我早先的不确定）

**发言行不需要新的事件类型，也不需要"抢渲染"的路子。**

我读源码确认了三件事：

1. `MessageSourceMap` 是**可合并扩展**的：
   > "Where a message (or injected content) came from… Merge-extensible sum type — each producer declares its own `kind` in its own module; there is no shared catch-all `plugin` kind. … user messages carry any producer's kind"

2. 会话的写入校验**不看 `source.kind`**。`validateSessionEventData()` 只校验 developer 角色、tool 错误等字段，`source` 一路放行。所以在 `user/message` 上挂 `source.kind = 'symposium/speech'` 是合法的，且**重载不会拒绝重建**——早先担心的"会话打不开"不会发生。

3. `exclusive: true` 的语义是精确的（`assembler.ts:583-597`）：认领在**任何接受之前**统一解析，同 target 只有一个认领者，其他 Definition 直接跳过，且**与注册顺序无关**。

所以路径 A 成立的前提是齐的。剩下的是"浏览器有没有加载我的客户端模块"。

---

## 3. M0 实际跑出来的东西

```
角色：苏格拉底（架构评审）· 卡珊德拉（运维与可靠性）· 欧文（业务与产品）
路由：uaiapi/deepseek-v4-pro-ga-260813
      uaiapi/deepseek-v4-1-flash-261017
      yiqinuo-uaiapi/deepseek-v4-flash
一轮：全员盲评（并行、互相不可见）
结果：3 人发言，各自立场明确且确实分歧
```

三个角色对同一议题给了**三个不同的结论**（先不重写 / 反对整体重写但小步加固 / 要重写），而且各自都给了"最不确定的地方"。这说明角色卡的人设注入真的起作用了，不是同一模型换皮。

---

## 4. 途中撞到并修掉的四个真 bug

这些都不是设计问题，是实机才暴露的：

| # | 现象 | 根因 | 修法 |
|---|---|---|---|
| 1 | 插件不激活：`cannot get property "tools" without inject` | Host 插件用了 `ctx.tools` 却没声明依赖 | `export const inject = ['tools', 'subagents']` |
| 2 | `agent.inbox.inject is not a function` | `inject` 属于 `Agent`，不属于 `Inbox`（我查错接口） | 改回 `agent.inject(message)` |
| 3 | `session event "agent/inbox/spliced" carries non-JSON-serializable data` | `source` 里带了 `undefined` 字段，会话事件要求无损 JSON | 只写入有值的字段 |
| 4 | 所有角色第二轮起永久缺席：`agent name "x" is already used` | **子 Agent 名字是永久的，同一个 id 不能复用** | 不指定 `name`，交给运行时分配 `agent-N` |
| 5 | `INVALID_REQUEST: tools.29.function.parameters must be a JSON Schema of type object` | `ctx.tools.register()` 接受的是**已编译的 JSON Schema**，不是 `defineTool` 的属性速记；写 `parameters: {}` 会把非法 schema 发到线上，严格 provider 直接 400 | 显式写 `{ type:'object', properties:{...} }` |

第 5 条特别值得记：它不只是我的两个工具坏了，**它让子 Agent 的整个请求被拒**，表现为"角色没产出内容"或"空响应"。也就是说，一个 schema 笔误就能让整场会议静音，而且报错信息完全指不到工具名。

---

## 5. 与 M0 计划的一处偏差

计划里说 M0 先做"串行圆桌"，实际做成了**并行盲评**。原因很实在：并行是子 Agent 的天然形态（互相本来就隔离），串行可见反而要额外注入前文。先做天然的那条，验证成本最低。串行/可见度留给 M1 的两轴引擎。

---

## 6. 当前 bundle 的真实能力

| 能力 | 状态 |
|---|---|
| `symposium` 预设（**唯一**一个模式） | ✅ 已注册 |
| 「会长」人设 | ✅ 由插件注入，只加在真正的会饮会话上 |
| 「角色」工具限制 | ✅ 由插件 guard 强制，实测拒绝 write |
| `symposium_roster` 工具 | ✅ 可用，读项目级 + 个人级角色卡，项目优先 |
| `symposium_round` 工具 | ✅ 可用，并行、盲评、缺席留痕 |
| 角色卡 `role.json` | ✅ 名字/头衔/立场/人设/路由 |
| 角色 `SKILL.md` | ⏳ 目录骨架支持，尚未有实例 |
| 群聊卡片渲染 | ⏳ 模块已写，待刷新确认 |
| 议程、模式、书记、权限、双轨产物 | ❌ 未做（M1–M4） |

---

## 6.5 双 preset 合并为单 preset（方案 A）

### 起因

第一版注册了两个 preset，新会话选择器就出现了两个条目：「Symposium」和
「Symposium member」。后者不是给大人选的，是角色子 Agent 的装配单——因为子 Agent
只能挂载已注册的 preset，而角色需要和会长不同的能力（只读 + 无人设）。

选择器会列出所有已注册 preset，而 preset 声明没有 hidden 字段（已核对
`id`/`plugins`/`name`/`description`/`order` 与 registry 显示层）。所以这是实现副作用的
泄漏，不是设计意图。

### 改法

- 只留一个 `symposium` preset
- 会长人设从 preset 的 `@deepseek-ai/dsh-persona` 行移到插件里的 `systemPrompt.section()`
- 座位在运行时判定：`agent/created` 里看**血缘**，不看 preset

### 三条实机教训（都是猜错才会踩的）

1. **判定依据不能用 preset。** 我第一次用 `agentPreset === 'symposium'` 做门禁，
   但 `symposium_round` 是宿主级工具，可以从任意会话驱动（M0 就是这么测的）。
   结果门禁静默跳过，角色拿到了写权限，还真的把文件写出来了。

2. **`tools.restrict()` 管不住作用域工具。** 文档原文是"masks the global tools one
   agent inherits; scoped registrations stay visible"。角色的 fs 工具来自 preset 作用域，
   所以 restrict 返回成功、`write` 依然可调用。

3. **`tools.restrict()` 遇到未注册的名字会整体失败。** `bash` 在 Windows 未注册、
   `apply_patch` 取决于 fs 配置，一个未知名字就让整条限制抛错，表现为**角色创建失败**。

**最终是两层**：`restrict()` 按实际注册名过滤（让全局工具从清单里消失）+
`tools.guard()` 做真正的强制（执行期拦截，与注册位置无关、与顺序无关）。

### 验证

| 检查 | 结果 |
|---|---|
| 角色尝试 `write` | ✅ 被拒，原文：`会饮的与会者处于调研档，不能调用 write。需要实际变更时，请大人明确授权执行档。` |
| 目标文件是否被创建 | ✅ 不存在（上一轮未加固时的残留文件已清理，重新测一次确认） |
| 会长是否仍可写 | ✅ 可写 |
| 标准模式会话是否被污染 | ✅ 没有加会长的 system prompt（门禁只对 `agentPreset === 'symposium'` 生效） |

---

## 7. 没验证到的部分（诚实清单）

- **卡片是否真的渲染成群聊样式**：客户端模块是页面加载时注入的，而页面在我安装插件之前就开着。需要刷新一次页面才能加载我的客户端代码。
- **单 preset 是否已从选择器消失**：需要在页面上确认选择器只剩「Symposium」一条。
- **会長人设是否真的出现在会饮会话里**：需要一个**新建的** Symposium 模式会话来验证（旧会话是在插件注入人设之前创建的）。
- **不同 provider 的 schema 严格度**：目前只在这台机器的三条 uaiapi/yiqinuo 路由上验证过。
