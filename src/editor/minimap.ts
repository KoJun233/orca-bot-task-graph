import type { FitBox, UnifiedCanvasGraph } from '../layout.ts'
import type { NodeStatus } from '../protocol.ts'
import { escapeHtml } from '../shared/format.ts'

export const MINIMAP_WIDTH = 168
export const MINIMAP_HEIGHT = 96
const MINIMAP_PAD = 7

export const MINIMAP_COLLAPSED_STORAGE_KEY = 'btg.minimapCollapsed.v1'

export function loadMinimapCollapsed(
  storage?: Pick<Storage, 'getItem'> | null
): boolean {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    if (!store) return false
    const raw = store.getItem(MINIMAP_COLLAPSED_STORAGE_KEY)
    return raw === '1' || raw === 'true'
  } catch {
    return false
  }
}

export function saveMinimapCollapsed(
  collapsed: boolean,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    if (!store) return
    store.setItem(MINIMAP_COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0')
  } catch {
    // ignore storage write errors in restricted webviews
  }
}

/**
 * Computes the right-edge pixel offset of the floating minimap so it always smoothly clears
 * the resizable right detail drawer when open, without ever overlapping drawer content.
 */
export function computeMinimapRightOffset(
  drawerOpen: boolean,
  drawerWidth: number,
  baseMargin = 14
): number {
  const safeBase = Number.isFinite(baseMargin) ? Math.max(8, Math.round(baseMargin)) : 14
  if (!drawerOpen) return safeBase
  const safeWidth = Number.isFinite(drawerWidth) ? Math.max(0, Math.round(drawerWidth)) : 0
  return safeWidth + safeBase
}

export interface CameraState {
  tx: number
  ty: number
  scale: number
}

export interface ContentBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
  width: number
  height: number
}

export interface MinimapRect {
  x: number
  y: number
  width: number
  height: number
}

export interface MinimapGeometry {
  content: ContentBounds
  mapWidth: number
  mapHeight: number
  mapScale: number
  offsetX: number
  offsetY: number
  viewportRect: MinimapRect
  overflows: boolean
}

export function computeBoxesBounds(boxes: readonly FitBox[]): ContentBounds | null {
  if (boxes.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const b of boxes) {
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.width)
    maxY = Math.max(maxY, b.y + b.height)
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY)
  }
}

/**
 * Returns true strictly when actual graph content overflows the visible viewport
 * (accounting for an optional right-side inspector drawer inset).
 * When the entire graph fits cleanly within a single screen, returns false so the
 * minimap auto-hides and frees up canvas space.
 */
export function shouldShowMinimap(
  content: ContentBounds | null,
  viewportWidth: number,
  viewportHeight: number,
  camera: CameraState,
  options?: { drawerInset?: number; tolerancePx?: number }
): boolean {
  if (!content || viewportWidth <= 0 || viewportHeight <= 0 || camera.scale <= 0) {
    return false
  }
  const drawerInset = options?.drawerInset ?? 0
  const tol = options?.tolerancePx ?? 14
  const visibleW = Math.max(160, viewportWidth - drawerInset)
  const visibleH = Math.max(120, viewportHeight)

  const screenMinX = camera.tx + content.minX * camera.scale
  const screenMaxX = camera.tx + content.maxX * camera.scale
  const screenMinY = camera.ty + content.minY * camera.scale
  const screenMaxY = camera.ty + content.maxY * camera.scale

  return (
    screenMinX < -tol ||
    screenMaxX > visibleW + tol ||
    screenMinY < -tol ||
    screenMaxY > visibleH + tol
  )
}

