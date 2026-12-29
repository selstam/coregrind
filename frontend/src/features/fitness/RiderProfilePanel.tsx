import { useCallback } from 'react'
import { Link } from 'react-router-dom'
import type { PowerCurve } from '../../api/fitness'
import { Chart } from '../../components/charts/Chart'
import type { ChartTheme } from '../../components/charts/chartTheme'
import { InfoTip } from '../../components/InfoTip'
import { displayDate } from '../calendar/calendarDates'
import {
  groupLabels,
  referenceLabel,
  riderProfileAxes,
  riderProfileOption,
  riderTypeSummary,
  spokeName,
} from './riderProfile'
import { ChevronDown } from 'lucide-react'
import { Icon } from '../../components/Icon'

const round = (value: number) => Math.round(value)
const shortDate = (date: string) =>
  displayDate(date.slice(0, 10), { day: 'numeric', month: 'short' })

const methods: Record<string, string> = {
  'ftp-ramp': 'Ramp test',
  'ftp-20-minute': '20-minute test',
  baseline: 'Baseline Test',
  'power-profile': 'Power Profile Test',
  hour: '60-minute effort',
  twentyMinuteEffort: '20-minute effort',
}

/** The same rule as an FTP update after a ride: at least 5 W or 3 % higher. */
const qualifies = (proposed: number, current: number) =>
  proposed > current &&
  (proposed - current >= 5 || (proposed - current) * 100 >= current * 3)

function ftpSource(ftp: NonNullable<PowerCurve['ftp']>) {
  if (ftp.status === 'estimated') return 'Estimated'
  if (ftp.status !== 'known') return 'Not confirmed'
  const method = ftp.method && methods[ftp.method]
  const when = ftp.changedAt ? ` ${shortDate(ftp.changedAt)}` : ''
  return method ? `${method}${when}` : `Known${when}`
}

