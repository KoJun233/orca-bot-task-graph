<div align="center">

<img src="./media/icon.png" alt="Bot Task Graph icon" width="72" height="72" style="border-radius: 16px;" />

# Bot Task Graph

**100% local, read-only full-canvas 3-column Bot task topology & multi-agent orchestration graph for Orca.**

[![Orca Plugin Store](https://img.shields.io/badge/Orca-Plugin%20Store-0284c7?style=flat-square)](https://github.com/KoJun233/orca-bot-task-graph)
[![Version](https://img.shields.io/badge/Version-1.0.0-2563eb?style=flat-square)](https://github.com/KoJun233/orca-bot-task-graph/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-059669?style=flat-square)](./LICENSE)
[![100% Local](https://img.shields.io/badge/Privacy-100%25%20Local-7c3aed?style=flat-square)](#permissions--privacy)

**English** | [简体中文](./README.zh-CN.md)

</div>

<p align="center">
  <img src="./media/cover.webp" alt="Bot Task Graph Cover" width="100%" />
</p>

## Key Features

- **100% Local & Read-Only Collection**: Scans `~/.orca/bots/*/bot.json` and queries local Orca SQLite databases (`bot-items.sqlite`, `orchestration.db`, `bot-work.sqlite`, and lightweight metadata/Subagent rows from `agent-session-domain.db`) using Node's built-in `node:sqlite` read-only mode with automatic fallback to `/usr/bin/sqlite3 -readonly -json`.
- **Single Minimalist Entry Point & Zero Repo Pollution**: Lives quietly in the bottom-left status bar (`Bot 图谱`) with live running and pending-decision counts, paired with `⌘⇧B` / `Ctrl+Shift+B`. Anchors its `.botgraph` canvas under `~/.orca/bot-task-graph/` so your project repositories stay spotless.
- **Full-Canvas 3-Column Horizontal Tree Topology**: Displays every local Bot in the leftmost column (active Bots prioritized, idle Bots softly grouped below), tasks in column 2, and in-place expandable execution chains to the right — supporting **simultaneous multi-chain expansion** for side-by-side comparison.
- **Grouped Vertical Multi-Step Workers & Compact Q&A Pills**: Automatically merges consecutive follow-up rounds of the same physical Worker into a single vertical container, punctuated by compact Q&A decision pills with hover overview cards and a slide-over full detail drawer.
- **Cross-Bot Collaboration Outer Corridor**: Renders authentic cross-Bot `Handoff`, `Sync-back`, and `Question` arcs in a dedicated left outer corridor with pill badges so collaboration lines never cut across task cards.
- **Multi-Facet Composite Filtering & Enhanced Search**: Combines 6 time presets (`Active + 24h`, `Active Only`, `Today`, `7d`, `30d`, `All`), a multi-dimensional AND filter popover (status, specific Bots, `Has MR/PR`, `Has Cross-Bot`, `Has Q&A`, and `Hide Idle Bots` with live hit counts), and instant multi-token search across Bots, `#number`, titles, Workers, Q&A transcripts, and PR/MR links.
- **Built-in `?` Terminology Tooltips & Active Lineage Glow**: Body-mounted zero-clipping tooltips explain every graph concept (`Worker`, `Q&A`, `Follow-up`, `Retry`, `Sub-worker`, `Subagent`, `Handoff`, `Sync-back`, `Question`, `Blocker`, `MR/PR Output`), while hovering or selecting any node illuminates its entire Bot-to-output lineage.

## Screenshots

| Light Theme | Dark Theme |
| :---: | :---: |
| ![Full-canvas 3-column Bot topology (Light)](./media/screenshot-overview-light.png)<br /><sub><b>Full-canvas 3-column Bot topology</b> — all Bots, left-corridor cross-bot arcs, grouped Worker steps & PR output</sub> | ![In-place multi-chain expansion (Dark)](./media/screenshot-multi-dark.png)<br /><sub><b>In-place multi-chain expansion</b> — multiple tasks expanded side by side with vertical Worker containers & Q&A pills</sub> |
| ![Multi-facet composite filter popover (Light)](./media/screenshot-filter-light.png)<br /><sub><b>Multi-facet composite filter popover</b> — status, Bot, feature AND filters, hide-idle toggle & live hit counts</sub> | ![Lineage focus & slide-over Q&A detail inspector (Dark)](./media/screenshot-detail-dark.png)<br /><sub><b>Lineage focus & detail inspector</b> — highlighted Bot-to-PR path alongside full Q&A transcript & timeline</sub> |

## Installation

### 1. Orca Plugin Store (Recommended)

1. Open **Orca** and navigate to **Settings → Plugins**.
2. Search for **`Bot Task Graph`**.
3. Click **Install** and review the 5 local permissions below.

### 2. Orca CLI

Install directly from GitHub via the Orca CLI:

```sh
orca plugin install https://github.com/KoJun233/orca-bot-task-graph.git
```

## Usage & Shortcuts

| Trigger | Action | Details |
| --- | --- | --- |
| **Bottom-left Status Bar** (`Bot 图谱`) | Open Full-Canvas Graph | Single visible UI entry point showing live active / pending-decision counts |
| **`⌘⇧B`** (macOS) / **`Ctrl+Shift+B`** (Win/Linux) | `bot-task-graph.openFullGraph` | Open or jump directly to the full-canvas Bot Task Graph |
| **Command Palette** | `bot-task-graph.refresh` | Force-refresh local Bot and orchestration snapshots |

**Canvas Controls**: Drag to pan · Scroll to zoom · Click any task card to expand its execution chain in place · Click any Bot, Worker step, Q&A pill, or PR card to open the slide-over detail drawer · Double-click empty canvas to fit the full graph · Press `Esc` to close popovers or the drawer.

## Permissions & Privacy

> **Privacy Guarantee**: Bot Task Graph runs **100% locally** inside your Orca instance. It makes **zero outbound network requests**, uploads **zero data**, and collects **zero telemetry or analytics**.

Execution profile: `trusted-worker` (`engines.orca >= 1.4.300`)

| Capability | Exact Purpose |
| --- | --- |
| `workspace:read` | Read workspace metadata to associate Bots with workspaces, subscribe to workspace changes for graph refreshes, and pick a safe anchor location (`~`). |
| `workspace:write` | Strictly used for `editor.open` (opening the `.botgraph` full-canvas view), `workspace.open` (jumping to a Bot's workspace on click), and `terminal.focus` (focusing a Worker terminal on click). Never modifies your source code. |
| `agent:read` | Subscribe to `agent.status.changed` events to refresh live Bot & Worker status automatically. |
| `notifications:show` | Surface clear error notifications if opening the graph fails (never fails silently). |
| `storage:own` | Persist lightweight plugin UI preferences (such as cross-bot line visibility and filter state) inside the plugin's isolated storage. |

## Environment Variables & Default Paths

By default, the plugin reads local macOS Orca directories in read-only mode. You can override paths for custom setups or local testing:

| Environment Variable | Purpose | Default |
| --- | --- | --- |
| `ORCA_BOT_GRAPH_BOTS_DIR` | Local Bot configuration directory | `~/.orca/bots` |
| `ORCA_BOT_GRAPH_DATA_DIR` | Orca SQLite data directory | `~/Library/Application Support/orca` |
| `ORCA_BOT_GRAPH_HOME_DIR` | Home directory workspace matcher | `os.homedir()` |
| `ORCA_BOT_GRAPH_PLUGIN_DIR` | Explicit plugin root override | Auto-resolved via `orca-plugin.json` |

## Development & License

Because `.orca/` is excluded from Git, generate Orca plugin TypeScript definitions first after cloning, then run the full official validation suite:

```sh
git clone https://github.com/KoJun233/orca-bot-task-graph.git
cd orca-bot-task-graph
orca plugin types . --json
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```

Released under the [MIT License](./LICENSE) © 2026 [KoJun233](https://github.com/KoJun233).
