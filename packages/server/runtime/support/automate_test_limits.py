"""Application-owned pytest plugin: switches access off while tests run.

Tests run before a person has approved anything. So while they run, this
refuses connections, other programs, and files outside the test's own folders.
The network is off even for code that will use it after approval, which is why
tests replace those calls with pretend replies.

It is loaded with ``-p automate_test_limits`` for every test run, by the AI or
by the application, and never for an approved run.

This stops accidents. It is NOT a boundary: it relies on Python's audit
events, and code inside a library can get around those.

Each sentence below reaches the AI through the diagnostics filter, which keeps
a final ``...Error: text`` line and masks quoted text and long numbers, so a
sentence holds neither.
"""

import os
import shutil
import sys
import sysconfig
import tempfile

import pytest

NETWORK = "Auto-Mate keeps the network off during tests. Replace this call with a pretend reply."
PROGRAM = "Auto-Mate starts no other programs during tests. Replace this call with a pretend result."
CHANGE = "Auto-Mate lets tests change files only in tmp_path and the output folder. Use one of those here."
READ = "Auto-Mate lets tests read only the input files and files they make in tmp_path. Use one of those here."

NETWORK_EVENTS = frozenset({
    "socket.connect", "socket.getaddrinfo", "socket.gethostbyname", "socket.gethostbyaddr", "socket.sendto",
    "socket.sendmsg",
})
PROGRAM_EVENTS = frozenset({
    "subprocess.Popen", "os.system", "os.exec", "os.posix_spawn", "os.spawn", "os.startfile", "os.startfile/2",
    "os.fork", "os.forkpty", "pty.spawn", "webbrowser.open", "_winapi.CreateProcess",
})
# Event -> how many of its first arguments are paths.
CHANGE_EVENTS = {
    "os.remove": 1, "os.rmdir": 1, "os.mkdir": 1, "os.rename": 2, "os.truncate": 1, "os.chmod": 1, "os.chown": 1,
    "os.link": 2, "os.symlink": 2, "os.utime": 1, "sqlite3.connect": 1,
}
LIST_EVENTS = frozenset({"os.listdir", "os.scandir"})
WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND

# Python's own modules, and the chart library, that may ask the system a question by starting a program.
ASKS_THE_SYSTEM = ("platform.py", "uuid.py", os.path.join("ctypes", "util.py"),
                   os.path.join("matplotlib", "font_manager.py"))


class AutoMateTestLimitError(RuntimeError):
    """A test used something that is switched off. Not an OSError, so that a script's own retries do not hide it."""


def clean(path):
    """An absolute path in the form two spellings of one place share."""
    return os.path.normcase(os.path.abspath(path))


def places(paths):
    """Every given folder, with and without its links followed."""
    found = {clean(item) for path in paths if path for item in (path, os.path.realpath(path))}
    return tuple(sorted(found))


def is_inside(path, roots):
    """Whether a cleaned path is one of the folders or lies in one."""
    return any(path == root or path.startswith(root.rstrip(os.sep) + os.sep) for root in roots)


def library_places():
    """Python, its libraries, and the folders this application adds to the import path."""
    return [sys.prefix, sys.base_prefix, sys.exec_prefix, *sysconfig.get_paths().values(),
            *(item for item in sys.path if item), os.path.dirname(os.path.abspath(__file__))]


def system_places():
    """What the system offers every program: fonts, time zones, and file types."""
    home = os.path.expanduser("~")
    if sys.platform == "win32":
        fonts = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "Windows", "Fonts")
        return [os.environ.get("SystemRoot", r"C:\Windows"), fonts]
    return ["/usr/share", "/usr/lib", "/usr/local/share", "/etc/localtime", "/etc/timezone", "/etc/mime.types",
            "/etc/os-release", "/etc/fonts", "/etc/ssl", "/proc", "/dev", "/System/Library", "/Library/Fonts",
            "/var/db/timezone", *(os.path.join(home, *parts) for parts in (
                (".fonts",), (".local", "share", "fonts"), ("Library", "Fonts")))]


