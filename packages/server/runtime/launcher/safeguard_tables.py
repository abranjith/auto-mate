"""What the safeguard looks for: the application's own lists, and nothing else.

Every name in a finding comes from here, never from the code being read. The
rules are explained in ``automate_safeguard.py``.
"""

import re

RULES = (
    "network_access", "other_program", "native_code", "runtime_code", "outside_path", "hidden_route",
    "protected_place", "unreadable_code",
)
ACCESS_KINDS = ("website", "folder", "program")
ACTIONS = ("gets", "sends", "reads", "changes", "deletes", "starts")
MAX_FINDINGS = 200
MAX_ACCESS = 100
MAX_PLACES = 20
MAX_TARGET = 200


def each(rule, *names):
    """Give every name the same rule."""
    return dict.fromkeys(names, rule)


BLOCKED_MODULES = {
    **each("network_access", "socket", "ssl", "socketserver", "http.server", "urllib.robotparser", "ftplib",
           "smtplib", "poplib", "imaplib", "nntplib", "telnetlib", "xmlrpc", "websocket", "websockets", "paramiko",
           "pycurl", "boto3", "botocore", "fsspec", "s3fs", "gcsfs", "_socket", "_ssl"),
    **each("other_program", "multiprocessing", "pty", "pexpect", "webbrowser", "concurrent.futures.process", "nt", "posix",
           "asyncio.subprocess", "_winapi", "_posixsubprocess"),
    **each("native_code", "ctypes", "_ctypes", "cffi", "numpy.ctypeslib", "numpy.f2py", "imp", "winreg"),
    **each("runtime_code", "code", "codeop", "marshal", "shelve", "dill", "cloudpickle", "zipimport", "pip",
           "ensurepip", "venv", "logging.config", "pdb", "bdb", "trace", "importlib.util", "importlib.abc",
           "importlib._bootstrap", "site"),
    **each("hidden_route", "pandas.io.common", "pandas.compat", "numpy.lib.npyio"),
}
# Single functions and classes. A trailing "*" matches any ending.
BLOCKED_MEMBERS = {
    **each("network_access", "asyncio.open_connection", "asyncio.start_server", "asyncio.open_unix_connection",
           "asyncio.start_unix_server", "logging.handlers.SocketHandler", "logging.handlers.DatagramHandler",
           "logging.handlers.SysLogHandler", "logging.handlers.SMTPHandler", "logging.handlers.HTTPHandler",
           "numpy.DataSource"),
    **each("other_program", "asyncio.create_subprocess_shell", "concurrent.futures.ProcessPoolExecutor",
           "os.system", "os.popen", "os.startfile", "os.fork*", "os.exec*", "os.spawn*", "os.posix_spawn*"),
    **each("native_code", "importlib.machinery.ExtensionFileLoader"),
    **each("runtime_code", "builtins.eval", "builtins.exec", "builtins.compile", "builtins.breakpoint", "builtins.__import__",
           "types.CodeType", "types.FunctionType", "types.LambdaType", "pickle.load", "pickle.loads",
           "pickle.Unpickler", "pickle._*", "_pickle.*", "joblib.load", "pandas.read_pickle", "timeit.timeit",
           "timeit.repeat", "timeit.Timer", "cProfile.*", "profile.*", "typing.get_type_hints",
           "typing.evaluate_forward_ref", "inspect.get_annotations", "sys.meta_path", "sys.path_hooks",
           "sys.path_importer_cache"),
    **each("hidden_route", "sys.modules", "sys._getframe", "sys._current_frames", "sys.settrace", "sys.setprofile",
           "inspect.currentframe", "inspect.stack", "inspect.trace", "gc.get_objects", "gc.get_referrers",
           "gc.get_referents", "builtins.globals", "string.Formatter", "pkgutil.*", "pydoc.*"),
}
# Modules whose every member is either read for its target, harmless, or refused.
CLOSED_MODULES = {
    "requests": ("network_access", (
        "exceptions", "codes", "status_codes", "Response", "auth", "adapters.HTTPAdapter", "RequestException",
        "HTTPError", "ConnectionError", "Timeout", "ConnectTimeout", "ReadTimeout", "TooManyRedirects",
        "JSONDecodeError", "URLRequired", "utils.quote", "utils.unquote", "__version__", "models.Response",
        "packages.urllib3.disable_warnings", "packages.urllib3.exceptions", "packages.urllib3.util.retry",
        "structures",
    )),
    "urllib3": ("network_access", (
        "Retry", "Timeout", "util.Retry", "util.retry", "util.Timeout", "util.timeout", "exceptions",
        "disable_warnings", "__version__",
    )),
    "urllib.request": ("network_access", ("quote", "unquote", "pathname2url", "url2pathname")),
    "http.client": ("network_access", (
        "HTTPException", "HTTPResponse", "responses", "OK", "NOT_FOUND", "RemoteDisconnected", "IncompleteRead",
    )),
    "httpx": ("network_access", (
        "HTTPError", "HTTPStatusError", "RequestError", "TimeoutException", "ConnectError", "ReadTimeout",
        "Response", "Timeout", "Limits", "codes", "URL", "QueryParams", "Headers", "__version__",
    )),
    "aiohttp": ("network_access", (
        "ClientError", "ClientTimeout", "ClientResponse", "ClientResponseError", "ClientConnectionError",
        "ContentTypeError", "FormData", "__version__",
    )),
    "subprocess": ("other_program", (
        "PIPE", "DEVNULL", "STDOUT", "CalledProcessError", "TimeoutExpired", "CompletedProcess", "SubprocessError",
        "CREATE_NO_WINDOW", "list2cmdline",
    )),
}
# Other ways to name the same function in a closed module.
SAME_NAMES = (
    ("requests.api.", "requests."), ("requests.sessions.", "requests."), ("requests.adapters.Retry", "urllib3.Retry"),
    ("httpx._api.", "httpx."),
)

