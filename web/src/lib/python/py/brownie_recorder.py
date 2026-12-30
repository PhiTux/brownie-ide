"""Records what a program does, line by line, for the debugger.

It uses sys.monitoring, so a program may have a trace function of its own.
Each step keeps which functions were active and their variables. Objects are
kept once for each time they have changed.

If the user has put points next to lines, it begins there. And the program can
wait at a line until the page says how far to go on.
"""

import ast
import json
import operator
import sys
import time
import types
import zlib
from bisect import bisect_right
from collections import deque

import brownie_host as host  # made in worker.ts
import brownie_io

MAX_STEPS = 10_000
#: Seconds that recording itself may take.
MAX_EFFORT = 12
#: How many elements of a list are kept, and how many objects at one step.
MAX_ELEMENTS = 100
MAX_OBJECTS = 1000
MAX_TEXT = 300
MAX_PICTURES = 60_000_000

#: Seconds after which a program that does not wait looks for what the page wants.
POLL = 0.1

_monitoring = sys.monitoring
_TOOL = _monitoring.DEBUGGER_ID
_NUMBERS = {int, float, bool, complex, type(None)}
_same = operator.is_
_SEQUENCES = (list, tuple, set, frozenset, deque)
_FUNCTIONS = (types.FunctionType, types.BuiltinFunctionType, types.MethodType)


def _short(text):
    return text if len(text) <= MAX_TEXT else text[:MAX_TEXT] + "…"


class _Frame:
    """A function that is active."""

    __slots__ = ("frame", "uid", "place", "line", "variables", "children", "names", "volatile")

    def __init__(self, frame, uid, names):
        code = frame.f_code
        self.frame, self.uid, self.names = frame, uid, names
        self.place = (code.co_filename, "" if names is not None else code.co_qualname.rpartition("<locals>.")[2])
        self.line = 0
        self.variables, self.children = None, ()
        # Functions inside of this one may change its variables.
        self.volatile = names is not None or bool(code.co_cellvars)


class _Known:
    """An object that was seen."""

    __slots__ = ("object", "number", "elements", "children", "versions", "steps", "settled", "seen")

    def __init__(self, object):
        self.object = object  # also keeps its id from being used again
        self.elements = None
        self.children = ()
        self.steps, self.versions = [], []
        self.settled = False
        self.seen = -1


