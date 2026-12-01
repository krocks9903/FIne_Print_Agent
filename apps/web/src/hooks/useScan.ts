"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ScanDetail } from "@fineprint/shared";
import { classifyServerError, makeError, validateFile, type ScanError } from "@/lib/errors";
import { initialProgress, reduceProgress, type ProgressState } from "@/lib/progress";
import { fetchDetail, followScan, postScan, sha256Hex } from "@/lib/scanClient";

export type ScanPhase = "idle" | "running" | "done" | "error";

export interface ScanState {
  phase: ScanPhase;
  scanId: string | null;
  detail: ScanDetail | null;
  cacheHit: boolean;
  error: ScanError | null;
  /**
   * Where the viewer reads the PDF: an object URL of the file just uploaded in this browser, or,
   * for an analysis opened by id (after a reload), /api/scans/:id/file (the owner's original).
   */
  fileUrl: string | null;
  fileName: string | null;
  progress: ProgressState;
  /** Epoch ms the current analysis started in this browser (for elapsed time). */
  startedAt: number | null;
}

const INITIAL: ScanState = {
  phase: "idle",
  scanId: null,
  detail: null,
  cacheHit: false,
  error: null,
  fileUrl: null,
  fileName: null,
  progress: initialProgress(),
  startedAt: null,
};

function toError(err: unknown): ScanError {
  const message = err instanceof Error ? err.message : String(err);
  return message === "network" || err instanceof TypeError ? makeError("network") : classifyServerError(message);
}

export function useScan() {
  const [state, setState] = useState<ScanState>(INITIAL);
  const abortRef = useRef<AbortController | null>(null);
  const urlRef = useRef<string | null>(null);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const revokeUrl = useCallback(() => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  }, []);

  useEffect(
    () => () => {
      cancel();
      revokeUrl();
    },
    [cancel, revokeUrl]
  );

  /** Follow a scan that exists on the server until it finishes, then load the result. */
  const follow = useCallback(async (scanId: string, signal: AbortSignal) => {
    const end = await followScan(
      scanId,
      (events) => setState((s) => ({ ...s, progress: reduceProgress(s.progress, events), cacheHit: s.cacheHit || events.some((e) => e.data?.cacheHit === true) })),
      signal
    );
    const detail = await fetchDetail(scanId, signal);
    if (end === "failed" || detail.scan.status === "failed") throw new Error(detail.scan.error ?? "Scan failed");
    setState((s) => ({ ...s, phase: "done", detail }));
  }, []);

  const run = useCallback(
    (work: (signal: AbortSignal) => Promise<void>) => {
      cancel();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      void work(ctrl.signal).catch((err) => {
        if (ctrl.signal.aborted) return;
        setState((s) => ({ ...s, phase: "error", error: toError(err) }));
      });
    },
    [cancel]
  );

  const start = useCallback(
    (file: File) => {
      const invalid = validateFile(file);
      if (invalid) {
        cancel();
        setState({ ...INITIAL, phase: "error", error: invalid });
        return;
      }
      revokeUrl();
      const fileUrl = URL.createObjectURL(file);
      urlRef.current = fileUrl;
      setState({ ...INITIAL, phase: "running", fileUrl, fileName: file.name, startedAt: Date.now() });
      run(async (signal) => {
        const created = await postScan(file, signal);
        setState((s) => ({ ...s, scanId: created.scan_id, cacheHit: created.cache_hit }));
        await follow(created.scan_id, signal);
      });
    },
    [cancel, follow, revokeUrl, run]
  );

  /** Open an analysis by id (from the URL). A running scan is followed live. */
  const open = useCallback(
    (scanId: string) => {
      revokeUrl();
      // The browser's own copy of the PDF is gone after a reload; the owner's original is served back
      // (owner-checked) so Contract Review still shows the real document, with redactions covered.
      setState({ ...INITIAL, phase: "running", scanId, startedAt: Date.now(), fileUrl: `/api/scans/${encodeURIComponent(scanId)}/file` });
      run(async (signal) => {
        const detail = await fetchDetail(scanId, signal);
        setState((s) => ({ ...s, fileName: detail.document.original_filename }));
        if (detail.scan.status === "done") {
          setState((s) => ({ ...s, phase: "done", detail }));
          return;
        }
        if (detail.scan.status === "failed") throw new Error(detail.scan.error ?? "Scan failed");
        await follow(scanId, signal);
      });
    },
    [follow, revokeUrl, run]
  );

  /**
   * After a reload the browser no longer has the PDF. The user can open their copy; it is used
   * only if its SHA-256 matches the analyzed file, and it never leaves the browser.
   */
  const attachFile = useCallback(
    async (file: File): Promise<boolean> => {
      const expected = state.detail?.scan.content_sha256;
      if (!expected) return false;
      if ((await sha256Hex(file)) !== expected) return false;
      revokeUrl();
      const url = URL.createObjectURL(file);
      urlRef.current = url;
      setState((s) => ({ ...s, fileUrl: url }));
      return true;
    },
    [revokeUrl, state.detail?.scan.content_sha256]
  );

  const reset = useCallback(() => {
    cancel();
    revokeUrl();
    setState(INITIAL);
  }, [cancel, revokeUrl]);

  const retry = useCallback(() => {
    if (state.scanId) open(state.scanId);
  }, [open, state.scanId]);

  return { ...state, start, open, attachFile, reset, retry, canRetry: state.phase === "error" && Boolean(state.scanId) };
}

export function sampleFile(): Promise<File> {
  return fetch("/sample-lease.pdf").then(async (res) => {
    if (!res.ok) throw new Error(String(res.status));
    return new File([await res.blob()], "sample-lease.pdf", { type: "application/pdf" });
  });
}

export { makeError };
