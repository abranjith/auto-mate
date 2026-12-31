import asyncio
import asyncio as aio
import urllib


async def main():
    await asyncio.open_connection("example.org", 80)  # expect: network_access
    await aio.start_server(None, "localhost", 1)  # expect: network_access


urllib.request.urlopen("x")  # expect: network_access
