---
title: Updates and backups
description: Update CoreGrind to a new version, and back up and restore its data.
sidebar:
  order: 7
---

## What to back up

| What | Where | Why |
| --- | --- | --- |
| Database | `postgres-data` volume | Accounts, workouts, plans and every saved ride, including FIT files. |
| Session keys | `account-keys` volume | Protect sign-ins and Strava connections. Without them everyone is signed out and must reconnect Strava. |
| Settings | `.env.production` and any Compose override | Your configuration and passwords. Keep the same `COREGRIND_ENCRYPTION_KEY` when restoring encrypted settings from PostgreSQL. |

Backups contain personal data and secrets. Store them encrypted, and with the same care as the server.

## Back up

Run from the folder with your Compose files. The names assume the stack is called `coregrind` and uses the default database name and user.

**Database:**

```sh
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml \
  exec -T postgres pg_dump -U coregrind -d coregrind -Fc > coregrind-$(date +%F).dump
```

**Session keys:**

```sh
docker run --rm -v coregrind_account-keys:/keys:ro -v "$PWD":/backup alpine \
  tar czf /backup/coregrind-keys-$(date +%F).tar.gz -C /keys .
```

Both can run while CoreGrind is in use. Schedule them, for example with cron, and copy the files off the server.

## Update to a new version

The version is shown in CoreGrind's footer. Read the release notes in the [changelog](https://github.com/selstam/coregrind/blob/main/CHANGELOG.md) before updating; they mention anything that needs your attention.

1. **Back up** the database and keys as above.
2. Set `COREGRIND_IMAGE_TAG` in `.env.production` to the new version. If the release notes mention changes to `docker-compose.production.yml`, download the new file too.
3. Run:

```sh
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml config --quiet
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml pull
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml up -d --wait postgres
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml stop frontend backend
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml up -d --wait
```

CoreGrind is unavailable for a short while. The API updates the database when it starts, before it reports healthy. Rides finished during the update stay in the riders' browsers and upload once the server is back.

4. Check that the footer shows the new version.

If the API does not become healthy, read its log with `docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml logs backend`.

:::danger
Always use the same stack name (`-p coregrind`) and never run `docker compose down -v`. A different name creates new, empty volumes, and `-v` deletes the existing ones.
:::

## Restore

:::caution
This procedure has not been tested by the CoreGrind project yet. Try it on a test server before you need it.
:::

1. Stop the frontend and API:
   `docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml stop frontend backend`
2. Restore the database:

```sh
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml \
  exec -T postgres pg_restore -U coregrind -d coregrind --clean --if-exists < coregrind-YYYY-MM-DD.dump
```

3. Restore the session keys:

```sh
docker run --rm -v coregrind_account-keys:/keys -v "$PWD":/backup alpine \
  sh -c 'rm -rf /keys/* && tar xzf /backup/coregrind-keys-YYYY-MM-DD.tar.gz -C /keys'
```

4. Start CoreGrind again with the last command from the update steps.

Restore to the same version of CoreGrind that made the backup, or a newer one. An older version cannot read a database that a newer one has updated.
