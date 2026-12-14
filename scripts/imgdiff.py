import sys
from PIL import Image
import numpy as np

a = np.asarray(Image.open(sys.argv[1]).convert('L').resize((160, 90))).astype(np.float32)
b = np.asarray(Image.open(sys.argv[2]).convert('L').resize((160, 90))).astype(np.float32)
print(round(float(np.abs(a - b).mean()) / 255.0, 4))
