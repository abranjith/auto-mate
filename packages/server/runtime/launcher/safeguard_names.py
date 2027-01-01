"""Judges every name a file uses: what is never allowed, and ways around the rest."""

import ast
import sys

from safeguard_model import argument, literal_text
from safeguard_places import outside_kind, read_place
from safeguard_tables import (
    ATTACH, BLOCKED_MEMBERS, BLOCKED_MODULES, BORROWED_MODULES, BOTH, CLOSED_MODULES, COMMON_MEMBERS, HOME_PLACES,
    IMPORTLIB_ALLOWED, LITERAL_LOADERS, MODULE_DUNDERS, MODULE_RECEIVERS, OWN_FOLDERS, PATH_CALLS, POWERFUL_MODULES,
    PROGRAM_CALLS, QUERY_CALL, QUIET_LIBRARIES, ROUTE_VARIABLES, SESSION_REFUSED, TELLTALE_ATTRIBUTES, TELLTALE_CALLS,
    TELLTALE_TEXT, WEB_CALLS, WEB_HOSTS, WEB_SESSIONS,
)
from safeguard_calls import HANDING, MAPPING

STARTING_CALLS = {**WEB_CALLS, **WEB_HOSTS, **dict.fromkeys(WEB_SESSIONS), **PROGRAM_CALLS}
CHANGES_PATH = ("sys.path.append", "sys.path.insert", "sys.path.extend")
JOINED_TEXT = (ast.JoinedStr, ast.TemplateStr)


def match_member(dotted):
    """Return (rule, table entry) for a blocked function or class, or None."""
    for entry, rule in BLOCKED_MEMBERS.items():
        if dotted == entry or (entry.endswith("*") and dotted.startswith(entry[:-1])):
            return rule, entry
    return None


def match_blocked(dotted):
    """Return (rule, table entry) when a dotted name is, or is inside, something that is never allowed."""
    parts = dotted.split(".")[:12]
    for count in range(1, len(parts) + 1):
        prefix = ".".join(parts[:count])
        if prefix in BLOCKED_MODULES:
            return BLOCKED_MODULES[prefix], prefix
        found = match_member(prefix)
        if found:
            return found
    if len(parts) > 1 and dotted not in LITERAL_LOADERS:
        if parts[0] == "runpy" or (parts[0] == "importlib" and parts[1] not in IMPORTLIB_ALLOWED):
            return "runtime_code", parts[0]
    return match_borrowed(parts) or match_closed(dotted)


def match_borrowed(parts):
    """Notice a module reached through another library, as in `shutil.os`, and Python's own hidden modules."""
    if parts[0].startswith("_") and parts[0] not in ("__future__", "__main__"):
        return "hidden_route", "private module"
    for index, part in enumerate(parts[1:], 1):
        if part in BORROWED_MODULES and parts[0] != "builtins":
            return "hidden_route", part
        private = part.startswith("_") and len(part) > 1
        if private and parts[0] != "builtins" and (not part.endswith("__") or part == "__dict__"):
            return "hidden_route", "private name" if part != "__dict__" else part
    return None


def match_closed(dotted):
    """Refuse a member of a networking or program library that the tables do not know."""
    for module, (rule, harmless) in CLOSED_MODULES.items():
        if not dotted.startswith(module + "."):
            continue
        member = dotted[len(module) + 1:]
        if dotted in STARTING_CALLS or any(name == dotted or name.startswith(dotted + ".") for name in STARTING_CALLS):
            return None
        if any(member == name or member.startswith(name + ".") or name.startswith(member + ".") for name in harmless):
            return None
        if member.partition(".")[0] in MODULE_DUNDERS or any(dotted.startswith(name + ".") for name in STARTING_CALLS):
            return None
        return rule, module
    return None


