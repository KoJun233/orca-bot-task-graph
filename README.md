# Bot 任务图谱 (`bot-task-graph`)

纯本地只读的 Orca 插件，以 **左下角状态栏「Bot 图谱」作为唯一可见入口**，单击或按 `Mod+Shift+B` 一键直达 **100% 全画布三级横向树状图谱**（最左列所有 Bot → 第 2 列各 Bot 任务 → 第 3 列及右侧 Worker 大框、紧凑问答按钮与 MR / 卡点），清爽可视化本机 Orca 多 Bot 任务进展、跨 Bot 协作与多 Agent 唤醒关系。

## 核心能力

- **纯本地只读采集（零外部网络请求）**：
  - 扫描 `~/.orca/bots/*/bot.json` 识别全部本地 Bot
  - 只读查询 `bot-items.sqlite`、`orchestration.db`、`bot-work.sqlite`、`agent-session-domain.db`（轻量元数据与 Subagent 行，不扫描大体积 BLOB）
  - 优先使用 Node 内置 `node:sqlite` 只读模式，自动无缝回退 `/usr/bin/sqlite3 -readonly -json`
- **极简入口与零仓污染锚点**：
  - **左下角状态栏唯一可见入口**（`alignment: "left"`）：常驻展示 `Bot 图谱` 及实时进行中 / 待拍板数量，单击直接打开并切换至原生全屏 2D 画布
  - **命令面板 & 全局快捷键**：`Mod+Shift+B`（`bot-task-graph.openFullGraph`）打开全屏图谱、`bot-task-graph.refresh` 刷新数据
  - **安全锚点**：优先使用用户家目录工作区 `~`（写入 `~/.orca/bot-task-graph/Bot 任务图谱.botgraph`），不污染任何业务代码仓
- **100% 全画布三级横向树状图谱**：
  - **无边栏统一单行顶栏与多维复合筛选**：左侧展示图标、标题与实时活跃/命中统计胶囊；中部集成 6 档时间快切（默认 `活跃+24h` | `仅活跃` | `今天` | `近7天` | `近30天` | `全部`）、带计数角标的「筛选」复合弹窗（支持按任务状态、指定 Bot、特征快筛 `含 MR/PR 产出` / `含跨 Bot 协作` / `含问答拍板` 组合 AND 过滤、`隐藏空闲 Bot` 开关、实时命中统计与一键重置）以及带一键清除 `×` 的增强搜索（支持搜 Bot / `#号` / 标题 / Worker / 问答内容 / MR 链接）；右侧提供缩放、适配全图、精简「显示设置」弹窗与手动刷新
  - **最左列所有 Bot → 任务列 → 多任务同时展开链路**：最左列纵向呈现全部本机 Bot（活跃 Bot 置顶 → 有任务 Bot 次之 → 空闲 Bot 柔和淡化排底，支持通过筛选面板一键隐藏空闲 Bot），可按 Bot 折叠/展开第 2 列任务；首次进入默认聚焦展开 1 条最高优先级任务，切换筛选条件导致当前展开项离开视野时自动展开结果集最高优任务并居中适配；点击任意任务卡片即可**原地丝滑展开并支持多条任务同时展开对比**
  - **同 Worker 框内竖排 + 紧凑问答胶囊 + 跨 Bot 左侧外廊**：固定采用最佳实践渲染形态——同一物理 Worker 的多轮续派自动归并进 **1 个 Worker 大框内从上往下竖排渲染**，主干单行横向展开不折行，两轮之间的决策问答以**紧凑胶囊按钮**穿插其中（悬浮弹出概览浮层、点击右侧滑出完整详情抽屉）；Bot 间真实跨 Bot 协作（`派发` / `回传同步` / `问询`）在最左列 Bot 的左侧外廊绘制圆角外弧虚线与胶囊标签，绝不穿过卡片
  - **精简「显示设置」弹窗**：仅保留最核心的「跨 Bot 协作线」开关（默认开启并持久化至本地）以及底部「仅保留单条展开」「全部收起链路」两个快捷控制按钮，轻量直观
  - **全量名词 `?` 悬浮解释 & 路径流光聚焦**：全局固定浮层无裁切解释 `Worker`、`问答拍板`、`派发`、`回传同步`、`追派`、`返工`、`子 Worker`、`Subagent`、`问询`、`当前卡点`、`MR 产出` 等全部术语；运行中链路带克制流光动画，悬浮或点击节点自动点亮从 Bot 到任务的完整上下游链路并按需滑出右侧覆盖式详情抽屉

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
