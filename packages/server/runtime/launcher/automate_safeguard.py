"""Application-owned reader of generated Python, run before any of it starts.

It reads JSON ``{"files": [{"path", "content"}], "dataFolders": [...]}`` from
standard input, parses each file as text with ``ast``, and writes:

* ``findings``: code that must be rewritten, because it is never allowed or
  because what it uses cannot be read. A finding carries the file path it was
  given, a position, and an entry from the application's own tables.
* ``access``: every website, folder, and program the code names, to be shown
  to a person before the code runs. A ``target`` is text from the code, cut to
  200 characters, and must be treated as untrusted.
* ``overflow``: how many findings were left out.

It never imports, compiles to run, or executes its input.

This lowers the chance of an accident and of hidden access. It is NOT a
boundary: code can still get past it, and it does not read the libraries the
code uses. The rule names match SAFEGUARD_RULES in
``packages/core/src/verification/safeguard.ts``; a test compares them.
"""

import ast
import json
import os
import sys
import warnings

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from safeguard_calls import Uses  # noqa: E402
from safeguard_model import CodeVersion, literal_text  # noqa: E402
from safeguard_names import JOINED_TEXT, Names  # noqa: E402
from safeguard_tables import (  # noqa: E402
    ACCESS_KINDS, ACTIONS, MAX_ACCESS, MAX_FINDINGS, MAX_PLACES, PATH_CALLS, READ, RULES, WEB_SESSIONS,
)
from safeguard_targets import Targets  # noqa: E402
from safeguard_text import element  # noqa: E402
from safeguard_values import Values  # noqa: E402


class Notes:
    """Collects what is found in every file of one version."""

    def __init__(self, data_folders):
        self.data_folders = data_folders
        self.has_base = False   # whether a session was given the start of every address
        self.findings = {}
        self.access = {}
        self.module = None
        self.targets = {}       # module -> its Targets, for functions handed to `map`

    def find(self, node, rule, name):
        """Record one finding; the same rule and entry on one line counts once."""
        line, column = getattr(node, "lineno", None), getattr(node, "col_offset", None)
        self.findings.setdefault((self.module.path, line, rule, name), {
            "path": self.module.path, "line": line, "column": None if column is None else column + 1,
            "rule": rule, "name": name,
        })

    def use(self, node, kind, target, actions):
        """Record one use of a website, folder, or program. Tests are left out: this access is off while they run."""
        if self.module.is_test:
            return
        entry = self.access.setdefault((kind, target), {"actions": set(), "places": set()})
        entry["actions"].update(actions)
        entry["places"].add((self.module.path, node.lineno))

    def mapped(self, module, node, name, is_map):
        """Judge `map(os.remove, paths)` as a call on every item."""
        targets = self.targets[module]
        values = targets.read(node)
        action = PATH_CALLS[name][0][2] if name in PATH_CALLS else READ
        targets.judge_places(node, element_of(values) if is_map else values, READ if action == "mode" else action)

    def report(self):
        """Return the bounded, ordered answer."""
        findings = sorted(self.findings.values(), key=lambda item: (
            item["path"], item["line"] or 0, item["column"] or 0, RULES.index(item["rule"]), item["name"] or ""))
        entries = sorted(self.access.items(), key=lambda item: (ACCESS_KINDS.index(item[0][0]), item[0][1]))
        access = [{
            "kind": kind, "target": target, "actions": [name for name in ACTIONS if name in entry["actions"]],
            "places": [{"path": path, "line": line} for path, line in sorted(entry["places"])[:MAX_PLACES]],
        } for (kind, target), entry in entries]
        overflow = max(0, len(findings) - MAX_FINDINGS)
        if len(access) > MAX_ACCESS:
            # A list too long to show is a list nobody can approve.
            findings.append({"path": access[MAX_ACCESS]["places"][0]["path"], "line": None, "column": None,
                             "rule": "hidden_route", "name": "too many places"})
        return {"findings": findings[:MAX_FINDINGS], "overflow": overflow, "access": access[:MAX_ACCESS]}


