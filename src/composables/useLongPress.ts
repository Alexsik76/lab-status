/*
 * A long press (mouse, pen or touch) on an element: `onHold` runs once the pointer has stayed
 * down and still for `ms`. A short press, a drag or a scroll does nothing, so the element keeps
 * its ordinary behaviour. Spread the returned handlers on the element with v-on.
 */
export const LONG_PRESS_MS = 800
/** How far the pointer may move (px) before the press counts as a drag or a scroll. */
const SLOP_PX = 10

export function useLongPress(onHold: () => void, ms = LONG_PRESS_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let startX = 0
  let startY = 0
  /** Set when the last press became a hold: the context menu that touch opens then is suppressed. */
  let held = false

  function cancel(): void {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  return {
    pointerdown(event: PointerEvent): void {
      if (event.button !== 0 || !event.isPrimary) return
      cancel()
      held = false
      startX = event.clientX
      startY = event.clientY
      timer = setTimeout(() => {
        timer = null
        held = true
        navigator.vibrate?.(30)
        onHold()
      }, ms)
    },
    pointermove(event: PointerEvent): void {
      if (timer !== null && Math.hypot(event.clientX - startX, event.clientY - startY) > SLOP_PX) cancel()
    },
    pointerup: cancel,
    pointercancel: cancel,
    pointerleave: cancel,
    contextmenu(event: Event): void {
      if (held || timer !== null) event.preventDefault()
    },
  }
}