export function computeMinimapGeometry(
  boxes: readonly FitBox[],
  viewportWidth: number,
  viewportHeight: number,
  camera: CameraState,
  options?: {
    mapWidth?: number
    mapHeight?: number
    drawerInset?: number
    tolerancePx?: number
  }
): MinimapGeometry | null {
  const content = computeBoxesBounds(boxes)
  if (!content || viewportWidth <= 0 || viewportHeight <= 0 || camera.scale <= 0) {
    return null
  }
  const mapWidth = options?.mapWidth ?? MINIMAP_WIDTH
  const mapHeight = options?.mapHeight ?? MINIMAP_HEIGHT
  const drawerInset = options?.drawerInset ?? 0
  const visibleW = Math.max(160, viewportWidth - drawerInset)
  const visibleH = Math.max(120, viewportHeight)

  const worldVpLeft = -camera.tx / camera.scale
  const worldVpTop = -camera.ty / camera.scale
  const worldVpW = visibleW / camera.scale
  const worldVpH = visibleH / camera.scale

  // Expand projection slightly with a subtle margin around content so nodes never clip edges
  const padWorld = 36
  const projMinX = content.minX - padWorld
  const projMinY = content.minY - padWorld
  const projW = Math.max(160, content.width + padWorld * 2)
  const projH = Math.max(120, content.height + padWorld * 2)

  const innerW = Math.max(20, mapWidth - MINIMAP_PAD * 2)
  const innerH = Math.max(20, mapHeight - MINIMAP_PAD * 2)
  const mapScale = Math.min(innerW / projW, innerH / projH)
  const drawnW = projW * mapScale
  const drawnH = projH * mapScale
  const offsetX = MINIMAP_PAD + (innerW - drawnW) / 2 - projMinX * mapScale
  const offsetY = MINIMAP_PAD + (innerH - drawnH) / 2 - projMinY * mapScale

  const rawVpX = offsetX + worldVpLeft * mapScale
  const rawVpY = offsetY + worldVpTop * mapScale
  const rawVpW = worldVpW * mapScale
  const rawVpH = worldVpH * mapScale

  // Clamp viewport indicator cleanly inside the minimap frame while preserving visible position
  const x = Math.max(2, Math.min(mapWidth - 14, rawVpX))
  const y = Math.max(2, Math.min(mapHeight - 14, rawVpY))
  const right = Math.max(x + 12, Math.min(mapWidth - 2, rawVpX + rawVpW))
  const bottom = Math.max(y + 10, Math.min(mapHeight - 2, rawVpY + rawVpH))

  return {
    content,
    mapWidth,
    mapHeight,
    mapScale,
    offsetX,
    offsetY,
    viewportRect: {
      x,
      y,
      width: right - x,
      height: bottom - y
    },
    overflows: shouldShowMinimap(content, viewportWidth, viewportHeight, camera, {
      drawerInset,
      tolerancePx: options?.tolerancePx
    })
  }
}

export function minimapPointToCamera(
  miniX: number,
  miniY: number,
  geom: Pick<MinimapGeometry, 'mapScale' | 'offsetX' | 'offsetY'>,
  viewportWidth: number,
  viewportHeight: number,
  scale: number,
  drawerInset = 0
): { tx: number; ty: number } {
  const visibleW = Math.max(160, viewportWidth - drawerInset)
  const visibleH = Math.max(120, viewportHeight)
  const worldX = (miniX - geom.offsetX) / geom.mapScale
  const worldY = (miniY - geom.offsetY) / geom.mapScale
  return {
    tx: visibleW / 2 - worldX * scale,
    ty: visibleH / 2 - worldY * scale
  }
}

function minimapFillForStatus(
  status: NodeStatus,
  isIdle = false,
  isSnoozed = false
): string {
  if (isIdle || status === 'idle') return 'var(--btg-fg-muted)'
  if (status === 'needs_you' && isSnoozed) return 'var(--st-snoozed)'
  switch (status) {
    case 'working':
      return 'var(--st-working)'
    case 'needs_you':
      return 'var(--st-needs-you)'
    case 'waiting':
      return 'var(--st-waiting)'
    case 'done':
      return 'var(--st-done)'
    case 'failed':
      return 'var(--st-failed)'
    default:
      return 'var(--btg-fg-muted)'
  }
}

