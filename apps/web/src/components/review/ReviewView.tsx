"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { RISK_LABELS, SEVERITY_LABELS, SEVERITY_ORDER, type ViewFinding } from "@/lib/findings";
import { SeverityIcon } from "../Icons";
import { SearchIcon } from "../NavIcons";
import { QuoteCard } from "../QuoteCard";
import type { AnalysisContext } from "../views/types";
import { ImpactActions } from "./ImpactActions";
import { PdfViewer, type FocusTarget } from "./PdfViewer";
import { QuoteViewer } from "./QuoteViewer";

interface Props extends AnalysisContext {
  selectedId: string | null;
  onSelectedChange: (id: string) => void;
}

/**
 * Contract Review: the original document with every verified quote highlighted, the list of
 * findings, and the selected finding with its quote, impact and next steps.
 */
export function ReviewView(ctx: Props) {
  const { findings, selectedId, onSelectedChange, fileUrl } = ctx;
  const selected = findings.find((f) => f.id === selectedId) ?? findings[0] ?? null;
  const nonce = useRef(1);
  const [focus, setFocus] = useState<FocusTarget | null>(selected ? { findingId: selected.id, page: selected.page, nonce: 1 } : null);
  const [unlocated, setUnlocated] = useState<Set<string>>(new Set());
  const [pdfFailed, setPdfFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [severity, setSeverity] = useState("all");

  /** Select a finding; scroll the document to its quote unless the click came from the document. */
  const select = useCallback(
    (id: string, scroll = true) => {
      const f = findings.find((x) => x.id === id);
      if (!f) return;
      onSelectedChange(id);
      if (scroll) setFocus({ findingId: id, page: f.page, nonce: ++nonce.current });
    },
    [findings, onSelectedChange]
  );
  const showPage = useCallback((f: ViewFinding) => setFocus({ findingId: f.id, page: f.page, nonce: ++nonce.current }), []);
  const onPdfError = useCallback(() => setPdfFailed(true), []);

  const byPage = useMemo(
    () => [...findings].sort((a, b) => a.page - b.page || SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)),
    [findings]
  );
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = severity === "all" ? byPage : byPage.filter((f) => f.severity === severity);
    if (!q) return filtered;
    return filtered.filter((f) => `${RISK_LABELS[f.risk_type]} ${f.plain_english} ${f.quote}`.toLowerCase().includes(q));
  }, [byPage, query, severity]);

  return (
    <div className="screen fx">
      <header className="listhead">
        <p className="eyebrow">Verify any claim</p>
        <h1 id="view-title" tabIndex={-1} className="listhead__title">
          Contract Review
        </h1>
      </header>
      <div className="docmap">
        <section className="panel docmap__viewer" aria-labelledby="doc-title">
          <h2 id="doc-title" className="docmap__pagetitle">
            {fileUrl && !pdfFailed ? "Original document" : "Verified quotations"}
          </h2>
          {fileUrl && !pdfFailed ? (
            <PdfViewer
              fileUrl={fileUrl}
              findings={findings}
              activeId={selected?.id ?? null}
              focus={focus}
              onSelect={(id) => select(id, false)}
              onUnlocated={setUnlocated}
              onError={onPdfError}
              ocrPages={ctx.detail.ocr_pages}
              ocrRedactions={ctx.detail.ocr_redactions}
            />
          ) : (
            <QuoteViewer
              findings={findings}
              pageCount={ctx.pageCount}
              activeId={selected?.id ?? null}
              focus={focus}
              onSelect={(id) => select(id, false)}
              onAttach={async (file) => {
                const ok = await ctx.attachFile(file);
                if (ok) setPdfFailed(false);
                return ok;
              }}
              reason={fileUrl ? "render-failed" : "no-file"}
            />
          )}
        </section>

        <section className="panel docmap__list" aria-labelledby="map-list-title">
          <h2 id="map-list-title" className="panel__title">
            Findings ({findings.length})
          </h2>
          <label className="search">
            <SearchIcon size={16} />
            <span className="visually-hidden">Search clauses</span>
            <input type="search" placeholder="Search clauses…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className="finding-filter" aria-label="Filter findings by severity">
            {["all", ...SEVERITY_ORDER].map((s) => (
              <button key={s} type="button" aria-pressed={severity === s} onClick={() => setSeverity(s)}>
                {s === "all" ? "All" : SEVERITY_LABELS[s as keyof typeof SEVERITY_LABELS]} ({s === "all" ? findings.length : findings.filter((f) => f.severity === s).length})
              </button>
            ))}
          </div>
          {findings.length === 0 ? (
            <p className="docmap__none">No verified findings. FinePrint may have missed clauses: read the agreement yourself.</p>
          ) : shown.length === 0 ? (
            <p className="docmap__none">No clauses match{query ? <> &ldquo;{query}&rdquo;</> : " this filter"}.</p>
          ) : (
            <ol className="docmap__items">
              {shown.map((f) => (
                <li key={f.id}>
                  <button
                    type="button"
                    className="docmap__item"
                    aria-current={selected?.id === f.id ? "true" : undefined}
                    onClick={() => select(f.id)}
                  >
                    <span>
                      <span className="finding-row-title">
                        <strong>{RISK_LABELS[f.risk_type]}</strong>
                        <span className={`badge badge--${f.severity}`}>{SEVERITY_LABELS[f.severity]}</span>
                      </span>
                      <span className="finding-row-explanation">{f.plain_english}</span>
                    </span>
                    <span className="docmap__pg">Page {f.page} →</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>

        <aside className="docmap__side" aria-label="Selected finding">
          {selected ? (
            <>
              <section className="panel">
                <p className="eyebrow">Selected finding</p>
                <div className="docmap__selhead">
                  <h2 className="panel__title">{RISK_LABELS[selected.risk_type]}</h2>
                  <span className={`badge badge--${selected.severity}`}>
                    <SeverityIcon severity={selected.severity} />
                    <span>{SEVERITY_LABELS[selected.severity]}</span>
                  </span>
                </div>
                <p className="docmap__label">
                  Explanation <span className="srctag">AI-generated</span>
                </p>
                <p className="docmap__plain">{selected.plain_english}</p>
                {selected.values.length > 0 ? (
                  <ul className="values" aria-label="Amounts and dates in this clause">
                    {selected.values.map((v, i) => (
                      <li key={`${v.text}-${i}`} className="value">
                        {v.text}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>
              <QuoteCard
                key={selected.id}
                finding={selected}
                heading="Key quote"
                tag={<span className="srctag srctag--ok">Verified</span>}
                onOpen={() => showPage(selected)}
              />
              {selected && fileUrl && !pdfFailed && unlocated.has(selected.id) ? (
                <p className="docmap__note">
                  {ctx.detail.ocr_pages?.includes(selected.page)
                    ? `Page ${selected.page} was read with OCR (text recognition), so this quote cannot be highlighted on the page. It matches the recognized text; check it against page ${selected.page} yourself.`
                    : `This quote matches the extracted text of page ${selected.page}, but its exact position on the rendered page could not be determined, so it is not highlighted there.`}
                </p>
              ) : null}
              <ImpactActions findings={findings} finding={selected} facts={ctx.facts} goto={ctx.goto} />
            </>
          ) : (
            <section className="panel">
              <p className="docmap__none">Pick a clause to see it here.</p>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
