import { expect, it } from 'vitest'
import type { ProfileValues } from '../../api/profile'
import { createDraft, draftValues, validateDraft } from './profileDraft'

const values: ProfileValues = {
  firstName: 'Test',
  lastName: 'Rider',
  displayName: '',
  locale: 'en',
  countryCode: 'SE',
  timeZone: 'UTC',
  unitSystem: 'metric',
  weightKg: null,
  heightMeters: null,
  ftpWatts: null,
  ftpStatus: 'unknown',
  equipmentIntent: 'later',
  themeFamily: 'coregrind',
  themeAppearance: 'system',
}

it('allows earlier setup steps without FTP and requires it at completion', () => {
  const draft = createDraft(values)
  expect(draft.ftp).toBe('')
  expect(validateDraft(draft, false, null)).toBeNull()
  expect(validateDraft(draft, true, null)).toBe('Enter your FTP in watts.')
  expect(validateDraft({ ...draft, ftp: '9.9' }, true, null)).toBe(
    'FTP must be at least 10 W.',
  )
  expect(validateDraft({ ...draft, ftp: '10' }, true, null)).toBeNull()
})

it('does not force changes to an existing FTP below the floor', () => {
  const draft = createDraft({ ...values, ftpStatus: 'estimated', ftpWatts: 8 })
  expect(validateDraft(draft, true, 8)).toBeNull()
  expect(validateDraft({ ...draft, ftp: '9' }, true, 8)).toBe(
    'FTP must be at least 10 W.',
  )
})

it('keeps sex and birth year optional and checks the birth year range', () => {
  const draft = createDraft({ ...values, sex: 'female', birthYear: 1984 })
  expect(draft.birthYear).toBe('1984')
  expect(draftValues(draft)).toMatchObject({ sex: 'female', birthYear: 1984 })
  const cleared = draftValues({
    ...draft,
    birthYear: ' ',
    values: { ...draft.values, sex: null },
  })
  expect(cleared).toMatchObject({ sex: null, birthYear: null })
  expect(validateDraft({ ...draft, birthYear: '' }, false, null)).toBeNull()
  for (const year of ['1899', String(new Date().getFullYear() + 1), '1984.5'])
    expect(validateDraft({ ...draft, birthYear: year }, false, null)).toBe(
      'Enter a birth year from 1900 to this year, or leave it empty.',
    )
})
