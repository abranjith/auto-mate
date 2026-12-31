import os
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, Template

TEMPLATE = """<html><a href="https://example.org">Source</a>{% for row in rows %}<p>{{ row }}</p>{% endfor %}</html>"""
html = Template(TEMPLATE).render(rows=[1, 2])
Path(os.environ["AUTOMATE_OUTPUT_DIR"], "report.html").write_text(html, encoding="utf-8")
Environment(loader=FileSystemLoader(Path(__file__).parent))
