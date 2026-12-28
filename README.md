# Bot 任务图谱 (`bot-task-graph`)

纯本地只读的 Orca 插件，以 **左下角状态栏「Bot 图谱」作为唯一可见入口**，单击或按 `Mod+Shift+B` 一键直达 **原生全屏 `.botgraph` 三栏交互画布**，实时可视化本机 Orca 多 Bot 任务进展链与多 Agent 唤醒图谱。

## 核心能力

- **纯本地只读采集（零外部网络请求）**：
  - 扫描 `~/.orca/bots/*/bot.json` 识别全部本地 Bot
  - 只读查询 `bot-items.sqlite`、`orchestration.db`、`bot-work.sqlite`、`agent-session-domain.db`（轻量元数据与 Subagent 行，不扫描大体积 BLOB）
  - 优先使用 Node 内置 `node:sqlite` 只读模式，自动无缝回退 `/usr/bin/sqlite3 -readonly -json`
- **极简入口设计**：
  - **左下角状态栏唯一可见入口**（`alignment: "left"`）：常驻展示 `Bot 图谱` 及实时进行中 / 待拍板数量，单击直接打开并切换至原生全屏画布
  - **命令面板 & 全局快捷键**：`Mod+Shift+B`（`bot-task-graph.openFullGraph`）打开全屏图谱、`bot-task-graph.refresh` 刷新数据
  - **零代码仓污染锚点**：优先使用用户家目录工作区 `~`（写入 `~/.orca/bot-task-graph/Bot 任务图谱.botgraph`），不依赖任何特定业务项目；未找到 `~` 时自动回退至插件目录（通过 `orca-plugin.json` 或动态路径自动识别）或其他非 git / 现有工作区
- **任务进展 + 唤醒子节点合一 DAG**：
  - 层次流向：`Bot → 任务单 / 活跃会话 → 建单 / Worker / 待拍板 / 等待 / 关联 MR / 完成`
  - 冗余评论自动归并，脉冲高亮当前执行节点、醒目琥珀色突出 `待拍板` 节点
  - 分叉连线清晰标识 `追派 / 返工`、`子 Worker`、`Subagent` 与 `跨 Bot 转交 / 问询`
- **三栏指挥舱交互**：
  - 顶栏 4 档时间过滤（默认 `活跃 + 24h`）、实时搜索、跨 Bot 连线开关、缩放与一键适配全图
  - 左栏可折叠 Bot / 任务导航，点击平滑聚焦子树
  - 悬浮任意节点自动高亮上游祖先与下游唤醒链路
  - 右侧详情抽屉按需滑出，支持只读安全跳转：`跳转到工作区`、`聚焦终端`、`浏览器打开 MR/链接`

## 最小权限清单

- `execution`: `trusted-worker`
- `capabilities`:
  - `workspace:read`：读取工作区列表与上下文以关联 Bot 工作区、监听工作区变化刷新图谱并选择安全锚点
  - `workspace:write`：仅用于 `editor.open` 打开全屏 `.botgraph` 画布、`workspace.open` 切换至图谱/目标工作区、`terminal.focus` 聚焦终端
  - `agent:read`：订阅 `agent.status.changed` 实现图谱自动刷新
  - `notifications:show`：当状态栏/快捷键打开图谱失败时弹出明确错误通知（不静默吞错）
  - `storage:own`：持久化插件偏好配置

## 本地安装

克隆本仓库后，使用 Orca CLI 从本地目录安装并按提示完成权限审批：

```sh
git clone git@github.com:KoJun233/orca-bot-task-graph.git
cd orca-bot-task-graph
orca plugin install . --json
```

安装并启用后，重启或刷新 Orca 桌面端即可在左下角状态栏看到 **「Bot 图谱」** 入口，也可通过快捷键 `Mod+Shift+B` 直接打开。

## 环境变量与默认路径

默认情况下，插件按 macOS 标准路径只读访问本机 Orca 数据目录（`~/Library/Application Support/orca`）与 Bot 目录（`~/.orca/bots`）。如需自定义路径或跨环境调试，可通过以下环境变量覆盖：

| 环境变量 | 作用 | 默认值 |
| --- | --- | --- |
| `ORCA_BOT_GRAPH_BOTS_DIR` | 本地 Bot 配置根目录 | `~/.orca/bots` |
| `ORCA_BOT_GRAPH_DATA_DIR` | Orca SQLite 数据目录 | `~/Library/Application Support/orca` |
| `ORCA_BOT_GRAPH_HOME_DIR` | 家目录工作区匹配路径 | `os.homedir()` |
| `ORCA_BOT_GRAPH_PLUGIN_DIR` | 显式指定插件源码锚点目录 | 动态推导插件目录 / 识别 `orca-plugin.json` |

## 本地开发与校验

由于 `.orca/` 目录不会被提交到 Git，首次克隆仓库后请**先执行 `orca plugin types . --json`** 生成 `.orca/types/` 类型声明（`tsconfig.json` 依赖 `./.orca/types/tsconfig.json`），再运行校验与测试：

```sh
orca plugin types . --json
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
