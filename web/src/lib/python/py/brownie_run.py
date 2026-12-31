"""Runs the files of a project as `python file.py` would, and what is typed into the console."""

import ast
import asyncio
import atexit
import builtins
import codeop
import ctypes
import difflib
import dis
import importlib
import importlib.machinery
import importlib.util
import inspect
import itertools
import json
import linecache
import logging
import os
import re
import sys
import tokenize
import traceback
import types

import brownie_host as host
import brownie_io
import brownie_loop
import brownie_recorder
import brownie_windows

PROJECT = "/project"
CONSOLE = "<console>"

_AWAIT = ast.PyCF_ALLOW_TOP_LEVEL_AWAIT
_environment = {}
_exits = []
_task = None
#: Whether the last program was stopped or has ended itself. Its windows no longer do anything then.
_over = False
recorder = None
_usual_hook = sys.excepthook


def _protect(limit=0):
    """Makes endless recursion through C (__str__, __eq__, properties …) a RecursionError.

    Python knows how much of its own stack is left, but the browser's is full
    much earlier, and then nothing of Python is usable any more.
    """
    top = ctypes.pythonapi.emscripten_stack_get_base()
    size = max(limit, host.stack) + 16384  # The last 16 KB are what Python itself keeps free.
    state = ctypes.pythonapi.PyThreadState_Get
    state.restype = ctypes.c_void_p
    ctypes.pythonapi.PyUnstable_ThreadState_SetStackProtection(ctypes.c_void_p(state()), ctypes.c_void_p(top - size), ctypes.c_size_t(size))


_compile = importlib.machinery.SourceFileLoader.source_to_code


def _compile_module(self, data, path, *more, **options):
    """Libraries import each other over many levels, and the compiler then needs more of the stack.

    It uses little of the browser's, and their code is known to be no endless nesting.
    """
    if str(path).startswith(PROJECT + "/"):
        return _compile(self, data, path, *more, **options)
    _protect(1_000_000)
    try:
        return _compile(self, data, path, *more, **options)
    finally:
        _protect()


def _functions():
    """The functions that free, describe and compare objects which can hold others, for stack.ts."""
    found, types = {"free": (24, set()), "describe": (44, set()), "compare": (100, set())}, [object]
    while types:
        for kind in type.__subclasses__(types.pop()):
            types.append(kind)
            if kind.__flags__ & 1 << 14:  # Py_TPFLAGS_HAVE_GC
                for offset, functions in found.values():  # of tp_dealloc, tp_repr and tp_richcompare
                    if function := ctypes.c_uint32.from_address(id(kind) + offset).value:
                        functions.add(function)
    return json.dumps({name: sorted(functions) for name, (_, functions) in found.items()})


def begin(language):
    _protect()
    importlib.machinery.SourceFileLoader.source_to_code = _compile_module
    os.makedirs(PROJECT, exist_ok=True)
    os.chdir(PROJECT)
    sys.path.insert(0, PROJECT)
    sys.dont_write_bytecode = True
    os.environ.update(MPLBACKEND=brownie_windows.BACKEND, TERM="dumb", PYGAME_HIDE_SUPPORT_PROMPT="1", DISPLAY=":0", LC_MESSAGES=language, HOME="/home/pyodide")
    _environment.update(os.environ)
    brownie_io.install()
    brownie_loop.install()
    brownie_windows.install()
    atexit.register, atexit.unregister = _register, _unregister
    builtins.exit = builtins.quit = _Exit()
    os._exit = sys.exit
    _new_main(None)
    return _functions()


class _Exit:
    def __call__(self, code=None):
        raise SystemExit(code)

    def __repr__(self):
        return "Use exit() to end the program."


# ---- which packages are needed ----


def imports(paths):
    """What the files import that is not there, following those of the project."""
    todo, seen, found = list(paths), set(), {}
    while todo:
        path = todo.pop()
        if path in seen:
            continue
        seen.add(path)
        try:
            with open(path, "rb") as file:
                tree = ast.parse(file.read())
        except (OSError, SyntaxError, ValueError, RecursionError):
            continue
        for name in _imported(tree, path):
            local = _local(name, os.path.dirname(path))
            if local:
                todo.extend(local)
            else:
                found[name] = True
    return json.dumps(missing(found))


def imports_of(source):
    try:
        return imports_in(ast.parse(source))
    except (SyntaxError, ValueError, RecursionError):
        return "[]"


def imports_in(tree):
    return json.dumps(missing({name: True for name in _imported(tree, os.path.join(os.getcwd(), CONSOLE)) if not _local(name, os.getcwd())}))


