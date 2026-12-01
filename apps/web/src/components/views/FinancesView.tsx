"use client";

import { useMemo } from "react";
import { FREQUENCY_LABEL, buildStatement } from "@/lib/finances";
import { Basis } from "../ui/bits";
import type { AnalysisContext } from "./types";

/** A plain financial statement of every amount in the verified quotes. */
export function FinancesView(ctx: AnalysisContext) {
  const sections = useMemo(() => buildStatement(ctx.findings), [ctx.findings]);
  const filled = sections.filter((s) => s.rows.length);
  return (
    <div className="screen fx">
      <header className="listhead">
        <p className="eyebrow">From your quotes</p>
        <h1 id="view-title" tabIndex={-1} className="listhead__title">Finances</h1>
      </header>
      <p className="listhead__note">
        Every amount and rate quoted in the verified clauses, grouped by when and why it is owed.
        Totals appear only where adding them up is sound.
      </p>
      <p className="legend">
        <Basis basis="quoted" /> appears in a verified quote <span aria-hidden="true">·</span>{" "}
        <Basis basis="calculated" /> worked out from quoted numbers <span aria-hidden="true">·</span>{" "}
        <Basis basis="not_stated" /> the clause gives no amount
      </p>
      {filled.length === 0 ? (
        <section className="panel">
          <p className="docmap__none">No amounts or rates appear in the verified clauses. Costs may still apply; check the payment sections of the agreement.</p>
        </section>
      ) : null}
      {filled.map((s) => (
        <section key={s.category} className="panel ledger" aria-labelledby={`fin-${s.category}`}>
          <div className="ledger__head">
            <h2 id={`fin-${s.category}`} className="panel__title">{s.title}</h2>
            <p className="ledger__note">{s.note}</p>
          </div>
          <table className="ledger__table">
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Schedule</th>
                <th scope="col" className="num">Amount</th>
                <th scope="col">Source</th>
              </tr>
            </thead>
            <tbody>
              {s.rows.map((r) => (
                <tr key={r.key}>
                  <td>
                    <details className="ledger__row">
                      <summary>{r.label}</summary>
                      <div className="ledger__detail">
                        <blockquote className="quote quote--small">&ldquo;{r.sentence}&rdquo;</blockquote>
                        {r.work ? <p className="ledger__work">Calculation: {r.work}</p> : null}
                      </div>
                    </details>
                  </td>
                  <td className="muted">{FREQUENCY_LABEL[r.frequency]}</td>
                  <td className="num">
                    {r.basis === "not_stated" ? <span className="muted">—</span> : <span className="amount">{r.amountText}</span>} <Basis basis={r.basis} />
                  </td>
                  <td>
                    <button type="button" className="link" onClick={() => ctx.openFinding(r.findingId)}>
                      Page {r.page}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            {s.total || s.noTotal ? (
              <tfoot>
                <tr>
                  <th scope="row" colSpan={2}>{s.total ? "Total" : ""}</th>
                  <td className="num" colSpan={2}>
                    {s.total ? (
                      <>
                        <span className="amount amount--total">{s.total.text}</span> <Basis basis={s.total.basis} />
                        <span className="ledger__work">{s.total.work}</span>
                      </>
                    ) : (
                      <span className="ledger__nototal">{s.noTotal}</span>
                    )}
                  </td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </section>
      ))}
      <p className="footnote">
        Amounts come only from quotes FinePrint verified. Other charges may appear in clauses it did not flag. Values you enter in Scenario Lab are never shown here.
      </p>
    </div>
  );
}
