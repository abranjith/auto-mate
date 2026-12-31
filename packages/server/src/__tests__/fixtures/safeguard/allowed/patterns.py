import re
from re import compile

import pandas as pd

frame = pd.DataFrame({"path": ["x/y"]})
print(re.compile(r"\\[a-z]+\\x"), compile(r"C:\\Users"), re.sub("/home/", "", "x"), re.search(pattern="~/", string="x"))
print(frame["path"].str.contains(r"^C:/"), frame["path"].str.replace(pat="/tmp/", repl=""))
print(frame["path"].str.startswith("C:/"))
