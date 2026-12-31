import importlib
import importlib.metadata
import runpy
import urllib.parse
from importlib import resources
from urllib.parse import quote

import main

importlib.reload(main)
importlib.import_module("main")
runpy.run_path("main.py", run_name="__main__")
runpy.run_module("main")
print(importlib.metadata.version("pandas"), resources, urllib.parse.urlparse("https://example.org"), quote("a b"))
