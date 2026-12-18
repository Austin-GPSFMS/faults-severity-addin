/**
 * Offline rules check: bundles the pure severity/csv/demo utilities with
 * esbuild and asserts the resolution, remembering and grouping behaviour.
 *   npm test
 */
import { build } from "esbuild";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, ".build");
mkdirSync(outDir, { recursive: true });
const outFile = resolve(outDir, "rules.mjs");
await build({ entryPoints: [resolve(here, "rules-entry.ts")], bundle: true, format: "esm", platform: "node", outfile: outFile, logLevel: "silent" });
const m = await import(pathToFileURL(outFile).href);

const now = new Date("2026-12-17T18:00:00Z");
const demo = () => m.buildDemo(now);
const rowsOf = (d, extra = {}) =>
  m.buildRows({ faults: d.faults, devices: d.devices, diagnostics: d.diagnostics, failureModes: d.failureModes, controllers: d.controllers, overrides: d.overrides, baseline: d.baseline, settings: m.DEFAULT_SETTINGS, ...extra });
const find = (rows, deviceId, diag, fm = "") => rows.find((r) => r.key === m.rowKey(deviceId, m.codeKey(diag, fm)));

let n = 0;
const check = async (name, fn) => { await fn(); n += 1; console.log("  ✓", name); };

await check("API shapes: severity values, bare-string and {id} references, dismissed, lamps", () => {
  assert.equal(m.normalizeSeverity("CheckImmediately"), "CheckImmediately");
  assert.equal(m.normalizeSeverity("checkatnexthalt"), "CheckAtNextHalt");
  assert.equal(m.normalizeSeverity("NotAvailable"), null);
  assert.equal(m.normalizeSeverity(undefined), null);
  assert.equal(m.normalizeSeverity(60), null);
  // Shapes as returned by Get FaultData.
  const go = m.normalizeFault({ id: "bF3C", device: { id: "b3E5" }, diagnostic: { id: "dxA" }, controller: { id: "ControllerGoDeviceId" }, failureMode: "NoFailureModeId", faultState: "Active", count: 1, dateTime: "2026-11-20T15:29:47.827Z", malfunctionLamp: false });
  assert.equal(go.failureModeId, "");
  assert.equal(go.geotabSeverity, null);
  assert.equal(go.dismissed, false);
  const obd = m.normalizeFault({ id: "bF2A", device: { id: "b359" }, diagnostic: { id: "dxB" }, controller: { id: "c1" }, failureMode: { id: "b2736" }, faultState: "Active", count: 3, dateTime: "2026-11-14T17:44:04.360Z", severity: "MaintenanceOnly", riskOfBreakdown: 4.27, amberWarningLamp: true, dismissDateTime: "2026-11-15T00:00:00Z", dismissUser: { id: "b1" } });
  assert.equal(obd.failureModeId, "b2736");
  assert.equal(obd.geotabSeverity, "MaintenanceOnly");
  assert.equal(obd.risk, 4.27);
  assert.deepEqual(obd.lamps, ["Amber warning"]);
  assert.equal(obd.dismissed, true);
  assert.equal(m.normalizeFault({ id: "x", device: { id: "b1" } }), null);
  assert.equal(m.normalizeFault({ id: "y", device: { id: "b1" }, diagnostic: { id: "d" }, dateTime: "2026-01-01T00:00:00Z", riskOfBreakdown: -1 }).risk, null);
});

await check("precedence: asset override > code override > Geotab > remembered > Unknown", () => {
  const ov = (severity) => ({ kind: "override", key: "k", deviceId: "", severity, note: "", geotabWas: null, label: "", assetName: "", by: "", at: "2026-01-01" });
  const rem = { severity: "CheckAtNextHalt", at: "2026-11-01", from: "code" };
  const r = (i) => m.resolveSeverity({ useHistory: true, ...i });
  assert.deepEqual([r({ geotab: "NoRepairNeeded", assetOverride: ov("CheckImmediately"), codeOverride: ov("MaintenanceOnly"), remembered: rem }).severity, r({ geotab: "NoRepairNeeded", assetOverride: ov("CheckImmediately") }).source], ["CheckImmediately", "override-asset"]);
  assert.equal(r({ geotab: "NoRepairNeeded", codeOverride: ov("MaintenanceOnly"), remembered: rem }).source, "override-code");
  assert.deepEqual(r({ geotab: "NoRepairNeeded", remembered: rem }), { severity: "NoRepairNeeded", source: "geotab", override: null });
  assert.deepEqual(r({ geotab: null, remembered: rem }), { severity: "CheckAtNextHalt", source: "history", override: null });
  assert.deepEqual(m.resolveSeverity({ geotab: null, remembered: rem, useHistory: false }), { severity: "Unknown", source: "none", override: null });
  assert.deepEqual(r({ geotab: null }), { severity: "Unknown", source: "none", override: null });
});

