using System;
using System.Diagnostics;
using Sercat;

var value = new Point { X = -1, Y = 256 };
for (int batch = 0; batch <= 5; batch++) {
    var watch = Stopwatch.StartNew();
    for (int i = 0; i < 100000; i++) {
        var back = PointCodec.Unpack(PointCodec.Pack(value, "dppack"), "dppack");
        if (back.X != value.X || back.Y != value.Y) throw new InvalidOperationException("Point mismatch");
    }
    if (batch > 0) Console.WriteLine(watch.Elapsed.TotalMilliseconds);
}
