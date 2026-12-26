/**
 * Below `minWidth` a page's list and the details of the picked row stack, so
 * the details open out of sight and a tap seems to do nothing. Scrolls them
 * into view there; does nothing where the two sit side by side.
 */
export function revealWhenStacked(getElement: () => Element | null, minWidth: number): void {
  if (typeof window.matchMedia !== 'function') return
  if (!window.matchMedia(`(max-width: ${minWidth - 1}px)`).matches) return
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  requestAnimationFrame(() => {
    getElement()?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' })
  })
}
