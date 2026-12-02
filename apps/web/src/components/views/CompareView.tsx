"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Change, Comparison, DiffPart } from "@/lib/compare";
import { classifyServerError, makeError, validateFile, type ScanError } from "@/lib/errors";
import { formatPageRanges } from "@/lib/findings";
import { initialProgress, reduceProgress, type ProgressState } from "@/lib/progress";
import { followScan, postScan } from "@/lib/scanClient";
import { DropZone } from "../DropZone";
import { ScanStepper } from "../ScanStepper";
import type { AnalysisContext } from "./types";

interface Props extends AnalysisContext {
  /** Scan id of the comparison document, kept in the URL so a reload reopens the comparison. */
  otherId: string | null;
  onOtherId: (id: string | null) => void;
}

const KIND_LABEL: Record<Change["kind"], string> = {
  changed: "Changed",
  flag_differs: "Different terms",
  only_base: "Not found in the new document",
  only_other: "Only in the new document",
};

function Diff({ parts, side }: { parts: DiffPart[]; side: "base" | "other" }) {
  return (
    <>
      {parts.map((p, i) =>
        p.op === "same" ? (
          <span key={i}>{p.text}</span>
        ) : p.op === "del" && side === "base" ? (
          <del key={i} className="diff-del">{p.text}</del>
        ) : p.op === "ins" && side === "other" ? (
          <ins key={i} className="diff-ins">{p.text}</ins>
        ) : null
      )}
    </>
  );
}

function SideText({ change, side }: { change: Change; side: "base" | "other" }) {
  const s = change[side];
  if (s.source === "none") return <span className="cmp__none">No matching clause found in this document&rsquo;s text.</span>;
  return (
    <span className="cmp__text">
      {change.diff ? <Diff parts={change.diff} side={side} /> : s.text}
    </span>
  );
}

