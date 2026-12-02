"use client";

import { useMemo, useState } from "react";
import { isDueDay, isIsoDate, parseClauseDate, scheduleDeadline, todayIso, formatIso, type CalendarAnchors } from "@/lib/calendar/schedule";
import type { CalendarPick } from "@/lib/calendar/events";
import { RISK_LABELS } from "@/lib/findings";
import { money } from "@/lib/scenarios";
import { CalendarExport } from "../CalendarExport";
import { Basis } from "../ui/bits";
import type { AnalysisContext } from "./types";

type DateBasis = "quoted" | "calculated" | "input";

interface Item {
  key: string;
  title: string;
  date: string | null;
  basis: DateBasis | null;
  /** How the date was worked out, or what it depends on. */
  how: string;
  /** "calendar" / "business" when the clause says; "unspecified" when it gives days without saying. */
  dayKind?: "calendar" | "business" | "unspecified";
  page?: number;
  findingId?: string;
  /** DeadlineItem key, when this entry can be exported to a calendar. */
  deadlineKey?: string;
  needs?: "termEnd" | "dueDay" | "date";
  repeat?: boolean;
}

const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, tenth: 10, fifteenth: 15 };
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;

/** "due on the first day of each month" / "due on the 1st" -> 1 */
function quotedDueDay(quote: string): number | null {
  const m = /due\s+(?:on\s+)?(?:or before\s+)?the\s+(first|second|third|fourth|fifth|tenth|fifteenth|\d{1,2})(?:st|nd|rd|th)?\s*(?:day)?\s*(?:of\s+(?:each|every|the)\s+month)?/i.exec(quote);
  if (!m) return null;
  const n = ORDINALS[m[1].toLowerCase()] ?? Number(m[1]);
  return isDueDay(n) ? n : null;
}

function nextMonthly(day: number, today: string): string {
  const [y, mo, d] = today.split("-").map(Number);
  const pick = d <= day ? new Date(Date.UTC(y, mo - 1, day)) : new Date(Date.UTC(y, mo, day));
  return pick.toISOString().slice(0, 10);
}