await check("rows: one per asset + code, newest record decides", () => {
  const rows = rowsOf(demo());
  assert.equal(rows.length, 12);
  const oil = find(rows, "d1", "dx-oil", "fm-1");
  assert.equal(oil.occurrences, 2);
  assert.equal(oil.instances.length, 2);
  assert.ok(oil.instances[0].at > oil.instances[1].at); // newest first
  assert.equal(oil.instances[0].at, oil.lastSeen);
  assert.equal(oil.instances[1].at, oil.firstSeen);
  assert.equal(oil.instances[0].state, "Active");
  assert.equal(oil.severity, "CheckImmediately");
  assert.equal(oil.source, "geotab");
  assert.equal(oil.codeText, "SPN 100 · FMI 1");
  assert.equal(oil.sourceLabel, "J1939");
  assert.ok(oil.firstSeen < oil.lastSeen);
  assert.ok(oil.recommendation.startsWith("Stop the vehicle"));
});

await check("Geotab dropped to Unknown on the same asset → last reported value kept", () => {
  const egr = find(rowsOf(demo()), "d3", "dx-egr", "fm-18");
  assert.equal(egr.geotabSeverity, null);
  assert.equal(egr.severity, "CheckAtNextHalt");
  assert.equal(egr.source, "history");
  assert.equal(egr.remembered.from, "asset");
  assert.equal(egr.occurrences, 3);
  assert.equal(egr.risk, 12.5);
});

await check("Geotab Unknown, saved per-code record remembers it; switch off → Unknown", () => {
  const d = demo();
  const cat = find(rowsOf(d), "d5", "dx-cat");
  assert.equal(cat.severity, "MaintenanceOnly");
  assert.equal(cat.source, "history");
  assert.equal(cat.remembered.from, "code");
  const off = find(rowsOf(d, { settings: { ...m.DEFAULT_SETTINGS, useHistory: false } }), "d5", "dx-cat");
  assert.equal(off.severity, "Unknown");
  assert.equal(off.source, "none");
  assert.equal(off.remembered.severity, "MaintenanceOnly"); // still offered as a hint
});

await check("overrides: code-wide covers every asset; asset-scoped beats Geotab on one asset only", () => {
  const rows = rowsOf(demo());
  for (const dev of ["d2", "d4"]) {
    const t = find(rows, dev, "dx-tpms");
    assert.equal(t.severity, "MaintenanceOnly");
    assert.equal(t.source, "override-code");
    assert.equal(t.geotabSeverity, null);
  }
  assert.equal(find(rows, "d6", "dx-unplug").severity, "CheckAtNextHalt");
  assert.equal(find(rows, "d6", "dx-unplug").source, "override-asset");
  assert.equal(find(rows, "d1", "dx-unplug").severity, "NoRepairNeeded");
  assert.equal(find(rows, "d5", "dx-abs", "fm-5").severity, "Unknown");
});

await check("override duplicates: newest wins, older ones are flagged for removal", () => {
  const d = demo();
  const older = { ...d.overrides[0], id: "old", severity: "NoRepairNeeded", at: "2020-01-01T00:00:00Z" };
  const rows = rowsOf(d, { overrides: [older, ...d.overrides] });
  assert.equal(find(rows, "d2", "dx-tpms").severity, "MaintenanceOnly");
  assert.deepEqual(m.supersededOverrides([older, ...d.overrides]).map((o) => o.id), ["old"]);
});

