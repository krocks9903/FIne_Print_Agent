/**
 * What a cached analysis must match before it is reused. The content hash says "same document";
 * this key says "same analysis": model, prompt version, pipeline version, and every setting that
 * changes which findings come out. Change any of them and the document is analyzed again.
 *
 * Bump PIPELINE_VERSION whenever extraction, validation or ranking code changes what a scan returns
 * (README limitation 9: before this key existed, a re-uploaded file reused findings made by older code).
 */
import { createHash } from "node:crypto";
import { PROMPT_VERSION } from "@fineprint/shared";
import type { ProviderClient } from "./provider.js";
import { RANKER_BATCH } from "./ranker.js";
import { DEFAULT_RETRIEVAL_MODE } from "./reasoning.js";

// 2026-12-02.1: page text puts filled-in form values (rent, deposit, fees) back beside their labels.
export const PIPELINE_VERSION = "2026-12-02.1";

export interface AnalysisConfig {
  prompt_version: string;
  pipeline_version: string;
  provider: string;
  model: string;
  retrieval: string;
  extract_effort: string | null;
  planner_effort: string | null;
  ranker_effort: string | null;
  ranker_batch: number;
  requote: string;
}

export function analysisConfig(provider: ProviderClient, env: NodeJS.ProcessEnv = process.env): AnalysisConfig {
  const nrp = provider.name === "nrp";
  return {
    prompt_version: PROMPT_VERSION,
    pipeline_version: PIPELINE_VERSION,
    provider: provider.name,
    model: provider.model,
    retrieval: env.FINEPRINT_RETRIEVAL ?? DEFAULT_RETRIEVAL_MODE,
    extract_effort: nrp ? env.NRP_REASONING_EFFORT ?? null : null,
    planner_effort: nrp ? env.FINEPRINT_PLANNER_EFFORT ?? "low" : null,
    ranker_effort: nrp ? env.FINEPRINT_RANKER_EFFORT ?? null : null,
    ranker_batch: RANKER_BATCH,
    requote: env.FINEPRINT_REQUOTE === "off" ? "off" : "on",
  };
}

/** Stable short hash of the configuration (key order is fixed by analysisConfig). */
export function analysisKey(config: AnalysisConfig): string {
  return createHash("sha256").update(JSON.stringify(config)).digest("hex").slice(0, 24);
}
