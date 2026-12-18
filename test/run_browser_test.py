"""
Headless end-to-end check of the built add-in (dist/) through a mock MyGeotab api.

    npm run build
    python3 test/run_browser_test.py

The mock keeps AddInData in memory, so the test proves the round trip:
first open saves what Geotab reports -> Geotab drops a code to Unknown ->
second open still shows the last reported severity -> a manual severity is
saved, shared, survives a reload and can be removed. All data is made up.
"""
import json, mimetypes, pathlib, sys
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
BASE = "https://austin-gpsfms.github.io/faults-severity-addin/dist/"
SHOTS = ROOT / "test" / "shots"
SHOTS.mkdir(exist_ok=True)

MOCK = r"""
(() => {
  const now = Date.now();
  const iso = (h) => new Date(now - h * 3600e3).toISOString();
  const db = {
    addInData: [], nextId: 1, readOnly: false, log: [],
    devices: [
      { id: "b1", name: "Demo Truck 101", serialNumber: "G9DEMO000001", groups: [{ id: "g1" }] },
      { id: "b2", name: "Demo Truck 102", serialNumber: "G9DEMO000002", groups: [{ id: "g1" }] },
      { id: "b3", name: "Demo Van 12", serialNumber: "G9DEMO000003", groups: [{ id: "g2" }] },
    ],
    groups: [
      { id: "GroupCompanyId", name: "Company Group", children: [{ id: "g1" }, { id: "g2" }] },
      { id: "g1", name: "North Yard", children: [] }, { id: "g2", name: "South Yard", children: [] },
    ],
    diagnostics: {
      dxOil: { id: "dxOil", name: "Engine oil pressure", code: 100, source: "SourceJ1939Id" },
      dxCat: { id: "dxCat", name: "Catalyst system efficiency below threshold", code: 1056, source: "SourceObdId" },
      dxTpms: { id: "dxTpms", name: "TPMS system fault", code: 587, source: "SourceGeotabGoId" },
    },
    faults: [],
  };
  const f = (id, dev, diag, h, sev, fm) => ({ id, device: { id: dev }, diagnostic: { id: diag }, controller: { id: "ControllerGoDeviceId" },
    failureMode: fm ? { id: fm } : "NoFailureModeId", faultState: "Active", faultStates: { effectiveStatus: "FaultStatusActiveId" }, count: 1,
    dateTime: iso(h), malfunctionLamp: false, amberWarningLamp: false, redStopLamp: false, protectWarningLamp: false,
    ...(sev ? { severity: sev, diagnosticSeverity: sev, riskOfBreakdown: 7.5, recommendation: "Have a technician look at it." } : {}) });
  db.faults = [
    f("f1", "b1", "dxOil", 2, "CheckImmediately", "fm1"),
    f("f2", "b2", "dxCat", 5, "CheckAtNextHalt"),
    f("f3", "b3", "dxCat", 9, "CheckAtNextHalt"),
    f("f4", "b1", "dxTpms", 3, null),
    f("f5", "b3", "dxTpms", 30, null),
  ];
  const handle = (method, p) => {
    db.log.push(method + ":" + (p.typeName || ""));
    const t = p.typeName;
    if (method === "Get") {
      if (t === "AddInData") return JSON.parse(JSON.stringify(db.addInData.filter((r) => r.addInId === p.search.addInId)));
      if (t === "Group") return db.groups;
      if (t === "Device") return db.devices;
      if (t === "FailureMode") return [{ id: "fm1", name: "Data valid but below normal range", code: 1, source: "SourceJ1939Id" }];
      if (t === "Controller") return [{ id: "ControllerGoDeviceId", name: "GO device", source: "SourceGeotabGoId" }];
      if (t === "Diagnostic") return db.diagnostics[p.search.id] ? [db.diagnostics[p.search.id]] : [];
      if (t === "FaultData") { const a = Date.parse(p.search.fromDate), b = Date.parse(p.search.toDate); return db.faults.filter((x) => Date.parse(x.dateTime) >= a && Date.parse(x.dateTime) <= b); }
      return [];
    }
    if (db.readOnly) throw { name: "JSONRPCError", message: "PermissionException: user does not have permission to modify AddInData" };
    if (method === "Add" || method === "Set") { const bad = []; JSON.stringify(p.entity.details, (k, v) => { if (/^geotab/i.test(k)) bad.push(k); return v; }); if (bad.length) throw { message: "Cannot use reserved property name: " + bad[0] }; }
    if (method === "Add") { if (JSON.stringify(p.entity.details).length > 10000) throw { message: "AddInData too large" }; const id = "aid" + db.nextId++; db.addInData.push({ ...p.entity, id }); return id; }
    if (method === "Set") { const i = db.addInData.findIndex((r) => r.id === p.entity.id); if (i < 0) throw { message: "not found" }; db.addInData[i] = p.entity; return null; }
    if (method === "Remove") { db.addInData = db.addInData.filter((r) => r.id !== p.entity.id); return null; }
    throw { message: "unexpected " + method };
  };
  const api = {
    call(method, params, ok, fail) { setTimeout(() => { try { ok(handle(method, params)); } catch (e) { fail(e); } }, 1); },
    multiCall(calls, ok, fail) { setTimeout(() => { try { ok(calls.map(([m, p]) => handle(m, p))); } catch (e) { fail(e); } }, 1); },
    getSession(cb) { cb({ database: "demo_database", userName: "pat.demo@example.com", sessionId: "x" }, "my.example.com"); },
  };
  window.__db = db; window.__api = api;
  window.__open = () => { const a = window.geotab.addin.faultSeverity(); if (!window.__inited) { window.__inited = true; a.initialize(api, {}, () => {}); } else a.focus(api, {}); };
})();
"""

