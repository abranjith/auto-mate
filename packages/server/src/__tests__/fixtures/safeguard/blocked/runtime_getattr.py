import asyncio
import importlib
import os

KNOWN = "system"
computed = "sys" + "tem"
getattr(os, KNOWN)("dir")  # expect: runtime_code
getattr(os, computed)("dir")  # expect: runtime_code
getattr(importlib, "import_module")("json")  # expect: runtime_code
getattr(asyncio, "open_connection", None)  # expect: runtime_code