await check("counts, tile filters, scope and sort", () => {
  const d = demo();
  const rows = rowsOf(d);
  const c = m.countRows(rows);
  assert.deepEqual(c.byLevel, { CheckImmediately: 1, CheckAtNextHalt: 2, MaintenanceOnly: 5, NoRepairNeeded: 2, Unknown: 2 });
  assert.equal(c.edited, 3);
  assert.equal(c.restored, 3);
  assert.equal(c.geotabUnknown, 7);
  assert.equal(m.viewRows(rows, "Unknown").length, 2);
  assert.equal(m.viewRows(rows, "edited").length, 3);
  const north = m.expandGroups(["g-north"], d.groups);
  assert.equal(m.expandGroups(["GroupCompanyId"], d.groups), null);
  assert.equal(m.expandGroups([], d.groups), null);
  assert.deepEqual([...m.expandGroups(["GroupCompanyId".replace("Company", "X"), "g-south"], d.groups)].sort(), ["GroupXId", "g-south"]);
  const scoped = m.scopeRows(rows, { groupScope: north, source: "all", activeOnly: false, search: "" });
  assert.ok(scoped.every((r) => ["d1", "d2", "d3"].includes(r.deviceId)));
  assert.equal(m.scopeRows(rows, { groupScope: null, source: "GO device", activeOnly: false, search: "" }).length, 4);
  assert.equal(m.scopeRows(rows, { groupScope: null, source: "all", activeOnly: true, search: "" }).length, 9);
  assert.equal(m.scopeRows(rows, { groupScope: null, source: "all", activeOnly: false, search: "spn 789" }).length, 2);
  const sorted = m.sortRows(rows, m.DEFAULT_SORT);
  assert.equal(sorted[0].severity, "CheckImmediately");
  assert.equal(sorted.at(-1).severity, "Unknown");
  for (let i = 1; i < sorted.length; i++) assert.ok(m.SEVERITY_RANK[sorted[i - 1].severity] >= m.SEVERITY_RANK[sorted[i].severity]);
  assert.equal(m.sortRows(rows, { key: "asset", dir: "asc" })[0].assetName, "Demo Loader 7");
});

await check("remembering: what gets written, and what does not", () => {
  const d = demo();
  const observed = m.observeBaseline(d.faults);
  // Codes with a severity somewhere in the window — including the one Geotab has since dropped.
  assert.deepEqual([...observed.keys()].sort(), ["dx-def|fm-18", "dx-egr|fm-18", "dx-evap|", "dx-oil|fm-1", "dx-unplug|"]);
  assert.equal(observed.get("dx-egr|fm-18").severity, "CheckAtNextHalt");
  const delta = m.baselineDelta(d.baseline, observed);
  assert.equal(delta.length, 5);
  const known = m.mergeBaseline(new Map(d.baseline), delta);
  assert.equal(known.size, 6);
  // Second open: nothing new → nothing written.
  assert.equal(m.baselineDelta(known, observed).length, 0);
  // Same severity on a later date → still nothing written.
  const later = new Map([["dx-oil|fm-1", { severity: "CheckImmediately", date: "2027-01-01" }]]);
  assert.equal(m.baselineDelta(known, later).length, 0);
  // Geotab changed its mind → written, newer wins; an older differing value does not overwrite.
  const changed = new Map([["dx-oil|fm-1", { severity: "CheckAtNextHalt", date: "2027-01-01" }]]);
  assert.equal(m.baselineDelta(known, changed).length, 1);
  assert.equal(m.mergeBaseline(new Map(known), changed).get("dx-oil|fm-1").severity, "CheckAtNextHalt");
  assert.equal(m.baselineDelta(known, new Map([["dx-oil|fm-1", { severity: "NoRepairNeeded", date: "2020-01-01" }]])).length, 0);
});

