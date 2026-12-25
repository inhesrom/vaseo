# Settings sync

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 03
Map: ../map.md

## Question

Where do synced settings live, and what happens when devices disagree?

Settle the store (one chosen host, every host, or a file the user syncs), the file format, what happens when that host is offline, conflicts between two edits, and how a new device gets its first copy. Confirm that passwords never enter the synced data.

Known: the daemon has no settings store. A file on one host can be written with conflict detection and watched for changes, using unsupported calls (`../research/paseo-client-surface.md`, section 5).

## Answer

*Delegated default, 2026-12-25: the user asked to proceed and adjust later.*

One chosen host keeps a sync file. Newest change per setting wins. Passwords, tabs and splits are never synced.

Detail: [`../spec.md`](../spec.md).
