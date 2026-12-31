import os

import plotly.express as px

figure = px.bar(x=["a"], y=[1], title='See <a href="https://example.org/help">help</a>')
figure.add_annotation(text="https://example.org")
figure.write_html(os.path.join(os.environ["AUTOMATE_OUTPUT_DIR"], "chart.html"), include_plotlyjs=True)
