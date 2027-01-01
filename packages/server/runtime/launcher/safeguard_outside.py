"""What the functions of Python and its libraries give back, for the few that carry a place or an address."""

import re
from urllib.parse import urljoin

from safeguard_model import argument
from safeguard_tables import (
    CODE_ENDINGS, DISGUISES, HOME_PLACES, PANDAS_READERS, SESSION_METHODS, WEB_CALLS, WEB_SESSIONS,
)
from safeguard_text import (
    BUFFER, HIDDEN, OTHER, UNKNOWN, add_text, compute, element, inside, join_path, known, listed, lookup, merge, one,
    parent_of,
)

PATH_TYPES = tuple("pathlib." + name for name in (
    "Path", "PurePath", "PosixPath", "WindowsPath", "PurePosixPath", "PureWindowsPath",
))
# Calls whose answer is their first argument, as far as a place or an address goes.
SAME = (
    "builtins.str", "os.fspath", "os.path.abspath", "os.path.realpath", "os.path.normpath", "os.path.expanduser",
    "os.path.normcase", "shutil.which", "copy.copy", "copy.deepcopy", "contextlib.closing", "contextlib.nullcontext",
    "shutil.make_archive", "urllib.parse.unquote", "sys.intern",
)
SAME_LISTS = ("builtins.list", "builtins.sorted", "builtins.tuple", "builtins.set", "builtins.reversed",
              "builtins.iter", "builtins.frozenset", "collections.deque")
PICKS = ("builtins.next", "builtins.max", "builtins.min", "random.choice")
BUFFERS = ("io.BytesIO", "io.StringIO", "builtins.open", "io.open", "codecs.open", "gzip.open", "bz2.open", "lzma.open",
           "zipfile.ZipFile", "tarfile.open", "pandas.ExcelFile", "pandas.ExcelWriter", "os.fdopen", "io.TextIOWrapper",
           "urllib.request.urlopen")
NUMBERS = tuple("builtins." + name for name in ("int", "float", "len", "sum", "abs", "round", "bool", "range", "print"))
TEMPORARY = ("tempfile.mkdtemp", "tempfile.TemporaryDirectory", "tempfile.NamedTemporaryFile", "tempfile.TemporaryFile",
             "tempfile.mkstemp")
SAME_METHODS = ("resolve", "absolute", "expanduser", "as_posix", "with_suffix", "with_segments", "__str__", "__fspath__",
                "copy", "strip", "rstrip", "lstrip", "casefold", "lower", "encode", "decode", "normalize")
LISTING_METHODS = ("glob", "rglob", "iterdir")
RELATIVE_LINK = re.compile(r"/(?![/\\])[^/\\]|[\w-]+/|\?")
WILD = re.compile(r"[*?\[]")


