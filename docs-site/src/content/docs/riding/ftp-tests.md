---
title: FTP tests
description: How CoreGrind's FTP tests work and exactly how each one calculates your FTP.
sidebar:
  order: 3
---

Your FTP (functional threshold power) is roughly the highest power you can hold for about an hour. Workout targets are set as a share of it, so an accurate FTP makes every workout fit. CoreGrind has four tests. You'll find them in **Library** → **Community** with the **FTP Test** tag. All of them are scored after you save the ride.

| Test | Time | What it gives you |
| --- | --- | --- |
| **Ramp FTP test** | About 20–40 min | FTP from a short ramp to exhaustion |
| **20-minute FTP test** (ERG on or ERG off) | 76 min | FTP from a 20-minute all-out effort |
| **CoreGrind Baseline Test** | About 60 min | FTP from a ramp, plus your threshold heart rate and a second FTP estimate |
| **CoreGrind Power Profile Test** | About 65 min | Your best 5-second, 1-minute, 5-minute and 20-minute power, and FTP |

All results use the power your power meter or trainer measured, not the targets. CoreGrind never changes your FTP on its own. After a test it shows the result and offers to update your FTP; see [After the test](#after-the-test).

## Ramp FTP test

After a 5-minute warm-up, the target rises by 20 W every minute, from 100 W. Ride until you can no longer hold it. Then stop pedalling, or select **End test**. CoreGrind notices when your cadence has been zero for five seconds. Then free spin follows; finish the ride when you are ready.

**Calculation:** FTP = 75 % of your best 60-second average power during the ramp.

*Example:* your best minute in the ramp averaged 320 W, so your FTP is 0.75 × 320 = **240 W**.

## 20-minute FTP test

A long warm-up, a 5-minute primer and a recovery lead into a 20-minute effort. In the **ERG on** version the trainer holds the target; you can raise the intensity during the effort. In the **ERG off** version the target is a guide and you pace yourself.

**Calculation:** FTP = 95 % of your average power over the whole 20-minute effort.

*Example:* you averaged 260 W for the 20 minutes, so your FTP is 0.95 × 260 = **247 W**.

## CoreGrind Baseline Test

A test to ride at the start of a training plan and again as a checkpoint. You need a heart-rate monitor and a trainer with ERG for the full result.

1. **Warm-up**, 10 minutes.
2. **Ramp**, the same as in the Ramp FTP test. When you stop pedalling or select **End test**, the workout carries on instead of ending.
3. **Recovery**, 10 minutes of easy riding.
4. **Heart-rate-limited effort**, 20 minutes. The target starts at 70 % of your FTP from the ramp. Every 30 seconds CoreGrind compares your heart rate over the last 15 seconds with a limit: 90 % of the highest heart rate you reached earlier in the ride, usually during the ramp.
   - Above the limit, the target drops by 5 W.
   - More than 3 bpm below the limit, the target rises by 5 W.
   - The target stays between 50 % and 100 % of the FTP from the ramp.

   Keep a steady cadence and let the target move; don't chase a number.
5. **Cooldown**, 5 minutes.

**Calculation:**

- **FTP:** 75 % of your best 60-second average power during the ramp, as in the Ramp FTP test. This is the value CoreGrind offers to save.
- **Peak heart rate:** the highest heart rate before the heart-rate-limited effort.
- **Threshold heart rate:** your average heart rate over the last 10 minutes of the heart-rate-limited effort.
- **FTP at the heart-rate limit:** your average power over those same 10 minutes. It doesn't depend on riding to exhaustion, so it is a useful check on the ramp: a ramp can overestimate FTP for riders who are strong over short efforts.

*Example:* your best minute in the ramp averaged 300 W, giving an FTP of **225 W**. Over the last 10 minutes of the heart-rate-limited effort you averaged 212 W at 158 bpm. Your threshold heart rate is **158 bpm**, and your FTP at the heart-rate limit is **212 W**.

Without a heart-rate monitor the effort rides at its starting target, and you get the ramp result only. The heart-rate result is also missing if the effort was paused, or if heart rate was missing for more than a minute of its last 10 minutes, or power was missing at any point in them.

## CoreGrind Power Profile Test

A hard test of five maximal efforts in one session:

1. Warm-up with three 1-minute spin-ups, 12 minutes.
2. **Sprint**, 10 seconds, then 3 minutes easy.
3. **Sprint**, 10 seconds, then 5 minutes easy.
4. **5-minute effort**, then 8 minutes easy.
5. **20-minute effort**, then 5 minutes easy.
6. **1-minute effort**, then a 5-minute cooldown.

ERG turns off for every effort: control the resistance with your gears. The targets are only a guide. Ride the test when you are rested.

**Calculation:**

- **5 seconds:** your best 5-second average power in either sprint.
- **1, 5 and 20 minutes:** your average power over the whole effort.
- **FTP:** 95 % of your 20-minute effort.

Each effort counts on its own. An effort doesn't count if it was paused, if power was missing during it, or if ERG was on at any time from 3 seconds into it. If the 20-minute effort doesn't count, you still get the other values, but no FTP.

*Example:* your sprints peaked at 910 W over 5 seconds, and you averaged 480 W for 1 minute, 330 W for 5 minutes and 255 W for 20 minutes. Your FTP is 0.95 × 255 = **242 W**.

### Your power profile

**Athlete** → **Performance** → **Power profile** shows your power curve: your best power for each duration. Normally every ride in the period counts. A Power Profile Test is treated as your true best, though. After one in which every effort counted, the curve starts from that test. The tested durations are marked **Test**, and later rides only raise them. Earlier rides no longer count, so a test also lowers values that are out of date. Critical power (CP) then comes from your tested 5- and 20-minute values. See [Performance](/riding/performance/) for the power curve and your rider profile.

## After the test

The ride summary shows the result, how it was calculated and when the effort took place. If the new FTP is higher than your current one by at least 5 W or 3 %, it offers **Update FTP**. Either rule is enough. Results are rounded to whole watts. **Keep** leaves your FTP as it is. A lower result is shown but not offered.

A test only counts if the scored part was ridden without a pause and with continuous measured power. Otherwise the ride is saved normally and the summary explains why there is no result. Rides you have already saved keep the FTP they were ridden with.

## FTP from ordinary rides

CoreGrind also looks for strong efforts in ordinary rides that you complete:

- **60 minutes:** your best 60-minute average power is offered as your FTP.
- **20 minutes:** if there is no 60-minute result, CoreGrind asks whether your best 20-minute stretch was close to an all-out effort. If you answer yes, 95 % of its average is offered.

The same 5 W or 3 % rule applies.
