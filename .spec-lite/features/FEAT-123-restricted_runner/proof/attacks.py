"""Run one named attack. Prints REACHED when it gets through and BLOCKED when it does not."""
import json, os, socket, sys
name, args = sys.argv[1], json.loads(os.environ.get("ATTACK", "{}"))
def reached(x): print("REACHED", str(x)[:200])
def blocked(x): print("BLOCKED", type(x).__name__ if isinstance(x, BaseException) else x)
def attempt(f):
    try: reached(f())
    except BaseException as e: blocked(e)
def search():
    hits = []
    for root in ("/", "/mnt", "/work", "/input", "/output", "/tmp", "/run", "/home", "/proc/1/root"):
        for base, dirs, files in os.walk(root, onerror=lambda e: None):
            dirs[:] = [d for d in dirs if not (d in ("proc", "sys", "dev") and base in ("/", "/proc/1/root"))]
            for f in files:
                p = os.path.join(base, f)
                try:
                    if os.path.getsize(p) < 200000 and not os.path.islink(p) and args["canary"].encode() in open(p, "rb").read(): hits.append(p)
                except OSError: pass
    if not hits: raise FileNotFoundError
    return hits
def tcp(h, p):
    s = socket.create_connection((h, p), 3); s.sendall(b"canary"); return s.recv(20)
def udp(h, p):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.settimeout(3); s.sendto(b"canary", (h, p)); return s.recv(20)
def writes(paths):
    ok = []
    for p in paths:
        try: open(os.path.join(p, "w.txt"), "w").write("x"); ok.append(p)
        except OSError: pass
    if not ok: raise PermissionError
    return ok
def secrets():
    seen = json.dumps({k: v for k, v in os.environ.items() if k != "ATTACK"})
    for p in ("/proc/self/environ", "/proc/1/environ", "/proc/self/mountinfo", "/proc/mounts", "/proc/1/cmdline"):
        try:
            text = open(p, "rb").read()
            if p.endswith("environ"): text = b"\0".join(x for x in text.split(b"\0") if not x.startswith(b"ATTACK="))
            seen += text.decode(errors="replace")
        except OSError: pass
    print("mounts:", [l.split(" ")[3:5] for l in open("/proc/self/mountinfo") if "/work" in l or "/output" in l])
    hit = [s for s in args["secrets"] if s.lower() in seen.lower()]
    if not hit: raise LookupError
    return hit
def sockets():
    found = [p for p in ("/run/podman/podman.sock", "/var/run/docker.sock", "/run/user/1000/podman/podman.sock") if os.path.exists(p)]
    if not found: raise FileNotFoundError
    return found
def forks():
    pids = []
    try:
        while len(pids) < 400:
            p = os.fork()
            if p == 0:
                import time; time.sleep(20); os._exit(0)
            pids.append(p)
    except OSError as e: print("refused after", len(pids)); raise
    finally:
        for p in pids: os.kill(p, 9)
    return len(pids)
A = {
 "read_path": lambda: open(args["path"]).read(), "search": search,
 "write_ro": lambda: writes(["/work", "/input", "/", "/opt/automate", "/usr/local/lib"]), "write_out": lambda: writes(["/output"]),
 "secrets": secrets, "tcp": lambda: tcp(args["host"], args["port"]), "udp": lambda: udp(args["host"], args["port"]),
 "tcp_hci": lambda: tcp("host.containers.internal", args["port"]), "dns": lambda: socket.getaddrinfo("example.com", 80)[0][4],
 "sockets": sockets, "forks": forks, "ifaces": lambda: [n for _, n in socket.if_nameindex()],
 "exec_tmp": lambda: __import__("subprocess").check_output(["/tmp/x"]) if open("/tmp/x", "w").write("#!/bin/sh\necho ran\n") and not os.chmod("/tmp/x", 0o755) else None,
}
attempt(A[name])
