"use client";

import { MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AboutAnalysisDialog } from "@/components/app/AboutAnalysis";
import { LEGACY_VIEWS, isViewId, type ViewId } from "@/components/app/nav";
import { AppShell } from "@/components/AppShell";
import { Disclaimer } from "@/components/Disclaimer";
import { ErrorNotice } from "@/components/ErrorNotice";
import { Landing } from "@/components/landing/Landing";
import { ResultsApp } from "@/components/ResultsApp";
import { ScanScreen, stagesDone } from "@/components/ScanScreen";
import { TopBar } from "@/components/TopBar";
import type { AnalysisContext } from "@/components/views/types";
import { sampleFile, useScan } from "@/hooks/useScan";
import { makeError } from "@/lib/errors";
import { deadlinesFor, docNoun, toViewFindings } from "@/lib/findings";
import { rememberAnalysis } from "@/lib/lastAnalysis";
import { ANALYSIS_STAGES } from "@/lib/progress";
import { factsFrom } from "@/lib/scenarios";

const fade = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  transition: { duration: 0.25 },
};

interface UrlState {
  scan: string | null;
  view: ViewId;
  finding: string | null;
  other: string | null;
}

function readUrl(): UrlState {
  const p = new URLSearchParams(window.location.search);
  const raw = p.get("view");
  const view = isViewId(raw) ? raw : raw && LEGACY_VIEWS[raw] ? LEGACY_VIEWS[raw] : "overview";
  return { scan: p.get("scan"), view, finding: p.get("finding"), other: p.get("with") };
}

function writeUrl(s: UrlState) {
  const p = new URLSearchParams();
  if (s.scan) {
    p.set("scan", s.scan);
    if (s.view !== "overview") p.set("view", s.view);
    if (s.view === "review" && s.finding) p.set("finding", s.finding);
    if (s.view === "compare" && s.other) p.set("with", s.other);
  }
  const next = `${window.location.pathname}${p.size ? `?${p}` : ""}`;
  if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, "", next);
}

export default function HomePage() {
  const scan = useScan();
  const [view, setView] = useState<ViewId>("overview");
  const [selected, setSelected] = useState<string | null>(null);
  const [other, setOther] = useState<string | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleError, setSampleError] = useState(false);
  const booted = useRef(false);
  /** Set after the URL has been read, so the first URL write sees the reopened scan id. */
  const [urlReady, setUrlReady] = useState(false);

  // Reopen an analysis from the URL (?scan=…&view=…), so a reload or a shared link lands on the same page.
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    const u = readUrl();
    if (u.scan) {
      setView(u.view);
      setSelected(u.finding);
      setOther(u.other);
      scan.open(u.scan);
    }
    setUrlReady(true);
  }, [scan]);

  useEffect(() => {
    if (!urlReady) return;
    writeUrl({ scan: scan.scanId, view, finding: selected, other });
  }, [urlReady, scan.scanId, view, selected, other]);

  const detail = scan.phase === "done" ? scan.detail : null;
  const findings = useMemo(() => (detail ? toViewFindings(detail.findings) : []), [detail]);
  const deadlines = useMemo(() => deadlinesFor(findings), [findings]);
  const facts = useMemo(() => factsFrom(findings), [findings]);

  // Remember the open analysis (after the URL effect above has written it) so the Inbox can link back.
  useEffect(() => {
    if (!urlReady || !detail || !scan.scanId) return;
    rememberAnalysis({ href: `${window.location.pathname}${window.location.search}`, name: detail.document.original_filename });
  }, [urlReady, detail, scan.scanId, view, selected, other]);

  const goto = useCallback((v: ViewId) => setView(v), []);
  const openFinding = useCallback((id: string) => {
    setSelected(id);
    setView("review");
  }, []);
  const openAbout = useCallback(() => setAboutOpen(true), []);
  const startNew = useCallback(() => {
    scan.reset();
    setView("overview");
    setSelected(null);
    setOther(null);
    writeUrl({ scan: null, view: "overview", finding: null, other: null });
    rememberAnalysis(null);
  }, [scan]);

  async function loadSample() {
    if (sampleBusy) return;
    setSampleError(false);
    setSampleBusy(true);
    try {
      scan.start(await sampleFile());
      setView("overview");
    } catch {
      setSampleError(true);
    } finally {
      setSampleBusy(false);
    }
  }

  const ctx: AnalysisContext | null = detail
    ? {
        detail,
        findings,
        deadlines,
        facts,
        fileName: detail.document.original_filename,
        noun: docNoun(detail.document.original_filename),
        pageCount: detail.page_count ?? scan.progress.pageCount ?? null,
        unreadable: detail.unreadable_pages ?? [],
        fileUrl: scan.fileUrl,
        attachFile: scan.attachFile,
        openFinding,
        goto,
        onAbout: openAbout,
      }
    : null;

  let screen: React.ReactNode;

  if (ctx) {
    screen = (
      <motion.div key="results" {...fade}>
        <ResultsApp
          ctx={ctx}
          view={view}
          selected={selected}
          onSelected={setSelected}
          other={other}
          onOther={setOther}
          onReset={startNew}
        />
      </motion.div>
    );
  } else if (scan.phase === "running") {
    const done = stagesDone(scan.progress);
    const total = ANALYSIS_STAGES.length;
    screen = (
      <motion.div key="running" {...fade}>
        <AppShell theme="ice" backdrop="ice">
          <TopBar
            title="Scanning your document"
            file={scan.fileName ? { name: scan.fileName, sub: "Scanning…" } : null}
            ring={{
              percent: Math.round((done / total) * 100),
              caption: "Scanning…",
              spinning: true,
              center: `${done}/${total}`,
              label: `${done} of ${total} steps complete`,
            }}
          />
          <Disclaimer onAbout={openAbout} />
          <main id="main" className="view" tabIndex={-1}>
            <ScanScreen progress={scan.progress} fileName={scan.fileName} startedAt={scan.startedAt} />
          </main>
        </AppShell>
      </motion.div>
    );
  } else if (scan.phase === "error" && scan.scanId) {
    // The analysis exists on the server but did not finish (or could not be reopened).
    screen = (
      <motion.div key="failed" {...fade}>
        <AppShell theme="ice" backdrop="ice">
          <TopBar title="Scan stopped" file={scan.fileName ? { name: scan.fileName, sub: "Not finished" } : null} />
          <main id="main" className="view" tabIndex={-1}>
            <div className="scanfail">
              <h1 className="scanscreen__title">The scan did not finish</h1>
              {scan.error ? <ErrorNotice error={scan.error} onResume={scan.canRetry ? scan.retry : undefined} /> : null}
              <p>
                <button type="button" className="btn btn--primary" onClick={startNew}>
                  Scan another document
                </button>
              </p>
            </div>
          </main>
        </AppShell>
      </motion.div>
    );
  } else {
    screen = (
      <motion.div key="landing" {...fade}>
        <Landing
          onFile={(f) => {
            scan.start(f);
            setView("overview");
          }}
          onSample={loadSample}
          sampleBusy={sampleBusy}
          error={scan.error ?? (sampleError ? makeError("network", "We couldn't load the sample lease.") : null)}
          onAbout={openAbout}
        />
      </motion.div>
    );
  }

  return (
    // reducedMotion="user": transforms and layout animations are skipped for
    // people who prefer reduced motion; opacity fades still run.
    <MotionConfig reducedMotion="user">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {screen}
      <div className="fx">
        <AboutAnalysisDialog open={aboutOpen} onClose={() => setAboutOpen(false)} detail={detail} cacheHit={scan.cacheHit} />
      </div>
    </MotionConfig>
  );
}
