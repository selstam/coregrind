import { useState } from 'react'
import { formatDuration } from '@coregrind/workout-core'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  activityKey,
  decideActivityFtp,
  fetchActivityFtp,
  type ActivityFtpAssessment,
} from '../../api/activities'

export function ActivityFtpCard({
  ownerId,
  id,
  locale,
}: {
  ownerId: string
  id: string
  locale?: string
}) {
  const client = useQueryClient()
  const key = [...activityKey, ownerId, id, 'ftp']
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchActivityFtp(ownerId, id, signal),
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const result = query.data
  const assessment = result?.assessment
  if (!assessment || !result) return null

  const current = result.currentFtpWatts
  const dedicated =
    assessment.method === 'ftp-ramp' ||
    assessment.method === 'ftp-20-minute' ||
    assessment.method === 'baseline' ||
    assessment.method === 'power-profile'
  if (assessment.state === 'dismissed' && !dedicated) return null
  const watts = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 })
  const act = async (action: Parameters<typeof decideActivityFtp>[2]) => {
    if (current === null) return
    setBusy(true)
    setError('')
    try {
      const updated = await decideActivityFtp(ownerId, id, action, current)
      client.setQueryData(key, updated)
      await client.invalidateQueries({ queryKey: activityKey })
      if (action === 'accept')
        await client.invalidateQueries({ queryKey: ['profile'] })
    } catch (problem) {
      setError((problem as Error).message)
      await query.refetch()
    } finally {
      setBusy(false)
    }
  }
  if (
    assessment.state === 'invalid' ||
    !assessment.effort ||
    assessment.proposedWatts === null
  )
    return (
      <section className="studio-panel">
        <h2>FTP test result</h2>
        <p>{assessment.reason}</p>
        <AssessmentDetails assessment={assessment} watts={watts} />
      </section>
    )

  const effort = assessment.effort
  const proposed = watts.format(assessment.proposedWatts)
  const asking =
    assessment.state === 'confirm' &&
    current !== null &&
    (assessment.proposedWatts - current >= 5 ||
      (assessment.proposedWatts - current) * 100 >= current * 3)
  const offered = result.canUpdate && current !== null
  const accepted = assessment.state === 'accepted'
  if (!dedicated && !asking && !offered && !accepted) return null

  const heading = offered
    ? 'Nice work! New FTP estimate'
    : accepted
      ? 'FTP updated'
      : dedicated
        ? 'FTP test result'
        : 'FTP effort'
  const method = {
    'ftp-ramp': 'Ramp test',
    'ftp-20-minute': '20-minute test',
    baseline: 'Baseline Test',
    'power-profile': 'Power Profile Test',
    hour: '60-minute effort',
    twentyMinuteEffort: '20-minute effort',
  }[assessment.method]
  const mode =
    assessment.trainerMode &&
    {
      erg: 'ERG',
      manual: 'Manual resistance',
      mixed: 'Mixed trainer control',
    }[assessment.trainerMode]
  const increase = offered
    ? watts.format(assessment.proposedWatts - Math.round(current))
    : null

  return (
    <section
      className={offered ? 'activity-ftp activity-ftp--offer' : 'activity-ftp'}
      aria-label="FTP assessment"
    >
      <header className="activity-ftp__heading">
        {offered && (
          <span className="activity-ftp__icon" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M7 3h10v7a5 5 0 0 1-10 0V3ZM7 5H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4m-5 4v5m-4 0h8" />
            </svg>
          </span>
        )}
        <h2>{heading}</h2>
      </header>
      <div className="activity-ftp__body">
        {!asking && (
          <div>
            <div className="activity-ftp__values">
              <strong className="activity-ftp__estimate">
                {proposed} <span>W</span>
              </strong>
              {increase !== null && (
                <span className="activity-ftp__increase">+{increase} W</span>
              )}
            </div>
            {current !== null && !accepted && (
              <p className="activity-ftp__current">
                Current FTP {watts.format(current)} W
              </p>
            )}
          </div>
        )}
        <div className="activity-ftp__details">
          <p>
            {method}
            {mode && <> · {mode}</>}
          </p>
          <p>
            {watts.format(effort.averageWatts)} W average
            <span className="activity-ftp__time">
              {' '}
              · {formatDuration(effort.startSeconds)}–
              {formatDuration(effort.endSeconds)}
            </span>
          </p>
          <AssessmentDetails assessment={assessment} watts={watts} />
        </div>
      </div>
      {asking && (
        <div className="activity-ftp__footer">
          <p>Was this close to your best possible 20-minute effort?</p>
          <div className="studio-actions">
            <button disabled={busy} onClick={() => void act('confirm')}>
              Yes
            </button>
            <button disabled={busy} onClick={() => void act('dismiss')}>
              No
            </button>
          </div>
        </div>
      )}
      {offered && (
        <div className="studio-actions activity-ftp__footer">
          <button
            className="primary-button"
            disabled={busy}
            onClick={() => void act('accept')}
          >
            Update FTP to {proposed} W
          </button>
          <button
            className="secondary-button"
            disabled={busy}
            onClick={() => void act('dismiss')}
          >
            Keep {watts.format(current)} W
          </button>
        </div>
      )}
      {error && (
        <p className="studio-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

const profileLabel = (seconds: number) =>
  seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`

/** Power-profile points and heart-rate results of the assessment tests. */
function AssessmentDetails({
  assessment,
  watts,
}: {
  assessment: NonNullable<ActivityFtpAssessment['assessment']>
  watts: Intl.NumberFormat
}) {
  const { profile, heartRate } = assessment
  if (!profile?.length && !heartRate) return null
  return (
    <dl className="activity-ftp__profile">
      {profile?.map((point) => (
        <div key={point.durationSeconds}>
          <dt>{profileLabel(point.durationSeconds)}</dt>
          <dd>
            {point.effort
              ? `${watts.format(point.effort.averageWatts)} W`
              : point.reason}
          </dd>
        </div>
      ))}
      {heartRate && (
        <>
          {heartRate.peakBpm !== null && (
            <div>
              <dt>Peak heart rate</dt>
              <dd>{watts.format(heartRate.peakBpm)} bpm</dd>
            </div>
          )}
          <div>
            <dt>Threshold heart rate</dt>
            <dd>
              {heartRate.thresholdBpm !== null
                ? `${watts.format(heartRate.thresholdBpm)} bpm`
                : heartRate.reason}
            </dd>
          </div>
          {heartRate.ftpWatts !== null && (
            <div>
              <dt>FTP at the heart-rate limit</dt>
              <dd>{watts.format(heartRate.ftpWatts)} W</dd>
            </div>
          )}
        </>
      )}
    </dl>
  )
}
