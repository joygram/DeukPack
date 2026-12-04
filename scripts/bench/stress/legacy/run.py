"""Generate all three model families, run paired Go measurements and enforce the release criterion."""
import csv
import os
import shutil
import statistics
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
STAGE = ROOT / "test-output" / "go-legacy-proof"

def run(args, **kwargs):
    return subprocess.run(args, cwd=STAGE, check=True, text=True, **kwargs)

def summarize(rows):
    failures = []
    for shape in ("Point", "Event", "Batch"):
        def sample(codec, column):
            result = [float(r[column]) for r in rows if r[1:3] == [shape, codec]]
            if len(result) != 30:
                raise ValueError(f"{shape}/{codec}: expected 30 samples")
            return result
        for codec, peer in (("xpb", "protobuf"), ("xtbinary", "Thrift-binary"), ("xtcompact", "Thrift-compact"), ("dpjson", "JSON")):
            for column, op in ((6, "pack"), (7, "unpack")):
                ratios = [p / c for p, c in zip(sample(peer, column), sample(codec, column))]
                print(f"{shape} {codec} {op}: {statistics.median(sample(codec, column)):.0f} ns/op, {statistics.median(ratios):.2f}x official throughput")
        if shape == "Point":
            print(f"Point dpcsv: pack {statistics.median(sample('dpcsv', 6)):.0f}, unpack {statistics.median(sample('dpcsv', 7)):.0f} ns/op")
        for peer in ("protobuf", "Thrift-binary", "Thrift-compact", "JSON"):
            for column, op in [(6, "pack"), (7, "unpack")]:
                ratios = [p / d for p,d in zip(sample(peer,column),sample("dppack",column))]
                run_medians = [statistics.median(ratios[i:i+10]) for i in range(0,30,10)]
                q1 = statistics.quantiles(ratios, n=4, method="inclusive")[0]
                print(f"{shape:5} {peer:15} {op:6} median {statistics.median(ratios):.2f}x, Q1 {q1:.2f}x")
                if min(run_medians) <= 1 or q1 <= 1:
                    failures.append((shape,peer,op))
    if failures:
        raise SystemExit(f"Performance criterion failed: {failures}")

if __name__ == "__main__":
    STAGE.mkdir(parents=True, exist_ok=True)
    for name in ("go.mod", "go.sum", "comparison_test.go"):
        shutil.copy(HERE / name, STAGE)
    run(["node", ROOT / "dist/cli/main.js","gen",HERE / "comparison.thrift","--lang","go","--out",STAGE / "dpmodel"])
    run([os.getenv("THRIFT","thrift"),"--gen","go","--out",STAGE,HERE / "comparison.thrift"])
    run([os.getenv("PROTOC","protoc"),f"-I{HERE}",
         "--plugin=protoc-gen-go="+(os.getenv("PROTOC_GEN_GO") or shutil.which("protoc-gen-go") or "protoc-gen-go"),
         f"--go_out={STAGE}","--go_opt=module=comparisonbench","comparison.proto"])
    run(["go","test","-count=1","-run","^TestGeneratedWireCompatibility$"])
    result = run(["go","test","-v","-count=3","-run","^TestComparison$"],capture_output=True,
                 env={**os.environ,"GOMAXPROCS":"1"})
    rows=list(csv.reader(line for line in result.stdout.splitlines() if line.startswith("sample,")))
    with (STAGE / "samples.csv").open("w",newline="") as dest:
        csv.writer(dest).writerows(rows)
    summarize(rows)
