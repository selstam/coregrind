---
title: Requirements
description: What you need to run your own CoreGrind instance.
sidebar:
  order: 1
---

:::caution[Alpha]
CoreGrind is an alpha release. Back up before you update.
:::

## Server

- A **64-bit Intel or AMD (x86-64) Linux host with Docker** and Docker Compose v2. There are no ARM images yet, so a Raspberry Pi is not supported. CoreGrind runs as three containers: the web frontend, the API and PostgreSQL 17.
- **Persistent storage** for two Docker volumes: the database, and the keys that protect sign-in sessions.
- **Outbound HTTPS** to the CoreGrind Hub. A new instance has no workouts of its own; it fetches its workout library and training plans from the Hub. See [Configuration](/self-hosting/configuration/#workout-catalog).

## A domain and HTTPS

CoreGrind must be reached over **HTTPS with a valid certificate**:

- Browsers only allow Bluetooth on secure addresses, so riders cannot connect trainers or sensors over plain HTTP.
- Sign-in cookies are always marked secure, and the public address must use HTTPS.

Put CoreGrind behind a **reverse proxy** that terminates TLS, such as Traefik, which the reference setup uses. The containers themselves serve plain HTTP on a port that only the proxy should reach.

## Email

An **SMTP account** that CoreGrind can send from, and an inbox you can use to test delivery. The [first-run wizard](/self-hosting/installation/#8-run-first-time-setup) tests SMTP before creating the first administrator. The administrator must confirm their email before signing in. Email is also used for invitations and password recovery. See [Email](/self-hosting/email/).

## Optional

- A **Strava API application**, if riders should be able to upload rides to Strava. See [Strava integration](/self-hosting/strava/).

## Resources

CoreGrind is designed to stay light. Workouts run in the rider's browser, which also talks to the trainer, so the server mostly stores accounts, workouts and finished activities. A rider's workout keeps running even if the server becomes unreachable mid-ride; the activity uploads when the connection is back.