def _imported(tree, path):
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield alias.name
        elif isinstance(node, ast.ImportFrom):
            base = node.module or ""
            if node.level:
                directory = os.path.dirname(path)
                for _ in range(node.level - 1):
                    directory = os.path.dirname(directory)
                base = os.path.relpath(os.path.join(directory, *base.split(".")), PROJECT).replace("/", ".").strip(".")
            if base:
                yield base
            for alias in node.names:
                yield f"{base}.{alias.name}".strip(".")
        elif isinstance(node, ast.Attribute) and node.attr in ("surfarray", "sndarray"):
            yield "numpy"  # Pygame needs it for these.
        elif isinstance(node, ast.Name) and node.id == "help":
            yield "pydoc_data"  # What it says about keywords.


def _local(name, directory):
    """The files of the project that belong to a module: itself and the packages it is in."""
    parts = name.split(".")
    # Many projects add a directory to sys.path, so each one counts.
    for root in dict.fromkeys((sys.path[0], directory, PROJECT, *_directories())):
        files = []
        for i in range(1, len(parts) + 1):
            place = os.path.join(root, *parts[:i])
            files += [file for file in (place + ".py", place + "/__init__.py") if os.path.isfile(file)]
        if files or os.path.isdir(os.path.join(root, parts[0])):
            return files or [os.path.join(root, parts[0])]
    return []


def _directories():
    for directory, inside, _ in os.walk(PROJECT):
        inside[:] = [name for name in inside if not name.startswith((".", "__"))]
        yield directory


def missing(names):
    result = []
    for name in names:
        top = name.partition(".")[0]
        if name in ("urllib.request", "requests", "http.client"):
            result.append("pyodide_http")
        if top == "zoneinfo":
            result.append("tzdata")
        if top in ("tkinter", "turtle"):
            result.append("tkinter")
            continue
        if top in sys.stdlib_module_names and top != "pydoc_data" or top in sys.builtin_module_names:
            continue
        result += [top, name]
    return [name for name in dict.fromkeys(result) if name.partition(".")[0] not in sys.modules]


@brownie_windows.after_import("urllib.request")
def _http(module):
    sys.modules["urllib"].request = module  # Python would do it right after this.
    try:
        import pyodide_http
    except ImportError:
        return
    pyodide_http.patch_all()


@brownie_windows.after_import("getpass")
def _getpass(module):
    module.getpass = lambda prompt="Password: ", stream=None, *, echo_char=None: brownie_io.input(prompt)


def fetch(name):
    """Installs a package from PyPI. The result is what has gone wrong."""
    return asyncio.get_running_loop().create_task(_fetch(name))


async def _fetch(name):
    import micropip

    try:
        await micropip.install(name)
    except Exception as error:
        return str(error)
    return ""


# ---- files ----

_state = {}


def note_files():
    """Remembers how the files are, to find out what a program does to them."""
    _state.clear()
    _state.update(_files())


def changed_files():
    """Paths that a program has written, and those it has removed."""
    now = _files()
    changed = [path for path, state in now.items() if _state.get(path) != state]
    removed = [path for path in _state if path not in now]
    return json.dumps([changed, removed])


def _files():
    result = {}
    for directory, inside, files in os.walk(PROJECT):
        inside[:] = [name for name in inside if name != "__pycache__" and not name.startswith(".")]
        for name in files:
            path = os.path.join(directory, name)
            state = os.stat(path)
            result[os.path.relpath(path, PROJECT)] = (state.st_size, state.st_mtime_ns, state.st_ino)
    return result


# ---- running ----


def _new_main(path):
    main = types.ModuleType("__main__")
    main.__builtins__ = builtins
    if path:
        main.__file__ = path
        main.__cached__ = None
    sys.modules["__main__"] = main
    return main


def _reset(directory):
    """As far as possible, a program finds Python as if it had just started."""
    for name, module in list(sys.modules.items()):
        if _is_of_project(module):
            del sys.modules[name]
    importlib.invalidate_caches()
    linecache.clearcache()
    brownie_windows.reset()
    brownie_loop.reset()
    brownie_io.stdin.clear()
    sys.stdout, sys.stderr, sys.stdin = brownie_io.stdout, brownie_io.stderr, brownie_io.stdin
    sys.path[0] = directory
    del sys.path[1 : _paths()]
    sys.excepthook = _usual_hook
    sys.setrecursionlimit(1000)
    os.chdir(directory)
    os.environ.clear()
    os.environ.update(_environment)
    logging.root.handlers.clear()
    logging.root.setLevel(logging.WARNING)
    _exits.clear()


