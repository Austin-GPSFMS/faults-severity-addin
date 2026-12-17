/** Set, change or clear the severity of a fault code — for every asset, or for one. */

import { useEffect, useState } from "react";
import { Modal } from "@geotab/zenith";
import type { FaultRow, Severity } from "../types";
import { SEVERITIES, SEVERITY_HINT, SEVERITY_LABEL } from "../utils/severity";
import { formatDateTime } from "../utils/format";
import { SEV_CLASS, suggestionBasis } from "./FaultTable";

export interface SeverityChoice {
  severity: Severity;
  scope: "code" | "asset";
  note: string;
}

interface Props {
  row: FaultRow | null;
  busy: boolean;
  canEdit: boolean;
  /** Other rows on screen with the same fault code (for the "all assets" count). */
  sameCodeCount: number;
  onConfirm: (choice: SeverityChoice) => void;
  onClear: (row: FaultRow) => void;
  onClose: () => void;
}

export function SeverityDialog({ row, busy, canEdit, sameCodeCount, onConfirm, onClear, onClose }: Props) {
  const [severity, setSeverity] = useState<Severity | null>(null);
  const [scope, setScope] = useState<"code" | "asset">("code");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (row) {
      setSeverity(row.severity === "Unknown" ? null : row.severity);
      setScope(row.source === "override-asset" ? "asset" : "code");
      setNote(row.override?.note ?? "");
    }
  }, [row]);

  const geotab = row ? SEVERITY_LABEL[row.geotabSeverity ?? "Unknown"] : "";
  const unchanged = row?.override != null && row.override.severity === severity && (row.override.deviceId ? "asset" : "code") === scope && row.override.note === note.trim();

  return (
    <Modal isOpen={row != null} onClose={onClose} title={row ? `Severity — ${row.name}` : "Severity"} maxWidth="560px" closeOnClickOutside={false}>
      {row ? (
          <div className="fsv-dialog">
            <p className="fsv-muted">
              {[row.codeText, row.failureModeName, row.sourceLabel].filter(Boolean).join(" · ")} on <strong>{row.assetName}</strong>
            </p>
            <p className="fsv-note">
              Geotab reports <strong>{geotab}</strong> for this fault on this asset.{row.remembered ? ` ${suggestionBasis(row)}` : ""}
              {row.override ? (
                <>
                  {" "}
                  Set here to <strong>{SEVERITY_LABEL[row.override.severity]}</strong> by {row.override.by || "a user"} on {formatDateTime(row.override.at)} ({row.override.deviceId ? "this asset only" : "all assets"}).
                </>
              ) : null}
            </p>

            {!row.override && !row.geotabSeverity ? (
              <p className="fsv-note fsv-note-warn">
                <strong>No severity is set.</strong>{" "}
                {row.source === "history" ? `${SEVERITY_LABEL[row.severity]} is a suggestion only. ` : ""}Set one below so it no longer depends on what Geotab reports.
              </p>
            ) : null}

            <div className="fsv-field">
              <span className="fsv-field-label">Severity</span>
              <div className="fsv-choices" role="radiogroup" aria-label="Severity">
                {SEVERITIES.map((s) => (
                  <button key={s} type="button" role="radio" aria-checked={severity === s} disabled={!canEdit} className={`fsv-choice${severity === s ? " fsv-choice--on" : ""}`} onClick={() => setSeverity(s)}>
                    <span className={`fsv-sev fsv-sev-static ${SEV_CLASS[s]}`}>{SEVERITY_LABEL[s]}</span>
                    <span className="fsv-choice-hint">{SEVERITY_HINT[s]}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="fsv-field">
              <span className="fsv-field-label">Applies to</span>
              <label className="fsv-toggle">
                <input type="radio" name="fsv-scope" checked={scope === "code"} disabled={!canEdit} onChange={() => setScope("code")} />
                Every asset with this fault code{sameCodeCount > 1 ? ` (${sameCodeCount} listed now)` : ""}, including ones that report it later
              </label>
              <label className="fsv-toggle">
                <input type="radio" name="fsv-scope" checked={scope === "asset"} disabled={!canEdit} onChange={() => setScope("asset")} />
                Only {row.assetName}
              </label>
            </div>

            <div className="fsv-field">
              <label className="fsv-field-label" htmlFor="fsv-note">
                Note (optional)
              </label>
              <input id="fsv-note" className="fsv-input" value={note} maxLength={200} disabled={!canEdit} placeholder="Why this severity — shown to everyone on this database" onChange={(e) => setNote(e.target.value)} />
            </div>

            {!canEdit ? <p className="fsv-note fsv-note-warn">Your security clearance can't save add-in data on this database, so severities are read-only for you.</p> : null}
          </div>
      ) : null}
      {row?.override && canEdit ? (
        <Modal.TertiaryButton type="tertiary-destructive" onClick={() => onClear(row)} disabled={busy} title="Go back to what Geotab reports">
          Remove manual severity
        </Modal.TertiaryButton>
      ) : null}
      <Modal.SecondaryButton onClick={onClose} disabled={busy}>
        {canEdit ? "Cancel" : "Close"}
      </Modal.SecondaryButton>
      <Modal.PrimaryButton onClick={() => severity && onConfirm({ severity, scope, note: note.trim() })} disabled={!canEdit || !severity || busy || unchanged}>
        {busy ? "Saving…" : severity ? `Set to ${SEVERITY_LABEL[severity]}` : "Pick a severity"}
      </Modal.PrimaryButton>
    </Modal>
  );
}
