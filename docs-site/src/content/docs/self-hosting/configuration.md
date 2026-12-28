---
title: Configuration
description: "Settings in .env.production: address, proxy, network, database, registration, data retention, the workout catalog and Hub metrics."
sidebar:
  order: 3
---

CoreGrind is configured with environment settings in `.env.production`, which Docker Compose passes to the containers. After changing a setting, apply it by running the start command from [Installation](/self-hosting/installation/#6-start-coregrind) again:

```sh
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml up -d --wait
```

## Images

| Setting | Description |
| --- | --- |
| `COREGRIND_REGISTRY_PATH` | Registry and path the images are pulled from. Default `ghcr.io/selstam/coregrind`. |
| `COREGRIND_IMAGE_TAG` | Version of the frontend and API images, such as `0.1.0-alpha.6`. Required. |

## Address and reverse proxy

| Setting | Default | Description |
| --- | --- | --- |
| `COREGRIND_PUBLIC_URL` | none | The address riders use, such as `https://coregrind.example.com`. Must be HTTPS. Used for email and personal calendar subscription links. A public HTTPS address is required to enable calendar subscriptions. |
| `COREGRIND_HTTP_BIND_ADDRESS` | none, required | Host IP address the frontend container listens on. |
| `COREGRIND_HTTP_PORT` | `8080` | Port on that address. |
| `COREGRIND_TRUSTED_EDGE_PROXY` | none, required | IP address of your reverse proxy. Forwarded client addresses are only trusted from here. |

## Internal network

The frontend and API talk over their own Docker network with fixed addresses.

| Setting | Default |
| --- | --- |
| `COREGRIND_APP_SUBNET` | `10.237.40.0/24` |
| `COREGRIND_FRONTEND_IP` | `10.237.40.10` |
| `COREGRIND_BACKEND_IP` | `10.237.40.11` |

Pick a subnet that nothing else on the host, your network or a VPN uses, and keep both addresses inside it.

The bundled frontend Nginx configuration omits personal calendar feed URLs from access and error logs because the URL contains its bearer credential. If you add an edge proxy or custom request logging, redact `/api/v1/training-calendar/subscriptions/feed/` there as well. Keep the Data Protection key ring separately protected: subscription tokens are stored encrypted in PostgreSQL so only their digest and ciphertext are exposed by a database-only disclosure.

## Database

| Setting | Default | Description |
| --- | --- | --- |
| `POSTGRES_DB` | `coregrind` | Database name. |
| `POSTGRES_USER` | `coregrind` | Database user. |
| `POSTGRES_PASSWORD` | none, required | Database password. |

PostgreSQL is only reachable from inside the Compose stack; never publish its port. The database name, user and password are fixed when the database volume is first created. Changing them afterwards in `.env.production` does not change the existing database.

## Registration

| Setting | Default | Description |
| --- | --- | --- |
| `COREGRIND_REGISTRATION_ENABLED` | `false` | Whether anyone can register without an invitation. |

This is the fallback before a registration policy is saved. The choice made in first-time setup or under **Admin → Invitations** takes precedence and persists across restarts. See [Users and invitations](/self-hosting/users-and-invitations/).

## First-time setup

| Setting | Description |
| --- | --- |
| `COREGRIND_SETUP_TOKEN` | Random secret of 32–256 characters. Required to unlock the wizard on a fresh instance. You can remove it after setup. |
| `COREGRIND_ENCRYPTION_KEY` | Separate random secret required on a fresh instance. CoreGrind derives the encryption key for stored secrets from the exact value. Keep it when moving or restoring the database. |

Set both in the backend environment before following the [first-time setup steps](/self-hosting/installation/#8-run-first-time-setup).

## Data retention

CoreGrind records sign-ins and recent account activity so administrators can see who uses the instance.

| Setting | Default | Description |
| --- | --- | --- |
| `COREGRIND_SIGN_IN_IP_RETENTION_DAYS` | `30` | Days to keep the IP address of each sign-in. |
| `COREGRIND_ACCOUNT_HISTORY_RETENTION_DAYS` | `90` | Days to keep account activity history. Must be at least as long as the IP retention. |

Both accept whole days from 1 to 3650. Older records are removed when the API starts and once an hour. Retention of your backups and reverse proxy logs is up to you.

## Session keys

| Setting | Default | Description |
| --- | --- | --- |
| `COREGRIND_ALLOW_UNENCRYPTED_KEYS` | `false` | Store the session protection keys as plain files. See [Installation](/self-hosting/installation/#4-decide-how-session-keys-are-protected). |

## Workout catalog

A new instance has no workouts. It fetches workouts and training plans from a CoreGrind Hub every five minutes, and an administrator can fetch immediately with **Admin → Hub → Sync training plans**. Riders find these workouts under **Community** and the plans under **Plans**. Plans already fetched keep working if the Hub is unreachable.

| Setting | Default | Description |
| --- | --- | --- |
| `COREGRIND_HUB_BASEURL` | The CoreGrind project's Hub | Address of the Hub to fetch from. |

Each Hub address has its own library. If you change the address, the instance starts again from what it has fetched from that Hub before, or from an empty library.

### Instance ID and usage metrics

On first start, CoreGrind creates an ID for the instance and sends it to the Hub with every request, together with the CoreGrind version. The Hub uses it to see which instances sync and when. The ID is stored in the database, so it stays the same when you update or recreate the containers. **Admin → Hub** shows it.

Usage metrics are off by default. An administrator can opt in during first-time setup or under **Admin → Hub → Usage metrics**. CoreGrind then sends counts to the Hub: users, users active in the last 30 days, how many users chose each sex in their profile or left it unset, rides, active training plans, workouts in the library, the CoreGrind version and the names of the devices used, with a category and how many of each. A device name can include the unit's serial number, as shown when you connect it. Nothing about named riders is sent, but on an instance with only a few riders the counts by sex can reveal what a rider chose. The Hub also stores the IP address the metrics come from and deletes it after 90 days without use. The page shows the data that was last sent. Turning metrics off asks the Hub to delete the stored metrics and addresses.

| Setting | Default | Description |
| --- | --- | --- |
| `COREGRIND_HUB_METRICS_INTERVALHOURS` | `12` | Hours between metrics reports while metrics are on (0.1 to 168). |

## Email and Strava

- `COREGRIND_SMTP_*`: see [Email](/self-hosting/email/).
- `COREGRIND_STRAVA_*`: see [Strava integration](/self-hosting/strava/).
