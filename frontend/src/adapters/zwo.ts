import {
  compileWorkout,
  limits,
  newDocument,
  newId,
  parseNative,
  type Issue,
  type Step,
  type Target,
  type WorkoutDocument,
} from '@coregrind/workout-core'

// XML stays at the browser boundary. Only validated native documents reach storage.
export function parseZwo(source: string, filename: string) {
  const fail = (path: string, message: string): never => {
    throw new Error(`${path}: ${message}`)
  }
  if (new TextEncoder().encode(source).length > limits.bytes)
    fail('ZWO', 'Files must be at most 256 KiB when decoded as UTF-8.')
  // Reject declarations before parsing, including internal entities and external DTDs.
  // XML is never attached to the live DOM or used to resolve resources.
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(source))
    fail('ZWO', 'DTD and entity declarations are not allowed.')
  if (/<\?(?!xml\s)[\s\S]*?\?>/i.test(source))
    fail('ZWO', 'XML processing instructions are not supported.')
  if ((source.match(/</g)?.length ?? 0) > 20000)
    fail('ZWO', 'The XML contains too many nodes.')
  const xml = new DOMParser().parseFromString(source, 'application/xml')
  if (xml.querySelector('parsererror'))
    fail(
      'ZWO',
      'Malformed XML. Check that tags, attributes and entities are valid.',
    )
  const root = xml.documentElement
  const tag = (element: Element) => element.tagName.toLowerCase()
  if (tag(root) !== 'workout_file')
    fail('ZWO', 'Expected a workout_file root element.')
  const attributes = new Map<Element, Map<string, string>>()
  const pending: { element: Element; depth: number }[] = [
    { element: root, depth: 1 },
  ]
  let nodeCount = 0
  while (pending.length) {
    const { element, depth } = pending.pop()!
    if (++nodeCount > 8192 || depth > 16 || element.attributes.length > 32)
      fail('ZWO', 'XML exceeds the element, depth or attribute limits.')
    if (element.namespaceURI) fail('ZWO', 'XML namespaces are not supported.')
    const values = new Map<string, string>()
    for (const attribute of element.attributes) {
      const name = attribute.name.toLowerCase()
      if (name.includes(':') || name === 'xmlns')
        fail('ZWO', 'XML namespaces are not supported.')
      if (values.has(name))
        fail(
          `ZWO/${element.tagName}@${attribute.name}`,
          'Duplicate attributes cannot differ only by case.',
        )
      values.set(name, attribute.value)
    }
    attributes.set(element, values)
    for (const child of element.children)
      pending.push({ element: child, depth: depth + 1 })
  }
  const attribute = (element: Element, name: string) =>
    attributes.get(element)?.get(name.toLowerCase()) ?? null
  const hasAttribute = (element: Element, name: string) =>
    attribute(element, name) !== null
  const warnings: Issue[] = []
  const warn = (path: string, message: string) => {
    if (warnings.length === 99)
      warnings.push({
        path: 'ZWO',
        message:
          'Further conversion warnings were omitted. Review the complete converted workout before saving.',
        severity: 'warning',
      })
    else if (warnings.length < 99)
      warnings.push({ path, message, severity: 'warning' })
  }
  const attrs = (
    element: Element,
    allowed: string[],
    path: string,
    cosmetic: string[] = [],
  ) => {
    for (const attr of element.getAttributeNames()) {
      const name = attr.toLowerCase()
      if (allowed.some((key) => key.toLowerCase() === name)) continue
      if (cosmetic.some((key) => key.toLowerCase() === name))
        warn(`${path}@${attr}`, 'Zwift presentation metadata is not imported.')
      else
        fail(
          `${path}@${attr}`,
          'Unsupported attribute. Remove it only if it does not change the intended workout.',
        )
    }
  }
  const noText = (element: Element, path: string) => {
    for (const node of element.childNodes)
      if (
        (node.nodeType === 3 || node.nodeType === 4) &&
        node.textContent?.trim()
      )
        fail(path, 'Unexpected text outside a metadata element.')
  }
  const value = (
    element: Element,
    key: string,
    path: string,
    fallback?: number,
    minimum = 0,
  ): number => {
    const raw = attribute(element, key)
    if (raw === null && fallback !== undefined) return fallback
    if (
      raw === null ||
      !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim())
    )
      return fail(`${path}@${key}`, 'A finite number is required.')
    const number = Number(raw)
    if (!Number.isFinite(number) || number < minimum || number > 1000000)
      return fail(
        `${path}@${key}`,
        minimum === 0
          ? 'Use a nonnegative finite number within technical limits.'
          : 'Use a finite number within technical limits.',
      )
    return number
  }
  const intervalSeconds = (
    element: Element,
    key: string,
    path: string,
    allowZero = false,
  ) => {
    const sourceSeconds = value(element, key, path)
    const durationSeconds = Math.floor(sourceSeconds)
    if (
      durationSeconds < (allowZero ? 0 : 1) ||
      durationSeconds > limits.seconds
    )
      fail(
        `${path}@${key}`,
        allowZero
          ? 'The rounded duration must be within the seven-day limit.'
          : 'The rounded duration must be at least one second and within the seven-day limit.',
      )
    if (durationSeconds !== sourceSeconds)
      warn(
        `${path}@${key}`,
        `Rounded duration down from ${sourceSeconds} to ${durationSeconds} seconds.${durationSeconds === 0 ? ' The recovery phase was omitted.' : ''}`,
      )
    return durationSeconds
  }
  const target = (
    element: Element,
    fixed: string,
    low: string,
    high: string,
    path: string,
    ramp = false,
  ): Target | undefined => {
    const hasFixed = hasAttribute(element, fixed),
      hasRange = hasAttribute(element, low) || hasAttribute(element, high)
    if (hasFixed && hasRange)
      fail(path, `Ambiguous ${fixed} and ${low}/${high} targets.`)
    if (hasFixed) return { target: value(element, fixed, path) }
    if (!hasRange) return undefined
    const a = value(element, low, path),
      b = value(element, high, path)
    if (a === b) return { target: a }
    if (ramp) return { start: a, end: b }
    if (a > b) fail(path, `${low} must not exceed ${high}.`)
    return { minimum: a, maximum: b }
  }
  const cadence = (element: Element, path: string) => {
    const result = target(element, 'Cadence', 'CadenceLow', 'CadenceHigh', path)
    // Zwift's zero cadence denotes no cadence prescription, unlike zero power.
    return result?.target === 0 ? undefined : result
  }
  const power = (
    element: Element,
    path: string,
    ramp = false,
    fixed = 'Power',
    low = 'PowerLow',
    high = 'PowerHigh',
  ) => {
    const result = target(element, fixed, low, high, path, ramp)
    return result ? { unit: 'ftp' as const, ...result } : undefined
  }
  const onlyChild = (name: string) => {
    const matches = Array.from(root.children).filter(
      (e) => tag(e) === name.toLowerCase(),
    )
    if (matches.length > 1)
      fail(
        `ZWO/${name}`,
        'Duplicate metadata or workout elements are not allowed.',
      )
    return matches[0]
  }
  const text = (name: string) => {
    const element = onlyChild(name)
    if (!element) return ''
    attrs(element, [], `ZWO/${name}`)
    if (element.children.length)
      fail(`ZWO/${name}`, 'Use plain text or CDATA, without nested markup.')
    return element.textContent?.trim() ?? ''
  }
  attrs(root, [], 'ZWO')
  noText(root, 'ZWO')
  const sport = text('sportType').toLowerCase()
  if (sport && sport !== 'bike' && sport !== 'cycling')
    fail(
      'ZWO/sportType',
      'Only cycling workouts are supported; running pace targets cannot be converted to power.',
    )
  let ignoredPace = false
  const checkPace = (element: Element, path: string, hasPower: boolean) => {
    if (!hasAttribute(element, 'pace') || value(element, 'pace', path) === 0)
      return
    if (!sport || !hasPower)
      fail(
        path,
        'Nonzero pace is supported only as metadata on an explicitly cycling step with power targets.',
      )
    if (!ignoredPace) {
      warn(
        'ZWO/workout',
        'Ignored pace metadata on cycling steps with power targets.',
      )
      ignoredPace = true
    }
  }
  const document = newDocument()
  document.name = text('name') || filename.replace(/\.zwo$/i, '')
  const description = text('description'),
    author = text('author'),
    category = text('category')
  if (description || author || category)
    document.description = [
      description,
      author ? `Author: ${author}` : '',
      category ? `Source category: ${category}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')
  if (!text('name'))
    warn('ZWO/name', 'No workout name was supplied; the filename is used.')
  const tags = onlyChild('tags')
  if (tags) {
    attrs(tags, [], 'ZWO/tags')
    noText(tags, 'ZWO/tags')
    if (tags.children.length > limits.tags)
      fail('ZWO/tags', `Supply at most ${limits.tags} tags.`)
    if (tags.children.length)
      document.tags = Array.from(tags.children, (element, index) => {
        const path = `ZWO/tags/${element.tagName}[${index + 1}]`
        if (tag(element) !== 'tag' || element.children.length)
          fail(
            path,
            'Expected a tag element with a name attribute and no children.',
          )
        attrs(element, ['name'], path)
        noText(element, path)
        const name = attribute(element, 'name')?.trim() ?? ''
        if (!name || name.length > limits.tagCharacters)
          fail(
            `${path}@name`,
            `Enter a tag name between 1 and ${limits.tagCharacters} characters.`,
          )
        return name
      })
  }
  for (const child of root.children)
    if (
      ![
        'name',
        'description',
        'author',
        'category',
        'sporttype',
        'tags',
        'workout',
      ].includes(tag(child))
    )
      warn(`ZWO/${child.tagName}`, 'This file metadata is not imported.')
  const workout = onlyChild('workout')
  if (!workout) fail('ZWO/workout', 'A workout element is required.')
  attrs(workout, [], 'ZWO/workout')
  noText(workout, 'ZWO/workout')

  const presentation = ['show_avg']
  let occurrences = 0,
    totalSeconds = 0
  const budget = (count: number, duration: number, path: string) => {
    occurrences += count
    totalSeconds += duration
    if (occurrences > limits.occurrences || totalSeconds > limits.seconds)
      fail(path, 'Workout exceeds 10,000 expanded intervals or seven days.')
  }
  const makeStep = (
    durationSeconds: number,
    name: string,
    powerTarget?: Target,
    cadenceRpm?: Target,
  ): Step => ({
    id: newId(),
    type:
      powerTarget && 'start' in powerTarget
        ? 'ramp'
        : powerTarget || cadenceRpm
          ? 'steady'
          : 'freeRide',
    name,
    nameMode: 'manual',
    durationSeconds,
    ...(powerTarget ? { power: powerTarget } : {}),
    ...(cadenceRpm ? { cadenceRpm } : {}),
  })
  const children = (element: Element, path: string) => {
    noText(element, path)
    for (const child of element.children)
      if (tag(child) !== 'textevent')
        fail(
          `${path}/${child.tagName}`,
          'Unsupported child element; the workout was not imported.',
        )
    return Array.from(element.children)
  }
  type TextEvent = {
    element: Element
    path: string
    blockStartSeconds: number
    blockOffsetSeconds: number
    offsetSeconds: number
  }
  const events: TextEvent[] = []
  let timeline: { step: Step; startSeconds: number }[] = []
  const addSteps = (steps: Step[], startSeconds: number) => {
    for (const step of steps) {
      timeline.push({ step, startSeconds })
      startSeconds += step.durationSeconds!
    }
  }
  const collectMessages = (
    elements: Element[],
    startSeconds: number,
    path: string,
    blockDuration?: number,
  ) => {
    if (events.length + elements.length > limits.authoredPrompts)
      fail(path, 'The workout exceeds the 4,096-message document budget.')
    for (const [index, element] of elements.entries()) {
      const p = `${path}/${element.tagName}[${index + 1}]`
      attrs(element, ['timeoffset', 'message', 'duration'], p, [
        'textscale',
        'y',
      ])
      if (element.children.length || element.textContent?.trim())
        fail(p, 'Text events must use a message attribute.')
      const offset = value(
        element,
        'timeoffset',
        p,
        0,
        blockDuration === undefined ? 0 : -limits.seconds,
      )
      const offsetSeconds = startSeconds + offset
      if (offsetSeconds < 0) fail(p, 'The message starts before the workout.')
      if (blockDuration !== undefined && offset >= blockDuration)
        warn(
          p,
          'The message was attached to a later interval at its original workout time.',
        )
      events.push({
        element,
        path: p,
        blockStartSeconds: startSeconds,
        blockOffsetSeconds: offset,
        offsetSeconds,
      })
    }
  }
  const intervalAt = (offsetSeconds: number) =>
    timeline.find(
      ({ step, startSeconds }) =>
        offsetSeconds >= startSeconds &&
        offsetSeconds < startSeconds + step.durationSeconds!,
    )
  const attachMessages = () => {
    const offsets = [
      ...new Set(events.map((event) => event.offsetSeconds)),
    ].sort((a, b) => a - b)
    const nextOffsets = new Map(
      offsets.map((offset, index) => [
        offset,
        offsets[index + 1] ?? totalSeconds,
      ]),
    )
    for (const event of events) {
      const { element, path: p, offsetSeconds: offset } = event
      const interval = intervalAt(offset)
      if (!interval) return fail(p, 'The message starts outside the workout.')
      const { step, startSeconds } = interval
      if (step.type === 'freeRide')
        fail(
          p,
          'Messages on free rides cannot yet be represented by the native format. Move the message to a targeted interval.',
        )
      const localOffset =
          event.blockOffsetSeconds - (startSeconds - event.blockStartSeconds),
        remaining = step.durationSeconds! - localOffset
      const display = hasAttribute(element, 'duration')
        ? value(element, 'duration', p)
        : Math.min(
            remaining,
            Math.max(1, Math.min(10, nextOffsets.get(offset)! - offset)),
          )
      if (display < 1 || display > remaining)
        fail(
          p,
          'Message display duration must be at least one second and fit inside one interval. Shorten it or split it at the interval boundary.',
        )
      const message = attribute(element, 'message')
      if (!message?.trim()) fail(p, 'A nonempty message attribute is required.')
      const prompt = {
        id: newId(),
        anchor: 'start' as const,
        offsetSeconds: localOffset,
        text: message!,
        displayDurationSeconds: display,
      }
      ;(step.prompts ??= []).push(prompt)
    }
  }

  const globalMessages: Element[] = []
  for (const [index, element] of Array.from(workout.children).entries()) {
    const stepTag = tag(element)
    const path = `ZWO/workout/${element.tagName}[${index + 1}]`
    if (stepTag === 'textevent') {
      globalMessages.push(element)
      continue
    }
    // `units` has producer-specific meanings; guessing can multiply power targets.
    if (hasAttribute(element, 'units'))
      fail(
        `${path}@units`,
        'Explicit ZWO units are unsupported. Import FTP-ratio cycling targets without this attribute.',
      )
    const textEvents = children(element, path)
    const startSeconds = totalSeconds
    if (stepTag === 'intervalst') {
      attrs(
        element,
        [
          'Repeat',
          'OnDuration',
          'OffDuration',
          'OnPower',
          'OffPower',
          'PowerOnLow',
          'PowerOnHigh',
          'PowerOffLow',
          'PowerOffHigh',
          'Cadence',
          'CadenceLow',
          'CadenceHigh',
          'CadenceResting',
          'pace',
        ],
        path,
        presentation,
      )
      const repeat = value(element, 'Repeat', path)
      if (!Number.isInteger(repeat) || repeat < 1 || repeat > 1000)
        fail(path, 'Repeat must be a whole number from 1 to 1000.')
      const onDuration = intervalSeconds(element, 'OnDuration', path),
        offDuration = intervalSeconds(element, 'OffDuration', path, true)
      const onPower = power(
        element,
        path,
        false,
        'OnPower',
        'PowerOnLow',
        'PowerOnHigh',
      )
      const offPower = power(
        element,
        path,
        false,
        'OffPower',
        'PowerOffLow',
        'PowerOffHigh',
      )
      checkPace(element, path, !!onPower && (offDuration === 0 || !!offPower))
      if (!onPower || (offDuration > 0 && !offPower))
        fail(
          path,
          'OnPower and OffPower (or complete ranges) are required for nonempty phases.',
        )
      const onCadence = cadence(element, path)
      const resting = hasAttribute(element, 'CadenceResting')
        ? value(element, 'CadenceResting', path)
        : undefined
      const offCadence =
        resting === undefined || resting === 0 ? undefined : { target: resting }
      const phases = [makeStep(onDuration, 'Work', onPower, onCadence)]
      if (offDuration)
        phases.push(makeStep(offDuration, 'Recovery', offPower, offCadence))
      budget(phases.length * repeat, (onDuration + offDuration) * repeat, path)
      if (textEvents.length) {
        // Offsets span the containing IntervalsT block, not each on/off phase.
        const expanded = Array.from({ length: repeat }, () =>
          phases.map((s) => ({ ...structuredClone(s), id: newId() })),
        ).flat()
        collectMessages(
          textEvents,
          startSeconds,
          path,
          (onDuration + offDuration) * repeat,
        )
        addSteps(expanded, startSeconds)
        document.sequence.push(...expanded)
        warn(
          path,
          'Repeat expanded to independent intervals to retain message timing. Message offsets are measured from the start of the entire repeat block; review them in the designer.',
        )
      } else {
        const definition = {
          id: newId(),
          name: `Intervals ${index + 1}`,
          intervals: phases,
        }
        document.blockDefinitions.push(definition)
        // Off is a child, not between-repetition recovery: ZWO includes the final off phase.
        document.sequence.push({
          id: newId(),
          type: 'block',
          blockRef: definition.id,
          repeatCount: repeat,
        })
      }
    } else if (
      [
        'steadystate',
        'solidstate',
        'warmup',
        'cooldown',
        'ramp',
        'freeride',
      ].includes(stepTag)
    ) {
      const free = stepTag === 'freeride'
      const ramp = ['warmup', 'cooldown', 'ramp'].includes(stepTag)
      attrs(
        element,
        [
          'Duration',
          'Power',
          'PowerLow',
          'PowerHigh',
          'Cadence',
          'CadenceLow',
          'CadenceHigh',
          'pace',
          'name',
        ],
        path,
        presentation,
      )
      const duration = intervalSeconds(element, 'Duration', path),
        p = power(element, path, ramp),
        c = cadence(element, path)
      checkPace(element, path, !!p && !free)
      if (free && p)
        fail(
          path,
          'A free ride with a power prescription is ambiguous and cannot be imported.',
        )
      if (!free && !p && !c)
        fail(
          path,
          'A power or cadence target is required; no target will be invented.',
        )
      if (free && c)
        warn(
          path,
          'Free ride converted to a cadence-only interval, retaining the cadence guidance without prescribing power.',
        )
      const label =
        attribute(element, 'name') ??
        { warmup: 'Warm-up', cooldown: 'Cool-down', ramp: 'Ramp' }[stepTag] ??
        (free ? 'Free ride' : 'Steady')
      const step = makeStep(duration, label, p, c)
      budget(1, duration, path)
      collectMessages(textEvents, startSeconds, path, duration)
      addSteps([step], startSeconds)
      document.sequence.push(step)
    } else
      fail(
        path,
        `Unsupported ${element.tagName} step. No intervals were skipped or saved.`,
      )
    if (
      document.sequence.length > 2048 ||
      document.blockDefinitions.length > 128
    )
      fail(
        path,
        'Conversion exceeds native limits (2,048 sequence items or 128 block definitions). Split the workout.',
      )
  }
  collectMessages(globalMessages, 0, 'ZWO/workout')
  const outsideWorkout = events.find(
    (event) => event.offsetSeconds >= totalSeconds,
  )
  if (outsideWorkout)
    fail(outsideWorkout.path, 'The message starts outside the workout.')
  // Compact repeats leave gaps in the timeline until a message needs a specific occurrence.
  if (
    globalMessages.length ||
    events.some((event) => !intervalAt(event.offsetSeconds))
  ) {
    const validated = parseNative(JSON.stringify(document)).document
    const expanded = compileWorkout(validated).occurrences.map((o) => ({
      ...o.interval,
      id: newId(),
    }))
    if (expanded.length > 2048)
      fail(
        'ZWO/workout',
        'Attaching messages requires expansion beyond 2,048 intervals. Split the workout.',
      )
    timeline = []
    addSteps(expanded, 0)
    document.sequence = expanded
    document.blockDefinitions = []
    warn(
      'ZWO/workout',
      globalMessages.length
        ? 'Workout-level messages were attached to independent intervals at their timeline offsets.'
        : 'Repeat blocks were expanded to retain the timing of messages outside their containing blocks.',
    )
  }
  attachMessages()
  // Reuse every native semantic/resource check, including the converted byte size.
  const result = parseNative(JSON.stringify(document))
  return {
    document: result.document,
    warnings: [...warnings, ...result.warnings],
  }
}

export async function readWorkoutFile(file: File): Promise<{
  document: WorkoutDocument
  warnings: Issue[]
  importFileHash: string
}> {
  if (!/\.(cgw|json|zwo)$/i.test(file.name))
    throw new Error('Choose a CoreGrind .cgw/.json or Zwift .zwo file.')
  if (file.size > limits.bytes)
    throw new Error('Each file must be at most 256 KiB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  // Accept UTF-16 BOMs, used by some ZWO exporters, without replacing invalid bytes.
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8'
  let source: string
  try {
    source = new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    throw new Error(
      'The file has invalid text encoding. Save it as UTF-8 or UTF-16 with a byte-order mark.',
    )
  }
  const declared = source
    .match(/^\s*<\?xml\s[^?]*encoding\s*=\s*["']([^"']+)["']/i)?.[1]
    ?.toLowerCase()
  if (
    declared &&
    !(
      (declared === 'utf-8' && encoding === 'utf-8') ||
      (declared === 'utf-16' && encoding !== 'utf-8') ||
      declared === encoding
    )
  )
    throw new Error(
      'The XML encoding declaration does not match supported UTF-8 or BOM-marked UTF-16 input.',
    )
  const parsed = /\.zwo$/i.test(file.name)
    ? parseZwo(source, file.name)
    : parseNative(source)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const importFileHash = Array.from(hash, (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  return { ...parsed, importFileHash }
}
