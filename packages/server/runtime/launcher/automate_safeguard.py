"""Application-owned reader of generated Python, run before any of it starts.

It reads JSON ``{"files": [{"path", "content"}]}`` from standard input, parses
each file as text with ``ast``, and writes ``{"findings": [...], "overflow": n}``
naming code Auto-Mate refuses to start. It never imports, compiles to run, or
executes its input, and never repeats any of it: a finding carries the file
path it was given, a position, and an entry from the tables below.

This lowers the chance of an accident. It is NOT a boundary: names built from
pieces, ``..`` paths, ``pickle``, and blocked names reached through another
library all get past it. The rule names match SAFEGUARD_RULES in
``packages/core/src/verification/safeguard.ts``; a test compares them.
"""

import ast
import json
import re
import sys
import warnings

RULES = ("network_access", "other_program", "native_code", "runtime_code", "outside_path", "unreadable_code")
MAX_FINDINGS = 200

BLOCKED_MODULES = {
    **dict.fromkeys((
        "socket", "ssl", "socketserver", "http", "urllib.request", "urllib.robotparser", "urllib3", "requests",
        "httpx", "aiohttp", "websocket", "websockets", "ftplib", "smtplib", "poplib", "imaplib", "nntplib",
        "telnetlib", "xmlrpc", "paramiko", "pycurl", "boto3", "botocore", "fsspec", "s3fs", "gcsfs",
    ), "network_access"),
    **dict.fromkeys(("subprocess", "multiprocessing", "pty", "pexpect", "webbrowser"), "other_program"),
    **dict.fromkeys(("ctypes", "_ctypes", "cffi", "numpy.ctypeslib", "numpy.f2py"), "native_code"),
    **dict.fromkeys(("code", "codeop", "marshal"), "runtime_code"),
}
# Single functions and classes. A trailing "*" matches any ending.
BLOCKED_MEMBERS = {
    "asyncio.open_connection": "network_access",
    "asyncio.start_server": "network_access",
    "asyncio.create_subprocess_*": "other_program",
    "concurrent.futures.ProcessPoolExecutor": "other_program",
    **dict.fromkeys((
        "os.system", "os.popen", "os.startfile", "os.fork*", "os.exec*", "os.spawn*", "os.posix_spawn*",
    ), "other_program"),
    "importlib.machinery.ExtensionFileLoader": "native_code",
    **dict.fromkeys((
        "builtins.eval", "builtins.exec", "builtins.compile", "builtins.__import__",
        "types.CodeType", "types.FunctionType",
    ), "runtime_code"),
    **dict.fromkeys(("os.path.expanduser", "os.path.expandvars", "pathlib.Path.home"), "outside_path"),
}
BLOCKED_BUILTINS = ("eval", "exec", "compile", "__import__")
IMPORTLIB_ALLOWED = ("metadata", "resources", "reload")
# Allowed only when called with a literal that names what to load.
LITERAL_LOADERS = ("importlib.import_module", "runpy.run_module", "runpy.run_path")
GETATTR_MODULES = ("os", "builtins", "importlib", "asyncio")
HOME_VARIABLES = ("HOME", "USERPROFILE", "HOMEPATH", "HOMEDRIVE", "APPDATA", "LOCALAPPDATA", "ONEDRIVE")
HOME_METHODS = ("expanduser", "expandvars")

