export type ViewId = "overview" | "review" | "finances" | "timeline" | "scenarios" | "compare";

export const PRIMARY_NAV: Array<{ id: ViewId; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "review", label: "Contract Review" },
  { id: "finances", label: "Finances" },
  { id: "timeline", label: "Timeline" },
];

export const TOOL_NAV: Array<{ id: ViewId; label: string }> = [
  { id: "scenarios", label: "Scenario Lab" },
  { id: "compare", label: "Compare Contracts" },
];

export const VIEW_IDS: ViewId[] = [...PRIMARY_NAV, ...TOOL_NAV].map((v) => v.id);

export function isViewId(v: unknown): v is ViewId {
  return typeof v === "string" && (VIEW_IDS as string[]).includes(v);
}

/** Legacy view ids from the seven-page layout, mapped to where that content lives now. */
export const LEGACY_VIEWS: Record<string, ViewId> = {
  results: "overview",
  summary: "overview",
  terms: "timeline",
  costs: "finances",
  clauses: "review",
  map: "review",
  sources: "review",
};

export { AI_DISCLAIMER } from "@/lib/findings";
