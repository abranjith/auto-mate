"""What an expression may be worth, as far as it can be read, and how such values combine.

A value is one of:

* ``text``: readable from its start. ``complete`` is false when more follows
  that cannot be read.
* ``inside``: a place in the run's own folders, ``depth`` levels down.
* ``seq`` and ``map``: a list or dictionary written in the code. ``complete``
  means the order is known; ``depth`` 1 means at least the first item is.
* ``session``, ``buffer``, ``object``, ``none``, ``other``: a website session,
  an open file, one of the code's own objects, ``None``, or something else that
  is not a place.
* ``unknown``: cannot be read. ``hidden`` marks a part the code disguises.
* ``loop`` and ``grows``: a value that depends on itself. They are replaced
  before an answer is used.
"""

import re
from collections import namedtuple

from safeguard_places import is_absolute

Value = namedtuple("Value", "kind text complete depth hidden items", defaults=("", True, 0, False, ()))
MAX_VALUES = 64
MAX_TEXT = 10_000


def one(kind, **fields):
    """A set with a single value."""
    return frozenset({Value(kind, **fields)})


UNKNOWN = one("unknown")
HIDDEN = one("unknown", hidden=True)
OTHER = one("other")
NOTHING = one("none")
BUFFER = one("buffer")


def known(text, complete=True, hidden=False):
    """One readable text."""
    return one("text", text=text[:MAX_TEXT], complete=complete and len(text) <= MAX_TEXT, hidden=hidden)


def inside(depth=0, hidden=False, text=""):
    """A place in the run's own folders. ``text`` is its last readable part."""
    return one("inside", depth=depth, hidden=hidden, text=text)


def listed(items, exact=True):
    """A list whose items are sets of values."""
    return one("seq", items=tuple(items), complete=exact)


def merge(*groups):
    """Join sets of values. Too many to follow counts as unknown."""
    merged = frozenset().union(*groups)
    return merged if len(merged) <= MAX_VALUES else (HIDDEN if any(item.hidden for item in merged) else UNKNOWN)


def combine(left, right, pair):
    """Apply a two-value function to every pairing. `None` cannot be joined, so it is not the value used."""
    left, right = (frozenset(item for item in side if item.kind != "none") or side for side in (left, right))
    if len(left) * len(right) > MAX_VALUES * 4:
        return UNKNOWN
    return merge(*(pair(a, b) for a in left for b in right))


def settle(values, key):
    """Replace a value's references to itself: whatever it grew from now has an unreadable end."""
    grew = any(item.kind == "grows" and key in item.items for item in values)
    kept = {item for item in values if not (item.kind in ("loop", "grows") and key in item.items)}
    if grew:
        kept = {item._replace(complete=False) if item.kind == "text" else item for item in kept}
    return frozenset(kept) or UNKNOWN


def add_text(left, right):
    """Join two sets of values end to end, as `+` and f-strings do."""
    return combine(left, right, add_pair)


def add_pair(a, b):
    """Join two values end to end."""
    if a.kind in ("loop", "grows"):
        return one("grows", items=a.items)
    if a.kind == "text":
        if not a.complete:
            return frozenset({a._replace(hidden=a.hidden or b.hidden)})
        if b.kind == "text":
            return known(a.text + b.text, b.complete, a.hidden or b.hidden)
        if not a.text and b.kind in ("inside", "unknown"):
            return frozenset({b})
        return known(a.text, False, a.hidden or b.hidden)
    if a.kind in ("inside", "temp"):
        return add_inside(a, b)
    if a.kind == "seq" and b.kind == "seq":
        return listed((*a.items, *b.items), a.complete and b.complete)
    return known("", False, a.hidden or b.hidden) if a.kind != "unknown" else one("unknown", hidden=a.hidden or b.hidden)


def add_inside(a, b):
    """Add an ending to a place in the run's folders. `folder + "_old"` is beside the folder, not in it."""
    if b.kind != "text":
        return inside(a.depth, a.hidden or b.hidden)
    parts = re.split(r"[\\/]+", b.text)
    depth = walk_depth(a.depth - (1 if parts[0] and a.depth == 0 else 0), parts[1:])
    return inside(depth, a.hidden or b.hidden, a.text + b.text if b.complete else "")


