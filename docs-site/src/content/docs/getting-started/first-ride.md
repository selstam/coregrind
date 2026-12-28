---
title: Your first ride
description: Create your account, set up your profile and start a ride.
sidebar:
  order: 2
---

## Create your account

1. Open your CoreGrind instance and choose to register. If the instance is invite-only, use the invitation link or code you were given.
2. Open the confirmation link in the email CoreGrind sends you. The link works for 24 hours; if it does not arrive, wait a minute and use **Resend confirmation email**.
3. Sign in.

## Set up your profile

The first time you sign in, a short setup walks you through four steps:

- **Basics:** your name, country and time zone.
- **Measurements:** metric or imperial units, and optionally your weight, height, sex and birth year. Sex and birth year are not used by any feature yet. If your server's administrator shares usage statistics with CoreGrind Hub, only the number of riders of each sex is sent, never your birth year.
- **Fitness:** your FTP (functional threshold power) in watts. Enter a tested value if you have one, or an estimate; an [FTP test](/riding/ftp-tests/) gives you a tested value later.
- **Profile photo (optional):** choose a photo, zoom and position it in the circular preview, then select **Save photo** to keep the crop for setup.

Select **Finish setup** to save your profile and upload the photo if you chose one. You can change all of it later in **Settings**.

Your FTP matters: workout targets are set as a share of it, so a 0.75 target is 75 % of your FTP. When your FTP changes, update it in Settings; earlier rides keep the FTP they were ridden with.

## Connect your equipment (optional)

If you have a smart trainer or sensors, connect them under **Devices** first. See [Connecting sensors](/riding/connecting-sensors/). You can also ride without any equipment.

## Start a ride

On **Dashboard**, use **Choose a ride** to get started.

- **Structured workout:** select **Choose workout** and pick one from the library, then **Start workout**. See [Workouts and the library](/riding/workouts-and-library/).
- **Free ride:** select **Free ride** to ride at your own pace without a plan.

Both open a ready screen. Start the countdown when you are ready.

If you close the app with an unfinished ride, **Recovery** appears at the top of the menu the next time you sign in on the same browser. Open it to recover the ride, save a started ride as unfinished, or discard the local recording.

### During the ride

- **Pause** and **Resume** at any time. Paused time does not count as riding time.
- With a smart trainer connected, the **ERG** button turns trainer control on and off. Structured workouts start with ERG on when the trainer supports it; in a free ride you set a power target yourself.
- **Workout settings** in the dock lets you change things for this ride only, such as sound cues, number size, message size and auto-pause.

If a sensor drops out, the ride keeps running and CoreGrind tries to reconnect. ERG stops if the trainer is lost, and you turn it on again yourself once the trainer is back.

### When you finish

Finish the ride and save it. It appears under **Athlete** → **Rides**, where you can see charts, averages and, for structured workouts, how each interval went. Rides are stored in your browser first and uploaded to the server when it can be reached, so a dropped connection during the ride does not lose it.

From a saved ride you can **Download FIT** for other training tools, or send it to Strava: see [Strava](/riding/strava/).

## Useful settings

Under **Settings → Workout preferences**:

- **Play sounds at interval changes**: beeps count down the last three seconds before each interval. On by default.
- **Auto-pause when I stop pedaling**: pauses after three seconds without pedaling, and resumes after a short countdown when you pedal again. Needs a cadence source. Off by default.
- **Workout number size**: the size of the live numbers, such as power and heart rate. Choose Medium or Large if they are hard to read from the bike. Small is the default.
- **Workout message size**: the size of on-screen workout messages.
- **ERG timing offset**: some smart trainers take one to three seconds to reach a new power target. Set **−1 s** or **−2 s** to send ERG changes in a workout that much earlier, so the resistance changes when the interval does. The workout clock and on-screen intervals are not affected. **0 s** sends changes on time and is the default. Takes effect from the next workout you start.
