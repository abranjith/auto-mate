import os
import os.path as p
import pathlib
from os import environ
from os.path import expandvars  # expect: outside_path
from pathlib import Path

Path.home()  # expect: outside_path
pathlib.Path.home()  # expect: outside_path
Path("x").expanduser()  # expect: outside_path
p.expanduser("x")  # expect: outside_path
expandvars("$X")
os.environ["HOME"]  # expect: outside_path
environ.get("UserProfile")  # expect: outside_path
os.getenv("LOCALAPPDATA", "")  # expect: outside_path
