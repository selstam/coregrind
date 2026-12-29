---
title: Email
description: Configure SMTP so CoreGrind can send confirmation, invitation and password reset emails.
sidebar:
  order: 4
---

CoreGrind sends email for:

- **Friend requests.** A recipient gets an email when another rider creates a request, with a link to review it after signing in.
- **Confirming new accounts.** Every new account, including the first, must confirm its address before signing in. The link is valid for 24 hours.
- **Invitations** that an administrator sends from **Admin → Invitations**.
- **Password resets**, requested by riders with **Forgot your password?** on the sign-in page or sent by an administrator. A reset link works once, within one hour.
- **Getting started.** A rider with no saved ride seven days after registering gets one reminder.
- **Returning to training.** A rider who has not opened CoreGrind or saved a ride for 30 days gets a reminder every 30 days, at most three times in a row.

Riders can switch off both reminders with **Training reminders** in **Settings → Email preferences**.

Without working email, nobody can register. Set it up before the first account is created.

## Configure email in CoreGrind

Enter SMTP settings during first-time setup or under **Admin → Email**. Before
saving, CoreGrind sends a test to the chosen test recipient during setup, or to
the address of the signed-in administrator editing the settings.

The instance key `COREGRIND_ENCRYPTION_KEY` protects SMTP passwords saved in
PostgreSQL. Set it to a long, randomly generated secret, for example the output of
`openssl rand -hex 32`. CoreGrind derives the encryption key from that value. Keep the secret
separately from the database backup and restore the same key on a new host. If
the original key is unavailable, an administrator can use a new key and replace
the SMTP password in **Admin → Email**.

## Configure email through the environment

Set `COREGRIND_SMTP_HOST` to use SMTP settings from the environment. This takes
precedence over settings saved in CoreGrind. A fresh instance still requires the
instance encryption key during setup. Set the following in `.env.production` as applicable:

| Setting | Value |
| --- | --- |
| `COREGRIND_PUBLIC_URL` | The address riders use, such as `https://coregrind.example.com`. Links in emails point here. Must be HTTPS, with no path. |
| `COREGRIND_SMTP_HOST` | Your mail server, such as `smtp.example.com`. |
| `COREGRIND_SMTP_PORT` | `587` for STARTTLS (default), or `465` with `SslOnConnect`. |
| `COREGRIND_SMTP_SECURESOCKETOPTIONS` | `StartTls` (default), `SslOnConnect` for implicit TLS, or `None` only for a trusted local relay. |
| `COREGRIND_SMTP_AUTHENTICATE` | `true` (default). Set `false` for a relay that needs no login. |
| `COREGRIND_SMTP_USERNAME` | Login for the mail server. |
| `COREGRIND_SMTP_PASSWORD` | Password, or an app password if your provider uses them. |
| `COREGRIND_SMTP_MAILFROM` | Sender address. Your provider must allow sending from it. |
| `COREGRIND_SMTP_TIMEOUTMILLISECONDS` | How long to wait for the mail server, `30000` by default (1 to 120000). |

Apply the settings by running the start command from [Installation](/self-hosting/installation/#6-start-coregrind) again.

## Send a test email

As an administrator, open **Admin → Email** and select **Send test email**. It goes to your own account's address. Check your spam folder too: the confirmation only means the mail server accepted the message.

## Delivery tips

- Use a sender address on a domain you control, with SPF and DKIM set up at your mail provider, so messages are not marked as spam.
- If confirmation emails do not arrive, riders can request a new one with **Resend confirmation email** after a minute.
- If the mail server is down, existing accounts can still sign in, and confirmation links already sent keep working.

## Email texts

The email texts are English templates stored in the database. Editing them, or adding translations, currently means changing the template rows in PostgreSQL directly.
