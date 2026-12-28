---
title: Users and invitations
description: Administrators, open registration, invitations, user details and password resets.
sidebar:
  order: 6
---

## The administrator

The first account is created through [first-time setup](/self-hosting/installation/#8-run-first-time-setup) and becomes the instance administrator. Administrators see **Admin** in the menu, with these sections:

- **Users:** every account on the instance.
- **Invitations:** open registration and invitation tickets.
- **Email:** configure and test email delivery. See [Email](/self-hosting/email/).
- **Instance:** the instance's name.
- **Hub:** fetch the latest workouts and training plans now. See [Configuration](/self-hosting/configuration/#workout-catalog).

### Make another account an administrator

On the Docker host, run the following with the account's ID. You find the ID in the browser's address bar when you open the user under **Admin → Users**.

```sh
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml run --rm --no-deps backend --grant-admin <account-id>
```

The account must sign out and in again to see Admin.

## Who can register

Under **Admin → Invitations**:

- **Open registration** on: anyone who reaches your instance can create an account.
- **Open registration** off (the default): new accounts need an invitation.

The switch is saved in the database and overrides `COREGRIND_REGISTRATION_ENABLED` from then on. Registration and invitations need [email](/self-hosting/email/) and `COREGRIND_PUBLIC_URL` to be configured.

## Invite someone

1. Open **Admin → Invitations** and select **Generate ticket**.
2. Share the **invitation link** or **invitation code**, or enter the rider's address and select **Send invitation email**.

The code and link are only shown when you generate the ticket, so share or send them before leaving the page. Each ticket can be used once. **Issued tickets** lists them with their status; **Revoke ticket** cancels an unused one.

## Manage users

**Admin → Users** lists every account, including those still waiting for email confirmation or setup. Search by name or email, and open a user to see their last sign-in and last completed workout.

In a user's details you can:

- **Change their name and email address.** Their sessions end, and they sign in with the new address and their existing password. No email is sent.
- **Send password reset link** to their saved address.

## Forgotten passwords

Riders can reset their own password with **Forgot your password?** on the sign-in page.

If email is not working, the server owner can set a new password on the Docker host. Run this in an interactive terminal and answer the prompts for the email address and new password:

```sh
docker compose -p coregrind --env-file .env.production -f docker-compose.production.yml run --rm backend --reset-password
```

The account's other sessions end. Do not pass passwords on the command line or from a script; the command only accepts them typed at the prompt.

## Instance name

Under **Admin → Instance**, give your instance a name of up to 80 characters and select **Save name**. It is shown before sign-in. Clear the name to go back to plain CoreGrind branding.
