/**
 * Fault Severity — the MyGeotab fault list with a severity that sticks.
 *
 *   1. Load FaultData for the period and show Geotab's own severity.
 *   2. Save what Geotab reports per fault code (AddInData), so when Geotab
 *      later turns a code to Unknown the last reported value is still shown.
 *   3. Let a user set the severity themselves — for a code on every asset or
 *      on one asset — shared with everyone on the database.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Banner, Button, SearchInput } from "@geotab/zenith";
import type {
  BaselineEntry,
  DeviceInfo,
  FaultRecord,
  FaultRow,
  GeotabApi,
  GeotabGroup,
  GeotabPageState,
  GeotabSession,
  LookupEntity,
  OverrideRecord,
  Settings,
  SettingsRecord,
} from "./types";
import {
  BASELINE_COMPACT_AT,
  addBaseline,
  compactBaseline,
  fetchDevices,
  fetchDiagnostics,
  fetchFaultLookups,
  fetchFaults,
  fetchGroups,
  fetchSession,
  fetchStore,
  friendlyError,
  removeAddInData,
  saveOverride,
  saveSettings,
} from "./api/geotab";
import {
  DEFAULT_SETTINGS,
  DEFAULT_SORT,
  SEVERITY_LABEL,
  baselineDelta,
  buildRows,
  clampSettings,
  countRows,
  expandGroups,
  mergeBaseline,
  observeBaseline,
  rowLabel,
  scopeRows,
  sortRows,
  viewRows,
  type SortKey,
  type SortState,
  type ViewFilter,
} from "./utils/severity";
import { buildDemo } from "./utils/demo";
import { downloadCsv, rowsToCsv } from "./utils/csv";
import { formatDateTime, formatInt } from "./utils/format";
import { RANGE_PRESETS, customRangeError, resolveRange, sameRange, toLocalInput, type RangeSel } from "./utils/range";
import { GroupFilterPicker } from "./components/GroupFilterPicker";
import { Summary } from "./components/Summary";
import { FaultTable } from "./components/FaultTable";
import { SeverityDialog, type SeverityChoice } from "./components/SeverityDialog";
import { SettingsPanel } from "./components/SettingsPanel";
import { ErrorBoundary } from "./components/ErrorBoundary";

interface AppProps {
  api: GeotabApi | null;
  pageState: GeotabPageState | null;
  /** Bumped by the add-in's focus() so a returning user gets fresh data. */
  focusNonce: number;
}

const LOCAL_SETTINGS_KEY = "gpsfms.faultSeverity.settings.v1";
const PAGE_SIZE = 300;

