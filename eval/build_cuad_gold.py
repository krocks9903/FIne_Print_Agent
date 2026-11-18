"""Turns CUAD's expert labels (datasets/documents/cuad-service-contracts/labels.csv)
into eval/gold/cuad.json for evaluation case 9.

Each entry is one labeled (contract, clause type) pair with CUAD's exact clause
text. A FinePrint finding recovers it when its quote shares a run of 5 words with
any of those spans (see scripts/eval-m4.mjs).
"""
import ast
import csv
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
CUAD = ROOT / "datasets/documents/cuad-service-contracts"
TYPES = [
    "Renewal Term",
    "Notice Period To Terminate Renewal",
    "Termination For Convenience",
    "Liquidated Damages",
    "Uncapped Liability",
    "Cap On Liability",
]



def main() -> None:
    # The corpus manifest records which CUAD file each PDF was copied from.
    manifest = json.loads((ROOT / "datasets/documents/manifest.json").read_text(encoding="utf-8"))
    entries = manifest if isinstance(manifest, list) else manifest.get("documents", manifest.get("files", []))
    by_source = {
        e["source_url"].split("/")[-1]: ROOT / "datasets/documents" / e["path"]
        for e in entries
        if e.get("type") == "cuad-service-contracts"
    }
    docs = []
    for row in csv.DictReader(open(CUAD / "labels.csv", encoding="utf-8")):
        pdf = by_source[row["Filename"]]
        clauses = []
        for t in TYPES:
            spans = [s for s in ast.literal_eval(row[t]) if s.strip()]
            if spans:
                clauses.append({"type": t, "spans": spans})
        docs.append({
            "file": pdf.relative_to(ROOT).as_posix(),
            "cuad_filename": row["Filename"],
            "size": pdf.parent.name,
            "clauses": clauses,
        })
    out = ROOT / "eval/gold/cuad.json"
    out.write_text(json.dumps({"source": "CUAD v1 master_clauses.csv (CC BY 4.0)", "types": TYPES, "documents": docs}, indent=2))
    print(f"{len(docs)} contracts, {sum(len(d['clauses']) for d in docs)} labeled clause pairs -> {out}")



if __name__ == "__main__":
    main()