WEB_ADDRESS = re.compile(r"(?:https?|ftp|s3|gs|az):", re.IGNORECASE)
OUTSIDE_TEXT = (
    ("device path", re.compile(r"[\\/]{2}[?.][\\/]")),
    ("network share", re.compile(r"(?:\\\\|//)[^\\/\s]+[\\/][^\\/\s]")),
    ("drive", re.compile(r"[A-Za-z]:[\\/]")),
    ("home folder", re.compile(r"~[\\/]")),
    ("file address", re.compile(r"file:(?!\s)", re.IGNORECASE)),
    ("system folder", re.compile(
        r"/(?:home|Users|etc|tmp|var|mnt|Volumes|root|usr|opt|proc|sys|dev|private|Library|Applications)/")),
)
# Calls that take a path, by how many leading arguments are paths (None: all of them).
PATH_FUNCTIONS = {
    **dict.fromkeys((
        "builtins.open", "io.open", "codecs.open", "os.open", "os.listdir", "os.scandir", "os.walk", "os.mkdir",
        "os.makedirs", "os.remove", "os.unlink", "os.rmdir", "os.removedirs", "os.chdir", "os.stat", "os.access",
        "os.chmod", "os.truncate", "os.readlink", "os.utime", "shutil.rmtree", "shutil.disk_usage",
        "shutil.make_archive", "glob.glob", "glob.iglob", "sqlite3.connect", "zipfile.ZipFile", "tarfile.open",
        "gzip.open", "bz2.open", "lzma.open", "numpy.load", "numpy.save", "numpy.savez", "numpy.savetxt",
        "numpy.loadtxt", "numpy.genfromtxt", "xlsxwriter.Workbook", "jinja2.FileSystemLoader",
    ), 1),
    **dict.fromkeys((
        "os.rename", "os.replace", "os.link", "os.symlink", "shutil.copy", "shutil.copy2", "shutil.copyfile",
        "shutil.copytree", "shutil.move",
    ), 2),
    **dict.fromkeys((
        "os.path.join", "pathlib.Path", "pathlib.PurePath", "pathlib.PosixPath", "pathlib.WindowsPath",
        "pathlib.PurePosixPath", "pathlib.PureWindowsPath",
    ), None),
}
PATH_METHODS = {
    **dict.fromkeys((
        "savefig", "save", "write_html", "write_image", "write_json", "ExcelWriter", "ExcelFile", "load_workbook",
        "symlink_to", "hardlink_to",
    ), 1),
    "joinpath": None,
}
PATH_KEYWORDS = (
    "path", "path_or_buf", "path_or_buffer", "filepath_or_buffer", "io", "excel_writer", "filename", "file",
    "fname", "src", "dst", "dir", "root_dir", "database", "buf",
)

FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)
SCOPES = FUNCTIONS + (ast.Module, ast.ClassDef, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)
JOINED_TEXT = (ast.JoinedStr, ast.TemplateStr)


def match_member(dotted):
    """Return (rule, table entry) for a blocked function or class, or None."""
    for entry, rule in BLOCKED_MEMBERS.items():
        if dotted == entry or (entry.endswith("*") and dotted.startswith(entry[:-1])):
            return rule, entry
    return None


def match_blocked(dotted):
    """Return (rule, table entry) when a dotted name is, or is inside, something blocked."""
    parts = dotted.split(".")[:8]
    prefixes = [".".join(parts[:count]) for count in range(1, len(parts) + 1)]
    for prefix in prefixes:
        if prefix in BLOCKED_MODULES:
            return BLOCKED_MODULES[prefix], prefix
        found = match_member(prefix)
        if found:
            return found
    if len(parts) > 1 and dotted not in LITERAL_LOADERS:
        if parts[0] == "runpy" or (parts[0] == "importlib" and parts[1] not in IMPORTLIB_ALLOWED):
            return "runtime_code", parts[0]
    return None


def star_import_matches(module):
    """List one (rule, entry) per rule among the blocked things directly inside a module."""
    entries = {**BLOCKED_MODULES, **BLOCKED_MEMBERS}
    found = {}
    for entry, rule in entries.items():
        if entry.rpartition(".")[0] == module:
            found.setdefault(rule, entry)
    if module in ("importlib", "runpy"):
        found.setdefault("runtime_code", module)
    return list(found.items())


def outside_kind(text):
    """Name the kind of outside place a text begins with, or None."""
    for kind, pattern in OUTSIDE_TEXT:
        if pattern.match(text):
            return kind
    return None


def literal_text(node):
    """Return a constant's text, reading bytes one-to-one, or None."""
    if not isinstance(node, ast.Constant):
        return None
    if isinstance(node.value, str):
        return node.value
    return node.value.decode("latin-1") if isinstance(node.value, bytes) else None


def argument(call, position, *keywords):
    """Return a call's argument by position or keyword, or None."""
    if len(call.args) > position:
        return call.args[position]
    return next((item.value for item in call.keywords if item.arg in keywords), None)


