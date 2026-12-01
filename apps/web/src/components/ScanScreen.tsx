"use client";

import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { RISK_TYPES } from "@fineprint/shared";
import { RISK_LABELS, RISK_PLAIN, formatPageRanges } from "@/lib/findings";
import { ANALYSIS_STAGES, formatElapsed, type ProgressState } from "@/lib/progress";
import { DocIcon, InfoIcon } from "./Icons";
import { ProgressRing } from "./ProgressRing";
import { ScanStepper } from "./ScanStepper";

interface Props {
  progress: ProgressState;
  fileName: string | null;
  startedAt: number | null;
}

/** Share of the four stages that have finished: a count of real stage events, not an estimate. */
export function stagesDone(progress: ProgressState): number {
  return ANALYSIS_STAGES.filter((s) => progress.stages[s.id].status === "done").length;
}

/** Light "scanning" screen: ring around a document, live stage list, and what we look for. */
export function ScanScreen({ progress, fileName, startedAt }: Props) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (progress.done || progress.failed) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [progress.done, progress.failed]);

  const done = stagesDone(progress);
  const pct = Math.round((done / ANALYSIS_STAGES.length) * 100);
  const v = progress.verified;

  return (
    <div className="scanscreen">
      <section className="scanscreen__main" aria-labelledby="scan-title">
        <ProgressRing percent={pct} size={168} stroke={6} spinning label={`${done} of ${ANALYSIS_STAGES.length} steps complete`}>
          <span className="scanscreen__doc">
            <DocIcon size={44} />
          </span>
        </ProgressRing>
        <h1 id="scan-title" className="scanscreen__title">
          Reading your document…
        </h1>
        <p className="scanscreen__sub">
          {fileName ? <strong className="scanscreen__file">{fileName}</strong> : null}
          {progress.pageCount || startedAt ? (
            <span className="scanscreen__meta">
              {[
                progress.pageCount ? `${progress.pageCount} page${progress.pageCount === 1 ? "" : "s"}` : null,
                startedAt ? `${formatElapsed(now - startedAt)} elapsed` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          ) : null}
          We&rsquo;re reading every page, looking for fees and deadlines, and
          throwing out anything we can&rsquo;t quote.
        </p>
        <ScanStepper progress={progress} />
        {v && !progress.done ? (
          <p className="scanscreen__verified">
            {v.kept} quotation{v.kept === 1 ? "" : "s"} verified against the document
            {v.pages.length ? ` (page${v.pages.length === 1 ? "" : "s"} ${formatPageRanges(v.pages)})` : ""}.
            Explanations are still being reviewed; results appear when that finishes.
          </p>
        ) : null}
      </section>

      <motion.aside
        className="panel panel--frost lookingfor"
        aria-labelledby="looking-title"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, delay: 0.1 }}
      >
        <h2 id="looking-title" className="lookingfor__title">
          What we&rsquo;re looking for
        </h2>
        <ul className="lookingfor__list">
          {RISK_TYPES.map((t) => (
            <li key={t} className="lookingfor__item">
              <span className="lookingfor__label">{RISK_LABELS[t]}</span>
              <span className="lookingfor__desc">{RISK_PLAIN[t]}</span>
            </li>
          ))}
        </ul>
        <p className="lookingfor__tip">
          <InfoIcon size={18} />
          Long agreements can take a few minutes. You can leave this tab open; each step updates as it finishes.
        </p>
      </motion.aside>
    </div>
  );
}
