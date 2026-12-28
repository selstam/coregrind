---
title: Supported equipment
description: Trainers, sensors, browsers and operating systems that have been tested with CoreGrind.
sidebar:
  order: 1
---

CoreGrind works with Bluetooth equipment that uses the standard Bluetooth services listed in [Connecting sensors](/riding/connecting-sensors/#what-you-can-connect). Trainers do not always implement those standards the same way, so a device only counts as tested once someone has ridden with it.

## Tested combinations

Last updated 8 December 2026.

| Equipment | Type | Tested on | Result |
| --- | --- | --- | --- |
| Wahoo KICKR BIKE | Smart trainer | Chrome 158, Windows | ✅ Connect, ERG, pause and stop work |
| Wahoo TICKR | Heart rate | Chrome 158, Windows | ✅ Heart rate works |
| Stages SB20 | Smart trainer | Not recorded | ❌ Connects, but ERG does not engage. Retest pending. |

Combinations not listed are untested. They may well work.

### Planned tests

- Elite Drivo II (smart trainer): Android with Chrome, Linux with Chrome or Chromium, Windows with DuckDuckGo.
- A Wahoo heart rate strap: the same platforms.

## Browsers

| Browser | Bluetooth equipment |
| --- | --- |
| Chrome, Edge (Windows, macOS, ChromeOS, Android) | Supported |
| Chrome or Chromium on Linux | Not yet tested |
| Firefox | Not supported by the browser |
| Safari | Not supported by the browser |
| Any browser on iPhone or iPad | Not supported by the browser |

## Known issues

- **Stages SB20:** ERG never engaged in testing. Close other trainer apps and bike computers before retesting.

## Report a result

If you have ridden with equipment that is not listed, tell whoever runs your instance. Include the device model, its firmware version if you know it, your operating system and browser with version, and what worked: connecting, live readings, ERG, pause and stop, and reconnecting after the device dropped out.