checks = 0
def ok(cond, name):
    global checks
    if not cond:
        raise AssertionError(name)
    checks += 1
    print("  ✓", name)

def serve(route):
    path = route.request.url[len(BASE):].split("?")[0] or "index.html"
    file = DIST / path
    if not file.is_file():
        return route.fulfill(status=404, body="")
    route.fulfill(status=200, body=file.read_bytes(), content_type=mimetypes.guess_type(str(file))[0] or "application/octet-stream")

def sev(page, asset, fault):
    row = page.locator("tr.fsv-row", has_text=asset).filter(has_text=fault)
    return row.locator("button.fsv-sev").inner_text().replace("\n", " ").replace("✎", "").replace("Suggested:", "").strip(), row

def settle(page):
    """State lands a tick after the mock store changes — wait for the busy overlay to clear."""
    page.wait_for_timeout(150)
    page.wait_for_selector(".fsv-table-wrap.fsv-busy", state="detached")

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.route(BASE + "**", serve)

    # ---- Standalone preview (no MyGeotab) ----
    page.goto(BASE + "index.html")
    page.wait_for_selector("tr.fsv-row")
    ok(page.get_by_text("Standalone preview").is_visible(), "standalone: preview banner + demo rows")
    ok(page.locator("tr.fsv-row").count() == 12, "standalone: 12 demo rows")
    page.screenshot(path=str(SHOTS / "1-standalone.png"), full_page=True)
    s0, row = sev(page, "Demo Pickup 3", "unplugged")
    row.locator("button.fsv-sev").click()
    page.wait_for_selector(".fsv-dialog")
    page.get_by_text("Remove manual severity").click()
    page.wait_for_selector(".fsv-dialog", state="detached")
    ok(s0 == "High" and sev(page, "Demo Pickup 3", "unplugged")[0] == "Low", "dialog: Remove manual severity goes back to Geotab's value")

    # ---- Inside MyGeotab (mock api) ----
    page.goto(BASE + "index.html")
    page.evaluate(MOCK)
    page.evaluate("window.__open()")
    page.wait_for_selector("tr.fsv-row")
    page.wait_for_function("window.__db.addInData.some(r => r.details.kind === 'baseline')")
    settle(page)
    ok(page.locator("tr.fsv-row").count() == 5, "live: one row per asset + code")
    ok(sev(page, "Demo Truck 101", "Engine oil pressure")[0] == "Critical", "live: Geotab severity shown (Critical)")
    ok(sev(page, "Demo Truck 102", "Catalyst")[0] == "High", "live: Geotab severity shown (High)")
    ok(sev(page, "Demo Truck 101", "TPMS")[0] == "Unknown", "live: no Geotab severity -> Unknown")
    base = page.evaluate("window.__db.addInData.filter(r => r.details.kind === 'baseline').flatMap(r => r.details.e)")
    ok(sorted(x.split("~")[0] + x.split("~")[1] for x in base) == ["dxCat|H", "dxOil|fm1C"], "live: first open saved what Geotab reports (2 codes)")
    ok(page.locator("text=SPN 100 · FMI 1").count() == 1, "live: J1939 code text")
    page.evaluate("""() => { const base = window.__db.faults.find(x => x.id === 'f1'); for (let i = 1; i <= 6; i++) window.__db.faults.push({ ...base, id: 'f1x' + i, dateTime: new Date(Date.parse(base.dateTime) - i * 61e3).toISOString(), faultState: i % 2 ? 'None' : 'Active', faultStates: { effectiveStatus: i % 2 ? 'FaultStatusInactiveId' : 'FaultStatusActiveId' } }); }""")
    page.get_by_role("button", name="Refresh").click()
    page.wait_for_function("[...document.querySelectorAll('tr.fsv-row')].some(r => r.innerText.includes('7×'))")
    oil = page.locator("tr.fsv-row", has_text="Engine oil pressure")
    times = oil.locator(".fsv-occ-list li")
    ok(times.count() == 4 and "Inactive" in times.nth(1).inner_text() and ":" in times.nth(0).inner_text(), "occurrences: newest 4 date/times listed in the row with their state")
    oil.get_by_role("button", name="Show all 7").click()
    ok(times.count() == 7, "occurrences: Show all lists every date/time")
    ok(page.locator("tr.fsv-row", has_text="Demo Truck 102").locator(".fsv-occ-list li").count() == 1 and page.locator("tr.fsv-row", has_text="Demo Truck 102").get_by_role("button", name="Show all").count() == 0, "occurrences: a single occurrence shows its one date/time")
    page.screenshot(path=str(SHOTS / "10-occurrences.png"), full_page=True)

    # Geotab turns the catalyst code to Unknown.
    page.evaluate("window.__db.faults.filter(x => x.diagnostic.id === 'dxCat').forEach(x => { delete x.severity; delete x.diagnosticSeverity; })")
    page.get_by_role("button", name="Refresh").click()
    page.wait_for_function("document.querySelectorAll('tr.fsv-row .fsv-sev-suggested').length === 2")
    s, row = sev(page, "Demo Truck 102", "Catalyst")
    ok(s == "High" and "Suggested:" in row.inner_text() and "Not set — Geotab shows Unknown" in row.inner_text() and "another asset" in row.inner_text(), "Geotab dropped to Unknown -> High shown as a suggestion, clearly not set")
    row.locator("button.fsv-sev").click()
    page.wait_for_selector(".fsv-dialog")
    ok(page.get_by_text("No severity is set.").is_visible(), "dialog on a suggested row says nothing is set")
    page.get_by_role("button", name="Set to High").click()
    page.wait_for_function("window.__db.addInData.some(r => r.details.kind === 'override' && r.details.key === 'dxCat|')")
    settle(page)
    s, row = sev(page, "Demo Truck 102", "Catalyst")
    ok(s == "High" and "Suggested:" not in row.inner_text() and "Set by pat.demo@example.com" in row.inner_text(), "one click confirms the suggestion -> set for every asset with the code")
    page.evaluate("window.__db.addInData = window.__db.addInData.filter(r => r.details.kind !== 'override')")
    page.evaluate("window.__open()")
    page.wait_for_function("document.querySelectorAll('tr.fsv-row .fsv-sev-suggested').length === 2")
    settle(page)
    ok(page.evaluate("window.__db.addInData.filter(r => r.details.kind === 'baseline').length") == 1, "nothing rewritten on a reload with nothing new")
    page.screenshot(path=str(SHOTS / "2-kept-from-geotab.png"), full_page=True)

    # Set the TPMS code to Medium for every asset.
    _, row = sev(page, "Demo Truck 101", "TPMS")
    row.locator("button.fsv-sev").click()
    page.wait_for_selector(".fsv-dialog")
    page.wait_for_timeout(700)
    page.screenshot(path=str(SHOTS / "3-dialog.png"))
    page.get_by_role("radio", name="Medium").click()
    page.locator("#fsv-note").fill("Tyre shop checks these weekly")
    page.get_by_role("button", name="Set to Medium").click()
    page.wait_for_function("window.__db.addInData.some(r => r.details.kind === 'override')")
    settle(page)
    page.wait_for_selector(".fsv-dialog", state="detached")
    ok(sev(page, "Demo Truck 101", "TPMS")[0] == "Medium" and sev(page, "Demo Van 12", "TPMS")[0] == "Medium", "manual severity applies to every asset with the code")
    o = page.evaluate("window.__db.addInData.find(r => r.details.kind === 'override')")
    ok(o["details"]["key"] == "dxTpms|" and o["details"]["deviceId"] == "" and o["details"]["severity"] == "MaintenanceOnly" and o["details"]["by"] == "pat.demo@example.com" and "prior" in o["details"] and not any(k.lower().startswith("geotab") for k in o["details"]) and o["groups"] == [{"id": "GroupCompanyId"}], "override stored in AddInData with who/when")

    # Raise it on one asset only.
    _, row = sev(page, "Demo Van 12", "TPMS")
    row.locator("button.fsv-sev").click()
    page.get_by_role("radio", name="Critical").click()
    page.get_by_label("Only Demo Van 12").check()
    page.get_by_role("button", name="Set to Critical").click()
    page.wait_for_function("window.__db.addInData.filter(r => r.details.kind === 'override').length === 2")
    settle(page)
    page.wait_for_selector(".fsv-dialog", state="detached")
    ok(sev(page, "Demo Van 12", "TPMS")[0] == "Critical" and sev(page, "Demo Truck 101", "TPMS")[0] == "Medium", "asset-only severity wins on that asset, code-wide stays elsewhere")

    # Reload: everything comes back from the store.
    page.evaluate("window.__open()")
    page.wait_for_function("document.querySelectorAll('tr.fsv-row .fsv-sev-suggested').length === 2 && document.querySelectorAll('tr.fsv-row .fsv-sev-mark').length === 2")
    ok(sev(page, "Demo Van 12", "TPMS")[0] == "Critical" and sev(page, "Demo Truck 102", "Catalyst")[0] == "High", "after reload: overrides and kept severities persist")
    page.screenshot(path=str(SHOTS / "4-overrides.png"), full_page=True)

    # Tile filter + settings list + remove.
    page.locator(".fsv-summary").get_by_text("Set manually", exact=True).click()
    ok(page.locator("tr.fsv-row").count() == 2, "tile filter: Set manually -> 2 rows")
    page.locator(".fsv-summary").get_by_text("Set manually", exact=True).click()
    ok(page.locator("tr.fsv-row").count() == 5, "clicking the active tile again shows everything")
    page.get_by_role("button", name="Settings").click()
    page.wait_for_selector(".fsv-settings")
    ok(page.locator(".fsv-settings tbody tr").count() == 2, "settings lists both manual severities")
    page.screenshot(path=str(SHOTS / "5-settings.png"), full_page=True)
    page.locator(".fsv-settings tbody tr", has_text="Demo Van 12").get_by_role("button", name="Remove").click()
    page.wait_for_function("window.__db.addInData.filter(r => r.details.kind === 'override').length === 1")
    settle(page)
    ok(sev(page, "Demo Van 12", "TPMS")[0] == "Medium", "removing the asset-only severity falls back to the code-wide one")

    # Turn "keep last severity" off -> catalyst rows show Unknown; saved as shared settings.
    page.get_by_label("Suggest a severity when Geotab reports Unknown").uncheck()
    page.get_by_role("button", name="Save settings").click()
    page.wait_for_function("window.__db.addInData.some(r => r.details.kind === 'settings' && r.details.useHistory === false)")
    settle(page)
    ok(sev(page, "Demo Truck 102", "Catalyst")[0] == "Unknown", "setting off -> Geotab's Unknown is shown as Unknown")
    page.get_by_label("Suggest a severity when Geotab reports Unknown").check()
    page.get_by_role("button", name="Save settings").click()
    page.wait_for_function("window.__db.addInData.filter(r => r.details.kind === 'settings').length === 1 && window.__db.addInData.some(r => r.details.kind === 'settings' && r.details.useHistory === true)")
    settle(page)
    ok(sev(page, "Demo Truck 102", "Catalyst")[0] == "High", "setting back on (same record updated, not duplicated)")
    page.locator(".fsv-settings").get_by_role("button", name="Close").click()

    # Search + CSV.
    page.get_by_label("Search faults").fill("oil")
    page.wait_for_function("document.querySelectorAll('tr.fsv-row').length === 1")
    with page.expect_download() as dl:
        page.get_by_role("button", name="Export CSV").click()
    csv = pathlib.Path(dl.value.path()).read_text(encoding="utf-8-sig").splitlines()
    ok(len(csv) == 2 and "Demo Truck 101" in csv[1] and "Critical" in csv[1], "CSV export follows the filter")
    page.get_by_label("Search faults").fill("")

    # Period: hourly presets and a custom from/to.
    page.wait_for_function("document.querySelectorAll('tr.fsv-row').length === 5")
    page.get_by_role("button", name="4 h", exact=True).click()
    page.wait_for_function("document.querySelectorAll('tr.fsv-row').length === 2")
    ok("last 4 hours" in page.locator(".fsv-toolbar").inner_text(), "period: 4 h chip -> only the last 4 hours (2 of 5 faults)")
    page.get_by_role("button", name="Custom…").click()
    local = "(h) => { const d = new Date(Date.now() - h * 3600e3); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }"
    page.get_by_label("From").fill(page.evaluate(local, 4))
    page.get_by_label("To", exact=True).fill(page.evaluate(local, 10))
    ok(page.get_by_text("The start has to be before the end.").is_visible() and page.get_by_role("button", name="Apply").is_disabled(), "period: custom rejects start after end")
    page.get_by_label("From").fill(page.evaluate(local, 10))
    page.get_by_label("To", exact=True).fill(page.evaluate(local, 4))
    page.get_by_role("button", name="Apply").click()
    page.wait_for_function("[...document.querySelectorAll('tr.fsv-row')].every(r => r.innerText.includes('Catalyst')) && document.querySelectorAll('tr.fsv-row').length === 2")
    ok("–" in page.locator(".fsv-toolbar .fsv-muted").last.inner_text(), "period: custom from/to -> only faults inside it (10 h ago to 4 h ago)")
    page.screenshot(path=str(SHOTS / "9-custom-period.png"), full_page=True)
    page.get_by_role("button", name="Refresh").click()
    settle(page)
    ok(page.locator("tr.fsv-row").count() == 2, "period: Refresh keeps a custom period where it was put")
    page.get_by_role("button", name="7 d", exact=True).click()
    page.wait_for_function("document.querySelectorAll('tr.fsv-row').length === 5")

    # Read-only user: write refused -> clear message, page keeps working.
    page.evaluate("window.__db.readOnly = true")
    _, row = sev(page, "Demo Truck 101", "Engine oil pressure")
    row.locator("button.fsv-sev").click()
    page.get_by_role("radio", name="Low").click()
    page.get_by_role("button", name="Set to Low").click()
    page.wait_for_selector("text=Could not save the severity")
    ok(page.get_by_text("read-only for you").is_visible(), "permission refused -> error shown and editing switched to read-only")
    page.get_by_role("button", name="Close").last.click()
    ok(sev(page, "Demo Truck 101", "Engine oil pressure")[0] == "Critical", "refused change is not shown as saved")

    ok(not errors or all("PermissionException" in e or "Could not" in e for e in errors), "no page errors: " + json.dumps(errors[:3]))
    browser.close()

print(f"\n{checks} browser checks passed")
