import type { ScanDetail } from "@fineprint/shared";
import type { DeadlineItem } from "@/lib/deadlines";
import type { ViewFinding } from "@/lib/findings";
import type { ContractFacts } from "@/lib/scenarios";
import type { ViewId } from "../app/nav";

/** Everything an analysis page needs. Built once per analysis; switching pages never re-analyzes. */
export interface AnalysisContext {
  detail: ScanDetail;
  findings: ViewFinding[];
  deadlines: DeadlineItem[];
  facts: ContractFacts;
  fileName: string;
  noun: "lease" | "contract";
  pageCount: number | null;
  unreadable: number[];
  /** Where the viewer reads the original PDF: a local object URL, or the owner-only /api/scans/:id/file. */
  fileUrl: string | null;
  attachFile: (file: File) => Promise<boolean>;
  /** Open Contract Review on this finding. */
  openFinding: (findingId: string) => void;
  goto: (view: ViewId) => void;
  onAbout: () => void;
}
