"use client";

import { useEffect, useRef, useState } from "react";
import { PrintIcon } from "./NavIcons";

interface Props {
  scanId: string;
  fileName: string;
}

/** Downloads the PDF report, which the server builds from the stored analysis (no model call). */
export function DownloadReportButton({ scanId, fileName }: Props) {
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function download() {
    if (state === "busy") return;
    setState("busy");
    try {
      const res = await fetch(`/api/scans/${encodeURIComponent(scanId)}/report`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const name =
        /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `${fileName.replace(/\.pdf$/i, "")}-FinePrint-report.pdf`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setState("idle");
    } catch {
      setState("error");
      timer.current = window.setTimeout(() => setState("idle"), 5000);
    }
  }

  return (
    <>
      <button type="button" className="btn btn--primary btn--sm" onClick={download} disabled={state === "busy"} aria-busy={state === "busy" || undefined}>
        <PrintIcon size={16} /> {state === "busy" ? "Preparing PDF…" : "Download as PDF"}
      </button>
      <span className="visually-hidden" role="status" aria-live="polite">
        {state === "busy" ? "Preparing the PDF report." : state === "error" ? "The PDF report could not be created. Try again." : ""}
      </span>
      {state === "error" ? (
        <span className="copyfail" aria-hidden="true">
          Couldn&rsquo;t create the PDF. Try again.
        </span>
      ) : null}
    </>
  );
}