/** FTP, estimated FTP and CP, then the rider type from the rider's own power profile (ADR 0044). */
export function RiderProfilePanel({ curve }: { curve: PowerCurve }) {
  const { ftp, estimatedFtp, criticalPower: cp, riderType: profile } = curve
  const summary = profile ? riderTypeSummary(profile) : null
  const option = useCallback(
    (theme: ChartTheme) => riderProfileOption(profile!, theme),
    [profile],
  )
  const offer = estimatedFtp && ftp && qualifies(estimatedFtp.watts, ftp.watts)

  return (
    <section
      className="studio-panel fitness-panel rider-profile"
      aria-labelledby="rider-profile-title"
    >
      <h2 id="rider-profile-title">Rider profile</h2>
      <dl className="rider-profile__values">
        <div>
          <dt>
            FTP
            <InfoTip label="FTP">
              Functional threshold power: about the highest power you can hold
              for an hour. It sets the targets of every workout. CoreGrind only
              changes it when you accept an update after a ride.
            </InfoTip>
          </dt>
          <dd>
            <strong>{ftp ? `${round(ftp.watts)} W` : '—'}</strong>
            <span>{ftp ? ftpSource(ftp) : 'Set it in Settings'}</span>
          </dd>
        </div>
        <div>
          <dt>
            Estimated FTP
            <InfoTip label="estimated FTP">
              95 % of your best 20 minutes in this period. It is only a
              suggestion: your FTP changes when you accept an update after a
              ride.
            </InfoTip>
          </dt>
          <dd>
            <strong>
              {estimatedFtp ? `${round(estimatedFtp.watts)} W` : '—'}
            </strong>
            <span>
              {!estimatedFtp ? (
                'Needs a 20-minute effort'
              ) : offer ? (
                <Link to={`/rides/${estimatedFtp.activityId}`}>
                  Higher than your FTP: review the ride
                </Link>
              ) : (
                <Link to={`/rides/${estimatedFtp.activityId}`}>
                  Best 20 min, {shortDate(estimatedFtp.date)}
                </Link>
              )}
            </span>
          </dd>
        </div>
        <div>
          <dt>
            CP · W′
            <InfoTip label="CP and W′">
              Critical power (CP) is the power you can sustain for a long time
              without tiring quickly. W′ is the energy you have above it for
              attacks and sprints. Both are fitted to your best efforts between
              2 and 20 minutes.
            </InfoTip>
          </dt>
          <dd>
            <strong>
              {cp
                ? `${round(cp.criticalPowerWatts)} W · ${(cp.wPrimeJoules / 1000).toFixed(1)} kJ`
                : '—'}
            </strong>
            <span>
              {!cp
                ? 'Needs hard efforts of about 3 and 12–20 minutes'
                : ftp && cp.criticalPowerWatts < 0.9 * ftp.watts
                  ? 'Probably too low: no hard 3- and 12–20-minute efforts in this period'
                  : ''}
            </span>
          </dd>
        </div>
      </dl>

      <h3 className="rider-profile__heading">
        Your strengths
        <InfoTip label="the rider profile">
          Each spoke compares your best power at one duration with a balanced
          curve for your FTP level, relative to your own average, which is 100.
          Your rider type is where you are relatively strongest. You are never
          compared with other riders.
        </InfoTip>
      </h3>
      {!profile || profile.reason ? (
        <p>
          Your rider profile needs your best power from 10 seconds to 20
          minutes. Ride a few hard efforts, or the Power Profile Test, to see
          it.
        </p>
      ) : (
        <>
          <Chart
            option={option}
            height={300}
            label={`Rider profile: ${riderProfileAxes(profile)
              .map((axis) => axis.tooltip)
              .join(', ')}. 100 is your own average.`}
          />
          <p className="rider-profile__groups studio-muted">
            {groupLabels.sprinter} 10 s–2 min · {groupLabels.attacker} 3–5 min ·{' '}
            {groupLabels.allRounder} 6–10 min · {groupLabels.endurance} 20 min–3
            h. CP and FTP (◇) are shown for comparison, not scored.
          </p>
          {summary && (
            <div className="rider-profile__type">
              <p className="rider-profile__group">{summary.group}</p>
              <p className="rider-profile__label">{summary.label}</p>
              <p>{summary.description}</p>
              {(profile.strength || profile.development) && (
                <ul className="rider-profile__chips">
                  {profile.strength && (
                    <li>Strength: {spokeName(profile.strength)}</li>
                  )}
                  {profile.development && (
                    <li>Develop: {spokeName(profile.development)}</li>
                  )}
                </ul>
              )}
            </div>
          )}
          <details className="fitness-chart__values">
            <summary>
          Show values
          <Icon icon={ChevronDown} size="small" className="expand-icon" />
        </summary>
            <table>
              <thead>
                <tr>
                  <th scope="col">Type</th>
                  <th scope="col">Best power</th>
                  <th scope="col">Score</th>
                </tr>
              </thead>
              <tbody>
                {profile.spokes.map((spoke) => (
                  <tr key={spoke.durationSeconds}>
                    <th scope="row">{spokeName(spoke)}</th>
                    <td>
                      {spoke.watts === null ? '—' : `${round(spoke.watts)} W`}
                    </td>
                    <td>{spoke.score === null ? '—' : round(spoke.score)}</td>
                  </tr>
                ))}
                {(profile.references ?? []).map((reference) => (
                  <tr key={reference.kind}>
                    <th scope="row">{referenceLabel(reference)}</th>
                    <td>{round(reference.watts)} W</td>
                    <td>
                      {reference.score === null
                        ? '—'
                        : `${round(reference.score)} (not scored)`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
      <p className="studio-muted">
        {curve.test ? (
          <>
            Based on your{' '}
            <Link to={`/rides/${curve.test.activityId}`}>
              Power Profile Test on {shortDate(curve.test.date)}
            </Link>{' '}
            and later rides.
          </>
        ) : (
          'Based on your rides. A duration you have not ridden hard pulls the profile down; the Power Profile Test gives a reliable picture.'
        )}
        {profile?.approximate &&
          ' Add your weight and FTP in Settings for a more accurate profile.'}
      </p>
    </section>
  )
}