export function renderMinimapSvg(
  graph: UnifiedCanvasGraph,
  geom: MinimapGeometry
): string {
  const { mapScale, offsetX, offsetY, viewportRect, mapWidth, mapHeight } = geom
  const projX = (wx: number) => (offsetX + wx * mapScale).toFixed(1)
  const projY = (wy: number) => (offsetY + wy * mapScale).toFixed(1)
  const projSize = (ws: number, minPx: number) => Math.max(minPx, ws * mapScale).toFixed(1)

  const parts: string[] = []

  // Subtle horizontal swimlane bands
  for (const band of graph.bands) {
    parts.push(
      `<rect class="mm-band" x="${projX(band.x)}" y="${projY(band.y)}" width="${projSize(band.width, 4)}" height="${projSize(band.height, 4)}" rx="3" />`
    )
  }

  // Left-corridor cross-Bot arcs (subtle lines so users recognize collaboration corridor)
  for (const edge of graph.edges) {
    if (edge.category !== 'cross_bot_corridor' || edge.corridorX === undefined) continue
    const y1 = edge.fromPortY ?? 0
    const y2 = edge.toPortY ?? 0
    const x = projX(edge.corridorX)
    const color =
      edge.kind === 'cross_bot_handoff'
        ? 'var(--edge-handoff)'
        : edge.kind === 'cross_bot_sync'
          ? 'var(--edge-sync)'
          : 'var(--edge-question)'
    parts.push(
      `<line class="mm-cross" x1="${x}" y1="${projY(y1)}" x2="${x}" y2="${projY(y2)}" stroke="${color}" stroke-width="1.2" stroke-dasharray="2 1.5" opacity="0.72" />`
    )
  }

  // Column 1 Bots
  for (const b of graph.bots) {
    const fill = minimapFillForStatus(b.status, b.isIdle, b.isSnoozedOnly)
    const opacity = b.isIdle ? '0.26' : '0.68'
    parts.push(
      `<rect class="mm-node mm-bot" x="${projX(b.x)}" y="${projY(b.y)}" width="${projSize(b.width, 6)}" height="${projSize(b.height, 3.5)}" rx="2" fill="${fill}" opacity="${opacity}" />`
    )
  }

  // Column 2 Tasks
  for (const t of graph.tasks) {
    const fill = minimapFillForStatus(t.status, false, Boolean(t.isSnoozed))
    const opacity = t.isExpanded ? '0.92' : '0.58'
    parts.push(
      `<rect class="mm-node mm-task" x="${projX(t.x)}" y="${projY(t.y)}" width="${projSize(t.width, 7)}" height="${projSize(t.height, 4)}" rx="2" fill="${fill}" opacity="${opacity}" />`
    )
  }

  // Column 3+ Expanded Chain Nodes
  for (const cn of graph.chainNodes) {
    const fill =
      cn.node.kind === 'qa'
        ? cn.node.isSnoozed
          ? 'var(--st-snoozed)'
          : 'var(--st-needs-you)'
        : cn.node.kind === 'subagent'
          ? 'var(--edge-subagent)'
          : cn.node.kind === 'cross_bot'
            ? cn.node.crossKind === 'handoff'
              ? 'var(--edge-handoff)'
              : cn.node.crossKind === 'sync_back'
                ? 'var(--edge-sync)'
                : 'var(--edge-question)'
            : minimapFillForStatus(cn.node.status, false, Boolean(cn.node.isSnoozed))
    const rx = cn.node.kind === 'qa' ? '3' : '2'
    parts.push(
      `<rect class="mm-node mm-chain" x="${projX(cn.x)}" y="${projY(cn.y)}" width="${projSize(cn.width, 4)}" height="${projSize(cn.height, 3)}" rx="${rx}" fill="${fill}" opacity="0.82" />`
    )
  }

  // Active Viewport Box
  parts.push(
    `<rect class="mm-viewport-box" x="${viewportRect.x.toFixed(1)}" y="${viewportRect.y.toFixed(1)}" width="${viewportRect.width.toFixed(1)}" height="${viewportRect.height.toFixed(1)}" rx="3.5" />`
  )

  return `<svg class="minimap-svg" viewBox="0 0 ${escapeHtml(String(mapWidth))} ${escapeHtml(String(mapHeight))}" width="${escapeHtml(String(mapWidth))}" height="${escapeHtml(String(mapHeight))}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`
}
