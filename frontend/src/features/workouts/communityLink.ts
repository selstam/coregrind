export const communityPath = (id: string) => `/library/community/${id}`

export async function copyCommunityLink(id: string): Promise<string> {
  const url = new URL(communityPath(id), window.location.origin).href
  try {
    await navigator.clipboard.writeText(url)
    return 'Link copied.'
  } catch {
    return url
  }
}
