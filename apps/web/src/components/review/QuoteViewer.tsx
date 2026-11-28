"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { RISK_LABELS, type ViewFinding } from "@/lib/findings";
import type { FocusTarget } from "./PdfViewer";
import { ViewerToolbar } from "./ViewerToolbar";

interface Props {
  findings: ViewFinding[];
  pageCount: number | null;
  activeId: string | null;
  focus: FocusTarget | null;
  onSelect: (findingId: string) => void;
  /** Offer to open the user's own copy of the PDF (checked against the analyzed file's hash). */
  onAttach: (file: File) => Promise<boolean>;
  reason: "no-file" | "render-failed";
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function withMatches(text: string, q: string): React.ReactNode {
  if (q.trim().length < 2) return text;
  const parts = text.split(new RegExp(`(${escapeRe(q.trim())})`, "gi"));
  return parts.map((part, i) => (i % 2 ? <span key={i} className="sm-inline">{part}</span> : part));
}

/**
 * Verified quotation view: each page that has findings, showing only the quoted passages. Used
 * when the PDF itself is not available in this browser. Labelled so it is never mistaken for the
 * full page.
 */
export function QuoteViewer({ findings, pageCount, activeId, focus, onSelect, onAttach, reason }: Props) {
  const pages = useMemo(() => [...new Set(findings.map((f) => f.page))].sort((a, b) => a - b), [findings]);
  const [zoom, setZoom] = useState(100);
  const [query, setQuery] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const [page, setPage] = useState(pages[0] ?? 1);
  const [attachNote, setAttachNote] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pageEls = useRef(new Map<number, HTMLElement>());
  const input = useRef<HTMLInputElement>(null);

  const go = (n: number) => {
    setPage(n);
    const el = pageEls.current.get(n);
    if (el && scroller.current) scroller.current.scrollTo({ top: el.offsetTop - 12, behavior: "smooth" });
  };

  useEffect(() => {
    if (!focus) return;
    setPage(focus.page);
    const el = document.getElementById(`qv-${focus.findingId}`);
    if (el && scroller.current) scroller.current.scrollTo({ top: el.offsetTop - scroller.current.clientHeight / 3 });
  }, [focus]);

  const q = query.trim().toLowerCase();
  const matches = q.length >= 2 ? findings.filter((f) => f.quote.toLowerCase().includes(q)) : [];
  const idx = pages.indexOf(page);

  return (
    <div className="viewer">
      <ViewerToolbar
        page={idx + 1}
        pageCount={pages.length}
        pageLabel={pages.length ? `Page ${page}${pageCount ? ` of ${pageCount}` : ""}` : "No pages"}
        onPage={(i) => go(pages[Math.max(0, Math.min(pages.length - 1, i - 1))])}
        zoom={zoom}
        onZoom={setZoom}
        query={query}
        onQuery={(v) => {
          setQuery(v);
          setMatchIndex(0);
        }}
        matchCount={q.length >= 2 ? matches.length : null}
        matchIndex={matchIndex}
        onMatch={(dir) => {
          if (!matches.length) return;
          const next = (matchIndex + dir + matches.length) % matches.length;
          setMatchIndex(next);
          onSelect(matches[next].id);
        }}
      />
      <div className="viewer__notice">
        <p>
          <strong>Verified quotation view.</strong>{" "}
          {reason === "no-file"
            ? "The PDF is not open in this browser, so only the passages FinePrint verified are shown, not full pages."
            : "This PDF could not be displayed here, so only the passages FinePrint verified are shown, not full pages."}
        </p>
        {reason === "no-file" ? (
          <p>
            <button type="button" className="link" onClick={() => input.current?.click()}>
              Open your copy of the PDF
            </button>{" "}
            to see complete pages. It is checked against the analyzed file and stays in your browser.
            <input
              ref={input}
              type="file"
              accept="application/pdf,.pdf"
              className="visually-hidden"
              tabIndex={-1}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                const ok = await onAttach(file);
                setAttachNote(ok ? null : "That file is not the document that was analyzed.");
              }}
            />
          </p>
        ) : null}
        {attachNote ? <p className="viewer__warn" role="alert">{attachNote}</p> : null}
      </div>
      <div className="viewer__scroll" ref={scroller} tabIndex={0} aria-label="Verified quotations by page">
        {pages.length === 0 ? <p className="viewer__loading">No verified quotations to show.</p> : null}
        {pages.map((n) => (
          <article
            key={n}
            className="qpage"
            ref={(el) => {
              if (el) pageEls.current.set(n, el);
            }}
            style={{ fontSize: `${(zoom / 100) * 17}px` }}
            aria-label={`Page ${n}, verified quotations`}
          >
            <p className="qpage__label">Page {n}</p>
            {findings
              .filter((f) => f.page === n)
              .map((f) => (
                <div key={f.id} id={`qv-${f.id}`} className="qpage__passage">
                  <p className="qpage__type">{RISK_LABELS[f.risk_type]}</p>
                  <p className="qpage__text">
                    <button type="button" className={`hl-inline${activeId === f.id ? " hl-inline--active" : ""}`} onClick={() => onSelect(f.id)}>
                      {withMatches(f.quote, query)}
                    </button>
                  </p>
                </div>
              ))}
          </article>
        ))}
      </div>
    </div>
  );
}
