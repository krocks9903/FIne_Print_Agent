/**
 * The analysis this browser tab was last looking at, so pages outside the results screen
 * (the Inbox) can link back to it. Kept in sessionStorage: per tab, gone when the tab closes.
 */
const KEY = "fineprint:last-analysis";

export interface LastAnalysis {
  /** Same-origin results URL, e.g. "/?scan=…&view=timeline". */
  href: string;
  /** Original file name, for the button label. */
  name: string;
}

export function rememberAnalysis(analysis: LastAnalysis | null): void {
  try {
    if (analysis) sessionStorage.setItem(KEY, JSON.stringify(analysis));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage blocked (private mode, quota): the back button just doesn't appear.
  }
}

export function recallAnalysis(): LastAnalysis | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Partial<LastAnalysis> | null;
    // Only a results URL on this site: never an absolute or protocol-relative link.
    if (v && typeof v.href === "string" && /^\/\?scan=[\w-]+/.test(v.href) && typeof v.name === "string") {
      return { href: v.href, name: v.name };
    }
  } catch {
    // Missing or corrupt entry.
  }
  return null;
}
