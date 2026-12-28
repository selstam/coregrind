# CoreGrind

**Earn every watt.** CoreGrind is a self-hosted indoor cycling and structured training app that runs in your browser. Whoever runs an instance keeps the accounts and training data on their own server.

**[Read the documentation](https://selstam.github.io/coregrind/)**

> CoreGrind is an alpha release. Features change often. Back up before you update.

## What it does

- Rides structured workouts with power targets, or free rides without a plan.
- Controls Bluetooth smart trainers in ERG mode.
- Reads heart rate monitors, power meters, and speed and cadence sensors over Bluetooth.
- Places training plans in a calendar.
- Shows power, heart rate and cadence charts for each ride, and training load over time.
- Imports and exports FIT files, imports Zwift `.zwo` workouts, and can upload rides to Strava.

Equipment is optional. Without a trainer or sensors, CoreGrind shows the targets and records time.

Bluetooth needs Chrome or Edge on Windows, macOS, ChromeOS or Android. See the [tested equipment](https://selstam.github.io/coregrind/reference/supported-equipment/).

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

1. Check the [requirements](https://selstam.github.io/coregrind/self-hosting/requirements/).
2. Follow the [installation guide](https://selstam.github.io/coregrind/self-hosting/installation/).
3. Read about [updates and backups](https://selstam.github.io/coregrind/self-hosting/updates-and-backups/).

A new instance has no workouts of its own. It fetches workouts and training plans from the CoreGrind Hub and sends an instance ID and its version with each request. Usage metrics are off unless an administrator turns them on. See [what is sent](https://selstam.github.io/coregrind/self-hosting/configuration/#instance-id-and-usage-metrics).

## Documentation

| For | Start here |
| --- | --- |
| Riders | [Your first ride](https://selstam.github.io/coregrind/getting-started/first-ride/), [connecting sensors](https://selstam.github.io/coregrind/riding/connecting-sensors/), [training plans](https://selstam.github.io/coregrind/riding/training-plans/) |
| Server owners | [Configuration](https://selstam.github.io/coregrind/self-hosting/configuration/), [email](https://selstam.github.io/coregrind/self-hosting/email/), [users and invitations](https://selstam.github.io/coregrind/self-hosting/users-and-invitations/), [Strava](https://selstam.github.io/coregrind/self-hosting/strava/) |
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
