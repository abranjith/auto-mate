import importlib.metadata as m, json, sys
from datetime import datetime
from zoneinfo import ZoneInfo
import pandas as pd
print(json.dumps({"python": sys.version.split()[0], "packages": {d.metadata["Name"].lower(): d.version for d in m.distributions()},
 "tz": datetime(2026, 7, 1, tzinfo=ZoneInfo("America/New_York")).utcoffset().total_seconds(), "pdtz": str(pd.Timestamp("2026-07-01", tz="Asia/Kolkata"))}))
