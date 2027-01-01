"""The code being read, as syntax trees with their names resolved. Nothing here runs it.

``CodeVersion`` holds every file of one version. ``Module`` answers two
questions about a file: what a name was given (its bindings), and which outside
module or function an expression such as ``o.path.join`` stands for.
"""

import ast
import posixpath
from collections import namedtuple

from safeguard_tables import SAME_NAMES

FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)
SCOPES = FUNCTIONS + (ast.Module, ast.ClassDef, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)
JOINED_TEXT = (ast.JoinedStr, ast.TemplateStr)
# A version that takes more than this to follow is refused as unreadable, never passed.
MAX_STEPS = 400_000
# How a name got its value: kind, the node that gave it, and the path through any unpacking.
Binding = namedtuple("Binding", "kind node unpack", defaults=((),))


def canonical(dotted):
    """Give the many names of one function a single spelling."""
    for other, usual in SAME_NAMES:
        if dotted.startswith(other):
            dotted = usual + dotted[len(other):]
    last = dotted.rpartition(".")[2]
    if dotted.startswith("pandas.") and (last.startswith("read_") or last in ("ExcelFile", "ExcelWriter")):
        return "pandas." + last
    return dotted


def literal_text(node):
    """Return a constant's text, reading bytes one-to-one, or None."""
    if not isinstance(node, ast.Constant):
        return None
    if isinstance(node.value, str):
        return node.value
    return node.value.decode("latin-1") if isinstance(node.value, bytes) else None


def argument(call, position, *keywords):
    """Return a call's argument by position or keyword, or None."""
    if len(call.args) > position and not any(isinstance(item, ast.Starred) for item in call.args[:position + 1]):
        return call.args[position]
    return next((item.value for item in call.keywords if item.arg in keywords), None)


def is_test_file(path):
    """Whether pytest, and not the run a person approves, loads this file."""
    name = posixpath.basename(path)
    return name == "conftest.py" or name.startswith("test_") or name.endswith("_test.py")


