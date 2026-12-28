---
title: Performance
description: Fitness, fatigue and form, your power curve, and your rider profile.
sidebar:
  order: 4
---

**Athlete** → **Performance** has two tabs: **Fitness & freshness** and **Power profile**. Everything on them comes from rides with measured power. A **?** next to a value opens a short explanation.

## Fitness & freshness

- **Fitness:** your training load averaged over the last 42 days. It grows slowly when you train consistently and falls slowly when you stop.
- **Fatigue:** your training load over the last 7 days. It rises quickly after hard days and falls quickly with rest.
- **Form:** fitness minus fatigue at the start of the day. It is usually negative while you build fitness and positive when you are rested, for example before an event.
- **TSS** (training stress score) measures how hard a ride was from its duration and intensity. One hour at your FTP is 100.

The chart shows the three lines with daily TSS below them. Hover or tap for a day's values; **Show values** lists every day.

## Power profile

The **power curve** shows your best average power for each duration in the period you choose, from 1 second to 3 hours. Values from a [Power Profile Test](/riding/ftp-tests/#coregrind-power-profile-test) are marked as tests. Select a point to open the ride it came from.

Next to it, the **rider profile** shows:

- **FTP:** the value in your profile, which sets your workout targets. Its source is shown, for example the test that set it and the date.
- **Estimated FTP:** 95 % of your best 20 minutes in the period. It is only a suggestion. If it is at least 5 W or 3 % higher than your FTP, the panel links to the ride, where you can update your FTP.
- **CP · W′:** critical power, the power you can sustain for a long time, and W′, the energy you have above it for attacks and sprints. Both are fitted to your best efforts between 2 and 20 minutes. Without a hard effort of about 3 minutes and one of 12–20 minutes, CP comes out too low, and the panel tells you so.

### Your rider type

The radar shows where you are strong compared with **yourself**, never with other riders. Each spoke is a duration with a rider type:

| Group | Types |
| --- | --- |
| Sprinter | Power sprinter (10 s), road sprinter (2 min) |
| Attacker | Pursuiter (3 min), puncheur (4 min), breakaway specialist (5 min) |
| All-rounder | Rouleur (6 min), GC specialist (8 min), climber (10 min) |
| Endurance | Sprint time trialist (20 min), time trialist (1 h), century rider (2 h), triathlete (3 h) |

How it works:

1. Your best power at each duration is compared with a balanced power curve: the power a rider who is equally strong at every duration would have, relative to their FTP. The curve's shape depends on fitness level, because sprint power grows less with training than threshold power. CoreGrind picks the shape from your FTP and weight; this is the only thing they are used for.
2. The results are scaled so that **100 is your own average**. A spoke at 130 is clearly one of your strengths; one at 80 is an area to develop.
3. Your **rider type** is your highest spoke. If no spoke stands out by at least 5 points, you are a **balanced all-rounder**. **Develop** shows your lowest spoke up to one hour.

Two extra spokes after 20 minutes, marked ◇, show your **CP** and your **FTP** on the same scale. If you have no FTP in your profile, the estimated FTP is shown instead. They are there for comparison only and never change your type. If your FTP spoke sticks out far beyond the rest, your FTP is probably higher than your recent rides support.

So a rider with an FTP of 100 W who can sprint at 1,000 W is a power sprinter, however their numbers compare with anyone else's.

The profile is only as good as your efforts. A duration you have not ridden hard in the period pulls its spoke down. The Power Profile Test gives a reliable picture: when the period starts from one, the panel says so. Spokes without data, often 2 and 3 hours, are left out. Without a weight in your profile, the profile is approximate.

The balanced curve is based on the power profile ratios of Hunter Allen and Andrew Coggan (*Training and Racing with a Power Meter*). CoreGrind uses only the ratios between durations, not their W/kg levels.
