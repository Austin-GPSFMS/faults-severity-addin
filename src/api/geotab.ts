/**
 * Promise-based wrappers around the MyGeotab Add-In `api.call` interface,
 * the fault loaders, and the AddInData store (overrides, remembered Geotab
 * severities, settings).
 *
 * Mirrors camera-health-addin/src/api/geotab.ts: every call goes through
 * `apiCall` so there is one place to pace requests and surface errors.
 */

import type {
  BaselineEntry,
  DeviceInfo,
  FaultRecord,
  GeotabAddInData,
  GeotabApi,
  GeotabDevice,
  GeotabGroup,
  GeotabSession,
  LookupEntity,
  OverrideRecord,
  Settings,
  SettingsRecord,
} from "../types";
import { clampSettings, decodeBaseline, mergeBaseline, normalizeFault, normalizeSeverity, packBaseline, refId } from "../utils/severity";

const INTER_CALL_DELAY_MS = 40;
const RESULTS_LIMIT = 50000;
const DIAGNOSTIC_CHUNK = 100;

/**
 * Fixed add-in id for this add-in's AddInData records — an encoded GUID in
 * the Geotab "a" + base64url format. Unique to Fault Severity; do not reuse
 * across add-ins.
 */
export const ADDIN_DATA_ID = "aOc0EJCVps0OBi8jkkpZJMg";

// ---------------------------------------------------------------------------
// Low-level call helpers
// ---------------------------------------------------------------------------

export function apiCall<T = unknown>(api: GeotabApi, method: string, params: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    try {
      api.call(
        method,
        params,
        (result) => setTimeout(() => resolve(result as T), INTER_CALL_DELAY_MS),
        (err) => reject(err)
      );
    } catch (err) {
      reject(err);
    }
  });
}

export function apiMultiCall<T = unknown>(api: GeotabApi, calls: Array<[string, unknown]>): Promise<T[]> {
  if (calls.length === 0) return Promise.resolve([]);
  if (typeof api.multiCall !== "function") {
    return calls.reduce<Promise<T[]>>((p, c) => p.then((acc) => apiCall<T>(api, c[0], c[1]).then((r) => [...acc, r])), Promise.resolve([]));
  }
  return new Promise((resolve, reject) => {
    try {
      api.multiCall!(
        calls,
        (result) => setTimeout(() => resolve(result as T[]), INTER_CALL_DELAY_MS),
        (err) => reject(err)
      );
    } catch (err) {
      reject(err);
    }
  });
}

export function friendlyError(err: unknown): string {
  if (err == null) return "Unknown error.";
  if (typeof err === "string") return err;
  if (typeof err === "object") {
    const e = err as { name?: string; message?: string };
    if (e.name === "InvalidUserException" || /InvalidUser/i.test(String(err))) {
      return "Session expired — refresh the MyGeotab page to re-authenticate.";
    }
    if (/quota/i.test(e.message ?? "")) return `${e.message} — wait a minute and try again.`;
    if (/PermissionException|not have permission|SecurityClearance/i.test(`${e.name} ${e.message}`)) {
      return `${e.message ?? "Permission denied"} — this user's security clearance doesn't allow that.`;
    }
    if (e.message) return e.message;
  }
  return String(err);
}

export function fetchSession(api: GeotabApi): Promise<GeotabSession | null> {
  return new Promise((resolve) => {
    if (typeof api.getSession !== "function") {
      resolve(null);
      return;
    }
    let settled = false;
    const done = (s: GeotabSession | null) => {
      if (settled) return;
      settled = true;
      resolve(s);
    };
    setTimeout(() => done(null), 3000);
    try {
      api.getSession((credentials, server) => {
        if (!credentials?.sessionId) {
          done(null);
          return;
        }
        done({
          server: server || credentials.path || "my.geotab.com",
          database: credentials.database,
          userName: credentials.userName,
          sessionId: credentials.sessionId,
        });
      });
    } catch {
      done(null);
    }
  });
}

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

export async function fetchGroups(api: GeotabApi): Promise<Map<string, GeotabGroup>> {
  const groups = await apiCall<GeotabGroup[]>(api, "Get", { typeName: "Group", resultsLimit: 10000 });
  return new Map(groups.map((g) => [g.id, g]));
}

/** Every device (archived ones too — a fault in the window can belong to a unit archived since). */
export async function fetchDevices(api: GeotabApi): Promise<Map<string, DeviceInfo>> {
  let devices: GeotabDevice[];
  try {
    devices = await apiCall<GeotabDevice[]>(api, "Get", {
      typeName: "Device",
      resultsLimit: RESULTS_LIMIT,
      propertySelector: { fields: ["id", "name", "serialNumber", "groups"], isIncluded: true },
    });
  } catch {
    // Older databases reject propertySelector — fall back to the full entity.
    devices = await apiCall<GeotabDevice[]>(api, "Get", { typeName: "Device", resultsLimit: RESULTS_LIMIT });
  }
  const out = new Map<string, DeviceInfo>();
  for (const d of devices) {
    if (!d?.id || d.id === "NoDeviceId") continue;
    out.set(d.id, {
      id: d.id,
      name: d.name?.trim() || d.serialNumber || d.id,
      serialNumber: (d.serialNumber ?? "").trim(),
      groupIds: (d.groups ?? []).map((g) => g.id),
    });
  }
  return out;
}

