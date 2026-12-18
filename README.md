# Fault Severity — MyGeotab Add-In (GPSFMS)

A Faults page where the severity sticks. MyGeotab's own Faults page shows
**Unknown** for faults Geotab has no severity for — including faults that used
to be rated Low / Medium / High. This page:

1. **Shows Geotab's severity** as reported on each fault (`FaultData.severity`).
2. **Suggests a severity where Geotab reports Unknown** — what Geotab last
   rated that fault code, on that asset or another one. Shown dashed as
   "Suggested: High" with "Not set" underneath; it is not set until a user sets it.
3. **Lets a user set the severity** — on an Unknown fault or over the top of
   Geotab's value — for every asset with that code or for one asset (marked ✎).
   Stored in MyGeotab `AddInData`, so everyone on the database sees the same thing.

No server: everything runs in the browser on the MyGeotab session.

## Which severity is shown

| Order | Source | Marked |
|---|---|---|
| 1 | Manual severity for this code **on this asset** | ✎ "Set by … · this asset" |
| 2 | Manual severity for this code on **all assets** | ✎ "Set by …" |
| 3 | Geotab's severity on the newest fault record | — |
| 4 | **Suggestion** — the last severity Geotab reported (setting, on by default) | dashed "Suggested: …", "Not set — Geotab shows Unknown. …" |
| 5 | Nothing known | dashed **Unknown** |

Labels are MyGeotab's: `CheckImmediately` Critical, `CheckAtNextHalt` High,
`MaintenanceOnly` Medium, `NoRepairNeeded` Low; no value = Unknown.

A *fault code* is the diagnostic plus the failure mode (SPN + FMI on J1939).
The table has one row per asset + code; repeats in the period are folded into
the **Occurrences** column — a count plus the date, time and state of each record (newest four, "Show all" for the rest) — and the newest record decides state and Geotab's severity.

A suggestion is not a lock: it only fills in Unknown, and follows Geotab if
Geotab reports something else. Geotab rates J1939 faults per asset, so one
truck can be Unknown while others with the same SPN/FMI are High. To make a
severity stay put, click the pill and save — one click confirms the suggestion
for every asset with that code.

### How the suggestion works — and its limit

Each time the page loads it compares what Geotab reports with what it has
saved and writes only what is new or changed (one small record per ~100
codes). Two sources are used when Geotab reports nothing:

* an earlier record **for the same asset** inside the loaded period, else
* the saved value **for the fault code**.

It can only remember severities it has seen: either still inside the loaded
period, or reported on a day someone had the page open **after install**. A
code Geotab turned to Unknown before then, with no rated record left in the
period, shows Unknown until someone sets it. Loading **90 d** once after
installing picks up as much history as possible. Geotab's severity can differ
between vehicles for the same code; the per-code memory holds the most recent
one it saw.

## Using it

* Click any severity pill → pick Critical / High / Medium / Low, choose
  *every asset with this fault code* or *only this asset*, add an optional note.
  **Remove manual severity** returns the row to Geotab's value.
* Tiles filter by severity; **Set manually** shows what users have set;
  **Suggested — not set** is the to-do list of Unknowns with a suggestion. Click the active tile again to clear it.
* Period chips (1 h / 4 h / 12 h / Today / 24 h / 7 d / 30 d / 90 d) roll forward on
  Refresh; **Custom…** takes an exact from/to date and time (local time, up to
  366 days) and stays fixed. Also source chips (J1939 / OBD / GO
  device …), *Active only*, group picker, search, sortable headers, **Details**
  per row (description, effect, recommendation), **Export CSV** of what is shown.
* **Settings** (shared): default period, suggestions on/off, leave out
  dismissed faults, and the list of every manual severity with who set it.

Changing a severity here does **not** change anything in MyGeotab's own Faults
page, exception rules or reports — Geotab offers no way to write a fault's
severity. It only changes this page and its CSV.

## Storage

`AddInData`, add-in id `aOc0EJCVps0OBi8jkkpZJMg`, group Company:

| `details.kind` | Contents |
|---|---|
| `override` | `key` (diagnosticId\|failureModeId), `deviceId` ("" = all assets), `severity`, `note`, `prior` (what Geotab reported then), `label`, `assetName`, `by`, `at` |
| `baseline` | `e`: array of `"codeKey~C|H|M|L~YYYY-MM-DD"` — the last severity Geotab reported per code. Appended as learned; rewritten into full records once there are more than 30. |
| `settings` | `windowDays`, `useHistory`, `hideDismissed`, `by`, `at` |

A user whose security clearance cannot write AddInData gets the page
read-only: saved severities still apply, the dialog says why it can't save.

## API use

`Get` on `AddInData`, `Group`, `Device`, `FailureMode`, `Controller` once per
page open; `Get FaultData` for the period (a piece that returns 50,000 records
is split in half and re-read, so nothing is cut off); `Get Diagnostic` by id,
100 per multiCall, only for the codes that occur. `Add` / `Set` / `Remove` on
`AddInData` only.

## Develop

```
cd C:\Users\User\Projects\faults-severity-addin
npm install
npm run dev          # standalone preview with made-up demo data
npm test             # rules: precedence, remembering, grouping, loaders, CSV
npm run build        # typecheck + dist/
python test/run_browser_test.py   # optional: headless end-to-end through a mock MyGeotab api (needs playwright)
```

`dist/` is committed — GitHub Pages serves it. `vite.config.ts` `base` is the
absolute Pages URL because MyGeotab injects the page into my.geotab.com.

## Push to GitHub & enable Pages

Create an empty public repo `Austin-GPSFMS/faults-severity-addin`, then:

```
cd C:\Users\User\Projects\faults-severity-addin
git init -b main
git add .
git commit -m "Fault Severity add-in v1.0.0"
git remote add origin https://github.com/Austin-GPSFMS/faults-severity-addin.git
git push -u origin main
```

Repo → Settings → Pages → Deploy from branch → `main` / root. Then in
MyGeotab: Administration → System → System Settings → Add-Ins → New Add-In →
paste `config.json`. The page appears under **Maintenance → Fault Severity**.

This repo is public: demo and test data are made up. Keep client names,
database names, user names and device ids out of code, tests and docs.
