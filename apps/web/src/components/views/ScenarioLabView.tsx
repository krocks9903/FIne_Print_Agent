"use client";

import { useMemo, useState } from "react";
import { isIsoDate } from "@/lib/calendar/schedule";
import {
  SCENARIOS,
  earlyTermination,
  lateMoveOut,
  latePayment,
  missedRenewal,
  money,
  returnedPayment,
  scenarioAvailable,
  type ScenarioId,
  type ScenarioResult,
} from "@/lib/scenarios";
import { Basis } from "../ui/bits";
import { ChevronIcon, DocumentIcon } from "../ui/icons";
import type { AnalysisContext } from "./types";

/** Deterministic what-if calculations from the verified clauses. No model is involved. */
export function ScenarioLabView(ctx: AnalysisContext) {
  const { facts } = ctx;
  const firstAvailable = SCENARIOS.find((s) => scenarioAvailable(facts, s.id))?.id ?? "termination";
  const [id, setId] = useState<ScenarioId>(firstAvailable);
  const [rentText, setRentText] = useState(facts.monthlyRent ? String(facts.monthlyRent.amount) : "");
  const [monthsRemaining, setMonthsRemaining] = useState(6);
  const [daysLate, setDaysLate] = useState(10);
  const [count, setCount] = useState(1);
  const [moveLate, setMoveLate] = useState(3);
  const [termEnd, setTermEnd] = useState("");

  const rent = Number(rentText.replace(/[$,\s]/g, ""));
  const rentInput = rentText.trim() && Number.isFinite(rent) && rent > 0 ? rent : undefined;

  const result: ScenarioResult = useMemo(() => {
    switch (id) {
      case "termination":
        return earlyTermination(facts, { rent: rentInput, monthsRemaining });
      case "late":
        return latePayment(facts, { rent: rentInput, daysLate });
      case "moveout":
        return lateMoveOut(facts, { late: moveLate });
      case "returned":
        return returnedPayment(facts, { count });
      case "renewal":
        return missedRenewal(facts, { rent: rentInput, termEnd: isIsoDate(termEnd) ? termEnd : undefined });
    }
  }, [id, facts, rentInput, monthsRemaining, daysLate, moveLate, count, termEnd]);

  const needsRent = id === "termination" || id === "late" || id === "renewal";
  // Late move-out is entered in the unit the clause charges by.
  const moveUnit = facts.lateMoveOut?.rate?.per;
  const moveMax = moveUnit === "hour" ? 48 : moveUnit === "week" ? 12 : 30;
  const rentIsQuoted = facts.monthlyRent !== undefined && rentInput === facts.monthlyRent.amount;

  return (
    <div className="screen fx">
      <header className="listhead">
        <p className="eyebrow">What would it cost?</p>
        <h1 id="view-title" tabIndex={-1} className="listhead__title">Scenario Lab</h1>
      </header>
      <p className="listhead__note">
        Pick a situation and adjust the inputs. Every result is plain arithmetic on the verified clauses and the values you enter, with each number&rsquo;s source shown.
      </p>
      <div className="lab">
        <section className="panel lab__inputs" aria-label="Scenario and inputs">
          <fieldset className="choices">
            <legend className="eyebrow">Scenario</legend>
            {SCENARIOS.map((s) => {
              const ok = scenarioAvailable(facts, s.id);
              return (
                <label key={s.id} className={`choice${id === s.id ? " choice--on" : ""}${ok ? "" : " choice--off"}`}>
                  <input type="radio" name="scenario" value={s.id} checked={id === s.id} onChange={() => setId(s.id)} />
                  <span className="choice__text">
                    <span className="choice__label">{s.label}</span>
                    <span className="choice__blurb">{ok ? s.blurb : "No verified clause for this in the document"}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>

          <div className="inputs">
            <p className="eyebrow">Inputs</p>
            {needsRent ? (
              <label className="field">
                <span className="field__label">
                  Monthly rent {rentInput !== undefined ? <Basis basis={rentIsQuoted ? "quoted" : "input"} /> : null}
                </span>
                <span className="money-input">
                  <span aria-hidden="true">$</span>
                  <input inputMode="decimal" value={rentText} onChange={(e) => setRentText(e.target.value)} aria-describedby="rent-hint" />
                </span>
                <span className="field__hint" id="rent-hint">
                  {facts.monthlyRent
                    ? rentIsQuoted
                      ? `Quoted on page ${facts.monthlyRent.source.page}. Change it to test another amount.`
                      : `Your value. The document says ${money(facts.monthlyRent.amount)} (page ${facts.monthlyRent.source.page}).`
                    : "No monthly rent was verified. Enter one to calculate rent-based amounts."}
                </span>
              </label>
            ) : null}
            {id === "termination" ? (
              <label className="field">
                <span className="field__label">Months left in the term: {monthsRemaining}</span>
                <input type="range" min={0} max={24} value={monthsRemaining} onChange={(e) => setMonthsRemaining(Number(e.target.value))} />
                <span className="field__hint">Used only to show remaining rent for comparison.</span>
              </label>
            ) : null}
            {id === "late" ? (
              <label className="field">
                <span className="field__label">Days late: {daysLate}</span>
                <input type="range" min={0} max={30} value={daysLate} onChange={(e) => setDaysLate(Number(e.target.value))} />
              </label>
            ) : null}
            {id === "moveout" && facts.lateMoveOut ? (
              moveUnit ? (
                <label className="field">
                  <span className="field__label">
                    {moveUnit === "hour" ? "Hours" : moveUnit === "day" ? "Days" : "Weeks"} late: {moveLate}
                  </span>
                  <input type="range" min={0} max={moveMax} value={Math.min(moveLate, moveMax)} onChange={(e) => setMoveLate(Number(e.target.value))} />
                  <span className="field__hint">Time past the move-out deadline. The clause charges per {moveUnit}.</span>
                </label>
              ) : (
                <p className="field__hint">The clause sets a one-time charge, so there is nothing to enter.</p>
              )
            ) : null}
            {id === "returned" ? (
              <label className="field">
                <span className="field__label">Returned payments: {count}</span>
                <input type="range" min={1} max={6} value={count} onChange={(e) => setCount(Number(e.target.value))} />
              </label>
            ) : null}
            {id === "renewal" ? (
              <label className="field">
                <span className="field__label">Current term ends</span>
                <input type="date" value={termEnd} onChange={(e) => setTermEnd(e.target.value)} />
                <span className="field__hint">Used to work out the last day to give notice.</span>
              </label>
            ) : null}
          </div>
        </section>

        <section className="panel lab__result" aria-live="polite" aria-label="Result">
          {result.headline ? (
            <>
              <p className="eyebrow">{result.headline.label}</p>
              <p className="lab__big">{result.headline.text}</p>
              <p className="lab__basis">
                <Basis basis={result.headline.basis} />
                {result.headline.work ? <span className="lab__work">{result.headline.work}</span> : null}
              </p>
            </>
          ) : (
            <p className="eyebrow">{result.available ? "More information needed" : "Not available for this document"}</p>
          )}
          <p className="lab__exp">{result.explanation}</p>

          {result.lines.length ? (
            <table className="lab__lines">
              <tbody>
                {result.lines.map((l) => (
                  <tr key={l.label}>
                    <th scope="row">{l.label}</th>
                    <td className="num">{l.text}</td>
                    <td><Basis basis={l.basis} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}

          {result.notIncluded.length ? (
            <div className="lab__aside">
              <p className="acc__label">Shown for comparison, not added</p>
              {result.notIncluded.map((l) => (
                <p key={l.label} className="lab__notincl">
                  {l.label}: <strong>{l.text}</strong> <Basis basis={l.basis} /> {l.work ? <span className="lab__work">{l.work}</span> : null}
                </p>
              ))}
            </div>
          ) : null}

          {result.sources.length ? (
            <div className="lab__sources">
              <p className="eyebrow">Supporting clause{result.sources.length === 1 ? "" : "s"} <span className="eyebrow__tag eyebrow__tag--ok">Verified</span></p>
              {[...new Map(result.sources.map((s) => [s.findingId, s])).values()].map((s) => (
                <div key={s.findingId} className="lab__source">
                  <blockquote className="quote quote--small">&ldquo;{s.quote}&rdquo;</blockquote>
                  <button type="button" className="pagelink" onClick={() => ctx.openFinding(s.findingId)}>
                    <DocumentIcon size={16} /> <span>Page {s.page}</span>
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          {result.assumptions.length || result.limitations.length ? (
            <details className="acc__item lab__assume">
              <summary className="acc__sum">
                <span>Assumptions and limitations</span>
                <ChevronIcon dir="down" size={18} className="acc__chev" />
              </summary>
              <div className="acc__body">
                {result.assumptions.length ? (
                  <ul className="acc__list">{result.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
                ) : null}
                {result.limitations.length ? (
                  <ul className="acc__list acc__list--muted">{result.limitations.map((a) => <li key={a}>{a}</li>)}</ul>
                ) : null}
              </div>
            </details>
          ) : null}
        </section>
      </div>
    </div>
  );
}
