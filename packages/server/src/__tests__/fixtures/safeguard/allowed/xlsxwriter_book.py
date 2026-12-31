import os

import xlsxwriter

book = xlsxwriter.Workbook(os.path.join(os.environ["AUTOMATE_OUTPUT_DIR"], "report.xlsx"))
sheet = book.add_worksheet("Totals")
sheet.write(0, 0, "Total", book.add_format({"num_format": "#,##0.00"}))
sheet.write_url(1, 0, "https://example.org")
sheet.write_formula(2, 0, "=A1/2")
book.close()
