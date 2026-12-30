<div align="center">

<img src="./media/icon.png" alt="Bot Task Graph 图标" width="72" height="72" style="border-radius: 16px;" />

# Bot Task Graph（Bot 任务图谱）

**100% 纯本地只读的 Orca 全画布三级横向 Bot 任务拓扑与多 Agent 协作图谱插件。**

[![Orca 插件商店](https://img.shields.io/badge/Orca-Plugin%20Store-0284c7?style=flat-square)](https://github.com/KoJun233/orca-bot-task-graph)
[![版本](https://img.shields.io/badge/Version-1.1.0-2563eb?style=flat-square)](https://github.com/KoJun233/orca-bot-task-graph/releases)
[![开源协议: MIT](https://img.shields.io/badge/License-MIT-059669?style=flat-square)](./LICENSE)
[![100% 纯本地](https://img.shields.io/badge/Privacy-100%25%20Local-7c3aed?style=flat-square)](#权限与隐私说明)

[English](./README.md) | **简体中文**

</div>

<p align="center">
  <img src="./media/cover.webp" alt="Bot Task Graph 封面图" width="100%" />
</p>

## 核心亮点

- **100% 纯本地只读采集（macOS / Windows / Linux 三端自适应）**：按操作系统自动识别三端标准 Orca 数据目录，只读扫描 `~/.orca/bots/*/bot.json` 与本地 SQLite 数据库（`bot-items.sqlite`、`orchestration.db`、`bot-work.sqlite` 以及 `agent-session-domain.db` 的轻量元数据与 Subagent 行），优先使用 Node 内置 `node:sqlite` 只读模式并自动无缝回退至 `sqlite3` CLI。
- **全量中英双语 i18n（自动跟随 `orca.locale`）**：自动识别 Orca 界面语言（`zh*` 使用中文，其余使用英文），100% 覆盖顶栏、筛选弹窗、卡片标签、`?` 术语解释、图例、小地图、抽屉与反馈提示；并在「显示设置」弹窗内提供精简的 `自动 / 中文 / EN` 三态切换（持久化至 `storage:own`），绝不在顶栏增加冗余按钮。
- **左下角状态栏动态告警与零仓污染锚点**：左下角状态栏（`Bot 图谱`）为唯一常驻入口，按实时状态自动切换告警色与紧凑计数（存在待拍板时 `warning` 告警、运行中时 `accent` 提示、空闲时恢复 `neutral`），配合 `⌘⇧B` / `Ctrl+Shift+B` 一键直达；`.botgraph` 锚点优先落在 `~/.orca/bot-task-graph/`，绝不污染业务代码仓。
- **精准克制工程风微动效与跨 Bot 弧线聚焦**：运行中主干连线流光、待拍板卡片与问答胶囊柔和琥珀呼吸光环、任务卡原地展开/收起 FLIP 平滑过渡；鼠标悬浮最左列外廊「跨 Bot 协作弧线」时优雅压暗无关节点，精准点亮协作双方 Bot、相关任务节点与协作摘要卡（全量尊重 `prefers-reduced-motion: reduce`）。
- **自动显隐鹰眼小地图（Minimap）与键盘流导航**：仅在画布内容超出当前视口时平滑浮现于右下角（单屏可完整展示时自动隐藏，打开右侧抽屉时自动避让），支持点击与拖拽视口框平滑平移；配合 `/`、`N`、`F`/`0`、`Esc` 键盘流与平滑居中飞行定位，大画布操控丝滑顺手。
- **零新权限闭环：PR/MR 直开浏览器 + 一键导出 2× PNG / 复盘 MD**：PR 卡片与右侧详情抽屉直接一键在外部浏览器打开经协议校验的 `http(s)` PR/MR 链接（`shell.openExternal`）；显示设置底部内置纯前端离屏 **2× 高清图谱 PNG** 与结构化 **复盘 Markdown** 一键导出（`files.saveAs`），**零外部网络请求、零新增权限**。
- **多维复合筛选、同 Worker 竖排归并、紧凑问答胶囊与全量 `?` 术语解释**：集成 6 档时间快切、多维 AND 组合筛选、多词搜索、同 Worker 多轮竖排容器与无裁切中英双语 `?` 术语浮层。

## 界面预览

| 浅色主题（Light） | 深色主题（Dark） |
| :---: | :---: |
| ![浅色主题全英文自动切换与右下角自动显隐鹰眼小地图](./media/screenshot-overview-light.png)<br /><sub><b>全英文自动切换与鹰眼小地图</b> — 自动跟随 <code>orca.locale</code> 切换全英文界面，同屏展示三级横向拓扑、分组 Worker、PR 直开与右下角自动显隐小地图</sub> | ![深色主题跨 Bot 协作弧线悬浮聚焦压暗](./media/screenshot-multi-dark.png)<br /><sub><b>跨 Bot 悬浮聚焦压暗与协作摘要</b> — 悬浮左侧外廊派发弧线自动压暗无关节点，精准点亮协作双方 Bot/任务并弹出摘要卡</sub> |
| ![浅色主题显示设置语言切换与 PNG/MD 一键导出](./media/screenshot-display-light.png)<br /><sub><b>显示设置、语言切换与一键导出</b> — 内置 <code>自动 / 中文 / EN</code> 三态切换、跨 Bot 连线开关，以及 2× 高清图谱 PNG 与复盘 Markdown 一键导出</sub> | ![深色主题抽屉一键浏览器直开 PR 与小地图自动避让](./media/screenshot-detail-dark.png)<br /><sub><b>抽屉一键直开 PR 与小地图自动避让</b> — 聚焦完整交付链路，在右侧抽屉一键浏览器直开 PR/MR 链接，同时鹰眼小地图自动左移避让抽屉</sub> |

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
| **`Esc`** | 逐层退出：关闭浮层弹窗 / 术语提示 → 取消搜索焦点 → 关闭右侧详情抽屉 |

**画布交互**：按住空白处或右下角小地图拖拽平移 · 滚轮缩放 · 点击任务卡原地平滑展开/收起执行链路 · 悬浮左侧外廊跨 Bot 协作弧线精准聚焦双方 Bot 与协作摘要 · 点击 Bot / Worker 步骤 / 问答胶囊 / PR 卡片打开右侧详情抽屉 · 点击 PR 卡片或抽屉链接直接浏览器打开 · 双击画布空白处适配全图。

## 权限与隐私说明

> **隐私承诺**：Bot Task Graph **100% 在本机 Orca 进程内本地运行**，**零任何外部网络请求**，**零数据上传**，**无任何遥测或统计埋点**。从 `v1.0.0` 升级至 `v1.1.0` **零新增权限**，老用户可直接无感覆盖升级。

执行级别：`trusted-worker`（最低要求 `engines.orca >= 1.4.300`）

| 权限标识 | 精确用途说明 |
| --- | --- |
| `workspace:read` | 读取工作区列表与上下文以关联 Bot 所属工作区、监听工作区变更自动刷新图谱，并优先选择家目录安全锚点（`~`）。 |
| `workspace:write` | 仅用于 `editor.open` 打开全屏 `.botgraph` 画布、`workspace.open` 点击跳转目标 Bot 工作区，以及 `terminal.focus` 点击聚焦对应 Worker 终端；绝不修改任何业务源码。 |
| `agent:read` | 订阅 `agent.status.changed` 事件，在 Agent 状态变化时自动刷新图谱。 |
| `notifications:show` | 当状态栏或快捷键打开图谱失败时弹出明确提示通知（绝不静默吞错）。 |
| `storage:own` | 在插件专属隔离存储空间内持久化轻量偏好设置（如语言切换、跨 Bot 连线显示开关与筛选状态）。 |

## 环境变量与三端默认路径

插件按当前操作系统自动解析 Orca 标准本地路径（只读访问），并通过以下环境变量提供最高优先级自定义覆盖：

| 环境变量 | 作用 | 三端默认路径 |
| --- | --- | --- |
| `ORCA_BOT_GRAPH_BOTS_DIR` | 本地 Bot 配置根目录 | `~/.orca/bots`（全平台一致） |
| `ORCA_BOT_GRAPH_DATA_DIR` | Orca SQLite 数据目录 | **macOS**：`~/Library/Application Support/orca`<br />**Windows**：`%APPDATA%\orca`（回退 `~\AppData\Roaming\orca`）<br />**Linux**：`$XDG_CONFIG_HOME/orca`（回退 `~/.config/orca`） |
| `ORCA_BOT_GRAPH_HOME_DIR` | 家目录工作区匹配路径 | `os.homedir()` |
| `ORCA_BOT_GRAPH_PLUGIN_DIR` | 显式指定插件根目录 | 动态识别 `orca-plugin.json` |

## 路线图（Roadmap · v1.2.0）

规划中的「只读增强观察台」能力（延续 100% 纯本地只读原则）：

- **终端实时预览**：在右侧详情抽屉内只读预览活跃 Worker 终端的实时尾部输出。
- **自动化提醒节点**：在任务拓扑中可视化 Orca 定时自动化任务（Automations）与周期触发器节点。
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
