def compile(rows):
    return [row for row in rows]


def summarise(exec, items):
    return exec, compile(items)


def code(value):
    eval = value
    return eval


requests = [code(1)]
socket = {"requests": requests}
print(requests.count(1), socket.get("requests"), summarise(1, []))
