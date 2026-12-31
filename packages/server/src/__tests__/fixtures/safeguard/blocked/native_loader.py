from importlib.machinery import ExtensionFileLoader  # expect: native_code

ExtensionFileLoader("x", "x.pyd").load_module("x")
