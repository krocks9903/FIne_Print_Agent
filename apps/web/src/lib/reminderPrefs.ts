/**
 * User choices for how many FinePrint reminders to create and when (days before deadline).
 * Lead days are offsets before the deadline; 0 means "on the deadline day" (handled separately).
 */

export const REMINDER_TIMING_OPTIONS = [
  { days: 30, label: "30 days before" },
  { days: 14, label: "2 weeks before" },
  { days: 7, label: "1 week before" },
  { days: 3, label: "3 days before" },
  { days: 1, label: "1 day before" },
] as const;

/** Default: due day + 2 weeks + 1 week + 1 day (matches prior DEFAULT_LEAD_DAYS + due). */
export const DEFAULT_REMINDER_PREFS = {
  includeDueDay: true,
  leadDays: [14, 7, 1] as number[],
  customDays: "",
  /** User must opt in — rent is recurring and easy to over-notify. */
  includeRentReminders: false,
};

export interface ReminderPrefs {
  /** Create a reminder on the deadline date itself. */
  includeDueDay: boolean;
  /** Days before the deadline. */
  leadDays: number[];
  /** Optional extra day counts, comma/space separated (e.g. "21 45"). */
  customDays: string;
  /**
   * When true, also schedule reminders for rent / payment / late-fee deadlines.
   * Notice and termination windows are always eligible.
   */
  includeRentReminders: boolean;
}

/** Rent, payment due, and late-fee style deadlines (vs notice / renewal). */
export function isRentRelatedDeadline(d: {
  risk_type: string;
  action: string;
  when: { kind: string; anchor?: string };
}): boolean {
  if (d.risk_type === "payment_obligation" || d.risk_type === "late_fee") return true;
  if (d.when.kind === "days" && d.when.anchor === "after_due") return true;
  return /\brent\b|\bpay(?:ment|able)?\b|\bdue date\b|\blate fee\b/i.test(d.action);
}

export function parseCustomDays(raw: string): number[] {
  return raw
    .split(/[\s,]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0 && n <= 365);
}

/** Deduped, sorted descending lead-day list ready for the reminders API. */
export function resolveLeadDays(prefs: ReminderPrefs): number[] {
  const set = new Set<number>([...prefs.leadDays, ...parseCustomDays(prefs.customDays)]);
  return [...set].sort((a, b) => b - a);
}

export function reminderCountLabel(prefs: ReminderPrefs): string {
  const leads = resolveLeadDays(prefs).length;
  const due = prefs.includeDueDay ? 1 : 0;
  const n = leads + due;
  if (n === 0) return "No reminders selected";
  return `${n} reminder${n === 1 ? "" : "s"} per deadline`;
}
