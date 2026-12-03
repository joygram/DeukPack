"""Run the checked Point workload on Windows from a built DeukPack checkout."""
from pathlib import Path
from shutil import copy
from statistics import median
from subprocess import run
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
STAGE = ROOT / "test-output" / "point-stress"
CLI = ROOT / "dist/cli/main.js"
IDL = ROOT / "test/fixtures/idl/serializer.deuk"

def command(args, cwd, capture=False):
    return run(args, cwd=cwd, check=True, text=True, stdout=-1 if capture else None).stdout

def measure(language):
    folder = STAGE / language
    folder.mkdir(parents=True, exist_ok=True)
    output = folder / "generated" if language == "python" else folder
    command(["node", CLI, "gen", IDL, "--lang", language, "--out", output], ROOT)
    if language in ("typescript", "javascript"):
        (folder / "package.json").write_text('{"type":"module"}')
        if language == "typescript":
            command(["node", ROOT / "node_modules/typescript/bin/tsc", "--target", "es2022",
                     "--module", "commonjs", "--moduleResolution", "node", "--skipLibCheck",
                     *folder.glob("*.ts")], folder)
            (folder / "package.json").write_text('{"type":"commonjs"}')
        copy(HERE / "point.mjs", folder)
        args = ["node", "point.mjs"]
    elif language == "python":
        copy(HERE / "point.py", folder)
        args = [sys.executable, "point.py"]
    elif language == "rust":
        copy(HERE / "point.rs", folder)
        command(["rustc", "--edition=2021", "-O", "point.rs"], folder)
        args = [folder / "point.exe"]
    elif language == "cpp":
        copy(HERE / "point.cpp", folder)
        (folder / "CMakeLists.txt").write_text("cmake_minimum_required(VERSION 3.16)\nproject(point LANGUAGES CXX)\nset(CMAKE_CXX_STANDARD 20)\nadd_executable(point point.cpp dp_serializer.cpp sercat.codec.cpp)\n")
        command(["cmake", "-S", ".", "-B", "build"], folder)
        command(["cmake", "--build", "build", "--config", "Release"], folder)
        args = [folder / "build/Release/point.exe"]
    elif language == "csharp":
        copy(HERE / "PointStress.cs", folder)
        (folder / "point.csproj").write_text('<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net11.0</TargetFramework><Nullable>enable</Nullable></PropertyGroup></Project>')
        command(["dotnet", "build", "-c", "Release"], folder)
        args = ["dotnet", "bin/Release/net11.0/point.dll"]
    elif language == "go":
        for name in ("go.mod", "go.sum", "point_test.go", "concurrent_test.go"):
            copy(HERE / "go" / name, folder)
        args = ["go", "test", "-v", "-run", "^Test(Stress|ConcurrentBundles)$", "-bench", "BenchmarkPoint", "-benchtime=300ms", "-count=1"]
    raw = command(args, folder, capture=True)
    (folder / "results.txt").write_text(raw)
    if language == "go":
        samples = [float(line.split()[1]) for line in raw.splitlines() if line.startswith("dppack ")]
    else:
        samples = [float(line) for line in raw.splitlines()]
    if len(samples) != 5:
        raise ValueError(f"{language}: expected five batch timings")
    print(f"{language}: {median(samples):.3f} ms median, {1e8/median(samples):,.0f} checked round trips/s", flush=True)

if __name__ == "__main__":
    for language in sys.argv[1:] or ["typescript","javascript","python","cpp","csharp","rust","go"]:
        measure(language)
