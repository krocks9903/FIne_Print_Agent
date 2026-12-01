"use client";

import { useEffect, useRef } from "react";
import { buildSummaryText } from "@/lib/findings";
import { AiLabel } from "./app/AboutAnalysis";
import type { ViewId } from "./app/nav";
import { AppShell } from "./AppShell";
import { CopyButton } from "./CopyButton";
import { Disclaimer } from "./Disclaimer";
import { DownloadReportButton } from "./DownloadReportButton";
import { RefreshIcon } from "./NavIcons";
import { PrintReport } from "./PrintReport";
import { ReviewView } from "./review/ReviewView";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { CompareView } from "./views/CompareView";
import { FinancesView } from "./views/FinancesView";
import { OverviewView } from "./views/OverviewView";
import { ScenarioLabView } from "./views/ScenarioLabView";
import { TimelineView } from "./views/TimelineView";
import type { AnalysisContext } from "./views/types";

interface Props {
  ctx: AnalysisContext;
  view: ViewId;
  /** Finding open in Contract Review. */
  selected: string | null;
  onSelected: (id: string) => void;
  /** Scan id of the document in Compare Contracts. */
  other: string | null;
  onOther: (id: string | null) => void;
  onReset: () => void;
}

/** Everything after a finished scan: sidebar, top bar and the six pages. */
export function ResultsApp({ ctx, view, selected, onSelected, other, onOther, onReset }: Props) {
  const { detail, findings, deadlines, fileName, noun, pageCount, unreadable } = ctx;
  const mounted = useRef(false);

  // Move focus to the new page's heading after navigation (not on first render).
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    document.getElementById("view-title")?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [view]);

  const Noun = noun === "lease" ? "Lease" : "Contract";

  return (
    <AppShell theme="dark" backdrop="dusk" sidebar={<Sidebar view={view} onView={ctx.goto} />}>
      <TopBar
        title={`${Noun} analysis`}
        file={{
          name: fileName,
          sub: pageCount ? `${pageCount} page${pageCount === 1 ? "" : "s"}` : `${findings.length} finding${findings.length === 1 ? "" : "s"}`,
        }}
        ring={{ percent: 100, caption: "Analysis complete" }}
        note={<AiLabel onOpen={ctx.onAbout} />}
        actions={
          <>
            <a className="btn btn--secondary btn--sm" href="/mailbox">
              Inbox
            </a>
            <button type="button" className="btn btn--secondary btn--sm" onClick={onReset}>
              <RefreshIcon size={16} /> Scan Another
            </button>
            <CopyButton getText={() => buildSummaryText(detail)} />
            <DownloadReportButton scanId={detail.scan.id} fileName={fileName} />
          </>
        }
      />
      <Disclaimer onAbout={ctx.onAbout} />
      <main id="main" className="view">
        {view === "overview" && <OverviewView {...ctx} />}
        {view === "review" && <ReviewView {...ctx} selectedId={selected} onSelectedChange={onSelected} />}
        {view === "finances" && <FinancesView {...ctx} />}
        {view === "timeline" && <TimelineView {...ctx} />}
        {view === "scenarios" && <ScenarioLabView {...ctx} />}
        {view === "compare" && <CompareView {...ctx} otherId={other} onOtherId={onOther} />}
      </main>
      <PrintReport detail={detail} findings={findings} deadlines={deadlines} unreadable={unreadable} pageCount={pageCount} />
    </AppShell>
  );
}