def _is_of_project(module):
    places = [getattr(module, "__file__", None) or "", *(getattr(module, "__path__", None) or ())]
    return any(isinstance(place, str) and (place.startswith(PROJECT + "/") or place == PROJECT) for place in places)


def _paths():
    """Where the paths begin that programs have not added."""
    return next((i for i, path in enumerate(sys.path) if i and path.startswith("/lib/")), 1)


def _shadowed(directory):
    """Modules of Python that a file next to the program has the name of. That one counts then."""
    names = {name.removesuffix(".py") for name in os.listdir(directory) if name.endswith(".py")}
    return [name for name in sys.modules if name.partition(".")[0] in names and name != "__main__" and not _is_of_project(sys.modules[name])]


def run(path, record=False, everywhere=False, points="{}", live=False):
    """Returns how it ended, or something to wait for if the program uses await."""
    path = f"{PROJECT}/{path}"
    directory = os.path.dirname(path)
    _reset(directory)
    main = _new_main(path)
    sys.argv = [path]
    before = None
    if shadowed := _shadowed(directory):
        before = dict(sys.modules)
        for name in shadowed:
            del sys.modules[name]

    def restore():
        if before is not None:
            for name in list(sys.modules):
                if name not in before and not _is_of_project(sys.modules[name]):
                    del sys.modules[name]
            sys.modules.update({name: before[name] for name in before if name != "__main__"})

    def compiled():
        with tokenize.open(path) as file:
            source = file.read()
        try:
            code = compile(source, path, "exec", dont_inherit=True)
        except SyntaxError as error:
            if "await" not in str(error) and "async" not in str(error):
                raise
            code = compile(source, path, "exec", _AWAIT, dont_inherit=True)
        return iter([code])

    points = {f"{PROJECT}/{name}": lines for name, lines in json.loads(points).items()}

    def own(name):
        return name.startswith(PROJECT + "/") if everywhere else os.path.dirname(name) == directory or name in points

    return _guard(compiled, main.__dict__, (lambda: brownie_recorder.Recorder(own, points, live)) if record else None, restore)


_incomplete = object()


def evaluate(source):
    """What was typed into the console, with everything the last program has left."""
    try:
        if codeop.compile_command(source, CONSOLE, "single") is None:
            brownie_windows.idle()
            return json.dumps({"status": "incomplete"})
    except (OverflowError, SyntaxError, ValueError):
        pass  # Also for several statements, or for await.
    try:
        # Each statement on its own, so that all their values are shown.
        statements = ast.parse(source, CONSOLE).body
        codes = iter([compile(ast.Interactive([node]), CONSOLE, "single", _AWAIT, dont_inherit=True) for node in statements])
    except (OverflowError, SyntaxError, ValueError) as error:
        report(error)
        brownie_windows.idle()
        return _result("error", None)
    return _guard(lambda: codes, sys.modules["__main__"].__dict__, None, lambda: None, several=True)


def _guard(compiled, namespace, recorded, restore, several=False):
    global recorder
    recorder = recorded() if recorded else None
    note_files()
    if recorder:
        brownie_io.flush()
        recorder.printed = (brownie_io.stdout.count, brownie_io.stderr.count)
        brownie_windows.record(recorder)

    def ended(error=None):
        """Whatever has happened. Python goes on for the console, as in Thonny or with `python -i`,
        so functions of atexit only run if the program itself has ended Python."""
        global _task, _over
        _task = None
        sys.settrace(None)
        sys.setprofile(None)
        if recorder:
            if error is None:
                brownie_windows.idle()
            recorder.finish(error is None)
            brownie_windows.record(None)
        status, place = "ended", None
        try:
            if isinstance(error, SystemExit):
                if error.code is not None and not isinstance(error.code, int):
                    print(error.code, file=brownie_io.stderr)
                status = "ended"
            elif isinstance(error, (KeyboardInterrupt, asyncio.CancelledError)):
                status = "stopped"
            elif error is not None and not brownie_windows.is_end(error):
                status, place = "error", _place(error)
                report(error)
            if not several:
                _over = status == "stopped" or isinstance(error, SystemExit)
                if isinstance(error, SystemExit):
                    _run_exits()
        except KeyboardInterrupt:
            status = "stopped"
        except BaseException as failed:
            report(failed)
        finally:
            brownie_windows.silence()
            restore()
            try:
                brownie_io.flush()
            except KeyboardInterrupt:
                status = "stopped"
        return _result(status, place)

    try:
        codes = compiled()
        if recorder:
            recorder.start()
        for code in codes:
            result = eval(code, namespace)
            if inspect.iscoroutine(result) and code.co_flags & inspect.CO_COROUTINE:
                return asyncio.get_running_loop().create_task(_later(result, codes, namespace, ended))
    except BaseException as error:
        return ended(error)
    return ended()


