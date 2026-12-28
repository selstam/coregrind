# CoreGrind

**Earn every watt.** CoreGrind is a self-hosted indoor cycling and structured training app that runs in your browser. Whoever runs an instance keeps the accounts and training data on their own server.

> CoreGrind is an alpha release. Features change often. Back up before you update.

## What it does

- Rides structured workouts with power targets, or free rides without a plan.
- Controls Bluetooth smart trainers in ERG mode.
- Reads heart rate monitors, power meters, and speed and cadence sensors over Bluetooth.
- Places training plans in a calendar.
- Shows power, heart rate and cadence charts for each ride, and training load over time.
- Imports and exports FIT files, imports Zwift `.zwo` workouts, and can upload rides to Strava.

Equipment is optional. Without a trainer or sensors, CoreGrind shows the targets and records time.

Bluetooth needs Chrome or Edge on Windows, macOS, ChromeOS or Android. See the [tested equipment](docs-site/src/content/docs/reference/supported-equipment.md).

## Screenshots

**Ride a workout** with live power, heart rate and cadence against the targets.

![A workout in progress, with live power, heart rate and cadence above the workout profile](docs-site/src/assets/screenshots/workout.png)

**Follow a training plan** in the calendar.

![Training calendar showing a week of a training plan with four workouts](docs-site/src/assets/screenshots/calendar.png)

**Browse workouts** from the CoreGrind Hub.

![Workout page with duration, estimated training load and the interval profile](docs-site/src/assets/screenshots/workout-details.png)

**Review your ride** afterwards.

![Ride summary with power, heart rate and cadence charts](docs-site/src/assets/screenshots/ride-analysis.png)

## Run your own instance

You need a Linux host with Docker Compose, a domain with HTTPS through a reverse proxy, and an SMTP account. The container images are published on GitHub, so there is nothing to build.

1. Check the [requirements](docs-site/src/content/docs/self-hosting/requirements.md).
2. Follow the [installation guide](docs-site/src/content/docs/self-hosting/installation.md).
3. Read about [updates and backups](docs-site/src/content/docs/self-hosting/updates-and-backups.md).

A new instance has no workouts of its own. It fetches workouts and training plans from the CoreGrind Hub and sends an instance ID and its version with each request. Usage metrics are off unless an administrator turns them on. See [what is sent](docs-site/src/content/docs/self-hosting/configuration.md#instance-id-and-usage-metrics).

## Documentation

| For | Start here |
| --- | --- |
| Riders | [Your first ride](docs-site/src/content/docs/getting-started/first-ride.md), [connecting sensors](docs-site/src/content/docs/riding/connecting-sensors.md), [training plans](docs-site/src/content/docs/riding/training-plans.md) |
| Server owners | [Configuration](docs-site/src/content/docs/self-hosting/configuration.md), [email](docs-site/src/content/docs/self-hosting/email.md), [users and invitations](docs-site/src/content/docs/self-hosting/users-and-invitations.md), [Strava](docs-site/src/content/docs/self-hosting/strava.md) |
| Everyone | [Changelog](CHANGELOG.md) |

## Technology

The backend uses .NET 10, ASP.NET Core and PostgreSQL. The frontend uses React, TypeScript and Vite. Workouts and trainer control run in the browser, so a ride continues if the server becomes unreachable.

| Folder | Contents |
| --- | --- |
| `backend/` | API, domain logic, database migrations and tests |
| `frontend/` | Web app |
| `packages/` | Shared TypeScript for sensors and workouts |
| `schemas/` | Workout file format |
| `docs-site/` | Documentation |

## License

Copyright (C) 2026 Andreas Selstam

CoreGrind is free software under the [GNU Affero General Public License, version 3](LICENSE), with an [additional permission](FIT-SDK-EXCEPTION.md) to combine it with the Garmin FIT SDK. It comes without any warranty. If you let others use a modified version over a network, you must offer them its source code.

Workouts and training plans from the CoreGrind Hub are licensed separately under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Third-party components keep their own licenses. See [third-party notices](THIRD-PARTY-NOTICES.md).
