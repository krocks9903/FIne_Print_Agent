/**
 * Pure helper: the "Potential impact" and "Suggested actions" sections of the Contract Review
 * panel. Built by rules from the verified quote (its amounts, day counts and dates) and the clause
 * category. No model call, no new facts: numbers come from the quote or from plain arithmetic on
 * quoted numbers, and are marked as such. Phrased as questions and checks, never legal advice.
 */
import type { ViewFinding } from "./findings";
import { factsFrom, money, type ContractFacts } from "./scenarios";

export interface ImpactItem {
  text: string;
  /** "calculated" items carry their working; "quoted" items repeat a number from the quote. */
  basis?: "quoted" | "calculated";
  work?: string;
}

export interface Guidance {
  financial: ImpactItem[];
  obligations: string[];
  risks: string[];
  uncertainties: string[];
  questions: string[];
  clarify: string[];
  next: string[];
  links: Array<"scenario" | "timeline" | "finances">;
}

function amounts(f: ViewFinding): string[] {
  return f.values.filter((v) => v.kind === "money" || v.kind === "percent").map((v) => v.text);
}

function dayValues(f: ViewFinding) {
  return f.values.filter((v) => v.kind === "days");
}

function unqualifiedDays(f: ViewFinding): string | null {
  const d = dayValues(f).find((v) => !/business|calendar|working/i.test(v.text));
  return d ? d.text : null;
}