async def _later(coroutine, codes, namespace, ended):
    """Goes on when the browser has something new. Only for await outside of functions."""
    global _task
    try:
        while True:
            _task = asyncio.get_running_loop().create_task(coroutine)
            await _task
            for code in codes:
                coroutine = eval(code, namespace)
                if inspect.iscoroutine(coroutine) and code.co_flags & inspect.CO_COROUTINE:
                    break
            else:
                return ended()
    except BaseException as error:
        return ended(error)


def cancel():
    if _task:
        _task.cancel()


def _result(status, place):
    return json.dumps({"status": status, "error": place, "window": _lives()})


def _lives():
    """Whether there is a window that goes on while the console waits. What is recorded stays as it was."""
    return not _over and not recorder and brownie_windows.is_open()


def between():
    """Again and again while nothing runs: buttons and timers of windows work. False: there is none any more."""
    try:
        brownie_windows.between()
        brownie_io.flush()
    except KeyboardInterrupt:
        pass  # Only what was going on ends.
    return _lives()


def _register(function, /, *args, **options):
    _exits.append((function, args, options))
    return function


def _unregister(function):
    _exits[:] = [entry for entry in _exits if entry[0] != function]


def _run_exits():
    while _exits:
        function, args, options = _exits.pop()
        try:
            function(*args, **options)
        except KeyboardInterrupt:
            raise
        except SystemExit:
            pass
        except BaseException as error:
            report(error)


# ---- mistakes ----


def _clean(error, seen=None):
    """Leaves out what is not of the program: these files here."""
    seen = seen if seen is not None else set()
    if error is None or id(error) in seen:
        return
    seen.add(id(error))
    trace = error.__traceback__
    while trace is not None and _is_ours(trace.tb_frame.f_code.co_filename):
        trace = trace.tb_next
    BaseException.with_traceback(error, trace)  # An error of JavaScript would take the attribute for its own.
    # Also at its end, for a KeyboardInterrupt or an input without a line.
    while trace is not None:
        following = trace.tb_next
        while following is not None and _is_ours(following.tb_frame.f_code.co_filename):
            following = following.tb_next
        if following is not trace.tb_next:
            trace.tb_next = following  # This looks at all that follow, so only if needed.
        trace = following
    _clean(error.__cause__, seen)
    _clean(error.__context__, seen)


def _is_ours(file):
    return "/brownie_" in file or file.startswith("<frozen importlib")


