import code  # expect: runtime_code
import marshal  # expect: runtime_code
import importlib
import importlib.util  # expect: runtime_code
import runpy
import types

NAME = "json" + ""
importlib.import_module(NAME)  # expect: runtime_code
importlib.import_module("subprocess")  # expect: other_program
loader = importlib.import_module  # expect: runtime_code
importlib.util.spec_from_file_location("main", "main.py")
runpy.run_path("elsewhere.py")  # expect: runtime_code
runpy.run_path(NAME)  # expect: runtime_code
types.FunctionType(None, {})  # expect: runtime_code
types.CodeType  # expect: runtime_code
