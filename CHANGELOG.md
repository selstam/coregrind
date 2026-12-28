# Changelog

## Unreleased

## 0.1.0-alpha.6 — Orange Spark

### New features

- The first-workout email honors the rider's Training milestones preference without consuming its one-time claim while opted out.
- Riders with confirmed email addresses receive a one-time email after their first newly synced completed structured workout, with measured training metrics and links to the activity and Performance.

## 0.1.0-alpha.5 — Orange Spark

Released: 2026-12-27

### New features

- `4938eae` Print a training plan or save it as a PDF from its plan detail page, with optional schedule dates, watt display and workout details.
- `de19967` Friend requests send an email with a link to accept or decline after signing in.
- `61b02fc` `543e43a` Riders with confirmed email addresses can receive a welcome email after completing onboarding when email delivery is configured.

### Improvements

- `af00fec` Admin → Users shows profile photos or initials, filters by name or email as you type, and displays the total user count and current page.

### Release details

- Planned Git tag `v0.1.0-alpha.5`
- The API applies PostgreSQL migrations on startup to add the friend request and welcome email templates. See the [update guide](docs-site/src/content/docs/self-hosting/updates-and-backups.md#update-to-a-new-version).

## 0.1.0-alpha.4 — Orange Spark

Released: 2026-12-27

### New features

- `0601299` Subscribe to the complete personal training calendar with a private, revocable iCalendar URL. Manage it from Calendar and add it to Google Calendar, Outlook or Apple Calendar.
- `08ebe16` Added a workout number size preference (Small, Medium or Large) in Settings → Workout preferences and the dock's Settings. Small is the previous size and the default; Medium (150%) and Large (200%) enlarge live numbers such as power and heart rate.

### Improvements

- `94b0f17` Virtual sensors can be connected in several CoreGrind tabs or windows at once. Bluetooth sensors are still limited to one.
- `372a4fc` The workout profile power axis now fits the highest planned target in both % FTP and watts views.
- `1b91297` The workout library explains when filters match no workouts and provides a reset action.
- `08ebe16` Calendar shows rides that were not scheduled, including imported FIT files, on the day they started, and counts them in the week's all and own totals. Older rides get their calendar date after the next startup.

## 0.1.0-alpha.2 — Orange Spark

Released: 2026-12-19

### New features

- `7092a66` The sidebar version opens What’s new, with a history of major release changes.
- `2dbbe5e` `ba24544` Browse Hub training plans and schedule workouts on the training calendar.
- `a089122` `9733cf0` `9090a76` Performance shows training load, power profile test results and a rider profile.
- `8995930` `c6ccd97` Import completed rides from FIT files, including files exported by CoreGrind.
- `efd1ebf` Onboarding has an optional profile photo step with the same crop and zoom controls as Settings.
- `5fa8182` Setup and Settings → Measurements ask for optional sex (Female, Male or Not set) and birth year. Opt-in Hub metrics now include the number of users of each sex.
- `cacee5b` Added a workout message size preference (Small, Medium or Large) in Settings → Workout preferences and the workout dock's Settings. Coaching messages float above Pause and wrap or scale down as needed.

### Improvements

- `3d38fb3` Choose a starting intensity in a Library workout’s split button. Publication actions are now in the workout’s top-right menu.
- `f100bed` Configure an ERG timing offset for slower trainers.
- `d1afd6f` Start free-ride ERG at your current power and adjust it in 5 W steps.
- `01f1efb` Rides: Import FIT file moved next to Refresh and sync, with an upload icon. Ride pages put Ride again, Download FIT and Back to rides in the top-right corner and only show the Training calendar card when a ride completed a calendar workout or needs a choice.
- `01f1efb` Heart-rate charts fit their axis more tightly to the recorded range (99–144 bpm now shows 90–150).
- `01f1efb` Assigned virtual devices connect in the background after sign-in instead of waiting for the Devices page.
- `01f1efb` Account visibility uses the same information icon as Athlete performance.

### Bug fixes

- `db970e3` Fixed a heart-rate axis crash on shared ride charts.
- `0fdd52e` Recover automatically when a deployment replaces frontend files still referenced by an open page.
- `18008e0` Release the trainer target when turning off ERG on affected FTMS trainers.

### Release details

- Git tag `v0.1.0-alpha.2`
- The API applies pending PostgreSQL migrations on startup. See the [update guide](docs-site/src/content/docs/self-hosting/updates-and-backups.md#update-to-a-new-version).

## 0.1.0-alpha.1 — Orange Spark

Prepared: 2026-12-06

### New features

- `7e1f4a2` Added structured workouts and local ride recording.
- `4cfe48e` Added standalone free rides.
- `4c9b07c` Added FTP tests and post-ride scoring.
- `abd9b98` `7badb5c` Added synced activity history and FIT export.
- `226c457` `4f5db55` Added Bluetooth sensors and ERG control for compatible smart trainers.
- `dcb8b27` Added automatic reconnection for saved sensors and connection badges in the header and workout dock.
- `8d7e880` Added optional Bluetooth diagnostics that sync automatically with workouts, including after offline rides.

### Improvements

- `4250026` Added a release number in the footer and commit-based build identity in the Docker images, API and Bluetooth diagnostics.

### Release details

First numbered alpha release.

- Planned Git tag `v0.1.0-alpha.1`
- Published build pending, with image tag format `0.1.0-alpha.1-<full-commit-sha>`

The API applies the PostgreSQL migrations at startup. See the [update guide](docs-site/src/content/docs/self-hosting/updates-and-backups.md#update-to-a-new-version).