class Recorder:
    def __init__(self, wanted, points=None, live=False):
        """points: lines by the name of their file. live: whether the program waits at them, or at once if there are none."""
        #: Tells of the name of a file whether its lines are to be recorded.
        self._wanted = wanted
        self._points = {}
        self._mark(points or {})
        self._live = live
        self._recording = not self._points
        #: It waits at the next line with no more active functions than this.
        self._until = sys.maxsize if live and self._recording else 0
        self._waits = False
        self._polled = 0.0
        self._dropped = False
        #: What a window has shown before it began.
        self._shown = None
        self._files = {}
        self.steps = []
        self.end = None
        self.effort = 0.0
        self._stack = []
        self._single = None  # the last frame of a function with one line
        self._uids = 0
        self._known = {}  # id of an object → _Known
        self._numbers = []  # _Known by number
        self._names = {}
        self._modules = {}  # of files other than the first: name → globals
        self._classes = {}
        self._pictures = []
        self._picture_bytes = 0
        self._picture_steps = []
        #: Called at each step, for a picture if there is a new one.
        self.look = None
        #: Tells how to write an object of a library, or None.
        self.describe = None
        self._attributes = set()  # that the project sets
        self._extending = {}

    # ---- while the program runs ----

    def start(self):
        _monitoring.use_tool_id(_TOOL, "brownie")
        _monitoring.register_callback(_TOOL, _monitoring.events.LINE, self._line)
        _monitoring.register_callback(_TOOL, _monitoring.events.PY_START, self._begins)
        _monitoring.set_events(_TOOL, _monitoring.events.LINE | _monitoring.events.PY_START)
        _monitoring.restart_events()

    def _stop(self):
        if _monitoring.get_tool(_TOOL) == "brownie":
            _monitoring.set_events(_TOOL, 0)
            _monitoring.register_callback(_TOOL, _monitoring.events.LINE, None)
            _monitoring.register_callback(_TOOL, _monitoring.events.PY_START, None)
            _monitoring.free_tool_id(_TOOL)

    def _begins(self, code, offset):
        """There may be no event for the line of a function that has only one, like most lambdas. Or it comes after this."""
        first = code.co_firstlineno
        if code.co_name in ("<module>", "<genexpr>") or any(line not in (first, None) for _, _, line in code.co_lines()):
            return _monitoring.DISABLE
        self._single = frame = sys._getframe(1)
        return self._step(code, first, frame)

    def _line(self, code, line):
        if (frame := sys._getframe(1)) is self._single:
            return None
        return self._step(code, line, frame)

    def _step(self, code, line, frame):
        name = code.co_filename
        wanted = self._files.get(name)
        if wanted is None:
            wanted = self._files[name] = self._wanted(name)
            if wanted:
                self._names_of(name)
        if not wanted:
            return _monitoring.DISABLE
        begin = time.perf_counter()
        if self._live and begin - self._polled > POLL:
            self._polled = begin
            self._listen()
        marked = line in self._points.get(name, ())
        if not self._recording:
            if not marked:
                if code.co_name == "<module>":
                    self._modules.setdefault(name, frame.f_globals)
                return None
            self._recording = True
            if self._shown:
                self.picture(*self._shown)
                self._shown = None
        elif self._live and (len(self.steps) >= MAX_STEPS or self.effort > MAX_EFFORT):
            self._drop()
        try:
            stack = self._stack
            if not stack or stack[-1].frame is not frame:
                self._follow(frame)
            stack[-1].line = line
            self._take()
        finally:
            self.effort += time.perf_counter() - begin
        if self._live:
            if marked or len(self._stack) <= self._until:
                self._wait()
        elif len(self.steps) >= MAX_STEPS:
            self._finish("steps")
        elif self.effort > MAX_EFFORT:
            self._finish("time")

    def _drop(self):
        """Gives up all steps, to have room for others. Only while the user is there it goes on without an end."""
        self._dropped = True
        self.steps.clear()
        self._stack.clear()
        self._known.clear()
        self._numbers.clear()
        self.effort = 0.0
        del self._pictures[:-1]
        self._picture_steps[:] = [0] * len(self._pictures)
        self._picture_bytes = sum(len(picture[2]) for picture in self._pictures)

    def _wait(self):
        """Until the page says how far to go on. It can ask for the steps meanwhile."""
        brownie_io.flush()
        self._waits = True
        host.paused(self.summary())
        try:
            while self._waits:
                self._listen()
                if self._waits:
                    brownie_io.pause(30)
        except KeyboardInterrupt:
            # What it does to end is not of interest any more.
            self._live = self._waits = False
            raise

    def _listen(self):
        for wish in json.loads(host.wishes()):
            if "go" in wish:
                self._until = wish["go"]
                self._waits = False
            else:
                self._mark({f"/project/{path}": lines for path, lines in wish["points"].items()})
                self._live = wish["live"]

    def _mark(self, points):
        """One at a line without code goes to the next that has some. The page is told where they are then."""
        self._points = {}
        moved = {}
        for name, lines in points.items():
            known = _code_lines(name)
            found = {line: known(line) for line in lines}
            self._points[name] = {line for line in found.values() if line}
            moved[name.removeprefix("/project/")] = [found[line] or line for line in lines]
        self._points = {name: lines for name, lines in self._points.items() if lines}
        if moved:
            host.points(json.dumps(moved))

    def _follow(self, frame):
        stack = self._stack
        if stack and frame.f_back is stack[-1].frame:
            return self._enter(frame)
        # Back to a function that has called others, which is the usual case.
        for i in range(len(stack) - 1, max(-1, len(stack) - 4), -1):
            if stack[i].frame is frame:
                del stack[i + 1 :]
                stack[i].variables = None
                return
        known = {id(entry.frame): entry for entry in stack}
        frames = []
        while frame is not None:
            if self._files.get(frame.f_code.co_filename):
                frames.append(frame)
            frame = frame.f_back
        stack.clear()
        for frame in reversed(frames):
            if (entry := known.get(id(frame))) is not None:
                entry.variables = None
                stack.append(entry)
            else:
                self._enter(frame)

    def _enter(self, frame):
        code = frame.f_code
        self._uids += 1
        names = None
        if code.co_name == "<module>":
            names = self._names_of(code.co_filename)
            self._modules.setdefault(code.co_filename, frame.f_globals)
        self._stack.append(entry := _Frame(frame, self._uids, names))
        entry.line = frame.f_lineno or 0

    def _names_of(self, file):
        """What a file calls variables: names it gives values to, not those it imports."""
        if file in self._names:
            return self._names[file]
        names = set()

        def visit(node, inside):
            if isinstance(node, ast.Global):
                names.update(node.names)
            elif isinstance(node, ast.Attribute) and isinstance(node.ctx, ast.Store):
                self._attributes.add(node.attr)
            elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store) and not inside:
                names.add(node.id)
            elif isinstance(node, (ast.ExceptHandler, ast.MatchAs, ast.MatchStar)) and node.name and not inside:
                names.add(node.name)
            inside = inside or isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp))
            for child in ast.iter_child_nodes(node):
                visit(child, inside)

        try:
            with open(file, "rb") as source:
                visit(ast.parse(source.read()), False)
        except (OSError, SyntaxError, ValueError, RecursionError):
            pass
        self._names[file] = names
        return names

    # Values are written as a type and a text, objects as their number.

    def _value(self, value, children):
        kind = type(value)
        if kind in _NUMBERS:
            if kind is int and value.bit_length() > 4000:
                return ("int", f"{value:#x}"[:40] + "…")
            return (kind.__name__, repr(value))
        if kind is str:
            return ("str", repr(value) if len(value) <= MAX_TEXT else repr(value[:MAX_TEXT]) + "…")
        known = self._known.get(id(value))
        if known is None:
            text = self._text(value, kind)
            if text is not None:
                return text
            known = self._known[id(value)] = _Known(value)
            known.number = len(self._numbers)
            self._numbers.append(known)
        children.append(known)
        return known.number

    def _text(self, value, kind):
        """For what is not looked into, or None. Never runs code of the program."""
        if isinstance(value, _SEQUENCES) or isinstance(value, dict):
            return None
        if isinstance(value, _FUNCTIONS):
            return ("function", getattr(value, "__qualname__", kind.__name__).rpartition("<locals>.")[2])
        if isinstance(value, type):
            return ("class", value.__name__)
        if isinstance(value, types.ModuleType):
            return ("module", value.__name__)
        if self._is_own(kind) or isinstance(value, types.SimpleNamespace) or hasattr(kind, "__dataclass_fields__"):
            import enum

            if isinstance(value, enum.Enum):
                return (kind.__name__, f"{kind.__name__}.{value._name_}")
            return None
        if isinstance(value, (types.GeneratorType, types.CoroutineType)):
            return (kind.__name__, f"{value.__name__}()")
        if isinstance(value, BaseException):
            return (kind.__name__, _short(f"{kind.__name__}: {value.args[0]!r}" if len(value.args) == 1 and type(value.args[0]) is str else kind.__name__))
        try:
            if self.describe and (text := self.describe(value)):
                return (kind.__name__, _short(text))
            text = repr(value)
        except Exception:
            text = kind.__name__
        # "<module.Thing object at 0x3f2a>" says no more than its type.
        return (kind.__name__, kind.__name__ if " object at 0x" in text else _short(text))

    def _is_own(self, kind):
        """Whether a class was written in the project."""
        own = self._classes.get(kind)
        if own is None:
            module = sys.modules.get(kind.__module__)
            file = getattr(module, "__file__", None) or ""
            own = self._classes[kind] = file.startswith("/project/") or (kind.__module__ == "__main__")
        return own

    def _look(self, known, step):
        """Notes what is in an object, if it has changed. Returns what else to look at."""
        value = known.object
        if isinstance(value, _SEQUENCES) and not (isinstance(value, tuple) and hasattr(type(value), "_fields")):
            kind, elements = "list", self._first(value)
        elif isinstance(value, dict):
            kind, elements = "map", self._first_pairs(value)
        else:
            kind, elements = "object", self._fields(value)
        if known.settled and len(elements) == len(known.elements) and all(map(_same, elements, known.elements)) and known.versions[-1][2] == self._length(value, elements):
            return known.children
        children = []
        settled = True
        values = []
        for element in elements:
            entry = self._value(element, children)
            # The text of what is not looked into may change.
            if settled and type(entry) is tuple and type(element) not in _NUMBERS and type(element) is not str:
                settled = False
            values.append(entry)
        known.elements, known.children, known.settled = elements, children, settled
        version = (kind, type(value).__name__, self._length(value, elements), tuple(values))
        if not known.versions or known.versions[-1] != version:
            known.steps.append(step)
            known.versions.append(version)
        return children

    def _length(self, value, elements):
        # Of an object, the names of its fields.
        return len(value) if isinstance(value, (*_SEQUENCES, dict)) and not hasattr(type(value), "_fields") else self._field_names(value)

    @staticmethod
    def _first(value):
        if len(value) <= MAX_ELEMENTS:
            return tuple(value) if type(value) in (list, tuple, set, frozenset, deque) else tuple(_base(value).__iter__(value))
        found = []
        for element in _base(value).__iter__(value):
            found.append(element)
            if len(found) == MAX_ELEMENTS:
                break
        return tuple(found)

    @staticmethod
    def _first_pairs(value):
        found = []
        for pair in dict.items(value):
            found.extend(pair)
            if len(found) == 2 * MAX_ELEMENTS:
                break
        return tuple(found)

    def _field_names(self, value):
        kind = type(value)
        if isinstance(value, tuple):
            return tuple(kind._fields)
        names = []
        for base in kind.__mro__:
            slots = base.__dict__.get("__slots__", ())
            for name in (slots,) if isinstance(slots, str) else tuple(slots):
                if name not in ("__dict__", "__weakref__"):
                    member = base.__dict__.get(name) or base.__dict__.get(f"_{base.__name__.lstrip('_')}{name}")
                    if isinstance(member, types.MemberDescriptorType):
                        names.append(member.__name__)
        names.extend(getattr(value, "__dict__", ()))
        if self._extends(kind):
            names = [name for name in names if name in self._attributes]
        return tuple(names)

    def _extends(self, kind):
        """Whether a class of the project extends one of a library, like a window. What the library keeps in its objects is not shown."""
        found = self._extending.get(kind)
        if found is None:
            found = self._extending[kind] = self._is_own(kind) and any("__init__" in vars(base) and base.__module__ != "builtins" and not self._is_own(base) for base in kind.__mro__)
        return found

    def _fields(self, value):
        if isinstance(value, tuple):
            return tuple(value)
        found = []
        own = getattr(value, "__dict__", {})
        for name in self._field_names(value):
            if name in own:
                found.append(own[name])
            else:
                try:
                    found.append(object.__getattribute__(value, name))
                except AttributeError:
                    found.append(_MISSING)
        return tuple(found)

    def _variables(self, entry):
        names, children, found = entry.names, [], []
        items = entry.frame.f_locals.items()
        for name, value in list(items):
            if names is not None:
                if name not in names or isinstance(value, types.ModuleType):
                    continue
                if isinstance(value, (type, types.FunctionType)) and value.__name__ == name:
                    continue
            elif name.startswith((".", "__")):
                continue
            found.append((name, self._value(value, children)))
        entry.variables, entry.children = tuple(found), children

    def _statics(self, children):
        """The attributes of classes, and the variables of other files."""
        found = []
        active = {entry.place[0] for entry in self._stack if entry.names is not None}
        for file, variables in self._modules.items():
            names = self._names_of(file)
            if file not in active:
                rows = tuple((name, self._value(value, children)) for name, value in list(variables.items()) if name in names and not isinstance(value, (types.ModuleType, types.FunctionType, type)))
                if rows:
                    found.append((file.rpartition("/")[2], rows))
            for value in list(variables.values()):
                if isinstance(value, type) and value.__module__ == variables.get("__name__"):
                    rows = tuple((name, self._value(member, children)) for name, member in list(vars(value).items()) if not name.startswith("__") and _is_data(member))
                    if rows and "_member_map_" not in vars(value) and not hasattr(value, "_fields"):
                        found.append((value.__name__, rows))
        return tuple(found)

    def _take(self):
        if self.look:
            self.look()
        step = len(self.steps)
        stack = self._stack
        frames, todo = [], []
        top = len(stack) - 1
        for i, entry in enumerate(stack):
            if i == top or entry.volatile or entry.variables is None:
                self._variables(entry)
            frames.append((entry.uid, entry.place, entry.line, entry.variables))
            todo.extend(entry.children)
        statics = self._statics(todo)
        looked = 0
        while todo:
            known = todo.pop()
            if known.seen == step:
                continue
            known.seen = step
            looked += 1
            # More would only make it slow; they are shown as they were first seen.
            if looked > MAX_OBJECTS and known.versions:
                continue
            todo.extend(self._look(known, step))
        self.steps.append((tuple(frames), statics, brownie_io.stdout.written(), brownie_io.stderr.written()))

    def picture(self, width, height, pixels):
        """What a window shows from the next step on."""
        if self.end or self._picture_bytes > MAX_PICTURES:
            return
        if not self._recording:
            data = pixels()
            self._shown = (width, height, lambda: data)
            return
        begin = time.perf_counter()
        step = len(self.steps)
        data = pixels()
        if not self._pictures or self._pictures[-1][3] != (mark := hash(data)):
            packed = zlib.compress(data, 1)
            self._picture_bytes += len(packed)
            if self._picture_steps and self._picture_steps[-1] == step:
                self._pictures[-1] = (width, height, packed, hash(data))
            else:
                self._picture_steps.append(step)
                self._pictures.append((width, height, packed, hash(data)))
        self.effort += time.perf_counter() - begin

    def _finish(self, reason):
        if self.end is None:
            self.end = reason
            self._stop()
            self._stack.clear()
            self._single = None

    def finish(self, completed):
        """completed: the program has reached its end, so there is something to see after its last line."""
        if self.end is None and completed and self.steps and self._stack:
            del self._stack[1:]
            entry = self._stack[0]
            if entry.names is not None:
                entry.line, entry.variables = 0, None
                self._take()
        self._finish("finished")

    # ---- afterwards ----

    def summary(self):
        return json.dumps({"steps": len(self.steps), "end": self.end, "depth": [len(step[0]) for step in self.steps], "pictures": bool(self._pictures), "dropped": self._dropped, "armed": bool(self._points)})

    def state(self, number):
        frames, statics, out, err = self.steps[number]
        before = self.steps[number - 1] if number else ((), (), 0, 0)
        earlier = {frame[0]: dict(frame[3]) for frame in before[0]}
        earlier_statics = {name: dict(rows) for name, rows in before[1]}
        objects, todo = {}, []

        def written(entry):
            if type(entry) is int:
                todo.append(entry)
                return {"id": entry}
            return {"type": entry[0], "text": entry[1]}

        def rows(variables, old):
            return [{"name": name, "declared": "", **written(entry), "changed": old is not None and old.get(name) != entry} for name, entry in variables]

        result = {
            "frames": [{"class": "", "method": place[1], "file": place[0].removeprefix("/project/"), "line": line, "variables": rows(variables, earlier.get(uid))} for uid, place, line, variables in reversed(frames)],
            "statics": [{"type": name, "fields": rows(variables, earlier_statics.get(name))} for name, variables in statics],
            "objects": objects,
            "output": [out - self.printed[0], err - self.printed[1]],
        }
        while todo:
            key = todo.pop()
            if key in objects:
                continue
            known = self._numbers[key]
            at = bisect_right(known.steps, number) - 1
            kind, name, length, values = known.versions[max(0, at)]
            old = known.versions[at - 1] if at > 0 and known.steps[at] == number else None
            entry = objects[key] = {"type": name, "kind": kind}
            if kind == "object":
                changes = dict(zip(old[2], old[3])) if old else None
                entry["fields"] = [row for row in rows(zip(length, values), changes) if row.get("text") != _MISSING_TEXT]
            else:
                entry["length"] = length
                entry["elements"] = [written(value) for value in values]
                if old:
                    if kind == "list":
                        entry["changed"] = [i for i, value in enumerate(values) if i >= len(old[3]) or old[3][i] != value]
                    else:
                        pairs = dict(zip(old[3][::2], old[3][1::2]))
                        entry["changed"] = [i + 1 for i in range(0, len(values), 2) if pairs.get(values[i]) != values[i + 1]]
        return json.dumps(result)

    #: What had been printed when it began.
    printed = (0, 0)

    def picture_at(self, number):
        """Number, width and height of what a window showed at a step, or None."""
        at = bisect_right(self._picture_steps, number) - 1
        return None if at < 0 else (at, *self._pictures[at][:2])

    def pixels(self, at):
        return zlib.decompress(self._pictures[at][2])


