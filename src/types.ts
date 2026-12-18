/**
 * Domain types for Fault Severity.
 *
 * The MyGeotab Add-In API is loosely typed; raw entities are narrowed at the
 * boundary (api/geotab.ts → utils/severity.ts normalizeFault). Shapes mirror
 * camera-health-addin/src/types.ts.
 */

// ---------------------------------------------------------------------------
// MyGeotab add-in API surface
// ---------------------------------------------------------------------------

export interface GeotabApi {
  call: (method: string, params: unknown, success: (result: unknown) => void, failure: (err: unknown) => void) => void;
  multiCall?: (calls: Array<[string, unknown]>, success: (result: unknown[]) => void, failure: (err: unknown) => void) => void;
  getSession?: (
    callback: (credentials: { database: string; userName: string; sessionId: string; path?: string }, server: string) => void
  ) => void;
}

export interface GeotabSession {
  server: string;
  database: string;
  userName: string;
  sessionId: string;
}

export interface GeotabPageState {
  getGroupFilter?: (cb?: (groups: unknown) => void) => unknown;
  getState?: (cb: (state: unknown) => void) => void;
  setState?: (state: unknown) => void;
  translate?: (key: string) => string;
}

export interface GeotabGroup {
  id: string;
  name?: string;
  children?: Array<{ id: string }>;
}

export interface GeotabDevice {
  id: string;
  name?: string;
  serialNumber?: string;
  groups?: Array<{ id: string }>;
  activeTo?: string;
}

export interface GeotabAddInData {
  id?: string;
  addInId: string;
  details: unknown;
  groups?: Array<{ id: string }>;
}

/** Diagnostic / FailureMode / Controller, reduced to what the table shows. */
export interface LookupEntity {
  id: string;
  name: string;
  code: number | null;
  /** SourceObdId, SourceJ1939Id, SourceGeotabGoId, … ("" when absent). */
  sourceId: string;
}

// ---------------------------------------------------------------------------
// Severity
// ---------------------------------------------------------------------------

/** FaultData.severity as the API returns it. MyGeotab labels: Critical / High / Medium / Low. */
export type Severity = "CheckImmediately" | "CheckAtNextHalt" | "MaintenanceOnly" | "NoRepairNeeded";
/** "Unknown" = Geotab sent no severity (the API omits the property; the search code is "NotAvailable"). */
export type SeverityLevel = Severity | "Unknown";

/**
 * Where the severity shown on a row came from, in order of precedence:
 *   override-asset  manual override for this code on this asset
 *   override-code   manual override for this code on every asset
 *   geotab          what Geotab reports on the newest fault record
 *   history         Geotab reports none now, but did earlier (kept by this add-in)
 *   none            nobody has a severity for it — Unknown
 */
export type SeveritySource = "override-asset" | "override-code" | "geotab" | "history" | "none";

// ---------------------------------------------------------------------------
// Faults
// ---------------------------------------------------------------------------

/** One FaultData record, narrowed. */
export interface FaultRecord {
  id: string;
  deviceId: string;
  diagnosticId: string;
  /** "" when the fault has no failure mode (NoFailureModeId). */
  failureModeId: string;
  controllerId: string;
  dateTime: string;
  /** None | Pending | Active | Inactive | Cleared */
  state: string;
  count: number;
  dismissed: boolean;
  geotabSeverity: Severity | null;
  /** Risk of breakdown, 0–100, or null when Geotab has no estimate. */
  risk: number | null;
  lamps: string[];
  description: string;
  effect: string;
  recommendation: string;
}

export interface DeviceInfo {
  id: string;
  name: string;
  serialNumber: string;
  groupIds: string[];
}

/** A severity Geotab used to report for something it now reports none for. */
export interface Remembered {
  severity: Severity;
  /** ISO date (or date-time) Geotab last reported it. */
  at: string;
  /** "asset" = seen on this asset's own records in the loaded window; "code" = the saved per-code record. */
  from: "asset" | "code";
}

/** One logged occurrence of a fault (one FaultData record). */
export interface FaultInstance {
  at: string;
  state: string;
}

/** One table row: an asset + fault code, with every repeat in the window folded in. */
export interface FaultRow {
  key: string;
  deviceId: string;
  assetName: string;
  serialNumber: string;
  groupIds: string[];
  codeKey: string;
  diagnosticId: string;
  failureModeId: string;
  /** "SPN 3226 · FMI 4", "Code 587", … */
  codeText: string;
  name: string;
  failureModeName: string;
  sourceId: string;
  sourceLabel: string;
  controllerName: string;
  state: string;
  active: boolean;
  dismissed: boolean;
  /** Fault records folded into this row. */
  occurrences: number;
  /** Every one of those records, newest first: when it was logged and its state then. */
  instances: FaultInstance[];
  /** Sum of FaultData.count. */
  count: number;
  firstSeen: string;
  lastSeen: string;
  risk: number | null;
  lamps: string[];
  description: string;
  effect: string;
  recommendation: string;
  /** What Geotab reports on the newest record (null = Unknown in MyGeotab). */
  geotabSeverity: Severity | null;
  /** What this page shows. */
  severity: SeverityLevel;
  source: SeveritySource;
  override: OverrideRecord | null;
  remembered: Remembered | null;
}

// ---------------------------------------------------------------------------
// AddInData records
// ---------------------------------------------------------------------------

export interface OverrideRecord {
  id?: string;
  kind: "override";
  /** Fault code key: diagnostic id + failure mode id. */
  key: string;
  /** "" = every asset with this code; otherwise the one asset it applies to. */
  deviceId: string;
  severity: Severity;
  note: string;
  /** What Geotab reported when the override was saved (null = Unknown). */
  geotabWas: Severity | null;
  /** Human label for the Settings list: "Code 587 — TPMS system fault". */
  label: string;
  /** Asset name at the time, for asset-scoped overrides. */
  assetName: string;
  by: string;
  at: string;
}

export interface Settings {
  /** Days of faults loaded when the page opens. */
  windowDays: number;
  /** Show the last severity Geotab reported when it now reports none. */
  useHistory: boolean;
  /** Leave dismissed faults out. */
  hideDismissed: boolean;
}

export interface SettingsRecord extends Settings {
  id?: string;
  kind: "settings";
  by: string;
  at: string;
}

export interface BaselineEntry {
  severity: Severity;
  /** YYYY-MM-DD Geotab last reported it. */
  date: string;
}