export function guidanceFor(f: ViewFinding, all: ViewFinding[], facts: ContractFacts = factsFrom(all)): Guidance {
  const g: Guidance = { financial: [], obligations: [], risks: [], uncertainties: [], questions: [], clarify: [], next: [], links: [] };
  const quoted = amounts(f);
  if (quoted.length) g.financial.push({ text: `Amounts in this clause: ${quoted.join(", ")}.`, basis: "quoted" });
  const loose = unqualifiedDays(f);
  if (loose) g.uncertainties.push(`The clause says "${loose}" without saying calendar or business days. FinePrint counts calendar days, the earlier reading.`);
  const rent = facts.monthlyRent;

  // A charge for staying past a move-out deadline is not a late payment, whatever its category.
  const moveOut = facts.lateMoveOut?.source.findingId === f.id ? facts.lateMoveOut : undefined;
  if (moveOut && facts.lateFee?.source.findingId !== f.id) {
    const rate = moveOut.rate;
    if (rate) g.financial.push({ text: `${money(rate.amount)} for each ${rate.per} past the move-out deadline.`, basis: "quoted" });
    g.obligations.push(moveOut.deadline ? `Move out by ${moveOut.deadline}.` : "Move out by the deadline in the clause.");
    if (rate) g.risks.push(`The charge adds up with every ${rate.per} you stay past the deadline.`);
    if (rate && !/maximum|not to exceed|up to|\bcap(?:ped)?\b/i.test(f.quote)) g.uncertainties.push("The clause states no maximum for this charge.");
    if (rate?.per === "hour") g.uncertainties.push("The clause does not say whether part of an hour is charged as a full hour.");
    g.questions.push(
      "Can the move-out time be extended, and does that need to be in writing?",
      "When does move-out count as complete: when you leave, or when keys are returned and the room is checked?"
    );
    g.clarify.push("Confirm the exact move-out date and time that applies to you.");
    g.next.push("Plan to finish moving and return keys before the deadline.");
    g.links.push("scenario");
    return g;
  }

  switch (f.risk_type) {
    case "auto_renewal": {
      const r = facts.renewal?.source.findingId === f.id ? facts.renewal : undefined;
      const days = dayValues(f)[0];
      if (r?.termMonths && rent) {
        const v = r.termMonths * rent.amount;
        g.financial.push({ text: `Missing the deadline commits you to another ${r.termMonths === 12 ? "year" : `${r.termMonths} months`} of rent: ${money(v)}.`, basis: "calculated", work: `${r.termMonths} × ${money(rent.amount)} monthly rent (page ${rent.source.page})` });
        g.uncertainties.push("Assumes rent stays the same at renewal; the agreement may allow a change.");
      } else {
        g.financial.push({ text: "Missing the deadline commits you to another term of payments." });
      }
      g.obligations.push(days ? `Give notice at least ${days.text} before the term ends to stop the renewal.` : "Give notice before the term ends to stop the renewal.");
      if (/written/i.test(f.quote)) g.obligations.push("The notice must be in writing.");
      g.risks.push("If notice is late, the agreement renews; leaving afterward may trigger early-termination charges.");
      g.questions.push("What is the exact last day notice can arrive?", "How must notice be delivered (mail, email, a portal), and to whom?", "Can the renewal be month-to-month instead of a full term?");
      g.clarify.push("Confirm the date your current term ends.");
      g.next.push("Put the notice deadline on your calendar with a reminder a few weeks ahead.");
      g.links.push("timeline", "scenario");
      break;
    }
    case "notice_window": {
      const days = dayValues(f)[0];
      g.obligations.push(days ? `Act at least ${days.text} ahead, as the clause requires.` : "Meet the notice requirement in the clause.");
      g.risks.push("Missing a notice window can lock in a renewal, a charge or the loss of an option.");
      g.questions.push("What date does the notice period count back from?", "What form must the notice take?");
      g.clarify.push("Confirm the dates this window depends on.");
      g.next.push("Add the deadline to your calendar.");
      g.links.push("timeline");
      break;
    }
    case "early_termination": {
      const t = facts.termination?.source.findingId === f.id ? facts.termination : undefined;
      if (t?.monthsOfRent && rent) {
        g.financial.push({ text: `Ending early costs ${money(t.monthsOfRent * rent.amount)}.`, basis: "calculated", work: `${t.monthsOfRent} × ${money(rent.amount)} monthly rent (page ${rent.source.page})` });
      } else if (t?.monthsOfRent) {
        g.financial.push({ text: `The fee is ${t.monthsOfRent} month${t.monthsOfRent === 1 ? "" : "s"} of rent; no monthly rent was verified to turn it into dollars.` });
      }
      g.obligations.push("Pay the charge in the clause to end the agreement before the term is over.");
      if (t?.remainingRent === "added") g.risks.push("The clause says rent for the rest of the term is owed in addition to the fee.");
      else if (t?.remainingRent === "replaced") g.risks.push("The clause says the fee replaces further rent.");
      else g.uncertainties.push("The clause does not say whether rent for the rest of the term is also owed.");
      g.questions.push("Does paying the fee release you from all remaining rent?", "Is advance notice required in addition to the fee?", "Is the charge reduced if the unit is re-rented quickly?");
      g.next.push("Model the cost in Scenario Lab before deciding.");
      g.links.push("scenario");
      break;
    }
    case "late_fee": {
      const lf = facts.lateFee?.source.findingId === f.id ? facts.lateFee : undefined;
      if (facts.interest?.source.findingId === f.id && rent) {
        const perDay = (rent.amount * facts.interest.annualPercent) / 100 / 365;
        g.financial.push({ text: `Interest adds about ${money(perDay)} per day late on one month's rent.`, basis: "calculated", work: `${money(rent.amount)} × ${facts.interest.annualPercent}% ÷ 365` });
      }
      if (lf?.graceDays !== undefined) g.obligations.push(`Pay within ${lf.graceDays} days of the due date to avoid the charge.`);
      else g.obligations.push("Pay by the due date; the clause does not state a grace period.");
      g.risks.push("Late charges repeat each month a payment is late.");
      g.questions.push("On which exact day does the late charge start?", "Is interest charged on the late fee as well as the rent?", "When are online or mailed payments counted as received?");
      g.next.push("Set a monthly reminder before the due date.");
      g.links.push("scenario", "timeline");
      break;
    }
    case "deposit_forfeiture": {
      g.obligations.push("Meet the condition in the clause to get the deposit back.");
      g.risks.push("The deposit can be kept if the condition in the clause is not met.");
      g.questions.push("What exactly counts as meeting this condition (for example, proper notice)?", "When is the deposit returned, and will deductions be itemized?", "Is there a move-in inspection checklist you can sign?");
      g.next.push("Photograph the unit at move-in and keep copies of any notices you send.");
      g.links.push("finances");
      break;
    }
    case "fee_trap": {
      const returned = /returned|dishono|not hono|insufficient funds|nsf/i.test(f.quote);
      g.obligations.push(/each|every|per\b/i.test(f.quote) ? "The charge applies each time the triggering event happens." : "The charge applies when the triggering event happens.");
      g.risks.push(returned ? "A returned payment may also make the payment late." : "Charges like this can repeat.");
      g.questions.push("What exactly triggers this charge?", "Is it charged once or every time?", "Can it be waived?");
      if (returned) g.links.push("scenario");
      g.links.push("finances");
      break;
    }
    case "liability_shift": {
      if (!quoted.length) g.financial.push({ text: "No amount is stated; the cost depends on what needs repair or replacing." });
      g.obligations.push("You pay for what the clause assigns to you.");
      g.risks.push("Costs are open-ended because no cap is stated.");
      g.questions.push("What is excluded (for example, normal wear and tear)?", "Who chooses the contractor and approves the cost?", "Would renter's or liability insurance cover this?");
      g.next.push("Ask for the list of items you are responsible for in writing.");
      break;
    }
    case "mandatory_arbitration": {
      if (!quoted.length) g.financial.push({ text: "No dollar amount is stated in this clause." });
      g.obligations.push("Disputes go to arbitration instead of court.");
      if (/jury/i.test(f.quote)) g.obligations.push("The clause waives a jury trial.");
      g.risks.push("Your options for resolving a dispute are narrower than in court.");
      g.questions.push("Who pays the arbitration costs?", "Is small-claims court still allowed?", "Where would arbitration take place?");
      g.next.push("If this matters to you, ask a tenant-rights office or a lawyer before signing.");
      break;
    }
    case "payment_obligation": {
      g.obligations.push("Pay the amount on the schedule the clause sets.");
      g.questions.push("Which payment methods are accepted, and do any carry a fee?", "Can this amount change during the term?");
      g.next.push("Check the due day against your pay schedule.");
      g.links.push("finances", "timeline");
      break;
    }
    default: {
      g.risks.push("This clause can cost you money; read the quote for the exact terms.");
      g.questions.push("What would trigger a cost under this clause, and how much?");
    }
  }
  if (!g.financial.length) g.financial.push({ text: "No dollar amount appears in this clause." });
  g.clarify.push("Anything in the quote you do not understand, in writing, before signing.");
  return g;
}
