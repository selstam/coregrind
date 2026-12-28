import { isSettingsPath } from '../settings/sections'
import { isAdminPath } from './adminSections'

const managementPaths =
  /^\/(?:calendar|devices|social|library(?:\/(?:new|blocks(?:\/new)?|import|recycle-bin))?|rides|settings\/invitations\/?)$/i
const resourcePath =
  /^\/(?:library|rides(?:\/local)?)\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
const workoutEditPath =
  /^\/library\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\/edit$/i

function isManagementLocation(pathname: string) {
  return (
    pathname === '/' ||
    isAdminPath(pathname) ||
    isSettingsPath(pathname) ||
    managementPaths.test(pathname) ||
    resourcePath.test(pathname) ||
    workoutEditPath.test(pathname)
  )
}

export function readManagementLocation(ownerId: string): string {
  try {
    const saved = localStorage.getItem(
      `coregrind:management-location:${ownerId}`,
    )
    if (saved && isManagementLocation(saved)) return saved
  } catch {
    // Browser storage can be disabled. The dashboard is still available.
  }
  return '/'
}

export function rememberManagementLocation(ownerId: string, pathname: string) {
  if (!isManagementLocation(pathname)) return
  try {
    localStorage.setItem(`coregrind:management-location:${ownerId}`, pathname)
  } catch {
    // Remembering navigation is optional.
  }
}