def walk_depth(depth, parts):
    """Follow the parts of a path. Going above the run's folder even once stays visible."""
    if depth < 0:
        return -99
    for part in parts:
        depth = depth - 1 if part.strip() == ".." else depth + (part not in ("", "."))
        if depth < 0:
            return -99
    return depth


def join_path(left, right):
    """Join two sets of values as path parts."""
    return combine(left, right, join_pair)


def join_pair(a, b):
    """Join two values as path parts. An absolute second part replaces the first, as it does in Python."""
    hidden = a.hidden or b.hidden
    if b.kind in ("inside", "temp"):
        return frozenset({b})
    if b.kind == "text" and is_absolute(b.text):
        return frozenset({b._replace(hidden=hidden)})
    if a.kind in ("loop", "grows"):
        return one("grows", items=a.items)
    if a.kind in ("inside", "temp"):
        if b.kind != "text":
            return inside(a.depth + 1, hidden)
        return inside(walk_depth(a.depth, re.split(r"[\\/]+", b.text)), hidden, b.text if b.complete else "")
    if a.kind != "text":
        return one("unknown", hidden=hidden)
    if not a.complete:
        return frozenset({a._replace(hidden=hidden)})
    separator = "" if not a.text or a.text.endswith(("/", "\\")) else "\\" if "\\" in a.text else "/"
    if b.kind == "text":
        return known(a.text + separator + b.text, b.complete, hidden)
    return known(a.text + separator, False, hidden) if a.text else one("unknown", hidden=hidden)


def parent_of(values, levels=1):
    """Go up from each place."""
    found = set()
    for item in values:
        if item.kind in ("inside", "temp"):
            found |= inside(-99 if item.depth - levels < 0 else item.depth - levels, item.hidden)
        elif item.kind == "text":
            text = item.text
            for _ in range(levels):
                text = re.sub(r"(?<=[^\\/:])[\\/]+[^\\/]*$|(?<=[\\/])[^\\/]+[\\/]*$|^[^\\/:~]+$", "", text)
            found |= known(text, item.complete, item.hidden)
        else:
            found |= one("unknown", hidden=item.hidden)
    return frozenset(found)


def element(values, index=None):
    """One item of a list: the exact one when the position is known, otherwise any of them."""
    found = []
    for item in values:
        if item.kind == "seq" and item.items:
            exact = item.complete and isinstance(index, int) and -len(item.items) <= index < len(item.items)
            found.append(item.items[index] if exact else merge(*item.items))
        elif item.kind == "map":
            found.append(merge(UNKNOWN, *(known(key) for key, _ in item.items if key is not None)))
        elif item.kind == "text" and item.complete and isinstance(index, int) and -len(item.text) <= index < len(item.text):
            found.append(known(item.text[index]))
        elif item.kind in ("loop", "grows"):
            found.append(one("grows", items=item.items))
        else:
            found.append(one("unknown", hidden=item.hidden or item.kind == "text"))
    return merge(*found) if found else UNKNOWN


def lookup(values, keys):
    """A dictionary's value for readable keys, or any of its values."""
    found = []
    for item in values:
        if item.kind != "map":
            found.append(element({item}))
            continue
        exact = keys is not None and not any(key is None for key, _ in item.items)
        picked = [value for key, value in item.items if not exact or key in keys]
        found.append(merge(*picked) if picked else OTHER if exact else UNKNOWN)
    return merge(*found) if found else UNKNOWN


# Text methods that are safe to work out, because every part is already readable.
COMPUTED = (
    "strip", "lstrip", "rstrip", "lower", "upper", "title", "capitalize", "swapcase", "casefold", "replace", "split",
    "rsplit", "splitlines", "partition", "rpartition", "removeprefix", "removesuffix", "zfill",
)


def compute(method, text, arguments):
    """Run a harmless text method on readable text, or return None when it does not apply."""
    if method in ("encode", "decode"):
        return known(text)
    if method not in COMPUTED or len(text) > 2_000 or any(len(str(item)) > 200 for item in arguments):
        return None
    try:
        answer = getattr(text, method)(*arguments)
    except (TypeError, ValueError):
        return None
    return known(answer) if isinstance(answer, str) else listed(tuple(known(part) for part in answer))
