/**
 * Browser-side scan client: upload, follow the live event stream, fetch the finished result.
 * The upload returns as soon as the scan exists (?async=1), so progress comes from real events.
 */
import type { CreateScanResponse, ScanDetail, ScanEvent } from "@fineprint/shared";

/** POST /api/scans?async=1 via XHR so the request can be aborted cleanly. */
export function postScan(file: File, signal: AbortSignal): Promise<CreateScanResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    xhr.open("POST", "/api/scans?async=1");
    xhr.responseType = "json";
    xhr.onerror = () => reject(new Error("network"));
    xhr.onabort = () => reject(new DOMException("aborted", "AbortError"));
    xhr.onload = () => {
      signal.removeEventListener("abort", onAbort);
      const body = xhr.response as (CreateScanResponse & { error?: string }) | null;
      if (xhr.status >= 200 && xhr.status < 300 && body) resolve(body);
      else reject(new Error(body?.error ?? `Upload failed (${xhr.status})`));
    };
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}

export async function fetchDetail(scanId: string, signal?: AbortSignal): Promise<ScanDetail> {
  const res = await fetch(`/api/scans/${encodeURIComponent(scanId)}`, { signal, cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Could not load the analysis (${res.status})`);
  return body as ScanDetail;
}

const isTerminal = (e: ScanEvent) => e.data?.scanDone === true || e.data?.scanFailed === true;

/**
 * Follows /api/scans/:id/events until the scan's final event. Uses Server-Sent Events; if the
 * browser or network cannot keep a stream open, polls the same endpoint as JSON instead.
 * Resolves with the final status.
 */
export function followScan(
  scanId: string,
  onEvents: (events: ScanEvent[]) => void,
  signal: AbortSignal
): Promise<"done" | "failed"> {
  let after = 0;
  const seen = (events: ScanEvent[]) => {
    const fresh = events.filter((e) => e.seq > after);
    if (!fresh.length) return null;
    after = Math.max(after, ...fresh.map((e) => e.seq));
    onEvents(fresh);
    const end = fresh.find(isTerminal);
    return end ? (end.data?.scanDone ? "done" : "failed") : null;
  };

  const poll = async (): Promise<"done" | "failed"> => {
    for (;;) {
      if (signal.aborted) throw new DOMException("aborted", "AbortError");
      const res = await fetch(`/api/scans/${encodeURIComponent(scanId)}/events?after=${after}`, { signal, cache: "no-store" });
      if (res.ok) {
        const body = (await res.json()) as { events: ScanEvent[] };
        const end = seen(body.events);
        if (end) return end;
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
  };

  if (typeof EventSource === "undefined") return poll();

  return new Promise((resolve, reject) => {
    let es: EventSource | null = null;
    let failures = 0;
    const stop = () => {
      es?.close();
      es = null;
    };
    signal.addEventListener("abort", () => {
      stop();
      reject(new DOMException("aborted", "AbortError"));
    }, { once: true });

    const open = () => {
      stop();
      es = new EventSource(`/api/scans/${encodeURIComponent(scanId)}/events?stream=1&after=${after}`);
      es.onmessage = (m) => {
        failures = 0;
        try {
          const end = seen([JSON.parse(m.data) as ScanEvent]);
          if (end) {
            stop();
            resolve(end);
          }
        } catch {
          /* ignore a malformed line */
        }
      };
      // The server ends a stream when it has nothing more to send; the scan may still be running.
      es.addEventListener("end", () => {
        stop();
        void fetch(`/api/scans/${encodeURIComponent(scanId)}/events?after=${after}`, { signal, cache: "no-store" })
          .then((r) => r.json() as Promise<{ events: ScanEvent[] }>)
          .then((b) => {
            const end = seen(b.events);
            if (end) resolve(end);
            else setTimeout(open, 500);
          })
          .catch(() => setTimeout(open, 1500));
      });
      es.onerror = () => {
        failures++;
        if (failures >= 3) {
          stop();
          poll().then(resolve, reject);
        }
      };
    };
    open();
  });
}

/** SHA-256 of a local file, hex. Used to confirm a re-opened PDF is the one that was analyzed. */
export async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
