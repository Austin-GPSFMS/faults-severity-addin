/** Shared settings + the list of every manual severity on this database. */

import { useEffect, useState } from "react";
import { Button } from "@geotab/zenith";
import type { OverrideRecord, Settings } from "../types";
import { SEVERITY_LABEL, WINDOW_CHOICES } from "../utils/severity";
import { formatDateTime, formatInt, windowLabel } from "../utils/format";
import { SEV_CLASS } from "./FaultTable";

interface Props {
  settings: Settings;
  savedBy: string | null;
  busy: boolean;
  canEdit: boolean;
  overrides: OverrideRecord[];
  rememberedCount: number;
  onSave: (s: Settings) => void;
  onRemoveOverride: (o: OverrideRecord) => void;
  onClose: () => void;
}

export function SettingsPanel({ settings, savedBy, busy, canEdit, overrides, rememberedCount, onSave, onRemoveOverride, onClose }: Props) {
  const [draft, setDraft] = useState<Settings>(settings);
  useEffect(() => setDraft(settings), [settings]);
  const dirty = draft.windowDays !== settings.windowDays || draft.useHistory !== settings.useHistory || draft.hideDismissed !== settings.hideDismissed;
  const sorted = [...overrides].sort((a, b) => (a.at < b.at ? 1 : -1));

  return (
    <section className="fsv-settings" aria-label="Settings">
      <div className="fsv-settings-head">
        <h3>Settings</h3>
        <span className="fsv-muted">Shared by everyone on this database{savedBy ? ` · last saved by ${savedBy}` : ""}</span>
      </div>
      <div className="fsv-settings-grid">
        <div className="fsv-field">
          <label className="fsv-field-label" htmlFor="fsv-window">
            Period loaded when the page opens
          </label>
          <select id="fsv-window" className="fsv-input" value={draft.windowDays} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, windowDays: Number(e.target.value) })}>
            {WINDOW_CHOICES.map((d) => (
              <option key={d} value={d}>
                Last {windowLabel(d)}
              </option>
            ))}
          </select>
        </div>
        <div className="fsv-field">
          <label className="fsv-toggle">
            <input type="checkbox" checked={draft.useHistory} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, useHistory: e.target.checked })} />
            Suggest a severity when Geotab reports Unknown
          </label>
          <span className="fsv-field-hint">
The suggestion is what Geotab last rated that fault code, on that asset or another one. It is shown dashed and is not set until someone sets it. {formatInt(rememberedCount)} fault code{rememberedCount === 1 ? "" : "s"} remembered so far; the page saves what Geotab reports each time it loads.
          </span>
        </div>
        <div className="fsv-field">
          <label className="fsv-toggle">
            <input type="checkbox" checked={draft.hideDismissed} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, hideDismissed: e.target.checked })} />
            Leave out dismissed faults
          </label>
        </div>
      </div>
      <div className="fsv-settings-foot">
        <Button type="primary" onClick={() => onSave(draft)} disabled={!canEdit || !dirty || busy}>
          {busy ? "Saving…" : "Save settings"}
        </Button>
        <Button type="secondary" onClick={onClose}>
          Close
        </Button>
      </div>

      <div className="fsv-settings-divider" />
      <div className="fsv-settings-head">
        <h3>Manual severities</h3>
        <span className="fsv-muted">{formatInt(sorted.length)} set on this database</span>
      </div>
      {sorted.length === 0 ? (
        <p className="fsv-muted">None yet. Click a severity in the list to set one.</p>
      ) : (
        <div className="fsv-table-wrap">
          <table className="fsv-table fsv-table-plain">
            <thead>
              <tr>
                <th>Fault code</th>
                <th>Applies to</th>
                <th>Severity</th>
                <th>Geotab said</th>
                <th>Set by</th>
                <th>Note</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((o) => (
                <tr key={o.id ?? `${o.key}@${o.deviceId}`}>
                  <td>{o.label || o.key}</td>
                  <td>{o.deviceId ? o.assetName || o.deviceId : "All assets"}</td>
                  <td>
                    <span className={`fsv-sev fsv-sev-static ${SEV_CLASS[o.severity]}`}>{SEVERITY_LABEL[o.severity]}</span>
                  </td>
                  <td>{SEVERITY_LABEL[o.geotabWas ?? "Unknown"]}</td>
                  <td>
                    {o.by || "—"}
                    <span className="fsv-sub">{formatDateTime(o.at)}</span>
                  </td>
                  <td className="fsv-wrap">{o.note}</td>
                  <td className="fsv-cell-actions">
                    <button type="button" className="fsv-link" disabled={!canEdit || busy} onClick={() => onRemoveOverride(o)}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
