"""Finds the version's own functions and classes, and every place that uses them.

A value is often written in one place and used in another, as in
``fetch("https://example.org")``. This follows it into the function.
"""

import ast
from collections import namedtuple

from safeguard_model import FUNCTIONS, argument

# One use: the file, the call, where the function's own arguments start in it, and whether it gets items of a list.
Use = namedtuple("Use", "module call offset mapped")
ESCAPED = Use(None, None, 0, False)
STORED = Use(None, None, 1, False)
MAPPING = ("map", "imap", "imap_unordered", "map_async")
HANDING = ("submit", "to_thread", "partial", "run_in_executor", "apply_async", "call_soon", "start_new_thread")
# Decorators that leave a function's arguments and results as they are.
PLAIN_DECORATORS = ("functools.", "contextlib.", "pytest.", "dataclasses.", "builtins.staticmethod",
                    "builtins.classmethod", "builtins.property", "typing.", "abc.", "atexit.", "warnings.")
DEFINITIONS = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)


class Uses:
    """An index of the version's own functions, classes, and where each is used."""

    def __init__(self, version):
        self.version = version
        self.methods = {}   # method name -> [(module, function)]
        self.where = {}     # function -> module
        self.results = {}   # function -> [its return and yield nodes]
        self.uses = None
        self.open_calls = []   # calls of something picked from a list or handed over, so it has no name of its own
        for module in version.modules.values():
            for node in module.nodes:
                self.note(module, node)

    def note(self, module, node):
        """Record a definition, or what a function gives back."""
        if isinstance(node, (*FUNCTIONS, ast.ClassDef)):
            self.where[node] = module
            if not isinstance(node, ast.Lambda) and isinstance(module.scopes[node], ast.ClassDef):
                self.methods.setdefault(node.name, []).append(node)
        elif isinstance(node, (ast.Return, ast.Yield, ast.YieldFrom)):
            self.results.setdefault(module.scopes[node], []).append(node)

    def definitions(self, module, node):
        """Return the own functions and classes an expression may stand for."""
        if isinstance(node, ast.Lambda):
            return (node,)
        if not isinstance(node, (ast.Name, ast.Attribute)):
            return ()
        return self.version.once(("definitions", node), lambda: self.look_up(module, node), ())

    def look_up(self, module, node):
        """Work out `definitions` for a name or an attribute."""
        if isinstance(node, ast.Name):
            return self.from_bindings(module, module.find(node)[1])
        target = self.own_target(module, node)
        if target:
            return self.from_bindings(*target)
        return () if module.resolve(node.value) else tuple(self.methods.get(node.attr, ()))

    def from_bindings(self, module, bindings):
        """Return the definitions behind a name's bindings."""
        found = []
        for binding in bindings:
            if binding.kind == "definition":
                found.append(binding.node)
            elif binding.kind == "value" and not binding.unpack:
                found.extend(self.definitions(module, binding.node))
            elif binding.kind == "parameter":
                found.extend(self.own_class(module, binding.node))
            elif binding.kind == "import":
                other, rest = self.version.own(binding.unpack)
                if other and rest and "." not in rest:
                    found.extend(self.version.once(
                        ("own definitions", other, rest),
                        lambda other=other, rest=rest: self.from_bindings(other, other.bindings.get((other.tree, rest), ())), ()))
        return tuple(found)

    def own_class(self, module, node):
        """For `cls` in a class method, return the class."""
        function = module.parents[module.parents[node]]
        owner = module.scopes[function]
        first = [*function.args.posonlyargs, *function.args.args][:1]
        is_class = node in first and isinstance(owner, ast.ClassDef) and self.has_decorator(function, "builtins.classmethod")
        return (owner,) if is_class else ()

    def own_target(self, module, node):
        """For `settings.URL`, where `settings` is one of the version's files, return that file and the name's bindings."""
        parts = []
        while isinstance(node, ast.Attribute):
            parts.insert(0, node.attr)
            node = node.value
        if not isinstance(node, ast.Name):
            return None
        for binding in module.find(node)[1]:
            if binding.kind == "import":
                other, rest = self.version.own(".".join([binding.unpack, *parts]))
                if other and rest and "." not in rest:
                    return other, other.bindings.get((other.tree, rest), ())
        return None

    def of(self, definition):
        """Return every use of a function or class. Uses by tests count only when nothing else uses it."""
        if self.uses is None:
            self.uses = {}
            for module in self.version.modules.values():
                for node in module.nodes:
                    self.note_use(module, node)
                    if isinstance(node, ast.Call) and self.is_open(module, node.func):
                        self.open_calls.append(Use(module, node, 0, False))
        found = self.uses.get(definition, [])
        if STORED in found:
            found = [use for use in found if use is not STORED] + (self.open_calls or [ESCAPED])
        scripts = [use for use in found if use.module is None or not use.module.is_test]
        return scripts or found

    def is_open(self, module, node):
        """Whether a call's function is a plain name or a list item that could be any stored function."""
        unnamed = isinstance(node, (ast.Name, ast.Subscript, ast.Call)) and not module.resolve(node)
        return unnamed and not self.definitions(module, node)

    def note_use(self, module, node):
        """Record how one expression uses an own function."""
        if not isinstance(node, (ast.Name, ast.Attribute, ast.Lambda)) or isinstance(getattr(node, "ctx", None), ast.Store):
            return
        for definition in self.definitions(module, node):
            use = self.describe(module, node, isinstance(definition, ast.ClassDef))
            if use:
                self.uses.setdefault(definition, []).append(use)

    def describe(self, module, node, is_class):
        """Say how an expression that names a function is used: called, handed on, or out of sight."""
        parent = module.parents[node]
        if isinstance(parent, ast.Call):
            if parent.func is node:
                return Use(module, parent, 0, False)
            name = getattr(parent.func, "attr", getattr(parent.func, "id", ""))
            if node in parent.args and name in MAPPING:
                return Use(module, parent, parent.args.index(node) + 1, True)
            if node in parent.args and name in HANDING:
                return Use(module, parent, parent.args.index(node) + 1, False)
        elif isinstance(parent, ast.keyword) and parent.arg == "target":
            return Use(module, module.parents[parent], -1, False)
            if self.definitions(module, parent.func):
                return STORED
        elif isinstance(parent, (ast.List, ast.Tuple, ast.Dict, ast.Set)) and not is_class:
            return STORED
        elif isinstance(parent, ast.Attribute):
            return None
        elif isinstance(parent, ast.Assign) and (not isinstance(node, ast.Lambda) or isinstance(parent.targets[0], ast.Name)):
            return None
        return None if is_class or module.is_test else ESCAPED

    def handed(self, use, index, name):
        """The argument expression a use gives to a parameter, or None when it gives none."""
        if use.offset == -1:
            given = argument(use.call, 99, "args")
            return given.elts[index] if isinstance(given, ast.Tuple) and len(given.elts) > index else None
        if any(item.arg is None for item in use.call.keywords) or any(isinstance(item, ast.Starred) for item in use.call.args):
            return use.call
        return argument(use.call, index + use.offset, name)

    def is_plain(self, definition):
        """Whether a function's decorators leave its arguments and results alone."""
        module = self.where[definition]
        for item in getattr(definition, "decorator_list", ()):
            names = module.resolve(item.func if isinstance(item, ast.Call) else item)
            is_setter = isinstance(item, ast.Attribute) and item.attr in ("setter", "getter", "deleter")
            if not is_setter and not (names and all(name.startswith(PLAIN_DECORATORS) for name in names)):
                return False
        return True

    def has_decorator(self, definition, *wanted):
        """Whether a function carries one of these decorators."""
        module = self.where[definition]
        return any(name in wanted for item in getattr(definition, "decorator_list", ())
                   for name in module.resolve(item.func if isinstance(item, ast.Call) else item))
