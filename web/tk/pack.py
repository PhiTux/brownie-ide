"""Puts Tk, its scripts and Python's tkinter and turtle into the archive that the app loads."""

import pathlib
import sys
import zipfile

library, installed, python, licenses, target = map(pathlib.Path, sys.argv[1:])
files = {}


def add(directory, to, wanted=lambda path: True):
    for path in directory.rglob("*"):
        if path.is_file() and wanted(path.relative_to(directory)):
            files[f"{to}/{path.relative_to(directory)}"] = path.read_bytes()


site = "python3.14/site-packages"
files[f"{site}/_tkinter.cpython-314-wasm32-emscripten.so"] = library.read_bytes()
add(python / "Lib/tkinter", f"{site}/tkinter", lambda path: path.suffix == ".py")
# Tcl itself knows UTF-8 and Latin-1.
encodings = {"ascii.enc", "cp1250.enc", "cp1252.enc", "cp437.enc", "cp850.enc", "iso8859-1.enc", "iso8859-15.enc", "symbol.enc"}
files[f"{site}/turtle.py"] = (python / "Lib/turtle.py").read_bytes()
add(installed / "tcl8.6", "tcltk/lib/tcl8.6", lambda path: path.suffix != ".c" and path.parts[0] not in ("tzdata", "http1.0", "opt0.4") and (path.parts[0] != "encoding" or path.name in encodings) and path.parts[0] != "msgs" or path.name in ("de.msg", "fr.msg", "es.msg", "it.msg"))
add(installed / "tcl8", "tcltk/lib/tcl8", lambda path: path.name.startswith("msgcat"))
add(installed / "tk8.6", "tcltk/lib/tk8.6", lambda path: path.suffix != ".c" and "images" not in path.parts)
for path in licenses.iterdir():
    files[f"tcltk/{path.name}"] = path.read_bytes()

with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for name in sorted(files):
        # The same archive for the same files.
        archive.writestr(zipfile.ZipInfo(name, (2020, 1, 1, 0, 0, 0)), files[name], zipfile.ZIP_DEFLATED, 9)
print(f"{target}: {target.stat().st_size / 1e6:.1f} MB, {len(files)} files")
