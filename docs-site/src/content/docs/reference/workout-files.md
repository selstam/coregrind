---
title: Workout files
description: The workout file types CoreGrind imports and exports, and their limits.
sidebar:
  order: 2
---

## Formats

| Format | Import | Export |
| --- | --- | --- |
| CoreGrind workout (`.cgw`) | Yes | Yes, with **Export native** |
| CoreGrind workout or block (`.json`) | Yes | Blocks are exported as `.json` |
| Zwift workout (`.zwo`) | Yes | No |

CoreGrind's own format keeps everything a workout contains. Use it to move workouts between CoreGrind instances or to keep a copy.

## Importing

Go to **Library → Import workouts** and drop files on the page or select **Choose files**. You can mix CoreGrind and Zwift files in one go.

- **One file** opens for review first. You see any conversion warnings and can rename it before saving.
- **Several files** are saved straight away. The results list each file as imported, imported with warnings, renamed, skipped as a duplicate, or failed with the reason.

A file you have already imported is skipped as a duplicate. A workout whose name is taken is saved under a new name.

Limits per import: up to 2,000 files and 64 MB in total, and 256 KB per file.

## Zwift files (`.zwo`)

CoreGrind converts these Zwift workout elements:

- steady efforts (`SteadyState`), warm-ups, cool-downs and ramps,
- on/off intervals (`IntervalsT`),
- free-ride segments with a fixed duration,
- cadence targets, fixed or as a range,
- on-screen text messages,
- tags.

Power targets stay as a share of FTP, as in Zwift. The file's author and category are added to the workout description.

Some files import with a **warning**, for example when messages inside repeated intervals had to be spread out over the individual repeats, or a cadence-only free ride became a steady interval without a power target. Check the result in the editor.

A file **fails** to import if it is not a cycling workout, uses elements CoreGrind does not support, or has incomplete or ambiguous targets. The results show the reason for each file.
