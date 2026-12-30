export interface WheelEventLike {
  deltaX: number
  deltaY: number
  deltaMode?: number
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  clientX: number
  clientY: number
}

export interface CameraState {
  scale: number
  tx: number
  ty: number
}

export interface WheelCameraOptions {
  viewportWidth: number
  viewportHeight: number
  viewportLeft: number
  viewportTop: number
  minScale: number
  maxScale: number
  /** Exponential zoom factor per clamped deltaY pixel (smooth for trackpad pinch & mouse wheel) */
  zoomSensitivity?: number
  /** Maximum per-event clamped deltaY magnitude for zoom so stepped mouse wheels never overshoot */
  maxZoomDeltaY?: number
}

export type WheelCameraAction =
  | {
      kind: 'pan'
      dx: number
      dy: number
      next: CameraState
    }
  | {
      kind: 'zoom'
      nextScale: number
      next: CameraState
    }

const SCROLLABLE_OVERLAY_SELECTOR =
  '.inspector, .display-popover, .filter-popover, .qa-popover, .cross-popover, [data-allow-native-scroll="true"]'

/**
 * Returns true if the event originated inside a scrollable overlay (inspector drawer, popovers, etc.)
 * whose native scrolling must NEVER be hijacked by canvas wheel panning/zooming.
 */
export function isScrollableOverlayTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof (target as { closest?: unknown }).closest !== 'function') {
    return false
  }
  try {
    return Boolean((target as Element).closest(SCROLLABLE_OVERLAY_SELECTOR))
  } catch {
    return false
  }
}

/**
 * Normalizes wheel deltaX / deltaY into CSS pixels based on `deltaMode`
 * (0 = pixel, 1 = line, 2 = page).
 */
export function normalizeWheelDeltas(
  ev: Pick<WheelEventLike, 'deltaX' | 'deltaY' | 'deltaMode'>,
  viewportHeight: number
): { dx: number; dy: number } {
  const mode = ev.deltaMode ?? 0
  let mult = 1
  if (mode === 1) {
    mult = 16
  } else if (mode === 2) {
    mult = Math.max(240, viewportHeight * 0.85)
  }
  const rawX = Number.isFinite(ev.deltaX) ? ev.deltaX : 0
  const rawY = Number.isFinite(ev.deltaY) ? ev.deltaY : 0
  return {
    dx: rawX * mult,
    dy: rawY * mult
  }
}

/**
 * Figma-style trackpad & mouse wheel camera mapping:
 * - Two-finger swipe (`!ctrlKey && !metaKey`): pans the canvas smoothly (`tx -= dx`, `ty -= dy`);
 *   holding `Shift` with `deltaX === 0` maps vertical mouse wheel to horizontal panning.
 * - Two-finger pinch on macOS Chromium/Electron (`ctrlKey === true`) or `Ctrl/⌘ + wheel`
 *   (`ctrlKey || metaKey`): zooms smoothly around the cursor using `Math.exp(-clampedDeltaY * k)`.
 */
export function computeWheelCameraAction(
  camera: CameraState,
  ev: WheelEventLike,
  opts: WheelCameraOptions
): WheelCameraAction {
  const { dx: normX, dy: normY } = normalizeWheelDeltas(ev, opts.viewportHeight)

  if (ev.ctrlKey || ev.metaKey) {
    const sensitivity = opts.zoomSensitivity ?? 0.0052
    const maxDelta = opts.maxZoomDeltaY ?? 36
    const clampedY = Math.max(-maxDelta, Math.min(maxDelta, normY))
    const factor = Math.exp(-clampedY * sensitivity)
    const nextScale = Math.max(opts.minScale, Math.min(opts.maxScale, camera.scale * factor))
    const px = ev.clientX - opts.viewportLeft
    const py = ev.clientY - opts.viewportTop
    const worldX = (px - camera.tx) / camera.scale
    const worldY = (py - camera.ty) / camera.scale
    return {
      kind: 'zoom',
      nextScale,
      next: {
        scale: nextScale,
        tx: px - worldX * nextScale,
        ty: py - worldY * nextScale
      }
    }
  }

  let panDx = normX
  let panDy = normY
  if (ev.shiftKey && panDx === 0 && panDy !== 0) {
    panDx = panDy
    panDy = 0
  }

  return {
    kind: 'pan',
    dx: panDx,
    dy: panDy,
    next: {
      scale: camera.scale,
      tx: camera.tx - panDx,
      ty: camera.ty - panDy
    }
  }
}
