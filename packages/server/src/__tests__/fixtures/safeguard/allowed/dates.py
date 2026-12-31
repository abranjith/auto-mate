import os
from datetime import date, datetime

FORMATS = ("%d/%m/%Y", "%Y/%m/%d", "/%m/")
today = date.fromisoformat(os.environ["AUTOMATE_AS_OF_DATE"])
print(datetime.strptime("01/02/2026", FORMATS[0]), today.strftime("%d %b %Y"), f"{today}/home/")
