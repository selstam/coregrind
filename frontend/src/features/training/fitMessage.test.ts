import { expect, test } from 'vitest'
import {
  fitMessage,
  messageFitSteps,
  messageHeight,
  minimumMessagePixels,
} from './fitMessage'

test.each([14.4, 16.8, 24, 40, 64])(
  'text of %s px shrinks in steps, and never below the smallest size',
  (chosen) => {
    const pixels = messageFitSteps(chosen).map((step) => (chosen * step) / 100)
    expect(pixels[0]).toBe(chosen)
    expect(pixels.at(-1)).toBeCloseTo(minimumMessagePixels)
    expect(pixels.every((size, i) => i === 0 || size < pixels[i - 1])).toBe(
      true,
    )
  },
)

test('text that is already the smallest size stays as it is', () => {
  expect(messageFitSteps(12)).toEqual([100])
  expect(messageFitSteps(10)).toEqual([100])
})

test('a message uses the part of the stage that is on the screen', () => {
  // All of the stage is visible.
  expect(messageHeight({ top: 400, height: 150 }, 844)).toBe(150)
  // A phone on its side shows only the top of the graphs.
  expect(messageHeight({ top: 280, height: 224 }, 390)).toBe(102)
  // The stage is still below the screen.
  expect(messageHeight({ top: 370, height: 72 }, 390)).toBe(72)
})

/** A message that is naturalHeight high, without padding, at the chosen size. */
function fakeMessage(areaHeight: number, naturalHeight: number) {
  const properties = new Map<string, string>()
  const message = {
    dataset: {} as Record<string, string | undefined>,
    style: {
      maxHeight: '',
      setProperty: (name: string, value: string) => properties.set(name, value),
      removeProperty: (name: string) => properties.delete(name),
    },
    parentElement: {
      clientHeight: areaHeight,
      getBoundingClientRect: () => ({ top: 0 }),
    },
    get clientHeight() {
      return Math.min(this.scrollHeight, parseFloat(this.style.maxHeight))
    },
    get scrollHeight() {
      const lines = properties.get('--cg-message-lines')
      if (lines) return Number(lines) * 15 + 8
      const scale = parseFloat(properties.get('--cg-message-fit')!) / 100
      return naturalHeight * scale ** 2 + (this.dataset.tight ? 8 : 24)
    },
  }
  return { message, properties }
}

function fit(areaHeight: number, naturalHeight: number) {
  const { message, properties } = fakeMessage(areaHeight, naturalHeight)
  const { getComputedStyle, window } = globalThis
  Object.assign(globalThis, {
    getComputedStyle: () => ({ fontSize: '24px' }),
    window: { innerHeight: 900 },
  })
  try {
    fitMessage(message as unknown as HTMLElement)
  } finally {
    Object.assign(globalThis, { getComputedStyle, window })
  }
  expect(message.scrollHeight).toBeLessThanOrEqual(areaHeight + 1)
  return {
    size: properties.get('--cg-message-fit'),
    tight: message.dataset.tight,
    lines: properties.get('--cg-message-lines'),
  }
}

test('a message that fits keeps its chosen size', () => {
  expect(fit(200, 100)).toEqual({ size: '100%' })
})

test('a message that is too high gets smaller text first', () => {
  expect(fit(100, 100)).toEqual({ size: '85%' })
})

test('then it gets less padding', () => {
  expect(fit(100, 350)).toEqual({ size: '50%', tight: 'padding' })
})

test('only text that never fits is cut off after the last whole line', () => {
  expect(fit(100, 2000)).toEqual({ size: '50%', tight: 'lines', lines: '6' })
})
