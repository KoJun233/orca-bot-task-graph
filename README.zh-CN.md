<div align="center">

<img src="./media/icon.png" alt="Bot Task Graph 图标" width="72" height="72" style="border-radius: 16px;" />

# Bot Task Graph（Bot 任务图谱）

**100% 纯本地只读的 Orca 全画布三级横向 Bot 任务拓扑与多 Agent 协作图谱插件。**

[![Orca 插件商店](https://img.shields.io/badge/Orca-Plugin%20Store-0284c7?style=flat-square)](https://github.com/KoJun233/orca-bot-task-graph)
[![版本](https://img.shields.io/badge/Version-1.0.0-2563eb?style=flat-square)](https://github.com/KoJun233/orca-bot-task-graph/releases)
[![开源协议: MIT](https://img.shields.io/badge/License-MIT-059669?style=flat-square)](./LICENSE)
[![100% 纯本地](https://img.shields.io/badge/Privacy-100%25%20Local-7c3aed?style=flat-square)](#权限与隐私说明)

[English](./README.md) | **简体中文**

</div>

<p align="center">
  <img src="./media/cover.webp" alt="Bot Task Graph 封面图" width="100%" />
</p>

## 核心亮点

- **100% 纯本地只读采集**：扫描 `~/.orca/bots/*/bot.json` 并只读查询本地 Orca SQLite 数据库（`bot-items.sqlite`、`orchestration.db`、`bot-work.sqlite` 以及 `agent-session-domain.db` 的轻量元数据与 Subagent 行）；优先使用 Node 内置 `node:sqlite` 只读模式，并自动无缝回退至 `/usr/bin/sqlite3 -readonly -json`。
- **左下角状态栏唯一极简入口与零仓污染锚点**：以左下角状态栏「`Bot 图谱`」作为唯一常驻入口，实时展示运行中与待拍板数量，配合全局快捷键 `⌘⇧B` / `Ctrl+Shift+B` 一键直达；`.botgraph` 锚点优先落在 `~/.orca/bot-task-graph/`，绝不污染任何业务代码仓。
- **100% 全画布三级横向树状拓扑**：最左列纵向呈现全部本机 Bot（活跃 Bot 置顶，空闲 Bot 柔和排底），第 2 列展示各 Bot 任务卡，第 3 列及右侧原地丝滑展开完整执行链路，支持**多条任务同时展开**横向对比。
- **同 Worker 框内多步竖排 + 紧凑问答胶囊**：同一物理 Worker 的多轮续派自动归并至 1 个 Worker 大框内由上至下竖排展示，两轮之间的决策问答以紧凑胶囊按钮穿插其中——悬浮即可预览问答概览，点击从右侧滑出完整详情抽屉。
- **跨 Bot 协作左侧外廊弧线**：在最左列 Bot 的左侧外廊优雅绘制圆角虚线弧线与语义胶囊标签，清晰区分「`派发`」「`回传同步`」「`问询`」三种跨 Bot 协作语义，绝不穿过卡片。
- **多维复合筛选弹窗与增强搜索**：集成 6 档时间快切（`活跃+24h` / `仅活跃` / `今天` / `近7天` / `近30天` / `全部`）、多维组合 AND 筛选弹窗（任务状态多选、指定 Bot 多选、`含 MR/PR 产出`、`含跨 Bot 协作`、`含问答拍板`、`隐藏空闲 Bot` 开关、实时命中统计与角标）以及增强多词搜索（支持搜 Bot / `#号` / 标题 / Worker / 问答内容 / MR 链接）。
- **全量名词 `?` 悬浮解释与路径流光聚焦**：全局固定浮层无裁切解释 `Worker`、`问答拍板`、`追派`、`返工`、`子 Worker`、`Subagent`、`派发`、`回传同步`、`问询`、`当前卡点`、`MR 产出` 等全部术语；悬浮或点击任意节点自动点亮从 Bot 到产出的完整上下游链路。

## 界面预览

| 浅色主题（Light） | 深色主题（Dark） |
| :---: | :---: |
| ![浅色主题全画布三级横向拓扑](./media/screenshot-overview-light.png)<br /><sub><b>全画布三级横向拓扑</b> — 全部 Bot、跨 Bot 左侧外廊弧线、同 Worker 多步竖排与 PR 产出</sub> | ![深色主题多任务原地同时展开](./media/screenshot-multi-dark.png)<br /><sub><b>多任务原地同时展开</b> — 多条任务链路并行对比、竖排 Worker 容器与紧凑问答胶囊</sub> |
| ![浅色主题多维复合筛选弹窗](./media/screenshot-filter-light.png)<br /><sub><b>多维复合筛选弹窗</b> — 状态/Bot/特征 AND 组合过滤、隐藏空闲 Bot 开关与实时命中统计</sub> | ![深色主题路径聚焦与右侧问答详情抽屉](./media/screenshot-detail-dark.png)<br /><sub><b>路径聚焦与完整详情抽屉</b> — 上下游高亮链路叠加右侧滑出式问答对话、上下游跳转与时间线</sub> |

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

| 入口 | 触发命令 | 说明 |
| --- | --- | --- |
| **左下角状态栏**（`Bot 图谱`） | 打开全屏图谱 | 唯一可见入口，实时展示运行中 / 待拍板计数，单击直达 |
| **`⌘⇧B`**（macOS）/ **`Ctrl+Shift+B`**（Win/Linux） | `bot-task-graph.openFullGraph` | 全局快捷键一键打开或切换至全屏 Bot 任务图谱 |
| **命令面板** | `bot-task-graph.refresh` | 手动立即刷新本地 Bot 与编排快照 |

**画布交互**：按住空白处拖拽平移 · 滚轮缩放 · 点击任务卡原地展开/收起执行链路 · 点击 Bot / Worker 步骤 / 问答胶囊 / PR 卡片滑出右侧详情抽屉 · 双击画布空白处适配全图 · 按 `Esc` 关闭浮层或抽屉。

## 权限与隐私说明

> **隐私承诺**：Bot Task Graph **100% 在本机 Orca 进程内本地运行**，**零任何外部网络请求**，**零数据上传**，**无任何遥测或统计埋点**。

执行级别：`trusted-worker`（最低要求 `engines.orca >= 1.4.300`）

| 权限标识 | 精确用途说明 |
| --- | --- |
| `workspace:read` | 读取工作区列表与上下文以关联 Bot 所属工作区、监听工作区变更自动刷新图谱，并优先选择家目录安全锚点（`~`）。 |
| `workspace:write` | 仅用于 `editor.open` 打开全屏 `.botgraph` 画布、`workspace.open` 点击跳转目标 Bot 工作区，以及 `terminal.focus` 点击聚焦对应 Worker 终端；绝不修改任何业务源码。 |
| `agent:read` | 订阅 `agent.status.changed` 事件，在 Agent 状态变化时自动刷新图谱。 |
| `notifications:show` | 当状态栏或快捷键打开图谱失败时弹出明确提示通知（绝不静默吞错）。 |
| `storage:own` | 在插件专属隔离存储空间内持久化轻量偏好设置（如跨 Bot 连线显示开关与筛选状态）。 |

## 环境变量与默认路径

默认情况下，插件按 macOS 标准路径只读访问本机 Orca 数据目录与 Bot 目录；如需自定义路径或跨环境调试，可通过以下环境变量覆盖：

| 环境变量 | 作用 | 默认值 |
| --- | --- | --- |
| `ORCA_BOT_GRAPH_BOTS_DIR` | 本地 Bot 配置根目录 | `~/.orca/bots` |
| `ORCA_BOT_GRAPH_DATA_DIR` | Orca SQLite 数据目录 | `~/Library/Application Support/orca` |
| `ORCA_BOT_GRAPH_HOME_DIR` | 家目录工作区匹配路径 | `os.homedir()` |
| `ORCA_BOT_GRAPH_PLUGIN_DIR` | 显式指定插件根目录 | 动态识别 `orca-plugin.json` |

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
