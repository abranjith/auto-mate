import subprocess  # expect: other_program
import sys
from multiprocessing import Pool  # expect: other_program
from concurrent.futures import ProcessPoolExecutor as Workers  # expect: other_program
import webbrowser as browser  # expect: other_program

subprocess.run([sys.executable, "main.py"], check=True)
with Pool() as pool, Workers() as workers:
    browser.open("x")
