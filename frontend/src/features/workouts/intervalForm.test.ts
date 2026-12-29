import { expect, test } from 'vitest'
import type { Target } from '@coregrind/workout-core'
import {
  changeTargetMode,
  numberText,
  readNumberText,
  readTarget,
  targetDraft,
} from './intervalForm'

test('every whole and half percent is shown without floating-point noise', () => {
  for (let halves = 1; halves <= 400; halves++) {
    const percent = halves / 2
    expect(numberText(percent / 100, 100)).toBe(String(percent))
  }
  expect(1.1 * 100).not.toBe(110)
  expect(targetDraft({ unit: 'ftp', target: 1.1 }).target).toBe('110')
  expect(targetDraft({ unit: 'ftp', target: 0.925 }).target).toBe('92.5')
})

test('stepping a decimal value shows no noise', () => {
  expect(8.2 - 1).not.toBe(7.2)
  expect(numberText(8.2 - 1)).toBe('7.2')
})

test.each<[Target, boolean]>([
  [{ unit: 'ftp', target: 1.1 }, true],
  [{ unit: 'ftp', minimum: 0.86956521739, maximum: 1.1 }, true],
  [{ unit: 'ftp', start: 0.55, end: 1 / 3 }, true],
  [{ unit: 'watts', target: 206.190000000001 }, true],
  [{ target: 92.5 }, false],
])('an unchanged target keeps its exact stored value: %o', (target, power) => {
  expect(readTarget(targetDraft(target), power)).toEqual(target)
})

test('only the edited side of a range changes', () => {
  const draft = targetDraft({ unit: 'ftp', minimum: 1 / 3, maximum: 1.1 })
  expect(readTarget({ ...draft, maximum: '92.5' }, true)).toEqual({
    unit: 'ftp',
    minimum: 1 / 3,
    maximum: 0.925,
  })
})

test('changing the target shape carries the exact stored value over', () => {
  const draft = targetDraft({ unit: 'ftp', target: 1 / 3 })
  expect(readTarget(changeTargetMode(draft, 'range', true), true)).toEqual({
    unit: 'ftp',
    minimum: 1 / 3,
    maximum: 1 / 3,
  })
})

test('a tolerance keeps its stored value until it is edited', () => {
  expect(numberText(0.07, 100)).toBe('7')
  expect(numberText(undefined, 100)).toBe('')
  expect(readNumberText('7', 0.07, 100)).toBe(0.07)
  expect(readNumberText('7.5', 0.07, 100)).toBe(0.075)
  expect(readNumberText('', undefined, 100)).toBeNaN()
})
