/**
 * Single MODEL_PROVIDER client wrapper (nrp | anthropic | mock).
 * Teammates: never call OpenAI/Anthropic SDKs outside this file.
 */

import OpenAI from "openai";

export type ModelProviderName = "nrp" | "anthropic" | "mock";

export interface ProviderClient {
  name: ModelProviderName;
  model: string;
  client: OpenAI | null;
}

/**
 * Most model calls in flight across the whole process (all scans together). Each scan already
 * limits itself (4 extraction parts, 3 Ranker batches); this keeps several simultaneous scans from
 * flooding the endpoint. Calls over the limit wait their turn.
 */
const MAX_MODEL_CALLS = Math.max(1, Number(process.env.FINEPRINT_MAX_MODEL_CALLS ?? 8) || 8);
let inFlight = 0;
const waiting: Array<() => void> = [];

async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (inFlight >= MAX_MODEL_CALLS) await new Promise<void>((resolve) => waiting.push(resolve));
  inFlight++;
  try {
    return await fn();
  } finally {
    inFlight--;
    waiting.shift()?.();
  }
}

/** Routes every chat.completions.create call on this client through the process-wide limit. */
function gated(client: OpenAI, opts: { dropJsonMode?: boolean } = {}): OpenAI {
  const completions = client.chat.completions;
  const create = completions.create.bind(completions);
  completions.create = ((...args: Parameters<typeof create>) => {
    // Anthropic's OpenAI-compatible endpoint rejects response_format json_object (400 "Input
    // should be 'json_schema'"). The prompts already demand JSON and parseModelJson tolerates
    // fences/chatter, so drop it there.
    if (opts.dropJsonMode && args[0] && "response_format" in args[0]) {
      const { response_format: _drop, ...rest } = args[0];
      args[0] = rest as (typeof args)[0];
    }
    return withSlot(() => create(...args));
  }) as typeof completions.create;
  return client;
}

export function resolveProvider(
  env: NodeJS.ProcessEnv = process.env
): ProviderClient {
  const name = (env.MODEL_PROVIDER ?? "mock").toLowerCase() as ModelProviderName;

  if (name === "anthropic") {
    const key = env.ANTHROPIC_API_KEY;
    if (!key) {
      throw new Error("ANTHROPIC_API_KEY required when MODEL_PROVIDER=anthropic");
    }
    return {
      name,
      model: env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514",
      client: gated(
        new OpenAI({
          apiKey: key,
          baseURL: "https://api.anthropic.com/v1",
        }),
        { dropJsonMode: true }
      ),
    };
  }

  if (name === "nrp") {
    const key = env.NRP_API_KEY;
    const baseURL = env.NRP_BASE_URL;
    if (!key || !baseURL) {
      throw new Error(
        "NRP_API_KEY and NRP_BASE_URL required when MODEL_PROVIDER=nrp"
      );
    }
    return {
      name,
      model: env.NRP_MODEL ?? "gpt-oss",
      client: gated(new OpenAI({ apiKey: key, baseURL })),
    };
  }

  // mock — offline teammate / CI path; no network
  return { name: "mock", model: "mock-extractor", client: null };
}
