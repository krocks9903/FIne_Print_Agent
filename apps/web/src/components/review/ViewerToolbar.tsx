"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronIcon, CloseIcon, MinusIcon, PlusIcon, SearchIcon } from "../ui/icons";

interface Props {
  page: number;
  pageCount: number;
  onPage: (page: number) => void;
  zoom: number;
  onZoom: (zoom: number) => void;
  query: string;
  onQuery: (q: string) => void;
  matchCount: number | null;
  matchIndex: number;
  onMatch: (dir: 1 | -1) => void;
  /** Label for the page counter when only some pages are shown (quotation view). */
  pageLabel?: string;
}

export const ZOOM_STEPS = [50, 75, 90, 100, 110, 125, 150, 175, 200];

export function ViewerToolbar({ page, pageCount, onPage, zoom, onZoom, query, onQuery, matchCount, matchIndex, onMatch, pageLabel }: Props) {
  const [searching, setSearching] = useState(query.length > 0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (searching) input.current?.focus();
  }, [searching]);
  const zi = ZOOM_STEPS.indexOf(zoom);
  return (
    <div className="vbar" role="toolbar" aria-label="Document controls">
      <div className="vbar__group">
        <button type="button" className="vbtn" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronIcon dir="left" size={18} />
        </button>
        <span className="vbar__page" aria-live="polite">
          {pageLabel ?? `${page} of ${pageCount}`}
        </span>
        <button type="button" className="vbtn" aria-label="Next page" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
          <ChevronIcon dir="right" size={18} />
        </button>
      </div>
      <div className="vbar__group vbar__zoom">
        <button type="button" className="vbtn vbtn--flat" aria-label="Zoom out" disabled={zi <= 0} onClick={() => onZoom(ZOOM_STEPS[Math.max(0, zi - 1)])}>
          <MinusIcon size={18} />
        </button>
        <span className="vbar__zoomval">{zoom}%</span>
        <button type="button" className="vbtn vbtn--flat" aria-label="Zoom in" disabled={zi >= ZOOM_STEPS.length - 1} onClick={() => onZoom(ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, zi + 1)])}>
          <PlusIcon size={18} />
        </button>
      </div>
      <span className="vbar__sep" aria-hidden="true" />
      {searching ? (
        <div className="vbar__search">
          <SearchIcon size={16} />
          <input
            ref={input}
            type="search"
            value={query}
            placeholder="Search document"
            aria-label="Search document"
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onMatch(e.shiftKey ? -1 : 1);
              if (e.key === "Escape") {
                onQuery("");
                setSearching(false);
              }
            }}
          />
          <span className="vbar__count" aria-live="polite">
            {query.trim().length >= 2 && matchCount !== null ? (matchCount ? `${matchIndex + 1} of ${matchCount}` : "No matches") : ""}
          </span>
          <button type="button" className="vbtn vbtn--flat" aria-label="Previous match" disabled={!matchCount} onClick={() => onMatch(-1)}>
            <ChevronIcon dir="up" size={16} />
          </button>
          <button type="button" className="vbtn vbtn--flat" aria-label="Next match" disabled={!matchCount} onClick={() => onMatch(1)}>
            <ChevronIcon dir="down" size={16} />
          </button>
          <button type="button" className="vbtn vbtn--flat" aria-label="Close search" onClick={() => { onQuery(""); setSearching(false); }}>
            <CloseIcon size={16} />
          </button>
        </div>
      ) : (
        <button type="button" className="vbtn" aria-label="Search document" onClick={() => setSearching(true)}>
          <SearchIcon size={18} />
        </button>
      )}
    </div>
  );
}
