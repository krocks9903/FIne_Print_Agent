/**
 * Pure helper: reads the analyzed document's own text with fixed wording rules, for the PDF report.
 *
 * Everything returned is an exact sentence from the document (whitespace collapsed, a leading clause
 * number or ALL-CAPS heading removed) with its page and, when the text prints one, its clause number.
 * The rules only select and sort sentences; they never restate or summarize them, so the report can
 * show each one as a quotation. No model is involved.
 */
import type { DocumentPage } from "@fineprint/shared";
import { parseClauseDate } from "../calendar/schedule";
import { extractValues } from "../extract";
import { splitSentences, stripHeading } from "../sentences";

export interface DocSentence {
  page: number;
  /** Clause number printed before the sentence ("1.2", "IV"), when the text has one. */
  clause: string | null;
  /** The sentence as it appears in the document, without a leading clause number or heading. */
  text: string;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const norm = (s: string) => squash(s).toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'");

// "1.2 Monthly", "Section 4", "ARTICLE IV", "I. TERM OF CONTRACT"
const CLAUSE_RE =
  /(?:^|[\s(])(?:(?:Section|SECTION|Paragraph|PARAGRAPH|§)\s*)?(\d{1,2}(?:\.\d{1,2}){1,2})(?=\.?\s+["“(]?[A-Z])|(?:^|[\s(])(?:Section|SECTION|Article|ARTICLE)\s+(\d{1,2}|[IVX]{1,5})\b|(?:^|\s)([IVX]{1,5})\.\s+(?=[A-Z]{3,})/g;
const LEADING_CLAUSE_RE = /^(?:(?:Section|SECTION|Article|ARTICLE|Paragraph|§)\s*)?(?:\d{1,2}(?:\.\d{1,2}){0,2}|[IVX]{1,5})[.)]?\s+(?=\S)/;

interface PageIndex {
  page: number;
  clean: string;
  markers: Array<{ at: number; clause: string }>;
}

function indexPage(p: DocumentPage): PageIndex {
  const clean = squash(p.text);
  const markers: PageIndex["markers"] = [];
  for (const m of clean.matchAll(CLAUSE_RE)) {
    const clause = m[1] ?? m[2] ?? m[3];
    if (clause) markers.push({ at: (m.index ?? 0) + m[0].indexOf(clause), clause });
  }
  return { page: p.page, clean, markers };
}

function clauseBefore(ix: PageIndex, at: number): string | null {
  let found: string | null = null;
  for (const m of ix.markers) {
    if (m.at <= at + 2) found = m.clause;
    else break;
  }
  return found;
}

/** A document's pages, split into sentences once and searchable by quote. */
export class DocText {
  readonly sentences: DocSentence[] = [];
  private readonly pages: PageIndex[];
  readonly fullText: string;

  constructor(pages: DocumentPage[]) {
    this.pages = [...pages].sort((a, b) => a.page - b.page).map(indexPage);
    this.fullText = this.pages.map((p) => p.clean).join(" ");
    for (const ix of this.pages) {
      let cursor = 0;
      for (const raw of splitSentences(ix.clean)) {
        const at = ix.clean.indexOf(raw, cursor);
        if (at >= 0) cursor = at + raw.length;
        const clause = clauseBefore(ix, at >= 0 ? at : cursor);
        const text = stripHeading(raw.replace(LEADING_CLAUSE_RE, "")).trim();
        if (text.length >= 12) this.sentences.push({ page: ix.page, clause, text });
      }
    }
  }

  get pageCount(): number {
    return this.pages.length;
  }

  /** Clause number for a quote found on a page (first 60 characters are enough to place it). */
  clauseFor(page: number, quote: string): string | null {
    const ix = this.pages.find((p) => p.page === page);
    if (!ix) return null;
    const hay = ix.clean.toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
    const at = hay.indexOf(norm(quote).slice(0, 60));
    return at >= 0 ? clauseBefore(ix, at) : null;
  }

  /** True when the sentence is part of (or contains) one of the given quotes. */
  static overlaps(sentence: string, quotes: string[]): boolean {
    const s = norm(sentence);
    return quotes.some((q) => {
      const n = norm(q);
      return n.includes(s) || s.includes(n);
    });
  }
}

// ------------------------------------------------------------------ document kind and parties

export type DocKind = "residential_lease" | "commercial_lease" | "housing" | "membership" | "subscription" | "service" | "loan" | "contract";

export const DOC_KIND_LABEL: Record<DocKind, string> = {
  residential_lease: "Residential lease",
  commercial_lease: "Commercial lease",
  housing: "Housing contract",
  membership: "Membership agreement",
  subscription: "Subscription agreement",
  service: "Service agreement",
  loan: "Loan agreement",
  contract: "Contract",
};

const KIND_RULES: Array<[DocKind, RegExp[]]> = [
  ["housing", [/student housing|residence hall|housing contract|dormitor|academic year|room and board/gi]],
  ["membership", [/\bgym\b|fitness|health club|\bmembership\b|\bmember dues\b/gi]],
  ["subscription", [/\bsubscription\b|\bsubscriber\b|billing (?:cycle|period)/gi]],
  ["commercial_lease", [/commercial|\bretail\b|office space|common area|\bCAM\b|net lease|permitted use|square feet/gi, /\blease\b|\blessee\b|\btenant\b/gi]],
  ["residential_lease", [/\bapartment\b|\bdwelling\b|\bresidential\b|\bunit\b|\bresidence\b/gi, /\blease\b|\brental agreement\b|\btenant\b|\blandlord\b/gi]],
  ["loan", [/\bloan\b|\bborrower\b|\blender\b|promissory|principal amount/gi]],
  ["service", [/\bservices?\b|statement of work|\bconsult|\bmaintenance agreement|\bhosting\b|outsourc|\bservice provider\b/gi]],
];

/** The kind of agreement, from its own wording: a label for the report, never a legal classification. */
export function detectKind(doc: DocText, fileName: string): DocKind {
  const text = `${fileName.replace(/[-_]/g, " ")} ${doc.fullText.slice(0, 12000)}`;
  let best: DocKind = "contract";
  let bestScore = 0;
  for (const [kind, res] of KIND_RULES) {
    const counts = res.map((re) => (text.match(re) ?? []).length);
    // Leases need both a property word and a lease word.
    if (counts.some((c) => c === 0)) continue;
    const score = counts.reduce((a, b) => a + Math.min(b, 25), 0);
    if (score > bestScore + 2) {
      best = kind;
      bestScore = score;
    }
  }
  return best;
}

/** The two sides of the agreement, as the document names them. "you" is the side signing up. */
export interface Roles {
  you: string;
  other: string;
}

const ROLE_PAIRS: Array<[string, string]> = [
  ["Tenant", "Landlord"],
  ["Lessee", "Lessor"],
  ["Resident", "Owner"],
  ["Resident", "Management"],
  ["Student", "University"],
  ["Member", "Club"],
  ["Member", "Company"],
  ["Subscriber", "Company"],
  ["Customer", "Provider"],
  ["Customer", "Company"],
  ["Customer", "Vendor"],
  ["Client", "Consultant"],
  ["Client", "Contractor"],
  ["Client", "Company"],
  ["Licensee", "Licensor"],
  ["Buyer", "Seller"],
  ["Borrower", "Lender"],
  ["Company", "Consultant"],
  ["Company", "Contractor"],
];

export function detectRoles(doc: DocText): Roles | null {
  const count = (w: string) => (doc.fullText.match(new RegExp(`\\b${w}s?\\b`, "gi")) ?? []).length;
  let best: [string, string] | null = null;
  let bestScore = 0;
  for (const [a, b] of ROLE_PAIRS) {
    const score = Math.min(count(a), count(b));
    if (score > bestScore) {
      best = [a, b];
      bestScore = score;
    }
  }
  return best && bestScore >= 2 ? { you: best[0], other: best[1] } : null;
}

const titleCase = (s: string) =>
  s === s.toUpperCase() ? s.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\b(Of|The|And|At|In)\b/g, (w) => w.toLowerCase()) : s;

/** Party names from "between X (Landlord) and Y (Tenant)" or "between X, hereinafter called "Y", and Z". */
export function detectParties(doc: DocText): { names: string[]; source: DocSentence } | null {
  for (const s of doc.sentences.slice(0, 80)) {
    if (!/\bbetween\b/i.test(s.text)) continue;
    const paren = /\bbetween\s+(?:the\s+)?(.{3,80}?)\s*\(\s*(?:the\s+)?["“]?([A-Za-z ]{3,25}?)["”]?\s*\)\s*,?\s*and\s+(?:the\s+)?(.{3,80}?)\s*\(\s*(?:the\s+)?["“]?([A-Za-z ]{3,25}?)["”]?\s*\)/i.exec(s.text);
    if (paren) return { names: [titleCase(squash(paren[1])), titleCase(squash(paren[3]))].map(cleanParty), source: s };
    const herein = /\bbetween\s+(?:the\s+)?(.{3,80}?)\s*,?\s*(?:hereinafter|herein)\s+(?:called|referred to as)\s+["“]?[^"”]{2,30}["”]?\s*,?\s*and\s+(?:the\s+)?([A-Za-z .,'&-]{2,60}?)\s*(?:,|\(|\band\b|\.|$)/i.exec(s.text);
    if (herein) return { names: [titleCase(squash(herein[1])), titleCase(squash(herein[2]))].map(cleanParty), source: s };
  }
  return null;
}

const cleanParty = (s: string) => s.replace(/^the\s+/i, "").replace(/[,;:]+$/, "").trim();

// ------------------------------------------------------------------ term

export interface TermInfo {
  start?: string;
  end?: string;
  months?: number;
  source: DocSentence;
}

const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, nine: 9, ten: 10, eleven: 11, twelve: 12, eighteen: 18, "twenty-four": 24, thirty: 30, "thirty-six": 36 };
const n = (w: string) => (/^\d+$/.test(w) ? Number(w) : NUM_WORDS[w.toLowerCase()]);

function monthsBetween(start: string, end: string): number | null {
  const days = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000 + 1;
  if (!(days >= 25 && days <= 1830)) return null;
  const months = Math.round(days / 30.4375);
  return Math.abs(days - months * 30.4375) <= 4 ? months : null;
}

/** The agreement's term: start and end dates written in one sentence, and/or a stated length. */
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Form-style dates: "the 27th day of July, 2025" (filled-in lease forms) as ISO dates. */
function ordinalDayDates(text: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+day\\s+of\\s+(${MONTH_NAMES.join("|")})\\s*,?\\s*(\\d{4})\\b`, "gi");
  for (const m of text.matchAll(re)) {
    const day = Number(m[1]);
    const month = MONTH_NAMES.indexOf(m[2].toLowerCase()) + 1;
    const d = new Date(Date.UTC(Number(m[3]), month - 1, day));
    if (day >= 1 && d.getUTCMonth() === month - 1) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

export function detectTerm(doc: DocText): TermInfo | null {
  let dated: TermInfo | null = null;
  let length: TermInfo | null = null;
  for (const s of doc.sentences) {
    if (!/\bterm\b|\bcommenc|\bbegin|\bstart|\bexpir|\bthrough\b|\buntil\b/i.test(s.text)) continue;
    if (!dated) {
      const isos = [
        ...extractValues(s.text)
          .filter((v) => v.kind === "date")
          .map((v) => parseClauseDate(v.text))
          .filter((d): d is string => Boolean(d)),
        ...ordinalDayDates(s.text),
      ].sort();
      if (isos.length >= 2 && /\bterm\b|\bcommenc|\bbegin|\bstart/i.test(s.text)) {
        const start = isos[0];
        const end = isos[isos.length - 1];
        const months = monthsBetween(start, end);
        if (months) dated = { start, end, months, source: s };
      }
    }
    if (!length && /\bterm\b/i.test(s.text)) {
      const m =
        /\b(\d{1,2}|one|two|three|six|nine|ten|eleven|twelve|eighteen|twenty-four|thirty-six)\s*(?:\(\d{1,2}\))?[\s-]*(month|year)s?\b(?:\s+(?:lease|initial|fixed|rental|contract|membership))?\s+term\b/i.exec(s.text) ??
        /\bterm\s+of\s+(?:this\s+\w+\s+)?(?:shall\s+be\s+|is\s+)?(\d{1,2}|one|two|three|six|nine|ten|eleven|twelve|eighteen|twenty-four|thirty-six)\s*(?:\(\d{1,2}\))?\s*(month|year)s?\b/i.exec(s.text);
      const k = m ? n(m[1]) : undefined;
      if (m && k) length = { months: /year/i.test(m[2]) ? k * 12 : k, source: s };
    }
    if (dated && length) break;
  }
  if (dated && length && length.months !== dated.months) return { ...dated, months: undefined };
  return dated ?? length;
}

// ------------------------------------------------------------------ sentences by topic

const MONEY_CONTEXT = /\b(?:pay|pays|paid|payable|due|owe[sd]?|charge[sd]?|fees?|rent|deposit|cost|costs|price|dues|installments?|billed|invoice[sd]?|assessed)\b/i;
// Amounts that limit liability or describe insurance are not payments the signer owes.
const NOT_A_PAYMENT = /insurance|coverage|policy limit|liabilit(?:y|ies)|indemnif|not (?:to )?exceed|in excess of|limited to|\bmaximum\b|aggregate|judg(?:e)?ment|attorney|valued at|worth|damages of/i;

/** Sentences that state an amount the signer pays, other than those already quoted by findings. */
export function paymentSentences(doc: DocText, quoted: string[], max = 40): DocSentence[] {
  const out: DocSentence[] = [];
  for (const s of doc.sentences) {
    if (out.length >= max) break;
    if (!/\$\s?\d/.test(s.text) || s.text.length > 420) continue;
    if (!MONEY_CONTEXT.test(s.text) || NOT_A_PAYMENT.test(s.text)) continue;
    if (DocText.overlaps(s.text, quoted)) continue;
    out.push(s);
  }
  return out;
}

const roleRe = (role: string) => new RegExp(`\\b${role}s?\\b`, "i");
const OBLIGATION = /\b(?:shall|must|will|agrees? to|is responsible|are responsible|is required to|are required to|shall be responsible|pays?|maintains?|provides?)\b/i;
const NEGATIVE = /\b(?:may not|shall not|must not|will not|cannot|can not|is not|are not|no longer)\b/i;
/** "Landlord shall have the right to enter": a right, not a duty. */
const RIGHT = /\b(?:shall|will)\s+(?:further\s+|also\s+)?have the right\b|\b(?:has|have|reserves?) the right\b|\bis entitled to\b|\bmay\b/i;

const fits = (s: DocSentence, min = 25, max = 280) => s.text.length >= min && s.text.length <= max;

/** What each side must do: sentences that state a duty, where the party is named before the verb. */
export function responsibilities(doc: DocText, roles: Roles, max = 5): { you: DocSentence[]; other: DocSentence[] } {
  const you: DocSentence[] = [];
  const other: DocSentence[] = [];
  for (const s of doc.sentences) {
    if (!fits(s) || NEGATIVE.test(s.text) || RIGHT.test(s.text)) continue;
    const verb = OBLIGATION.exec(s.text);
    if (!verb || verb.index > 80) continue;
    // "Notices must be delivered ... to the provider": the provider is not the one who must act.
    const head = s.text.slice(0, verb.index);
    const isYou = roleRe(roles.you).test(head) || /^(?:you|your)\b/i.test(s.text);
    const isOther = roleRe(roles.other).test(head);
    if (isYou && !isOther && you.length < max) you.push(s);
    else if (isOther && !isYou && other.length < max) other.push(s);
    if (you.length >= max && other.length >= max) break;
  }
  return { you, other };
}

const RESTRICT_RE =
  /\b(?:may not|shall not|must not|will not be (?:permitted|allowed)|not (?:be )?permitted|prohibited|is not allowed|are not allowed|without (?:the )?(?:prior )?(?:express )?written (?:consent|approval|permission|authori[sz]ation)|requires?\s+(?:the\s+)?(?:\w+(?:'s|’s)\s+)?(?:prior\s+)?(?:express\s+)?written\s+(?:consent|approval|permission)|no (?:pets|smoking|subletting|guests)\b)/i;
const TOPIC_RE = /\b(?:pet|animal|smok|vap|sublet|sublease|assign|guest|visitor|alter|paint|lock|key|parking|vehicle|noise|business|occupan|candle|grill|transfer|resell|share|weapon|alcohol|decorat)\w*/i;

/**
 * Limits on what the signer may do (pets, guests, subletting, alterations...). The words just
 * before "shall not" name who is limited: "UNIVERSITY shall not be held responsible" limits the
 * other side, so it is not a restriction on the signer.
 */
export function restrictions(doc: DocText, roles: Roles | null, max = 6): DocSentence[] {
  const hits = doc.sentences.filter((s) => {
    if (!fits(s)) return false;
    const m = RESTRICT_RE.exec(s.text);
    if (!m) return false;
    if (!roles) return true;
    const lead = s.text.slice(Math.max(0, m.index - 40), m.index);
    const you = lead.search(roleRe(roles.you));
    const other = lead.search(roleRe(roles.other));
    return !(other >= 0 && other > you);
  });
  return [...hits.filter((s) => TOPIC_RE.test(s.text)), ...hits.filter((s) => !TOPIC_RE.test(s.text))].slice(0, max);
}

const CANCEL_RE =
  /\b(?:cancel\w*|terminat\w*|non-?renewal|not renew|end (?:this|the) (?:agreement|lease|contract|membership)|move[- ]out|vacat\w*)\b|\bnotices?\b[^.]{0,40}\b(?:delivered|sent|given|mailed)\b/i;
const REQUIREMENT_RE = /\b(?:written notice|in writing|certified mail|notice|must|shall|required|requires|by giving)\b/i;

/** What it takes to cancel, terminate or not renew: notice, form, timing. */
export function cancellation(doc: DocText, quoted: string[], max = 6): DocSentence[] {
  return doc.sentences.filter((s) => fits(s) && CANCEL_RE.test(s.text) && REQUIREMENT_RE.test(s.text) && !DocText.overlaps(s.text, quoted)).slice(0, max);
}

const FAVOR_RES: RegExp[] = [
  /\b(?:not|never)\s+(?:be\s+)?(?:increased|raised)\b|\bcannot (?:be )?increase|\b(?:will|shall) not increase/i,
  /\b(?:full|prorated|pro-rated|partial)\s+refund\b|\bwill be refunded\b|\bshall be refunded\b/i,
  /\bwithout (?:any )?(?:penalty|fee|charge|cost)\b/i,
  /\bgrace period\b/i,
  /\bmay cancel (?:at any time|anytime)\b/i,
  /\bat no (?:additional |extra )?(?:cost|charge)\b|\bfree of charge\b/i,
];

/** Wording that may work in the signer's favor. Selected by fixed rules; the reader judges. */
export function favorableTerms(doc: DocText, roles: Roles | null, max = 5): DocSentence[] {
  const otherDuty = roles
    ? new RegExp(`\\b${roles.other}s?\\b[^.]{0,30}\\b(?:shall|will|agrees? to|must)\\s+(?:promptly\\s+)?(?:repair|maintain|pay|provide|refund|return|reimburse|furnish|keep)\\b`, "i")
    : null;
  // "It is not a refundable security deposit" is the opposite of favorable.
  const refundable = (t: string) => /\brefundable\b/i.test(t) && !/non-?refundable|\bnot (?:a |an |be |fully )?refundable/i.test(t);
  return doc.sentences
    .filter((s) => fits(s) && (FAVOR_RES.some((re) => re.test(s.text)) || refundable(s.text) || (otherDuty?.test(s.text) ?? false)))
    .slice(0, max);
}

/** A document the agreement refers to ("Addendum A") that the uploaded text does not appear to include. */
export interface MissingReference {
  name: string;
  source: DocSentence;
}

const REF_RE = /\b(Addendum|Exhibit|Schedule|Attachment|Appendix|Rider)\s+(?:No\.?\s*)?([A-Z]|\d{1,2}|[IVX]{1,4})\b/g;
const REFERRING = /\b(?:attached|incorporated|in|per|see|under|pursuant to|set forth in|stated in|described in|listed in|according to|of|to|the|this|any|an?)\s*$/i;

export function missingReferences(doc: DocText, max = 4): MissingReference[] {
  const seen = new Map<string, { present: boolean }>();
  const text = doc.fullText;
  for (const m of text.matchAll(REF_RE)) {
    const name = `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}`;
    const at = m.index ?? 0;
    const before = text.slice(Math.max(0, at - 40), at);
    const after = text.slice(at + m[0].length, at + m[0].length + 40);
    const referred = REFERRING.test(before) || /^\s*(?:is|are|will be|shall be)\s+(?:attached|incorporated)/i.test(after);
    // A title: the name opens a passage and is followed by a heading in capitals or a colon.
    const titled = !referred && (/(?:^|[.:]\s+)$/.test(before) || at < 5) && /^\s*(?:[:–—-]\s*)?[A-Z][A-Z]/.test(after);
    const cur = seen.get(name) ?? { present: false };
    seen.set(name, { present: cur.present || titled });
  }
  const out: MissingReference[] = [];
  for (const [name, { present }] of seen) {
    if (present || out.length >= max) continue;
    const source = doc.sentences.find((s) => s.text.includes(name.split(" ")[1]) && new RegExp(`\\b${name.split(" ")[0]}\\s+(?:No\\.?\\s*)?${name.split(" ")[1]}\\b`, "i").test(s.text));
    if (source) out.push({ name, source });
  }
  return out;
}

/** Fields the document leaves blank or undecided ("____", "TBD"). */
export function blankFields(doc: DocText, max = 3): DocSentence[] {
  return doc.sentences.filter((s) => s.text.length <= 300 && /_{4,}|\[\s*\]|\bTBD\b|\bto be determined\b/i.test(s.text)).slice(0, max);
}

const UTIL_RE = /\b(?:utilit(?:y|ies)|electric(?:ity)?|water|gas|sewer|internet|cable|heat(?:ing)?)\b/i;

/** Sentences that put usage-based charges (utilities) on the signer without stating an amount. */
export function variableCharges(doc: DocText, roles: Roles | null, max = 2): DocSentence[] {
  const payer = roles ? roleRe(roles.you) : /\b(?:you|tenant|resident|member|customer)\b/i;
  return doc.sentences
    .filter((s) => fits(s, 20, 260) && UTIL_RE.test(s.text) && payer.test(s.text) && /\b(?:pay|pays|responsible|payable)\b/i.test(s.text) && !/\$\s?\d/.test(s.text))
    .slice(0, max);
}
