import type { Definition, Step, WorkoutDocument } from './types.js'
import { compileWorkout } from './compiler.js'
import { validateDocument } from './validate.js'
import { limits } from './types.js'

export const newId = () => globalThis.crypto.randomUUID()
export function newDocument(
  kind: 'workout' | 'block' = 'workout',
): WorkoutDocument {
  const document: WorkoutDocument = {
    schemaVersion: 2,
    documentType: kind,
    name: '',
    sport: 'cycling',
    blockDefinitions: [],
    sequence: [],
  }
  if (kind === 'block') {
    const b = { id: newId(), name: 'New block', intervals: [] }
    document.blockDefinitions.push(b)
    document.sequence.push({
      id: newId(),
      type: 'block',
      blockRef: b.id,
      repeatCount: 1,
    })
  }
  return document
}
export function newInterval(preset = 'Steady'): Step {
  const values: Record<string, [number, number | null, number | null]> = {
    Steady: [300, 0.75, 0.75],
    Ramp: [300, 0.5, 0.75],
    'Free ride': [300, null, null],
    'Warm-up': [600, 0.4, 0.65],
    Recovery: [180, 0.5, 0.5],
    'Cool-down': [300, 0.6, 0.35],
    Sprint: [30, 1.5, 1.5],
  }
  const [durationSeconds, a, b] = values[preset] ?? values.Steady
  return {
    id: newId(),
    type: a === null ? 'freeRide' : a === b ? 'steady' : 'ramp',
    name: preset,
    nameMode: 'auto',
    durationSeconds,
    ...(a === null
      ? {}
      : {
          power:
            a === b
              ? { unit: 'ftp', target: a }
              : { unit: 'ftp', start: a, end: b! },
        }),
  }
}
export function findStep(
  document: WorkoutDocument,
  id: string,
): Step | undefined {
  for (const s of document.sequence) {
    if (s.id === id) return s
    if (s.recoveryBetweenRepetitions?.id === id)
      return s.recoveryBetweenRepetitions
  }
  return document.blockDefinitions
    .flatMap((b) => b.intervals)
    .find((s) => s.id === id)
}
export function definitionOf(
  document: WorkoutDocument,
  instance: Step,
): Definition | undefined {
  return document.blockDefinitions.find(
    (b) => b.id.toLowerCase() === instance.blockRef?.toLowerCase(),
  )
}

