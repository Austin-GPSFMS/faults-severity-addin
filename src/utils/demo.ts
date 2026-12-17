/**
 * Demo data for the standalone preview (dist/index.html opened outside
 * MyGeotab) and the offline tests. Everything here is made up — this repo is
 * public, so no real asset names, serials, users or database names.
 */

import type { BaselineEntry, DeviceInfo, FaultRecord, GeotabGroup, LookupEntity, OverrideRecord, Severity } from "../types";
import { codeKey } from "./severity";

export interface DemoData {
  groups: Map<string, GeotabGroup>;
  devices: Map<string, DeviceInfo>;
  diagnostics: Map<string, LookupEntity>;
  failureModes: Map<string, LookupEntity>;
  controllers: Map<string, LookupEntity>;
  faults: FaultRecord[];
  overrides: OverrideRecord[];
  baseline: Map<string, BaselineEntry>;
}

export function buildDemo(now: Date): DemoData {
  const iso = (hoursAgo: number) => new Date(now.getTime() - hoursAgo * 3_600_000).toISOString();
  const groups = new Map<string, GeotabGroup>([
    ["GroupCompanyId", { id: "GroupCompanyId", name: "Company Group", children: [{ id: "g-north" }, { id: "g-south" }] }],
    ["g-north", { id: "g-north", name: "North Yard", children: [] }],
    ["g-south", { id: "g-south", name: "South Yard", children: [] }],
  ]);
  const dev = (n: number, name: string, group: string): [string, DeviceInfo] => [`d${n}`, { id: `d${n}`, name, serialNumber: `G9DEMO00000${n}`, groupIds: [group] }];
  const devices = new Map<string, DeviceInfo>([
    dev(1, "Demo Truck 101", "g-north"),
    dev(2, "Demo Truck 102", "g-north"),
    dev(3, "Demo Loader 7", "g-north"),
    dev(4, "Demo Van 12", "g-south"),
    dev(5, "Demo Van 14", "g-south"),
    dev(6, "Demo Pickup 3", "g-south"),
  ]);
  const diag = (id: string, name: string, code: number, sourceId: string): [string, LookupEntity] => [id, { id, name, code, sourceId }];
  const diagnostics = new Map<string, LookupEntity>([
    diag("dx-egr", "Aftertreatment 1 SCR catalyst conversion efficiency", 4364, "SourceJ1939Id"),
    diag("dx-oil", "Engine oil pressure", 100, "SourceJ1939Id"),
    diag("dx-def", "Aftertreatment 1 diesel exhaust fluid tank level", 1761, "SourceJ1939Id"),
    diag("dx-cat", "Catalyst system efficiency below threshold (bank 1)", 1056, "SourceObdId"),
    diag("dx-evap", "Evaporative emission system leak detected (small leak)", 1090, "SourceObdId"),
    diag("dx-tpms", "TPMS system fault", 587, "SourceGeotabGoId"),
    diag("dx-unplug", "Device has been unplugged", 136, "SourceGeotabGoId"),
    diag("dx-abs", "ABS wheel speed sensor, axle 1 left", 789, "SourceJ1939Id"),
  ]);
  const failureModes = new Map<string, LookupEntity>([
    ["fm-1", { id: "fm-1", name: "Data valid but below normal operational range — most severe level", code: 1, sourceId: "SourceJ1939Id" }],
    ["fm-18", { id: "fm-18", name: "Data valid but below normal operating range — moderately severe level", code: 18, sourceId: "SourceJ1939Id" }],
    ["fm-5", { id: "fm-5", name: "Current below normal or open circuit", code: 5, sourceId: "SourceJ1939Id" }],
  ]);
  const controllers = new Map<string, LookupEntity>([
    ["c-engine", { id: "c-engine", name: "Engine #1", code: 0, sourceId: "SourceJ1939Id" }],
    ["c-brakes", { id: "c-brakes", name: "Brakes — system controller", code: 11, sourceId: "SourceJ1939Id" }],
    ["c-obd", { id: "c-obd", name: "OBD powertrain", code: 0, sourceId: "SourceObdId" }],
    ["ControllerGoDeviceId", { id: "ControllerGoDeviceId", name: "GO device", code: null, sourceId: "SourceGeotabGoId" }],
  ]);
  let n = 0;
  const fault = (
    deviceId: string,
    diagnosticId: string,
    failureModeId: string,
    controllerId: string,
    hoursAgo: number,
    severity: Severity | null,
    extra: Partial<FaultRecord> = {}
  ): FaultRecord => ({
    id: `f${++n}`,
    deviceId,
    diagnosticId,
    failureModeId,
    controllerId,
    dateTime: iso(hoursAgo),
    state: "Active",
    count: 1,
    dismissed: false,
    geotabSeverity: severity,
    risk: null,
    lamps: [],
    description: "",
    effect: "",
    recommendation: "",
    ...extra,
  });
  const faults: FaultRecord[] = [
    // Geotab reports a severity — shown as-is.
    fault("d1", "dx-oil", "fm-1", "c-engine", 3, "CheckImmediately", {
      lamps: ["Red stop"],
      risk: 61.2,
      effect: "Loss of oil pressure can destroy the engine within minutes.",
      recommendation: "Stop the vehicle safely and shut the engine down. Do not restart until the oil level and pressure have been checked.",
    }),
    fault("d1", "dx-oil", "fm-1", "c-engine", 9, "CheckImmediately", { lamps: ["Red stop"], risk: 61.2 }),
    fault("d2", "dx-def", "fm-18", "c-engine", 20, "MaintenanceOnly", { lamps: ["Amber warning"], risk: 4.1, recommendation: "Top up the diesel exhaust fluid at the next stop." }),
    fault("d4", "dx-evap", "", "c-obd", 50, "NoRepairNeeded", { risk: 1.3, state: "Pending" }),
    // Geotab reported High earlier in the window and now reports none (same asset).
    fault("d3", "dx-egr", "fm-18", "c-engine", 2, null, { lamps: ["MIL"] }),
    fault("d3", "dx-egr", "fm-18", "c-engine", 30, null, { lamps: ["MIL"] }),
    fault("d3", "dx-egr", "fm-18", "c-engine", 100, "CheckAtNextHalt", { lamps: ["MIL"], risk: 12.5, effect: "Engine derate is possible if the fault stays active." }),
    // Geotab reports none; the saved per-code record remembers Medium.
    fault("d5", "dx-cat", "", "c-obd", 6, null, { lamps: ["MIL"] }),
    fault("d6", "dx-cat", "", "c-obd", 28, null, { lamps: ["MIL"] }),
    // Never had a severity — Unknown until someone sets one. d4 carries a code-wide override below.
    fault("d2", "dx-tpms", "", "ControllerGoDeviceId", 4, null),
    fault("d4", "dx-tpms", "", "ControllerGoDeviceId", 12, null),
    fault("d5", "dx-abs", "fm-5", "c-brakes", 15, null, { lamps: ["Amber warning"] }),
    fault("d6", "dx-abs", "fm-5", "c-brakes", 40, null, { lamps: ["Amber warning"] }),
    // Geotab says Low; an asset-scoped override raises it on one unit.
    fault("d6", "dx-unplug", "", "ControllerGoDeviceId", 70, "NoRepairNeeded", { state: "Inactive" }),
    fault("d1", "dx-unplug", "", "ControllerGoDeviceId", 90, "NoRepairNeeded", { state: "Inactive" }),
  ];
  const overrides: OverrideRecord[] = [
    {
      id: "demo-ov-1",
      kind: "override",
      key: codeKey("dx-tpms", ""),
      deviceId: "",
      severity: "MaintenanceOnly",
      note: "Tyre shop checks these at the weekly inspection.",
      geotabWas: null,
      label: "Code 587 — TPMS system fault",
      assetName: "",
      by: "alex.demo@example.com",
      at: iso(200),
    },
    {
      id: "demo-ov-2",
      kind: "override",
      key: codeKey("dx-unplug", ""),
      deviceId: "d6",
      severity: "CheckAtNextHalt",
      note: "Repeat unplugs on this unit — follow up with the driver.",
      geotabWas: "NoRepairNeeded",
      label: "Code 136 — Device has been unplugged",
      assetName: "Demo Pickup 3",
      by: "sam.rivera@example.com",
      at: iso(60),
    },
  ];
  const baseline = new Map<string, BaselineEntry>([[codeKey("dx-cat", ""), { severity: "MaintenanceOnly", date: iso(24 * 40).slice(0, 10) }]]);
  return { groups, devices, diagnostics, failureModes, controllers, faults, overrides, baseline };
}
