import os
from pathlib import Path

name = "x"
A = r"C:\Data\sales.csv"  # expect: outside_path
B = "d:/data/sales.csv"  # expect: outside_path
C = f"C:/Users/{name}/sales.csv"  # expect: outside_path
D = "C:" "/Users/x"  # expect: outside_path
E = r"\\server\share\sales.csv"  # expect: outside_path
F = "//server/share/sales.csv"  # expect: outside_path
G = "\\\\?\\C:\\x"  # expect: outside_path
H = "~/sales.csv"  # expect: outside_path
I = "file:///x"  # expect: outside_path
J = "/home/me/sales.csv"  # expect: outside_path
K = b"/etc/passwd"  # expect: outside_path
L = os.path.join("/Users/me", name)  # expect: outside_path
M = Path("/tmp/scratch")  # expect: outside_path
