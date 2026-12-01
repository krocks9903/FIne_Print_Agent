"use client";

import { useEffect, useRef } from "react";
import type { ScanDetail } from "@fineprint/shared";
import { CHECKED_FOR, formatPageRanges } from "@/lib/findings";
import { CloseIcon } from "../ui/icons";
import { AI_DISCLAIMER } from "./nav";

interface Props {
  open: boolean;
  onClose: () => void;
  /** When an analysis is open, its facts (model, prompt version, pages) are listed. */
  detail?: ScanDetail | null;
  cacheHit?: boolean;
}

/** How the analysis works and where its limits are. Opened from the AI label, Help, or the menu. */
export function AboutAnalysisDialog({ open, onClose, detail, cacheHit }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const unreadable = detail?.unreadable_pages ?? [];
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="about-title" onClose={onClose} onCancel={onClose}>
      <div className="dialog__head">
        <h2 id="about-title" className="dialog__title">About this analysis</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <CloseIcon size={18} />
        </button>
      </div>
      <div className="dialog__body">
        <AboutContent detail={detail} cacheHit={cacheHit} unreadable={unreadable} />
      </div>
    </dialog>
  );
}

export function AboutContent({ detail, cacheHit, unreadable = [] }: { detail?: ScanDetail | null; cacheHit?: boolean; unreadable?: number[] }) {
  return (
    <>
      <h3 className="about__h">How FinePrint works</h3>
      <ol className="about__steps">
        <li>
          <strong>Reading.</strong> The PDF&rsquo;s text is extracted page by page. Pages whose text
          cannot be decoded, and scanned pages, are read with OCR (text recognition run by FinePrint
          itself; the page image is not sent to any other service). Pages OCR cannot read either are
          skipped and listed.
        </li>
        <li>
          <strong>Identifying.</strong> A language model searches the document for clauses that can
          cost money ({CHECKED_FOR}) and proposes each one with a quote and a page.
        </li>
        <li>
          <strong>Verifying.</strong> Every quote is checked word for word against the text of its
          page. Quotes that cannot be found are set aside and never shown.
        </li>
        <li>
          <strong>Explaining.</strong> A second model review checks each plain-language explanation
          against its quote and orders findings by potential cost. Rules stop it from adding
          amounts the quote does not contain.
        </li>
      </ol>
      <h3 className="about__h">What is verified and what is not</h3>
      <dl className="about__dl">
        <div>
          <dt>Source quotations</dt>
          <dd>Verified: copied from your document and matched against the page text.</dd>
        </div>
        <div>
          <dt>Explanations</dt>
          <dd>AI-generated: they may be incomplete or wrong. Read the quote.</dd>
        </div>
        <div>
          <dt>Calculations</dt>
          <dd>Done by plain arithmetic in FinePrint, from quoted numbers and any values you enter.</dd>
        </div>
      </dl>
      <h3 className="about__h">Limits</h3>
      <ul className="about__list">
        <li>FinePrint can miss clauses. A finished analysis does not mean every risk was found.</li>
        <li>It does not judge whether a clause is enforceable, and it is not legal advice.</li>
        <li>There are no confidence scores or safety ratings, on purpose.</li>
      </ul>
      {detail ? (
        <>
          <h3 className="about__h">This analysis</h3>
          <dl className="about__facts">
            <div><dt>Document</dt><dd>{detail.document.original_filename}</dd></div>
            <div><dt>Pages read</dt><dd>{detail.page_count ?? detail.pages?.length ?? "—"}{detail.ocr_pages?.length ? ` (page${detail.ocr_pages.length === 1 ? "" : "s"} ${formatPageRanges(detail.ocr_pages)} read with OCR)` : ""}{unreadable.length ? ` (could not read page${unreadable.length === 1 ? "" : "s"} ${formatPageRanges(unreadable)})` : ""}</dd></div>
            <div><dt>Verified findings</dt><dd>{detail.findings.length}</dd></div>
            <div><dt>Model</dt><dd>{detail.scan.model}</dd></div>
            <div><dt>Prompt version</dt><dd>{detail.scan.prompt_version}</dd></div>
            <div><dt>Analyzed</dt><dd>{new Date(detail.scan.created_at).toLocaleString()}</dd></div>
            {cacheHit ? <div><dt>Result</dt><dd>Reused from an earlier analysis of the identical file with the same settings</dd></div> : null}
          </dl>
        </>
      ) : null}
      <p className="about__disclaimer">{AI_DISCLAIMER}</p>
    </>
  );
}

/** Small, understated label next to the analysis status. Opens the About dialog. */
export function AiLabel({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className="ai-label" onClick={onOpen} aria-haspopup="dialog">
      AI-assisted analysis
    </button>
  );
}
