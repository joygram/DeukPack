#!/usr/bin/env bash
# The python native crate (deukpack gen, python.native) as a Pyodide wheel: wasm32-emscripten, loaded in the
# browser beside pydantic-core. Linux only (a build agent, WSL): `deukpack native pyodide` runs this.
#   build-native-pyodide.sh <crate dir> <pyodide version> <out dir>
# Tools go once into a cache directory and are reused: pyodide-build, that version's cross-build environment, the
# emscripten and Rust toolchain it names. The wheel's platform tag is the one that Pyodide version loads.
set -euo pipefail

CRATE="$(cd "${1:?crate directory (the native/ of the python output)}" && pwd)"
VERSION="${2:?pyodide version (the runtime the wheel is loaded into)}"
OUT="${3:?output directory for the wheel}"
CACHE="${DEUKPACK_PYODIDE_CACHE:-$HOME/.cache/deukpack-pyodide}"
[ -f "$CRATE/Cargo.toml" ] && [ -f "$CRATE/pyproject.toml" ] \
  || { echo "[deukpack native] $CRATE holds no Cargo.toml and pyproject.toml: run deukpack gen with python.native" >&2; exit 2; }
[ "$(uname -s)" = "Linux" ] || { echo "[deukpack native] a Pyodide wheel is built on Linux (pyodide-build)" >&2; exit 2; }

# WSL hands down the Windows PATH, and may bridge cargo or python to Windows programs: Linux tools only
export PATH="$HOME/.cargo/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin"
command -v rustup >/dev/null || { echo "[deukpack native] rustup is not installed (https://rustup.rs)" >&2; exit 2; }
command -v git >/dev/null || { echo "[deukpack native] git is not installed" >&2; exit 2; }
PYTHON="${DEUKPACK_PYODIDE_PYTHON:-/usr/bin/python3}"
"$PYTHON" -c 'import venv' 2>/dev/null \
  || { echo "[deukpack native] $PYTHON has no venv module (set DEUKPACK_PYODIDE_PYTHON to a Python of the version Pyodide runs)" >&2; exit 2; }

mkdir -p "$CACHE"
VENV="$CACHE/venv"
if [ ! -x "$VENV/bin/pyodide" ]; then
  rm -rf "$VENV"
  "$PYTHON" -m venv "$VENV"
  "$VENV/bin/pip" install --quiet pyodide-build pyodide-cli maturin
fi
export PATH="$VENV/bin:$PATH"

# the cross-build environment of the very runtime version; it names the emscripten and Rust toolchain
export PYODIDE_XBUILDENV_PATH="$CACHE/xbuildenv"
pyodide xbuildenv install "$VERSION" >/dev/null
EMSCRIPTEN="$(pyodide config get emscripten_version)"
RUST="$(pyodide config get rust_toolchain)"
echo "[deukpack native] pyodide $VERSION, emscripten $EMSCRIPTEN, rust $RUST"

if [ ! -d "$CACHE/emsdk" ]; then
  git clone --quiet --depth 1 https://github.com/emscripten-core/emsdk.git "$CACHE/emsdk"
fi
if [ "$(cat "$CACHE/emsdk/.deukpack-version" 2>/dev/null)" != "$EMSCRIPTEN" ]; then
  (cd "$CACHE/emsdk" && git pull --quiet && ./emsdk install "$EMSCRIPTEN" >/dev/null && ./emsdk activate "$EMSCRIPTEN" >/dev/null)
  echo "$EMSCRIPTEN" > "$CACHE/emsdk/.deukpack-version"
fi
# shellcheck disable=SC1091
source "$CACHE/emsdk/emsdk_env.sh" >/dev/null 2>&1

rustup toolchain install "$RUST" --profile minimal >/dev/null 2>&1
rustup target add wasm32-unknown-emscripten --toolchain "$RUST" >/dev/null 2>&1
export RUSTUP_TOOLCHAIN="$RUST"

# built on a copy: the generated crate stays as generated
WORK="$CACHE/crate"
rm -rf "$WORK"
mkdir -p "$WORK"
cp -r "$CRATE/." "$WORK/"
rm -rf "$WORK/target" "$WORK/dist"
(cd "$WORK" && pyodide build >/dev/null)

mkdir -p "$OUT"
for wheel in "$WORK"/dist/*.whl; do
  cp "$wheel" "$OUT/"
  echo "[deukpack native] $(basename "$wheel") -> $OUT"
done