class FileCheck:
    """Collects findings for one parsed file. Works on the syntax tree only."""

    def __init__(self, path, tree, siblings):
        self.path = path
        self.siblings = siblings
        self.findings = {}
        self.nodes = list(ast.walk(tree))
        self.parents = {}
        self.scopes = {tree: tree}
        self.bindings = {}     # scope -> names bound in it
        self.binding_count = {}
        self.imports = {}      # local name -> dotted names it may stand for
        self.constants = {}    # name -> the one literal it is assigned
        self.reported = set()  # dotted names already reported where they were imported
        self.exempt = set()    # text that is a comment or a search pattern

    def add(self, node, rule, name):
        """Record one finding; the same rule and entry on one line counts once."""
        line, column = getattr(node, "lineno", None), getattr(node, "col_offset", None)
        key = (line, rule, name)
        self.findings.setdefault(key, {
            "path": self.path, "line": line, "column": None if column is None else column + 1,
            "rule": rule, "name": name,
        })

    def run(self):
        """Run every step and return the findings."""
        self.link()
        self.collect_bindings()
        self.check_imports()
        self.collect_assignments()
        self.collect_exempt_text()
        for node in self.nodes:
            if isinstance(node, (ast.Name, ast.Attribute)):
                self.check_reference(node)
            elif isinstance(node, ast.Call):
                self.check_call(node)
            elif isinstance(node, ast.Subscript):
                self.check_environment_key(node.value, node.slice, node)
            elif isinstance(node, (ast.Constant, *JOINED_TEXT)):
                self.check_text(node)
        return list(self.findings.values())

    # -- names -------------------------------------------------------------

    def link(self):
        """Record every node's parent and the scope its names belong to."""
        for node in self.nodes:
            inner = node if isinstance(node, SCOPES) else self.scopes[node]
            outer = set(getattr(node, "decorator_list", ()))
            for child in ast.iter_child_nodes(node):
                self.parents[child] = node
                self.scopes[child] = self.scopes[node] if child in outer else inner
            if isinstance(node, ast.arguments):
                # Defaults hang off `arguments`, so their scope is the one outside the function.
                function = self.parents[node]
                for default in (*node.defaults, *(item for item in node.kw_defaults if item)):
                    self.scopes[default] = self.scopes[function]

    def bind(self, name, scope):
        """Note that a scope gives a name its own meaning."""
        self.bindings.setdefault(scope, set()).add(name)
        self.binding_count[name] = self.binding_count.get(name, 0) + 1

    def collect_bindings(self):
        """Find every name the file defines, by scope."""
        for node in self.nodes:
            scope = self.scopes[node]
            if isinstance(node, ast.Name) and not isinstance(node.ctx, ast.Load):
                parent = self.parents[node]
                value = getattr(parent, "value", None) if isinstance(parent, ast.Assign) else None
                # `eval = eval` does not make the name the file's own.
                if not (isinstance(value, ast.Name) and value.id == node.id):
                    self.bind(node.id, scope)
            elif isinstance(node, ast.arg):
                self.bind(node.arg, scope)
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                self.bind(node.name, scope)
            elif isinstance(node, (ast.ExceptHandler, ast.MatchAs, ast.MatchStar)) and node.name:
                self.bind(node.name, scope)
            elif isinstance(node, ast.alias) and node.name != "*":
                self.bind(node.asname or node.name.split(".")[0], scope)

    def is_own_name(self, node):
        """Whether the file itself defines the name used here. Class bodies are not visible from their methods."""
        scope, first = self.scopes[node], True
        while True:
            if (first or not isinstance(scope, ast.ClassDef)) and node.id in self.bindings.get(scope, ()):
                return True
            if isinstance(scope, ast.Module):
                return False
            scope, first = self.scopes[scope], False

    def resolve(self, node):
        """Return the dotted names an expression such as `os.path.join` may stand for."""
        tail = []
        while isinstance(node, ast.Attribute):
            tail.append(node.attr)
            node = node.value
        if not isinstance(node, ast.Name):
            return []
        if node.id in self.imports:
            bases = self.imports[node.id]
        elif node.id == "__builtins__":
            bases = {"builtins"}
        elif self.is_own_name(node):
            return []
        else:
            bases = {"builtins." + node.id}
        return [".".join([base, *reversed(tail)]) for base in sorted(bases)]

    def collect_assignments(self):
        """Follow names assigned exactly once: to a literal, or to another name for a module or function."""
        for node in self.nodes:
            if isinstance(node, ast.Assign) and len(node.targets) == 1:
                target = node.targets[0]
            elif isinstance(node, (ast.AnnAssign, ast.NamedExpr)):
                target = node.target
            else:
                continue
            if not isinstance(target, ast.Name) or self.binding_count.get(target.id) != 1 or node.value is None:
                continue
            if isinstance(node.value, (ast.Constant, *JOINED_TEXT)):
                self.constants[target.id] = node.value
            elif isinstance(node.value, (ast.Name, ast.Attribute)):
                names = {name for name in self.resolve(node.value) if not match_blocked(name)}
                if names:
                    self.imports.setdefault(target.id, names)

    # -- imports and references ---------------------------------------------

    def check_imports(self):
        """Judge every import and remember what each imported name stands for."""
        for node in self.nodes:
            if isinstance(node, ast.Import):
                for item in node.names:
                    self.report_import(item, item.name)
                    local = item.asname or item.name.split(".")[0]
                    self.imports.setdefault(local, set()).add(item.name if item.asname else local)
            elif isinstance(node, ast.ImportFrom) and not node.level and node.module:
                for item in node.names:
                    if item.name == "*":
                        self.check_star_import(item, node.module)
                        continue
                    dotted = node.module + "." + item.name
                    self.report_import(item, dotted)
                    self.imports.setdefault(item.asname or item.name, set()).add(dotted)

    def check_star_import(self, item, module):
        """A star import counts as using everything blocked in that module."""
        self.report_import(item, module)
        if module not in self.reported:
            for rule, entry in star_import_matches(module):
                self.add(item, rule, entry)
            self.reported.update(entry for entry in BLOCKED_MEMBERS if entry.rpartition(".")[0] == module)
        for entry in (*PATH_FUNCTIONS, *LITERAL_LOADERS, *BLOCKED_MEMBERS, "os.environ", "os.getenv", "os.path"):
            parent, _, name = entry.rpartition(".")
            if parent == module and not entry.endswith("*"):
                self.imports.setdefault(name, set()).add(entry)

    def report_import(self, item, dotted):
        """Report an import of something blocked, once, where it is imported."""
        found = match_blocked(dotted)
        if found:
            self.add(item, *found)
            self.reported.add(dotted)

    def already_reported(self, dotted):
        """Whether the import that brought this name in was itself reported."""
        return any(dotted == name or dotted.startswith(name + ".") for name in self.reported)

    def check_reference(self, node):
        """Judge a use of a name. Only the longest dotted form is judged."""
        parent = self.parents[node]
        if isinstance(parent, ast.Attribute) or not isinstance(node.ctx, ast.Load):
            if not isinstance(node, ast.Attribute) or node.attr not in HOME_METHODS:
                return
        dotted_names = self.resolve(node)
        for dotted in dotted_names:
            if self.already_reported(dotted):
                return
            found = match_blocked(dotted)
            if not found and dotted in LITERAL_LOADERS and not (isinstance(parent, ast.Call) and parent.func is node):
                found = ("runtime_code", dotted)
            if found:
                self.add(node, *found)
                return
        if isinstance(node, ast.Attribute) and node.attr in HOME_METHODS:
            self.add(node, "outside_path", node.attr)

    # -- calls ---------------------------------------------------------------

    def leading_text(self, node):
        """Return the literal text an expression begins with, following one name, or None."""
        for _ in range(1000):
            if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Mod)):
                node = node.left
            elif isinstance(node, JOINED_TEXT):
                node = node.values[0] if node.values else None
            elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "format":
                node = node.func.value
            elif isinstance(node, ast.Name) and node.id in self.constants:
                node = self.constants[node.id]
            else:
                return literal_text(node)
        return None

    def whole_text(self, node):
        """Return an expression's complete literal text, or None when any part is computed."""
        if isinstance(node, ast.Name):
            node = self.constants.get(node.id)
        return literal_text(node)

    def check_call(self, node):
        """Judge the calls whose meaning depends on their arguments."""
        dotted_names = self.resolve(node.func)
        for dotted in dotted_names:
            if dotted in LITERAL_LOADERS:
                self.check_loader(node, dotted)
            elif dotted == "builtins.getattr":
                self.check_getattr(node)
            elif dotted == "os.getenv":
                self.check_environment_key(None, argument(node, 0, "key"), node)
        method = node.func.attr if isinstance(node.func, ast.Attribute) else getattr(node.func, "id", "")
        if isinstance(node.func, ast.Attribute) and method in ("get", "pop", "setdefault"):
            self.check_environment_key(node.func.value, argument(node, 0, "key"), node)
        reads_or_writes = method.startswith(("read_", "to_"))
        if reads_or_writes:
            self.check_web_address(node)
        self.check_path_arguments(node, dotted_names, method, reads_or_writes)

    def check_loader(self, node, dotted):
        """Allow loading a module or file only when a literal names it."""
        if dotted == "runpy.run_path":
            target = self.whole_text(argument(node, 0, "path_name"))
            if target is None or target.replace("\\", "/").removeprefix("./") not in self.siblings:
                self.add(node, "runtime_code", dotted)
            return
        target = self.whole_text(argument(node, 0, "name", "mod_name"))
        if target is None:
            self.add(node, "runtime_code", dotted)
            return
        found = match_blocked(target)
        if found:
            self.add(node, *found)

    def check_getattr(self, node):
        """Block reaching a blocked or computed name on a few modules through getattr."""
        for owner in self.resolve(node.args[0]) if node.args else ():
            if owner not in GETATTR_MODULES:
                continue
            name = self.whole_text(argument(node, 1))
            dotted = f"{owner}.{name}"
            if name is None:
                self.add(node, "runtime_code", "getattr")
            elif match_blocked(dotted) or dotted in LITERAL_LOADERS:
                self.add(node, "runtime_code", "getattr")

    def check_environment_key(self, owner, key, node):
        """Block reading a variable that holds the person's home folder. No owner means `os.getenv`."""
        if owner is not None and "os.environ" not in self.resolve(owner):
            return
        if isinstance(getattr(node, "ctx", None), ast.Store):
            return
        name = (self.whole_text(key) or "").upper()
        if name in HOME_VARIABLES:
            self.add(node, "outside_path", name)

    def check_web_address(self, node):
        """Block a web or cloud address handed straight to a read_* or to_* call."""
        for value in (*node.args, *(item.value for item in node.keywords)):
            if WEB_ADDRESS.match(self.leading_text(value) or ""):
                self.add(value, "network_access", "web address")

    def check_path_arguments(self, node, dotted_names, method, reads_or_writes):
        """Block other absolute paths, but only where a call takes a path."""
        known = next((name for name in dotted_names if name in PATH_FUNCTIONS), None)
        if known:
            count = PATH_FUNCTIONS[known]
        elif reads_or_writes:
            count = 1
        elif method in PATH_METHODS:
            count = PATH_METHODS[method]
        else:
            return
        values = [*node.args[:count], *(item.value for item in node.keywords if item.arg in PATH_KEYWORDS)]
        for value in values:
            text = self.leading_text(value) or ""
            if text.startswith(("/", "\\")) and not outside_kind(text):
                self.add(value, "outside_path", "absolute path")

    # -- text ----------------------------------------------------------------

    def collect_exempt_text(self):
        """Skip docstrings and the pattern argument of re.* and .str.* calls."""
        for node in self.nodes:
            if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant):
                self.exempt.add(node.value)
            if not isinstance(node, ast.Call):
                continue
            func = node.func
            on_text = isinstance(func, ast.Attribute) and isinstance(func.value, ast.Attribute) and func.value.attr == "str"
            if on_text or any(name.startswith("re.") for name in self.resolve(func)):
                pattern = argument(node, 0, "pat", "pattern")
                if pattern is not None:
                    self.exempt.update(ast.walk(pattern))

    def check_text(self, node):
        """Judge a whole literal text, or the start of an f-string, wherever it appears."""
        parent = self.parents[node]
        if node in self.exempt or isinstance(parent, JOINED_TEXT):
            return
        source = node.values[0] if isinstance(node, JOINED_TEXT) and node.values else node
        kind = outside_kind(literal_text(source) or "")
        # In `folder + "/tmp/x"` the text does not begin the path.
        follows = isinstance(parent, ast.BinOp) and isinstance(parent.op, ast.Add) and parent.right is node
        if kind and not (follows and kind == "system folder"):
            self.add(node, "outside_path", kind)