await check("remembering: encode / decode / pack under the AddInData size limit / parse store rows", () => {
  const e = ["aGWf6dcOpR0KyU0XzIa4qeA|b2736", { severity: "MaintenanceOnly", date: "2026-12-01" }];
  assert.deepEqual(m.decodeBaseline(m.encodeBaseline(...e)), e);
  assert.equal(m.decodeBaseline("nope"), null);
  assert.equal(m.decodeBaseline("k~X~2026-12-01"), null);
  const many = Array.from({ length: 900 }, (_, i) => [`aDiagnosticIdNumber${String(i).padStart(5, "0")}xx|b27${i % 90}`, { severity: m.SEVERITIES[i % 4], date: "2026-12-01" }]);
  const chunks = m.packBaseline(many);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.flat().length, 900);
  for (const c of chunks) assert.ok(JSON.stringify({ kind: "baseline", v: 1, by: "someone@example.com", at: now.toISOString(), e: c }).length < 10000);
  const store = m.parseStoreRows([
    { id: "r1", addInId: m.ADDIN_DATA_ID, details: { kind: "baseline", v: 1, e: chunks[0] } },
    { id: "r2", addInId: m.ADDIN_DATA_ID, details: JSON.stringify({ kind: "baseline", v: 1, e: [m.encodeBaseline(many[0][0], { severity: "CheckImmediately", date: "2027-02-02" }), "garbage"] }) },
    { id: "r3", addInId: m.ADDIN_DATA_ID, details: { kind: "override", key: "dx|", deviceId: "", severity: "CheckAtNextHalt", note: "n", prior: "CheckAtNextHalt", by: "a@example.com", at: "2026-12-01T00:00:00Z" } },
    { id: "r4", addInId: m.ADDIN_DATA_ID, details: { kind: "override", key: "dx|", severity: "Banana" } },
    { id: "r5", addInId: m.ADDIN_DATA_ID, details: { kind: "settings", windowDays: 30, useHistory: false, at: "2026-12-02" } },
    { id: "r6", addInId: m.ADDIN_DATA_ID, details: { kind: "settings", windowDays: 12345, at: "2026-12-01" } },
    { id: "r7", addInId: m.ADDIN_DATA_ID, details: "{not json" },
  ]);
  assert.deepEqual(store.baselineIds, ["r1", "r2"]);
  assert.equal(store.baseline.get(many[0][0]).severity, "CheckImmediately"); // newer date wins across records
  assert.equal(store.overrides.length, 1);
  assert.equal(store.overrides[0].geotabWas, "CheckAtNextHalt");
  assert.deepEqual([store.settings.id, store.settings.windowDays, store.settings.useHistory, store.settings.hideDismissed], ["r5", 30, false, true]);
});

await check("fault loader splits a window that hits the result limit and drops nothing", async () => {
  const from = new Date("2026-12-10T00:00:00Z");
  const to = new Date("2026-12-17T00:00:00Z");
  const all = Array.from({ length: 23 }, (_, i) => ({ id: `f${i}`, device: { id: "b1" }, diagnostic: { id: `dx${i % 3}` }, failureMode: "NoFailureModeId", controller: { id: "c" }, faultState: "Active", count: 1, dateTime: new Date(from.getTime() + (i + 0.5) * 7 * 3600_000).toISOString(), ...(i === 5 ? { dismissDateTime: "2026-12-16T00:00:00Z" } : {}) }));
  const calls = [];
  const api = {
    call(method, params, ok) {
      calls.push(params);
      const a = new Date(params.search.fromDate).getTime(), b = new Date(params.search.toDate).getTime();
      ok(all.filter((f) => { const t = new Date(f.dateTime).getTime(); return t >= a && t <= b; }).slice(0, params.resultsLimit));
    },
  };
  const out = await m.fetchFaults(api, from, to, { excludeDismissed: false, limit: 5 });
  assert.equal(out.faults.length, 23);
  assert.ok(out.requests > 5);
  assert.equal(calls[0].search.excludeDismissed, undefined);
  const hidden = await m.fetchFaults(api, from, to, { excludeDismissed: true, limit: 50 });
  assert.equal(hidden.faults.length, 22); // filtered client-side too, in case the server ignores the flag
  assert.equal(calls.at(-1).search.excludeDismissed, true);
});

await check("diagnostic names: asked for once per id, unknown ids tolerated", async () => {
  let asked = 0;
  const api = {
    call() { throw new Error("multiCall expected"); },
    multiCall(calls, ok) {
      asked += calls.length;
      ok(calls.map(([, p]) => (p.search.id === "gone" ? [] : [{ id: p.search.id, name: `Name of ${p.search.id}`, code: 42, source: "SourceObdId" }])));
    },
  };
  const ids = Array.from({ length: 230 }, (_, i) => `dx${i}`);
  const map = await m.fetchDiagnostics(api, [...ids, ...ids, "gone"]);
  assert.equal(asked, 231);
  assert.equal(map.get("dx7").name, "Name of dx7");
  assert.equal(map.get("dx7").sourceId, "SourceObdId");
  assert.equal(map.get("gone").name, "gone");
  await m.fetchDiagnostics(api, ["dx1", "gone", "dx229"]);
  assert.equal(asked, 231);
});

await check("CSV: header + one line per row, values escaped", () => {
  const rows = m.sortRows(rowsOf(demo()), m.DEFAULT_SORT);
  const lines = m.rowsToCsv(rows).split("\r\n");
  assert.equal(lines.length, rows.length + 1);
  assert.ok(lines[0].startsWith("Asset,Serial,Code,Fault"));
  assert.ok(lines.some((l) => l.includes("Manual (all assets)") && l.includes("alex.demo@example.com")));
  assert.ok(lines.some((l) => l.includes("Suggested — not set")));
  assert.ok(lines.some((l) => l.includes('"Catalyst system efficiency below threshold (bank 1)"') === false && l.includes("Catalyst system efficiency")));
});

