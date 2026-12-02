/**
 * Filled-in form values (rent, deposit, fees) that a PDF draws at the end of the text stream
 * must be read back beside their labels, or every "$" in the lease looks blank.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { joinPageItems, type PositionedTextItem } from "@fineprint/mcp-document";

const at = (str: string, x: number, y: number, width: number, fontName = "body"): PositionedTextItem => ({
  str,
  fontName,
  transform: [1, 0, 0, 1, x, y],
  width,
  height: 9,
});

describe("joinPageItems", () => {
  it("moves trailing filled-in values next to their labels", () => {
    const text = joinPageItems([
      at("Your rent for the term is $", 415, 421, 90),
      at(". Rent is payable in", 560, 421, 60),
      at("installments of $", 364, 390, 62),
      at("each.", 498, 390, 20),
      at("liquidated damages in the sum of $", 200, 740, 156),
      at("(equal to one month's rent)", 431, 740, 138),
      // Form-filler block, separate font, at the end of the stream.
      at("11940.00", 513, 422.7, 45, "fill"),
      at("995.00", 444, 391.5, 34, "fill"),
      at("995.00", 376, 741.2, 34, "fill"),
    ]);
    assert.match(text, /term is \$ 11940\.00 \. Rent/);
    assert.match(text, /installments of \$ 995\.00 each\./);
    assert.match(text, /sum of \$ 995\.00 \(equal to one/);
  });

  it("keeps stream order when the trailing font also appears earlier", () => {
    const items = [at("Rent is $", 10, 100, 40), at("due monthly", 200, 100, 50), at("500", 60, 100, 15)];
    assert.equal(joinPageItems(items), "Rent is $ due monthly 500");
  });

  it("leaves a filled-in value at the end when nothing shares its line", () => {
    const text = joinPageItems([at("Header", 10, 700, 40), at("Signed", 10, 100, 40, "fill")]);
    assert.equal(text, "Header Signed");
  });
});
