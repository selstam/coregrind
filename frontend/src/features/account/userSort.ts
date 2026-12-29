export type UserSort = 'name' | 'email' | 'signIn' | 'workout'

export function nextUserSort(current: string, column: UserSort) {
  const ascending = `${column}Asc`
  const descending = `${column}Desc`
  return current === ascending ? descending : current === descending ? '' : ascending
}

export function canGoNextUserPage(isPlaceholderData: boolean, hasNextPage: boolean) {
  return !isPlaceholderData && hasNextPage
}
