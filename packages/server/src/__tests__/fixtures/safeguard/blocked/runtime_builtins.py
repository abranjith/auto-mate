import builtins

eval("1 + 1")  # expect: runtime_code
exec("x = 1")  # expect: runtime_code
builder = compile  # expect: runtime_code
module = __import__("json")  # expect: runtime_code
builtins.eval("1")  # expect: runtime_code
__builtins__.exec("1")  # expect: runtime_code


class Shape:
    """A method called eval does not change what eval means outside the class."""

    def eval(self):
        return eval("2")  # expect: runtime_code