export function toLookup(raw: unknown): LookupEntity | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string") return null;
  return {
    id: r.id,
    name: typeof r.name === "string" && r.name.trim() ? r.name.trim() : r.id,
    code: typeof r.code === "number" ? r.code : null,
    sourceId: refId(r.source),
  };
}

/** FailureMode and Controller are small fixed lists (a few hundred each) — one multiCall. */
export async function fetchFaultLookups(api: GeotabApi): Promise<{ failureModes: Map<string, LookupEntity>; controllers: Map<string, LookupEntity> }> {
  const [fm, ctrl] = await apiMultiCall<unknown[]>(api, [
    ["Get", { typeName: "FailureMode", resultsLimit: 10000 }],
    ["Get", { typeName: "Controller", resultsLimit: 10000 }],
  ]);
  const toMap = (rows: unknown[]) => {
    const m = new Map<string, LookupEntity>();
    for (const r of rows ?? []) {
      const l = toLookup(r);
      if (l) m.set(l.id, l);
    }
    return m;
  };
  return { failureModes: toMap(fm), controllers: toMap(ctrl) };
}

/**
 * Diagnostic names for the ids on the loaded faults only. The full
 * Diagnostic list is tens of thousands of records, so each id is fetched
 * once (multiCall, 100 at a time) and kept for the life of the page.
 */
const diagnosticCache = new Map<string, LookupEntity>();

export async function fetchDiagnostics(api: GeotabApi, ids: Iterable<string>): Promise<Map<string, LookupEntity>> {
  const missing = [...new Set(ids)].filter((id) => id && !diagnosticCache.has(id));
  for (let i = 0; i < missing.length; i += DIAGNOSTIC_CHUNK) {
    const chunk = missing.slice(i, i + DIAGNOSTIC_CHUNK);
    const results = await apiMultiCall<unknown[]>(
      api,
      chunk.map((id) => ["Get", { typeName: "Diagnostic", search: { id } }] as [string, unknown])
    );
    results.forEach((rows, n) => {
      const l = toLookup(Array.isArray(rows) ? rows[0] : null);
      // An id that resolves to nothing is remembered too, so it is not asked for again.
      diagnosticCache.set(chunk[n], l ?? { id: chunk[n], name: chunk[n], code: null, sourceId: "" });
    });
  }
  return diagnosticCache;
}

// ---------------------------------------------------------------------------
// Faults
// ---------------------------------------------------------------------------

export interface FaultLoad {
  faults: FaultRecord[];
  /** API requests made (a busy window is split until each piece is under the result limit). */
  requests: number;
}

/**
 * Every fault between two instants. A piece that comes back at the result
 * limit is split in half and read again, so nothing is silently cut off.
 */
export async function fetchFaults(
  api: GeotabApi,
  from: Date,
  to: Date,
  opts: { excludeDismissed: boolean; onProgress?: (loaded: number) => void; limit?: number }
): Promise<FaultLoad> {
  const limit = opts.limit ?? RESULTS_LIMIT;
  const byId = new Map<string, FaultRecord>();
  let requests = 0;
  const read = async (a: Date, b: Date): Promise<void> => {
    const search: Record<string, unknown> = { fromDate: a.toISOString(), toDate: b.toISOString() };
    if (opts.excludeDismissed) search.excludeDismissed = true;
    const rows = await apiCall<unknown[]>(api, "Get", { typeName: "FaultData", search, resultsLimit: limit });
    requests += 1;
    const span = b.getTime() - a.getTime();
    if (rows.length >= limit && span > 60_000) {
      const mid = new Date(a.getTime() + Math.floor(span / 2));
      await read(a, mid);
      await read(mid, b);
      return;
    }
    for (const raw of rows) {
      const f = normalizeFault(raw);
      if (!f) continue;
      if (opts.excludeDismissed && f.dismissed) continue;
      byId.set(f.id || `${f.deviceId}|${f.diagnosticId}|${f.failureModeId}|${f.dateTime}`, f);
    }
    opts.onProgress?.(byId.size);
  };
  await read(from, to);
  return { faults: [...byId.values()], requests };
}

// ---------------------------------------------------------------------------
// AddInData — one record per override (kind "override"), chunked records of
// remembered Geotab severities (kind "baseline"), one settings record.
// ---------------------------------------------------------------------------

