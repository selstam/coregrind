import { expect, it } from 'vitest'
import { parseHeartRateMeasurement } from './heartRateMeasurement'

const parse = (...octets: number[]) =>
  parseHeartRateMeasurement(new DataView(Uint8Array.from(octets).buffer))

it.each<[string, number[], number | null]>([
  ['uint8 rate', [0x00, 72], 72],
  ['uint16 rate, little-endian', [0x01, 150, 0], 150],
  ['energy skipped', [0x08, 80, 0x34, 0x12], 80],
  ['one RR-Interval', [0x10, 81, 0x00, 0x04], 81],
  ['several RR-Intervals', [0x10, 82, 0, 4, 1, 4, 2, 4], 82],
  ['every field present', [0x1f, 83, 0, 9, 9, 0, 4], 83],
  ['reserved bits ignored', [0xe0, 84], 84],

  ['empty', [], null],
  ['flags only', [0x00], null],
  ['truncated uint16 rate', [0x01, 72], null],
  ['missing energy', [0x08, 72], null],
  ['truncated energy', [0x08, 72, 1], null],

  ['undeclared trailing octet', [0x00, 72, 0], null],
  ['undeclared RR-Interval', [0x00, 72, 0, 4], null],
  ['octets after energy', [0x08, 72, 1, 0, 0, 4], null],
  ['declared RR missing', [0x10, 72], null],
  ['energy but declared RR missing', [0x18, 72, 1, 0], null],
  ['half an RR-Interval', [0x10, 72, 0], null],
  ['odd octet after RR', [0x10, 72, 0, 4, 1], null],

  ['contact supported, not detected', [0x04, 72], null],
  ['contact supported and detected', [0x06, 72], 72],
  ['detected bit without support', [0x02, 72], 72],

  ['uint8 zero', [0x00, 0], null],
  ['uint8 minimum', [0x00, 1], 1],
  ['uint8 maximum', [0x00, 255], 255],
  ['uint16 zero', [0x01, 0, 0], null],
  ['uint16 maximum', [0x01, 255, 0], 255],
  ['uint16 above range', [0x01, 0, 1], null],
])('%s', (_name, octets, expected) => {
  expect(parse(...octets)).toBe(expected)
})

it('stays inside an offset view', () => {
  const { buffer } = Uint8Array.from([0xff, 0xff, 0x00, 65, 0xff, 0xff])
  expect(parseHeartRateMeasurement(new DataView(buffer, 2, 2))).toBe(65)
  expect(parseHeartRateMeasurement(new DataView(buffer, 2, 1))).toBeNull()
  expect(parseHeartRateMeasurement(new DataView(buffer, 2, 0))).toBeNull()
})

it('never throws, whatever the flags and length', () => {
  for (let flags = 0; flags < 256; flags++) {
    for (let length = 1; length <= 10; length++) {
      const octets = new Array<number>(length).fill(60)
      octets[0] = flags
      expect(() => parse(...octets)).not.toThrow()
    }
  }
})
