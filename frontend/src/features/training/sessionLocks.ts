const compatibilityLock = 'coregrind-active-training'
const actorLock = 'coregrind-training-runtime'

/** Hold a Web Lock until explicitly released; never wait behind another tab. */
async function reserve(name: string, mode: LockMode, message: string) {
  if (!navigator.locks)
    throw new Error(
      'Exclusive local recording access is unavailable in this browser.',
    )
  return new Promise<() => void>((resolve, reject) => {
    void navigator.locks
      .request(name, { mode, ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error(message)
        await new Promise<void>((release) => resolve(release))
      })
      .catch(reject)
  })
}

function recordingLock(ownerId: string, id: string) {
  return `coregrind-training-record:${JSON.stringify([ownerId, id])}`
}

async function reserveRecording(ownerId: string, id: string, actor: boolean) {
  const releases: (() => void)[] = []
  const release = () => {
    while (releases.length) releases.pop()!()
  }
  try {
    // Older tabs hold this lock exclusively. Shared access keeps them from
    // racing newer actors/discards while allowing unrelated record deletion.
    releases.push(
      await reserve(
        compatibilityLock,
        'shared',
        'Another CoreGrind tab is using an older session lock. Return to that tab and finish or discard its session, then close or reload it before retrying.',
      ),
    )
    if (actor)
      releases.push(
        await reserve(
          actorLock,
          'exclusive',
          'Another CoreGrind tab has an active session. Return to that tab or close it before recovering here.',
        ),
      )
    releases.push(
      await reserve(
        recordingLock(ownerId, id),
        'exclusive',
        'This session is open in another CoreGrind tab. Return to that tab to pause and discard it, or close that tab before retrying here.',
      ),
    )
    return release
  } catch (error) {
    release()
    throw error
  }
}

export const reserveTrainingSession = (ownerId: string, id: string) =>
  reserveRecording(ownerId, id, true)

export async function withInactiveRecording<T>(
  ownerId: string,
  id: string,
  action: () => Promise<T>,
) {
  const release = await reserveRecording(ownerId, id, false)
  try {
    return await action()
  } finally {
    release()
  }
}
