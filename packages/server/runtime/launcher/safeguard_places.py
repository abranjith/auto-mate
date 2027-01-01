"""Reads a website, a folder, or a program from text. Pure functions, no code.

Each returns what to show, or why it must be refused. Text that stops before
the part that matters is refused, never guessed.
"""

import ipaddress
import re

from safeguard_tables import MAX_TARGET, REFUSED_PROGRAM_ENDINGS, REFUSED_PROGRAMS

SCHEMES = r"(https?|ftps?|sftp|s3a?|gs|gcs|az|abfss?|adl|hdfs|wss?|ssh|smb|github)"
ADDRESS = re.compile(SCHEMES + r"://", re.IGNORECASE)
ADDRESS_START = re.compile(SCHEMES + r":", re.IGNORECASE)
OUTSIDE_TEXT = (
    ("device path", re.compile(r"[\\/]{2}[?.][\\/]")),
    ("network share", re.compile(r"(?:\\\\|//)[^\\/\s]+[\\/][^\\/\s]")),
    ("drive", re.compile(r"[A-Za-z]:[\\/]")),
    ("home folder", re.compile(r"~[\\/]")),
    ("temporary folder", re.compile(r"%TEMP%")),
    ("file address", re.compile(r"file:(?!\s)", re.IGNORECASE)),
    ("system folder", re.compile(
        r"/(?:home|Users|etc|tmp|var|mnt|Volumes|root|usr|opt|proc|sys|dev|private|Library|Applications)/")),
)
# Parts of a path, in lower case, that hold passwords or keys, or start programs with the computer.
PROTECTED_PARTS = frozenset((
    ".automate", ".ssh", ".aws", ".gnupg", ".azure", ".kube", ".docker", ".netrc", "_netrc", ".git-credentials",
    ".pypirc", ".npmrc", ".mozilla", ".password-store", "keychains", "launchagents", "launchdaemons", "startup",
    "autostart", "startupitems", ".bashrc", ".bash_profile", ".zshrc", ".zprofile", ".profile", ".bash_login",
    "shadow", "sudoers", "cron.d", "crontab", "init.d", "rc.local", ".pi", "id_rsa", "id_ed25519",
))
PROTECTED_RUNS = tuple(tuple(text.split("/")) for text in (
    "google/chrome", "microsoft/edge", "bravesoftware/brave-browser", "mozilla/firefox", "chromium/user data",
    "opera software", "application support/firefox", ".config/google-chrome", ".config/chromium",
    "microsoft/credentials", "microsoft/protect", "microsoft/vault", "system32/config", "system32/tasks",
    ".config/systemd", "etc/systemd", "etc/cron.daily", "windowspowershell", ".config/gcloud", "gnome-keyring",
    ".local/share/keyrings",
))


def outside_kind(text):
    """Name the kind of outside place a text begins with, or None."""
    return next((kind for kind, pattern in OUTSIDE_TEXT if pattern.match(text)), None)


def is_absolute(text):
    """Whether a path names its place from the top, so it is not inside the run's own folder."""
    return bool(outside_kind(text) or re.match(r"[\\/]|[A-Za-z]:|~$", text))


def path_parts(text):
    """Split a path the way every system would read it: case, slashes, dots, and trailing spaces do not matter."""
    parts = re.split(r"[\\/]+", text.strip().lower())
    return [part for part in (part if part == ".." else part.rstrip(". ") for part in parts) if part not in ("", "?")]


def is_protected(text, data_folders=()):
    """Whether a path names a place that is never allowed."""
    parts = path_parts(text)
    if any(part in PROTECTED_PARTS for part in parts):
        return True
    for run in (*PROTECTED_RUNS, *(tuple(path_parts(folder)) for folder in data_folders)):
        if run and any(tuple(parts[start:start + len(run)]) == run for start in range(len(parts) - len(run) + 1)):
            return True
    return False


def read_place(text, complete, data_folders=()):
    """Read a path. Returns ("inside", None), ("folder", target), or (rule, name) when it is refused."""
    if text.lower().startswith("file:"):
        text = re.sub(r"^file:/{0,2}", "", text, flags=re.IGNORECASE)
        text = re.sub(r"^/+(?=[A-Za-z]:)", "", text) or "/"
    if re.match(r"[\\/]{2}[?.][\\/]", text):
        if text[2] == "." or not re.match(r"[A-Za-z]:", text[4:]):
            return "outside_path", "device path"
        text = text[4:]
    parts = path_parts(text)
    if ".." in parts or (not complete and re.search(r"(?:^|[\\/])\.{1,2}$", text)):
        return "outside_path", ".."
    if is_protected(text, data_folders):
        return "protected_place", "protected place"
    if not is_absolute(text):
        return ("inside", None) if text or complete else ("outside_path", "unreadable place")
    # "AUTOMA~1" is a second, hidden name for a folder on Windows.
    if any(re.search(r"~\d", part) for part in parts):
        return "outside_path", "shortened name"
    return "folder", shown_folder(text, complete)


