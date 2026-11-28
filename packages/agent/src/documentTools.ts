/**
 * The agent's document tools: `document_parse` and `document_search`, called through the
 * fineprint-document MCP server.
 *
 * Every scan starts its own copy of the server (packages/mcp-document/dist/server.js) as a child
 * process, talks to it over stdio with the MCP client, and closes it when the scan ends. The tools
 * are the same ones Claude Desktop or Cursor see; the agent has no private shortcut around them.
 *
 * FINEPRINT_MCP=inprocess runs the same functions without the server (unit tests, debugging). If the
 * server cannot be started, the scan says so in its live events and falls back to in-process calls.
 */

import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  MCP_TOOL_DOCUMENT_PARSE,
  MCP_TOOL_DOCUMENT_SEARCH,
  type ParseResult,
} from "@fineprint/shared";
import {
  DOCUMENT_SERVER_NAME,
  parsePdfBuffer,
  toSearchResult,
  type SearchResult,
} from "@fineprint/mcp-document";
import { NOOP_EMITTER, type ScanEmitter } from "./events.js";
import { getKnowledgeStore } from "./knowledge.js";

export interface DocumentTools {
  /** "mcp" when calls go through the MCP server; "in-process" otherwise. */
  transport: "mcp" | "in-process";
  /** Human-readable label for events, e.g. "MCP server fineprint-document 0.4.0 (stdio)". */
  label: string;
  parse(buffer: Buffer): Promise<ParseResult>;
  search(documentId: string, query: string, topK?: number): Promise<SearchResult[]>;
  close(): Promise<void>;
}

/** A 111-page contract parses in well under a minute; leave room on a slow machine. */
const PARSE_TIMEOUT_MS = 180_000;
const SEARCH_TIMEOUT_MS = 30_000;

/** Same functions as the MCP tools, called directly. */
export function inProcessDocumentTools(): DocumentTools {
  return {
    transport: "in-process",
    label: "in-process document tools",
    parse: (buffer) => parsePdfBuffer(buffer),
    search: async (documentId, query, topK = 6) =>
      (await getKnowledgeStore().search(documentId, query, topK)).map(toSearchResult),
    close: async () => {},
  };
}

/**
 * Where the built MCP server lives. FINEPRINT_MCP_DOCUMENT_SERVER overrides; otherwise the package is
 * resolved through Node, then by walking up from the working directory (Next.js bundles this file, so
 * module resolution can fail there while the workspace's node_modules is still on disk).
 */
export function documentServerPath(): string | null {
  const override = process.env.FINEPRINT_MCP_DOCUMENT_SERVER;
  if (override) return existsSync(override) ? override : null;
  try {
    const entry = createRequire(import.meta.url).resolve("@fineprint/mcp-document");
    const candidate = path.join(path.dirname(entry), "server.js");
    if (existsSync(candidate)) return candidate;
  } catch {
    // fall through to the directory walk
  }
  let dir = process.cwd();
  for (;;) {
    for (const rel of [
      "node_modules/@fineprint/mcp-document/dist/server.js",
      "packages/mcp-document/dist/server.js",
    ]) {
      const candidate = path.join(dir, rel);
      if (existsSync(candidate)) return candidate;
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

function textOf(result: unknown): string {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content ?? [];
  return content.find((c) => c.type === "text")?.text ?? "";
}

/** Starts the MCP server for one scan and returns its tools. Throws if it cannot connect. */
export async function connectMcpDocumentTools(): Promise<DocumentTools> {
  const serverPath = documentServerPath();
  if (!serverPath) throw new Error("built server not found (run npm run build)");

  // The server gets the SDK's safe defaults (PATH, SYSTEMROOT, ...) and our own settings only:
  // it never needs, so never sees, the model API keys.
  const env: Record<string, string> = getDefaultEnvironment();
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith("FINEPRINT_") && typeof v === "string") env[k] = v;
  }
  // The server reads the chunk store the agent writes; point it at the same folder.
  env.FINEPRINT_KNOWLEDGE_DIR = getKnowledgeStore().root;

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    env,
    cwd: process.cwd(),
    stderr: "inherit",
  });
  const client = new Client({ name: "fineprint-agent", version: "0.4.0" });
  await client.connect(transport);

  const info = client.getServerVersion();
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  for (const needed of [MCP_TOOL_DOCUMENT_PARSE, MCP_TOOL_DOCUMENT_SEARCH]) {
    if (!names.includes(needed)) {
      await client.close();
      throw new Error(`server does not offer ${needed}`);
    }
  }

  const call = async (name: string, args: Record<string, unknown>, timeout: number) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout });
    const text = textOf(result);
    if ((result as { isError?: boolean }).isError) throw new Error(`${name} failed: ${text}`);
    return JSON.parse(text) as unknown;
  };

  return {
    transport: "mcp",
    label: `MCP server ${info?.name ?? DOCUMENT_SERVER_NAME} ${info?.version ?? ""}`.trim() + " (stdio)",
    parse: async (buffer) =>
      (await call(MCP_TOOL_DOCUMENT_PARSE, { pdf_base64: buffer.toString("base64") }, PARSE_TIMEOUT_MS)) as ParseResult,
    search: async (documentId, query, topK = 6) =>
      ((await call(MCP_TOOL_DOCUMENT_SEARCH, { document_id: documentId, query, top_k: topK }, SEARCH_TIMEOUT_MS)) as {
        hits: SearchResult[];
      }).hits,
    close: async () => {
      await client.close().catch(() => {});
    },
  };
}

/**
 * Document tools for one scan: the MCP server unless FINEPRINT_MCP=inprocess. Emits which one is in
 * use, so a fallback is never silent.
 */
export async function openDocumentTools(events: ScanEmitter = NOOP_EMITTER): Promise<DocumentTools> {
  if ((process.env.FINEPRINT_MCP ?? "").toLowerCase() === "inprocess") {
    const tools = inProcessDocumentTools();
    await events.emit("parser", "progress", "Document tools: in-process (FINEPRINT_MCP=inprocess)", { mcp: false });
    return tools;
  }
  try {
    const tools = await connectMcpDocumentTools();
    await events.emit(
      "parser",
      "progress",
      `Connected to ${tools.label}: tools ${MCP_TOOL_DOCUMENT_PARSE}, ${MCP_TOOL_DOCUMENT_SEARCH}`,
      { mcp: true }
    );
    return tools;
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    await events.emit(
      "parser",
      "progress",
      `Warning: could not start the MCP document server (${why}); calling the document tools in-process`,
      { mcp: false }
    );
    return inProcessDocumentTools();
  }
}
