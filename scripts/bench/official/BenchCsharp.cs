// dppack against the official libraries on .NET: Google.Protobuf (code protoc generated) and Apache Thrift (code
// the thrift compiler generated, on the ApacheThrift runtime). Same records, same values: each official object is
// built by reading the bytes our own codec wrote in that library's format.
// Built and run by scripts/bench/official-csharp.ts:  BenchCsharp <bench stage dir>
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Threading;
using Google.Protobuf;
using Thrift;
using Thrift.Protocol;
using Thrift.Transport.Client;

internal static class BenchCsharp
{
    private sealed class Row
    {
        public string Record = "";
        public string Codec = "";
        public int Bytes;
        public double Pack;
        public double Unpack;
        public long PackAlloc;
        public long UnpackAlloc;
    }

    private static readonly List<Row> Rows = new();
    private static readonly TConfiguration Config = new();

    // calls per second: loops calibrated to 50 ms, median of 7, after a warm-up long enough for the tiered JIT
    // to reach its optimized code (a cold first measurement runs unoptimized code)
    private static double Rate(Action work)
    {
        for (int round = 0; round < 3; round += 1)
        {
            long warm = Stopwatch.GetTimestamp();
            while (Stopwatch.GetElapsedTime(warm).TotalMilliseconds < 150) work();
            Thread.Sleep(50);
        }

        long count = 1;
        for (;;)
        {
            long start = Stopwatch.GetTimestamp();
            for (long i = 0; i < count; i += 1) work();
            if (Stopwatch.GetElapsedTime(start).TotalMilliseconds >= 50) break;
            count *= 2;
        }

        var samples = new List<double>();
        for (int s = 0; s < 7; s += 1)
        {
            long start = Stopwatch.GetTimestamp();
            for (long i = 0; i < count; i += 1) work();
            samples.Add(Stopwatch.GetElapsedTime(start).TotalSeconds / count);
        }

        samples.Sort();
        return 1.0 / samples[samples.Count / 2];
    }

    // managed bytes one call allocates
    private static long Allocated(Action work)
    {
        work();
        long before = GC.GetAllocatedBytesForCurrentThread();
        for (int i = 0; i < 64; i += 1) work();
        return (GC.GetAllocatedBytesForCurrentThread() - before) / 64;
    }

    private static void Measure(string record, string codec, Func<byte[]> pack, Func<byte[], Action> unpackOf)
    {
        byte[] data = pack();
        Action unpack = unpackOf(data);
        unpack();
        Action packOnly = () => pack();
        Rows.Add(new Row
        {
            Record = record, Codec = codec, Bytes = data.Length,
            Pack = Rate(packOnly), Unpack = Rate(unpack),
            PackAlloc = Allocated(packOnly), UnpackAlloc = Allocated(unpack),
        });
        Console.Error.WriteLine("[official] " + record + " " + codec);
    }

    private static void Own(string record, string format, Func<string, byte[]> pack, Action<byte[], string> unpack)
    {
        Measure(record, format + " (DeukPack)", () => pack(format), data => () => unpack(data, format));
    }

    private static byte[] ThriftPack(TBase value, Func<TMemoryBufferTransport, TProtocol> protocol)
    {
        using var transport = new TMemoryBufferTransport(Config);
        value.WriteAsync(protocol(transport), CancellationToken.None).GetAwaiter().GetResult();
        return transport.GetBuffer();
    }

    private static T ThriftUnpack<T>(byte[] data, Func<TMemoryBufferTransport, TProtocol> protocol) where T : TBase, new()
    {
        using var transport = new TMemoryBufferTransport(data, Config);
        var value = new T();
        value.ReadAsync(protocol(transport), CancellationToken.None).GetAwaiter().GetResult();
        return value;
    }

    private static void OfficialThrift<T>(string record, string label, T value, Func<TMemoryBufferTransport, TProtocol> protocol) where T : TBase, new()
    {
        Measure(record, label, () => ThriftPack(value, protocol), data => () => ThriftUnpack<T>(data, protocol));
    }

    private static void OfficialProto<T>(string record, MessageParser<T> parser, byte[] ours) where T : IMessage<T>
    {
        T message = parser.ParseFrom(ours);
        Measure(record, "Google.Protobuf", () => message.ToByteArray(), data => () => parser.ParseFrom(data));
    }

