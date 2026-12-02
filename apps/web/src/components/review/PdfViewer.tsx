"use client";

/**
 * The original PDF, rendered in this browser with pdf.js. The file is read from a local object
 * URL; it is not sent anywhere for viewing. Verified quotes are located in each page's text items
 * (lib/pdfText.ts) and highlighted at their real position. A quote that cannot be located is
 * reported to the parent and is never drawn at a guessed position.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { RISK_LABELS, type ViewFinding } from "@/lib/findings";
import { buildSkeleton, locateAll, locateQuote, rectFor, type Rect, type Skeleton } from "@/lib/pdfText";
import { ViewerToolbar } from "./ViewerToolbar";

type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | null = null;
function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((m) => {
      // Copied from the installed pdfjs-dist by scripts/copy-pdf-worker.mjs, so versions always match.
      m.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return m;
    });
  }
  return pdfjsPromise;
}

interface PageText {
  items: TextItem[];
  skeleton: Skeleton;
}

export interface FocusTarget {
  findingId: string;
  page: number;
  nonce: number;
}

interface Props {
  fileUrl: string;
  findings: ViewFinding[];
  activeId: string | null;
  focus: FocusTarget | null;
  onSelect: (findingId: string) => void;
  /** Findings whose quote could not be located on the rendered page. */
  onUnlocated: (ids: Set<string>) => void;
  onError: () => void;
}

const PAD = 28;