/** Contract dates, payments and deadlines on one vertical line, with the dates the user confirms. */
export function TimelineView(ctx: AnalysisContext) {
  const { findings, deadlines, facts, noun } = ctx;
  const rentDueDay = facts.monthlyRent ? quotedDueDay(facts.monthlyRent.source.quote) : null;
  const [termEnd, setTermEnd] = useState("");
  const [dueDay, setDueDay] = useState(rentDueDay !== null ? String(rentDueDay) : facts.monthlyRent ? "" : "1");
  const [dueDayTouched, setDueDayTouched] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [included, setIncluded] = useState<Record<string, boolean>>({});
  const today = todayIso();

  const anchors: CalendarAnchors = useMemo(
    () => ({ termEnd: isIsoDate(termEnd) ? termEnd : undefined, dueDay: isDueDay(Number(dueDay)) ? Number(dueDay) : undefined }),
    [termEnd, dueDay]
  );
  const dueBasis: DateBasis = rentDueDay !== null && !dueDayTouched ? "quoted" : "input";

  const items = useMemo(() => {
    const out: Item[] = [];
    const usedDates = new Set<string>();
    for (const d of deadlines) {
      const s = scheduleDeadline(d, anchors);
      const overridden = d.key in overrides;
      const date = overridden ? overrides[d.key] || null : s.date;
      let dayKind: Item["dayKind"];
      if (d.when.kind === "days") dayKind = d.when.business ? "business" : /calendar/i.test(findings.find((f) => f.id === d.findingId)?.sentence ?? "") ? "calendar" : "unspecified";
      if (d.when.kind === "date") usedDates.add(`${d.findingId}|${d.when.text}`);
      out.push({
        key: d.key,
        title: d.action,
        date: date && isIsoDate(date) ? date : null,
        basis: overridden ? "input" : s.date ? (d.when.kind === "date" ? "quoted" : "calculated") : null,
        how: overridden ? "Date you entered" : s.basis ?? (s.needs === "termEnd" ? `Needs the ${noun} end date` : s.needs === "dueDay" ? "Needs the payment due day" : "The clause does not say from when"),
        dayKind,
        page: d.page,
        findingId: d.findingId,
        deadlineKey: d.key,
        needs: overridden ? undefined : s.needs ?? undefined,
        repeat: s.repeat === "monthly",
      });
    }
    if (facts.monthlyRent && anchors.dueDay) {
      out.push({
        key: "rent",
        title: `Rent due: ${money(facts.monthlyRent.amount)}`,
        date: nextMonthly(anchors.dueDay, today),
        basis: dueBasis,
        how: `Every month on the ${ordinal(anchors.dueDay)}${dueBasis === "quoted" ? " (stated in the clause)" : " (day you entered)"}`,
        page: facts.monthlyRent.source.page,
        findingId: facts.monthlyRent.source.findingId,
        repeat: true,
      });
    }
    for (const f of findings) {
      for (const v of f.values) {
        if (v.kind !== "date" || usedDates.has(`${f.id}|${v.text}`)) continue;
        const iso = parseClauseDate(v.text);
        out.push({
          key: `date-${f.id}-${v.index}`,
          title: `${RISK_LABELS[f.risk_type]}: date in the agreement`,
          date: iso,
          basis: iso ? "quoted" : null,
          how: iso ? `Written as "${v.text}"` : `"${v.text}" has no year, so it can't be placed`,
          page: f.page,
          findingId: f.id,
        });
      }
    }
    if (anchors.termEnd) {
      out.push({ key: "term-end", title: `${noun === "lease" ? "Lease" : "Contract"} term ends`, date: anchors.termEnd, basis: "input", how: "Date you entered" });
    }
    return out;
  }, [deadlines, anchors, overrides, findings, facts.monthlyRent, today, dueBasis, noun]);

  const dated = items.filter((i) => i.date).sort((a, b) => (a.date! < b.date! ? -1 : a.date! > b.date! ? 1 : 0));
  const undated = items.filter((i) => !i.date);
  const rent = dated.find((i) => i.key === "rent");
  const rentReminder = rent?.date ? { title: rent.title, date: rent.date, quote: facts.monthlyRent?.source.quote } : undefined;
  const needsTermEnd = deadlines.some((d) => d.when.kind === "days" && d.when.anchor === "before_end");
  const needsDue = deadlines.some((d) => d.when.kind === "days" && d.when.anchor === "after_due") || Boolean(facts.monthlyRent);

  const picks: CalendarPick[] = dated
    .filter((i) => i.deadlineKey && (included[i.deadlineKey] ?? i.date! >= today))
    .map((i) => ({ key: i.deadlineKey!, date: i.date! }));

  const row = (i: Item) => {
    const past = i.date !== null && i.date < today;
    return (
      <li key={i.key} className={`tl__item${past ? " tl__item--past" : ""}${i.date ? "" : " tl__item--undated"}`}>
        <div className="tl__date">
          {i.date ? (
            <>
              <span className="tl__day">{formatIso(i.date).replace(/, \d{4}$/, "")}</span>
              <span className="tl__year">{i.date.slice(0, 4)}</span>
            </>
          ) : (
            <span className="tl__day tl__day--none">No date</span>
          )}
        </div>
        <span className="tl__dot" aria-hidden="true" />
        <div className="tl__body">
          <p className="tl__title">{i.title}</p>
          <p className="tl__how">
            {i.how}
            {i.dayKind === "unspecified" ? " · the clause doesn't say calendar or business days; counted as calendar days" : i.dayKind === "business" ? " · business days (weekends skipped; holidays not known)" : i.dayKind === "calendar" ? " · calendar days" : ""}
            {i.repeat ? " · repeats monthly" : ""}
            {past ? " · this date has passed" : ""}
          </p>
          <div className="tl__meta">
            {i.basis ? <Basis basis={i.basis} /> : null}
            {i.page && i.findingId ? (
              <button type="button" className="link" onClick={() => ctx.openFinding(i.findingId!)}>Page {i.page}</button>
            ) : null}
            {i.deadlineKey ? (
              <>
                {!i.date || i.needs === "date" || i.basis === "input" ? (
                  <label className="tl__pick">
                    <span className="visually-hidden">Date for: {i.title}</span>
                    <input type="date" value={overrides[i.deadlineKey] ?? ""} onChange={(e) => setOverrides((s) => ({ ...s, [i.deadlineKey!]: e.target.value }))} />
                  </label>
                ) : null}
                {i.date ? (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={included[i.deadlineKey] ?? !past}
                      onChange={(e) => setIncluded((s) => ({ ...s, [i.deadlineKey!]: e.target.checked }))}
                    />
                    <span>Add to calendar</span>
                  </label>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      </li>
    );
  };

  return (
    <div className="screen fx">
      <header className="listhead">
        <p className="eyebrow">From your quotes</p>
        <h1 id="view-title" tabIndex={-1} className="listhead__title">Timeline</h1>
      </header>
      <p className="listhead__note">
        Payment dates, notice periods and other deadlines from the verified clauses. Day counts need a starting point, so confirm the dates below.
      </p>

      {needsTermEnd || needsDue ? (
        <section className="panel anchors" aria-labelledby="anchors-title">
          <h2 id="anchors-title" className="panel__title">Confirm dates</h2>
          <div className="anchors__fields">
          {needsTermEnd ? (
            <label className="field">
              <span className="field__label">{noun === "lease" ? "Lease" : "Contract"} term ends</span>
              <input type="date" value={termEnd} onChange={(e) => setTermEnd(e.target.value)} />
              <span className="field__hint">Not found in the verified clauses; check the agreement.</span>
            </label>
          ) : null}
          {needsDue ? (
            <label className="field">
              <span className="field__label">Payments due on</span>
              <select value={dueDay} onChange={(e) => { setDueDay(e.target.value); setDueDayTouched(true); }}>
                <option value="">Choose the due day</option>
                {Array.from({ length: 28 }, (_, k) => k + 1).map((n) => (
                  <option key={n} value={n}>{ordinal(n)} of each month</option>
                ))}
              </select>
              <span className="field__hint">{rentDueDay !== null ? `The rent clause says the ${ordinal(rentDueDay)}.` : "Not stated in the verified clauses."}</span>
            </label>
          ) : null}
          </div>
        </section>
      ) : null}

      {items.length === 0 ? (
        <section className="panel">
          <p className="docmap__none">No dates, notice periods or payment schedules appear in the verified clauses.</p>
        </section>
      ) : (
        <>
          {dated.length ? (
            <section className="panel" aria-labelledby="dated-title">
              <h2 id="dated-title" className="panel__title">Key Dates &amp; Deadlines</h2>
              <ol className="tl">{dated.map(row)}</ol>
            </section>
          ) : null}
          {undated.length ? (
            <section className="panel" aria-labelledby="undated-title">
              <h2 id="undated-title" className="panel__title">Needs a date</h2>
              <ol className="tl tl--undated">{undated.map(row)}</ol>
            </section>
          ) : null}
        </>
      )}

      {/* Always offer Google / .ics / inbox reminders once Timeline has anything to schedule. */}
      {deadlines.length > 0 || rentReminder || dated.length > 0 ? (
        <div className="panel">
          <CalendarExport
            scanId={ctx.detail.scan.id}
            docHash={ctx.detail.scan.content_sha256}
            fileName={ctx.fileName}
            findings={findings}
            deadlines={deadlines}
            anchors={anchors}
            picks={picks}
            rentReminder={rentReminder}
          />
        </div>
      ) : null}
    </div>
  );
}