await check("state: None + inactive/cleared status reads Inactive / Cleared", () => {
  const f = (faultState, effectiveStatus) => m.normalizeFault({ id: "x", device: { id: "b1" }, diagnostic: { id: "d" }, dateTime: "2026-12-17T19:01:35Z", faultState, faultStates: effectiveStatus ? { effectiveStatus } : undefined }).state;
  assert.equal(f("None", "FaultStatusInactiveId"), "Inactive");
  assert.equal(f("None", "FaultStatusClearedId"), "Cleared");
  assert.equal(f("None", undefined), "None");
  assert.equal(f("Active", "FaultStatusActiveId"), "Active");
  assert.equal(f("Pending", "FaultStatusPendingId"), "Pending");
  const rows = m.buildRows({ faults: [m.normalizeFault({ id: "x", device: { id: "b1" }, diagnostic: { id: "d" }, dateTime: "2026-12-17T19:01:35Z", faultState: "None", faultStates: { effectiveStatus: "FaultStatusInactiveId" } })], devices: new Map(), diagnostics: new Map(), failureModes: new Map(), controllers: new Map(), overrides: [], baseline: new Map(), settings: m.DEFAULT_SETTINGS });
  assert.equal(rows[0].state, "Inactive");
  assert.equal(rows[0].active, false);
});

await check("period: rolling presets, today, custom, validation", () => {
  const at = new Date(2026, 11, 17, 15, 30, 0); // local time, like the browser
  const last4 = m.resolveRange({ kind: "last", hours: 4 }, at);
  assert.equal(at.getTime() - last4.from.getTime(), 4 * 3600_000);
  assert.equal(last4.to.getTime(), at.getTime());
  assert.equal(last4.label, "last 4 hours");
  assert.equal(m.resolveRange({ kind: "last", hours: 1 }, at).label, "last hour");
  assert.equal(m.resolveRange({ kind: "last", hours: 168 }, at).label, "last 7 days");
  const today = m.resolveRange({ kind: "today" }, at);
  assert.deepEqual([today.from.getHours(), today.from.getMinutes(), today.from.getDate()], [0, 0, 17]);
  assert.equal(today.to.getTime(), at.getTime());
  const from = new Date(2026, 11, 16, 6, 0), to = new Date(2026, 11, 16, 18, 0);
  const custom = m.resolveRange({ kind: "custom", from: from.toISOString(), to: to.toISOString() }, at);
  assert.equal(custom.from.getTime(), from.getTime());
  assert.equal(custom.to.getTime(), to.getTime()); // fixed: does not move with "now"
  assert.match(custom.label, /–/);
  assert.equal(m.toLocalInput(from), "2026-12-16T06:00");
  assert.equal(new Date(m.toLocalInput(to)).getTime(), to.getTime()); // round-trips through the input's format
  assert.equal(m.customRangeError("2026-12-16T06:00", "2026-12-16T18:00", at), null);
  assert.match(m.customRangeError("", "2026-12-16T18:00", at), /both/);
  assert.match(m.customRangeError("2026-12-16T18:00", "2026-12-16T06:00", at), /before/);
  assert.match(m.customRangeError("2026-12-18T06:00", "2026-12-19T06:00", at), /future/);
  assert.match(m.customRangeError("2024-01-01T00:00", "2026-12-16T06:00", at), /366/);
  assert.ok(m.sameRange({ kind: "last", hours: 24 }, { kind: "last", hours: 24 }));
  assert.ok(!m.sameRange({ kind: "last", hours: 24 }, { kind: "today" }));
  assert.ok(m.sameRange({ kind: "today" }, { kind: "today" }));
  assert.equal(m.RANGE_PRESETS.filter((p) => m.sameRange(p.sel, { kind: "last", hours: m.DEFAULT_SETTINGS.windowDays * 24 })).length, 1); // the default period has a chip
});

await check("demo data is made up (public repo)", () => {
  const d = demo();
  for (const dev of d.devices.values()) assert.match(dev.name, /^Demo /);
  for (const o of d.overrides) assert.match(o.by, /@example\.com$/);
});

console.log(`\n${n} checks passed`);
