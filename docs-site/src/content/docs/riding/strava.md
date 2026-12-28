---
title: Strava
description: Connect your Strava account and send rides to Strava.
sidebar:
  order: 6
---

If your instance has Strava set up, you can send saved rides to your Strava account.

## Connect Strava

1. Open **Settings → Integrations**.
2. Select **Connect Strava** and sign in to Strava.
3. Allow CoreGrind to upload activities. Without that permission the connection does not work.

If Integrations says *Strava is not configured on this server*, ask whoever runs your instance. A Strava account can only be connected to one CoreGrind account.

## Send a ride

Rides are sent one at a time; nothing is uploaded automatically.

- In **Rides**, select **Sync to Strava** on a ride. The button shows the progress: queued, uploading, and finally success or failure.
- Or open the ride and use **Send to Strava** under **Sync & exports**.

The upload is the same FIT file you get with **Download FIT**, and its title on Strava starts with `CoreGrind: `. Change the title, description and visibility in Strava.

To add the ride's charts as a picture, use **Download chart PNG** on the ride and add the image in Strava.

## When an upload fails

Open the ride and look under **Sync & exports** for the reason.

- **Retry Strava upload** sends the ride again after Strava rejected it.
- **Check Strava again** asks Strava about the earlier upload without sending the file again. Use it when the result could not be confirmed, and check your Strava activities to avoid a duplicate.

## Disconnect

Select **Disconnect** in **Settings → Integrations**. Rides already on Strava stay there. Revoking CoreGrind's access from your Strava settings also disconnects it.
