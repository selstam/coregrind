# Changelog

## 0.1.0-alpha.8 — Orange Spark

Released: 2026-12-30

### Improvements

- `fe09659` A tab that was left open while CoreGrind was updated shows that a new version is available, with a Reload button. The message waits until an unfinished ride has ended.
- `3846437` Ride sync retries, repeat FIT imports, FTP assessment updates and routine calendar linking avoid loading full ride recordings or FIT files from the database when they only need ride details.

### Bug fixes

- `5ef91fc` A stale tab can no longer save profile changes or upload or remove a profile photo after you switch to a different account.
- `bf68ad5` The Calendar week uses the same saved training stress score (TSS) as the ride list, including for FIT imports. If a recording can’t be read, the week still loads and its TSS is shown as unavailable.
- `31e5921` Hub plan sync and account activity cleanup retry after unexpected errors. A canceled Hub metrics run can also retry without stopping the server.

## 0.1.0-alpha.7 — Orange Spark

Released: 2026-12-29

### New features

- `a2eed7b` Riders with a confirmed email address who have neither opened CoreGrind nor saved a ride for 30 days can receive a reminder email every 30 days, up to three in a row.
- `f17456d` Riders with a confirmed email address and no saved ride can receive a one-time reminder seven days after registering, with links to the workout library and training plans.

### Improvements

- `f379950` `5ecad44` `92bfc4f` `c3b8614` Sort My Library and Community by duration, estimated TSS or intensity factor (IF). The column headings show the active sort direction, and the Sort menu offers the same choices on phones.
- `f379950` `f5dbe74` Sort Admin Users by name, email address, last sign-in or last completed workout. Select a heading to sort ascending, descending or clear the sort.
- `f184459` `e21e86b` Dialogs look the same wherever they open, with one title size, one close button and three widths.
- `374fbbd` The title and close button stay in view when a long dialog scrolls, and a selected field is never hidden behind them.
- `c749eb1` The button beside Publish in Publish workout is called Cancel.
- `63fde01` Lists and the volume slider in workout settings line up in one column.
- `f184459` `c0331ae` All calendar dialogs that change something have a Cancel button.
- `217bdb9` End this workout? shows its three buttons on one row on desktop. Insert saved block shows Previous and Next only when there are more pages. Abandon plan mentions completed sessions only when there are some.
- `e1bb421` Dialogs open with the first field ready to type in, or on Cancel when a red button confirms.
- `e3e7ad7` Text fields and lists share one size and style, and every search field has a search icon and a button that clears it.
- `4c7ccfd` Signed-in pages use a consistent header with breadcrumbs, the page title and its actions. Library tabs and a ride's calendar card appear below the title. Breadcrumbs take you back from read-only pages.
- `1d43dda` Close summary is also at the top of the ride summary after training.
- `3f9b363` Empty pages explain what belongs there and offer a next step, everything that fails to load has a Try again button, and loading messages say what is loading. Plans shows one error instead of two.
- `d7153ac` `24531af` Icons share one style across the app, including the sidebar, buttons and training screen, instead of text symbols and emoji that looked different on each device.
- `ceeadf4` `e1456c0` Menus for calendar, workout, interval, friend, ride and device actions look and work the same, with full keyboard control. Focus returns to the menu button when a menu or its dialog closes.
- `c92de1d` Buttons have the same height and text size across the app, with a larger size for the main action on Dashboard, detail pages and sign-in.
- `9781ed1` Destructive actions such as Discard recording, Unpublish, Move to recycle bin and Unfriend are red, and their confirm buttons are filled red. Revoking an invitation ticket now asks first. Confirmations use CoreGrind's own dialogs instead of the browser's.
- `9a62ec4` Dialogs and forms put Cancel or Back first and the main action last. On phones the buttons are full width with the main action on top.
- `64a612b` Calendar cards show the full workout name on hover when it is shortened.
- `b9d16d3` `05cb990` The CoreGrind documentation is available on GitHub Pages, with a link from the README.
- `f856bfd` Unknown addresses show a Page not found page with a link to Dashboard. Pages that fail to load offer a reload.
- `f856bfd` Ride pages use the same power line color as the training screen and keep metric values and units on one line at desktop width.
- `6cd6575` `73ea06f` Text sizes, corners and spacing are the same across the app, and no text is smaller than 12px. Card titles, section titles and page widths match, and avatars without a photo are always lime.
- `73ea06f` The interval editor has even spacing between its groups.
- `b254a53` Labels and buttons on the training screen are larger. On phones, Sensors is beside the title and the numbers line up in three columns.

### Bug fixes

- `d13dc8e` Closing Recover unsaved draft? with Escape or the close button no longer deletes the draft. It is offered again next time, and only Discard draft deletes it.
- `bf08a9c` When a ride summary can't be closed, the reason shows next to both Close summary buttons instead of only at the bottom of the page.
- `f184459` Pressing Escape repeatedly no longer closes a dialog while its action is still running.
- `31cc7f4` Calendar and Plans show their loading errors in red, like Rides and Performance.
- `3f9b363` A training plan address without a valid version says the plan was not found instead of loading forever.
- `4624939` The calendar card menu stays beside the focus tag when the tag is long.
- `f856bfd` The current plan on Plans shows its week, focus and progress in full, and Abandon plan is marked in red.
- `f856bfd` Calendar week cards keep words whole and show every metric.
- `f856bfd` Restore in the Recycle bin no longer repeats the item name, Manage devices no longer overlaps the text above it, and all checkboxes use the theme color.
- `f856bfd` `b254a53` Coaching, Ready, countdown and paused messages stay clear of live numbers, sensor buttons and controls whether graphs are shown or hidden. Messages shrink when there is little room.
- `b254a53` Chart units on the training screen no longer overlap the highest number on the axis.
- `d49d079` Importing a workout and leaving with the browser's Back button while Recover unsaved draft? is open no longer deletes or replaces the earlier draft.
- `af86519` The interval editor shows targets and tolerances as entered, such as 110 instead of 110.00000000000001.
- `ce7a996` Dashboard keeps button labels and the values in This week on one line, and no line starts with a separator dot.
- `3ebf581` The session filter on Plans is no longer cut off, and all period buttons on Performance fit on one row on phones.

### Release details

- The API applies PostgreSQL migrations on startup for the first-workout and inactivity reminders. Both honor the Training reminders preference and include eligible existing accounts, so the first start after the update can send reminder emails. See the [update guide](docs-site/src/content/docs/self-hosting/updates-and-backups.md#update-to-a-new-version).

## 0.1.0-alpha.6 — Orange Spark

### New features

- `01d3989` The first-workout email honors the rider's Training milestones preference without consuming its one-time claim while opted out.
- `c714038` `3145321` Riders with confirmed email addresses receive a one-time email after their first newly synced completed structured workout, with measured training metrics and links to the activity and Performance.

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
