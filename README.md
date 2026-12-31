<div align="center">

<img src="./media/icon.png" alt="Bot Task Graph icon" width="72" height="72" style="border-radius: 16px;" />

# Bot Task Graph

**100% local, zero-network, zero-telemetry full-canvas 3-column Bot task topology for Orca — with inline Needs-you decisions via the official CLI to wake Bots.**

[![Orca Plugin Store](https://img.shields.io/badge/Orca-Plugin%20Store-0284c7?style=flat-square)](https://github.com/KoJun233/orca-bot-task-graph)
[![Version](https://img.shields.io/badge/Version-1.3.0-2563eb?style=flat-square)](https://github.com/KoJun233/orca-bot-task-graph/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-059669?style=flat-square)](./LICENSE)
[![100% Local](https://img.shields.io/badge/Privacy-100%25%20Local-7c3aed?style=flat-square)](#permissions--privacy)

**English** | [简体中文](./README.zh-CN.md)

</div>

<p align="center">
  <img src="./media/cover.webp" alt="Bot Task Graph Cover" width="100%" />
</p>

## Key Features

- **Streamlined Resizable Right Drawer & In-Place Step Drill-Down (New in v1.3.0)**: Replaces repetitive KV box grids with a high-density 1–2 line Meta Ribbon (`tabular-nums`), handing 75%+ of the first screen directly to core content across all 5 node types — Worker Containers open straight to a filterable (`All` / `Q&A` / `Events`) accordion timeline with in-place step drill-down and a `← Back to Worker` breadcrumb; Needs-you and Snoozed task cards pin Quick Decision / Snooze banners at the very top; PR/MR nodes render structured open-and-copy cards; low-frequency IDs (`Dispatch ID`, `Session ID`, `Item UID`, `Workspace Path`, `Bot ID`) fold neatly at the bottom with 1-click Copy (`Copied ✓`). Supports smooth left-edge drag resizing (`330px–620px`, persisted), 1-click `Standard (400px) / Wide (540px)` switching, and smart layered `Esc` dismissal.
- **Filter-Synced Cross-Bot Arcs, Pure-Idle Bot Hiding & Canvas Polish (New in v1.3.0)**: Left-corridor cross-Bot arcs, `×N` counts, reply status, and hover record lists dynamically re-aggregate strictly from the currently visible filtered task set. Display Settings now includes a persisted **`Hide idle bots`** switch following the **"Linked ≠ Idle"** rule — hiding only truly isolated Bots with zero visible tasks and zero visible cross-Bot arcs while keeping linked collaboration peers visible (`Linked`). Also fixes narrow Worker Container header overflow and upgrades the bottom-right Minimap to a compact, click-to-collapse pill that shifts smoothly clear of the resizable drawer.
- **100% Local, Zero-Network & Zero-Telemetry (macOS / Windows / Linux)**: Auto-resolves standard Orca data directories on macOS, Windows, and Linux. Reads `~/.orca/bots/*/bot.json` and local Orca SQLite databases (`bot-items.sqlite`, `orchestration.db`, `bot-work.sqlite`, and lightweight metadata/Subagent rows from `agent-session-domain.db`) via Node's built-in `node:sqlite` read-only mode (with automatic `sqlite3` CLI fallback) — and lets you send inline **Needs-you** decisions directly to your local Bots through the official `orca` CLI with **zero outbound network requests** and **zero telemetry**.
- **Inline "Needs you" Quick Decision & Instant Bot Wake-Up (New in v1.2.0)**: Click any pending **Needs you** task card, tail blocker capsule, or unanswered Q&A node to open the right detail drawer with a **Quick Decision** panel at the top — showing the full question, collapsible context, candidate option buttons (`Recommended` badges + single/multi-select), a custom reply / note box, and **Send Decision & Wake Bot** (executed safely via `execFile` argument arrays using `orca orchestration send` / `gate-resolve`, never shell interpolation), with instant green feedback and automatic graph refresh.
- **Snoozed "Needs you" Visibility & Early Decision Support (New in v1.2.1)**: Reads `items.snoozed_until` (with automatic schema fallback for older Orca databases) and `item_events.kind = 'snoozed'` so snoozed Needs-you tasks are always preserved in default `Active+24h` and `Active` views even when their last activity is older than 24h. Snoozed items are visually separated from urgent pulsing Needs-you cards with a dedicated custom SVG reminder icon, exact reminder timestamp (`Snoozed · YYYY-MM-DD HH:mm`), hover countdown, separate topbar/Bot stats & filter chip, a calm right-drawer reminder banner (keeping inline Quick Decision ready for early approval), and full Markdown / 2× PNG export support.
- **Zero-Flash Left-Sidebar Focus Mode & Clean Display Controls (Updated in v1.2.1)**: Keeps your current Orca sidebar layout untouched with **zero flash** on open by default, while offering an optional **`Collapse left sidebar on open`** toggle (single left-sidebar toggle only, zero speculative probe-and-revert, never touches the right sidebar) plus **`Z`** focus mode. Display Settings also let you toggle **`Inline glossary hints (?)`** (default off for a spotless canvas while keeping hover previews and drawer details) and **`Bottom legend`** (default collapsed to a compact bottom-left `Legend` pill with one-click expand/collapse).
- **Deduplicated Cross-Bot Topology & Accurate Remote Host Detection (Updated in v1.2.1)**: Cross-Bot handoffs, sync-backs, and questions stay summarized cleanly in the left corridor, task card badges, and right detail drawer without repeating dashed child cards underneath expanded items (while preserving same-Bot `Cross-chat` branches). Strictly parses `host_scope` JSON so local Workers never show false remote host badges.
- **Smart Folding for Long Multi-Round Workers & Narrow Topbar Polish (New in v1.2.0)**: Grouped Workers with more than 4 rounds automatically fold intermediate steps into a clean capsule keeping `#1`, a `⋯ Show N hidden steps (M Q&A) ⋯` pill, and the last 2 steps — always protecting live (`Running`) steps and pending (`Needs you`) Q&A checkpoints, auto-expanding & highlighting on topbar search hits, keeping outgoing Subagent/Handoff edges cleanly anchored to the fold pill, and offering a compact header `Collapse` toggle after expanding. Topbar spacing is tuned for narrower `1024px–1360px` windows.
- **Multi-Worker Session Precision Expression (New in v1.2.0)**: Built strictly on **"one session = one Worker"**, automatically classifying each task's top-level Worker sessions into 4 accurate collaboration patterns: **Single-session follow-ups** (explicitly labeled `1 session · N steps` with short session ID hover), **Serial relay chains** (`Item → [W1] → Review [W2] → Release [W3] → PR` laid out horizontally with independent folding per Worker), **Ping-pong handoffs** (`W1 ↔ Review W2` merged chronologically with step-level Worker icons, `New` / `Review · New` switch tags, left transition stripes, and hover identity Tooltips with linked same-Worker step highlighting), and **Parallel Workers** (`W1 ∥ W2`). Nested Sub-workers stay strictly separate, and both **2× PNG** and **Markdown review** exports carry full Worker tags.
- **Full Agent Interaction Visibility & Precision Custom SVG Icon System (New in v1.2.0)**: Surfaces **mid-run injected messages** (`+1 msg` indigo hoverable badge + drawer section), **Worker-to-Bot internal asks** (Teal `Ask ✓` / `Asking Bot` cleanly separated by shape, color, and label from Amber Owner `Decided ✓`), **escalation alerts & recovery badges** (`Recovered` / `Escalated` + retry loop markers), **Automation & PR-Watch wake nodes** for waiting tasks, **Orchestration Decision Gates** (`Gate`), **Remote Worker host badges**, **Cross-Bot reply status** (`✓` / pulsing pending) and **same-Bot cross-chat** branches — plus strict chronological **Home Chat Subagent attribution** eliminating cross-task leakage. All generic dots and emoji are replaced by a unified **33-icon custom 16×16 precision SVG system** shared across canvas, legend, and 2× PNG export.
- **768 KiB Hard IPC Budget & On-Demand Detail Hydration (New in v1.2.0)**: Server-side range filtering (`graph.getSnapshot({ range })`), bounded preview payloads, and a mathematically enforced **≤ 768 KiB** response cap prevent Orca's 1 MiB RPC bridge limit even across 250+ multi-round historical tasks — while `graph.getNodeDetail` seamlessly hydrates full untruncated descriptions, mid-run messages, Q&A transcripts, and escalations on demand when opening the detail drawer.
- **Figma-Style Trackpad Pan & Pinch-Zoom Navigation (New in v1.2.0)**: Two-finger trackpad swipes smoothly pan the canvas in all directions (Shift + wheel pans horizontally for mice), while two-finger pinch (`ctrlKey`) or `⌘/Ctrl + wheel` zooms smoothly around the cursor without ever hijacking scrolling inside drawers or popovers.
- **Automatic Bilingual UI (`zh-CN` / `en`)**: Follows `orca.locale` automatically (Chinese for `zh*` locales, English for all others) across every label, filter, tooltip, legend, Quick Decision panel, and drawer field, with an unobtrusive `Auto / 中文 / EN` switcher inside Display Settings persisted via `storage:own`.
- **Single Minimalist Entry Point & Dynamic Status Bar Alerts**: Lives quietly in the bottom-left status bar (`Bot 图谱` / `Bot Graph`) with dynamic alert tones (`warning` when tasks need your decision, `accent` when Workers are running, `neutral` when idle), paired with `⌘⇧B` / `Ctrl+Shift+B`. Anchors its `.botgraph` canvas under `~/.orca/bot-task-graph/` so project repositories stay spotless.
- **Full-Canvas 3-Column Horizontal Tree Topology, Auto Minimap & 1-Click Export**: Displays every local Bot in column 1, tasks in column 2, and in-place expandable execution chains to the right with FLIP transitions, cross-Bot left-corridor spotlighting, an auto show/hide bottom-right minimap, direct PR/MR browser open (`shell.openExternal`), and 1-click **2× PNG** / **Markdown review** export (`files.saveAs`) — all with **zero added permissions**.

## Screenshots

<p align="center">
  <img src="./media/screenshot-worker-drawer-light.png" alt="Redesigned v1.3.0 Worker Container drawer with compact Meta Ribbon, filterable accordion execution timeline, in-place step drill-down, non-overlapping Worker header, and drawer-avoiding Minimap (Light)" width="100%" />
  <br />
  <sub><b>Streamlined Worker Container Drawer & Drawer-Aware Minimap (Light · v1.3.0)</b> — replaces redundant KV boxes with a compact <code>tabular-nums</code> Meta Ribbon, hands 75%+ of the first screen to a filterable (<code>All / Q&amp;A / Events</code>) accordion timeline with in-place drill-down, fixes narrow Worker header overflow, and shifts the compact Minimap smoothly clear of the drawer</sub>
</p>

| Light Theme | Dark Theme |
| :---: | :---: |
| ![Snoozed Needs-you drawer, filter-synced cross-Bot count, Hide idle bots retaining linked peer Bot, and collapsed Minimap pill (Light)](./media/screenshot-snoozed-filtered-light.png)<br /><sub><b>Snoozed Quick Decision, Filter-Synced Cross-Bot Arcs &amp; Pure-Idle Hiding</b> — pins the Snooze reminder banner and Inline Quick Decision card at the top, dynamically recomputes cross-Bot counts strictly from filtered tasks (<code>×2</code>), retains linked peer Bots while hiding isolated idle Bots, and collapses the Minimap into a sleek corner pill</sub> | ![Wide-view 540px dark drawer drilled down into a Worker step with Back to Worker breadcrumb, Mid-run Messages, Worker Asks, Dispatch Prompt & Output, and expanded Technical Details with copy buttons (Dark)](./media/screenshot-detail-dark.png)<br /><sub><b>Wide-View In-Place Step Drill-Down &amp; Copyable Tech IDs (Dark · 540px)</b> — drills straight from a Worker timeline into full Mid-run Messages, Worker Asks, Dispatch Prompt, Execution Output, and collapsible bottom Technical Details with 1-click Copy while keeping a <code>← Back to Worker</code> breadcrumb</sub> |
| ![Full English UI with 32 custom semantic SVG icons, serial W1 to Remote W2 Review chain, Automation wake node, and Display Settings (Light)](./media/screenshot-overview-light.png)<br /><sub><b>Full English UI, 32 Custom Semantic SVG Icons &amp; Display Settings</b> — auto-follows <code>orca.locale</code>, showcasing custom vector status/role silhouettes, serial <code>W1 → W2 Review (Remote)</code>, Automation wake node, and Display Settings</sub> | ![Serial W1 to W2 to W3 relay chain, Automation wake node, cross-Bot reply status & Cross-chat (Light)](./media/screenshot-serial-light.png)<br /><sub><b>Serial Worker Relay, Automation Wake &amp; Cross-Bot Status</b> — horizontal <code>W1 → W2 Review → W3 Release → PR</code> chain, scheduled Automation wake node for waiting tasks, answered/pending cross-Bot arcs, and same-Bot <code>Cross-chat</code> card</sub> |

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
| **`Z`** | Toggle **focus mode** — single zero-flash toggle of Orca's left sidebar |
| **`Esc`** | Dismiss step by step: open popovers / tooltips → blur focused search or Quick Decision inputs → close right detail drawer |

**Pointer & Trackpad Controls**: Two-finger swipe or drag empty canvas / minimap to pan (Shift + wheel pans horizontally) · Two-finger pinch or `⌘/Ctrl + wheel` to zoom smoothly around cursor · Click any task card to expand/collapse its chain in place · Drag the right drawer's left edge (`330px–620px`) or toggle wide view (`400px / 540px`) · Click the minimap header bar to collapse/expand it · Hover a step's Worker badge or legend chip to inspect its session ID & highlight all same-Worker steps · Hover a left-corridor cross-Bot arc to spotlight both Bots and filtered collaboration records · Click any Bot, Worker step, Q&A pill, or PR card to open the slide-over detail drawer · Click `Open` on a PR card or link row to launch your browser · Double-click empty canvas to fit all.

## Permissions & Privacy

> **Privacy Guarantee**: Bot Task Graph runs **100% locally** inside your Orca instance. It makes **zero outbound network requests**, uploads **zero data**, and collects **zero telemetry or analytics**. Inline Quick Decisions communicate strictly with your local Orca host via the official `orca` CLI (`execFile`, zero shell interpolation). Upgrading from `v1.0.0` → `v1.1.0` → `v1.2.0` → `v1.2.1` → `v1.3.0` requires **zero new permissions**.

Execution profile: `trusted-worker` (`engines.orca >= 1.4.300`)

| Capability | Exact Purpose |
| --- | --- |
| `workspace:read` | Read workspace metadata to associate Bots with workspaces, subscribe to workspace changes for graph refreshes, and pick a safe anchor location (`~`). |
| `workspace:write` | Strictly used for `editor.open` (opening the `.botgraph` full-canvas view), `workspace.open` (jumping to a Bot's workspace on click), `terminal.focus` (focusing a Worker terminal on click), and `commands.run` (`sidebar.left.toggle` for optional left-sidebar collapse on open & `Z` focus mode). Never modifies your source code. |
| `agent:read` | Subscribe to `agent.status.changed` events to refresh live Bot & Worker status automatically. |
| `notifications:show` | Surface clear error notifications if opening the graph fails (never fails silently). |
| `storage:own` | Persist lightweight plugin UI preferences (language preference, optional left-sidebar collapse, inline `?` hints, bottom legend state, cross-bot arc visibility, and filter state) inside the plugin's isolated storage. |

## Environment Variables & Cross-Platform Default Paths

By default, the plugin detects your OS and resolves Orca's standard local directories in read-only mode. Any environment variable below overrides the platform default:

| Environment Variable | Purpose | Default by Platform |
| --- | --- | --- |
| `ORCA_BOT_GRAPH_BOTS_DIR` | Local Bot configuration directory | `~/.orca/bots` (all platforms) |
| `ORCA_BOT_GRAPH_DATA_DIR` | Orca SQLite data directory | **macOS**: `~/Library/Application Support/orca`<br />**Windows**: `%APPDATA%\orca` (fallback `~\AppData\Roaming\orca`)<br />**Linux**: `$XDG_CONFIG_HOME/orca` (fallback `~/.config/orca`) |
| `ORCA_BOT_GRAPH_HOME_DIR` | Home directory workspace matcher | `os.homedir()` |
| `ORCA_BOT_GRAPH_PLUGIN_DIR` | Explicit plugin root override | Auto-resolved via `orca-plugin.json` |

## Roadmap

Planned local-first enhancements (continuing a 100% local, zero-telemetry design):

- **Live Terminal Preview**: Tail preview of active Worker terminal output right inside the detail drawer.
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
