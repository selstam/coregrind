import type { Issue } from './types.js'
import { limits } from './types.js'

type ObjectValue = Record<string, unknown>
const object = (v: unknown): v is ObjectValue =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const has = (v: unknown) => v !== undefined && v !== null
const number = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const scoredIntervalCounts = new Map<string, [number, number]>([
  ['ftp-ramp', [28, 28]],
  ['baseline', [28, 28]],
  ['ftp-20-minute', [1, 1]],
  ['power-profile', [1, 28]],
])
const extensionName = /^[a-z0-9]+(\.[a-z0-9-]+)+$/
const invalidUnicode =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u

export function validateDocument(
  input: unknown,
  supportedExtensions: ReadonlySet<string> = new Set(),
): Issue[] {
  const issues: Issue[] = [],
    ids = new Set<string>(),
    definitions = new Map<string, ObjectValue>(),
    used = new Set<string>(),
    intervalIds = new Set<string>(),
    limitedIntervalIds = new Set<string>()
  let promptCount = 0
  let informationalGrade = false
  const error = (path: string, message: string) => {
    if (issues.length < 500) issues.push({ path, message, severity: 'error' })
  }
  let warnings = 0
  const warn = (path: string, message: string) => {
    if (issues.length < 500 && warnings++ < 100)
      issues.push({ path, message, severity: 'warning' })
  }
  const keys = (v: ObjectValue, allowed: string[], path: string) => {
    for (const k of Object.keys(v))
      if (!allowed.includes(k))
        error(
          path ? `${path}.${k}` : k,
          'Unsupported property; it will not be silently discarded.',
        )
  }
  const text = (v: unknown, p: string, max: number, required = false) => {
    if (!has(v) && !required) return
    if (
      typeof v !== 'string' ||
      v.length > max ||
      (required &&
        !v.replace(/^[\p{White_Space}\uFEFF]+|[\p{White_Space}\uFEFF]+$/gu, ''))
    )
      error(
        p,
        `Enter text ${required ? 'between 1 and' : 'up to'} ${max} characters.`,
      )
    else if (invalidUnicode.test(v)) error(p, 'Text contains invalid Unicode.')
    else if (v.normalize('NFC').length > max)
      error(p, `Normalized text must not exceed ${max} characters.`)
    else if (v.includes(String.fromCharCode(0)))
      error(p, 'Text cannot contain null characters.')
  }
  const id = (v: unknown, p: string) => {
    if (typeof v !== 'string' || !uuid.test(v) || ids.has(v.toLowerCase()))
      error(
        p,
        'Use a unique UUID for every local definition, interval, instance and message.',
      )
    else ids.add(v.toLowerCase())
  }
  const tolerance = (v: unknown, p: string) => {
    if (!has(v)) return
    if (!object(v)) {
      error(p, 'Invalid tolerance object.')
      return
    }
    keys(v, ['powerWatts', 'powerRatio', 'cadenceRpm'], p)
    for (const k of ['powerWatts', 'powerRatio', 'cadenceRpm'])
      if (has(v[k]) && !number(v[k], 0, k === 'powerRatio' ? 10000 : 1000000))
        error(
          p,
          'Tolerance values must be finite and nonnegative within technical limits.',
        )
  }
  const extensions = (v: unknown, p: string) => {
    if (!has(v)) return
    if (!object(v)) {
      error(p, 'Extensions must be an object.')
      return
    }
    const entries = Object.entries(v)
    if (entries.length > 64) error(p, 'Use at most 64 extensions.')
    for (const [name, value] of entries) {
      if (name.length > 120 || !extensionName.test(name))
        error(
          `${p}.${name}`,
          'Extension names are lowercase and namespaced, for example coregrind.fan.',
        )
      else if (!object(value))
        error(`${p}.${name}`, 'An extension value must be a JSON object.')
    }
  }
  const gradeProfile = (v: unknown, p: string, duration: unknown) => {
    if (!has(v)) return
    if (!object(v)) {
      error(p, 'A grade profile object is required.')
      return
    }
    keys(v, ['interpolation', 'points'], p)
    if (v.interpolation !== 'step' && v.interpolation !== 'linear')
      error(`${p}.interpolation`, 'Use step or linear.')
    if (
      !Array.isArray(v.points) ||
      v.points.length < 1 ||
      v.points.length > 3600
    ) {
      error(`${p}.points`, 'Supply 1 to 3600 grade points.')
      return
    }
    if (!object(input) || input.simulationMode !== 'on')
      informationalGrade = true
    let previous = -1
    v.points.forEach((point, index) => {
      const q = `${p}.points[${index}]`
      if (!object(point)) {
        error(q, 'A grade point is required.')
        return
      }
      keys(point, ['offsetSeconds', 'percent'], q)
      if (!number(point.percent, -25, 25))
        error(`${q}.percent`, 'Use a grade from -25 to 25 percent.')
      if (!number(point.offsetSeconds, 0, limits.seconds)) {
        error(`${q}.offsetSeconds`, 'Use a finite offset in seconds.')
        return
      }
      if (index === 0 && point.offsetSeconds !== 0)
        error(`${q}.offsetSeconds`, 'The first grade point starts at offset 0.')
      else if (index > 0 && point.offsetSeconds <= previous)
        error(`${q}.offsetSeconds`, 'Grade point offsets must strictly increase.')
      if (typeof duration === 'number' && point.offsetSeconds >= duration)
        error(`${q}.offsetSeconds`, 'Grade points must start before the interval ends.')
      previous = point.offsetSeconds
    })
  }
  const target = (v: unknown, p: string, power: boolean) => {
    if (!has(v)) return false
    if (!object(v)) {
      error(p, 'Invalid target object.')
      return false
    }
    keys(v, ['unit', 'target', 'minimum', 'maximum', 'start', 'end'], p)
    if (power ? !['ftp', 'watts'].includes(String(v.unit)) : has(v.unit))
      error(
        p,
        power
          ? 'Power unit must be ftp or watts.'
          : 'Cadence is always RPM; omit unit.',
      )
    const fixed =
      has(v.target) &&
      !has(v.minimum) &&
      !has(v.maximum) &&
      !has(v.start) &&
      !has(v.end)
    const range =
      has(v.minimum) &&
      has(v.maximum) &&
      !has(v.target) &&
      !has(v.start) &&
      !has(v.end)
    const ramp =
      has(v.start) &&
      has(v.end) &&
      !has(v.target) &&
      !has(v.minimum) &&
      !has(v.maximum)
    if (!fixed && !range && !ramp)
      error(p, 'Choose exactly one fixed, minimum/maximum or start/end target.')
    const values = ['target', 'minimum', 'maximum', 'start', 'end']
      .map((k) => v[k])
      .filter(has)
    const maximum = power && v.unit === 'ftp' ? 10000 : 1000000
    if (values.some((n) => !number(n, 0, maximum)))
      error(
        p,
        'Targets must be finite and nonnegative within technical limits.',
      )
    if (range && Number(v.minimum) > Number(v.maximum))
      error(p, 'Minimum cannot exceed maximum.')
    if (
      values.some(
        (n) => Number(n) > (power ? (v.unit === 'ftp' ? 2 : 1500) : 180),
      )
    )
      warn(p, 'This target is unusually high. Check the value and units.')
    return ramp
  }
  const interval = (v: unknown, p: string) => {
    if (!object(v)) {
      error(p, 'An interval is required.')
      return
    }
    keys(
      v,
      [
        'id',
        'type',
        'name',
        'nameMode',
        'description',
        'durationSeconds',
        'power',
        'ergMode',
        'heartRateLimit',
        'gradeProfile',
        'extensions',
        'cadenceRpm',
        'prompts',
        'tolerance',
        'blockRef',
        'repeatCount',
        'recoveryBetweenRepetitions',
      ],
      p,
    )
    id(v.id, `${p}.id`)
    if (typeof v.id === 'string') intervalIds.add(v.id.toLowerCase())
    text(v.name, `${p}.name`, 160, true)
    text(v.description, `${p}.description`, 8000)
    if (!['steady', 'ramp', 'freeRide'].includes(String(v.type)))
      error(
        `${p}.type`,
        'Only ordinary intervals are allowed here; nesting is not supported.',
      )
    if (has(v.nameMode) && v.nameMode !== 'auto' && v.nameMode !== 'manual')
      error(`${p}.nameMode`, 'Use auto or manual.')
    if (
      !number(v.durationSeconds, 1, limits.seconds) ||
      !Number.isInteger(v.durationSeconds)
    )
      error(`${p}.durationSeconds`, 'Use whole seconds from 1 to 604800.')
    else if (v.durationSeconds < 5)
      warn(`${p}.durationSeconds`, 'This interval is very short.')
    if (
      ['blockRef', 'repeatCount', 'recoveryBetweenRepetitions'].some((k) =>
        has(v[k]),
      )
    )
      error(p, 'Interval cannot contain block-instance fields.')
    if (
      has(v.ergMode) &&
      (v.type === 'freeRide' ||
        (v.ergMode !== 'on' && v.ergMode !== 'off') ||
        (v.ergMode === 'on' && !has(v.power)))
    )
      error(
        `${p}.ergMode`,
        'ERG on requires a power target. Use on or off on a targeted interval.',
      )
    if (has(v.heartRateLimit)) {
      const limit = v.heartRateLimit
      const h = `${p}.heartRateLimit`
      if (v.type !== 'steady' || !has(v.power) || v.ergMode !== 'on')
        error(
          h,
          'A heart-rate limit needs a steady interval with a power target and ERG on.',
        )
      if (!object(limit)) error(h, 'A heart-rate limit must be an object.')
      else {
        keys(limit, ['unit', 'maximum'], h)
        if (limit.unit !== 'sessionMaximum' && limit.unit !== 'bpm')
          error(`${h}.unit`, 'Use sessionMaximum or bpm.')
        else if (
          limit.unit === 'sessionMaximum'
            ? !number(limit.maximum, 0.5, 1)
            : !number(limit.maximum, 40, 240)
        )
          error(
            `${h}.maximum`,
            limit.unit === 'sessionMaximum'
              ? 'Use a ratio from 0.5 to 1.'
              : 'Use 40 to 240 bpm.',
          )
      }
      if (typeof v.id === 'string') limitedIntervalIds.add(v.id.toLowerCase())
    }
    const pr = target(v.power, `${p}.power`, true),
      cr = target(v.cadenceRpm, `${p}.cadenceRpm`, false)
    if (v.type === 'steady' && pr)
      error(`${p}.power`, 'Use a ramp interval for ramped power.')
    if (v.type === 'ramp' && !pr && !cr)
      error(p, 'A ramp needs ramped power or cadence.')
    if (
      v.type === 'steady' &&
      !has(v.power) &&
      !has(v.cadenceRpm) &&
      !has(v.gradeProfile)
    )
      error(p, 'Add a power, cadence or grade target or choose free ride.')
    if (
      v.type === 'freeRide' &&
      (has(v.power) ||
        has(v.cadenceRpm) ||
        has(v.gradeProfile) ||
        has(v.tolerance) ||
        (Array.isArray(v.prompts) && v.prompts.length > 0))
    )
      error(
        p,
        'Free ride has no prescribed targets, grade, tolerances or coaching messages.',
      )
    else gradeProfile(v.gradeProfile, `${p}.gradeProfile`, v.durationSeconds)
    if (has(v.extensions)) extensions(v.extensions, `${p}.extensions`)
    tolerance(v.tolerance, `${p}.tolerance`)
    if (has(v.prompts) && !Array.isArray(v.prompts)) {
      error(`${p}.prompts`, 'Messages must be an array.')
      return
    }
    const prompts = Array.isArray(v.prompts) ? v.prompts : []
    promptCount += prompts.length
    if (prompts.length > limits.authoredPrompts) {
      error(
        `${p}.prompts`,
        'The workout exceeds the 4,096-message document budget.',
      )
      return
    }
    const previous: { start: number; end: number }[] = []
    let overlapping = false
    prompts.forEach((m, i) => {
      const q = `${p}.prompts[${i}]`
      if (!object(m)) {
        error(q, 'A message is required.')
        return
      }
      keys(
        m,
        [
          'id',
          'anchor',
          'offsetSeconds',
          'text',
          'displayDurationSeconds',
          'countdownDurationSeconds',
          'speak',
        ],
        q,
      )
      id(m.id, `${q}.id`)
      text(m.text, `${q}.text`, 2000, true)
      if (m.anchor !== 'start' && m.anchor !== 'end')
        error(`${q}.anchor`, 'Use start or end.')
      if (has(m.speak) && typeof m.speak !== 'boolean')
        error(`${q}.speak`, 'Use true or false.')
      const duration = Number(v.durationSeconds),
        display = m.displayDurationSeconds ?? 10
      const start =
        m.anchor === 'end'
          ? duration - Number(m.offsetSeconds)
          : Number(m.offsetSeconds)
      if (
        !number(m.offsetSeconds, 0, duration) ||
        start < 0 ||
        start >= duration ||
        !number(display, 1, duration) ||
        start + Number(display) > duration ||
        (has(m.countdownDurationSeconds) &&
          (!number(m.countdownDurationSeconds, 1, duration) ||
            start + Number(m.countdownDurationSeconds) > duration))
      )
        error(
          q,
          'Message timing, display and countdown must fit inside the interval.',
        )
      if (
        !overlapping &&
        previous.some((x) => start < x.end && start + Number(display) > x.start)
      )
        overlapping = true
      previous.push({ start, end: start + Number(display) })
    })
    if (overlapping)
      warn(
        `${p}.prompts`,
        'Some messages overlap; the latest due message wins, then saved order for ties.',
      )
  }
  if (!object(input))
    return [
      {
        path: '',
        message: 'A native document object is required.',
        severity: 'error',
      },
    ]
  const d = input
  keys(
    d,
    [
      'schemaVersion',
      'coreGrindFtpTest',
      'disableIntensityChange',
      'simulationMode',
      'requires',
      'extensions',
      'documentType',
      'name',
      'description',
      'tags',
      'sport',
      'blockDefinitions',
      'sequence',
      'tolerance',
    ],
    '',
  )
  if (d.schemaVersion !== 2)
    error(
      'schemaVersion',
      'Only the flat CoreGrind schema version 2 is supported.',
    )
  if (d.documentType !== 'workout' && d.documentType !== 'block')
    error('documentType', 'Choose workout or block.')
  if (
    has(d.disableIntensityChange) &&
    (d.documentType !== 'workout' ||
      typeof d.disableIntensityChange !== 'boolean')
  )
    error('disableIntensityChange', 'Use a boolean on a workout.')
  if (
    has(d.simulationMode) &&
    ((d.simulationMode !== 'on' && d.simulationMode !== 'off') ||
      d.documentType !== 'workout')
  )
    error('simulationMode', 'Use on or off on a workout.')
  if (has(d.requires)) {
    if (!Array.isArray(d.requires) || d.requires.length > 32)
      error('requires', 'List at most 32 required extensions.')
    else {
      const required = new Set<string>()
      d.requires.forEach((name, index) => {
        if (
          typeof name !== 'string' ||
          name.length > 120 ||
          !extensionName.test(name) ||
          required.has(name)
        ) {
          error(`requires[${index}]`, 'Use unique namespaced extension names.')
          return
        }
        required.add(name)
        if (!supportedExtensions.has(name))
          error(
            `requires[${index}]`,
            `The required extension ${name} is not supported.`,
          )
      })
    }
  }
  if (has(d.extensions)) extensions(d.extensions, 'extensions')
  if (d.sport !== 'cycling') error('sport', 'Only cycling is supported.')
  text(d.name, 'name', 160, true)
  text(d.description, 'description', 8000)
  if (has(d.tags)) {
    if (!Array.isArray(d.tags) || d.tags.length > limits.tags)
      error('tags', `Supply at most ${limits.tags} tags in an array.`)
    else
      d.tags.forEach((tag, index) =>
        text(tag, `tags[${index}]`, limits.tagCharacters, true),
      )
  }
  if (has(d.coreGrindFtpTest)) {
    const test = d.coreGrindFtpTest
    // Scored interval counts per protocol: the ramps have 28 steps; a power profile scores 1 to 28 efforts.
    const count =
      object(test) && typeof test.protocolId === 'string'
        ? scoredIntervalCounts.get(test.protocolId)
        : undefined
    if (
      !object(test) ||
      d.documentType !== 'workout' ||
      test.protocolVersion !== 1 ||
      !count ||
      !Array.isArray(test.scoredIntervalIds) ||
      test.scoredIntervalIds.length < count[0] ||
      test.scoredIntervalIds.length > count[1] ||
      !test.scoredIntervalIds.every(
        (value) => typeof value === 'string' && uuid.test(value),
      ) ||
      new Set(test.scoredIntervalIds.map((value) => value.toLowerCase()))
        .size !== test.scoredIntervalIds.length ||
      (has(test.endRampOnPedalStop) &&
        ((test.protocolId !== 'ftp-ramp' && test.protocolId !== 'baseline') ||
          test.endRampOnPedalStop !== true)) ||
      (test.protocolId === 'baseline') !== has(test.heartRateIntervalId) ||
      (has(test.heartRateIntervalId) &&
        (typeof test.heartRateIntervalId !== 'string' ||
          !uuid.test(test.heartRateIntervalId)))
    )
      error('coreGrindFtpTest', 'Invalid FTP test protocol.')
    else
      keys(
        test,
        [
          'protocolId',
          'protocolVersion',
          'scoredIntervalIds',
          'endRampOnPedalStop',
          'heartRateIntervalId',
        ],
        'coreGrindFtpTest',
      )
  }
  tolerance(d.tolerance, 'tolerance')
  const defs = Array.isArray(d.blockDefinitions) ? d.blockDefinitions : [],
    sequence = Array.isArray(d.sequence) ? d.sequence : []
  if (!Array.isArray(d.blockDefinitions) || defs.length > 128)
    error('blockDefinitions', 'Supply at most 128 block definitions.')
  if (
    !Array.isArray(d.sequence) ||
    sequence.length < 1 ||
    sequence.length > 2048
  )
    error('sequence', 'Supply 1 to 2048 top-level intervals or instances.')
  if (defs.length > 128 || sequence.length > 2048) return issues
  defs.forEach((b, i) => {
    const p = `blockDefinitions[${i}]`
    if (!object(b)) {
      error(p, 'A block definition is required.')
      return
    }
    keys(b, ['id', 'name', 'intervals'], p)
    id(b.id, `${p}.id`)
    text(b.name, `${p}.name`, 160, true)
    if (typeof b.id === 'string') definitions.set(b.id.toLowerCase(), b)
    if (
      !Array.isArray(b.intervals) ||
      !b.intervals.length ||
      b.intervals.length > 2048
    )
      error(p, 'A block needs 1 to 2048 ordinary intervals.')
    else b.intervals.forEach((s, j) => interval(s, `${p}.intervals[${j}]`))
  })
  let occurrences = 0,
    seconds = 0,
    expandedPrompts = 0
  sequence.forEach((s, i) => {
    const p = `sequence[${i}]`
    if (!object(s)) {
      error(p, 'An interval or block instance is required.')
      return
    }
    if (s.type !== 'block') {
      interval(s, p)
      occurrences++
      seconds += Number(s.durationSeconds ?? 0)
      expandedPrompts += Array.isArray(s.prompts) ? s.prompts.length : 0
      return
    }
    keys(
      s,
      [
        'id',
        'type',
        'blockRef',
        'repeatCount',
        'recoveryBetweenRepetitions',
        'name',
        'nameMode',
        'description',
        'durationSeconds',
        'power',
        'cadenceRpm',
        'prompts',
        'tolerance',
        'gradeProfile',
        'extensions',
      ],
      p,
    )
    id(s.id, `${p}.id`)
    if (
      [
        'name',
        'nameMode',
        'description',
        'durationSeconds',
        'power',
        'cadenceRpm',
        'prompts',
        'tolerance',
        'gradeProfile',
        'extensions',
      ].some((k) => has(s[k]))
    )
      error(
        p,
        'An instance contains only id, type, blockRef, repeatCount and optional recovery.',
      )
    if (!number(s.repeatCount, 1, 1000) || !Number.isInteger(s.repeatCount))
      error(`${p}.repeatCount`, 'Use a whole repeat count from 1 to 1000.')
    if (has(s.recoveryBetweenRepetitions))
      interval(s.recoveryBetweenRepetitions, `${p}.recoveryBetweenRepetitions`)
    const b =
      typeof s.blockRef === 'string'
        ? definitions.get(s.blockRef.toLowerCase())
        : undefined
    if (!b) {
      error(`${p}.blockRef`, 'The referenced local definition does not exist.')
      return
    }
    used.add(String(s.blockRef).toLowerCase())
    const children = Array.isArray(b.intervals)
        ? b.intervals.filter(object)
        : [],
      repeats = Number(s.repeatCount ?? 0)
    const recovery = object(s.recoveryBetweenRepetitions)
      ? s.recoveryBetweenRepetitions
      : undefined
    const recoveryCount = recovery ? Math.max(0, repeats - 1) : 0
    occurrences += children.length * repeats + recoveryCount
    seconds +=
      children.reduce((sum, x) => sum + Number(x.durationSeconds ?? 0), 0) *
        repeats +
      Number(recovery?.durationSeconds ?? 0) * recoveryCount
    expandedPrompts +=
      children.reduce(
        (sum, x) => sum + (Array.isArray(x.prompts) ? x.prompts.length : 0),
        0,
      ) *
        repeats +
      (Array.isArray(recovery?.prompts) ? recovery.prompts.length : 0) *
        recoveryCount
  })
  if (
    defs.some(
      (b) =>
        object(b) && typeof b.id === 'string' && !used.has(b.id.toLowerCase()),
    )
  )
    error('blockDefinitions', 'Remove unused definitions before saving.')
  if (
    d.documentType === 'block' &&
    (defs.length !== 1 ||
      sequence.length !== 1 ||
      !object(sequence[0]) ||
      sequence[0].type !== 'block')
  )
    error(
      'sequence',
      'A saved block contains one definition and one instance with its default repeat/recovery settings.',
    )
  if (
    ids.size > 8192 ||
    promptCount > limits.authoredPrompts ||
    occurrences > limits.occurrences ||
    expandedPrompts > 50000 ||
    !Number.isFinite(seconds) ||
    seconds > limits.seconds
  )
    error(
      'sequence',
      'Document exceeds ID, message, expansion or seven-day timeline limits.',
    )
  const marker = d.coreGrindFtpTest
  if (
    object(marker) &&
    (marker.protocolId === 'baseline' ||
      marker.protocolId === 'power-profile') &&
    Array.isArray(marker.scoredIntervalIds) &&
    !issues.some((issue) => issue.path === 'coreGrindFtpTest')
  ) {
    const heartRateId =
      typeof marker.heartRateIntervalId === 'string'
        ? marker.heartRateIntervalId.toLowerCase()
        : null
    if (
      marker.scoredIntervalIds.some(
        (value) =>
          typeof value !== 'string' || !intervalIds.has(value.toLowerCase()),
      ) ||
      (heartRateId !== null &&
        (!limitedIntervalIds.has(heartRateId) ||
          marker.scoredIntervalIds.some(
            (value) =>
              typeof value === 'string' && value.toLowerCase() === heartRateId,
          )))
    )
      error(
        'coreGrindFtpTest',
        'The test refers to intervals that are missing or unsuitable.',
      )
  }
  if (informationalGrade)
    warn(
      'simulationMode',
      'Simulation is off, so grade profiles are shown as information only.',
    )
  return issues
}
