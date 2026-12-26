import { afterEach, describe, expect, it, vi } from 'vitest'
import { revealWhenStacked } from '../revealBelow'

const stubWidth = (width: number) => vi.stubGlobal('matchMedia', (query: string) => {
  const max = /max-width: (\d+)px/.exec(query)
  return { matches: max ? width <= Number(max[1]) : false }
})

afterEach(() => vi.unstubAllGlobals())

describe('revealWhenStacked', () => {
  it.each([[390, 1], [1279, 1], [1280, 0]])('at %ipx scrolls %i time(s)', (width, times) => {
    stubWidth(width)
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => { run(); return 0 })
    const scrollIntoView = vi.fn()
    revealWhenStacked(() => ({ scrollIntoView }) as unknown as Element, 1280)
    expect(scrollIntoView).toHaveBeenCalledTimes(times)
  })
})