    private static void Record<T>(
        string stage, string record, Func<byte[], string, object> unpack, Func<object, string, byte[]> pack, bool proto, Action<byte[]>? official)
        where T : TBase, new()
    {
        byte[] seed = File.ReadAllBytes(Path.Combine(stage, "oracle", "sercat." + record + ".filled.seed"));
        object value = unpack(seed, "dppack");
        Func<string, byte[]> packValue = format => pack(value, format);
        Action<byte[], string> unpackOnly = (data, format) => unpack(data, format);

        Own(record, "dppack", packValue, unpackOnly);
        Own(record, "xtbinary", packValue, unpackOnly);
        T thrift = ThriftUnpack<T>(packValue("xtbinary"), transport => new TBinaryProtocol(transport));
        OfficialThrift(record, "TBinaryProtocol (Apache Thrift)", thrift, transport => new TBinaryProtocol(transport));
        Own(record, "xtcompact", packValue, unpackOnly);
        OfficialThrift(record, "TCompactProtocol (Apache Thrift)", thrift, transport => new TCompactProtocol(transport));
        if (proto)
        {
            Own(record, "xpb", packValue, unpackOnly);
            official!(packValue("xpb"));
        }
    }

    private static string Short(double value) =>
        value >= 1e6 ? (value / 1e6).ToString("0.00", CultureInfo.InvariantCulture) + "M" : Math.Round(value / 1e3).ToString(CultureInfo.InvariantCulture) + "K";

    public static int Main(string[] args)
    {
        string stage = args[0];
        Record<DpOfficial.Thrift.Point>(stage, "Point", (d, f) => Sercat.PointCodec.Unpack(d, f), (v, f) => Sercat.PointCodec.Pack((Sercat.Point)v, f), true,
            ours => OfficialProto("Point", Gate.sercat_Point.Parser, ours));
        Record<DpOfficial.Thrift.Flat>(stage, "Flat", (d, f) => Sercat.FlatCodec.Unpack(d, f), (v, f) => Sercat.FlatCodec.Pack((Sercat.Flat)v, f), true,
            ours => OfficialProto("Flat", Gate.sercat_Flat.Parser, ours));
        Record<DpOfficial.Thrift.Bundles>(stage, "Bundles", (d, f) => Sercat.BundlesCodec.Unpack(d, f), (v, f) => Sercat.BundlesCodec.Pack((Sercat.Bundles)v, f), false, null);
        Record<DpOfficial.Thrift.Tree>(stage, "Tree", (d, f) => Sercat.TreeCodec.Unpack(d, f), (v, f) => Sercat.TreeCodec.Pack((Sercat.Tree)v, f), true,
            ours => OfficialProto("Tree", Gate.sercat_Tree.Parser, ours));

        string[] records = { "Point", "Flat", "Bundles", "Tree" };
        Console.WriteLine(".NET " + Environment.Version + ", Google.Protobuf " + typeof(IMessage).Assembly.GetName().Version
            + ", ApacheThrift " + typeof(TBase).Assembly.GetName().Version + ", median of 7 calibrated loops\n");
        Console.WriteLine("| record | codec | bytes | pack ops/s | unpack ops/s | pack heap B | unpack heap B |");
        Console.WriteLine("|---|---|---:|---:|---:|---:|---:|");
        foreach (Row row in Rows)
        {
            Console.WriteLine("| " + row.Record + " | " + row.Codec + " | " + row.Bytes + " | " + Short(row.Pack) + " | " + Short(row.Unpack)
                + " | " + row.PackAlloc + " | " + row.UnpackAlloc + " |");
        }

        Console.WriteLine("\n| dppack vs official (pack / unpack speed) | " + string.Join(" | ", records) + " |");
        Console.WriteLine("|---|---:|---:|---:|---:|");
        foreach (string name in new[] { "TBinaryProtocol (Apache Thrift)", "TCompactProtocol (Apache Thrift)", "Google.Protobuf" })
        {
            var cells = new List<string>();
            foreach (string record in records)
            {
                Row mine = Rows.Find(row => row.Record == record && row.Codec == "dppack (DeukPack)")!;
                Row? other = Rows.Find(row => row.Record == record && row.Codec == name);
                cells.Add(other is null ? "" : "x" + (mine.Pack / other.Pack).ToString("0.00", CultureInfo.InvariantCulture)
                    + " / x" + (mine.Unpack / other.Unpack).ToString("0.00", CultureInfo.InvariantCulture));
            }

            Console.WriteLine("| " + name + " | " + string.Join(" | ", cells) + " |");
        }

        return 0;
    }
}
