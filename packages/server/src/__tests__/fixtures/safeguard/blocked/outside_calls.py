import os
import shutil
from pathlib import Path

import pandas as pd

SOURCE = "/data/sales.csv"
name = "x"
open("/data/sales.csv")  # expect: outside_path
pd.read_csv(SOURCE)  # expect: outside_path
pd.read_csv(filepath_or_buffer="/data/" + name)  # expect: outside_path
pd.DataFrame().to_csv(f"/data/{name}.csv")  # expect: outside_path
Path("/data")  # expect: outside_path
Path(name).joinpath("/data")  # expect: outside_path
os.path.join(name, "\\data")  # expect: outside_path
shutil.copy(name, "/data/x")  # expect: outside_path
os.walk("/")  # expect: outside_path
