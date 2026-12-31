import os
import os as system_tools
import asyncio
import concurrent.futures
from os import system as run, path  # expect: other_program

alias = os
run("dir")
os.popen("dir")  # expect: other_program
system_tools.execv("x", [])  # expect: other_program
alias.startfile("x")  # expect: other_program
os.posix_spawnp("x", [], {})  # expect: other_program
starter = os.spawnl  # expect: other_program
asyncio.create_subprocess_exec("x")  # expect: other_program
concurrent.futures.ProcessPoolExecutor()  # expect: other_program
print(path.join("a", "b"))
