import type { ScanDetail } from "@fineprint/shared";
import type { DeadlineItem } from "@/lib/deadlines";
import { buildStatement, FREQUENCY_LABEL } from "@/lib/finances";
import { RISK_LABELS, SEVERITY_LABELS, formatPageRanges, summarySentence, type ViewFinding } from "@/lib/findings";
import { AI_DISCLAIMER } from "./app/nav";
import { Logo } from "./Logo";

/** Plain report that only appears when printing ("Download PDF report"). */
export function PrintReport({
  detail,
  findings,
  deadlines,
  unreadable,
  pageCount,
}: {
  detail: ScanDetail;
  findings: ViewFinding[];
  deadlines: DeadlineItem[];
  unreadable: number[];
  pageCount: number | null;
}) {
  const statement = buildStatement(findings).filter((s) => s.rows.length);
  return (
    <section className="printonly" aria-hidden="true">
      <p className="print__brand">
        <Logo size={24} />
        FinePrint · Contract Intelligence
      </p>
      <h1>{detail.document.original_filename}</h1>
      <p>
        <strong>{summarySentence(findings)}</strong>. AI-assisted analysis of {pageCount ?? "the"} page{pageCount === 1 ? "" : "s"}, {new Date(detail.scan.created_at).toLocaleDateString()}.
      </p>
      {unreadable.length > 0 ? (
        <p>
          <strong>Not checked:</strong> page{unreadable.length === 1 ? "" : "s"} {formatPageRanges(unreadable)} could not be read.
        </p>
      ) : null}
      <h2>Findings</h2>
      <ol>
        {findings.map((f) => (
          <li key={f.id}>
            <p>
              <strong>{RISK_LABELS[f.risk_type]}</strong> · {SEVERITY_LABELS[f.severity]} · page {f.page}
            </p>
            <p>Explanation (AI-generated): {f.plain_english}</p>
            <blockquote>Verified quote: &ldquo;{f.quote}&rdquo;</blockquote>
          </li>
        ))}
      </ol>
      {statement.length ? (
        <>
          <h2>Amounts</h2>
          <table>
            <tbody>
              {statement.flatMap((s) =>
                s.rows.map((r) => (
                  <tr key={r.key}>
                    <td>{s.title}</td>
                    <td>{r.label}</td>
                    <td>{FREQUENCY_LABEL[r.frequency]}</td>
                    <td>
                      {r.basis === "not_stated" ? "Amount not stated" : `${r.amountText} (${r.basis === "calculated" ? `calculated: ${r.work}` : "quoted"})`}
                    </td>
                    <td>p. {r.page}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </>
      ) : null}
      {deadlines.length > 0 ? (
        <>
          <h2>Deadlines</h2>
          <ul>
            {deadlines.map((d) => (
              <li key={d.key}>
                {d.action} (page {d.page})
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h2>About this analysis</h2>
      <p>
        Quotes were checked word for word against the text of their pages before being shown. Explanations were written by a
        language model and reviewed by a second model pass; calculations are plain arithmetic on quoted numbers. FinePrint can
        miss clauses: a finished analysis does not mean every risk was found. Model: {detail.scan.model}; prompt version{" "}
        {detail.scan.prompt_version}.
      </p>
      <p className="print__disclaimer">{AI_DISCLAIMER}</p>
    </section>
  );
}
