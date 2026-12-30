<div align="center">

<img src="./media/icon.png" alt="Bot Task Graph icon" width="72" height="72" style="border-radius: 16px;" />

# Bot Task Graph

**100% local, read-only full-canvas 3-column Bot task topology & multi-agent orchestration graph for Orca.**

[![Orca Plugin Store](https://img.shields.io/badge/Orca-Plugin%20Store-0284c7?style=flat-square)](https://github.com/KoJun233/orca-bot-task-graph)
[![Version](https://img.shields.io/badge/Version-1.1.0-2563eb?style=flat-square)](https://github.com/KoJun233/orca-bot-task-graph/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-059669?style=flat-square)](./LICENSE)
[![100% Local](https://img.shields.io/badge/Privacy-100%25%20Local-7c3aed?style=flat-square)](#permissions--privacy)

**English** | [简体中文](./README.zh-CN.md)

</div>

<p align="center">
  <img src="./media/cover.webp" alt="Bot Task Graph Cover" width="100%" />
</p>

## Key Features

- **100% Local & Read-Only Collection (macOS / Windows / Linux)**: Auto-resolves standard Orca data directories on macOS, Windows, and Linux. Scans `~/.orca/bots/*/bot.json` and queries local Orca SQLite databases (`bot-items.sqlite`, `orchestration.db`, `bot-work.sqlite`, and lightweight metadata/Subagent rows from `agent-session-domain.db`) using Node's built-in `node:sqlite` read-only mode with automatic `sqlite3` CLI fallback.
- **Automatic Bilingual UI (`zh-CN` / `en`)**: Follows `orca.locale` automatically (Chinese for `zh*` locales, English for all others) across every label, filter, tooltip, legend, and drawer field, with an unobtrusive `Auto / 中文 / EN` switcher inside Display Settings persisted via `storage:own`.
- **Single Minimalist Entry Point & Dynamic Status Bar Alerts**: Lives quietly in the bottom-left status bar (`Bot 图谱` / `Bot Graph`) with dynamic alert tones (`warning` when tasks need your decision, `accent` when Workers are running, `neutral` when idle), paired with `⌘⇧B` / `Ctrl+Shift+B`. Anchors its `.botgraph` canvas under `~/.orca/bot-task-graph/` so project repositories stay spotless.
- **Full-Canvas 3-Column Horizontal Tree Topology & Restrained Motion**: Displays every local Bot in column 1, tasks in column 2, and in-place expandable execution chains to the right with smooth FLIP expand/collapse transitions, subtle flowing signal dots on active trunks, soft amber breathing halos on pending decisions, and left-corridor cross-Bot collaboration arc spotlighting with hover summary cards — all respecting `prefers-reduced-motion: reduce`.
- **Auto Show/Hide Eagle-Eye Minimap & Keyboard Navigation**: A frosted-glass bottom-right minimap appears automatically only when graph content overflows the viewport (auto-hiding on single-screen graphs and shifting clear of the right drawer), supporting click and drag panning. Navigate effortlessly with `/`, `N` (smooth fly-to next Needs-you or Running task), `F`/`0`, and `Esc`.
- **Direct PR/MR Browser Open & One-Click Export (Zero New Permissions)**: Open verified `http://` / `https://` PR/MR links directly in your default browser from PR cards or the detail drawer (`shell.openExternal`), and export either a crisp offscreen **2× PNG** snapshot or a structured **Markdown review report** (`files.saveAs`) directly from Display Settings — with **zero outbound network requests** and **zero added permissions**.
- **Multi-Facet Composite Filtering, Grouped Workers & `?` Glossary Tooltips**: Combines 6 time presets (`Active+24h`, `Active`, `Today`, `7d`, `30d`, `All`), multi-dimensional AND filter chips, instant multi-token search, grouped multi-round Worker containers with compact Q&A pills, and body-mounted zero-clipping bilingual `?` terminology tooltips.

## Screenshots

| Light Theme | Dark Theme |
| :---: | :---: |
| ![Full English UI & 3-column Bot topology with auto Minimap (Light)](./media/screenshot-overview-light.png)<br /><sub><b>Full English UI & auto show/hide Minimap</b> — auto-follows <code>orca.locale</code> with 3-column Bot topology, grouped Worker steps, PR quick-open & bottom-right eagle-eye Minimap</sub> | ![Cross-bot arc hover spotlight & dimming (Dark)](./media/screenshot-multi-dark.png)<br /><sub><b>Cross-bot hover spotlight & dimming</b> — hovering a left-corridor Handoff arc dims unrelated nodes, highlights both collaborating Bots & tasks, and pops a summary card</sub> |
| ![Display Settings with language switcher and PNG/MD export (Light)](./media/screenshot-display-light.png)<br /><sub><b>Display Settings, language switch & 1-click export</b> — switch <code>Auto / 中文 / EN</code>, toggle cross-bot arcs, and export 2× PNG snapshots or Markdown review reports</sub> | ![PR detail drawer with browser open & drawer-aware Minimap (Dark)](./media/screenshot-detail-dark.png)<br /><sub><b>One-click browser PR open & drawer-aware Minimap</b> — open verified PR/MR links directly from the detail drawer while the Minimap shifts cleanly clear of the drawer</sub> |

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

### Global Triggers

| Trigger | Action | Details |
| --- | --- | --- |
| **Bottom-left Status Bar** (`Bot 图谱`) | Open Full-Canvas Graph | Single visible UI entry point with dynamic warning / accent / neutral tones |
| **`⌘⇧B`** (macOS) / **`Ctrl+Shift+B`** (Win/Linux) | `bot-task-graph.openFullGraph` | Open or jump directly to the full-canvas Bot Task Graph |
| **Command Palette** | `bot-task-graph.refresh` | Force-refresh local Bot and orchestration snapshots |

### Canvas Keyboard Shortcuts

*(Single-letter shortcuts automatically yield while typing inside search or text inputs.)*

| Shortcut | Action |
| --- | --- |
| **`/`** | Focus topbar search input |
| **`N`** | Smooth fly-to and highlight the next **Needs you** task (cycles **Running** tasks if none need attention) |
| **`F`** or **`0`** | Smoothly fit the full graph panorama |
| **`Esc`** | Dismiss step by step: open popovers / tooltips → blur search input → close right detail drawer |

**Pointer Controls**: Drag empty canvas or minimap to pan · Scroll to zoom · Click any task card to expand/collapse its chain in place · Hover a left-corridor cross-Bot arc to spotlight both Bots and collaboration summary · Click any Bot, Worker step, Q&A pill, or PR card to open the slide-over detail drawer · Click `Open` on a PR card or link row to launch your browser · Double-click empty canvas to fit all.

## Permissions & Privacy

> **Privacy Guarantee**: Bot Task Graph runs **100% locally** inside your Orca instance. It makes **zero outbound network requests**, uploads **zero data**, and collects **zero telemetry or analytics**. Upgrading from `v1.0.0` to `v1.1.0` requires **zero new permissions**.

Execution profile: `trusted-worker` (`engines.orca >= 1.4.300`)

| Capability | Exact Purpose |
| --- | --- |
| `workspace:read` | Read workspace metadata to associate Bots with workspaces, subscribe to workspace changes for graph refreshes, and pick a safe anchor location (`~`). |
| `workspace:write` | Strictly used for `editor.open` (opening the `.botgraph` full-canvas view), `workspace.open` (jumping to a Bot's workspace on click), and `terminal.focus` (focusing a Worker terminal on click). Never modifies your source code. |
| `agent:read` | Subscribe to `agent.status.changed` events to refresh live Bot & Worker status automatically. |
| `notifications:show` | Surface clear error notifications if opening the graph fails (never fails silently). |
| `storage:own` | Persist lightweight plugin UI preferences (such as language preference, cross-bot line visibility, and filter state) inside the plugin's isolated storage. |

## Environment Variables & Cross-Platform Default Paths

By default, the plugin detects your OS and resolves Orca's standard local directories in read-only mode. Any environment variable below overrides the platform default:

| Environment Variable | Purpose | Default by Platform |
| --- | --- | --- |
| `ORCA_BOT_GRAPH_BOTS_DIR` | Local Bot configuration directory | `~/.orca/bots` (all platforms) |
| `ORCA_BOT_GRAPH_DATA_DIR` | Orca SQLite data directory | **macOS**: `~/Library/Application Support/orca`<br />**Windows**: `%APPDATA%\orca` (fallback `~\AppData\Roaming\orca`)<br />**Linux**: `$XDG_CONFIG_HOME/orca` (fallback `~/.config/orca`) |
| `ORCA_BOT_GRAPH_HOME_DIR` | Home directory workspace matcher | `os.homedir()` |
| `ORCA_BOT_GRAPH_PLUGIN_DIR` | Explicit plugin root override | Auto-resolved via `orca-plugin.json` |

## Roadmap (v1.2.0)

Planned read-only observatory enhancements (continuing a strict read-only, privacy-first design):

- **Live Terminal Preview**: Read-only tail preview of active Worker terminal output right inside the detail drawer.
- **Automation & Reminder Nodes**: Visualize scheduled Orca automations and recurring Bot triggers alongside live task chains.
- **Token & Latency Bottlenecks**: Highlight high-token Subagents and slow Worker stages to surface orchestration bottlenecks at a glance.
- **Parallel Timeline View**: Optional horizontal Gantt-style time axis to inspect concurrent Bot and Worker execution windows.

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
