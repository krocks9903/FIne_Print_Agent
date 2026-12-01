"use client";

import { useRef, useState } from "react";
import { MAX_UPLOAD_MB, type ScanError } from "@/lib/errors";
import { ErrorNotice } from "./ErrorNotice";
import { DocumentIcon, UploadIcon } from "./ui/icons";

interface Props {
  onFile: (file: File) => void;
  onSample?: () => void;
  disabled?: boolean;
  /** True while the sample PDF is being fetched. */
  sampleBusy?: boolean;
  /** The last scan or sample error, shown inside the drop area. */
  error?: ScanError | null;
  onRetry?: () => void;
  /** Heading override (Compare Contracts uses its own). */
  title?: string;
  hint?: string;
  inputId?: string;
}

type Drag = "none" | "pdf" | "other";

/** Browsers expose the dragged file's type during dragover (Safari may leave it blank). */
function dragKind(e: React.DragEvent): Drag {
  const item = e.dataTransfer.items?.[0];
  if (!item || item.kind !== "file") return "other";
  return item.type === "" || item.type === "application/pdf" ? "pdf" : "other";
}

/** Compact PDF drop area inside an analysis page (Compare Contracts). The landing page uses UploadZone. */
export function DropZone({ onFile, onSample, disabled, sampleBusy, error, onRetry, title, hint, inputId = "pdf-input" }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const depth = useRef(0);
  const [drag, setDrag] = useState<Drag>("none");

  function pick(files: FileList | null) {
    const file = files?.[0];
    if (file) onFile(file);
    // Allow re-selecting the same file after an error.
    if (inputRef.current) inputRef.current.value = "";
  }

  const heading =
    drag === "pdf" ? "Drop the PDF to start" : drag === "other" ? "Only PDF files can be analyzed" : title ?? "Drop a contract or lease PDF here";

  return (
    <section
      className={`drop${drag !== "none" ? ` drop--${drag}` : ""}${error ? " drop--error" : ""}`}
      aria-labelledby={`${inputId}-title`}
      // enter/leave fire for every child, so count depth to know when the drag really left
      onDragEnter={(e) => {
        e.preventDefault();
        depth.current += 1;
        if (!disabled) setDrag(dragKind(e));
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = disabled ? "none" : "copy";
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setDrag("none");
      }}
      onDrop={(e) => {
        e.preventDefault();
        depth.current = 0;
        setDrag("none");
        // non-PDFs still go through onFile so validation shows its usual message
        if (!disabled) pick(e.dataTransfer.files);
      }}
    >
      <UploadIcon size={28} className="drop__icon" />
      <h2 id={`${inputId}-title`} className="drop__title" aria-live="polite">
        {heading}
      </h2>
      <p className="drop__hint">{hint ?? `PDF only, up to ${MAX_UPLOAD_MB} MB. Text-based PDFs work best.`}</p>
      {error ? (
        <div className="drop__error">
          <ErrorNotice error={error} onResume={onRetry} />
        </div>
      ) : null}
      <div className="drop__actions">
        {/* The input is the real, labelled control; the label is the visible button. */}
        <input
          ref={inputRef}
          id={inputId}
          className="drop__input"
          type="file"
          accept="application/pdf,.pdf"
          disabled={disabled}
          onChange={(e) => pick(e.target.files)}
        />
        <label htmlFor={inputId} className={`btn btn--primary${disabled ? " btn--disabled" : ""}`}>
          {error ? "Choose another PDF" : "Choose a PDF"}
        </label>
        {onSample ? (
          <button type="button" className="btn btn--ghost" onClick={onSample} disabled={disabled || sampleBusy} aria-busy={sampleBusy || undefined}>
            <DocumentIcon size={18} />
            {sampleBusy ? "Loading sample…" : "Try the sample lease"}
          </button>
        ) : null}
      </div>
    </section>
  );
}