export function CompareView(ctx: Props) {
  const { otherId, onOtherId } = ctx;
  const baseId = ctx.detail.scan.id;
  const [error, setError] = useState<ScanError | null>(null);
  const [running, setRunning] = useState<{ fileName: string; progress: ProgressState } | null>(null);
  const [result, setResult] = useState<Comparison | null>(null);
  /** A saved comparison (from the URL) is being fetched: show that instead of the drop zone. */
  const [loading, setLoading] = useState(false);
  const abort = useRef<AbortController | null>(null);
  /** Scan id whose comparison is on screen, so setting the URL after a new comparison does not refetch it. */
  const loadedFor = useRef<string | null>(null);

  const load = useCallback(
    async (other: string, signal?: AbortSignal) => {
      const res = await fetch(`/api/compare?base=${encodeURIComponent(baseId)}&other=${encodeURIComponent(other)}`, { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `Comparison failed (${res.status})`);
      loadedFor.current = other;
      setResult(body as Comparison);
    },
    [baseId]
  );

  useEffect(() => {
    if (!otherId || running || loadedFor.current === otherId) return;
    const c = new AbortController();
    setResult(null);
    setLoading(true);
    load(otherId, c.signal)
      .catch((e) => !c.signal.aborted && setError(classifyServerError(e instanceof Error ? e.message : String(e))))
      .finally(() => !c.signal.aborted && setLoading(false));
    return () => {
      c.abort();
      setLoading(false);
    };
  }, [otherId, load]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => abort.current?.abort(), []);

  const start = (file: File) => {
    const invalid = validateFile(file);
    if (invalid) return setError(invalid);
    setError(null);
    setResult(null);
    // Drop any saved comparison still loading from the URL, so it cannot land under this new run.
    loadedFor.current = null;
    onOtherId(null);
    abort.current?.abort();
    const c = new AbortController();
    abort.current = c;
    setRunning({ fileName: file.name, progress: initialProgress() });
    void (async () => {
      try {
        const created = await postScan(file, c.signal);
        const end = await followScan(created.scan_id, (events) => setRunning((r) => r && { ...r, progress: reduceProgress(r.progress, events) }), c.signal);
        if (end === "failed") throw new Error("The second document could not be analyzed.");
        await load(created.scan_id, c.signal);
        onOtherId(created.scan_id);
        setRunning(null);
      } catch (e) {
        if (c.signal.aborted) {
          // Superseded by a newer run: that run owns the panel. Otherwise never leave it stuck.
          if (abort.current === c) setRunning(null);
          return;
        }
        setRunning(null);
        const msg = e instanceof Error ? e.message : String(e);
        setError(msg === "network" ? makeError("network") : classifyServerError(msg));
      }
    })();
  };

  return (
    <div className="screen fx">
      <header className="listhead">
        <p className="eyebrow">What changed?</p>
        <h1 id="view-title" tabIndex={-1} className="listhead__title">Compare Contracts</h1>
      </header>
      <p className="listhead__note">
        Compare <strong>{ctx.fileName}</strong> with another version or offer. Only clauses found in both documents are shown, side by side; differences come from verified quotes.
      </p>

      {running ? (
        <section className="panel">
          <h2 className="panel__title">Analyzing {running.fileName}</h2>
          <ScanStepper progress={running.progress} />
        </section>
      ) : loading ? (
        <section className="panel" aria-live="polite">
          <p className="muted">Loading the comparison&hellip;</p>
        </section>
      ) : !result ? (
        <DropZone
          onFile={start}
          error={error}
          inputId="compare-input"
          title="Drop the second PDF to compare"
          hint="It is analyzed the same way as the first document, then compared clause by clause."
        />
      ) : null}

      {result && !running ? (
        <>
          <div className="panel cmp__docs">
            <p><span className="eyebrow">Current</span> {result.base.name} <span className="muted">· {result.base.findings} verified findings</span></p>
            <p><span className="eyebrow">Compared with</span> {result.other.name} <span className="muted">· {result.other.findings} verified findings</span></p>
            <button type="button" className="link" onClick={() => { loadedFor.current = null; setResult(null); onOtherId(null); }}>
              Compare a different document
            </button>
          </div>
          <section className="panel" aria-labelledby="cmp-sum">
            <h2 id="cmp-sum" className="panel__title">Summary</h2>
            <ul className="cmp__summary">
              {result.summary.map((s) => <li key={s}>{s}</li>)}
            </ul>
            {result.unchanged ? <p className="muted">{result.unchanged} verified clause{result.unchanged === 1 ? " is" : "s are"} the same in both.</p> : null}
            {result.base.unreadablePages.length || result.other.unreadablePages.length ? (
              <p className="notice notice--warn">
                Some pages could not be read
                {result.base.unreadablePages.length ? ` (${result.base.name}: ${formatPageRanges(result.base.unreadablePages)})` : ""}
                {result.other.unreadablePages.length ? ` (${result.other.name}: ${formatPageRanges(result.other.unreadablePages)})` : ""}
                ; clauses there could not be compared.
              </p>
            ) : null}
          </section>
          {result.changes.length ? (
            <section className="panel" aria-labelledby="cmp-list">
              <h2 id="cmp-list" className="panel__title">Differences</h2>
              <div className="cmp__head" aria-hidden="true">
                <span />
                <span>{result.base.name}</span>
                <span>{result.other.name}</span>
              </div>
              <ol className="cmp__list">
                {result.changes.map((c) => (
                  <li key={c.id} className="cmp__item">
                    <details>
                      <summary className="cmp__sum">
                        <span className="cmp__label">
                          <span className="eyebrow">{c.category}</span>
                          <span className="cmp__title">{c.title}</span>
                          <span className={`cmp__kind cmp__kind--${c.kind}`}>{KIND_LABEL[c.kind]}</span>
                        </span>
                        <span className="cmp__col"><span className="visually-hidden">{result.base.name}: </span><SideText change={c} side="base" /></span>
                        <span className="cmp__col"><span className="visually-hidden">{result.other.name}: </span><SideText change={c} side="other" /></span>
                      </summary>
                      <div className="cmp__detail">
                        <p>{c.summary}</p>
                        <div className="cmp__quotes">
                          {(["base", "other"] as const).map((side) => {
                            const s = c[side];
                            const name = side === "base" ? result.base.name : result.other.name;
                            return (
                              <div key={side}>
                                <p className="acc__label">
                                  {name} {s.page ? `· page ${s.page}` : ""}{" "}
                                  {s.source === "finding" ? <span className="eyebrow__tag eyebrow__tag--ok">Verified quote</span> : s.source === "text" ? <span className="eyebrow__tag">Matched sentence in the document</span> : null}
                                </p>
                                {s.text ? <blockquote className="quote quote--small">&ldquo;{s.text}&rdquo;</blockquote> : <p className="muted">Not found.</p>}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </details>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
