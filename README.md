# Bot 任务图谱 (`bot-task-graph`)

纯本地只读的 Orca 插件，以 **左下角状态栏「Bot 图谱」作为唯一可见入口**，单击或按 `Mod+Shift+B` 一键直达 **原生全屏 `.botgraph` 交互画布**，通过 **L1 全局总览卡片墙 + L2 单任务实干节点树** 两级下钻，清爽可视化本机 Orca 多 Bot 任务进展与多 Agent 唤醒关系。

## 核心能力

- **纯本地只读采集（零外部网络请求）**：
  - 扫描 `~/.orca/bots/*/bot.json` 识别全部本地 Bot
  - 只读查询 `bot-items.sqlite`、`orchestration.db`、`bot-work.sqlite`、`agent-session-domain.db`（轻量元数据与 Subagent 行，不扫描大体积 BLOB）
  - 优先使用 Node 内置 `node:sqlite` 只读模式，自动无缝回退 `/usr/bin/sqlite3 -readonly -json`
- **极简入口与零仓污染锚点**：
  - **左下角状态栏唯一可见入口**（`alignment: "left"`）：常驻展示 `Bot 图谱` 及实时进行中 / 待拍板数量，单击直接打开并切换至原生全屏画布
  - **命令面板 & 全局快捷键**：`Mod+Shift+B`（`bot-task-graph.openFullGraph`）打开全屏图谱、`bot-task-graph.refresh` 刷新数据
  - **安全锚点**：优先使用用户家目录工作区 `~`（写入 `~/.orca/bot-task-graph/Bot 任务图谱.botgraph`），不污染任何业务代码仓
- **L1 · 全局总览（默认入口）**：
  - 单行极简顶栏：4 档时间范围（默认 `活跃 + 24h` | `仅活跃` | `近 7 天` | `全部历史`）+ 实时搜索（支持 Bot / `#任务号` / 标题 / Worker）
  - 顶部可折叠 **Bot 协作拓扑条**：横向 SVG 清晰呈现存在跨 Bot 派发 / 问询的 Bot 关系与次数，点击高亮关联任务或一键钻入
  - 自适应 **活跃 Bot 分区任务卡墙**：按活跃优先排序，每张任务卡聚焦 3 项核心信息（状态与时间、14px 清晰标题、当前步骤与唤醒子节点角标），底栏自动折叠空闲 Bot
- **L2 · 单任务实干节点与子节点树（点击任务平滑钻入）**：
  - 自动全宽呈现、默认 **100% 舒适可读比例**，顶部面包屑支持当前范围任务秒切，并内置紧凑生命周期进度条
  - **实干节点优先去噪**：仅绘制 5 类高价值节点（任务根卡、Worker 执行阶段链、当前阻塞卡点、MR/PR 产出、以及从父节点正下方清晰分叉的追派/返工/子 Worker/Subagent/跨 Bot 唤醒节点）；建单、历史已解决拍板/等待与 Done 归档浓缩至顶栏进度条与右侧抽屉完整时间线
  - 悬浮任意节点自动高亮上下游链路并柔化其余节点；点击节点滑出右侧详情抽屉，提供只读安全跳转（`跳转到工作区`、`聚焦终端`、`打开 MR`、`查看对方任务图谱`）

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

安装并启用后，即可在左下角状态栏看到 **「Bot 图谱」** 入口，也可通过快捷键 `Mod+Shift+B` 直接打开。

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
