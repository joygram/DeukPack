import { Point } from './sercat.js';
import { PointCodec } from './sercat.codec.js';
const value = Object.assign(new Point(), { x: -1, y: 256 });
for (let batch = 0; batch <= 5; batch++) {
  const start = performance.now();
  for (let i = 0; i < 100000; i++) {
    const back = PointCodec.unpack(PointCodec.pack(value, 'dppack'), 'dppack');
    if (back.x !== value.x || back.y !== value.y) throw Error('Point mismatch');
  }
  if (batch) console.log(performance.now() - start);
}
