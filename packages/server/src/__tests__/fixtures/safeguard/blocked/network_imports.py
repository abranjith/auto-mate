"""Every import form of a networking library."""
import json
import socket  # expect: network_access
import requests as r  # expect: network_access
import urllib.request  # expect: network_access
from http import client  # expect: network_access
from urllib import request, parse  # expect: network_access
from aiohttp import (
    ClientTimeout,  # expect: network_access
)

print(json.dumps({}), r, socket.gethostname(), client, request, parse, ClientTimeout)
