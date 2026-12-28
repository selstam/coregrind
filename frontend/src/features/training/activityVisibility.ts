export type ActivityVisibility = 'public' | 'friends' | 'private'

export function isActivityVisibility(
  value: unknown,
): value is ActivityVisibility {
  return value === 'public' || value === 'friends' || value === 'private'
}
