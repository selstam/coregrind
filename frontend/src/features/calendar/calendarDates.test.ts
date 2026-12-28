import { describe, expect, it } from 'vitest'
import { addCalendarDays, calendarToday, isCalendarMonday, mondayOf, planWeekIndex } from './calendarDates'

describe('date-only calendar weeks', () => {
  it('uses the rider’s day across midnight and the clock change', () => {
    const now = new Date('2027-03-28T22:30:00Z')
    expect(calendarToday('Europe/Stockholm', now)).toBe('2027-03-29')
    expect(calendarToday('UTC', now)).toBe('2027-03-28')
    expect(mondayOf('2027-03-28')).toBe('2027-03-22')
    expect(addCalendarDays('2027-03-22', 7)).toBe('2027-03-29')
  })

  it('keeps Monday activation and week placement in calendar dates', () => {
    expect(isCalendarMonday('2027-01-04')).toBe(true)
    expect(isCalendarMonday('2027-01-05')).toBe(false)
    expect(isCalendarMonday('2027-02-30')).toBe(false)
    expect(planWeekIndex('2027-01-04', '2027-01-11')).toBe(1)
  })
})