def element_of(values):
    """Any item of a list."""
    return element(values)


def unreadable(path, error):
    """Describe a file Python cannot parse. It could not run, and must never count as clean."""
    line = getattr(error, "lineno", None)
    return {"path": path, "line": line if isinstance(line, int) and line > 0 else None, "column": None,
            "rule": "unreadable_code", "name": None}


def parse_files(files, data_folders):
    """Parse every file without running it. Returns the version and a finding for each unreadable file."""
    version, broken = CodeVersion(data_folders), []
    for item in files:
        try:
            # Bytes, so an encoding line means here what it will mean when the file runs.
            version.add(item["path"], ast.parse(item["content"].encode("utf-8")))
        except (SyntaxError, ValueError, RecursionError, MemoryError) as error:
            broken.append(unreadable(item["path"], error))
    return version, broken


def count_loaded_tests(version):
    """Treat a test file as part of the run when a script could load it."""
    tests = {module.name: module for module in version.modules.values() if module.is_test}
    for module in list(version.modules.values()):
        if module.is_test:
            continue
        loaded = {literal_text(node) for node in module.nodes}
        for bindings in module.bindings.values():
            loaded.update(version.own(item.unpack)[0].name for item in bindings
                          if item.kind == "import" and version.own(item.unpack)[0])
        for name in loaded & tests.keys():
            tests[name].is_test = False


def check_module(module, values, uses, notes, has_sessions):
    """Judge every name and call in one file."""
    notes.module = module
    names, targets = Names(module, values, uses, notes), notes.targets[module]
    names.collect_exempt_text()
    names.check_file_name()
    for node in module.nodes:
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            names.check_import(node)
    for node in module.nodes:
        if isinstance(node, (ast.Name, ast.Attribute)):
            names.check_reference(node)
        elif isinstance(node, ast.Call):
            names.check_call(node)
            targets.check(node)
        elif isinstance(node, ast.Subscript):
            names.check_subscript(node)
        if has_sessions and isinstance(node, (ast.Name, ast.Attribute, ast.Call)):
            names.check_session(node)
    return names


def check_version(version):
    """Judge every file, then the text no call accounted for."""
    count_loaded_tests(version)
    uses = Uses(version)
    version.values = values = Values(version, uses)
    values.link_names()
    notes = Notes(version.data_folders)
    calls = [(module, node) for module in version.modules.values() for node in module.nodes if isinstance(node, ast.Call)]
    sessions = [node for module, node in calls if set(module.resolve(node.func)) & set(WEB_SESSIONS)]
    notes.has_base = any(item.arg == "base_url" for node in sessions for item in node.keywords)
    for module in version.modules.values():
        notes.targets[module] = Targets(module, values, uses, notes)
    checked = [(module, check_module(module, values, uses, notes, bool(sessions))) for module in version.modules.values()]
    for module, names in checked:
        notes.module = module
        for node in module.nodes:
            if isinstance(node, (ast.Constant, *JOINED_TEXT)):
                names.check_text(node)
    return notes.report()


def check_files(files, data_folders=()):
    """Check every file of a version and return the bounded report."""
    version, broken = parse_files(files, data_folders)
    try:
        report = check_version(version)
    except (RecursionError, MemoryError) as error:
        # Code too tangled to follow is code nobody can vouch for.
        broken += [unreadable(path, error) for path in sorted({module.path for module in version.modules.values()})]
        report = {"findings": [], "overflow": 0, "access": []}
    report["findings"] = (broken + report["findings"])[:MAX_FINDINGS]
    return report


def main():
    """Read the request from standard input and write the report to standard output."""
    # A warning would print the offending line of the generated code.
    warnings.simplefilter("ignore")
    sys.setrecursionlimit(8_000)
    request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    sys.stdout.write(json.dumps(check_files(request["files"], request.get("dataFolders", ()))))
    return 0


if __name__ == "__main__":
    sys.exit(main())