def _code_lines(name):
    """Gives, for a line of a file, the first from there on at which Python can wait, or None."""
    try:
        with open(name, "rb") as file:
            source = file.read()
        tree = ast.parse(source)
        todo = [compile(source, name, "exec", ast.PyCF_ALLOW_TOP_LEVEL_AWAIT, dont_inherit=True)]
    except (OSError, SyntaxError, ValueError, RecursionError):
        return lambda line: None
    lines = set()
    while todo:
        code = todo.pop()
        lines.update(line for _, _, line in code.co_lines() if line)
        todo.extend(constant for constant in code.co_consts if isinstance(constant, types.CodeType))
    # Who marks the head of a function means the function, not the moment in which it is defined.
    heads = {}
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            body = node.body
            if len(body) > 1 and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant):
                body = body[1:]
            for line in range(min([node.lineno, *(other.lineno for other in node.decorator_list)]), body[0].lineno):
                heads[line] = body[0].lineno

    def find(line):
        for _ in range(len(heads) + 1):
            line = min((other for other in lines if other >= heads.get(line, line)), default=None)
            if line not in heads:
                break
        return line

    return find


class _Missing:
    def __repr__(self):
        return _MISSING_TEXT


_MISSING_TEXT = "<not set>"
_MISSING = _Missing()


def _base(value):
    return next(kind for kind in _SEQUENCES if isinstance(value, kind))


def _is_data(member):
    return not callable(member) and not isinstance(member, (property, classmethod, staticmethod, types.MemberDescriptorType, types.GetSetDescriptorType)) and not hasattr(type(member), "__get__")