# Calls that contact a website: where the address is, and what the call does.
# ("method", n) means argument n names the method.
WEB_CALLS = {
    **{f"{library}.{name}": (0, "gets") for library in ("requests", "httpx") for name in ("get", "head", "options")},
    **{f"{library}.{name}": (0, "sends") for library in ("requests", "httpx")
       for name in ("post", "put", "patch", "delete")},
    "requests.request": (1, ("method", 0)), "httpx.request": (1, ("method", 0)), "httpx.stream": (1, ("method", 0)),
    "aiohttp.request": (1, ("method", 0)),
    "urllib.request.urlopen": (0, "gets"), "urllib.request.urlretrieve": (0, "gets"),
    "urllib.request.Request": (0, "gets"),
}
WEB_HOSTS = {"http.client.HTTPSConnection": "https://", "http.client.HTTPConnection": "http://"}
WEB_SESSIONS = (
    "requests.Session", "requests.session", "httpx.Client", "httpx.AsyncClient", "aiohttp.ClientSession",
)
SESSION_METHODS = {
    **dict.fromkeys(("get", "head", "options"), (0, "gets")),
    **dict.fromkeys(("post", "put", "patch", "delete"), (0, "sends")),
    "request": (1, ("method", 0)), "stream": (1, ("method", 0)),
}
# Parts of a session that change where it connects, or hide it.
SESSION_REFUSED = (
    "proxies", "send", "get_adapter", "ws_connect", "rebuild_proxies", "set_tunnel", "_transport", "base_url",
)
BODY_KEYWORDS = ("data", "json", "files", "content", "body")
WEB_ROUTE_KEYWORDS = ("proxies", "proxy", "transport", "mounts", "connector")

# Programs: where the program is named. "list" is the first item of a list.
PROGRAM_CALLS = {
    **dict.fromkeys((
        "subprocess.run", "subprocess.Popen", "subprocess.call", "subprocess.check_call", "subprocess.check_output",
    ), "list"),
    "asyncio.create_subprocess_exec": "first",
}
REFUSED_PROGRAMS = frozenset("""
    cmd command powershell pwsh sh bash zsh dash fish ksh csh tcsh wsl busybox env sudo su doas runas nohup xargs
    python pythonw py pypy node deno bun ruby perl php lua java javaw jshell osascript wscript cscript mshta rundll32
    regsvr32 msiexec installutil msbuild dotnet csc uv uvx pip pipx conda npm npx pnpm yarn start explorer open
    xdg-open schtasks at crontab reg regedit sc systemctl launchctl wmic ssh nc ncat netcat forfiles
""".split())
REFUSED_PROGRAM_ENDINGS = (
    ".bat", ".cmd", ".ps1", ".psm1", ".sh", ".bash", ".py", ".pyw", ".js", ".vbs", ".wsf", ".hta", ".jar", ".rb",
    ".pl", ".msi", ".lnk", ".scr",
)