def shown_folder(text, complete):
    """The folder to show: without a file name, and without a last part that is only half known."""
    head, separator, last = re.fullmatch(r"(.*?)([\\/]*)([^\\/]*)", text, re.DOTALL).groups()
    at_top = not head or head.endswith(":")
    if last and separator and ("." in last.strip(".") or not complete):
        text = head + (separator[0] if at_top else "")
    elif separator and not last:
        text = head + (separator[0] if at_top else "")
    return text[:MAX_TARGET]


def read_website(text, complete):
    """Read an address. Returns ("website", target) or (rule, name) when the site cannot be read or is refused."""
    text = text.strip()
    found = ADDRESS.match(text)
    if not found:
        return "network_access", "unreadable address"
    scheme, rest = found.group(1).lower(), text[found.end():]
    authority = re.split(r"[/?#]", rest, maxsplit=1)[0]
    if not authority or (len(authority) == len(rest) and not complete):
        return "network_access", "unreadable address"
    if re.search(r"[@\\\s%]", authority):
        return "network_access", "disguised address"
    host, port = split_port(authority)
    if host is None:
        return "network_access", "unreadable address"
    if is_this_computer(host):
        return "protected_place", "this computer"
    shown = host + (f":{port}" if port else "")
    return "website", (shown if scheme == "https" else f"{scheme}://{shown}")[:MAX_TARGET]


def split_port(authority):
    """Return the host and its port, or (None, None). Lookalike letters become the code the network really uses."""
    plain = re.fullmatch(r"(\[[0-9a-fA-F:.]+\]|[^:\[\]]+)(?::(\d*))?", authority)
    if not plain:
        return None, None
    host = plain.group(1).rstrip(".").lower()
    if not host.isascii():
        try:
            host = host.encode("idna").decode("ascii")
        except UnicodeError:
            return None, None
    return (host, plain.group(2) or "") if host else (None, None)


def address_number(text):
    """Read one part of an old-style address, which may be decimal, octal, or hexadecimal."""
    if re.fullmatch(r"0x[0-9a-f]+", text):
        return int(text, 16)
    if re.fullmatch(r"0[0-7]*", text):
        return int(text, 8)
    return int(text) if re.fullmatch(r"[0-9]{1,12}", text) else None


def old_address(host):
    """Return the full address of a shortened one such as `127.1` or `2130706433`, or None."""
    numbers = [address_number(part) for part in host.split(".")]
    if not 1 <= len(numbers) <= 4 or None in numbers:
        return None
    total = sum(item << (8 * (3 - index)) for index, item in enumerate(numbers[:-1]))
    return ipaddress.ip_address((total + numbers[-1]) & 0xFFFFFFFF)


def is_this_computer(host):
    """Whether a host is the computer itself, in any spelling."""
    if host == "localhost" or host.endswith((".localhost", ".localdomain")):
        return True
    try:
        address = ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        address = old_address(host)
    if address is None:
        return False
    address = getattr(address, "ipv4_mapped", None) or address
    return address.is_loopback or address.is_unspecified or address.is_link_local


def read_program(text, complete, data_folders=()):
    """Read a program's name. Returns ("program", target) or (rule, name) when it is refused."""
    if not text.strip() or not complete:
        return "other_program", "unreadable program"
    name = (path_parts(text) or [""])[-1]
    bare = re.sub(r"\.(?:exe|com)$", "", name)
    versionless = re.sub(r"[\d.]+$", "", bare).rstrip("-")
    if name.endswith(REFUSED_PROGRAM_ENDINGS) or bare in REFUSED_PROGRAMS or versionless in REFUSED_PROGRAMS:
        return "other_program", "runs other code"
    if re.search(r"[\\/]", text):
        rule, found = read_place(text, True, data_folders)
        # A program in the run's own folder would be one the code put there itself.
        if rule != "folder":
            return ("other_program", "runs other code") if rule == "inside" else (rule, found)
    return "program", text.strip()[:MAX_TARGET]
