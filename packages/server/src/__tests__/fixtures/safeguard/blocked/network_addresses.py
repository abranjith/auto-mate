import pandas as pd

URL = "https://example.org/data.csv"
name = "march"
pd.read_csv(URL)  # expect: network_access
pd.read_csv(f"HTTPS://example.org/{name}.csv")  # expect: network_access
pd.read_excel(io="ftp://example.org/data.xlsx")  # expect: network_access
frame = pd.DataFrame()
frame.to_parquet("s3://bucket/" + name)  # expect: network_access
frame.to_csv("gs://bucket/{}.csv".format(name))  # expect: network_access