# Allowed only when called with readable text that names what to load.
LITERAL_LOADERS = ("importlib.import_module", "runpy.run_module", "runpy.run_path")
IMPORTLIB_ALLOWED = ("metadata", "resources", "reload")
# Modules that reach the computer. Handing one on as a value hides what is done with it.
POWERFUL_MODULES = (
    "os", "sys", "builtins", "importlib", "subprocess", "shutil", "requests", "urllib", "urllib.request",
    "http.client", "httpx", "aiohttp", "pickle", "io", "pathlib", "runpy", "asyncio", "pandas.io",
)
# Functions that may be handed a module, because what they touch is read separately.
MODULE_RECEIVERS = (
    "hasattr", "getattr", "setattr", "delattr", "reload", "object", "dir", "getsource", "delitem", "setitem", "spec_set",
)
# Members that only make sense on a module such as `os`, wherever they turn up.
BORROWED_MODULES = {
    "os": (
        "system", "popen", "environ", "getenv", "remove", "unlink", "listdir", "startfile", "walk", "scandir", "open",
        "getcwd", "chdir", "rename", "replace", "rmdir", "makedirs", "mkdir", "sys", "fdopen", "execv", "execve",
        "spawnv", "spawnl", "kill", "putenv", "path",
    ),
    "sys": ("modules", "path", "executable", "_getframe", "meta_path"),
    "subprocess": ("run", "Popen", "call", "check_output", "check_call", "getoutput", "getstatusoutput"),
    "socket": ("socket", "create_connection", "create_server", "gethostbyname"),
    "shutil": ("rmtree", "copy", "copyfile", "copytree", "move", "copy2", "os"),
    "builtins": ("eval", "exec", "compile", "open", "__import__", "getattr"),
    "importlib": ("import_module", "util", "machinery"),
    "ctypes": ("CDLL", "cdll", "windll", "WinDLL", "util"),
    "requests": ("get", "post", "put", "Session", "request"),
    "urllib": ("request",),
}
# The same words are ordinary methods of a table's column, so alone they say nothing.
COMMON_MEMBERS = ("replace", "rename", "path", "get", "open", "copy", "call", "run", "move", "request", "post", "put", "os")
TELLTALE_CALLS = {
    **each("other_program", "Popen", "check_output", "check_call", "startfile", "create_subprocess_shell"),
    **each("network_access", "urlopen", "urlretrieve", "create_connection"),
    **each("runtime_code", "exec_module", "load_module", "import_module", "find_spec"),
    **each("native_code", "load_extension", "enable_load_extension", "LoadLibrary"),
}
TELLTALE_ATTRIBUTES = (
    "__subclasses__", "__globals__", "__builtins__", "__code__", "__closure__", "__bases__", "__base__", "__mro__",
    "__getattribute__", "__loader__", "__self__", "__import__", "__reduce_ex__", "f_globals", "f_locals", "f_builtins",
    "tb_frame", "gi_frame", "cr_frame", "ag_frame",
)
MODULE_DUNDERS = ("__version__", "__name__", "__file__", "__doc__", "__path__", "__all__")
TELLTALE_TEXT = re.compile(r"__(?:globals|subclasses|builtins|import|getattribute|mro|bases|code|loader)__")
# `DataFrame.query("@name.call()")` runs Python named inside the text.
QUERY_CALL = re.compile(r"@\s*\w+(?:\s*\.\s*\w+)*\s*\(|__\w+__")
ATTACH = re.compile(r"\battach\s+(?:database\s+)?['\"?:]", re.IGNORECASE)
# Calls that turn disguised text back into readable text.
DISGUISES = (
    "base64.", "binascii.", "codecs.", "zlib.", "gzip.decompress", "bz2.decompress", "lzma.decompress",
    "builtins.bytes", "builtins.bytearray", "builtins.chr",
)