def chart_cache():
    """Where the chart library keeps the list of fonts it has already found."""
    home = os.path.expanduser("~")
    return [os.environ.get("MPLCONFIGDIR"), os.path.join(home, ".matplotlib"),
            os.path.join(home, ".config", "matplotlib"), os.path.join(home, ".cache", "matplotlib")]


class Limits:
    """Judges audit events while tests run."""

    def __init__(self):
        self.active = False
        self.refusals = []
        self.folder = None
        self.writable = self.readable = ()

    def start(self):
        """Give the tests their own temporary folder and switch access off."""
        self.folder = tempfile.mkdtemp(prefix="automate-tests-")
        for name in ("TMPDIR", "TEMP", "TMP"):
            os.environ[name] = self.folder
        tempfile.tempdir = self.folder
        self.writable = places([os.getcwd(), self.folder, os.environ.get("AUTOMATE_OUTPUT_DIR"), *chart_cache()])
        self.readable = (*self.writable, *places([
            os.environ.get("AUTOMATE_INPUT_DIR"), *library_places(), *system_places()]))
        self.active = True

    def stop(self):
        """Switch access on again and remove the temporary folder."""
        self.active = False
        if self.folder:
            shutil.rmtree(self.folder, ignore_errors=True)

    def refuse(self, sentence):
        """Remember a refusal, so that a script that catches it cannot hide it, and raise it."""
        error = AutoMateTestLimitError(sentence)
        self.refusals.append(error)
        raise error

    def check_path(self, path, roots, sentence):
        """Refuse a path outside the given folders. An open file's number, and a device, name no place."""
        if path is None or isinstance(path, int):
            return
        text = os.fsdecode(path)
        if text in ("", ":memory:", os.devnull) or text.startswith("\\\\.\\"):
            return
        target = clean(text)
        if not target.startswith("\\\\.\\") and not is_inside(target, roots):
            self.refuse(sentence)

    def judge(self, event, args):
        """Judge one audit event."""
        if event == "open":
            path, mode, flags = args
            changes = any(letter in (mode or "") for letter in "wax+") or bool((flags or 0) & WRITE_FLAGS)
            self.check_path(path, self.writable if changes else self.readable, CHANGE if changes else READ)
        elif event in CHANGE_EVENTS:
            for path in args[:CHANGE_EVENTS[event]]:
                self.check_path(path, self.writable, CHANGE)
        elif event in LIST_EVENTS:
            self.check_path(args[0], self.readable, READ)
        elif event in NETWORK_EVENTS:
            if not called_by(("socket.py",), "_fallback_socketpair"):
                self.refuse(NETWORK)
        elif event in PROGRAM_EVENTS and not called_by(ASKS_THE_SYSTEM):
            self.refuse(PROGRAM)


def called_by(files, function=None):
    """Whether one of Python's own files is among the nearest callers. `asyncio` talks to itself this way on Windows."""
    frame = sys._getframe(1)
    for _ in range(14):
        if frame is None:
            return False
        code = frame.f_code
        if code.co_filename.endswith(files) and function in (None, code.co_name) and is_inside(clean(code.co_filename), LIBRARIES):
            return True
        frame = frame.f_back
    return False


LIBRARIES = places(path for path in sysconfig.get_paths().values())
limits = Limits()


def watch(event, args):
    """The audit hook. It can never be removed, so it does nothing once the tests are over."""
    if limits.active:
        limits.judge(event, args)


@pytest.hookimpl(tryfirst=True)
def pytest_load_initial_conftests():
    """Start after pytest has read its own settings and before it loads any generated file."""
    limits.start()
    sys.addaudithook(watch)


@pytest.hookimpl(wrapper=True)
def pytest_runtest_call():
    """Fail a test that passed only because something caught the refusal."""
    limits.refusals.clear()
    result = yield
    if limits.refusals:
        raise limits.refusals[0]
    return result


def pytest_unconfigure():
    """Clean up when the tests are over."""
    limits.stop()
