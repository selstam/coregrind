import { expect, it } from 'vitest'
import { scheduleName, shortenedNameTitle } from './scheduleName'

it('drops the CoreGrind prefix and keeps other names unchanged', () => {
  expect(scheduleName('CoreGrind - Hisingen')).toBe('Hisingen')
  expect(scheduleName('CoreGrind – Viti Levu')).toBe('Viti Levu')
  expect(scheduleName('coregrind-Gotland')).toBe('Gotland')
  expect(scheduleName('CoreGrind: Ven')).toBe('Ven')
  expect(scheduleName('CoreGrind -')).toBe('CoreGrind -')
  expect(scheduleName('CoreGrinder intervals')).toBe('CoreGrinder intervals')
  expect(scheduleName('Sweet spot with CoreGrind - Orust')).toBe('Sweet spot with CoreGrind - Orust')
})

it('offers the full name only when the card shortens it', () => {
  const fits = { scrollHeight: 40, clientHeight: 40 }
  const cutOff = { scrollHeight: 80, clientHeight: 60 }
  expect(shortenedNameTitle('Easy hour', fits)).toBe('')
  expect(shortenedNameTitle('Over-under threshold with a long name', cutOff)).toBe('Over-under threshold with a long name')
  expect(shortenedNameTitle('CoreGrind - Hisingen', fits)).toBe('CoreGrind - Hisingen')
})
