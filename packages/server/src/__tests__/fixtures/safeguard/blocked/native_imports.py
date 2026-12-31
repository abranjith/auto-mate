import ctypes  # expect: native_code
import ctypes.util  # expect: native_code
from cffi import FFI  # expect: native_code
from numpy import f2py  # expect: native_code

print(ctypes.CDLL, FFI, f2py)