def unreadable(path, error):
    """Describe a file Python cannot parse. It could not run, and must never count as clean."""
    line = getattr(error, "lineno", None)
    return {"path": path, "line": line if isinstance(line, int) and line > 0 else None, "column": None,
            "rule": "unreadable_code", "name": None}


def check_file(path, content, siblings):
    """Parse one file without running it and return its findings."""
    try:
        # Bytes, so an encoding line means here what it will mean when the file runs.
        tree = ast.parse(content.encode("utf-8"))
        return FileCheck(path, tree, siblings).run()
    except (SyntaxError, ValueError, RecursionError, MemoryError) as error:
        return [unreadable(path, error)]


def check_files(files):
    """Check every file and return the bounded report."""
    siblings = {item["path"] for item in files}
    findings = [found for item in files for found in check_file(item["path"], item["content"], siblings)]
    findings.sort(key=lambda item: (item["path"], item["line"] or 0, item["column"] or 0, item["rule"], item["name"] or ""))
    return {"findings": findings[:MAX_FINDINGS], "overflow": max(0, len(findings) - MAX_FINDINGS)}


def main():
    """Read the request from standard input and write the report to standard output."""
    # A warning would print the offending line of the generated code.
    warnings.simplefilter("ignore")
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    sys.stdout.write(json.dumps(check_files(request["files"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