export function PdfViewer({ fileUrl, findings, activeId, focus, onSelect, onUnlocated, onError }: Props) {
  const [pdfjs, setPdfjs] = useState<PdfJs | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [base, setBase] = useState<{ width: number; height: number } | null>(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const [matches, setMatches] = useState<Record<number, number[]>>({});
  const scroller = useRef<HTMLDivElement>(null);
  const pageEls = useRef(new Map<number, HTMLDivElement>());
  const unlocated = useRef(new Map<number, string[]>());

  useEffect(() => {
    let cancelled = false;
    let task: ReturnType<PdfJs["getDocument"]> | null = null;
    loadPdfJs()
      .then(async (lib) => {
        task = lib.getDocument({ url: fileUrl });
        const loaded = await task.promise;
        const first = await loaded.getPage(1);
        const vp = first.getViewport({ scale: 1 });
        if (cancelled) return;
        setPdfjs(lib);
        setBase({ width: vp.width, height: vp.height });
        setDoc(loaded);
      })
      .catch(() => {
        if (!cancelled) onError();
      });
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [fileUrl, onError]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [doc]);

  const scale = base && width ? Math.max(0.3, ((width - PAD * 2) / base.width) * (zoom / 100)) : 0;
  const pageCount = doc?.numPages ?? 0;

  const byPage = useMemo(() => {
    const m = new Map<number, ViewFinding[]>();
    for (const f of findings) m.set(f.page, [...(m.get(f.page) ?? []), f]);
    return m;
  }, [findings]);

  const scrollToY = useCallback((y: number, smooth = true) => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({ top: Math.max(0, y), behavior: smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
  }, []);

  const goPage = useCallback(
    (n: number) => {
      const el = pageEls.current.get(n);
      if (el) scrollToY(el.offsetTop - 12);
    },
    [scrollToY]
  );

  // Jump to the selected finding's page first; the page refines the scroll once its highlight is known.
  useEffect(() => {
    if (!focus || !scale) return;
    const el = pageEls.current.get(focus.page);
    if (el) scrollToY(el.offsetTop - 12, false);
  }, [focus, scale, scrollToY]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const mid = el.scrollTop + el.clientHeight / 3;
    let cur = 1;
    for (const [n, p] of pageEls.current) if (p.offsetTop <= mid && n > cur) cur = n;
    setPage((p) => (p === cur ? p : cur));
  };

  const reportUnlocated = useCallback(
    (pageNum: number, ids: string[]) => {
      unlocated.current.set(pageNum, ids);
      onUnlocated(new Set([...unlocated.current.values()].flat()));
    },
    [onUnlocated]
  );

  const reportMatches = useCallback((pageNum: number, tops: number[]) => {
    setMatches((m) => (m[pageNum]?.join() === tops.join() ? m : { ...m, [pageNum]: tops }));
  }, []);

  const flatMatches = useMemo(
    () =>
      Object.entries(matches)
        .flatMap(([p, tops]) => tops.map((t) => ({ page: Number(p), top: t })))
        .sort((a, b) => a.page - b.page || a.top - b.top),
    [matches]
  );
  const searchActive = query.trim().length >= 2;

  useEffect(() => {
    setMatchIndex(0);
  }, [query]);

  const gotoMatch = (dir: 1 | -1) => {
    if (!flatMatches.length) return;
    const next = (matchIndex + dir + flatMatches.length) % flatMatches.length;
    setMatchIndex(next);
    const m = flatMatches[next];
    const el = pageEls.current.get(m.page);
    if (el && scroller.current) scrollToY(el.offsetTop + m.top - scroller.current.clientHeight / 2);
  };

  return (
    <div className="viewer">
      <ViewerToolbar
        page={page}
        pageCount={pageCount || 1}
        onPage={goPage}
        zoom={zoom}
        onZoom={setZoom}
        query={query}
        onQuery={setQuery}
        matchCount={searchActive ? flatMatches.length : null}
        matchIndex={matchIndex}
        onMatch={gotoMatch}
      />
      <div className="viewer__scroll" ref={scroller} onScroll={onScroll} tabIndex={0} aria-label="Document pages">
        {!doc || !pdfjs || !base ? (
          <p className="viewer__loading">Opening the PDF in your browser…</p>
        ) : (
          Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
            <PdfPage
              key={n}
              pdfjs={pdfjs}
              doc={doc}
              pageNum={n}
              scale={scale}
              placeholder={{ width: base.width * scale, height: base.height * scale }}
              findings={byPage.get(n) ?? []}
              activeId={activeId}
              focusNonce={focus && focus.page === n ? focus.nonce : null}
              focusId={focus && focus.page === n ? focus.findingId : null}
              query={searchActive ? query : ""}
              activeMatch={searchActive && flatMatches[matchIndex]?.page === n ? flatMatches[matchIndex].top : null}
              onSelect={onSelect}
              register={(el) => {
                if (el) pageEls.current.set(n, el);
                else pageEls.current.delete(n);
              }}
              onScrollWithin={(top) => {
                const el = pageEls.current.get(n);
                if (el && scroller.current) scrollToY(el.offsetTop + top - scroller.current.clientHeight / 2.4);
              }}
              onUnlocated={reportUnlocated}
              onMatches={reportMatches}
            />
          ))
        )}
      </div>
    </div>
  );
}

interface PageProps {
  pdfjs: PdfJs;
  doc: PDFDocumentProxy;
  pageNum: number;
  scale: number;
  placeholder: { width: number; height: number };
  findings: ViewFinding[];
  activeId: string | null;
  focusNonce: number | null;
  focusId: string | null;
  query: string;
  activeMatch: number | null;
  onSelect: (id: string) => void;
  register: (el: HTMLDivElement | null) => void;
  onScrollWithin: (top: number) => void;
  onUnlocated: (page: number, ids: string[]) => void;
  onMatches: (page: number, tops: number[]) => void;
}

function PdfPage(p: PageProps) {
  const { pdfjs, doc, pageNum, scale, findings, query } = p;
  const wrap = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [proxy, setProxy] = useState<PDFPageProxy | null>(null);
  const [text, setText] = useState<PageText | null>(null);
  const lastFocus = useRef<number | null>(null);

  // Render only pages near the viewport; keep them once rendered.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const needText = near || query.length > 0 || p.focusNonce !== null || findings.length > 0;

  useEffect(() => {
    if (!needText || proxy) return;
    let alive = true;
    // The document can be destroyed mid-load (leaving the page): ignore that rejection.
    void doc
      .getPage(pageNum)
      .then((pg) => alive && setProxy(pg))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [needText, proxy, doc, pageNum]);

  useEffect(() => {
    if (!proxy || text) return;
    let alive = true;
    void proxy.getTextContent().then((tc) => {
      if (!alive) return;
      const items = tc.items.filter((it): it is TextItem => "str" in it);
      setText({ items, skeleton: buildSkeleton(items) });
    }).catch(() => {});
    return () => {
      alive = false;
    };
  }, [proxy, text]);

  const viewport = useMemo(() => (proxy && scale ? proxy.getViewport({ scale }) : null), [proxy, scale]);

  useEffect(() => {
    if (!near || !proxy || !viewport || !canvas.current) return;
    const c = canvas.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = Math.floor(viewport.width * dpr);
    c.height = Math.floor(viewport.height * dpr);
    c.style.width = `${viewport.width}px`;
    c.style.height = `${viewport.height}px`;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    let task: RenderTask | null = proxy.render({
      canvas: c,
      canvasContext: ctx,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
    });
    task.promise.catch(() => {}).finally(() => (task = null));
    return () => task?.cancel();
  }, [near, proxy, viewport]);

  const rectsOf = useCallback(
    (ranges: ReturnType<typeof locateQuote>): Rect[] => {
      if (!ranges || !text || !viewport) return [];
      return ranges.map((r) => {
        const it = text.items[r.item];
        const tx = pdfjs.Util.transform(viewport.transform, it.transform) as number[];
        return rectFor(tx, it.width * viewport.scale, it.str.length, r.start, r.end);
      });
    },
    [pdfjs, text, viewport]
  );

  const marks = useMemo(() => {
    if (!text) return null;
    return findings.map((f) => ({ f, rects: rectsOf(locateQuote(text.skeleton, f.quote)) }));
  }, [findings, text, rectsOf]);

  useEffect(() => {
    if (!marks) return;
    p.onUnlocated(pageNum, marks.filter((m) => m.rects.length === 0).map((m) => m.f.id));
  }, [marks, pageNum, p.onUnlocated]); // eslint-disable-line react-hooks/exhaustive-deps

  const searchRects = useMemo(() => {
    if (!text || !query) return [];
    return locateAll(text.skeleton, query).map((ranges) => rectsOf(ranges));
  }, [text, query, rectsOf]);

  useEffect(() => {
    p.onMatches(pageNum, searchRects.map((rs) => rs[0]?.top ?? 0));
  }, [searchRects, pageNum, p.onMatches]); // eslint-disable-line react-hooks/exhaustive-deps

  // Center the focused finding's highlight once its position is known (once per selection).
  useEffect(() => {
    if (p.focusNonce === null || p.focusNonce === lastFocus.current || !marks) return;
    const m = marks.find((x) => x.f.id === p.focusId);
    lastFocus.current = p.focusNonce;
    if (m?.rects.length) p.onScrollWithin(m.rects[0].top);
  }, [p.focusNonce, p.focusId, marks]); // eslint-disable-line react-hooks/exhaustive-deps

  const w = viewport?.width ?? p.placeholder.width;
  const h = viewport?.height ?? p.placeholder.height;
  return (
    <div
      className="pdfpage"
      ref={(el) => {
        wrap.current = el;
        p.register(el);
      }}
      style={{ width: w, height: h }}
      aria-label={`Page ${pageNum}`}
      role="group"
    >
      <canvas ref={canvas} className="pdfpage__canvas" aria-hidden="true" />
      <div className="pdfpage__marks">
        {marks?.map(({ f, rects }) =>
          rects.map((r, i) => (
            <button
              key={`${f.id}-${i}`}
              type="button"
              className={`hl${p.activeId === f.id ? " hl--active" : ""}`}
              style={{ left: r.left - 2, top: r.top, width: r.width + 4, height: r.height }}
              onClick={() => p.onSelect(f.id)}
              aria-label={i === 0 ? `${RISK_LABELS[f.risk_type]}: show explanation` : undefined}
              tabIndex={i === 0 ? 0 : -1}
              aria-hidden={i === 0 ? undefined : true}
            />
          ))
        )}
        {searchRects.map((rs, i) =>
          rs.map((r, j) => (
            <span
              key={`s${i}-${j}`}
              className={`sm${p.activeMatch !== null && Math.abs((rs[0]?.top ?? -1) - p.activeMatch) < 0.5 ? " sm--active" : ""}`}
              style={{ left: r.left - 1, top: r.top, width: r.width + 2, height: r.height }}
              aria-hidden="true"
            />
          ))
        )}
      </div>
    </div>
  );
}
