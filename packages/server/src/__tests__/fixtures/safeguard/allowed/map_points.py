import os
from pathlib import Path

import pandas as pd
from automate_map import write_point_map


def main():
    frame = pd.read_csv(Path(os.environ["AUTOMATE_INPUT_DIR"]) / "1-potholes.csv")
    out = Path(os.environ["AUTOMATE_OUTPUT_DIR"]) / "map.html"
    result = write_point_map(frame, lat="latitude", lon="longitude", path=out, color="severity", label="road", title="Potholes")
    print(result.skipped)


if __name__ == "__main__":
    main()
