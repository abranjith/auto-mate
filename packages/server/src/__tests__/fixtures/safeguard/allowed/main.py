import concurrent.futures
import asyncio
import os
import sys


def main():
    with concurrent.futures.ThreadPoolExecutor() as pool:
        list(pool.map(str, [1, 2]))
    asyncio.run(asyncio.sleep(0))
    print(getattr(os, "getcwd")(), getattr(sys, "argv"), os.environ.get("AUTOMATE_AS_OF"), f"file: {os.sep}")


if __name__ == "__main__":
    main()
