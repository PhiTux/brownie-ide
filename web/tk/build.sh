#!/bin/bash
# Builds tkinter.zip: Tcl/Tk for WebAssembly, on top of the windows in this
# directory, with Python's own tkinter and turtle. Only needed after a change
# here, or for another version of Pyodide; the result is in the repository.
#
#   web/tk/build.sh <directory>     downloads and builds there; again only what has changed
#
# Needs Linux on x86-64 with make, Python and the headers of X11 (Debian and
# Ubuntu: libx11-dev). They are only read, nothing of X is linked.
set -euo pipefail

# All of these belong to the version of Pyodide in python.lock.json.
PYODIDE=314.0.8
PYTHON=3.14.2
EMSCRIPTEN=5.0.3
TCL=core-8-6-17

here=$(cd "$(dirname "$0")" && pwd)
work=${1:?"usage: build.sh <directory>"}
mkdir -p "$work" && cd "$work" && work=$PWD
get() { curl -sfL --retry 3 "$1"; }

# ---- downloads ----

if [ ! -d install ]; then
	release=$(get https://raw.githubusercontent.com/emscripten-core/emsdk/main/emscripten-releases-tags.json | python3 -Ic "import json, sys; print(json.load(sys.stdin)['releases']['$EMSCRIPTEN'])")
	get "https://storage.googleapis.com/webassembly/emscripten-releases-builds/linux/$release/wasm-binaries.tar.xz" | tar xJ
fi
[ -d xbuildenv ] || get "https://github.com/pyodide/pyodide/releases/download/$PYODIDE/xbuildenv-$PYODIDE.tar.bz2" | tar xj
for part in tcl tk; do
	[ -d $part-$TCL ] || get "https://codeload.github.com/tcltk/$part/tar.gz/refs/tags/$TCL" | tar xz
done
if [ ! -d cpython-$PYTHON ]; then
	get "https://codeload.github.com/python/cpython/tar.gz/refs/tags/v$PYTHON" | tar xz --wildcards "cpython-$PYTHON/Lib/tkinter/*" "cpython-$PYTHON/Lib/turtle.py" "cpython-$PYTHON/Modules/_tkinter.c" "cpython-$PYTHON/Modules/tkinter.h" "cpython-$PYTHON/Modules/clinic/_tkinter.c.h" "cpython-$PYTHON/LICENSE"
fi
if [ ! -d x11 ]; then
	[ -f /usr/include/X11/Xlib.h ] || { echo "The headers of X11 are missing (libx11-dev)." >&2; exit 1; }
	mkdir x11 && cp -r /usr/include/X11 x11/
fi
printf "LLVM_ROOT='%s'\nBINARYEN_ROOT='%s'\nNODE_JS='%s'\n" "$work/install/bin" "$work/install" "$(command -v node)" > config
export EM_CONFIG=$work/config EMCC_SKIP_SANITY_CHECK=1 PATH=$work/install/emscripten:$PATH

# ---- Tcl and Tk ----

export CFLAGS="-O2 -fPIC -fwasm-exceptions -sSUPPORT_LONGJMP=wasm -DNDEBUG"
options="--host=wasm32-unknown-linux --disable-shared --disable-threads --prefix=/lib/tcltk"
mkdir -p build/tcl build/tk
python3 -I "$here/patch.py" tk-$TCL cpython-$PYTHON/Modules/_tkinter.c build/_tkinter.c
if [ ! -f build/tcl/libtcl8.6.a ]; then
	(cd build/tcl && emconfigure ../../tcl-$TCL/unix/configure $options --disable-load && emmake make -j4 libtcl8.6.a) > build/tcl.log 2>&1 || { tail -30 build/tcl.log; exit 1; }
fi
if [ ! -f build/tk/Makefile ]; then
	(cd build/tk && emconfigure ../../tk-$TCL/unix/configure $options --with-tcl="$work/build/tcl" --x-includes="$work/x11" --x-libraries="$work/x11" --disable-xft --disable-xss) > build/tk.log 2>&1 || { tail -30 build/tk.log; exit 1; }
fi
(cd build/tk && emmake make -j4 libtk8.6.a) >> build/tk.log 2>&1 || { tail -30 build/tk.log; exit 1; }
if [ ! -d installed ]; then
	for part in tcl tk; do
		(cd build/$part && emmake make install-libraries DESTDIR="$work/installed" INSTALL_ROOT="$work/installed") > build/$part-install.log 2>&1 || { tail -30 build/$part-install.log; exit 1; }
	done
fi

# ---- what is ours ----

python=xbuildenv/pyodide-root/cpython/installs/python-$PYTHON/include/python${PYTHON%.*}
flags="$CFLAGS -Wall -Wno-deprecated-declarations -Wno-unused-function -Ix11 -Ibuild/tk -Itk-$TCL/unix -Itk-$TCL/generic -Itk-$TCL/bitmaps -Itcl-$TCL/generic -Itcl-$TCL/unix -DHAVE_STDINT_H=1 -DHAVE_INTTYPES_H=1 -DHAVE_INTPTR_T=1 -DHAVE_UINTPTR_T=1 -DHAVE_SYS_TIME_H=1 -DHAVE_UNISTD_H=1 -DSTDC_HEADERS=1"
running=()
compile() { emcc -c $flags "${@:3}" -o "build/$1.o" "$2" & running+=($!); }
compile x11 "$here/x11.c"
compile draw "$here/draw.c" -O3
compile font "$here/font.c"
compile module "$here/module.c" -I$python
compile _tkinter build/_tkinter.c -I$python -I$python/internal -Icpython-$PYTHON/Modules -Wno-everything
# The names of the colours. Which pixel one is, x11.c says.
compile xcolors tk-$TCL/xlib/xcolors.c '-DTkpGetPixel(c)=0'
for process in "${running[@]}"; do wait "$process"; done
cp build/tk/libtk8.6.a build/libtk.a
emar d build/libtk.a tkUnixFont.o tkUnixSend.o # font.c is there for these
emcc -O2 -shared -sSIDE_MODULE=2 -Wl,-Bsymbolic -fwasm-exceptions -sSUPPORT_LONGJMP=wasm -sEXPORTED_FUNCTIONS=_PyInit__tkinter,_PyInit__brownie_tk -o build/_tkinter.so \
	build/module.o build/_tkinter.o build/font.o build/x11.o build/draw.o build/xcolors.o build/libtk.a build/tcl/libtcl8.6.a

mkdir -p licenses
cp tcl-$TCL/license.terms licenses/LICENSE-Tcl
cp tk-$TCL/license.terms licenses/LICENSE-Tk
cp cpython-$PYTHON/LICENSE licenses/LICENSE-Python
python3 -I "$here/pack.py" build/_tkinter.so installed/lib/tcltk/lib cpython-$PYTHON licenses "$here/tkinter.zip"
