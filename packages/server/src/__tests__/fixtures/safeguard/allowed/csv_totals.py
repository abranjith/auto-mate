"""Totals by region. Documentation may mention C:/Users/me/file.csv or https://example.org."""
import csv
import json
import os
from pathlib import Path

import pandas as pd

IN = Path(os.environ["AUTOMATE_INPUT_DIR"])
OUT = Path(os.environ.get("AUTOMATE_OUTPUT_DIR", "."))


def main():
    """Write totals. Never touches /etc/passwd."""
    frame = pd.read_csv(IN / "sales.csv", sep=",")
    frame.columns = frame.columns.str.strip()
    frame.groupby("region", as_index=False)["amount"].sum().to_csv(OUT / "totals.csv", index=False)
    with open(OUT / "rows.csv", "w", newline="", encoding="utf-8") as handle:
        csv.writer(handle).writerow(["a", "b"])
    (OUT / "manifest.json").write_text(json.dumps({"artifacts": []}), encoding="utf-8")


if __name__ == "__main__":
    main()
