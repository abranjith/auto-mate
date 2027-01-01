"""Reads what an expression is worth by following it through the version's own code. Nothing is run."""

import ast
import re
import string

from safeguard_model import Binding, argument, literal_text
from safeguard_tables import HOME_PLACES, OWN_FOLDERS
from safeguard_text import (
    HIDDEN, NOTHING, OTHER, UNKNOWN, Value, add_text, compute, element, inside, join_path, known, listed, lookup,
    merge, one, parent_of, settle,
)
from safeguard_outside import OutsideCalls

CONSTANTS = {
    "os.sep": "/", "os.path.sep": "/", "os.altsep": "/", "os.curdir": ".", "os.pardir": "..", "os.extsep": ".",
    "os.path.pardir": "..", "os.path.curdir": ".", "os.linesep": "\n", "sys.executable": "python",
    **{"string." + name: getattr(string, name) for name in (
        "ascii_letters", "ascii_lowercase", "ascii_uppercase", "digits", "hexdigits", "punctuation", "printable",
    )},
}
PERCENT = re.compile(r"%(\(\w+\))?[-#0 +]*[\d.*]*([a-zA-Z%])")
CHANGING_METHODS = ("append", "extend", "insert", "add", "update", "setdefault", "appendleft", "__setitem__")


class Values:
    """Answers "what may this expression be worth?" for one version."""

    def __init__(self, version, uses):
        self.version = version
        self.uses = uses
        self.outside = OutsideCalls(self)
        self.read_text = set()   # literals that took part in an answer
        self.changes = {}        # the key of a name or field -> [(module, node)] where its list is changed later
        self.links = {}          # the key of a name or field -> the keys of other names for the same list
        self.any_field = False   # whether fields are set under names that cannot be read
        for module in version.modules.values():
            for node in module.nodes:
                self.note_change(module, node)

    def note_change(self, module, node):
        """Remember `items.append(x)` and `items[key] = x`."""
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in CHANGING_METHODS:
            owner = node.func.value
        elif isinstance(node, ast.Subscript) and isinstance(node.ctx, ast.Store):
            owner = node.value
        else:
            return
        if isinstance(owner, ast.Attribute) and owner.attr == "__dict__" and not module.is_test:
            self.any_field = True
        key = self.key_of(module, owner)
        if key:
            self.changes.setdefault(key, []).append((module, node))

    @staticmethod
    def key_of(module, node):
        """Identify a name, or a field of any object."""
        if isinstance(node, ast.Name):
            return ("variable", module, module.find(node)[0], node.id)
        return ("field", node.attr) if isinstance(node, ast.Attribute) else None

    def link_names(self):
        """Note every other name a list gets: by assignment, and by being handed to one of the version's functions."""
        for module in self.version.modules.values():
            for node in module.nodes:
                if isinstance(node, ast.Assign):
                    for target in node.targets:
                        self.link(self.key_of(module, node.value), self.key_of(module, target))
                elif isinstance(node, ast.Call):
                    self.link_arguments(module, node)

    def link(self, one_key, other_key):
        """Two names share a list, so a change through either shows in both."""
        if one_key and other_key:
            self.links.setdefault(one_key, set()).add(other_key)
            self.links.setdefault(other_key, set()).add(one_key)

    def link_arguments(self, module, node):
        """Link each argument to the parameter it becomes, and note `setattr`."""
        names = module.resolve(node.func)
        if "builtins.setattr" in names or getattr(node.func, "attr", "") == "__setattr__":
            fields = self.plain_texts(module, node.args[-2]) if len(node.args) > 1 else ()
            for field in fields:
                self.version.attributes.setdefault(field, []).append((module, Binding("value", node.args[-1])))
            self.any_field = self.any_field or not (fields or module.is_test)
        for definition in self.uses.definitions(module, node.func):
            owner = self.uses.where[definition]
            if isinstance(definition, ast.ClassDef):
                definition = next((item for item in definition.body if getattr(item, "name", "") == "__init__"), None)
            if definition is None:
                continue
            group = [*definition.args.posonlyargs, *definition.args.args]
            skip = int(isinstance(owner.scopes[definition], ast.ClassDef))
            pairs = [*zip(node.args, group[skip:]), *((item.value, arg) for item in node.keywords
                                                     for arg in (*group, *definition.args.kwonlyargs) if arg.arg == item.arg)]
            for given, parameter in pairs:
                self.link(self.key_of(module, given), ("variable", owner, definition, parameter.arg))

    def all_changes(self, key):
        """Every change to a list, through any of its names."""
        seen, waiting, found = set(), [key], []
        while waiting:
            current = waiting.pop()
            if current not in seen:
                seen.add(current)
                found.extend(self.changes.get(current, ()))
                waiting.extend(self.links.get(current, ()))
        return found

    def add_later(self, key, values):
        """Add what is put into a list or dictionary after it was written."""
        changes = self.all_changes(key) if any(item.kind in ("seq", "map") for item in values) else ()
        return self.add_changes(values, changes) if changes else values

    # -- entry points --------------------------------------------------------

    def read(self, module, node):
        """Return every value an expression may have."""
        if node is None:
            return UNKNOWN
        key = ("value", node)
        return self.follow(key, lambda: self.work_out(module, node))

    def follow(self, key, work):
        """Work out a value that may depend on itself."""
        return self.version.once(key, lambda: settle(work(), key), one("loop", items=(key,)))

    def plain_texts(self, module, node):
        """Return the texts an expression may be, or an empty tuple when any of them cannot be read whole."""
        values = self.read(module, node)
        whole = all(item.kind == "text" and item.complete for item in values)
        return tuple(sorted(item.text for item in values)) if whole else ()

    def work_out(self, module, node):
        """Pick the reader for a kind of expression."""
        if isinstance(node, ast.Constant):
            text = literal_text(node)
            self.read_text.add(node)
            return known(text) if text is not None else NOTHING if node.value is None else OTHER
        if isinstance(node, (ast.List, ast.Tuple, ast.Set)):
            return self.written_list(module, node)
        reader = getattr(self, "read_" + type(node).__name__.lower(), None)
        if reader:
            return reader(module, node)
        if isinstance(node, (ast.Await, ast.Starred, ast.NamedExpr)):
            return self.read(module, node.value)
        if isinstance(node, (ast.Compare, ast.UnaryOp)):
            return OTHER
        return UNKNOWN

    # -- kinds of expression -------------------------------------------------

    def read_joinedstr(self, module, node):
        """Join the parts of an f-string."""
        answer = known("")
        for part in node.values:
            value = getattr(part, "value", None)
            if isinstance(part, ast.Constant):
                self.read_text.add(part)
                answer = add_text(answer, known(literal_text(part) or ""))
            elif part.conversion in (-1, 115) and not part.format_spec:
                answer = add_text(answer, self.read(module, value))
            else:
                self.read(module, value)
                answer = add_text(answer, UNKNOWN)
        return answer

    read_templatestr = read_joinedstr

    def read_binop(self, module, node):
        """Read `a + b`, `folder / name`, and `"%s" % value`."""
        left = self.read(module, node.left)
        if isinstance(node.op, ast.Add):
            return add_text(left, self.read(module, node.right))
        if isinstance(node.op, ast.Div):
            return join_path(left, self.read(module, node.right))
        if isinstance(node.op, ast.Mod) and any(item.kind == "text" for item in left):
            return merge(*(self.fill_percent(module, item, node.right) for item in left))
        return HIDDEN if any(item.kind == "text" for item in left) else OTHER

    def fill_percent(self, module, item, right):
        """Fill a `%` template in order."""
        if item.kind != "text":
            return UNKNOWN
        given = [self.read(module, part) for part in right.elts] if isinstance(right, ast.Tuple) else None
        whole = self.read(module, right)
        answer, position, count = known(""), 0, 0
        for match in PERCENT.finditer(item.text):
            answer = add_text(answer, known(item.text[position:match.start()]))
            position = match.end()
            if match.group(2) == "%":
                answer = add_text(answer, known("%"))
                continue
            value = lookup(whole, (match.group(1)[1:-1],)) if match.group(1) else whole
            if given is not None and not match.group(1):
                value = given[count] if count < len(given) else UNKNOWN
            count += 1
            answer = add_text(answer, value if match.group(0).endswith("s") else UNKNOWN)
        return add_text(answer, known(item.text[position:], item.complete))

    def fill_format(self, module, item, call):
        """Fill a `.format()` template in order."""
        answer, count = known(""), 0
        try:
            pieces = list(string.Formatter().parse(item.text))
        except ValueError:
            return HIDDEN
        for literal, field, spec, conversion in pieces:
            answer = add_text(answer, known(literal))
            if field is None:
                continue
            value = UNKNOWN
            if field == "" or field.isdigit():
                position = count if field == "" else int(field)
                count += 1
                value = self.read(module, argument(call, position))
            elif field.isidentifier():
                value = self.read(module, argument(call, 999, field))
            answer = add_text(answer, UNKNOWN if spec or conversion else value)
        return answer if item.complete else add_text(answer, UNKNOWN)

    def read_ifexp(self, module, node):
        """Either branch."""
        return merge(self.read(module, node.body), self.read(module, node.orelse))

    def read_boolop(self, module, node):
        """`a or b`: an empty or missing first part is never the answer."""
        parts = [self.read(module, item) for item in node.values]
        if isinstance(node.op, ast.Or):
            parts = [frozenset(item for item in part if item.kind not in ("none", "other")) for part in parts[:-1]] + parts[-1:]
        return merge(*parts)

    def written_list(self, module, node):
        """A list written out in the code."""
        exact = not any(isinstance(item, ast.Starred) for item in node.elts)
        items = [element(self.read(module, item.value)) if isinstance(item, ast.Starred) else self.read(module, item)
                 for item in node.elts]
        return listed(items, exact)

    def read_listcomp(self, module, node):
        """A list built from another: every item has the same form."""
        return listed((self.read(module, node.elt),), False)

    read_setcomp = read_generatorexp = read_listcomp

    def read_dict(self, module, node):
        """A dictionary written out in the code."""
        items = []
        for key, value in zip(node.keys, node.values):
            if key is None:
                items.append((None, lookup(self.read(module, value), None)))
                continue
            texts = self.plain_texts(module, key)
            items.extend((text, self.read(module, value)) for text in (texts or (None,)))
        return one("map", items=tuple(items))

    def read_dictcomp(self, module, node):
        """A dictionary built from another."""
        return one("map", items=((None, self.read(module, node.value)),))

    def read_subscript(self, module, node):
        """Read `items[0]`, `settings["url"]`, `text[2:5]`, and `os.environ["NAME"]`."""
        if "os.environ" in module.resolve(node.value):
            return self.variable_named(module, node.slice)
        values = self.read(module, node.value)
        index = self.whole_number(node.slice)
        if isinstance(node.value, ast.Attribute) and node.value.attr == "parents":
            return parent_of(self.read(module, node.value.value), index + 1) if index is not None and index >= 0 else HIDDEN
        if isinstance(node.slice, ast.Slice):
            return self.read_slice(values, node.slice)
        if any(item.kind == "map" for item in values):
            return lookup(values, self.plain_texts(module, node.slice) or None)
        return element(values, index)

    def read_slice(self, values, node):
        """Cut a readable text, or a list."""
        cuts = [None if part is None else self.whole_number(part) for part in (node.lower, node.upper, node.step)]
        computed = any(part is not None and cut is None for part, cut in zip((node.lower, node.upper, node.step), cuts))
        found = []
        for item in values:
            if item.kind == "text" and item.complete and not computed and cuts[2] != 0:
                found.append(known(item.text[slice(*cuts)]))
            elif item.kind == "seq":
                found.append(frozenset({item._replace(complete=False)}))
            else:
                found.append(HIDDEN if item.kind == "text" else one("unknown", hidden=item.hidden))
        return merge(*found)

    @staticmethod
    def whole_number(node):
        """Return a written whole number, or None."""
        sign = 1
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
            sign, node = -1, node.operand
        return sign * node.value if isinstance(node, ast.Constant) and type(node.value) is int else None

    def variable_named(self, module, node, default=None):
        """Read an environment variable: the run's own folders, a known place on the computer, or something unreadable."""
        found = [] if default is None else [self.read(module, default)]
        for item in self.read(module, node):
            name = item.text.upper() if item.kind == "text" and item.complete else ""
            found.append(inside() if name in OWN_FOLDERS else known(HOME_PLACES[name]) if name in HOME_PLACES else UNKNOWN)
        return merge(*found)

    # -- names -----------------------------------------------------------------

    def read_name(self, module, node):
        """Read a name from everything it is ever given."""
        scope, bindings = module.find(node)
        if bindings:
            return self.read_bindings(module, scope, node.id, bindings)
        if node.id == "__file__":
            return inside(module.path.count("/") + 1)
        return self.constant(module.resolve(node))

    def constant(self, dotted_names):
        """Read one of Python's own text constants."""
        texts = [known(CONSTANTS[name]) for name in dotted_names if name in CONSTANTS]
        return merge(*texts) if texts else UNKNOWN

    def read_bindings(self, module, scope, name, bindings):
        """Join what every binding of a name gives, and what was added to it later."""
        key = ("variable", module, scope, name)

        def work():
            values = merge(*(self.read_binding(module, binding, key) for binding in bindings))
            return self.add_later(key, values)

        return self.follow(key, work)

    def read_binding(self, module, binding, key):
        """Read one way a name gets its value."""
        kind, node, unpack = binding
        if kind == "import":
            other, rest = self.version.own(unpack)
            if other and rest and "." not in rest:
                return self.read_bindings(other, other.tree, rest, other.bindings.get((other.tree, rest), ()))
            return self.constant((unpack,))
        if kind == "parameter":
            return self.read_parameter(module, node)
        if kind == "changed":
            return self.read_changed(module, node, one("loop", items=(key,)))
        if kind not in ("value", "item", "with"):
            return UNKNOWN
        values = self.read(module, node)
        if kind == "item":
            values = element(values)
        elif kind == "with":
            values = frozenset(Value("inside") if item.kind == "temp" and not item.complete else item for item in values)
        for index in unpack:
            values = element(values, index)
        return values

    def read_changed(self, module, node, before):
        """Read `name += value`."""
        value = self.read(module, node.value)
        if isinstance(node.op, ast.Add):
            added = [listed(item.items, False) for item in value if item.kind == "seq"]
            return merge(add_text(before, value), *added)
        return join_path(before, value) if isinstance(node.op, ast.Div) else UNKNOWN

    def add_changes(self, values, changes):
        """Add what `append` and item assignments put into a list or dictionary."""
        added = []
        for module, node in changes:
            if isinstance(node, ast.Subscript):
                parent = module.parents[node]
                added.append((self.plain_texts(module, node.slice), self.read(module, getattr(parent, "value", None))))
            else:
                given = self.read(module, node.args[-1] if node.args else None)
                if node.func.attr in ("extend", "update"):
                    given = lookup(given, None) if any(item.kind == "map" for item in given) else element(given)
                added.append(((), given))
        found = []
        # After only additions at the end, the first item is still the first.
        at_end = all(isinstance(node, ast.Call) and node.func.attr in ("append", "extend") for _, node in changes)
        for item in values:
            if item.kind == "seq":
                longer = one("seq", items=(*item.items, *(value for _, value in added)), complete=False,
                             depth=int(at_end and item.complete))
                found.append(longer)
            elif item.kind == "map":
                extra = tuple((key, value) for keys, value in added for key in (keys or (None,)))
                found.append(one("map", items=(*item.items, *extra)))
            else:
                found.append(frozenset({item}))
        return merge(*found)

    def read_parameter(self, module, node):
        """Read a parameter from every call that gives it a value."""
        function = module.parents[module.parents[node]]
        group = function.args
        names = [*group.posonlyargs, *group.args]
        index = names.index(node) if node in names else 999
        is_method = isinstance(module.scopes.get(function), ast.ClassDef) and not self.uses.has_decorator(function, "builtins.staticmethod")
        if is_method and index == 0:
            return one("object")
        if module.is_test and node.arg in ("tmp_path", "tmpdir", "tmp_path_factory"):
            return inside()
        if node in (group.vararg, group.kwarg) or not self.uses.is_plain(function):
            return UNKNOWN
        owner = module.scopes[function] if is_method and function.name == "__init__" else function
        uses = self.uses.of(owner)
        default = module.default_of(node)
        answers = [self.read_use(use, index - is_method, node.arg, module, default) for use in uses]
        return merge(*answers) if answers else UNKNOWN

    def read_use(self, use, index, name, module, default):
        """Read what one use gives a parameter."""
        if use.call is None:
            return UNKNOWN
        given = self.uses.handed(use, index, name)
        if given is use.call:
            return UNKNOWN
        if given is None:
            return self.read(module, default) if default is not None else UNKNOWN
        values = self.read(use.module, given)
        return element(values) if use.mapped else values

    def read_attribute(self, module, node):
        """Read `settings.URL`, `path.parent`, `self.folder`, and constants such as `os.sep`."""
        target = self.uses.own_target(module, node)
        if target:
            return self.read_bindings(target[0], target[0].tree, node.attr, target[1])
        names = module.resolve(node)
        if names:
            return self.constant(names)
        owners = self.read(module, node.value)
        if any(item.kind in ("text", "inside", "temp") for item in owners):
            return self.path_part(owners, node.attr)
        return self.read_field(node.attr)

    def path_part(self, owners, name):
        """Read part of a path: its folder, its name, or its ending."""
        if name == "parent":
            return parent_of(owners)
        found = []
        for item in owners:
            if name in ("name", "stem", "suffix") and item.kind == "text" and item.complete:
                last = re.split(r"[\\/]", item.text.rstrip("\\/"))[-1]
                stem, dot, ending = last.rpartition(".")
                found.append(known({"name": last, "stem": stem or last, "suffix": dot + ending if stem else ""}[name]))
            elif name == "path" or (name == "name" and item.kind == "temp"):
                found.append(frozenset({item._replace(kind="inside") if item.kind == "temp" else item}))
            else:
                found.append(one("unknown", hidden=item.hidden))
        return merge(*found)

    def read_field(self, name):
        """Read an attribute of one of the code's own objects from everything ever stored in it."""
        key = ("field", name)

        def work():
            found = [self.read_binding(module, binding, key) for module, binding in self.version.attributes.get(name, ())]
            for definition in self.uses.methods.get(name, ()):
                found.append(self.returned(definition))
            for definition, module in self.uses.where.items():
                if isinstance(definition, ast.ClassDef):
                    found.extend(self.read_class_field(module, definition, name))
            if self.any_field or not found:
                found.append(UNKNOWN)
            return self.add_later(key, merge(*found))

        return self.follow(key, work)

    def read_class_field(self, module, definition, name):
        """Read a field that a class lists, from its default and from every call that creates the class."""
        bindings = module.bindings.get((definition, name), ())
        found = [self.read_binding(module, item, ("field", name)) for item in bindings if item.kind == "value"]
        fields = [item.target.id for item in definition.body
                  if isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name)]
        if name in fields:
            for use in self.uses.of(definition):
                given = self.uses.handed(use, fields.index(name), name) if use.call is not None else None
                if given is not None:
                    found.append(UNKNOWN if given is use.call else self.read(use.module, given))
        return found

    # -- calls -----------------------------------------------------------------

    def read_call(self, module, node):
        """Read what a call gives back."""
        found = [one("object") if isinstance(item, ast.ClassDef) else self.returned(item)
                 for item in self.uses.definitions(module, node.func)]
        names = module.resolve(node.func)
        found.extend(self.outside.read(name, module, node) for name in names)
        if not found and isinstance(node.func, ast.Attribute):
            return self.outside.read_method(module, node)
        return merge(*found) if found else UNKNOWN

    def returned(self, definition):
        """Read everything a function may give back."""
        if isinstance(definition, ast.Lambda):
            return self.read(self.uses.where[definition], definition.body)
        key = ("returned", definition)
        module = self.uses.where[definition]

        def work():
            if not self.uses.is_plain(definition):
                return UNKNOWN
            results = self.uses.results.get(definition, ())
            yields = [item for item in results if not isinstance(item, ast.Return)]
            if yields and not self.uses.has_decorator(definition, "contextlib.contextmanager", "pytest.fixture"):
                return listed([element(self.read(module, item.value)) if isinstance(item, ast.YieldFrom)
                               else self.read(module, item.value) for item in yields], False)
            given = [self.read(module, item.value) for item in (yields or results) if item.value is not None]
            return merge(*given) if given else OTHER

        return self.follow(key, work)