export function stepDuration(
  document: WorkoutDocument,
  step: Step,
): number | null {
  if (step.type !== 'block')
    return Number.isFinite(step.durationSeconds) && step.durationSeconds! > 0
      ? step.durationSeconds!
      : null
  const definition = definitionOf(document, step),
    repeats = step.repeatCount
  if (
    !definition ||
    !repeats ||
    !Number.isInteger(repeats) ||
    repeats < 1 ||
    definition.intervals.some(
      (i) => !Number.isFinite(i.durationSeconds) || i.durationSeconds! <= 0,
    )
  )
    return null
  const recovery = step.recoveryBetweenRepetitions
    ? stepDuration(document, step.recoveryBetweenRepetitions)
    : 0
  if (recovery === null) return null
  const total =
    definition.intervals.reduce((sum, i) => sum + i.durationSeconds!, 0) *
      repeats +
    recovery * (repeats - 1)
  return Number.isFinite(total) ? total : null
}
export function cleanDocument(document: WorkoutDocument): WorkoutDocument {
  const used = new Set(
    document.sequence
      .filter((s) => s.type === 'block')
      .map((s) => s.blockRef?.toLowerCase()),
  )
  return {
    ...document,
    blockDefinitions: document.blockDefinitions.filter((b) =>
      used.has(b.id.toLowerCase()),
    ),
  }
}
export function replaceStep(
  document: WorkoutDocument,
  step: Step,
): WorkoutDocument {
  const d = structuredClone(document)
  d.sequence = d.sequence.map((s) =>
    s.id === step.id
      ? step
      : {
          ...s,
          ...(s.recoveryBetweenRepetitions?.id === step.id
            ? { recoveryBetweenRepetitions: step }
            : {}),
        },
  )
  d.blockDefinitions = d.blockDefinitions.map((b) => ({
    ...b,
    intervals: b.intervals.map((s) => (s.id === step.id ? step : s)),
  }))
  return d
}
export function insertStep(
  document: WorkoutDocument,
  step: Step,
  after?: string,
): WorkoutDocument {
  const d = structuredClone(document)
  const b = d.blockDefinitions.find((b) =>
    b.intervals.some((s) => s.id === after),
  )
  const list = b && step.type !== 'block' ? b.intervals : d.sequence
  const selected = list.findIndex((s) => s.id === after)
  list.splice(selected < 0 ? list.length : selected + 1, 0, step)
  return d
}
export function removeStep(
  document: WorkoutDocument,
  id: string,
): WorkoutDocument {
  const d = structuredClone(document)
  d.sequence = d.sequence
    .filter((s) => s.id !== id)
    .map((s) => {
      if (s.recoveryBetweenRepetitions?.id !== id) return s
      const copy = { ...s }
      delete copy.recoveryBetweenRepetitions
      return copy
    })
  d.blockDefinitions.forEach((b) => {
    b.intervals = b.intervals.filter((s) => s.id !== id)
  })
  return cleanDocument(d)
}
export function moveStep(
  document: WorkoutDocument,
  id: string,
  delta: number,
): WorkoutDocument {
  const d = structuredClone(document)
  const list = d.sequence.some((s) => s.id === id)
    ? d.sequence
    : d.blockDefinitions.find((b) => b.intervals.some((s) => s.id === id))
        ?.intervals
  if (!list) return d
  const index = list.findIndex((s) => s.id === id),
    target = index + delta
  if (target >= 0 && target < list.length)
    [list[index], list[target]] = [list[target], list[index]]
  return d
}
export function cloneInterval(step: Step): Step {
  return {
    ...structuredClone(step),
    id: newId(),
    ...(step.prompts
      ? { prompts: step.prompts.map((p) => ({ ...p, id: newId() })) }
      : {}),
  }
}
export function cloneDocument(document: WorkoutDocument): WorkoutDocument {
  const d = structuredClone(document),
    remap = new Map<string, string>()
  const id = (old: string) => {
    const k = old.toLowerCase()
    if (!remap.has(k)) remap.set(k, newId())
    return remap.get(k)!
  }
  const step = (s: Step): Step => ({
    ...s,
    id: id(s.id),
    ...(s.blockRef ? { blockRef: id(s.blockRef) } : {}),
    ...(s.prompts
      ? { prompts: s.prompts.map((p) => ({ ...p, id: id(p.id) })) }
      : {}),
    ...(s.recoveryBetweenRepetitions
      ? { recoveryBetweenRepetitions: step(s.recoveryBetweenRepetitions) }
      : {}),
  })
  d.blockDefinitions = d.blockDefinitions.map((b) => ({
    ...b,
    id: id(b.id),
    intervals: b.intervals.map(step),
  }))
  d.sequence = d.sequence.map(step)
  delete d.coreGrindFtpTest
  return d
}
export function duplicateStep(
  document: WorkoutDocument,
  id: string,
  linked = false,
): WorkoutDocument {
  let d = structuredClone(document)
  const original = findStep(d, id)
  if (!original) return d
  const copy = cloneInterval(original)
  if (original.type === 'block' && !linked) {
    const definition = definitionOf(d, original)!
    const cloned = {
      ...definition,
      id: newId(),
      intervals: definition.intervals.map(cloneInterval),
    }
    d.blockDefinitions.push(cloned)
    copy.blockRef = cloned.id
  }
  if (copy.recoveryBetweenRepetitions)
    copy.recoveryBetweenRepetitions = cloneInterval(
      copy.recoveryBetweenRepetitions,
    )
  d = insertStep(d, copy, id)
  return d
}
export function makeIndependent(
  document: WorkoutDocument,
  id: string,
): WorkoutDocument {
  const d = structuredClone(document),
    instance = d.sequence.find((s) => s.id === id)
  if (!instance || instance.type !== 'block') return d
  const definition = definitionOf(d, instance)!
  const clone = {
    ...definition,
    id: newId(),
    intervals: definition.intervals.map(cloneInterval),
  }
  d.blockDefinitions.push(clone)
  instance.blockRef = clone.id
  return cleanDocument(d)
}
export function groupIntervals(
  document: WorkoutDocument,
  selected: string[],
): WorkoutDocument {
  const indexes = document.sequence.flatMap((s, i) =>
    selected.includes(s.id) ? [i] : [],
  )
  if (
    indexes.length < 2 ||
    indexes.length !== selected.length ||
    indexes.at(-1)! - indexes[0] + 1 !== indexes.length ||
    indexes.some((i) => document.sequence[i].type === 'block')
  )
    throw new Error(
      'Select at least two consecutive top-level ordinary intervals.',
    )
  const d = structuredClone(document),
    definition: Definition = { id: newId(), name: 'New block', intervals: [] }
  definition.intervals = d.sequence.splice(indexes[0], indexes.length, {
    id: newId(),
    type: 'block',
    blockRef: definition.id,
    repeatCount: 1,
  })
  d.blockDefinitions.push(definition)
  return d
}
export function ungroup(
  document: WorkoutDocument,
  id: string,
): WorkoutDocument {
  const d = structuredClone(document),
    instance = d.sequence.find((s) => s.id === id)
  if (!instance || instance.type !== 'block') return d
  const plan = compileWorkout({
    ...d,
    documentType: 'workout',
    name: d.name || 'Draft',
    sequence: [instance],
    blockDefinitions: d.blockDefinitions.filter(
      (b) => b.id.toLowerCase() === instance.blockRef?.toLowerCase(),
    ),
  })
  d.sequence.splice(
    d.sequence.indexOf(instance),
    1,
    ...plan.occurrences.map((o) => cloneInterval(o.interval)),
  )
  return cleanDocument(d)
}
export function blockSnapshot(
  document: WorkoutDocument,
  id: string,
): WorkoutDocument {
  const instance = document.sequence.find((s) => s.id === id)!,
    definition = definitionOf(document, instance)!
  return cloneDocument({
    schemaVersion: 2,
    documentType: 'block',
    name: definition.name,
    sport: 'cycling',
    ...(document.tolerance
      ? { tolerance: structuredClone(document.tolerance) }
      : {}),
    blockDefinitions: [definition],
    sequence: [instance],
  })
}
export function insertBlock(
  document: WorkoutDocument,
  block: WorkoutDocument,
  after?: string,
): WorkoutDocument {
  const clone = cloneDocument(block)
  return insertStep(
    {
      ...document,
      blockDefinitions: [
        ...document.blockDefinitions,
        ...clone.blockDefinitions,
      ],
    },
    clone.sequence[0],
    after,
  )
}
export function hasContent(document: WorkoutDocument) {
  return (
    document.sequence.some((s) => s.type !== 'block') ||
    document.blockDefinitions.some((b) => b.intervals.length > 0)
  )
}
export function parseNative(text: string): {
  document: WorkoutDocument
  warnings: ReturnType<typeof validateDocument>
} {
  if (new TextEncoder().encode(text).length > limits.bytes)
    throw new Error('Native files must be at most 256 KiB.')
  const stack: (Set<string> | null)[] = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '{' || c === '[') {
      stack.push(c === '{' ? new Set() : null)
      if (stack.length > 16)
        throw new Error('Native JSON nesting must not exceed 16 levels.')
    } else if (c === '}' || c === ']') stack.pop()
    else if (c === '"') {
      const start = i
      for (i++; i < text.length; i++) {
        if (text[i] === '\\') i++
        else if (text[i] === '"') break
      }
      let next = i + 1
      while (/\s/.test(text[next] ?? '') && next < text.length) next++
      if (text[next] === ':' && stack.at(-1)) {
        const key: string = JSON.parse(text.slice(start, i + 1)),
          keys = stack.at(-1)!
        if (keys.has(key))
          throw new Error(
            'Native JSON contains duplicate property names. Resolve them before importing.',
          )
        keys.add(key)
      }
    }
  }
  const raw: unknown = JSON.parse(text)
  const issues = validateDocument(raw)
  if (issues.some((i) => i.severity === 'error'))
    throw new Error(
      issues
        .filter((i) => i.severity === 'error')
        .map((i) => `${i.path}: ${i.message}`)
        .slice(0, 6)
        .join('\n'),
    )
  // Optional JSON null means absent on both implementations; normalize the portable envelope.
  const document = JSON.parse(
    JSON.stringify(raw, (_key, value) => (value === null ? undefined : value)),
  ) as WorkoutDocument
  return {
    document: cloneDocument(document),
    warnings: issues.filter((i) => i.severity === 'warning'),
  }
}
export function nativeText(document: WorkoutDocument): string {
  if (validateDocument(document).some((i) => i.severity === 'error'))
    throw new Error('Correct document errors before exporting.')
  const pretty = JSON.stringify(document, null, 2) + '\n'
  const compact = JSON.stringify(document)
  const text =
    new TextEncoder().encode(pretty).length <= limits.bytes ? pretty : compact
  if (new TextEncoder().encode(text).length > limits.bytes)
    throw new Error(
      'Native exports must fit the 256 KiB import limit. Reduce the document size.',
    )
  return text
}

export interface History {
  past: WorkoutDocument[]
  present: WorkoutDocument
  future: WorkoutDocument[]
}
export function changeHistory(
  history: History,
  next: WorkoutDocument,
): History {
  const past = [...history.past, history.present].slice(-50)
  let bytes = past.reduce((sum, d) => sum + JSON.stringify(d).length * 2, 0)
  while (bytes > 8 * 1024 * 1024 && past.length)
    bytes -= JSON.stringify(past.shift()!).length * 2
  return { past, present: next, future: [] }
}
