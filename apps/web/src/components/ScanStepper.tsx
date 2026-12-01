"use client";

import { useEffect, useState } from "react";
import { ANALYSIS_STAGES, formatElapsed, type ProgressState, type StageStatus } from "@/lib/progress";
import { AnimatedCheck } from "./AnimatedCheck";

interface Props {
  progress: ProgressState;
}

const STATE_LABEL: Record<StageStatus, string> = {
  done: "Completed",
  active: "In progress",
  pending: "Pending",
  failed: "Stopped",
};

const CLASS: Record<StageStatus, string> = { done: "done", active: "active", pending: "todo", failed: "failed" };

/**
 * The four real stages of an analysis, each driven by backend events. A stage is "in progress"
 * only after its first event arrives; nothing is simulated.
 */
export function ScanStepper({ progress }: Props) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (progress.done || progress.failed) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [progress.done, progress.failed]);
  const active = ANALYSIS_STAGES.find((s) => progress.stages[s.id].status === "active");
  return (
    <div className="stepper">
      {/* Polite live region: announces stage changes, not the decorative list below. */}
      <p className="visually-hidden" role="status" aria-live="polite">
        {progress.done
          ? "Analysis complete."
          : active
            ? `${active.label}${progress.stages[active.id].detail ? `: ${progress.stages[active.id].detail}` : ""}`
            : "Starting."}
      </p>
      <ol className="stepper__list">
        {ANALYSIS_STAGES.map((s) => {
          const st = progress.stages[s.id];
          const ms = st.startedAt ? (st.endedAt ?? (st.status === "active" ? now : st.startedAt)) - st.startedAt : null;
          return (
            <li
              key={s.id}
              className={`stepper__item stepper__item--${CLASS[st.status]}`}
              aria-current={st.status === "active" ? "step" : undefined}
            >
              <span className="stepper__dot" aria-hidden="true">
                {st.status === "done" ? <AnimatedCheck size={12} /> : st.status === "active" ? <span className="stepper__pulse" /> : null}
              </span>
              <span className="stepper__text">
                <span className="stepper__label">{s.label}</span>
                {st.detail && st.status !== "pending" ? <span className="stepper__detail">{st.detail}</span> : null}
              </span>
              <span className="stepper__state">
                {STATE_LABEL[st.status]}
                {ms !== null && st.status !== "pending" ? ` · ${formatElapsed(ms)}` : ""}
              </span>
            </li>
          );
        })}
      </ol>
      {progress.cacheHit ? (
        <p className="stepper__cache">
          This exact file was analyzed before with the same settings, so its verified result is being reused.
        </p>
      ) : null}
    </div>
  );
}
