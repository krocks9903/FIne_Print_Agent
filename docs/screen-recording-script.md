# Two-minute screen recording: script

The M3 feedback took 0.30 off because the recording showed no real failure; the "trouble" we narrated was a design concern. The rubric asks for **at least one moment where something does not go perfectly, narrated: what happened and how the system handled it**, and an edited-out failure loses half the credit.

This script records a live scan of the 15-page HUD model lease. In every evaluation run so far that document produced at least one refused or re-quoted quote, so the citation check has a real failure to show. The backup document fails every time.

## Before recording

1. `.env` has `MODEL_PROVIDER=nrp` and the NRP keys.
2. Start with an empty data folder, or the app reuses saved findings for a file it has seen before ("Seen this exact file before"), and no agent work appears on screen:
   ```bash
   # PowerShell
   $env:FINEPRINT_DATA_DIR = "$env:TEMP\fineprint-recording"; npm run dev
   ```
   Do **not** rehearse with the HUD lease in the same data folder. Rehearse with another file, or delete that folder before recording.
3. Open two browser windows side by side: `http://localhost:3000` (scan screen) and `http://localhost:3000/mission-control`.
4. Have both files ready:
   - Main: `datasets/documents/residential-leases/medium/hud-model-lease-90105a.pdf`
   - Backup failure: `eval/fixtures/case6-image-only.pdf`
5. The scan takes 3 to 6 minutes on NRP. Speed up only the waiting, and put "sped up" on screen when you do. Never cut an event line.

## Script (about 2:00)

| Time | Screen | Say (roughly) |
|---|---|---|
| 0:00–0:12 | Landing page | "FinePrint shows a renter every clause in a lease that can cost them money, with the exact sentence and page. This is HUD's 15-page model lease." Upload it. |
| 0:12–0:25 | Mission Control: parser lines | "The agent doesn't read the PDF itself. It starts our MCP document server and calls `document_parse` through it. Here: *Connected to MCP server fineprint-document*, *Read 15 pages through the MCP server*." |
| 0:25–0:45 | Extractor: *Planning round 1… chose N searches*, then the `document_search` steps | "This is the ReAct loop. The model looks at the outline, writes a thought and picks its own searches. The results go back to it, and it decides whether to search again. These queries were chosen by the model, not by us." Read one query aloud. |
| 0:45–0:55 | *Reading 10 of 15 pages…* | "Retrieval decides what the model reads: only the pages the searches matched, plus their neighbors." |
| 0:55–1:25 | **Validator lines:** *Not in document: "…"*, *Re-quoting N refused quotes*, *Re-quote check: kept X, Y still not in the document* | **The imperfect moment. Read the refused quote from the scan screen** (Mission Control hides document text). "Here the model got a quote wrong. It paraphrased the lease, or quoted more than 300 characters. The citation check compared it to page N, didn't find it word for word, and refused it. The Extractor sent it back to the model once with the reason. If the second copy matches, it's kept. If not, it's dropped. You'll never see an unverified quote, but this clause is now missing from the list. That's a real recall cost, and we measure it." |
| 1:25–1:45 | Ranker lines: *Asking gpt-oss to review N findings…*, *Ranker review: …* | "The second agent, the Ranker, makes its own model call. It checks each plain-English line against its quote, rewrites the ones that don't match, can raise severity and sets the order. Code stops it from adding findings, changing a quote or naming an amount the quote doesn't contain." |
| 1:45–2:00 | Results screen | "Each finding shows the exact sentence and its page. The refused quote isn't here, and the scan log says why." |

## If the HUD scan has no refused quote

It happens: the model sometimes quotes everything correctly. Then the imperfect moment is the backup. Upload `eval/fixtures/case6-image-only.pdf` (a scanned page with no text layer) and narrate:

> "This PDF is a picture of a page: there's no text to read. The parser finds nothing, and instead of guessing, the scan fails with *PDF produced no extractable text*. It shows zero findings, not an empty 'all clear'. The fix would be OCR, which we haven't built."

Other real failures worth keeping if they happen during the take:
- *Warning: the model could not read pages …*: a document part the model returned nothing for. The scan says those pages were not checked instead of claiming it's complete.
- *Warning: the planning reply was unusable; running the default search list instead*: the planner's fallback.
- An NRP `503` or connection error: the scan fails with a message, and no findings are shown.

## After recording

Put the link on the M3 report title page (`docs/TeamProject7_M3.tex`, "Screen recording") and in the README.
