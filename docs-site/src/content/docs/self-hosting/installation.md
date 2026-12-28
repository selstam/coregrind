---
title: Installation
description: Install CoreGrind with Docker Compose behind an HTTPS reverse proxy.
sidebar:
  order: 2
---

This guide sets up CoreGrind with the production Docker Compose file. Check the [requirements](/self-hosting/requirements/) first: you need a Docker host, a domain with HTTPS through a reverse proxy, and an SMTP account.

## 1. Get the Compose files

Pick a version from the [releases on GitHub](https://github.com/selstam/coregrind/tags). In a new folder on the Docker host, download its two files. Replace the version with the one you chose:

```sh
VERSION=0.1.0-alpha.6
curl -fsSLO https://raw.githubusercontent.com/selstam/coregrind/v$VERSION/docker-compose.production.yml
curl -fsSL -o .env.production https://raw.githubusercontent.com/selstam/coregrind/v$VERSION/.env.production.example
```

Keep `.env.production` private. It will hold the database password and other secrets.

## 2. Choose the version

The frontend and API images are published on GitHub's container registry. Set the same version in `.env.production`, without the `v`:

```dotenv
COREGRIND_IMAGE_TAG=0.1.0-alpha.6
```

Leave `COREGRIND_REGISTRY_PATH` as it is.

## 3. Fill in `.env.production`

At minimum, set:

| Setting | Value |
| --- | --- |
| `COREGRIND_HTTP_BIND_ADDRESS` | The Docker host's IP address that your reverse proxy connects to. |
| `COREGRIND_HTTP_PORT` | The port CoreGrind listens on at that address. Default `8080`. |
| `COREGRIND_TRUSTED_EDGE_PROXY` | The IP address your reverse proxy connects **from**. CoreGrind only trusts client addresses forwarded by this proxy. |
| `POSTGRES_PASSWORD` | A new random password, for example the output of `openssl rand -hex 32`. |
| `COREGRIND_PUBLIC_URL` | The address riders use, for example `https://coregrind.example.com`. Origin only, no path. |
| `COREGRIND_SETUP_TOKEN` | Required on a fresh instance. Generate a random secret of 32–256 characters with `openssl rand -hex 32`. Keep it handy to unlock the wizard. |
| `COREGRIND_ENCRYPTION_KEY` | Required on a fresh instance. Run `openssl rand -hex 32` again for a separate secret. CoreGrind uses the text as supplied. Keep the exact value for restoring encrypted settings from a database backup. |

You can configure SMTP in the browser wizard. If the deployment already provides
SMTP through the environment, keep those settings and the wizard will use them.
See [Email](/self-hosting/email/).

Check that `COREGRIND_APP_SUBNET` (default `10.237.40.0/24`) is not used by Docker, your network or any VPN. If you change it, change `COREGRIND_FRONTEND_IP` and `COREGRIND_BACKEND_IP` to addresses inside the new subnet.

All settings are described in [Configuration](/self-hosting/configuration/).

## 4. Decide how session keys are protected

CoreGrind keeps the keys that protect sign-in cookies in the `account-keys` volume. On Linux, choose one:

- **Unencrypted keys:** set `COREGRIND_ALLOW_UNENCRYPTED_KEYS=true`, as the example file does. The keys are stored as plain files, so restrict access to the Docker host, the volume and its backups.
- **Certificate-protected keys:** leave it `false`, and in a private Compose override give the backend a PFX certificate with its private key through `DataProtection__CertificatePath` (and `DataProtection__CertificatePassword` if needed), mounted into the container.

Back up the keys either way. If they are lost, everyone is signed out.

## 5. Set up the reverse proxy

In your reverse proxy:

- Terminate TLS for your domain and forward requests to `http://<COREGRIND_HTTP_BIND_ADDRESS>:<COREGRIND_HTTP_PORT>`.
- Redirect plain HTTP to HTTPS.
- Send the `X-Forwarded-For` and `X-Forwarded-Proto` headers, so CoreGrind sees the rider's address and knows the request arrived over HTTPS. Do not let the proxy pass on forwarded headers that clients send it.

Also make sure only the reverse proxy can reach CoreGrind's port, for example with a firewall rule.

## 6. Start CoreGrind

Run these from the folder with the Compose files. `-p coregrind` names the stack; keep using the same name, because the volumes belong to it.

```sh
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml config --quiet
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml pull
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml up -d --wait
```

The first command checks your settings. On start, the API creates the database tables, so the first start takes a little longer.

## 7. Check that it works

```sh
curl -fsS https://coregrind.example.com/health
curl -fsS https://coregrind.example.com/api/v1/account/setup
```

Check the setup response on a fresh database:

| State | What to do |
| --- | --- |
| `locked` | Open CoreGrind and enter the setup token. |
| `configurationRequired` | Set the variables listed on the **Configure CoreGrind before setup** screen. |
| `complete` | Sign in. The instance already has a completed setup or an existing account. |

If you edit `.env.production`, recreate the backend so it loads the new values:

```sh
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml up -d --force-recreate --no-deps --wait backend
```

Then select **Check again** on the setup screen.

## 8. Run first-time setup

Open the address in `COREGRIND_PUBLIC_URL`. On a fresh database, CoreGrind opens the setup wizard and keeps public registration closed until setup completes.

1. **Unlock setup.** Paste the value of `COREGRIND_SETUP_TOKEN`.
2. **Instance.** Optionally name the instance. Choose **Invitations only** to require an invitation from an administrator, or **Open registration** to let anyone who can reach the instance create an account. Invitations only is preselected.
3. **Email delivery.** Enter your SMTP relay settings or use the ones supplied in the backend environment. Send a test message to an inbox you can access. Continue once the relay accepts it and check the inbox to verify delivery. The wizard shows the address that CoreGrind will use in confirmation links.
4. **CoreGrind Hub.** Review how your instance connects to the workout and training plan catalog.
5. **Help improve CoreGrind.** Decide whether to share optional usage metrics. The checkbox starts unchecked. You can change your choice later under **Admin → Hub**.
6. **First administrator.** Review your choices, then check or edit the administrator email address. It defaults to the SMTP test recipient. Choose a password and select **Create administrator**.

Open the confirmation link sent to the administrator address within 24 hours. If it does not arrive, use **Resend confirmation email**. After confirming, sign in, complete rider onboarding, and [invite riders](/self-hosting/users-and-invitations/).

You can remove `COREGRIND_SETUP_TOKEN` from the backend environment after setup. Keep `COREGRIND_ENCRYPTION_KEY` and back it up separately from the database.

## Troubleshooting

- **A container does not start:** `docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml logs backend` shows the API's log. If it fails while updating the database, check that the database user can change the schema. When reusing an existing database volume, keep its original database name, user and password.
- **No confirmation email arrives:** check the SMTP settings and use **Resend confirmation email** after a minute.
- **Riders cannot connect Bluetooth devices:** make sure they reach CoreGrind through `https://`.
