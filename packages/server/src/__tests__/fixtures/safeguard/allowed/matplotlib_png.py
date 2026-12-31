import base64
import io
import os

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

plt.plot([1, 2], [2, 3])
plt.savefig(os.path.join(os.environ["AUTOMATE_OUTPUT_DIR"], "plot.png"))
buffer = io.BytesIO()
plt.savefig(buffer, format="png")
print("data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode())
