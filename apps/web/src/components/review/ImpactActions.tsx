"use client";

import { useMemo } from "react";
import type { ViewFinding } from "@/lib/findings";
import { guidanceFor } from "@/lib/guidance";
import type { ContractFacts } from "@/lib/scenarios";
import type { ViewId } from "../app/nav";
import { Basis } from "../ui/bits";
import { ChevronIcon } from "../ui/icons";

interface Props {
  findings: ViewFinding[];
  finding: ViewFinding;
  facts: ContractFacts;
  goto: (view: ViewId) => void;
}

const LINK_LABEL: Record<"scenario" | "timeline" | "finances", { view: ViewId; text: string }> = {
  scenario: { view: "scenarios", text: "Model this in Scenario Lab" },
  timeline: { view: "timeline", text: "See the dates in Timeline" },
  finances: { view: "finances", text: "See all amounts in Finances" },
};

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="acc__group">
      <p className="acc__label">{title}</p>
      <ul className="acc__list">
        {items.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </div>
  );
}

/** Potential Impact and Suggested Actions for one finding, both collapsed until opened. */
export function ImpactActions({ findings, finding: f, facts, goto }: Props) {
  const g = useMemo(() => guidanceFor(f, findings, facts), [f, findings, facts]);
  return (
    <section className="panel acc" key={f.id} aria-label="Impact and next steps">
      <details className="acc__item">
        <summary className="acc__sum">
          <span>Potential Impact</span>
          <ChevronIcon dir="down" size={18} className="acc__chev" />
        </summary>
        <div className="acc__body">
          <div className="acc__group">
            <p className="acc__label">Financial consequences</p>
            <ul className="acc__list">
              {g.financial.map((it) => (
                <li key={it.text}>
                  {it.text} {it.basis ? <Basis basis={it.basis} /> : null}
                  {it.work ? <span className="acc__work">{it.work}</span> : null}
                </li>
              ))}
            </ul>
          </div>
          <List title="Obligations" items={g.obligations} />
          <List title="Potential risks" items={g.risks} />
          <List title="Assumptions and uncertainties" items={g.uncertainties} />
          <p className="acc__foot">Prepared by rules from the verified quote. Not legal advice.</p>
        </div>
      </details>
      <details className="acc__item">
        <summary className="acc__sum">
          <span>Suggested Actions</span>
          <ChevronIcon dir="down" size={18} className="acc__chev" />
        </summary>
        <div className="acc__body">
          <List title="Questions to ask before signing" items={g.questions} />
          <List title="Information to clarify" items={g.clarify} />
          <List title="Next steps" items={g.next} />
          {g.links.length ? (
            <div className="acc__links">
              {[...new Set(g.links)].map((l) => (
                <button key={l} type="button" className="link-btn" onClick={() => goto(LINK_LABEL[l].view)}>
                  {LINK_LABEL[l].text} →
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </details>
    </section>
  );
}
