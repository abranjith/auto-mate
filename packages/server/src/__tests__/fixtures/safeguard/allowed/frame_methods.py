import pandas as pd

frame = pd.DataFrame({"a": [1], "b": [2], "path": ["x/y"]})
frame.eval("c = a + b", inplace=True)
print(frame.query("a > 0"), pd.eval("1 + 1"))
print(frame["path"].str.split("/").str[0], "a/b".split("/"), "/", "/".join(["a", "b"]))
print(frame["path"].str.replace("/", "-"), frame.to_csv(sep="/"))
