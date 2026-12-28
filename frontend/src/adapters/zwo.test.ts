import { createHash } from 'node:crypto'
import { newDocument, newId } from '@coregrind/workout-core'
import { expect, it } from 'vitest'
import { readWorkoutFile } from './zwo'

it('hashes the original file bytes independently of file name and imported metadata', async () => {
  const document = newDocument()
  document.name = 'Tagged workout'
  document.tags = ['Tempo', 'Café & Endurance']
  document.sequence = [
    {
      id: newId(),
      name: 'Steady',
      type: 'steady',
      durationSeconds: 90,
      power: { unit: 'ftp', target: 0.7 },
    },
  ]
  const source = '\uFEFF' + JSON.stringify(document)
  const expected = createHash('sha256').update(source).digest('hex')

  const imported = await readWorkoutFile(new File([source], 'workout.cgw'))
  const renamed = await readWorkoutFile(new File([source], 'renamed.json'))
  const reformatted = await readWorkoutFile(
    new File([source, '\n'], 'workout.cgw'),
  )

  expect(imported.importFileHash).toBe(expected)
  expect(renamed.importFileHash).toBe(expected)
  expect(reformatted.importFileHash).not.toBe(expected)
  expect(imported.document.tags).toEqual(document.tags)
})