def _shorten(error, limit=1500):
    """Leaves out the middle of the traceback of a very deep recursion, which would take many seconds."""
    parts, trace = [], error.__traceback__
    while trace is not None:
        parts.append(trace)
        trace = trace.tb_next
    if len(parts) <= limit:
        return 0
    parts[limit // 2].tb_next = parts[-limit // 2]
    return len(parts) - limit - 1


def again():
    brownie_windows.again()


def report(error):
    _clean(error)
    if isinstance(error, ModuleNotFoundError) and error.name:
        # Pyodide adds how to install it, for people who write web pages.
        error.msg = f"No module named {error.name!r}"
        error.args = (error.msg,)
    try:
        if sys.excepthook is not _usual_hook and not isinstance(error, SyntaxError):
            return sys.excepthook(type(error), error, error.__traceback__)
        skipped = _shorten(error)
        text = "".join(traceback.format_exception(error))
        if skipped:
            text = re.sub(r"(?<=repeated )\d+(?= more times)", lambda match: str(int(match[0]) + skipped), text, count=1)
    except Exception:
        text = f"{type(error).__name__}\n"
    brownie_io.stdout.flush()
    brownie_io.stderr.write(text.replace(f'File "{PROJECT}/', 'File "'))
    brownie_io.stderr.flush()


def _place(error):
    """The innermost line of the project that has to do with it."""
    if isinstance(error, SyntaxError):
        if not (error.filename or "").startswith(PROJECT + "/"):
            return None
        return {"file": os.path.relpath(error.filename, PROJECT), "line": error.lineno or 1, "column": error.offset or 1, "end": error.end_offset if error.end_lineno == error.lineno else 0, "message": _words(error)}
    _clean(error)
    trace, found, first = error.__traceback__, None, None
    while trace is not None:
        file = trace.tb_frame.f_code.co_filename
        if file.startswith(PROJECT + "/") and trace.tb_lineno:
            place = (file, trace.tb_lineno, trace)
            first = first or place
            # Rather in the program than in what it uses from a directory below.
            if found is None or file.rpartition("/")[0] == sys.path[0]:
                found = place
        trace = trace.tb_next
    if place := found or first:
        column, end = _columns(place[2])
        return {"file": os.path.relpath(place[0], PROJECT), "line": place[1], "column": column, "end": end, "message": _words(error), "own": _is_raised(error)}


def _words(error):
    """What Python says about it, with the names that it suggests. The page explains it (mistakes.ts)."""
    if isinstance(error, ModuleNotFoundError) and error.name:
        top = error.name.partition(".")[0]
        text = f"{type(error).__name__}: No module named {error.name!r}"
        if top not in sys.modules and (similar := difflib.get_close_matches(top, _modules(), 1, 0.7)):
            text += f". Did you mean: {similar[0]!r}?"
        return text
    lines = list(traceback.TracebackException(type(error), error, error.__traceback__, limit=1, lookup_lines=False).format_exception_only())
    # Notes come after it, the code before it.
    text = lines[-1 if isinstance(error, SyntaxError) else 0].strip()
    # Python only looks at the directory it was started in for a file with the name of a library.
    module = error.obj if isinstance(error, AttributeError) else sys.modules.get(error.name) if isinstance(error, ImportError) else None
    if isinstance(module, types.ModuleType) and "consider renaming" not in text and _is_of_project(module) and module.__name__ in {*sys.stdlib_module_names, *_LIBRARIES}:
        what = f"cannot import name {error.name_from!r} from {module.__name__!r}" if isinstance(error, ImportError) else f"module {module.__name__!r} has no attribute {error.name!r}"
        return f"{type(error).__name__}: {what} (consider renaming {(module.__file__ or module.__name__)!r})"
    return text


#: Those that are used most in lessons.
_LIBRARIES = ("matplotlib", "numpy", "pandas", "pygame", "requests")


def _is_raised(error):
    """Whether the program itself has raised it, with words of its own. They need no explanation."""
    trace = error.__traceback__
    while trace is not None and trace.tb_next is not None:
        trace = trace.tb_next
    if trace is None or not trace.tb_frame.f_code.co_filename.startswith(PROJECT + "/"):
        return False
    raised = dis.opname[trace.tb_frame.f_code.co_code[trace.tb_lasti]] == "RAISE_VARARGS"
    # An assert without a text, or something raised that is no error.
    return raised and not (type(error) is AssertionError and not error.args or "must derive from BaseException" in str(error))


def _modules():
    """Names that somebody may want to import."""
    names = {name for name in sys.stdlib_module_names if not name.startswith("_")}
    for directory in _directories():
        names.update(name.removesuffix(".py") for name in os.listdir(directory) if name.endswith(".py"))
    return sorted(names.union(_LIBRARIES))


def _columns(trace):
    """Where in the line it happened, beginning with 1, or up to the end of the line (0)."""
    code = trace.tb_frame.f_code
    line, last, start, end = next(itertools.islice(code.co_positions(), trace.tb_lasti // 2, None), (None,) * 4)
    if line != trace.tb_lineno or start is None:
        return 1, 0
    text = linecache.getline(code.co_filename, line).encode()

    def column(at):  # Python counts bytes, the page as JavaScript does.
        return len(text[:at].decode(errors="ignore").encode("utf-16-le")) // 2 + 1

    return column(start), column(end) if last == line and end else 0


# ---- the console ----


def complete(text):
    """What a name in the console can go on with."""
    match = re.search(r"((?:[^\W\d]\w*\.)*)(\w*)$", text)
    path, word = match[1].strip("."), match[2]
    namespace = sys.modules["__main__"].__dict__
    if path:
        try:
            target = namespace.get(path.partition(".")[0], getattr(builtins, path.partition(".")[0], None))
            for part in path.split(".")[1:]:
                target = inspect.getattr_static(target, part) if isinstance(getattr(type(target), part, None), property) else getattr(target, part)
            names = dir(target)
        except Exception:
            names = []
    elif text[: match.start(2)].endswith("."):
        # After a string; of anything else the value is not known.
        names = dir(str) if re.search(r"['\"]\.$", text[: match.start(2)]) else []
    else:
        import keyword

        names = [*namespace, *dir(builtins), *keyword.kwlist]
    names = sorted({name for name in names if name.startswith(word) and (word.startswith("_") or not name.startswith("_"))})
    calls = [] if path else [name for name in names if callable(namespace.get(name))]
    return json.dumps({"word": word, "names": names[:200], "calls": calls})


def recording():
    return recorder.summary() if recorder else "null"