class OutsideCalls:
    """Reads calls to things the version does not define itself."""

    def __init__(self, values):
        self.values = values

    def read(self, name, module, node):
        """Read a call to an outside function."""
        first = argument(node, 0)
        if name in PATH_TYPES or name == "os.path.join":
            return self.joined(module, node)
        if name in SAME:
            return self.values.read(module, first or argument(node, 0, "path", "cmd", "base_name"))
        if name in SAME_LISTS:
            return self.as_list(self.values.read(module, first)) if first else listed((), False)
        if name in PICKS:
            extra = [self.values.read(module, item) for item in node.args[1:]]
            return merge(element(self.values.read(module, first)), *extra)
        if name in BUFFERS or name.startswith("xlsxwriter."):
            return BUFFER
        if name in WEB_SESSIONS:
            return one("session")
        if name == "urllib.request.Request":
            return one("request")
        if name in NUMBERS or name in WEB_CALLS or name.rpartition(".")[2] in PANDAS_READERS:
            return OTHER
        if name.startswith(DISGUISES) or name.startswith(("operator.", "functools.reduce")):
            return HIDDEN
        reader = READERS.get(name)
        return reader(self, module, node) if reader else self.place(name, module, node)

    def place(self, name, module, node):
        """Read the calls that name a place on the computer."""
        if name in ("os.getcwd", "pathlib.Path.cwd"):
            return inside()
        if name == "pathlib.Path.home":
            return known("~")
        if name == "tempfile.gettempdir":
            return known("%TEMP%")
        if name == "tempfile.mkstemp":
            return listed((OTHER, inside()))
        if name in TEMPORARY:
            return one("inside") if name == "tempfile.mkdtemp" else one("temp", complete=name != "tempfile.TemporaryDirectory")
        if name == "os.path.dirname":
            return parent_of(self.values.read(module, argument(node, 0, "p")))
        if name in ("os.path.basename", "os.path.split", "os.path.relpath", "re.sub"):
            return self.shortened(name, module, node)
        return UNKNOWN

    def shortened(self, name, module, node):
        """Read calls that cut a path. What is left of readable text is worked out or counts as disguised."""
        values = self.values.read(module, node.args[-1] if name == "re.sub" and node.args else argument(node, 0, "p", "path"))
        if name == "os.path.basename":
            return self.values.path_part(values, "name") if any(item.kind == "text" for item in values) else UNKNOWN
        if name == "os.path.split":
            return listed((parent_of(values), UNKNOWN))
        return HIDDEN if any(item.kind == "text" and item.complete for item in values) else UNKNOWN

    def joined(self, module, node):
        """Join the arguments of `Path(...)` and `os.path.join(...)`."""
        answer = None
        for item in node.args:
            part = self.values.read(module, item)
            answer = part if answer is None else join_path(answer, part)
        return known("") if answer is None else answer

    @staticmethod
    def as_list(values):
        """The same items in any order."""
        return merge(*(listed(item.items, False) if item.kind == "seq" else listed((element({item}),), False) for item in values))

    # -- single functions, by name ---------------------------------------------

    def os_getenv(self, module, node):
        """Read an environment variable."""
        return self.values.variable_named(module, argument(node, 0, "key"), argument(node, 1, "default"))

    def os_path_expandvars(self, module, node):
        """Fill in `%APPDATA%` and `$HOME`."""
        found = []
        for item in self.values.read(module, argument(node, 0, "path")):
            if item.kind != "text":
                found.append(frozenset({item}))
                continue
            text = re.sub(r"%(\w+)%|\$\{?(\w+)\}?", lambda match: HOME_PLACES.get((match[1] or match[2]).upper(), match[0]), item.text)
            left = text.replace("%TEMP%", "")
            found.append(HIDDEN if re.search(r"%\w+%|\$\{?\w", left) else known(text, item.complete, item.hidden))
        return merge(*found)

    def os_path_splitext(self, module, node):
        """Split off a file's ending."""
        found = self.values.read(module, argument(node, 0, "p"))
        stems = [known(re.sub(r"\.[^.\\/]*$", "", item.text), item.complete, item.hidden) if item.kind == "text"
                 else frozenset({item}) for item in found]
        return listed((merge(*stems), UNKNOWN))

    def glob_glob(self, module, node):
        """The files a pattern matches are in the folder before its first wildcard."""
        root = argument(node, 99, "root_dir")
        if root is not None:
            return listed((UNKNOWN,), False)
        found = []
        for item in self.values.read(module, argument(node, 0, "pathname")):
            wild = WILD.search(item.text) if item.kind == "text" else None
            found.append(known(item.text[:wild.start()], False, item.hidden) if wild else frozenset({item}))
        return listed((merge(*found),), False)

    def os_scandir(self, module, node):
        """Each entry is in the folder."""
        folder = self.values.read(module, argument(node, 0, "path")) if node.args or node.keywords else inside()
        return listed((join_path(folder, UNKNOWN),), False)

    def os_walk(self, module, node):
        """Each step names a folder, its folders, and its files."""
        top = self.values.read(module, argument(node, 0, "top"))
        names = listed((UNKNOWN,), False)
        return listed((listed((merge(top, join_path(top, UNKNOWN)), names, names)),), False)

    def enumerate(self, module, node):
        """Numbered items."""
        return listed((listed((OTHER, element(self.values.read(module, argument(node, 0, "iterable"))))),), False)

    def zip(self, module, node):
        """Items side by side."""
        return listed((listed([element(self.values.read(module, item)) for item in node.args]),), False)

    def filter(self, module, node):
        """Some of the items."""
        return self.as_list(self.values.read(module, argument(node, 1)))

    def map(self, module, node):
        """Items changed by a function: followed when it is the version's own, or only turns them into paths or text."""
        function = argument(node, 0)
        found = [self.values.returned(item) for item in self.values.uses.definitions(module, function) if not hasattr(item, "bases")]
        if set(module.resolve(function)) & {*SAME, *PATH_TYPES}:
            found.append(element(self.values.read(module, argument(node, 1))))
        return listed((merge(*found) if found else UNKNOWN,), False)

    def itertools_chain(self, module, node):
        """The items of several lists."""
        return listed([element(self.values.read(module, item)) for item in node.args], False)

    def dict(self, module, node):
        """`dict(name=value)`."""
        copied = [lookup(self.values.read(module, item), None) for item in node.args]
        items = [(item.arg, self.values.read(module, item.value)) for item in node.keywords]
        return one("map", items=(*items, *((None, value) for value in copied)))

    def getattr(self, module, node):
        """`getattr(item, "name")` on one of the code's own objects."""
        names = self.values.plain_texts(module, argument(node, 1))
        return merge(*(self.values.read_field(name) for name in names)) if names else UNKNOWN

    def urllib_parse_urljoin(self, module, node):
        """Work out an address from a base and a link, only when both can be read."""
        bases = self.values.plain_texts(module, argument(node, 0, "base"))
        links = self.values.read(module, argument(node, 1, "url"))
        found = []
        for link in links:
            # A link that starts like `rates/` or `/rates` stays on the same site, whatever follows.
            if link.kind != "text" or not (link.complete or RELATIVE_LINK.match(link.text)):
                return UNKNOWN
            found.extend(known(urljoin(base, link.text), link.complete) for base in bases)
        return merge(*found) if found else UNKNOWN

    # -- methods ---------------------------------------------------------------

    def read_method(self, module, node):
        """Read a method call on a value."""
        name = node.func.attr
        owners = self.values.read(module, node.func.value)
        return merge(*(self.method_on(item, name, module, node) for item in owners))

    def method_on(self, item, name, module, node):
        """Read one method on one value."""
        if item.kind in ("text", "inside", "temp"):
            return self.text_method(item, name, module, node)
        if item.kind == "map":
            if name == "items":
                return listed((listed((UNKNOWN, lookup({item}, None))),), False)
            if name in ("get", "pop", "setdefault"):
                default = [self.values.read(module, node.args[1])] if len(node.args) > 1 else []
                return merge(lookup({item}, self.values.plain_texts(module, argument(node, 0)) or None), *default)
            return listed((lookup({item}, None) if name == "values" else element({item}),), False)
        if item.kind == "seq":
            return element({item}) if name in ("pop", "popleft") else listed(item.items, False) if name == "copy" else OTHER
        if item.kind in ("loop", "grows"):
            return one("grows", items=item.items)
        if item.kind == "session" and name in SESSION_METHODS:
            return OTHER
        return one("unknown", hidden=item.hidden)

    def text_method(self, item, name, module, node):
        """Read a method of a text or a path."""
        own = frozenset({item})
        if name == "joinpath":
            for part in node.args:
                own = join_path(own, self.values.read(module, part))
            return own
        if name in ("with_name", "with_stem"):
            return join_path(parent_of(own), self.values.read(module, argument(node, 0, "name", "stem")))
        if name in LISTING_METHODS:
            return listed((join_path(own, UNKNOWN),), False)
        if name == "open":
            return BUFFER
        if item.kind == "text":
            return self.plain_text_method(item, name, module, node)
        return own if name in SAME_METHODS else UNKNOWN

    def plain_text_method(self, item, name, module, node):
        """Read a method of a readable text. One that cannot be worked out may be hiding something."""
        if name == "format":
            return self.values.fill_format(module, item, node)
        if name == "join" and node.args:
            return self.join_list(item, self.values.read(module, node.args[0]))
        given = [self.values.plain_texts(module, part) or ((part.value,) if hasattr(part, "value") and isinstance(part.value, int) else ())
                 for part in node.args]
        if item.complete and all(len(part) == 1 for part in given):
            answer = compute(name, item.text, [part[0] for part in given])
            if answer is not None:
                return answer
        if name in SAME_METHODS:
            return frozenset({item._replace(complete=item.complete and name not in ("strip", "rstrip", "lstrip", "with_suffix"))})
        return one("unknown", hidden=item.hidden or item.complete)

    @staticmethod
    def join_list(separator, values):
        """Read `"/".join(parts)`."""
        found = []
        for item in values:
            if item.kind != "seq" or not item.items:
                found.append(one("unknown", hidden=item.hidden))
                continue
            answer = item.items[0] if item.complete else add_text(element({item}), UNKNOWN)
            for part in item.items[1:] if item.complete else ():
                answer = add_text(add_text(answer, frozenset({separator})), part)
            found.append(answer)
        return merge(*found)


READERS = {
    **dict.fromkeys(("os.getenv", "os.environ.get", "os.environ.pop", "os.environ.setdefault"), OutsideCalls.os_getenv),
    **dict.fromkeys(("glob.glob", "glob.iglob"), OutsideCalls.glob_glob),
    "os.path.expandvars": OutsideCalls.os_path_expandvars,
    "os.path.splitext": OutsideCalls.os_path_splitext,
    "os.scandir": OutsideCalls.os_scandir,
    "os.walk": OutsideCalls.os_walk,
    "itertools.chain": OutsideCalls.itertools_chain,
    "urllib.parse.urljoin": OutsideCalls.urllib_parse_urljoin,
    "builtins.enumerate": OutsideCalls.enumerate,
    "builtins.zip": OutsideCalls.zip,
    "builtins.filter": OutsideCalls.filter,
    "builtins.map": OutsideCalls.map,
    "builtins.dict": OutsideCalls.dict,
    "builtins.getattr": OutsideCalls.getattr,
}


def is_code_file(text):
    """Whether a path names something Python or the computer could load as code."""
    return text.lower().rstrip(". ").endswith(CODE_ENDINGS)
