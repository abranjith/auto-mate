"""Works out which websites, folders, and programs a call uses, and refuses the ones that cannot be read."""

import ast

from safeguard_model import argument
from safeguard_outside import is_code_file
from safeguard_places import ADDRESS, ADDRESS_START, is_absolute, read_place, read_program, read_website
from safeguard_tables import (
    BODY_KEYWORDS, BOTH, CHANGE, MODE, OWN_PATH_METHODS, PANDAS_READERS, PATH_CALLS, PATH_LOOKS, PATH_METHODS, PROGRAM_CALLS,
    QUIET_LIBRARIES, READ, READER_KEYWORDS, SESSION_METHODS, SHARED_PATH_METHODS, TARGET_METHODS, TEXT_LIBRARIES, WEB_CALLS, WEB_HOSTS, WEB_ROUTE_KEYWORDS,
    WEB_SESSIONS,
)
from safeguard_text import element

PLACE_KINDS = ("text", "inside", "temp")
# Calls and libraries the tables already speak for.
LISTED = frozenset((
    *WEB_CALLS, *WEB_HOSTS, *WEB_SESSIONS, *PROGRAM_CALLS, *PATH_CALLS, *PATH_LOOKS, *QUIET_LIBRARIES, *TEXT_LIBRARIES,
    "sys", "subprocess", "asyncio", "shutil", "tempfile", "http",
))
HARMLESS_KINDS = ("none", "other", "buffer", "session")


