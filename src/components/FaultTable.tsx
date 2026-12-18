/** The fault list: one row per asset + fault code. The severity cell opens the severity dialog. */

import { Fragment, useState } from "react";
import type { FaultRow, SeverityLevel } from "../types";
import { SEVERITY_LABEL, type SortKey, type SortState } from "../utils/severity";
import { formatAgo, formatDate, formatDateTime, formatDateTimeSec, formatInt } from "../utils/format";

interface Props {
  rows: FaultRow[];
  /** Rows matching before the display cap. */
  total: number;
  sort: SortState;
  onSort: (key: SortKey) => void;
  now: Date;
  busy: boolean;
  myGeotabBase: string;
  canEdit: boolean;
  onEdit: (row: FaultRow) => void;
  onShowMore: () => void;
  emptyText: string;
}

export const SEV_CLASS: Record<SeverityLevel, string> = {
  CheckImmediately: "fsv-sev-critical",
  CheckAtNextHalt: "fsv-sev-high",
  MaintenanceOnly: "fsv-sev-medium",
  NoRepairNeeded: "fsv-sev-low",
  Unknown: "fsv-sev-unknown",
};

const COLUMNS: Array<{ key: SortKey; label: string; num?: boolean }> = [
  { key: "severity", label: "Severity" },
  { key: "asset", label: "Asset" },
  { key: "fault", label: "Fault" },
  { key: "source", label: "Source" },
  { key: "state", label: "State" },
  { key: "occurrences", label: "Occurrences" },
  { key: "lastSeen", label: "Last seen" },
  { key: "risk", label: "Breakdown risk", num: true },
];

/** Occurrence times listed in the row before "Show all". */
const OCC_SHOWN = 4;

function stateClass(state: string): string {
  if (state === "Active") return "fsv-pill-bad";
  if (state === "Pending") return "fsv-pill-warn";
  return "fsv-pill-muted";
}

/** Why a severity is being suggested for a fault Geotab reports as Unknown. */
export function suggestionBasis(r: FaultRow): string {
  if (!r.remembered) return "";
  const label = SEVERITY_LABEL[r.remembered.severity];
  return r.remembered.from === "asset"
    ? `Geotab rated it ${label} on this asset on ${formatDate(r.remembered.at)}.`
    : `Geotab last rated this code ${label} on ${formatDate(r.remembered.at)}, on this or another asset.`;
}

/** The line under the severity pill: where the value came from. */
function sourceLine(r: FaultRow): { text: string; title: string } {
  const geotab = SEVERITY_LABEL[r.geotabSeverity ?? "Unknown"];
  if (r.override) {
    const o = r.override;
    const scope = r.source === "override-asset" ? "this asset only" : "all assets with this code";
    return {
      text: `Set by ${o.by || "a user"}${r.source === "override-asset" ? " · this asset" : ""}`,
      title: `Set to ${SEVERITY_LABEL[o.severity]} on ${formatDateTime(o.at)} by ${o.by || "a user"} — ${scope}.${o.note ? `\nNote: ${o.note}` : ""}\nGeotab reports: ${geotab}.`,
    };
  }
  if (r.source === "history" && r.remembered) {
    const label = SEVERITY_LABEL[r.remembered.severity];
    const basis = suggestionBasis(r);
    return {
      text: `Not set — Geotab shows Unknown. ${basis} Click to set.`,
      title: `No severity is set for this fault: Geotab reports Unknown and nobody has set one here. ${label} is only a suggestion. ${basis} We recommend setting it yourself so it stays put — click, confirm ${label} (or pick another) and save.`,
    };
  }
  if (r.source === "none") {
    return r.remembered
      ? { text: `Geotab last reported ${SEVERITY_LABEL[r.remembered.severity]}`, title: `Geotab reported ${SEVERITY_LABEL[r.remembered.severity]} on ${formatDate(r.remembered.at)} and reports nothing now. Turn on "keep the last severity" in Settings to show it.` }
      : { text: "Not rated by Geotab", title: "Geotab has no severity for this fault. Click to set one." };
  }
  return { text: "", title: "From Geotab. Click to change." };
}

