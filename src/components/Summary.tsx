/** KPI strip — Zenith SummaryTiles that double as the severity filter. */

import type { ReactElement } from "react";
import { SummaryTile, SummaryTileBar, SummaryTileType, type ISummaryTile } from "@geotab/zenith";
import type { SeverityLevel } from "../types";
import { LEVELS, SEVERITY_LABEL, type Counts, type ViewFilter } from "../utils/severity";
import { formatInt } from "../utils/format";

interface SummaryProps {
  counts: Counts;
  active: ViewFilter;
  onPick: (v: ViewFilter) => void;
  useHistory: boolean;
}

const TONE: Record<SeverityLevel, string> = {
  CheckImmediately: "fsv-tile-critical",
  CheckAtNextHalt: "fsv-tile-high",
  MaintenanceOnly: "fsv-tile-medium",
  NoRepairNeeded: "fsv-tile-low",
  Unknown: "fsv-tile-muted",
};

const TIP: Record<SeverityLevel, string> = {
  CheckImmediately: "Check immediately.",
  CheckAtNextHalt: "Check at the next stop.",
  MaintenanceOnly: "Fix at the next maintenance.",
  NoRepairNeeded: "No repair needed.",
  Unknown: "No severity from Geotab, none remembered and none set here. Click a row's severity to set one.",
};

export function Summary({ counts, active, onPick, useHistory }: SummaryProps) {
  const tile = (v: ViewFilter) => (active === v ? SummaryTileType.Active : SummaryTileType.Default);
  const tiles: Array<ReactElement<ISummaryTile>> = LEVELS.map((level) => (
    <SummaryTile key={level} title={SEVERITY_LABEL[level]} tileType={tile(level)} onClick={() => onPick(active === level ? "all" : level)} tooltipText={TIP[level]}>
      <span className={`fsv-tile-value ${TONE[level]}`}>{formatInt(counts.byLevel[level])}</span>
    </SummaryTile>
  ));
  tiles.push(
    <SummaryTile
      key="edited"
      title="Set manually"
      tileType={tile("edited")}
      onClick={() => onPick(active === "edited" ? "all" : "edited")}
      tooltipText="Rows whose severity was set in this add-in instead of taken from Geotab."
    >
      <span className="fsv-tile-value fsv-tile-info">{formatInt(counts.edited)}</span>
    </SummaryTile>
  );
  if (useHistory || counts.restored > 0) {
    tiles.push(
      <SummaryTile
        key="restored"
        title="Kept from Geotab"
        tileType={tile("restored")}
        onClick={() => onPick(active === "restored" ? "all" : "restored")}
        tooltipText="Geotab reports Unknown for these now, but reported a severity before. The last one it reported is shown."
      >
        <span className="fsv-tile-value fsv-tile-info">{formatInt(counts.restored)}</span>
      </SummaryTile>
    );
  }
  return (
    <div className="fsv-summary">
      <SummaryTileBar aria-label="Fault severity summary — click a tile to filter, click it again to show everything">{tiles}</SummaryTileBar>
    </div>
  );
}
