/**
 * Single-recipient demo scheduling. Opt-ins and provider acceptances persist in
 * a local JSON ledger; use a real transactional DB for multi-instance production.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CalendarEvent } from "@fineprint/shared";
import { recipientFingerprint, sendReminderEmail } from "./outbound-email";

export interface EmailEvent {
  id: string;
  title: string;
  starts_at: string;
  notes?: string;
  related_scan_id?: string;
}

interface Approval { scanId: string; date: string; at: string }
interface Receipt { providerId: string; acceptedAt: string; scheduledAt: string | null }
interface Ledger { version: 1; approved: Record<string, Approval>; delivered: Record<string, Receipt> }

function ledgerFile(): string {
  return process.env.FINEPRINT_EMAIL_STATE_FILE ?? path.join(
    process.env.FINEPRINT_MAILBOX_DIR ?? path.join(process.cwd(), "data", "mailbox"),
    "real-email-deliveries.json"
  );
}

function emptyLedger(): Ledger { return { version: 1, approved: {}, delivered: {} }; }

async function readLedger(): Promise<Ledger> {
  try {
    const raw = await readFile(ledgerFile(), "utf8");
    const data = JSON.parse(raw) as Ledger;
    if (data.version !== 1 || !data.approved || !data.delivered) {
      throw new Error("Email ledger has an unsupported format; refusing to send.");
    }
    return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyLedger();
    throw error; // fail closed; never erase a corrupt send history
  }
}

async function writeLedger(data: Ledger): Promise<void> {
  const file = ledgerFile();
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
  await rename(temp, file);
}

let serialized = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const result = serialized.then(fn);
  serialized = result.then(() => undefined, () => undefined);
  return result;
}

function partsInZone(instant: Date, timeZone: string): Record<string, number> {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const out: Record<string, number> = {};
  for (const p of format.formatToParts(instant)) {
    if (["year", "month", "day", "hour", "minute", "second"].includes(p.type)) out[p.type] = Number(p.value);
  }
  return out;
}

function validDay(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) &&
    new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
}

export function dateInZone(when: Date, timeZone = "America/New_York"): string {
  const p = partsInZone(when, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Given a calendar day, find 9 AM wall-clock time in the selected time zone, across DST. */
export function emailTimeUtc(day: string, timeZone = "America/New_York", hour = 9): string {
  if (!validDay(day) || !Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new Error("Invalid reminder day or hour.");
  }
  const [y, m, d] = day.split("-").map(Number);
  const desired = Date.UTC(y, m - 1, d, hour);
  let guess = desired;
  for (let i = 0; i < 3; i++) {
    const p = partsInZone(new Date(guess), timeZone);
    const localAsUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess += desired - localAsUTC;
  }
  if (!Number.isFinite(guess)) throw new Error("Unable to calculate reminder time.");
  return new Date(guess).toISOString();
}

export type Plan = { kind: "now" | "schedule" | "later" | "past" | "invalid"; scheduledAt?: string };

export function planDelivery(event: Pick<EmailEvent, "starts_at">, now = new Date(), zone = "America/New_York"): Plan {
  const day = event.starts_at.slice(0, 10);
  if (!validDay(day)) return { kind: "invalid" };
  const today = dateInZone(now, zone);
  if (day < today) return { kind: "past" };
  const when = emailTimeUtc(day, zone);
  if (new Date(when).getTime() <= now.getTime() + 5_000) return { kind: "now" };
  // Leave a buffer inside Resend's 30-day scheduling limit.
  if (new Date(when).getTime() > now.getTime() + 29 * 86_400_000) return { kind: "later" };
  return { kind: "schedule", scheduledAt: when };
}

function receiptKey(event: EmailEvent): string {
  return createHash("sha256")
    .update(`${event.id}|${event.starts_at}|${recipientFingerprint()}`)
    .digest("hex");
}

/** Explicit user action approves only calendar events from this specific scan. */
export function approveScanEvents(scanId: string, events: EmailEvent[]): Promise<number> {
  return exclusive(async () => {
    const ledger = await readLedger();
    const valid = events.filter((e) => e.related_scan_id === scanId &&
      e.id && validDay(e.starts_at.slice(0, 10)));
    if (!valid.length) return 0;
    for (const e of valid) {
      ledger.approved[e.id] = { scanId, date: e.starts_at.slice(0, 10), at: new Date().toISOString() };
    }
    await writeLedger(ledger);
    return valid.length;
  });
}

export interface ScheduleReport {
  eligible: number;
  scheduled: number;
  sent_now: number;
  already_accepted: number;
  awaiting_window: number;
  past: number;
  invalid: number;
  failed: number;
}

/** Only sends explicitly approved events; repeat calls reuse persistent receipts. */
export function processApprovedEvents(
  events: EmailEvent[],
  opts: { scanId?: string; now?: Date; max?: number } = {}
): Promise<ScheduleReport> {
  return exclusive(async () => {
    const ledger = await readLedger();
    const result: ScheduleReport = {
      eligible: 0, scheduled: 0, sent_now: 0, already_accepted: 0,
      awaiting_window: 0, past: 0, invalid: 0, failed: 0,
    };
    const now = opts.now ?? new Date();
    const zone = process.env.FINEPRINT_REMINDER_TIME_ZONE ?? "America/New_York";
    let attempted = 0;
    const max = Math.min(20, Math.max(1, opts.max ?? 12));
    for (const e of events) {
      const a = ledger.approved[e.id];
      if (!a || !e.related_scan_id || a.scanId !== e.related_scan_id || a.date !== e.starts_at.slice(0, 10)) continue;
      if (opts.scanId && e.related_scan_id !== opts.scanId) continue;
      result.eligible++;
      const key = receiptKey(e);
      if (ledger.delivered[key]) { result.already_accepted++; continue; }
      const plan = planDelivery(e, now, zone);
      if (plan.kind === "invalid") { result.invalid++; continue; }
      if (plan.kind === "past") { result.past++; continue; }
      if (plan.kind === "later") { result.awaiting_window++; continue; }
      if (attempted >= max) { result.awaiting_window++; continue; }
      attempted++;
      try {
        const accepted = await sendReminderEmail(e, plan.scheduledAt);
        ledger.delivered[key] = {
          providerId: accepted.id, acceptedAt: new Date().toISOString(),
          scheduledAt: plan.scheduledAt ?? null,
        };
        // Persist immediately: a crash does not lose previously accepted message IDs.
        await writeLedger(ledger);
        if (plan.kind === "schedule") result.scheduled++;
        else result.sent_now++;
      } catch (err) {
        result.failed++;
        // Do not leak PII or provider secrets in response; operator checks Resend logs.
        console.error("FinePrint reminder scheduling failed:", err instanceof Error ? err.message : "Unknown error");
      }
      // Keep under typical Resend request rate limits (sequential, ~1.5 requests/s).
      if (attempted < max) await new Promise((resolve) => setTimeout(resolve, 650));
    }
    return result;
  });
}
