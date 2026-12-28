import { expect, it } from 'vitest'
import { scheduleName } from './scheduleName'

it('drops the CoreGrind prefix and keeps other names unchanged', () => {
  expect(scheduleName('CoreGrind - Hisingen')).toBe('Hisingen')
  expect(scheduleName('CoreGrind – Viti Levu')).toBe('Viti Levu')
  expect(scheduleName('coregrind-Gotland')).toBe('Gotland')
  expect(scheduleName('CoreGrind: Ven')).toBe('Ven')
  expect(scheduleName('CoreGrind -')).toBe('CoreGrind -')
  expect(scheduleName('CoreGrinder intervals')).toBe('CoreGrinder intervals')
  expect(scheduleName('Sweet spot with CoreGrind - Orust')).toBe('Sweet spot with CoreGrind - Orust')
})