class Names:
    """Reads the names of one file. ``notes`` collects the findings."""

    def __init__(self, module, values, uses, notes):
        self.module = module
        self.values = values
        self.uses = uses
        self.notes = notes
        self.exempt = set()    # text that is a comment or a search pattern
        self.called = {node.func.id for node in module.nodes if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)}
        self.imported = set()  # names reported where they were imported

    # -- imports ---------------------------------------------------------------

    def check_import(self, node):
        """Judge an import, once, where it is written."""
        if isinstance(node, ast.Import):
            targets = [(item, item.name) for item in node.names]
        else:
            base = self.module.absolute(node)
            targets = [(item, base if item.name == "*" else f"{base}.{item.name}") for item in node.names]
        for item, dotted in targets:
            for name in self.module.version.outside_names(dotted):
                found = match_blocked(name)
                if item.name == "*" and name in CLOSED_MODULES:
                    found = ("hidden_route", name)
                if found:
                    self.notes.find(item, *found)
                    self.imported.add(name)

    def was_imported(self, dotted):
        """Whether the import that brought this name in was itself reported."""
        return any(dotted == name or dotted.startswith(name + ".") for name in self.imported)

    # -- references ------------------------------------------------------------

    def check_reference(self, node):
        """Judge a use of a name. Only the longest dotted form is judged."""
        parent = self.module.parents[node]
        if isinstance(node, ast.Attribute) and node.attr in TELLTALE_ATTRIBUTES:
            self.notes.find(node, "hidden_route", node.attr)
            return
        names = self.module.resolve(node)
        if isinstance(parent, ast.Attribute) and names:
            return
        if not isinstance(node.ctx, ast.Load):
            self.check_store(node, names)
            return
        for name in names:
            if not self.was_imported(name) and self.judge(node, name, parent):
                return
        if not names and isinstance(node, ast.Attribute):
            self.check_unresolved(node, parent)

    def judge(self, node, name, parent):
        """Judge one outside name where it is used. Returns whether it was refused."""
        called = isinstance(parent, ast.Call) and parent.func is node
        found = match_blocked(name)
        if found and found[1] == "sys.modules" and self.only_forgets(node, parent):
            return False
        if not found and name in LITERAL_LOADERS and not called:
            found = ("runtime_code", name)
        if not found and name in POWERFUL_MODULES and not self.is_followed(node, parent):
            found = ("hidden_route", name)
        if not found and not called and (name in STARTING_CALLS or name in PATH_CALLS or name.startswith("pandas.read_")):
            found = self.judge_uncalled(node, name, parent)
        if not found and called and name in ("builtins.vars", "builtins.locals"):
            at_top = not parent.args and self.module.scopes[parent] is self.module.tree
            if at_top or (parent.args and self.module.resolve(parent.args[0])):
                found = ("hidden_route", name.removeprefix("builtins."))
        if found:
            self.notes.find(node, *found)
        return bool(found)

    def judge_uncalled(self, node, name, parent):
        """A function that reaches the computer may be renamed, but not handed somewhere it cannot be followed."""
        if self.is_followed(node, parent):
            return None
        if isinstance(parent, ast.Call) and getattr(parent.func, "attr", getattr(parent.func, "id", "")) in MAPPING + HANDING:
            if name in PATH_CALLS or name.startswith("pandas.read_"):
                index = parent.args.index(node) + 1 if node in parent.args else 0
                is_map = getattr(parent.func, "attr", getattr(parent.func, "id", "")) in MAPPING
                if 0 < index < len(parent.args):
                    self.notes.mapped(self.module, parent.args[index], name, is_map)
                    return None
        if name in WEB_SESSIONS or isinstance(parent, ast.ExceptHandler):
            return None if not isinstance(parent, ast.Call) else ("network_access", "session")
        for module, (rule, _) in CLOSED_MODULES.items():
            if name.startswith(module + "."):
                return rule, module
        return ("other_program", name) if name in PROGRAM_CALLS else ("outside_path", "file function")

    def is_followed(self, node, parent):
        """Whether a name only gets another name here, so its uses are still seen."""
        if isinstance(parent, (ast.Assign, ast.AnnAssign, ast.NamedExpr)) and parent.value is node:
            targets = parent.targets if isinstance(parent, ast.Assign) else [parent.target]
            return all(isinstance(item, ast.Name) for item in targets)
        if isinstance(parent, ast.Call) and parent.func is not node:
            name = getattr(parent.func, "attr", getattr(parent.func, "id", ""))
            return name in MODULE_RECEIVERS
        return isinstance(parent, (ast.arguments, ast.Attribute, ast.Expr))

    def only_forgets(self, node, parent):
        """Allow a test to forget its own script, as in `sys.modules.pop("main", None)`."""
        place = parent
        if isinstance(parent, ast.Call):
            key = argument(parent, 1 if parent.func is not node else 0)
            fine = parent.func is node and node.attr == "pop" or getattr(parent.func, "attr", "") == "delitem"
        elif isinstance(parent, ast.Subscript):
            key, fine = parent.slice, isinstance(place.ctx, ast.Del)
        else:
            return isinstance(parent, ast.Compare)
        return fine and key is not None and literal_text(key) in self.module.version.modules

    def check_store(self, node, names):
        """Refuse giving an outside function a new meaning, except in tests, which do it to replace one."""
        if self.module.is_test or not isinstance(node, ast.Attribute):
            return
        for name in names:
            if name in STARTING_CALLS or name in PATH_CALLS or name.startswith(("builtins.", "pathlib.", "os.", "pandas.read_")):
                self.notes.find(node, "hidden_route", "replaced function")
        if not names and {item.kind for item in self.values.read(self.module, node.value)} & {"session", "request"}:
            if node.attr in (*SESSION_REFUSED, "full_url", "host", "type", "url"):
                self.notes.find(node, "network_access", "changed address")

    def check_unresolved(self, node, parent):
        """Judge a member of something that could not be followed, by names nothing ordinary uses."""
        called = isinstance(parent, ast.Call) and parent.func is node
        if self.uses.definitions(self.module, node):
            return
        if called and node.attr in TELLTALE_CALLS:
            self.notes.find(node, TELLTALE_CALLS[node.attr], node.attr)
        owner = node.value
        if isinstance(owner, ast.Attribute) and node.attr in BORROWED_MODULES.get(owner.attr, ()) and node.attr not in COMMON_MEMBERS:
            self.notes.find(node, "hidden_route", owner.attr)
        if node.attr in SESSION_REFUSED and any(item.kind == "session" for item in self.values.read(self.module, owner)):
            self.notes.find(node, "network_access", node.attr)

    def check_session(self, node):
        """A website session must stay where its uses can be seen."""
        if not isinstance(getattr(node, "ctx", None), (ast.Load, type(None))):
            return
        if not any(item.kind == "session" for item in self.values.read(self.module, node)):
            return
        parent = self.module.parents[node]
        if isinstance(parent, ast.keyword):
            parent = self.module.parents[parent]
        if isinstance(parent, ast.Call) and parent.func is not node:
            name = getattr(parent.func, "attr", getattr(parent.func, "id", ""))
            if self.uses.definitions(self.module, parent.func) or name in ("isinstance", "closing", "print", "type", "hasattr"):
                return
            self.notes.find(node, "network_access", "session")
        elif isinstance(parent, (ast.List, ast.Tuple, ast.Set, ast.Dict, ast.Starred)):
            self.notes.find(node, "network_access", "session")

    # -- calls whose meaning depends on their arguments --------------------------

    def check_call(self, node):
        """Judge loaders, `getattr`, text that holds code, and changes to what Python loads."""
        for name in self.module.resolve(node.func):
            if name in LITERAL_LOADERS:
                self.check_loader(node, name)
            elif name in ("builtins.getattr", "builtins.setattr", "builtins.delattr"):
                self.check_getattr(node, name)
            elif name in ("operator.attrgetter", "operator.methodcaller"):
                self.check_names_as_text(node, [self.texts(item) for item in node.args[:1]])
            elif name in CHANGES_PATH:
                self.check_search_path(node, node.args[-1] if node.args else None)
            elif name == "os.chdir":
                self.only_inside(node, argument(node, 0, "path"), "outside_path", name)
            elif name in ("os.environ.setdefault", "os.putenv"):
                self.check_variable(node, argument(node, 0), argument(node, 1))
            elif name == "numpy.load":
                allowed = argument(node, 2, "allow_pickle")
                if allowed is not None and not (isinstance(allowed, ast.Constant) and allowed.value is False):
                    self.notes.find(node, "runtime_code", "allow_pickle")
        method = getattr(node.func, "attr", "")
        if method in ("query", "eval") and node.args:
            if any(item.hidden or QUERY_CALL.search(item.text) for item in self.values.read(self.module, node.args[0])):
                self.notes.find(node, "hidden_route", method)

    def texts(self, node):
        """Every text an argument may be, or an empty tuple when it cannot be read."""
        return self.values.plain_texts(self.module, node)

    def check_loader(self, node, name):
        """Allow loading a module or file only when readable text names it."""
        if name == "runpy.run_path":
            targets = self.texts(argument(node, 0, "path_name"))
            paths = {module.path for module in self.module.version.modules.values()}
            if not targets or any(text.replace("\\", "/").removeprefix("./") not in paths for text in targets):
                self.notes.find(node, "runtime_code", name)
            return
        targets = self.texts(argument(node, 0, "name", "mod_name"))
        if not targets:
            self.notes.find(node, "runtime_code", name)
        for target in targets:
            powerful = target in POWERFUL_MODULES or target in CLOSED_MODULES
            found = match_blocked(target) or (("hidden_route", target) if powerful else None)
            if found:
                self.notes.find(node, *found)

    def check_getattr(self, node, name):
        """Refuse a computed name on an outside module, and a computed name whose result is called."""
        owner, texts = argument(node, 0), self.texts(argument(node, 1))
        outside = self.module.resolve(owner)
        if name != "builtins.getattr":
            if outside and not self.module.is_test:
                self.notes.find(node, "hidden_route", "setattr")
            return
        if outside and not texts:
            self.notes.find(node, "hidden_route", "getattr")
        elif outside:
            names = {found for base in outside for text in texts for found in self.module.version.outside_names(f"{base}.{text}")}
            if any(match_blocked(item) or item in LITERAL_LOADERS for item in names):
                self.notes.find(node, "hidden_route", "getattr")
        elif any(text in TELLTALE_ATTRIBUTES for text in texts) or (not texts and self.result_is_called(node)):
            self.notes.find(node, "hidden_route", "getattr")

    def result_is_called(self, node):
        """Whether what `getattr` finds is called, or searched again."""
        parent = self.module.parents[node]
        if isinstance(parent, ast.Call):
            return parent.func is node or "builtins.getattr" in self.module.resolve(parent.func)
        if isinstance(parent, ast.Assign):
            return any(isinstance(item, ast.Name) and item.id in self.called for item in parent.targets)
        return False

    def check_names_as_text(self, node, groups):
        """Judge names given as text, as in `operator.attrgetter("os.system")`."""
        for texts in groups:
            parts = {part for text in texts for part in text.split(".")}
            if not texts or parts & {*TELLTALE_ATTRIBUTES, *TELLTALE_CALLS, *BORROWED_MODULES}:
                self.notes.find(node, "hidden_route", "attrgetter")

    def check_search_path(self, node, value):
        """Python may look for code only in the version's own folder."""
        self.only_inside(node, value, "runtime_code", "sys.path")

    def only_inside(self, node, value, rule, name):
        """Refuse anything but a place in the run's own folders."""
        for item in self.values.read(self.module, value):
            fine = item.kind in ("inside", "temp") and item.depth >= 0
            fine = fine or (item.kind == "text" and read_place(item.text, item.complete)[0] == "inside")
            if item.hidden or not (fine or (self.module.is_test and item.kind == "unknown")):
                self.notes.find(node, rule, name)
                return

    def check_variable(self, node, key, value):
        """Judge setting an environment variable that changes where code connects, loads from, or works."""
        for text in self.texts(key):
            if text.upper() in ROUTE_VARIABLES:
                self.notes.find(node, ROUTE_VARIABLES[text.upper()], text.upper())
            elif text.upper() in (*OWN_FOLDERS, *HOME_PLACES) and not self.module.is_test:
                self.only_inside(node, value, "outside_path", text.upper())

    def check_subscript(self, node):
        """Judge `os.environ["NAME"] = value`."""
        if isinstance(node.ctx, ast.Store) and "os.environ" in self.module.resolve(node.value):
            self.check_variable(node, node.slice, getattr(self.module.parents[node], "value", None))

    # -- text and file names -----------------------------------------------------

    def collect_exempt_text(self):
        """Skip docstrings and the pattern argument of re.* and .str.* calls."""
        for node in self.module.nodes:
            if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant):
                self.exempt.add(node.value)
            if not isinstance(node, ast.Call):
                continue
            func = node.func
            on_text = isinstance(func, ast.Attribute) and isinstance(func.value, ast.Attribute) and func.value.attr == "str"
            if on_text or any(name.startswith("re.") for name in self.module.resolve(func)):
                pattern = argument(node, 0, "pat", "pattern")
                if pattern is not None:
                    self.exempt.update(ast.walk(pattern))

    def check_text(self, node):
        """Judge a whole literal text, or the start of an f-string, that nothing else has accounted for."""
        text = literal_text(node)
        if text and node not in self.exempt:
            if TELLTALE_TEXT.search(text):
                self.notes.find(node, "hidden_route", "special name in text")
            if ATTACH.search(text):
                self.notes.find(node, "outside_path", "ATTACH")
        parent = self.module.parents[node]
        if node in self.exempt or isinstance(parent, JOINED_TEXT):
            return
        source = node.values[0] if isinstance(node, JOINED_TEXT) and node.values else node
        text = literal_text(source) or ""
        kind = outside_kind(text)
        # In `folder + "/tmp/x"` the text does not begin the path.
        follows = isinstance(parent, ast.BinOp) and isinstance(parent.op, ast.Add) and parent.right is node
        if not kind or source in self.values.read_text or (follows and kind == "system folder") or self.is_label(node):
            return
        rule, target = read_place(text, source is node, self.notes.data_folders)
        if rule == "folder":
            self.notes.use(node, rule, target, BOTH)
        else:
            self.notes.find(node, rule, target)

    def is_label(self, node):
        """Whether text is only data for an included library, or is printed or compared."""
        parent = self.module.parents[node]
        while isinstance(parent, (ast.List, ast.Tuple, ast.Dict, ast.Set, ast.keyword, *JOINED_TEXT)):
            parent = self.module.parents[parent]
        if isinstance(parent, ast.Call):
            return any(name.split(".")[0] in QUIET_LIBRARIES or name == "builtins.print" for name in self.module.resolve(parent.func))
        return isinstance(parent, ast.Compare)

    def check_file_name(self):
        """A file named like one of Python's own modules would take its place."""
        top = self.module.name.split(".")[0]
        if top in sys.stdlib_module_names or top in QUIET_LIBRARIES:
            self.notes.find(None, "hidden_route", "file name")