function loadLocalSettings(): Settings {
  try {
    const raw = window.localStorage.getItem(LOCAL_SETTINGS_KEY);
    return raw ? clampSettings(JSON.parse(raw) as Partial<Settings>) : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}
function saveLocalSettings(s: Settings): void {
  try {
    window.localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

interface Reference {
  groups: Map<string, GeotabGroup>;
  devices: Map<string, DeviceInfo>;
  failureModes: Map<string, LookupEntity>;
  controllers: Map<string, LookupEntity>;
}

interface Loaded {
  faults: FaultRecord[];
  diagnostics: Map<string, LookupEntity>;
  loadedAt: Date;
  from: Date;
  to: Date;
  rangeLabel: string;
}

const EMPTY_REF: Reference = { groups: new Map(), devices: new Map(), failureModes: new Map(), controllers: new Map() };

export default function App({ api, focusNonce }: AppProps) {
  const insideMyGeotab = api != null;

  const [session, setSession] = useState<GeotabSession | null>(null);
  const [reference, setReference] = useState<Reference>(EMPTY_REF);
  const [data, setData] = useState<Loaded | null>(null);
  const [overrides, setOverrides] = useState<OverrideRecord[]>([]);
  const [baseline, setBaseline] = useState<Map<string, BaselineEntry>>(() => new Map());
  const [settings, setSettings] = useState<Settings>(() => loadLocalSettings());
  const [settingsRec, setSettingsRec] = useState<SettingsRecord | null>(null);
  /** False once a read or write of AddInData has been refused — the page is then read-only. */
  const [canWrite, setCanWrite] = useState(true);

  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState("");
  const [geotabErr, setGeotabErr] = useState<string | null>(null);
  const [storeErr, setStoreErr] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [saving, setSaving] = useState(false);

  const [range, setRange] = useState<RangeSel | null>(null);
  const [showCustom, setShowCustom] = useState(false);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [view, setView] = useState<ViewFilter>("all");
  const [source, setSource] = useState("all");
  const [activeOnly, setActiveOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [editTarget, setEditTarget] = useState<FaultRow | null>(null);
  const [now, setNow] = useState(() => new Date());

  const referenceLoaded = useRef(false);
  const sessionRef = useRef<GeotabSession | null>(null);
  const lastNonce = useRef(-1);
  const loadSeq = useRef(0);

  // ---- Load -----------------------------------------------------------------

  const load = useCallback(
    async (requested?: RangeSel) => {
      const seq = ++loadSeq.current;
      const stale = () => seq !== loadSeq.current;
      setLoading(true);
      setGeotabErr(null);
      setActionErr(null);
      setProgress("");

      if (!api) {
        // Standalone preview — demo data, nothing saved.
        const demoNow = new Date();
        const demo = buildDemo(demoNow);
        setReference({ groups: demo.groups, devices: demo.devices, failureModes: demo.failureModes, controllers: demo.controllers });
        if (!referenceLoaded.current) {
          setOverrides(demo.overrides);
          setBaseline(mergeBaseline(new Map(demo.baseline), observeBaseline(demo.faults)));
          referenceLoaded.current = true;
        }
        const sel = requested ?? range ?? { kind: "last", hours: settings.windowDays * 24 };
        const r = resolveRange(sel, demoNow);
        const inRange = (f: FaultRecord) => {
          const t = new Date(f.dateTime).getTime();
          return t >= r.from.getTime() && t <= r.to.getTime();
        };
        setData({ faults: demo.faults.filter(inRange), diagnostics: demo.diagnostics, loadedAt: demoNow, from: r.from, to: r.to, rangeLabel: r.label });
        setRange(sel);
        setNow(demoNow);
        setLoading(false);
        return;
      }

      try {
        // 1. The shared store first: it decides the period and whether dismissed faults are read.
        let effective = settings;
        let knownBaseline = baseline;
        let baselineIds: string[] = [];
        let storeOk = canWrite;
        try {
          const store = await fetchStore(api);
          if (stale()) return;
          setOverrides(store.overrides);
          knownBaseline = store.baseline;
          baselineIds = store.baselineIds;
          if (store.settings) {
            effective = clampSettings(store.settings);
            setSettings(effective);
            setSettingsRec(store.settings);
            saveLocalSettings(effective);
          }
          setStoreErr(null);
          storeOk = true;
          setCanWrite(true);
        } catch (e) {
          storeOk = false;
          setCanWrite(false);
          setStoreErr(`Saved severities could not be read (${friendlyError(e)}). Showing Geotab's severities only; changes can't be saved.`);
        }

        // 2. Reference data, once per page open.
        if (!referenceLoaded.current) {
          setProgress("Loading assets and groups…");
          const [s, groups, devices, lookups] = await Promise.all([fetchSession(api), fetchGroups(api), fetchDevices(api), fetchFaultLookups(api)]);
          if (stale()) return;
          setReference({ groups, devices, ...lookups });
          sessionRef.current = s;
          setSession(s);
          referenceLoaded.current = true;
        }

        // 3. Faults for the period, then names for the diagnostics that actually occur.
        const sel = requested ?? range ?? { kind: "last", hours: effective.windowDays * 24 };
        const loadedAt = new Date();
        const { from, to, label } = resolveRange(sel, loadedAt);
        setProgress(`Loading faults for ${label}…`);
        const { faults } = await fetchFaults(api, from, to, {
          excludeDismissed: effective.hideDismissed,
          onProgress: (n) => setProgress(`Loading faults for ${label}… ${n.toLocaleString()} so far`),
        });
        if (stale()) return;
        setProgress(`Loading names for ${new Set(faults.map((f) => f.diagnosticId)).size.toLocaleString()} fault codes…`);
        const diagnostics = await fetchDiagnostics(api, faults.map((f) => f.diagnosticId));
        if (stale()) return;

        // 4. Remember what Geotab reports now, so a later Unknown can fall back to it.
        const delta = baselineDelta(knownBaseline, observeBaseline(faults));
        const merged = mergeBaseline(new Map(knownBaseline), delta);
        setBaseline(merged);
        setData({ faults, diagnostics: new Map(diagnostics), loadedAt, from, to, rangeLabel: label });
        setRange(sel);
        setNow(loadedAt);
        setLimit(PAGE_SIZE);

        if (storeOk && delta.length > 0) {
          try {
            const by = sessionRef.current?.userName ?? "";
            const added = await addBaseline(api, delta, by);
            if (baselineIds.length + added.length > BASELINE_COMPACT_AT) await compactBaseline(api, merged, [...baselineIds, ...added], by);
          } catch (e) {
            // Not being allowed to write is not an error for a viewer — the page just becomes read-only.
            console.warn("[FSV] Could not save Geotab's severities:", e);
            setCanWrite(false);
          }
        }
      } catch (e) {
        if (!stale()) setGeotabErr(friendlyError(e));
      } finally {
        if (!stale()) {
          setLoading(false);
          setProgress("");
        }
      }
    },
    // `baseline` and `canWrite` are read as the starting point only; the load replaces them.
    [api, range, settings] // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    if (lastNonce.current === focusNonce) return;
    lastNonce.current = focusNonce;
    void load();
  }, [focusNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Derived --------------------------------------------------------------

  const allRows = useMemo(
    () =>
      data
        ? buildRows({
            faults: data.faults,
            devices: reference.devices,
            diagnostics: data.diagnostics,
            failureModes: reference.failureModes,
            controllers: reference.controllers,
            overrides,
            baseline,
            settings,
          })
        : [],
    [data, reference, overrides, baseline, settings]
  );

  const sources = useMemo(() => [...new Set(allRows.map((r) => r.sourceLabel))].sort(), [allRows]);
  const groupScope = useMemo(() => expandGroups(groupIds, reference.groups), [groupIds, reference.groups]);
  const scopedRows = useMemo(() => scopeRows(allRows, { groupScope, source, activeOnly, search }), [allRows, groupScope, source, activeOnly, search]);
  const counts = useMemo(() => countRows(scopedRows), [scopedRows]);
  const visibleRows = useMemo(() => sortRows(viewRows(scopedRows, view), sort), [scopedRows, view, sort]);
  const shownRows = useMemo(() => visibleRows.slice(0, limit), [visibleRows, limit]);

  const myGeotabBase = session ? `https://${session.server.replace(/^https?:\/\//, "").replace(/\/$/, "")}/${session.database}/` : "";
  const userName = session?.userName ?? "demo.user@example.com";
  const canEdit = !insideMyGeotab || canWrite;

  // ---- Actions --------------------------------------------------------------

  const onSort = useCallback((key: SortKey) => {
    setSort((prev) => (prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "asset" || key === "fault" || key === "source" || key === "state" ? "asc" : "desc" }));
  }, []);

  const writeFailed = useCallback((what: string, e: unknown) => {
    const msg = friendlyError(e);
    setActionErr(`${what}: ${msg}`);
    if (/permission|clearance/i.test(msg)) setCanWrite(false);
  }, []);

  const confirmSeverity = useCallback(
    async (choice: SeverityChoice) => {
      const row = editTarget;
      if (!row) return;
      const deviceId = choice.scope === "asset" ? row.deviceId : "";
      const sameSlot = (o: OverrideRecord) => o.key === row.codeKey && o.deviceId === deviceId;
      const existing = overrides.filter(sameSlot).sort((a, b) => (a.at < b.at ? 1 : -1));
      // Applying to every asset from a row that carries its own asset override: that asset override would still win, so it goes.
      const shadowing = choice.scope === "code" ? overrides.filter((o) => o.key === row.codeKey && o.deviceId === row.deviceId) : [];
      const rec: OverrideRecord = {
        id: existing[0]?.id,
        kind: "override",
        key: row.codeKey,
        deviceId,
        severity: choice.severity,
        note: choice.note,
        geotabWas: row.geotabSeverity,
        label: rowLabel(row),
        assetName: deviceId ? row.assetName : "",
        by: userName,
        at: new Date().toISOString(),
      };
      setSaving(true);
      setActionErr(null);
      try {
        if (api) {
          rec.id = await saveOverride(api, rec);
          for (const o of [...existing.slice(1), ...shadowing]) if (o.id) await removeAddInData(api, o.id).catch(() => undefined);
        } else if (!rec.id) rec.id = `local-${Date.now()}`;
        setOverrides((prev) => [...prev.filter((o) => !sameSlot(o) && !shadowing.includes(o)), rec]);
        setEditTarget(null);
      } catch (e) {
        writeFailed("Could not save the severity", e);
      } finally {
        setSaving(false);
      }
    },
    [api, editTarget, overrides, userName, writeFailed]
  );

  const removeOverride = useCallback(
    async (o: OverrideRecord) => {
      setSaving(true);
      setActionErr(null);
      try {
        const same = overrides.filter((x) => x.key === o.key && x.deviceId === o.deviceId);
        if (api) for (const x of same) if (x.id) await removeAddInData(api, x.id);
        setOverrides((prev) => prev.filter((x) => !same.includes(x)));
        setEditTarget(null);
      } catch (e) {
        writeFailed("Could not remove the manual severity", e);
      } finally {
        setSaving(false);
      }
    },
    [api, overrides, writeFailed]
  );

  const onSaveSettings = useCallback(
    async (next: Settings) => {
      const clean = clampSettings(next);
      const reload = clean.hideDismissed !== settings.hideDismissed;
      setSaving(true);
      setActionErr(null);
      try {
        const rec: SettingsRecord = { id: settingsRec?.id, kind: "settings", by: userName, at: new Date().toISOString(), ...clean };
        if (api) rec.id = await saveSettings(api, rec);
        setSettingsRec(rec);
        setSettings(clean);
        saveLocalSettings(clean);
        if (reload) void load();
      } catch (e) {
        writeFailed("Could not save the settings", e);
      } finally {
        setSaving(false);
      }
    },
    [api, settings, settingsRec, userName, load, writeFailed]
  );

  const exportCsv = useCallback(() => {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsv(`fault-severity_${session?.database ?? "demo"}_${stamp}.csv`, rowsToCsv(visibleRows));
  }, [session, visibleRows]);

  const pickView = useCallback((v: ViewFilter) => {
    setView(v);
    setLimit(PAGE_SIZE);
  }, []);

  // ---- Render ---------------------------------------------------------------

  const activeRange: RangeSel = range ?? { kind: "last", hours: settings.windowDays * 24 };
  const customError = showCustom ? customRangeError(customFrom, customTo, new Date()) : null;
  const openCustom = () => {
    // Start from the period on screen, so narrowing it down is a small edit.
    const r = data ?? resolveRange(activeRange, new Date());
    setCustomFrom(toLocalInput(r.from));
    setCustomTo(toLocalInput(r.to));
    setShowCustom(true);
  };
  const applyCustom = () => {
    if (customRangeError(customFrom, customTo, new Date())) return;
    void load({ kind: "custom", from: new Date(customFrom).toISOString(), to: new Date(customTo).toISOString() });
  };
  const emptyText = !data
    ? ""
    : allRows.length === 0
      ? `No faults for ${data.rangeLabel}.`
      : view !== "all" && view !== "edited" && view !== "restored"
        ? `No ${SEVERITY_LABEL[view]} faults match.`
        : "No faults match.";

  return (
    <div className="fsv-page">
      <div className="fsv-page-header">
        <div>
          <h2>Fault Severity</h2>
          <p>
            Faults with Geotab's severity. Click any severity to set your own — it then stays put whatever Geotab reports, for everyone on this database.
            {settings.useHistory ? " Where Geotab reports Unknown, a severity is suggested (dashed) from what Geotab last rated that code, on that asset or another; it is not set until you set it." : ""}
          </p>
        </div>
        <div className="fsv-actions">
          {reference.groups.size > 0 ? (
            <div className="fsv-groups-picker">
              <GroupFilterPicker groupsById={reference.groups} onChange={setGroupIds} />
            </div>
          ) : null}
          <Button type="secondary" onClick={() => setShowSettings((v) => !v)}>
            Settings
          </Button>
          <Button type="secondary" onClick={exportCsv} disabled={visibleRows.length === 0}>
            Export CSV
          </Button>
          <Button type="primary" onClick={() => void load()} disabled={loading}>
            {loading ? "Loading…" : "Refresh"}
          </Button>
        </div>
      </div>

      <div className="fsv-banners">
        {!insideMyGeotab ? (
          <Banner type="info" header="Standalone preview">
            Open this page from the MyGeotab menu to see live faults. Showing demo data; changes here are not saved.
          </Banner>
        ) : null}
        {geotabErr ? (
          <Banner type="error" header="MyGeotab request failed">
            {geotabErr}
          </Banner>
        ) : null}
        {storeErr ? <Banner type="warning">{storeErr}</Banner> : null}
        {actionErr ? <Banner type="error">{actionErr}</Banner> : null}
      </div>

      {showSettings ? (
        <ErrorBoundary label="settings">
          <SettingsPanel
            settings={settings}
            savedBy={settingsRec?.by || null}
            busy={saving}
            canEdit={canEdit}
            overrides={overrides}
            rememberedCount={baseline.size}
            onSave={(s) => void onSaveSettings(s)}
            onRemoveOverride={(o) => void removeOverride(o)}
            onClose={() => setShowSettings(false)}
          />
        </ErrorBoundary>
      ) : null}

      {data ? (
        <ErrorBoundary label="summary">
          <Summary counts={counts} active={view} onPick={pickView} useHistory={settings.useHistory} />
        </ErrorBoundary>
      ) : null}

      {data ? (
        <div className="fsv-toolbar">
          <div className="fsv-seg" role="group" aria-label="Period">
            {RANGE_PRESETS.map((p) => (
              <button
                key={p.chip}
                type="button"
                className={`fsv-seg-btn${sameRange(activeRange, p.sel) ? " fsv-seg-btn--on" : ""}`}
                disabled={loading}
                onClick={() => {
                  setShowCustom(false);
                  void load(p.sel);
                }}
              >
                {p.chip}
              </button>
            ))}
            <button type="button" className={`fsv-seg-btn${activeRange.kind === "custom" ? " fsv-seg-btn--on" : ""}`} aria-expanded={showCustom} onClick={() => (showCustom ? setShowCustom(false) : openCustom())}>
              Custom…
            </button>
          </div>
          {showCustom ? (
            <div className="fsv-custom" role="group" aria-label="Custom period">
              <label className="fsv-custom-field">
                From
                <input type="datetime-local" className="fsv-input" value={customFrom} max={customTo || undefined} onChange={(e) => setCustomFrom(e.target.value)} />
              </label>
              <label className="fsv-custom-field">
                To
                <input type="datetime-local" className="fsv-input" value={customTo} min={customFrom || undefined} onChange={(e) => setCustomTo(e.target.value)} />
              </label>
              <button type="button" className="fsv-link" onClick={() => setCustomTo(toLocalInput(new Date()))}>
                now
              </button>
              <Button type="primary" onClick={applyCustom} disabled={loading || customError != null}>
                Apply
              </Button>
              {customError ? <span className="fsv-custom-error">{customError}</span> : <span className="fsv-muted">Your local time.</span>}
            </div>
          ) : null}
          {sources.length > 1 ? (
            <div className="fsv-seg" role="group" aria-label="Fault source">
              <button type="button" className={`fsv-seg-btn${source === "all" ? " fsv-seg-btn--on" : ""}`} onClick={() => setSource("all")}>
                All sources
              </button>
              {sources.map((s) => (
                <button key={s} type="button" className={`fsv-seg-btn${source === s ? " fsv-seg-btn--on" : ""}`} onClick={() => setSource(s)}>
                  {s}
                </button>
              ))}
            </div>
          ) : null}
          <label className="fsv-toggle">
            <input type="checkbox" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} />
            Active only
          </label>
          <div className="fsv-search">
            <SearchInput value={search} onChange={setSearch} placeholder="Asset, fault, code, controller…" ariaLabel="Search faults" />
          </div>
          <span className="fsv-spacer" />
          <span className="fsv-muted">
            {formatInt(visibleRows.length)} of {formatInt(allRows.length)} faults · {formatInt(data.faults.length)} records · {data.rangeLabel} · refreshed {formatDateTime(data.loadedAt.toISOString())}
          </span>
        </div>
      ) : null}

      {loading && progress ? <div className="fsv-progress">{progress}</div> : null}

      {data ? (
        <ErrorBoundary label="table">
          <FaultTable
            rows={shownRows}
            total={visibleRows.length}
            sort={sort}
            onSort={onSort}
            now={now}
            busy={loading || saving}
            myGeotabBase={myGeotabBase}
            canEdit={canEdit}
            onEdit={setEditTarget}
            onShowMore={() => setLimit((n) => n + PAGE_SIZE)}
            emptyText={emptyText}
          />
        </ErrorBoundary>
      ) : loading ? (
        <div className="fsv-empty">Loading faults…</div>
      ) : null}

      <SeverityDialog
        row={editTarget}
        busy={saving}
        canEdit={canEdit}
        sameCodeCount={editTarget ? allRows.filter((r) => r.codeKey === editTarget.codeKey).length : 0}
        onConfirm={(c) => void confirmSeverity(c)}
        onClear={(r) => r.override && void removeOverride(r.override)}
        onClose={() => setEditTarget(null)}
      />
    </div>
  );
}
