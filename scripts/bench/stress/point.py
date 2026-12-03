from time import perf_counter
from generated.sercat import Point
from generated.sercat_codec import PointCodec

value = Point(x=-1, y=256)
for batch in range(6):
    start = perf_counter()
    for _ in range(100_000):
        back = PointCodec.unpack(PointCodec.pack(value, 'dppack'), 'dppack')
        if back.x != value.x or back.y != value.y:
            raise ValueError('Point mismatch')
    if batch:
        print((perf_counter() - start) * 1000)
