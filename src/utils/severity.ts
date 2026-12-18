/**
 * Pure rules for Fault Severity — no DOM, no API. Everything here is covered
 * by test/run.mjs.
 *
 *   effective severity = asset override > code override > Geotab (newest record)
 *                        > last severity Geotab reported (if enabled) > Unknown
 */

import type {
  BaselineEntry,
  DeviceInfo,
  FaultRecord,
  FaultRow,
  GeotabGroup,
  LookupEntity,
  OverrideRecord,
  Remembered,
  Settings,
  Severity,
  SeverityLevel,
  SeveritySource,
} from "../types";

// ---------------------------------------------------------------------------
// Severity vocabulary
// ---------------------------------------------------------------------------

/** Highest first. */
export const SEVERITIES: Severity[] = ["CheckImmediately", "CheckAtNextHalt", "MaintenanceOnly", "NoRepairNeeded"];
export const LEVELS: SeverityLevel[] = [...SEVERITIES, "Unknown"];

/** MyGeotab's own labels for the API values. */
export const SEVERITY_LABEL: Record<SeverityLevel, string> = {
  CheckImmediately: "Critical",
  CheckAtNextHalt: "High",
  MaintenanceOnly: "Medium",
  NoRepairNeeded: "Low",
  Unknown: "Unknown",
};

export const SEVERITY_HINT: Record<Severity, string> = {
  CheckImmediately: "Check immediately",
  CheckAtNextHalt: "Check at next stop",
  MaintenanceOnly: "Fix at next maintenance",
  NoRepairNeeded: "No repair needed",
};

export const SEVERITY_RANK: Record<SeverityLevel, number> = {
  CheckImmediately: 4,
  CheckAtNextHalt: 3,
  MaintenanceOnly: 2,
  NoRepairNeeded: 1,
  Unknown: 0,
};

const LETTER: Record<Severity, string> = { CheckImmediately: "C", CheckAtNextHalt: "H", MaintenanceOnly: "M", NoRepairNeeded: "L" };
const FROM_LETTER: Record<string, Severity> = { C: "CheckImmediately", H: "CheckAtNextHalt", M: "MaintenanceOnly", L: "NoRepairNeeded" };

const BY_LOWER = new Map<string, Severity>([
  ...SEVERITIES.map((s) => [s.toLowerCase(), s] as [string, Severity]),
  // The UI labels, in case a build ever returns them.
  ["critical", "CheckImmediately"],
  ["high", "CheckAtNextHalt"],
  ["medium", "MaintenanceOnly"],
  ["low", "NoRepairNeeded"],
]);

/** FaultData.severity → Severity, or null for absent / "NotAvailable" / anything unrecognised. */
export function normalizeSeverity(v: unknown): Severity | null {
  if (typeof v !== "string") return null;
  return BY_LOWER.get(v.trim().toLowerCase()) ?? null;
}

// ---------------------------------------------------------------------------
// Fault records
// ---------------------------------------------------------------------------

/** Entity reference → id. The API sends {id} for real entities and a bare string for system ones ("NoFailureModeId"). */
export function refId(v: unknown): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string") return (v as { id: string }).id;
  return "";
}

/** Fault code = diagnostic + failure mode (SPN + FMI on J1939). The controller is not part of it. */
export function codeKey(diagnosticId: string, failureModeId: string): string {
  return `${diagnosticId}|${failureModeId}`;
}

