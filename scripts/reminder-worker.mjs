/** Local-only polling worker. Keep FinePrint's dev server running in another terminal. */
const secret = process.env.CRON_SECRET;
const enabled = process.env.FINEPRINT_ENABLE_DUE_EMAILS === "true";
if (!enabled || !secret || secret.length < 24) {
  console.error("Set FINEPRINT_ENABLE_DUE_EMAILS=true and a CRON_SECRET (24+ chars) in apps/web/.env.local first.");
  process.exit(1);
}
const baseUrl = process.env.FINEPRINT_REMINDER_BASE_URL ?? "http://localhost:3000";
const url = new URL(baseUrl);
if (!["localhost", "127.0.0.1"].includes(url.hostname)) {
  console.error("The demo worker intentionally accepts localhost only.");
  process.exit(1);
}
let active = false;
async function tick() {
  if (active) return;
  active = true;
  try {
    const res = await fetch(new URL("/api/reminders/dispatch", baseUrl), {
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(25_000),
    });
    const json = await res.json();
    if (!res.ok) console.error(`Scheduler HTTP ${res.status}:`, json);
    else console.log(`[${new Date().toISOString()}] Reminder check:`, json);
  } catch (err) {
    console.error("Scheduler check failed. Is npm run dev running?", err instanceof Error ? err.message : String(err));
  } finally {
    active = false;
  }
}
console.log("FinePrint local reminder worker started. Checks approved reminders every 15 minutes.");
await tick();
const interval = setInterval(tick, 15 * 60_000);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => { clearInterval(interval); process.exit(0); });
}