export interface StoreContents {
  overrides: OverrideRecord[];
  baseline: Map<string, BaselineEntry>;
  /** Ids of the baseline records, for compaction. */
  baselineIds: string[];
  settings: SettingsRecord | null;
}

function parseDetails(r: GeotabAddInData): Record<string, unknown> | null {
  try {
    const d = typeof r.details === "string" ? (JSON.parse(r.details) as unknown) : r.details;
    return d && typeof d === "object" ? (d as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function fetchStore(api: GeotabApi): Promise<StoreContents> {
  const rows = await apiCall<GeotabAddInData[]>(api, "Get", { typeName: "AddInData", search: { addInId: ADDIN_DATA_ID }, resultsLimit: 10000 });
  return parseStoreRows(rows);
}

export function parseStoreRows(rows: GeotabAddInData[]): StoreContents {
  const overrides: OverrideRecord[] = [];
  const baseline = new Map<string, BaselineEntry>();
  const baselineIds: string[] = [];
  let settings: SettingsRecord | null = null;
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  for (const r of rows ?? []) {
    const d = parseDetails(r);
    if (!d) continue;
    if (d.kind === "override") {
      const severity = normalizeSeverity(d.severity);
      if (!severity || typeof d.key !== "string" || !d.key) continue;
      overrides.push({
        id: r.id,
        kind: "override",
        key: d.key,
        deviceId: s(d.deviceId),
        severity,
        note: s(d.note),
        geotabWas: normalizeSeverity(d.prior),
        label: s(d.label),
        assetName: s(d.assetName),
        by: s(d.by),
        at: s(d.at),
      });
    } else if (d.kind === "baseline" && Array.isArray(d.e)) {
      if (r.id) baselineIds.push(r.id);
      const entries: Array<[string, BaselineEntry]> = [];
      for (const item of d.e) {
        const e = decodeBaseline(item);
        if (e) entries.push(e);
      }
      mergeBaseline(baseline, entries);
    } else if (d.kind === "settings") {
      const rec: SettingsRecord = { id: r.id, kind: "settings", by: s(d.by), at: s(d.at), ...clampSettings(d as Partial<Settings>) };
      if (!settings || rec.at > settings.at) settings = rec;
    }
  }
  return { overrides, baseline, baselineIds, settings };
}

function entity(details: unknown, id?: string): GeotabAddInData {
  const e: GeotabAddInData = { addInId: ADDIN_DATA_ID, details, groups: [{ id: "GroupCompanyId" }] };
  if (id) e.id = id;
  return e;
}

/** Add, or replace the existing record for the same code + scope. Returns the record id. */
export async function saveOverride(api: GeotabApi, rec: OverrideRecord): Promise<string> {
  // AddInData rejects any property whose name starts with "geotab" (reserved), so geotabWas is stored as "prior".
  const { id, geotabWas, ...rest } = rec;
  const details = { ...rest, prior: geotabWas };
  if (id) {
    await apiCall(api, "Set", { typeName: "AddInData", entity: entity(details, id) });
    return id;
  }
  return apiCall<string>(api, "Add", { typeName: "AddInData", entity: entity(details) });
}

export async function removeAddInData(api: GeotabApi, id: string): Promise<void> {
  await apiCall(api, "Remove", { typeName: "AddInData", entity: { id, addInId: ADDIN_DATA_ID } });
}

export async function saveSettings(api: GeotabApi, rec: SettingsRecord): Promise<string> {
  const { id, ...details } = rec;
  if (id) {
    await apiCall(api, "Set", { typeName: "AddInData", entity: entity(details, id) });
    return id;
  }
  return apiCall<string>(api, "Add", { typeName: "AddInData", entity: entity(details) });
}

/** Append newly learned Geotab severities. Returns the ids of the records written. */
export async function addBaseline(api: GeotabApi, entries: Array<[string, BaselineEntry]>, by: string): Promise<string[]> {
  const ids: string[] = [];
  for (const chunk of packBaseline(entries)) {
    ids.push(await apiCall<string>(api, "Add", { typeName: "AddInData", entity: entity({ kind: "baseline", v: 1, by, at: new Date().toISOString(), e: chunk }) }));
  }
  return ids;
}

/** Above this many baseline records they are rewritten into full ones. */
export const BASELINE_COMPACT_AT = 30;

/** Rewrite the remembered severities into as few records as possible, then drop the old ones. */
export async function compactBaseline(api: GeotabApi, baseline: Map<string, BaselineEntry>, oldIds: string[], by: string): Promise<string[]> {
  const ids = await addBaseline(api, [...baseline.entries()], by);
  for (const id of oldIds) {
    try {
      await removeAddInData(api, id);
    } catch {
      /* a record another user already removed — nothing to do */
    }
  }
  return ids;
}
