/** CSV export of the rows currently shown. */

import type { FaultRow } from "../types";
import { SEVERITY_LABEL } from "./severity";

function cell(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const SOURCE_TEXT: Record<FaultRow["source"], string> = {
  "override-asset": "Manual (this asset)",
  "override-code": "Manual (all assets)",
  geotab: "Geotab",
  history: "Suggested — not set",
  none: "None",
};

export function rowsToCsv(rows: FaultRow[]): string {
  const header = [
    "Asset",
    "Serial",
    "Code",
    "Fault",
    "Failure mode",
    "Source",
    "Controller",
    "Severity",
    "Severity from",
    "Geotab severity now",
    "Geotab last reported",
    "Geotab last reported on",
    "Set by",
    "Set at (UTC)",
    "Note",
    "State",
    "Dismissed",
    "Occurrences",
    "Occurrence times (UTC)",
    "Count",
    "First seen (UTC)",
    "Last seen (UTC)",
    "Risk of breakdown %",
    "Lamps",
  ];
  const lines = [header.map(cell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.assetName,
        r.serialNumber,
        r.codeText,
        r.name,
        r.failureModeName,
        r.sourceLabel,
        r.controllerName,
        SEVERITY_LABEL[r.severity],
        SOURCE_TEXT[r.source],
        SEVERITY_LABEL[r.geotabSeverity ?? "Unknown"],
        r.remembered ? SEVERITY_LABEL[r.remembered.severity] : "",
        r.remembered ? r.remembered.at.slice(0, 10) : "",
        r.override?.by ?? "",
        r.override?.at ?? "",
        r.override?.note ?? "",
        r.state,
        r.dismissed ? "yes" : "no",
        r.occurrences,
        r.instances.map((i) => `${i.at} ${i.state}`).join("; "),
        r.count,
        r.firstSeen,
        r.lastSeen,
        r.risk == null ? "" : Math.round(r.risk * 10) / 10,
        r.lamps.join("; "),
      ]
        .map(cell)
        .join(",")
    );
  }
  return lines.join("\r\n");
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
