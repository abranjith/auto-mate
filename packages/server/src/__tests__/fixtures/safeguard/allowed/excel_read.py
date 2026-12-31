import os

import openpyxl
import pandas as pd

path = os.path.join(os.environ["AUTOMATE_INPUT_DIR"], "book.xlsx")
frames = pd.read_excel(path, sheet_name=None)
book = openpyxl.load_workbook(filename=path, read_only=True)
for sheet in book.worksheets:
    print(sheet.title, len(frames))
