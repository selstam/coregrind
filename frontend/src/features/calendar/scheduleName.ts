/**
 * CoreGrind's own workouts are named "CoreGrind - <island>". In schedule views the prefix repeats on every
 * card, so only the distinguishing part is shown. Library, ride history and the training screen keep full names.
 */
export function scheduleName(name: string): string {
  const short = name.replace(/^CoreGrind\s*[-–—:]\s*/i, '').trim()
  return short === '' ? name : short
}

/** The full name for a tooltip when a card drops the prefix or cuts the name off, and otherwise no tooltip. */
export function shortenedNameTitle(
  name: string,
  { scrollHeight, clientHeight }: Pick<HTMLElement, 'scrollHeight' | 'clientHeight'>,
): string {
  return scheduleName(name) !== name || scrollHeight > clientHeight + 1 ? name : ''
}