export function rowKey(deviceId: string, key: string): string {
  return `${deviceId}::${key}`;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * FaultData.faultState only ever says None / Pending / Active; a fault that has gone inactive or been cleared comes
 * back as "None" with the real status in faultStates.effectiveStatus. Show that instead of "None".
 */
function faultState(r: Record<string, unknown>): string {
  const state = str(r.faultState) || "None";
  if (state !== "None") return state;
  const effective = refId((r.faultStates as { effectiveStatus?: unknown } | undefined)?.effectiveStatus);
  if (effective === "FaultStatusInactiveId") return "Inactive";
  if (effective === "FaultStatusClearedId") return "Cleared";
  return state;
}

export function normalizeFault(raw: unknown): FaultRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const deviceId = refId(r.device);
  const diagnosticId = refId(r.diagnostic);
  const dateTime = str(r.dateTime);
  if (!deviceId || !diagnosticId || !dateTime) return null;
  const fm = refId(r.failureMode);
  const lamps: string[] = [];
  if (r.redStopLamp === true) lamps.push("Red stop");
  if (r.malfunctionLamp === true) lamps.push("MIL");
  if (r.amberWarningLamp === true) lamps.push("Amber warning");
  if (r.protectWarningLamp === true) lamps.push("Protect");
  const risk = typeof r.riskOfBreakdown === "number" && r.riskOfBreakdown >= 0 ? r.riskOfBreakdown : null;
  return {
    id: str(r.id),
    deviceId,
    diagnosticId,
    failureModeId: fm === "NoFailureModeId" ? "" : fm,
    controllerId: refId(r.controller),
    dateTime,
    state: faultState(r),
    count: typeof r.count === "number" && r.count > 0 ? r.count : 1,
    dismissed: Boolean(r.dismissDateTime) || (Boolean(refId(r.dismissUser)) && refId(r.dismissUser) !== "NoUserId"),
    geotabSeverity: normalizeSeverity(r.severity),
    risk,
    lamps,
    description: str(r.faultDescription),
    effect: str(r.effectOnComponent),
    recommendation: str(r.recommendation),
  };
}

const SOURCE_LABEL: Record<string, string> = {
  SourceObdId: "OBD",
  SourceObdSaId: "OBD",
  SourceJ1939Id: "J1939",
  SourceJ1708Id: "J1708",
  SourceGeotabGoId: "GO device",
  SourceThirdPartyId: "Third party",
  SourceProprietaryId: "Proprietary",
  SourceLegacyId: "Legacy",
  SourceSystemId: "System",
  SourceUserId: "User",
};

export function sourceLabel(sourceId: string): string {
  if (!sourceId) return "Other";
  return SOURCE_LABEL[sourceId] ?? sourceId.replace(/^Source/, "").replace(/Id$/, "") ?? "Other";
}

function codeText(diag: LookupEntity | undefined, fm: LookupEntity | undefined): string {
  const code = diag?.code;
  if (diag?.sourceId === "SourceJ1939Id" || diag?.sourceId === "SourceJ1708Id") {
    const head = diag.sourceId === "SourceJ1939Id" ? "SPN" : "PID/SID";
    const a = code != null ? `${head} ${code}` : head;
    return fm?.code != null ? `${a} · FMI ${fm.code}` : a;
  }
  return code != null ? `Code ${code}` : "";
}

// ---------------------------------------------------------------------------
// Overrides + remembered severities
// ---------------------------------------------------------------------------

function overrideSlot(key: string, deviceId: string): string {
  return `${key}@${deviceId}`;
}

/** Newest record per (code, scope). */
export function indexOverrides(overrides: OverrideRecord[]): Map<string, OverrideRecord> {
  const out = new Map<string, OverrideRecord>();
  for (const o of overrides) {
    const slot = overrideSlot(o.key, o.deviceId);
    const cur = out.get(slot);
    if (!cur || o.at > cur.at) out.set(slot, o);
  }
  return out;
}

/** Older duplicates of the same (code, scope) — safe to delete after a save. */
export function supersededOverrides(overrides: OverrideRecord[]): OverrideRecord[] {
  const keep = new Set(indexOverrides(overrides).values());
  return overrides.filter((o) => !keep.has(o));
}

export interface Resolution {
  severity: SeverityLevel;
  source: SeveritySource;
  override: OverrideRecord | null;
}

export function resolveSeverity(input: {
  geotab: Severity | null;
  assetOverride?: OverrideRecord | null;
  codeOverride?: OverrideRecord | null;
  remembered?: Remembered | null;
  useHistory: boolean;
}): Resolution {
  if (input.assetOverride) return { severity: input.assetOverride.severity, source: "override-asset", override: input.assetOverride };
  if (input.codeOverride) return { severity: input.codeOverride.severity, source: "override-code", override: input.codeOverride };
  if (input.geotab) return { severity: input.geotab, source: "geotab", override: null };
  if (input.useHistory && input.remembered) return { severity: input.remembered.severity, source: "history", override: null };
  return { severity: "Unknown", source: "none", override: null };
}

