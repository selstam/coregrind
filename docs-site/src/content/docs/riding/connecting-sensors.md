---
title: Connecting sensors
description: Connect a smart trainer, heart rate strap, power meter or speed and cadence sensor over Bluetooth.
sidebar:
  order: 1
---

CoreGrind connects directly from your browser to Bluetooth equipment. Nothing needs installing, but you need Chrome or Edge on Windows, macOS, ChromeOS or Android. See [Introduction](/getting-started/introduction/#what-you-need) for other browsers.

## What you can connect

- **Smart trainers** that support the Bluetooth Fitness Machine standard (FTMS). Depending on the trainer, they supply power, cadence, speed and heart rate, and can be controlled in ERG mode.
- **Heart rate monitors**, such as chest straps.
- **Power meters** using the Bluetooth Cycling Power standard.
- **Speed and cadence sensors** using the Bluetooth Cycling Speed and Cadence standard.
- **OpenBikeControl** remotes.

CoreGrind uses Bluetooth only. ANT+ is not supported. See [Supported equipment](/reference/supported-equipment/) for what has been tested.

## Before you start

- Open CoreGrind at its **https://** address. Browsers block Bluetooth on unencrypted addresses.
- Wake the sensor: pedal the trainer or put on the heart rate strap.
- Close other apps and bike computers that might be connected to the trainer. Many trainers accept only one controlling connection at a time.

## Add a device

1. Open **Devices** in the menu.
2. Select **+ Add device**. The browser opens its own list of nearby devices.
3. Choose your device and select **Pair** (or **Connect**). It is saved under **Saved devices**.

The browser's list only shows devices that advertise a supported service. If your device is missing, open **Manage devices** and select **Browse all Bluetooth devices** to see every nearby device. Some trainers, including some Wahoo KICKR models, need this.

Pairing in your operating system's Bluetooth settings is not needed, and it does not replace choosing the device in the browser.

## Choose where each reading comes from

Each measurement has its own source: **Power**, **Heart rate**, **Cadence** and **Speed**. Use **Choose source** (or **Change**) on a measurement to pick the device that supplies it. For example, take power and cadence from the trainer and heart rate from a chest strap.

If more than one trainer is connected, choose which one CoreGrind controls separately from where the readings come from.

A wheel speed sensor needs your wheel size first: set **Wheel circumference (mm)** on the sensor in **Devices** before you use it for speed.

## Reconnecting

If a sensor drops out during a ride, CoreGrind tries to reconnect automatically for as long as the tab stays open. Select **Stop reconnecting** to give up.

### Reconnecting after you close the browser

CoreGrind can reconnect saved devices on its own when you come back, without the browser's device list. This only works if the browser remembers that you allowed the site to use each device. Chrome and Edge only remember this with an experimental setting:

1. Open `chrome://flags/#enable-web-bluetooth-new-permissions-backend` (in Edge, `edge://flags/#enable-web-bluetooth-new-permissions-backend`).
2. Set **Use the new permissions backend for Web Bluetooth** to **Enabled** and relaunch the browser.
3. In CoreGrind, choose each saved device once more with **Select in browser**.

From then on, your devices reconnect when you open CoreGrind in the same browser profile at the same address.

Without the setting, a saved device shows **Select saved device in browser** after the browser restarts. Use **Select in browser** on its row and choose it from the list. Its source assignments are kept.

## Disconnect or remove a device

- **Disconnect** stops using a device but keeps it under Saved devices. **Disconnect all** does the same for every device.
- **Remove device** deletes it from Saved devices and clears the measurements it supplied.

## Troubleshooting

| Problem | What to try |
| --- | --- |
| **+ Add device** is greyed out, or Devices says *Bluetooth is unavailable in this browser* | Use Chrome or Edge, and open CoreGrind at its https:// address. |
| Your device is not in the browser's list | Wake it, check that no other app is connected to it, then try **Browse all Bluetooth devices**. |
| The trainer connects but ERG does not take over | Close other trainer apps and bike computers, then reconnect. |
| Devices must be chosen again every time | Turn on the browser setting in [Reconnecting after you close the browser](#reconnecting-after-you-close-the-browser). |

If a problem keeps happening, turn on **Settings → Devices & sensors → Enable Bluetooth debugging** before your next ride. CoreGrind then saves a detailed connection trace with the activity, which you can open under **Bluetooth diagnostics** in the activity's details. Use **Download all events** there to save the whole trace as a file you can share with whoever runs your instance.
