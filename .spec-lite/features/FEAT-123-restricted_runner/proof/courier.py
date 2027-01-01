"""Application-owned file courier. Never runs generated code.

Receives the run's files on stdin, watches the output volume, and returns the
output on stdout. Each file is one JSON header line followed by its bytes.
"""
import json, os, stat, sys, threading, time
LIMITS = json.loads(os.environ["COURIER_LIMITS"])
inp, out = sys.stdin.buffer, sys.stdout.buffer
lock = threading.Lock()

def say(value):
    with lock:
        out.write(json.dumps(value).encode() + b"\n"); out.flush()

def receive():
    while True:
        head = json.loads(inp.readline())
        if head.get("end"): return
        target = head["root"] + "/" + head["path"]
        os.makedirs(os.path.dirname(target), exist_ok=True)
        left = head["size"]
        with open(target, "xb") as f:
            while left:
                chunk = inp.read(min(left, 1 << 20))
                if not chunk: raise EOFError
                f.write(chunk); left -= len(chunk)

def scan(folder="/output", prefix=""):
    """Yield (relative path, lstat) without following links."""
    try: entries = list(os.scandir(folder))
    except OSError: return
    for e in entries:
        try: info = e.stat(follow_symlinks=False)
        except OSError: continue
        yield prefix + e.name, info
        if stat.S_ISDIR(info.st_mode): yield from scan(e.path, prefix + e.name + "/")

def breach():
    total = count = 0
    for _, info in scan():
        count += 1
        if stat.S_ISREG(info.st_mode):
            total += info.st_size
            if info.st_size > LIMITS["file"] or total > LIMITS["total"]: return "output_bytes"
        if count > LIMITS["files"]: return "output_files"
    return None

def watch(stop):
    while not stop.wait(LIMITS["interval"]):
        kind = breach()
        if kind: say({"breach": kind}); return

def send():
    for path, info in scan():
        if stat.S_ISDIR(info.st_mode): continue
        if not stat.S_ISREG(info.st_mode): say({"skipped": path}); continue
        try: fd = os.open("/output/" + path, os.O_RDONLY | os.O_NOFOLLOW)
        except OSError: say({"skipped": path}); continue
        with open(fd, "rb") as f:
            size = os.fstat(fd).st_size
            say({"path": path, "size": size})
            left = size
            while left:
                chunk = f.read(min(left, 1 << 20))
                if not chunk: raise EOFError
                out.write(chunk); left -= len(chunk)
    say({"end": True})

receive(); say({"ready": True})
stop = threading.Event(); t = threading.Thread(target=watch, args=(stop,)); t.start()
inp.readline(); stop.set(); t.join()
kind = breach()
if kind: say({"breach": kind, "final": True}); sys.exit(3)
send()