// ---------------------------------------------------------------------------
// Baseline: the last severity Geotab reported per fault code, kept in
// AddInData so it survives Geotab dropping the value to Unknown.
// Stored as strings "codeKey~C~2026-12-01" (arrays of strings keep clear of
// AddInData's restrictions on property names).
// ---------------------------------------------------------------------------

export function encodeBaseline(key: string, e: BaselineEntry): string {
  return `${key}~${LETTER[e.severity]}~${e.date}`;
}

export function decodeBaseline(s: unknown): [string, BaselineEntry] | null {
  if (typeof s !== "string") return null;
  const parts = s.split("~");
  if (parts.length !== 3) return null;
  const severity = FROM_LETTER[parts[1]];
  if (!severity || !parts[0] || !/^\d{4}-\d{2}-\d{2}$/.test(parts[2])) return null;
  return [parts[0], { severity, date: parts[2] }];
}

/** Merge entries into `target`; the newer date wins. */
export function mergeBaseline(target: Map<string, BaselineEntry>, entries: Iterable<[string, BaselineEntry]>): Map<string, BaselineEntry> {
  for (const [k, e] of entries) {
    const cur = target.get(k);
    if (!cur || e.date > cur.date) target.set(k, e);
  }
  return target;
}

/** What Geotab reports right now, per code: the newest record that carries a severity. */
export function observeBaseline(faults: FaultRecord[]): Map<string, BaselineEntry> {
  const newest = new Map<string, FaultRecord>();
  for (const f of faults) {
    if (!f.geotabSeverity) continue;
    const k = codeKey(f.diagnosticId, f.failureModeId);
    const cur = newest.get(k);
    if (!cur || f.dateTime > cur.dateTime) newest.set(k, f);
  }
  const out = new Map<string, BaselineEntry>();
  newest.forEach((f, k) => out.set(k, { severity: f.geotabSeverity!, date: f.dateTime.slice(0, 10) }));
  return out;
}

/**
 * Entries worth writing: codes not saved yet, and codes whose severity
 * Geotab has since changed. A newer date alone is not written — that would
 * mean a write on every page open.
 */
export function baselineDelta(known: Map<string, BaselineEntry>, observed: Map<string, BaselineEntry>): Array<[string, BaselineEntry]> {
  const out: Array<[string, BaselineEntry]> = [];
  observed.forEach((e, k) => {
    const cur = known.get(k);
    if (!cur || (cur.severity !== e.severity && e.date > cur.date)) out.push([k, e]);
  });
  return out;
}

