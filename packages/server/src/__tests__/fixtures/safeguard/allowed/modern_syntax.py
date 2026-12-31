x = 15.
try:
    value = int("x")
except ValueError, KeyError:
    value = 0
match value:
    case 0:
        print(f"{x:.2f}", t"{value}")
type Row = dict[str, int]
