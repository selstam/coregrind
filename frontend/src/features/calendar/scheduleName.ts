/**
 * CoreGrind's own workouts are named "CoreGrind - <island>". In schedule views the prefix repeats on every
 * card, so only the distinguishing part is shown. Library, ride history and the training screen keep full names.
 */
export function scheduleName(name: string): string {
  const short = name.replace(/^CoreGrind\s*[-–—:]\s*/i, '').trim()
  return short === '' ? name : short
}
