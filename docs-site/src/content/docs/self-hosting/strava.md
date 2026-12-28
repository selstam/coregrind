---
title: Strava integration
description: Register a Strava API application so riders can send rides to Strava.
sidebar:
  order: 5
---

Riders can send saved rides to Strava once your instance has its own Strava API application. Until then, **Settings → Integrations** tells riders that Strava is not configured on this server. Everything else works without it.

## 1. Create a Strava API application

1. Sign in to Strava and open [strava.com/settings/api](https://www.strava.com/settings/api).
2. Create an application. Set **Authorization Callback Domain** to your CoreGrind host name, such as `coregrind.example.com`, without `https://`.
3. Note the **Client ID** and **Client Secret**.

Strava limits how many athletes a new application can connect. Check your application's limits in Strava and request more if your riders need it.

## 2. Add the settings

In `.env.production`:

| Setting | Value |
| --- | --- |
| `COREGRIND_STRAVA_CLIENT_ID` | The Client ID. |
| `COREGRIND_STRAVA_CLIENT_SECRET` | The Client Secret. |
| `COREGRIND_STRAVA_CALLBACK_URL` | `https://coregrind.example.com/api/v1/account/integrations/strava/callback`, with your host name. |
| `COREGRIND_STRAVA_WEBHOOK_SECRET` | A random secret of at least 32 URL-safe characters, for example the output of `openssl rand -hex 32`. |

Apply them by running the start command from [Installation](/self-hosting/installation/#6-start-coregrind) again. Keep the session keys volume: Strava connections are protected with the same keys.

## 3. Register the webhook

Strava's webhook tells CoreGrind about changes on Strava's side, such as a rider revoking CoreGrind's access. Create a push subscription for your application as described in [Strava's webhook documentation](https://developers.strava.com/docs/webhooks/), with:

- **Callback URL:** `https://coregrind.example.com/api/v1/account/integrations/strava/events/<webhook secret>`
- **Verify token:** the same webhook secret.

CoreGrind must be reachable from the internet over HTTPS for Strava to deliver webhook events. Keep the callback URL private, since it contains the secret.

## 4. Check it

Signed out, this request should return `401 Unauthorized`:

```sh
curl -i https://coregrind.example.com/api/v1/account/integrations/strava
```

Then sign in, open **Settings → Integrations**, select **Connect Strava** and send a ride. See [Strava](/riding/strava/) in the rider guide.
