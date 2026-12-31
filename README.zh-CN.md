<div align="center">

<img src="./media/icon.png" alt="Bot Task Graph 图标" width="72" height="72" style="border-radius: 16px;" />

# Bot Task Graph（Bot 任务图谱）

**100% 纯本地、零外网请求、零遥测的 Orca 全画布三级横向 Bot 任务拓扑图谱插件 — 支持图谱内通过官方 CLI 原地拍板唤醒 Bot。**

[![Orca 插件商店](https://img.shields.io/badge/Orca-Plugin%20Store-0284c7?style=flat-square)](https://github.com/KoJun233/orca-bot-task-graph)
[![版本](https://img.shields.io/badge/Version-1.3.0-2563eb?style=flat-square)](https://github.com/KoJun233/orca-bot-task-graph/releases)
[![开源协议: MIT](https://img.shields.io/badge/License-MIT-059669?style=flat-square)](./LICENSE)
[![100% 纯本地](https://img.shields.io/badge/Privacy-100%25%20Local-7c3aed?style=flat-square)](#权限与隐私说明)

[English](./README.md) | **简体中文**

</div>

<p align="center">
  <img src="./media/cover.webp" alt="Bot Task Graph 封面图" width="100%" />
</p>

## 核心亮点

- **右侧详情抽屉信息架构全面瘦身 + 可拖拽调宽与原地下钻（v1.3.0 新增）**：彻底移除重复 KV 大方卡霸屏现象，以 1~2 行高密度元信息摘要条（`tabular-nums`）将 75%+ 首屏空间直接让给核心内容——Worker 容器首屏直出可筛选（`全部` / `拍板` / `追派与异常`）的手风琴执行时间线，支持原地下钻查看单步完整指令与正文并带顶部 `← 返回 Worker 容器` 面包屑；待拍板与延后提醒任务卡首屏置顶原地拍板与延后横幅；MR 产出首屏直出可一键打开与复制的结构化卡片；`Dispatch ID` / `短会话 ID` / `Item UID` / `工作区目录` / `Bot ID` 等排错字段统一收进底部默认折叠的「技术详情与 ID」并支持逐条一键复制（`已复制 ✓`）。支持左边缘拖拽调宽（`330px ~ 620px` 实时像素提示并持久化）、一键 `标准 (400px) / 宽阅 (540px)` 切换与分层 `Esc` 安全关闭。
- **跨 Bot 协作计数严格跟随筛选联动 + 「隐藏纯空闲 Bot」与画布细节修复（v1.3.0 新增）**：左侧跨 Bot 协作走廊的弧线、次数 `×N`、回复状态与悬浮明细列表实时基于当前筛选后的可见任务集合重算（筛选「仅看待拍板」等条件时绝不混入已完成任务计数）；顶部「显示」弹窗新增持久化 **`隐藏纯空闲 Bot`** 开关并严格执行**「关联不算空闲」**规则（隐藏无可见任务且无可见协作连线的孤立空闲 Bot，保留有数据往来的关联 Bot 并温和标注 `关联协作`）。同步修复长 Worker 顶栏窄宽按钮重叠问题，并将右下角鹰眼小地图升级为精致紧凑、点击标题栏即可折叠成胶囊（持久化）且随抽屉调宽平滑避让的浮层。
- **100% 纯本地、零外网请求、零遥测（macOS / Windows / Linux 三端自适应）**：按操作系统自动识别三端标准 Orca 数据目录，只读采集 `~/.orca/bots/*/bot.json` 与本地 SQLite 数据库（`bot-items.sqlite`、`orchestration.db`、`bot-work.sqlite` 以及 `agent-session-domain.db` 的轻量元数据与 Subagent 行，优先使用 `node:sqlite` 只读模式并自动回退至 `sqlite3` CLI）；同时支持在图谱内通过官方 `orca` CLI 原地拍板唤醒本地 Bot，**零任何外部网络请求、零遥测埋点**。
- **图谱抽屉「待拍板（Needs you）」原地直操唤醒 Bot（v1.2.0 新增）**：点击任意待拍板任务卡、待拍板尾端胶囊或未回复问答节点，右侧抽屉顶部直接呈现 **「原地拍板 / Quick Decision」** 交互卡——完整展示问题正文、可展开背景上下文、全部官方候选选项按钮（标出 `推荐` 徽章，支持单选/多选）、自定义回复/补充说明输入框与 **「发送拍板并唤醒 Bot」** 按钮；Worker 侧强制使用 `execFile` 参数数组（严禁 shell 拼接）安全调用官方 `orca orchestration send` / `gate-resolve`，提交后即时绿色反馈并在 1.5s 后自动刷新快照。
- **完整呈现「延后提醒的待拍板事项（Snoozed Needs-You）」（v1.2.1 新增）**：自动读取 `items.snoozed_until`（兼容旧库缺列降级）与 `item_events.kind = 'snoozed'`，确保所有延后待拍板任务在默认 `活跃+24h` / `仅活跃` 视图中绝不遗漏；以定制闹钟语义 SVG 图标与柔和靛灰延后态（无刺眼脉动）清晰区隔「此刻急需拍板」，卡片直出具体提醒时间（如 `延后至 2027-01-04 10:00`，悬停看完整倒计时），顶栏统计、Bot 泳道汇总与筛选器均独立区分计数，右侧详情抽屉顶部展示延后提醒横幅并完整保留随时「提前原地拍板」能力，同时同步覆盖底部图例、Markdown（`[延后至 YYYY-MM-DD HH:mm]`）与 2× PNG 导出。
- **零闪烁左侧栏专注模式 + 可定制纯净画布开关（v1.2.1 优化）**：打开图谱默认保持当前 Orca 侧边栏布局、**彻底零闪动**（移除试探回弹、绝不触碰右侧栏）；可在顶部「显示」弹窗按需开启 **`打开时收起左侧边栏`**（仅非满宽时单次切左、切标签不重复触发）或随时按 **`Z`** 一键切换专注模式。同时新增 **`图内术语提示 ?`**（默认关闭保持画布纯净，完整保留悬停详情与抽屉）与 **`底部图例栏`**（默认折叠为左下角精巧 `图例` 胶囊按钮，一键展开/收起双向同步并持久化）。
- **跨 Bot 视图去重与本地/远程主机精准识别（v1.2.1 优化）**：移除展开任务下方与左侧走廊重复的跨 Bot 虚线子卡片，完整保留左侧汇总弧线、卡片徽标、右侧抽屉双向流转明细及同 Bot 跨会话问询；严谨解析 `host_scope` JSON，确保本地 Worker 绝不误显远程主机标。
- **超长 Worker 框默认折叠中间步骤 + 窄顶栏微调（v1.2.0 新增）**：当同一 Worker 分组框超过 4 步时，默认折叠为 **`#1 + ⋯ 展开中间 N 轮步骤（含 M 轮问答） ⋯ + 尾部 2 步`**，点击折叠胶囊即可原地平滑展开、顶部提供紧凑 `收起中间` 按钮随时收回；中间区间若存在运行中步骤或未回复待拍板问答将自动保护不隐藏；搜索命中隐藏步骤时自动穿透展开并高亮；隐藏步骤向外连出的 Subagent / Handoff 边自然挂载到折叠胶囊上（零断头悬空线）。同步优化 `1024px–1360px` 窄窗口顶栏间距与搜索框压缩比例。
- **多 Worker 会话精准表达：串行接力链 + 回合交接步级图标与悬浮详情（v1.2.0 新增）**：严格遵循**「一个会话 = 一个 Worker」**原则，纯数据驱动自动识别 4 种协作形态——**单会话追派**（顶栏明确标注 `单会话 · N 轮` 并支持悬浮查看短 Session ID）、**串行接力链**（`Item → [W1] —审查→ [W2 · 审查] —交接→ [W3 · 发布] → [MR 产出]` 横向串联且各框独立支持折叠）、**回合乒乓交接**（`W1 ↔ 审查 W2` 按真实时间顺序合并，框内每步自带 `W1`/`W2` 角色图标、`新 Worker` / `审查 · 新` 标识与左侧切换色条，悬浮图标弹出视口防裁剪 Worker 身份详情 Tooltip 并联动高亮同源步骤）与**并发多 Worker**（`W1 ∥ W2` 并行展开）；子 Worker 继续独立挂载不混入顶层分类，2× PNG 与复盘 Markdown 导出同步完整标注每步所属 Worker。
- **全量 Agent 交互补齐 + 定制精密语义 SVG 图标体系（v1.2.0 新增）**：完整覆盖**运行中追加消息**（靛蓝 `追加消息 ×N` 胶囊 + 悬浮速览 + 抽屉正文）、**Worker 中途请示 ↔ Bot 内部答复**（蓝青色 `请示 ✓` / `请示中` 与橙色主人签批 `拍板 ✓` 形状/颜色/文案三重区隔）、**异常中断告警与已恢复/重试标记**（`中断已恢复` / `异常中断` / `重试`）、等待任务的**自动化 / PR 监听唤醒节点**、**编排决策闸门（Gate）**、**跨机远程 Worker 主机标**、**跨 Bot 回复态（已答 ✓ / 待答）与同 Bot 跨会话问询**，并根治 Home Chat Subagent 跨任务错挂问题。全面淘汰普通实心圆点与 Emoji，统一升级为 33 枚 16×16 工程风语义 SVG 图标（画布、底部图例与 2× PNG 导出 100% 矢量同步）。
- **768 KiB 硬 IPC 预算保护闸 + 抽屉按需全文加载（v1.2.0 新增）**：通过服务端时间范围过滤（`graph.getSnapshot({ range })`）、快照有界预览与严格的 **≤ 768 KiB** 自动分级压缩闸，彻底根治海量历史任务触发 Orca 1 MiB RPC 上限白屏问题；点击节点打开右侧抽屉时由 `graph.getNodeDetail` 异步无闪烁按需加载完整无截断正文。
- **Figma 风格触控板双指平移与捏合缩放分离（v1.2.0 新增）**：双指滑动（或按住空白处拖拽 / Shift+滚轮横向滚动）丝滑平移画布，双指捏合或 `⌘/Ctrl + 滚轮` 围绕鼠标指针平滑缩放，同时实时同步右下角鹰眼小地图并严禁劫持详情抽屉、显示设置、筛选与问答浮层的原生滚动。
- **全量中英双语 i18n（自动跟随 `orca.locale`）**：自动识别 Orca 界面语言（`zh*` 使用中文，其余使用英文），100% 覆盖顶栏、筛选弹窗、卡片标签、`?` 术语解释、原地拍板交互卡、图例、小地图与抽屉，并在「显示设置」提供 `自动 / 中文 / EN` 三态切换。
- **左下角状态栏动态告警与零仓污染锚点**：左下角状态栏（`Bot 图谱`）为唯一常驻入口，按待拍板 / 运行中 / 空闲自动切换告警色与紧凑计数，配合 `⌘⇧B` / `Ctrl+Shift+B` 一键直达；`.botgraph` 锚点优先落在 `~/.orca/bot-task-graph/`，绝不污染业务代码仓。
- **自动显隐鹰眼小地图、PR 直开与一键导出（零新增权限）**：内容超出视口时右下角自动浮现磨砂玻璃鹰眼小地图（单屏自动隐藏、抽屉打开自动避让），支持 PR/MR 卡片一键浏览器打开（`shell.openExternal`）与显示设置内置 **2× 高清 PNG / 复盘 Markdown** 一键导出（`files.saveAs`），**零新增权限**。

## 界面预览

<p align="center">
  <img src="./media/screenshot-worker-drawer-light.png" alt="浅色主题 v1.3.0 重构后的 Worker 容器抽屉、执行时间线手风琴与原地下钻、长 Worker 顶栏防挤叠及避让抽屉的鹰眼小地图" width="100%" />
  <br />
  <sub><b>紧凑重构的 Worker 容器抽屉与抽屉避让鹰眼小地图（Light · v1.3.0）</b> — 以 1~2 行 <code>tabular-nums</code> 元信息摘要条替代冗余 KV 大卡，首屏 75%+ 直达可筛选（<code>全部 / 拍板 / 追派与异常</code>）的手风琴执行时间线与原地下钻，同步修复长 Worker 顶栏按钮防重叠与小地图动态左移避让</sub>
</p>

| 浅色主题（Light） | 深色主题（Dark） |
| :---: | :---: |
| ![浅色主题延后待拍板原地拍板抽屉、筛选联动跨 Bot 计数 ×2、隐藏纯空闲 Bot 保留关联协作与折叠小地图胶囊](./media/screenshot-snoozed-filtered-light.png)<br /><sub><b>延后待拍板、筛选联动跨 Bot 计数与隐藏纯空闲 Bot</b> — 抽屉顶部置顶延后提醒横幅与原地拍板交互卡，左侧跨 Bot 弧线严格按当前筛选可见任务重算（<code>回传同步 ×2</code>），隐藏孤立空闲 Bot 同时精准保留关联协作 <code>任务Bot</code>，右下角小地图支持一键折叠成胶囊</sub> | ![深色主题 540px 宽阅单步原地下钻、顶部返回面包屑、中途追加指令与 Worker 请示、正文与展开技术详情一键复制](./media/screenshot-detail-dark.png)<br /><sub><b>宽阅原地下钻、交互正文与底部可复制技术 ID（Dark · 540px）</b> — 抽屉内原地下钻至单步完整派发指令、执行结果、中途追加指令与 Worker 请示，顶部带 <code>← 返回 Worker 容器</code> 面包屑，底部技术详情支持折叠与逐条一键复制，小地图自动避让 540px 宽抽屉</sub> |
| ![浅色主题全英文主图：32 枚定制语义 SVG 图标、串行 W1 到远程审查 W2、自动化唤醒与显示设置](./media/screenshot-overview-light.png)<br /><sub><b>全英文主视图、32 枚定制语义 SVG 图标与显示设置</b> — 自动跟随 <code>orca.locale</code>，展示全新矢量状态/角色剪影、串行 <code>W1 → W2 Review (Remote)</code>、自动化唤醒节点与显示设置</sub> | ![浅色主题串行三阶段多 Worker 接力链、自动化唤醒、跨 Bot 已答待答与同 Bot 跨会话问询](./media/screenshot-serial-light.png)<br /><sub><b>串行多 Worker 接力、自动化唤醒与跨 Bot 状态</b> — 横向 <code>W1 开发 → W2 审查 → W3 发布 → PR</code> 接力链、等待任务挂载定时<code>自动化唤醒</code>、跨 Bot 弧线已答 <code>✓</code> / 待答脉冲与同 Bot <code>跨会话问询</code></sub> |

## 安装方式

### 1. Orca 插件商店一键安装（推荐）

1. 打开 **Orca**，进入 **Settings → Plugins**（设置 → 插件）。
2. 搜索 **`Bot Task Graph`**。
3. 点击 **Install（安装）** 并确认下方的 5 项本地权限即可使用。

### 2. 通过 Orca CLI 安装

```sh
orca plugin install https://github.com/KoJun233/orca-bot-task-graph.git
```

## 使用方式与快捷键

### 全局入口

| 入口 | 触发命令 | 说明 |
| --- | --- | --- |
| **左下角状态栏**（`Bot 图谱`） | 打开全屏图谱 | 唯一可见入口，按待拍板/运行中/空闲动态变色与展示计数 |
| **`⌘⇧B`**（macOS）/ **`Ctrl+Shift+B`**（Win/Linux） | `bot-task-graph.openFullGraph` | 全局快捷键一键打开或切换至全屏 Bot 任务图谱 |
| **命令面板** | `bot-task-graph.refresh` | 手动立即刷新本地 Bot 与编排快照 |

### 画布键盘流快捷键

*（当输入焦点位于搜索框或输入框内时，自动不拦截单字母快捷键。）*

| 快捷键 | 动作说明 |
| --- | --- |
| **`/`** | 聚焦顶栏搜索框 |
| **`N`** | 平滑居中飞行并高亮下一个「待拍板」任务（无待拍板时自动循环定位下一个「运行中」任务） |
| **`F`** 或 **`0`** | 平滑适配完整全景图 |
| **`Z`** | 一键切换**专注模式** — 零闪烁单次收起或恢复 Orca 左侧边栏 |
| **`Esc`** | 逐层退出：关闭浮层弹窗 / 术语提示 → 取消搜索框或拍板输入框焦点 → 关闭右侧详情抽屉 |

**画布交互**：双指滑动 / 拖拽空白处或小地图平移画布（Shift + 滚轮横向平移） · 双指捏合 / `⌘/Ctrl + 滚轮` 以指针为中心缩放 · 点击任务卡原地平滑展开/收起执行链路 · 拖拽抽屉左边缘调整宽度（`330px ~ 620px`）或点击顶栏切换宽阅（`400px / 540px`） · 点击右下角鹰眼小地图标题栏折叠或展开 · 悬浮步骤 Worker 图标或图例徽标查看会话身份并联动高亮同源步骤 · 悬浮左侧外廊跨 Bot 协作弧线精准聚焦双方 Bot 与当前筛选命中的协作明细 · 点击 Bot / Worker 步骤 / 问答胶囊 / PR 卡片打开右侧详情抽屉 · 点击 PR 卡片或抽屉链接直接浏览器打开 · 双击画布空白处适配全图。

## 权限与隐私说明

> **隐私承诺**：Bot Task Graph **100% 在本机 Orca 进程内本地运行**，**零任何外部网络请求**，**零数据上传**，**无任何遥测或统计埋点**。原地拍板功能仅通过官方 `orca` CLI（强制 `execFile` 参数数组、严禁 shell 拼接）与本机 Orca 通信。从 `v1.0.0` → `v1.1.0` → `v1.2.0` → `v1.2.1` → `v1.3.0` **零新增权限**，老用户可直接无感覆盖升级。

执行级别：`trusted-worker`（最低要求 `engines.orca >= 1.4.300`）

| 权限标识 | 精确用途说明 |
| --- | --- |
| `workspace:read` | 读取工作区列表与上下文以关联 Bot 所属工作区、监听工作区变更自动刷新图谱，并优先选择家目录安全锚点（`~`）。 |
| `workspace:write` | 仅用于 `editor.open` 打开全屏 `.botgraph` 画布、`workspace.open` 点击跳转目标 Bot 工作区、`terminal.focus` 点击聚焦对应 Worker 终端，以及 `commands.run`（`sidebar.left.toggle` 实现可选打开收起左侧边栏与 `Z` 专注模式）；绝不修改任何业务源码。 |
| `agent:read` | 订阅 `agent.status.changed` 事件，在 Agent 状态变化时自动刷新图谱。 |
| `notifications:show` | 当状态栏或快捷键打开图谱失败时弹出明确提示通知（绝不静默吞错）。 |
| `storage:own` | 在插件专属隔离存储空间内持久化轻量偏好设置（语言切换、可选收起左侧边栏、图内 `?` 提示、底部图例栏状态、跨 Bot 连线显示与筛选状态）。 |

## 环境变量与三端默认路径

插件按当前操作系统自动解析 Orca 标准本地路径（只读访问），并通过以下环境变量提供最高优先级自定义覆盖：

| 环境变量 | 作用 | 三端默认路径 |
| --- | --- | --- |
| `ORCA_BOT_GRAPH_BOTS_DIR` | 本地 Bot 配置根目录 | `~/.orca/bots`（全平台一致） |
| `ORCA_BOT_GRAPH_DATA_DIR` | Orca SQLite 数据目录 | **macOS**：`~/Library/Application Support/orca`<br />**Windows**：`%APPDATA%\orca`（回退 `~\AppData\Roaming\orca`）<br />**Linux**：`$XDG_CONFIG_HOME/orca`（回退 `~/.config/orca`） |
| `ORCA_BOT_GRAPH_HOME_DIR` | 家目录工作区匹配路径 | `os.homedir()` |
| `ORCA_BOT_GRAPH_PLUGIN_DIR` | 显式指定插件根目录 | 动态识别 `orca-plugin.json` |

## 后续规划（Roadmap）

规划中的本地优先增强能力（延续 100% 纯本地、零遥测原则）：

- **终端实时预览**：在右侧详情抽屉内预览活跃 Worker 终端的实时尾部输出。
- **Token / 耗时瓶颈洞察**：高亮高 Token 消耗 Subagent 与长耗时 Worker 阶段，一眼定位协作瓶颈。
- **并行时间轴视图**：提供可选横向时间轴视角，清晰对比多 Bot / 多 Worker 的并行执行窗口。

## 本地开发与开源协议

由于 `.orca/` 目录不会被提交到 Git，克隆仓库后请先执行 `orca plugin types . --json` 生成类型声明，再运行官方全套校验：

```sh
git clone https://github.com/KoJun233/orca-bot-task-graph.git
cd orca-bot-task-graph
orca plugin types . --json
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```

本项目基于 [MIT License](./LICENSE) 开源 © 2026 [KoJun233](https://github.com/KoJun233)。