/** Split entries into AddInData-sized chunks (a record's JSON must stay under 10,000 characters). */
export function packBaseline(entries: Array<[string, BaselineEntry]>, maxChars = 8000): string[][] {
  const chunks: string[][] = [];
  let cur: string[] = [];
  let size = 0;
  for (const [k, e] of entries) {
    const s = encodeBaseline(k, e);
    if (cur.length > 0 && size + s.length + 3 > maxChars) {
      chunks.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(s);
    size += s.length + 3;
  }
  if (cur.length > 0) chunks.push(cur);
  return chunks;
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export interface BuildInput {
  faults: FaultRecord[];
  devices: Map<string, DeviceInfo>;
  diagnostics: Map<string, LookupEntity>;
  failureModes: Map<string, LookupEntity>;
  controllers: Map<string, LookupEntity>;
  overrides: OverrideRecord[];
  baseline: Map<string, BaselineEntry>;
  settings: Settings;
}

/** One row per asset + fault code; the newest record decides state and Geotab's severity. */
export function buildRows(input: BuildInput): FaultRow[] {
  const groups = new Map<string, FaultRecord[]>();
  for (const f of input.faults) {
    const k = rowKey(f.deviceId, codeKey(f.diagnosticId, f.failureModeId));
    const list = groups.get(k);
    if (list) list.push(f);
    else groups.set(k, [f]);
  }
  const ov = indexOverrides(input.overrides);
  const rows: FaultRow[] = [];
  groups.forEach((list, key) => {
    list.sort((a, b) => (a.dateTime < b.dateTime ? 1 : a.dateTime > b.dateTime ? -1 : 0));
    const latest = list[0];
    const ck = codeKey(latest.diagnosticId, latest.failureModeId);
    const dev = input.devices.get(latest.deviceId);
    const diag = input.diagnostics.get(latest.diagnosticId);
    const fm = latest.failureModeId ? input.failureModes.get(latest.failureModeId) : undefined;
    const ctrl = input.controllers.get(latest.controllerId);

    let remembered: Remembered | null = null;
    if (!latest.geotabSeverity) {
      const earlier = list.find((f) => f.geotabSeverity);
      if (earlier) remembered = { severity: earlier.geotabSeverity!, at: earlier.dateTime, from: "asset" };
      else {
        const b = input.baseline.get(ck);
        if (b) remembered = { severity: b.severity, at: b.date, from: "code" };
      }
    }
    const res = resolveSeverity({
      geotab: latest.geotabSeverity,
      assetOverride: ov.get(overrideSlot(ck, latest.deviceId)) ?? null,
      codeOverride: ov.get(overrideSlot(ck, "")) ?? null,
      remembered,
      useHistory: input.settings.useHistory,
    });
    const withText = (pick: (f: FaultRecord) => string) => pick(list.find((f) => pick(f)) ?? latest);
    const sourceId = diag?.sourceId ?? "";
    rows.push({
      key,
      deviceId: latest.deviceId,
      assetName: dev?.name ?? latest.deviceId,
      serialNumber: dev?.serialNumber ?? "",
      groupIds: dev?.groupIds ?? [],
      codeKey: ck,
      diagnosticId: latest.diagnosticId,
      failureModeId: latest.failureModeId,
      codeText: codeText(diag, fm),
      name: diag?.name ?? latest.diagnosticId,
      failureModeName: fm?.name ?? "",
      sourceId,
      sourceLabel: sourceLabel(sourceId),
      controllerName: ctrl?.name ?? "",
      state: latest.state,
      active: latest.state === "Active",
      dismissed: latest.dismissed,
      occurrences: list.length,
      instances: list.map((f) => ({ at: f.dateTime, state: f.state })),
      count: list.reduce((n, f) => n + f.count, 0),
      firstSeen: list[list.length - 1].dateTime,
      lastSeen: latest.dateTime,
      risk: list.find((f) => f.risk != null)?.risk ?? null,
      lamps: latest.lamps,
      description: withText((f) => f.description),
      effect: withText((f) => f.effect),
      recommendation: withText((f) => f.recommendation),
      geotabSeverity: latest.geotabSeverity,
      severity: res.severity,
      source: res.source,
      override: res.override,
      remembered,
    });
  });
  return rows;
}

/** "Code 587 — TPMS system fault" for the override list. */
export function rowLabel(r: Pick<FaultRow, "codeText" | "name" | "failureModeName">): string {
  const name = r.failureModeName ? `${r.name} (${r.failureModeName})` : r.name;
  return r.codeText ? `${r.codeText} — ${name}` : name;
}

// ---------------------------------------------------------------------------
// Filter / count / sort
// ---------------------------------------------------------------------------

export type ViewFilter = "all" | SeverityLevel | "edited" | "restored";

export interface Counts {
  all: number;
  byLevel: Record<SeverityLevel, number>;
  edited: number;
  restored: number;
  /** Rows Geotab itself reports as Unknown, whatever this page shows. */
  geotabUnknown: number;
}

export function countRows(rows: FaultRow[]): Counts {
  const byLevel: Record<SeverityLevel, number> = { CheckImmediately: 0, CheckAtNextHalt: 0, MaintenanceOnly: 0, NoRepairNeeded: 0, Unknown: 0 };
  let edited = 0;
  let restored = 0;
  let geotabUnknown = 0;
  for (const r of rows) {
    byLevel[r.severity] += 1;
    if (r.override) edited += 1;
    if (r.source === "history") restored += 1;
    if (!r.geotabSeverity) geotabUnknown += 1;
  }
  return { all: rows.length, byLevel, edited, restored, geotabUnknown };
}

/** Selected groups + every group beneath them; null = whole company. */
export function expandGroups(ids: string[], groupsById: Map<string, GeotabGroup>): Set<string> | null {
  if (ids.length === 0 || ids.includes("GroupCompanyId")) return null;
  const out = new Set<string>();
  const stack = [...ids];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    for (const c of groupsById.get(id)?.children ?? []) stack.push(c.id);
  }
  return out;
}

export interface Scope {
  groupScope: Set<string> | null;
  /** "all" or a source label ("J1939", "GO device", …). */
  source: string;
  activeOnly: boolean;
  search: string;
}

/** Everything except the tile filter, so the tiles count what the tiles would show. */
export function scopeRows(rows: FaultRow[], scope: Scope): FaultRow[] {
  const q = scope.search.trim().toLowerCase();
  return rows.filter((r) => {
    if (scope.groupScope && !r.groupIds.some((g) => scope.groupScope!.has(g))) return false;
    if (scope.source !== "all" && r.sourceLabel !== scope.source) return false;
    if (scope.activeOnly && !r.active) return false;
    if (q) {
      const hay = `${r.assetName} ${r.serialNumber} ${r.codeText} ${r.name} ${r.failureModeName} ${r.controllerName} ${r.sourceLabel} ${r.description}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function viewRows(rows: FaultRow[], view: ViewFilter): FaultRow[] {
  if (view === "all") return rows;
  if (view === "edited") return rows.filter((r) => r.override);
  if (view === "restored") return rows.filter((r) => r.source === "history");
  return rows.filter((r) => r.severity === view);
}

export type SortKey = "severity" | "asset" | "fault" | "source" | "state" | "occurrences" | "lastSeen" | "firstSeen" | "risk";
export interface SortState {
  key: SortKey;
  dir: "asc" | "desc";
}
export const DEFAULT_SORT: SortState = { key: "severity", dir: "desc" };

export function sortRows(rows: FaultRow[], sort: SortState): FaultRow[] {
  const sign = sort.dir === "asc" ? 1 : -1;
  const cmpStr = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  const primary = (a: FaultRow, b: FaultRow): number => {
    switch (sort.key) {
      case "severity":
        return SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
      case "asset":
        return cmpStr(a.assetName, b.assetName);
      case "fault":
        return cmpStr(`${a.name} ${a.codeText}`, `${b.name} ${b.codeText}`);
      case "source":
        return cmpStr(a.sourceLabel, b.sourceLabel);
      case "state":
        return cmpStr(a.state, b.state);
      case "occurrences":
        return a.occurrences - b.occurrences;
      case "lastSeen":
        return cmpStr(a.lastSeen, b.lastSeen);
      case "firstSeen":
        return cmpStr(a.firstSeen, b.firstSeen);
      case "risk":
        return (a.risk ?? -1) - (b.risk ?? -1);
    }
  };
  return [...rows].sort((a, b) => sign * primary(a, b) || (a.lastSeen < b.lastSeen ? 1 : a.lastSeen > b.lastSeen ? -1 : 0) || cmpStr(a.assetName, b.assetName));
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export const WINDOW_CHOICES = [1, 7, 30, 90];
export const DEFAULT_SETTINGS: Settings = { windowDays: 7, useHistory: true, hideDismissed: true };

export function clampSettings(s: Partial<Settings> | null | undefined): Settings {
  const days = Number(s?.windowDays);
  return {
    windowDays: WINDOW_CHOICES.includes(days) ? days : DEFAULT_SETTINGS.windowDays,
    useHistory: typeof s?.useHistory === "boolean" ? s.useHistory : DEFAULT_SETTINGS.useHistory,
    hideDismissed: typeof s?.hideDismissed === "boolean" ? s.hideDismissed : DEFAULT_SETTINGS.hideDismissed,
  };
}
