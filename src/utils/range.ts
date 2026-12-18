/**
 * The period of faults shown: a rolling preset ("last 4 hours"), today since
 * midnight, or a fixed from/to the user typed in. Pure — covered by test/run.mjs.
 */

export type RangeSel = { kind: "last"; hours: number } | { kind: "today" } | { kind: "custom"; from: string; to: string };

export interface ResolvedRange {
  from: Date;
  to: Date;
  /** "last 4 hours", "today", "Dec 16, 6:00 AM – Dec 16, 6:00 PM" */
  label: string;
}

export const RANGE_PRESETS: Array<{ sel: RangeSel; chip: string }> = [
  { sel: { kind: "last", hours: 1 }, chip: "1 h" },
  { sel: { kind: "last", hours: 4 }, chip: "4 h" },
  { sel: { kind: "last", hours: 12 }, chip: "12 h" },
  { sel: { kind: "today" }, chip: "Today" },
  { sel: { kind: "last", hours: 24 }, chip: "24 h" },
  { sel: { kind: "last", hours: 24 * 7 }, chip: "7 d" },
  { sel: { kind: "last", hours: 24 * 30 }, chip: "30 d" },
  { sel: { kind: "last", hours: 24 * 90 }, chip: "90 d" },
];

/** Longest custom period, in days. */
export const MAX_CUSTOM_DAYS = 366;

export function sameRange(a: RangeSel, b: RangeSel): boolean {
  if (a.kind === "last" && b.kind === "last") return a.hours === b.hours;
  if (a.kind === "custom" && b.kind === "custom") return a.from === b.from && a.to === b.to;
  return a.kind === b.kind && a.kind === "today";
}

export function lastLabel(hours: number): string {
  if (hours < 48) return hours === 1 ? "last hour" : `last ${hours} hours`;
  return `last ${Math.round(hours / 24)} days`;
}

function short(d: Date): string {
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** A rolling preset is measured back from `now`, so Refresh moves it forward; a custom period stays where it was put. */
export function resolveRange(sel: RangeSel, now: Date): ResolvedRange {
  if (sel.kind === "last") return { from: new Date(now.getTime() - sel.hours * 3_600_000), to: now, label: lastLabel(sel.hours) };
  if (sel.kind === "today") {
    const from = new Date(now);
    from.setHours(0, 0, 0, 0);
    return { from, to: now, label: "today" };
  }
  const from = new Date(sel.from);
  const to = new Date(sel.to);
  return { from, to, label: `${short(from)} – ${short(to)}` };
}

/** Why a typed-in period can't be used, or null when it can. */
export function customRangeError(fromText: string, toText: string, now: Date): string | null {
  if (!fromText || !toText) return "Pick both a start and an end.";
  const from = new Date(fromText).getTime();
  const to = new Date(toText).getTime();
  if (Number.isNaN(from) || Number.isNaN(to)) return "That date or time isn't valid.";
  if (from >= to) return "The start has to be before the end.";
  if (from > now.getTime()) return "The start is in the future.";
  if (to - from > MAX_CUSTOM_DAYS * 86_400_000) return `Keep it to ${MAX_CUSTOM_DAYS} days or less.`;
  return null;
}

/** Date → the value a <input type="datetime-local"> expects, in the browser's own time zone. */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