HOME_PLACES = {
    "HOME": "~", "USERPROFILE": "~", "HOMEPATH": "~", "HOMEDRIVE": "~", "APPDATA": "~/AppData/Roaming",
    "LOCALAPPDATA": "~/AppData/Local", "ONEDRIVE": "~/OneDrive", "PUBLIC": "C:/Users/Public",
    "PROGRAMDATA": "C:/ProgramData", "PROGRAMFILES": "C:/Program Files", "WINDIR": "C:/Windows",
    "SYSTEMROOT": "C:/Windows", "SYSTEMDRIVE": "C:/", "XDG_CONFIG_HOME": "~/.config", "AUTOMATE_HOME": "~/.automate",
    "TEMP": "%TEMP%", "TMP": "%TEMP%", "TMPDIR": "%TEMP%",
}
OWN_FOLDERS = ("AUTOMATE_INPUT_DIR", "AUTOMATE_OUTPUT_DIR")
# Changing one of these changes where the code connects or what it loads.
ROUTE_VARIABLES = {**each("network_access", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"), "PYTHONPATH": "runtime_code"}

READ, CHANGE, DELETE = ("reads",), ("changes",), ("deletes",)
BOTH = ("reads", "changes")
MODE = "mode"  # decided by the call's own mode argument
NEVER = 99     # the place is only ever given by name
# Calls that take a place: (position, other names for the argument, what happens there).
PATH_CALLS = {
    **dict.fromkeys((
        "builtins.open", "io.open", "codecs.open", "gzip.open", "bz2.open", "lzma.open", "tarfile.open",
        "zipfile.ZipFile", "io.FileIO", "io.open_code",
    ), ((0, ("file", "filename", "name"), MODE),)),
    **dict.fromkeys((
        "os.listdir", "os.scandir", "os.walk", "os.stat", "os.access", "os.readlink", "shutil.disk_usage",
        "numpy.load", "numpy.loadtxt", "numpy.genfromtxt", "numpy.fromfile", "jinja2.FileSystemLoader",
        "linecache.getline", "linecache.getlines", "fileinput.input", "fileinput.FileInput", "tokenize.open",
        "xml.etree.ElementTree.parse", "xml.etree.ElementTree.iterparse", "xml.dom.minidom.parse", "xml.sax.parse",
        "zipfile.Path", "openpyxl.load_workbook", "openpyxl.reader.excel.load_workbook", "PIL.Image.open",
        "matplotlib.pyplot.imread", "matplotlib.image.imread", "lxml.etree.parse", "lxml.html.parse",
        "lxml.etree.iterparse", "lxml.objectify.parse", "glob.glob", "glob.iglob",
    ), ((0, ("path", "top", "file", "fname", "filename", "source", "searchpath", "fp", "pathname"), READ),)),
    **dict.fromkeys(("glob.glob", "glob.iglob"), ((0, ("pathname",), READ), (NEVER, ("root_dir",), READ))),
    **dict.fromkeys(("os.open", "sqlite3.connect", "numpy.memmap"), ((0, ("path", "database", "filename"), BOTH),)),
    **dict.fromkeys((
        "os.mkdir", "os.makedirs", "os.chmod", "os.truncate", "os.utime", "os.chown", "numpy.save", "numpy.savez",
        "numpy.savez_compressed", "numpy.savetxt", "xlsxwriter.Workbook", "xlsxwriter.workbook.Workbook",
        "logging.FileHandler", "logging.handlers.RotatingFileHandler", "logging.handlers.TimedRotatingFileHandler",
    ), ((0, ("name", "path", "file", "fname", "filename"), CHANGE),)),
    "shutil.make_archive": ((0, ("base_name",), CHANGE), (2, ("root_dir",), READ), (3, ("base_dir",), READ)),
    **dict.fromkeys(("os.remove", "os.unlink", "os.rmdir", "os.removedirs", "shutil.rmtree"),
                    ((0, ("path", "name"), DELETE),)),
    **dict.fromkeys(("os.rename", "os.replace", "os.link", "os.symlink", "os.renames", "shutil.move"),
                    ((0, ("src",), BOTH), (1, ("dst",), CHANGE))),
    **dict.fromkeys(("shutil.copy", "shutil.copy2", "shutil.copyfile", "shutil.copytree"),
                    ((0, ("src",), READ), (1, ("dst",), CHANGE))),
    "shutil.unpack_archive": ((0, ("filename",), READ), (1, ("extract_dir",), CHANGE)),
    "pandas.ExcelWriter": ((0, ("path",), CHANGE),),
    "pandas.ExcelFile": ((0, ("path_or_buffer", "io"), READ),),
    "urllib.request.urlretrieve": ((1, ("filename",), CHANGE),),
    **dict.fromkeys(("plotly.io.write_html", "plotly.io.write_image", "plotly.io.write_json"),
                    ((1, ("file",), CHANGE),)),
    **dict.fromkeys(("plotly.offline.plot", "logging.basicConfig"), ((NEVER, ("filename",), CHANGE),)),
    "automate_map.write_point_map": ((NEVER, ("path",), CHANGE),),
    **dict.fromkeys(("tempfile.mkdtemp", "tempfile.mkstemp", "tempfile.TemporaryDirectory", "tempfile.NamedTemporaryFile",
                     "tempfile.TemporaryFile"), ((NEVER, ("dir",), CHANGE),)),
}
# Calls that only look at a place. They are shown when it can be read, and never refused.
PATH_LOOKS = tuple("os.path." + name for name in (
    "exists", "isfile", "isdir", "getsize", "getmtime", "getctime", "getatime", "lexists", "islink",
))
PANDAS_READERS = tuple("read_" + name for name in (
    "csv", "table", "fwf", "excel", "json", "html", "xml", "parquet", "feather", "orc", "stata", "sas", "spss", "hdf",
))
READER_KEYWORDS = ("filepath_or_buffer", "io", "path_or_buf", "path", "path_or_buffer", "source")
# Methods that take a place, whatever they are called on.
PATH_METHODS = {
    **dict.fromkeys((
        "to_csv", "to_excel", "to_json", "to_parquet", "to_html", "to_xml", "to_markdown", "to_latex", "to_feather",
        "to_stata", "to_hdf", "to_orc", "to_string", "to_pickle",
    ), ((0, ("path_or_buf", "excel_writer", "path", "buf", "path_or_buffer"), CHANGE),)),
    **dict.fromkeys(("savefig", "write_html", "write_image", "save", "write_json"),
                    ((0, ("fname", "file", "filename", "fp"), CHANGE),)),
    "extractall": ((0, ("path",), CHANGE),),
    "extract": ((1, ("path",), CHANGE),),
}
# Methods of a path object. Nothing else uses the names in the first group.
OWN_PATH_METHODS = {
    **dict.fromkeys(("read_text", "read_bytes", "iterdir", "rglob"), READ),
    **dict.fromkeys(("write_text", "write_bytes", "touch", "symlink_to", "hardlink_to"), CHANGE),
    **dict.fromkeys(("unlink", "rmdir"), DELETE),
}
SHARED_PATH_METHODS = {
    **dict.fromkeys(("exists", "is_file", "is_dir", "stat", "glob", "walk", "copy", "copy_into"), READ),
    **dict.fromkeys(("mkdir", "chmod"), CHANGE),
    **dict.fromkeys(("rename", "replace", "move", "move_into"), BOTH),
    "open": MODE,
}
TARGET_METHODS = (
    "rename", "replace", "move", "move_into", "copy", "copy_into", "symlink_to", "hardlink_to",
)
# A run that writes one of these could load it again as code.
CODE_ENDINGS = (".py", ".pyw", ".pyc", ".pyd", ".pth", ".so", ".dll", ".dylib")
# Parts of Python that handle text without opening anything. A place or an address handed to one is only text.
TEXT_LIBRARIES = frozenset("""
    re urllib html logging builtins textwrap json datetime csv string os pathlib warnings argparse typing functools
    itertools collections math time uuid hashlib dataclasses enum decimal random copy operator contextlib pprint
""".split())
# Libraries included with the app. An address handed to one is a label unless a table above says otherwise.
QUIET_LIBRARIES = frozenset("""
    pandas numpy plotly matplotlib jinja2 xlsxwriter openpyxl dateutil pytest bs4 lxml automate_map requests httpx
    aiohttp urllib3 PIL
""".split())