export function FaultTable({ rows, total, sort, onSort, now, busy, myGeotabBase, canEdit, onEdit, onShowMore, emptyText }: Props) {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [allTimes, setAllTimes] = useState<Set<string>>(() => new Set());
  const flip = (prev: Set<string>, key: string) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  };
  const toggleTimes = (key: string) => setAllTimes((prev) => flip(prev, key));
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className={`fsv-table-wrap${busy ? " fsv-busy" : ""}`}>
      <table className="fsv-table">
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th key={c.key} className={`${c.num ? "fsv-num " : ""}${sort.key === c.key ? "fsv-sorted" : ""}`} onClick={() => onSort(c.key)} aria-sort={sort.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                {c.label}
                {sort.key === c.key ? <span className="fsv-sort-arrow">{sort.dir === "asc" ? "▲" : "▼"}</span> : null}
              </th>
            ))}
            <th className="fsv-nosort" aria-label="Details" />
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={COLUMNS.length + 1} className="fsv-empty-cell">
                {emptyText}
              </td>
            </tr>
          ) : null}
          {rows.map((r) => {
            const src = sourceLine(r);
            const isOpen = open.has(r.key);
            const suggested = r.source === "history";
            return (
              <Fragment key={r.key}>
                <tr className={`fsv-row fsv-row-${SEV_CLASS[r.severity].slice(8)}`}>
                  <td className="fsv-sev-cell">
                    <button
                      type="button"
                      className={`fsv-sev ${SEV_CLASS[r.severity]}${suggested ? " fsv-sev-suggested" : ""}`}
                      title={src.title}
                      onClick={() => onEdit(r)}
                      aria-label={`${suggested ? "Not set. Suggested severity" : "Severity"} ${SEVERITY_LABEL[r.severity]} for ${r.name} on ${r.assetName}. ${canEdit ? (suggested ? "Set" : "Change") : "View"}`}
                    >
                      {suggested ? <span className="fsv-sev-prefix">Suggested:</span> : null}
                      {SEVERITY_LABEL[r.severity]}
                      {r.override ? <span className="fsv-sev-mark" aria-hidden="true">✎</span> : null}
                    </button>
                    {src.text ? <span className={`fsv-sub${suggested ? " fsv-sub-warn" : ""}`}>{src.text}</span> : null}
                  </td>
                  <td className="fsv-asset">
                    {myGeotabBase ? (
                      <a href={`${myGeotabBase}#device,id:${r.deviceId}`} target="_blank" rel="noreferrer" title="Open the asset in MyGeotab">
                        {r.assetName}
                      </a>
                    ) : (
                      r.assetName
                    )}
                  </td>
                  <td className="fsv-fault">
                    {r.name}
                    <span className="fsv-sub">{[r.codeText, r.failureModeName].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td>
                    {r.sourceLabel}
                    {r.controllerName && r.controllerName !== r.sourceLabel ? <span className="fsv-sub">{r.controllerName}</span> : null}
                  </td>
                  <td>
                    <span className={`fsv-pill ${stateClass(r.state)}`}>{r.state}</span>
                    {r.dismissed ? <span className="fsv-pill fsv-pill-muted fsv-pill-gap">Dismissed</span> : null}
                    {r.lamps.length > 0 ? <span className="fsv-sub">{r.lamps.join(", ")} lamp</span> : null}
                  </td>
                  <td className="fsv-occ">
                    <span className="fsv-occ-count" title={r.count !== r.occurrences ? `${formatInt(r.count)} counted by the vehicle across ${formatInt(r.occurrences)} records` : undefined}>
                      {formatInt(r.occurrences)}×
                    </span>
                    <ul className="fsv-occ-list" aria-label={`When ${r.name} was logged on ${r.assetName}`}>
                      {(allTimes.has(r.key) ? r.instances : r.instances.slice(0, OCC_SHOWN)).map((i, n) => (
                        <li key={`${i.at}-${n}`}>
                          {formatDateTimeSec(i.at)}
                          <span className={`fsv-occ-state${i.state === "Active" ? " fsv-occ-state--active" : ""}`}>{i.state}</span>
                        </li>
                      ))}
                    </ul>
                    {r.instances.length > OCC_SHOWN ? (
                      <button type="button" className="fsv-link fsv-occ-more" onClick={() => toggleTimes(r.key)} aria-expanded={allTimes.has(r.key)}>
                        {allTimes.has(r.key) ? "Show fewer" : `Show all ${formatInt(r.instances.length)}`}
                      </button>
                    ) : null}
                  </td>
                  <td className="fsv-when">
                    {formatDateTime(r.lastSeen)}
                    <span className="fsv-sub">{formatAgo(r.lastSeen, now)}</span>
                  </td>
                  <td className="fsv-num">{r.risk == null ? "—" : `${Math.round(r.risk * 10) / 10}%`}</td>
                  <td className="fsv-expand-cell">
                    <button type="button" className="fsv-link" onClick={() => toggle(r.key)} aria-expanded={isOpen}>
                      {isOpen ? "Hide" : "Details"}
                    </button>
                  </td>
                </tr>
                {isOpen ? (
                  <tr className="fsv-detail-row">
                    <td colSpan={COLUMNS.length + 1}>
                      <dl className="fsv-detail">
                        {r.description ? (
                          <>
                            <dt>Description</dt>
                            <dd>{r.description}</dd>
                          </>
                        ) : null}
                        {r.effect ? (
                          <>
                            <dt>Effect</dt>
                            <dd>{r.effect}</dd>
                          </>
                        ) : null}
                        {r.recommendation ? (
                          <>
                            <dt>Recommendation</dt>
                            <dd>{r.recommendation}</dd>
                          </>
                        ) : null}
                        <dt>Geotab severity</dt>
                        <dd>
                          {SEVERITY_LABEL[r.geotabSeverity ?? "Unknown"]}
                          {r.remembered ? ` on this fault. ${suggestionBasis(r)}` : ""}
                        </dd>
                        {r.override?.note ? (
                          <>
                            <dt>Note</dt>
                            <dd>{r.override.note}</dd>
                          </>
                        ) : null}
                        <dt>In this period</dt>
                        <dd>
                          {formatInt(r.occurrences)} record{r.occurrences === 1 ? "" : "s"}, first {formatDateTime(r.firstSeen)}, last {formatDateTime(r.lastSeen)}
                          {r.serialNumber ? ` · device ${r.serialNumber}` : ""}
                        </dd>
                      </dl>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {total > rows.length ? (
        <div className="fsv-more">
          Showing {formatInt(rows.length)} of {formatInt(total)}.{" "}
          <button type="button" className="fsv-link" onClick={onShowMore}>
            Show more
          </button>
        </div>
      ) : null}
    </div>
  );
}