class Targets:
    """Reads the calls of one file. ``notes`` collects the findings and the access."""

    def __init__(self, module, values, uses, notes):
        self.module = module
        self.values = values
        self.uses = uses
        self.notes = notes

    def read(self, node):
        """Every value an expression may have."""
        return self.values.read(self.module, node)

    def check(self, node):
        """Judge one call by what it contacts, opens, or starts."""
        names = self.module.resolve(node.func)
        for name in names:
            self.check_known(name, node)
        if names and not any(name in LISTED or name.split(".")[0] in LISTED for name in names):
            for value in (*node.args, *(item.value for item in node.keywords)):
                self.note_loose(value, BOTH)
        if isinstance(node.func, ast.Attribute) and not any(name in PATH_CALLS or name in WEB_CALLS for name in names):
            self.check_method(node, names)

    def check_known(self, name, node):
        """Judge a call to a function the tables list."""
        if name in WEB_CALLS:
            self.check_web(node, *WEB_CALLS[name])
        elif name in WEB_HOSTS:
            self.check_host(node, WEB_HOSTS[name])
        elif name in WEB_SESSIONS:
            self.check_route(node)
            base = argument(node, 99, "base_url")
            if base is not None:
                self.site(base, self.read(base), ("gets",))
        elif name in PROGRAM_CALLS:
            self.check_program(node, PROGRAM_CALLS[name])
        elif name.startswith("pandas.read_"):
            self.check_reader(node)
        elif name in PATH_LOOKS:
            self.note_loose(argument(node, 0, "path", "filename"), READ)
        if name in PATH_CALLS:
            for position, keywords, action in PATH_CALLS[name]:
                self.place(argument(node, position, *keywords), self.actions(node, action))

    def check_method(self, node, names):
        """Judge a method call: on a session, on a path, or one that writes a file wherever it is found."""
        name = node.func.attr
        owners = self.read(node.func.value) if not names else frozenset()
        kinds = {item.kind for item in owners}
        if "session" in kinds and name in SESSION_METHODS:
            self.check_web(node, *SESSION_METHODS[name])
            return
        if self.uses.definitions(self.module, node.func):
            return
        if name in PATH_METHODS:
            for position, keywords, action in PATH_METHODS[name]:
                self.place(argument(node, position, *keywords), action)
        elif name in PANDAS_READERS and not names:
            self.check_reader(node)
        elif not names:
            self.check_path_method(node, name, kinds)
        if not names:
            self.check_loose(node, name)

    # -- websites --------------------------------------------------------------

    def check_web(self, node, position, method):
        """Judge a call that contacts a website."""
        self.check_route(node)
        action = method
        if isinstance(method, tuple):
            given = self.values.plain_texts(self.module, argument(node, method[1], "method"))
            action = "gets" if given and all(text.upper() in ("GET", "HEAD", "OPTIONS") for text in given) else "sends"
        actions = [action]
        sends_body = any(item.arg in BODY_KEYWORDS for item in node.keywords)
        if action == "gets" and (sends_body or (len(node.args) > 1 and self.is_urllib(node))):
            actions.append("sends")
        address = argument(node, position, "url", "fullurl")
        if address is None:
            self.notes.find(node, "network_access", "unreadable address")
            return
        self.site(address, self.read(address), actions)

    def is_urllib(self, node):
        """Whether the second argument of a call is a body to send."""
        return any(name in ("urllib.request.urlopen", "urllib.request.Request") for name in self.module.resolve(node.func))

    def check_host(self, node, scheme):
        """Judge a connection that names only the host."""
        host = argument(node, 0, "host")
        for item in self.read(host):
            if item.kind == "text":
                self.note_site(host or node, scheme + item.text + ("/" if item.complete else ""), True, ("gets", "sends"))
            else:
                self.unreadable(host or node, item, "network_access", "unreadable address")

    def check_route(self, node):
        """Refuse settings that send a request somewhere other than its address."""
        for item in node.keywords:
            if item.arg in WEB_ROUTE_KEYWORDS and not (isinstance(item.value, ast.Constant) and item.value.value is None):
                self.notes.find(item.value, "network_access", item.arg)

    def site(self, node, values, actions):
        """Record every website an address may be, or refuse it."""
        known = [item for item in values if item.kind not in ("none", "other")] or list(values)
        for item in known:
            if item.kind == "request":
                continue
            if item.kind == "text" and (item.text or not item.complete):
                if self.notes.has_base and item.text.startswith("/"):
                    continue
                self.note_site(node, item.text, item.complete, actions)
            else:
                self.unreadable(node, item, "network_access", "unreadable address")

    def note_site(self, node, text, complete, actions):
        """Record one address, or why it is refused."""
        kind, target = read_website(text, complete)
        if kind == "website":
            self.notes.use(node, "website", target, actions)
        elif kind != "network_access" or target == "disguised address" or not self.module.is_test:
            self.notes.find(node, kind, target)

    def check_loose(self, node, name):
        """Notice a readable address handed to a method that is likely to open it."""
        if name in SESSION_METHODS or name in ("open", "fetch", "download", "load"):
            for value in (*node.args[:2], *(item.value for item in node.keywords)):
                if any(item.kind == "text" and ADDRESS.match(item.text) for item in self.read(value)):
                    self.note_loose(value, BOTH)

    def note_loose(self, node, actions):
        """Show a readable address or place handed to something the tables do not know. Nothing is refused for being unreadable."""
        for item in self.read(node) if node is not None else ():
            if item.kind != "text":
                continue
            if ADDRESS.match(item.text):
                self.note_site(node, item.text, item.complete, ("gets", "sends"))
            elif is_absolute(item.text):
                self.note_place(node, item, actions)

    # -- places ----------------------------------------------------------------

    def actions(self, node, action):
        """Turn a call's own mode argument into what it does."""
        if action != MODE:
            return action
        given = argument(node, 1, "mode")
        if isinstance(node.func, ast.Attribute) and not self.module.resolve(node.func):
            given = argument(node, 0, "mode")
        if given is None:
            return READ
        texts = self.values.plain_texts(self.module, given)
        if not texts:
            return READ + CHANGE
        reads = any(text.lstrip("U").startswith("r") or "+" in text for text in texts)
        changes = any(set(text) & set("wax+") for text in texts)
        return (READ if reads else ()) + (CHANGE if changes else ())

    def check_reader(self, node):
        """Judge a pandas reader, which takes a place, an address, or an open file."""
        self.place(argument(node, 0, *READER_KEYWORDS), READ)

    def check_path_method(self, node, name, kinds):
        """Judge a method of a path object."""
        action = OWN_PATH_METHODS.get(name) or SHARED_PATH_METHODS.get(name)
        if action is None or (name not in OWN_PATH_METHODS and not kinds & set(PLACE_KINDS)):
            return
        if name in ("replace", "rename", "copy") and len(node.args) + len(node.keywords) != 1:
            return
        self.place(node.func.value, self.actions(node, action))
        target = argument(node, 0, "target", "target_dir", "pattern")
        if name in TARGET_METHODS:
            self.place(target, READ + CHANGE if name.endswith("link_to") else CHANGE)
        elif name in ("glob", "rglob") and target is not None:
            self.check_pattern(target)

    def check_pattern(self, node):
        """A search pattern may not climb out of the folder it searches."""
        for item in self.read(node):
            if item.kind == "text" and read_place(item.text, True)[1] == "..":
                self.notes.find(node, "outside_path", "..")
            elif item.hidden:
                self.notes.find(node, "outside_path", "disguised text")

    def place(self, node, actions):
        """Record every place an argument may be, or refuse it."""
        if node is not None:
            self.judge_places(node, self.read(node), actions)

    def judge_places(self, node, values, actions):
        """Judge a set of places. A list of places is judged item by item."""
        for item in values:
            if item.kind == "seq":
                self.judge_places(node, element({item}), actions)
            elif item.hidden and item.kind in (*PLACE_KINDS, "unknown"):
                self.notes.find(node, "outside_path", "disguised text")
            elif item.kind == "text" and ADDRESS_START.match(item.text):
                self.note_site(node, item.text, item.complete, ("gets",) if actions == READ else ("sends",))
            elif item.kind == "text":
                self.note_place(node, item, actions)
            elif item.kind in ("inside", "temp"):
                if item.depth < 0:
                    self.notes.find(node, "outside_path", "..")
                self.check_code_file(node, item.text, actions)
            elif item.kind not in HARMLESS_KINDS:
                self.unreadable(node, item, "outside_path", "unreadable place")

    def note_place(self, node, item, actions):
        """Record one readable place, or why it is refused."""
        kind, target = read_place(item.text, item.complete, self.notes.data_folders)
        if kind == "folder":
            self.notes.use(node, "folder", target, actions)
        elif kind != "inside":
            if target == "unreadable place":
                self.unreadable(node, item, kind, target)
            else:
                self.notes.find(node, kind, target)
        self.check_code_file(node, item.text if item.complete else "", actions)

    def check_code_file(self, node, text, actions):
        """A script that writes a code file could load it again, unread."""
        if "changes" in actions and is_code_file(text) and not self.module.is_test:
            self.notes.find(node, "runtime_code", "code file")

    def unreadable(self, node, item, rule, name):
        """Refuse what cannot be read. Tests are let off, because this access is off while they run."""
        if item.hidden or not self.module.is_test:
            self.notes.find(node, rule, "disguised text" if item.hidden else name)

    # -- programs --------------------------------------------------------------

    def check_program(self, node, form):
        """Judge a call that starts a program: only a readable name, and never through a command shell."""
        for item in node.keywords:
            plain = isinstance(item.value, ast.Constant) and not item.value.value
            if item.arg in ("shell", "executable", "preexec_fn") and not plain:
                self.notes.find(item.value, "other_program", item.arg)
        given = argument(node, 0, "args", "program")
        if given is None:
            self.notes.find(node, "other_program", "unreadable program")
            return
        for item in self.read(given):
            if form == "first":
                self.judge_program(given, {item})
            elif item.kind == "seq" and item.items and (item.complete or item.depth):
                self.judge_program(given, item.items[0])
            else:
                self.unreadable(given, item, "other_program", "unreadable program")

    def judge_program(self, node, values):
        """Record every program a name may be, or refuse it."""
        for item in values:
            if item.kind != "text" or item.hidden:
                self.unreadable(node, item, "other_program", "runs other code" if item.kind == "inside" else "unreadable program")
                continue
            kind, target = read_program(item.text, item.complete, self.notes.data_folders)
            if kind == "program":
                self.notes.use(node, "program", target, ("starts",))
            else:
                self.notes.find(node, kind, target)