class Module:
    """One parsed file."""

    def __init__(self, path, tree, version):
        self.path = path
        self.tree = tree
        self.version = version
        self.is_test = is_test_file(path)
        self.name = path.replace("\\", "/").removesuffix(".py").removesuffix("/__init__").replace("/", ".")
        self.nodes = list(ast.walk(tree))
        self.parents = {}
        self.scopes = {tree: tree}
        self.bindings = {}    # (scope, name) -> [Binding]
        self.elsewhere = {}   # (function, name) -> the scope a `global` or `nonlocal` points to
        self.stars = []       # modules imported with *
        self.link()
        for node in self.nodes:
            if isinstance(node, (ast.Global, ast.Nonlocal)):
                self.note_elsewhere(node)
        for node in self.nodes:
            self.collect(node)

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

    def note_elsewhere(self, node):
        """Remember that a function changes a name that lives outside it."""
        scope = self.scopes[node]
        outer = self.tree if isinstance(node, ast.Global) or scope is self.tree else self.scopes[scope]
        for name in node.names:
            self.elsewhere[(scope, name)] = outer

    def bind(self, scope, name, binding):
        """Note one way a name gets its value."""
        while (scope, name) in self.elsewhere:
            scope = self.elsewhere[(scope, name)]
        self.bindings.setdefault((scope, name), []).append(binding)

    def collect(self, node):
        """Record what this node binds."""
        scope = self.scopes[node]
        if isinstance(node, ast.Assign):
            for target in node.targets:
                self.bind_target(target, "value", node.value)
        elif isinstance(node, (ast.AnnAssign, ast.NamedExpr)) and node.value is not None:
            self.bind_target(node.target, "value", node.value)
        elif isinstance(node, ast.AugAssign):
            self.bind_target(node.target, "changed", node)
        elif isinstance(node, (ast.For, ast.AsyncFor, ast.comprehension)):
            self.bind_target(node.target, "item", node.iter)
        elif isinstance(node, ast.withitem) and node.optional_vars is not None:
            self.bind_target(node.optional_vars, "with", node.context_expr)
        elif isinstance(node, ast.arg):
            self.bind(scope, node.arg, Binding("parameter", node))
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            self.bind(scope, node.name, Binding("definition", node))
        elif isinstance(node, (ast.ExceptHandler, ast.MatchAs, ast.MatchStar)) and node.name:
            self.bind(scope, node.name, Binding("other", node))
        elif isinstance(node, ast.Import):
            for item in node.names:
                name = item.asname or item.name.split(".")[0]
                self.bind(scope, name, Binding("import", item, item.name if item.asname else name))
        elif isinstance(node, ast.ImportFrom):
            self.collect_from(node, scope)

    def collect_from(self, node, scope):
        """Record the names of a `from … import …`."""
        module = self.absolute(node)
        for item in node.names:
            if item.name == "*":
                self.stars.append(module)
            else:
                self.bind(scope, item.asname or item.name, Binding("import", item, f"{module}.{item.name}".strip(".")))

    def absolute(self, node):
        """The full name of the module a `from` import names."""
        if not node.level:
            return node.module or ""
        package = self.name.split(".")[:-node.level]
        return ".".join([*package, *([node.module] if node.module else [])])

    def bind_target(self, target, kind, node, unpack=()):
        """Record an assignment target, going into tuples. An attribute is recorded for the whole version."""
        if isinstance(target, (ast.Tuple, ast.List)):
            starred = any(isinstance(item, ast.Starred) for item in target.elts)
            for index, item in enumerate(target.elts):
                self.bind_target(item, kind, node, (*unpack, None if starred else index))
        elif isinstance(target, ast.Starred):
            self.bind_target(target.value, "other", node)
        elif isinstance(target, ast.Name):
            self.bind(self.scopes[target], target.id, Binding(kind, node, unpack))
        elif isinstance(target, ast.Attribute):
            self.version.attributes.setdefault(target.attr, []).append((self, Binding(kind, node, unpack)))

    def find(self, node):
        """Return the scope and bindings of a name where it is used. Class bodies are not visible from their methods."""
        scope, first = self.scopes[node], True
        while True:
            actual = self.elsewhere.get((scope, node.id), scope)
            if (first or not isinstance(scope, ast.ClassDef)) and (actual, node.id) in self.bindings:
                return actual, self.bindings[(actual, node.id)]
            if isinstance(scope, ast.Module):
                return None, []
            scope, first = self.scopes[scope], False

    def resolve(self, node):
        """Return the dotted outside names an expression may stand for, such as `os.path.join`."""
        if not isinstance(node, (ast.Name, ast.Attribute, ast.Call)):
            return ()
        if isinstance(node, ast.Name):
            scope, bindings = self.find(node)
            return self.version.once(("name", self, scope, node.id), lambda: self.resolve_name(node, bindings), ())
        return self.version.once(("names", node), lambda: self.resolve_member(node), ())

    def resolve_member(self, node):
        """Resolve `base.name`, and `getattr(base, "name")` when the name can be read."""
        if isinstance(node, ast.Attribute):
            owner, tails = node.value, (node.attr,)
        elif len(node.args) > 1 and "builtins.getattr" in self.resolve(node.func):
            owner, tails = node.args[0], self.version.values.plain_texts(self, node.args[1])
        else:
            return ()
        names = {f"{base}.{tail}" for base in self.resolve(owner) for tail in tails}
        return tuple(sorted({name for dotted in names for name in self.version.outside_names(dotted)}))

    def resolve_name(self, node, bindings):
        """Return what a bare name stands for."""
        if bindings:
            return tuple(sorted({name for binding in bindings for name in self.resolve_binding(binding)}))
        if node.id == "__builtins__":
            return ("builtins",)
        starred = {name for module in self.stars if module for name in self.version.outside_names(f"{module}.{node.id}")}
        return tuple(sorted(starred | {"builtins." + node.id}))

    def resolve_binding(self, binding):
        """Return the outside names one binding may give."""
        if binding.kind == "import":
            return self.version.outside_names(binding.unpack)
        if binding.kind == "value" and not binding.unpack:
            return self.resolve(binding.node)
        if binding.kind == "parameter":
            return self.resolve(self.default_of(binding.node))
        return ()

    def default_of(self, node):
        """Return a parameter's default value, or None."""
        group = self.parents[node]
        positional = [*group.posonlyargs, *group.args]
        if node in positional:
            index = positional.index(node) - len(positional) + len(group.defaults)
            return group.defaults[index] if index >= 0 else None
        return group.kw_defaults[group.kwonlyargs.index(node)] if node in group.kwonlyargs else None


class CodeVersion:
    """Every readable file of one version."""

    def __init__(self, data_folders=()):
        self.data_folders = tuple(data_folders)
        self.modules = {}      # dotted name -> Module
        self.attributes = {}   # attribute name -> [(Module, Binding)]
        self.values = None     # the value reader, set once every file is parsed
        self.answers = {}
        self.busy = set()
        self.cycles = 0
        self.steps = 0

    def add(self, path, tree):
        """Add one parsed file."""
        module = Module(path, tree, self)
        self.modules[module.name] = module
        return module

    def own(self, dotted):
        """Split a dotted name into one of the version's own modules and the rest, or (None, dotted)."""
        parts = dotted.split(".")
        for count in range(len(parts), 0, -1):
            module = self.modules.get(".".join(parts[:count]))
            if module:
                return module, ".".join(parts[count:])
        return None, dotted

    def outside_names(self, dotted):
        """Follow a name through the version's own files to the outside names it may stand for."""
        module, rest = self.own(dotted)
        if module is None:
            return (canonical(dotted),)
        first, _, tail = rest.partition(".")

        def follow():
            bindings = module.bindings.get((module.tree, first), ())
            return tuple(sorted({name for binding in bindings for name in module.resolve_binding(binding)}))

        names = self.once(("own", module, first), follow, ())
        return tuple(canonical(f"{name}.{tail}" if tail else name) for name in names)

    def once(self, key, work, unknown):
        """Work something out once. A question that depends on itself gets `unknown`, and only whole answers are kept."""
        if key in self.answers:
            return self.answers[key]
        if key in self.busy:
            self.cycles += 1
            return unknown
        self.steps += 1
        if self.steps > MAX_STEPS:
            raise RecursionError("too much to follow")
        before = self.cycles
        self.busy.add(key)
        try:
            answer = work()
        finally:
            self.busy.discard(key)
        if self.cycles == before or not self.busy:
            self.answers[key] = answer
        return answer
