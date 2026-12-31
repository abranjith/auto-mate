import numpy as np

library = np.ctypeslib.load_library("x", ".")  # expect: native_code
