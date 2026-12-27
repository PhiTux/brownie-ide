"""What turtle needs of tkinter: one window with a canvas, drawn by canvas.ts.

Tk itself has no window system to draw on here. The names, and how they
behave, are those of tkinter.
"""

import functools
import json
import re
import sys
import time
import traceback

import brownie_host as host
import brownie_io
from brownie_colors import COLORS

SUNKEN, RAISED, FLAT, GROOVE, RIDGE, SOLID = "sunken", "raised", "flat", "groove", "ridge", "solid"
HORIZONTAL, VERTICAL = "horizontal", "vertical"
ROUND, BUTT, PROJECTING, BEVEL, MITER = "round", "butt", "projecting", "bevel", "miter"
LEFT, RIGHT, TOP, BOTTOM, CENTER, BOTH, X, Y, ALL, END = "left", "right", "top", "bottom", "center", "both", "x", "y", "all", "end"
N, S, E, W, NW, NE, SW, SE = "n", "s", "e", "w", "nw", "ne", "sw", "se"
YES = TRUE = 1
NO = FALSE = 0


class TclError(Exception):
    __module__ = "_tkinter"


#: The window that is shown and gets what the user does.
_root = None
#: Set while a run is recorded.
recorder = None


# ---- colors, fonts, pictures ----


@functools.lru_cache(4096)
def _rgb(color):
    """Red, green and blue as "#rrggbb"."""
    text = str(color)
    if text.startswith("#") and re.fullmatch(r"#([0-9a-fA-F]{3}){1,4}", text):
        size = (len(text) - 1) // 3
        parts = [text[1 + i * size : 1 + (i + 1) * size] for i in range(3)]
        return "#" + "".join(part * 2 if size == 1 else part[:2] for part in parts).lower()
    found = COLORS.get(text.lower().replace(" ", ""))
    if found is None:
        raise TclError(f'unknown color name "{color}"' if not text.startswith("#") else f'invalid color name "{color}"')
    return found


def _color(color):
    return _rgb(color) if color else ""


def _font(font):
    """(family, size in pixels, whether bold, whether italic, whether underlined, whether struck through)"""
    if isinstance(font, str):
        match = re.fullmatch(r"\s*(?:\{([^}]*)\}|(\S*))\s*(.*)", font)
        rest = match[3].split()
        font = [match[1] or match[2], *rest]
    font = list(font or ())
    family = str(font[0]) if font else ""
    size, styles = 0, []
    for part in font[1:]:
        try:
            size = int(part)
        except (TypeError, ValueError):
            styles += (" ".join(map(str, part)) if isinstance(part, (list, tuple)) else str(part)).lower().split()
    for style in styles:
        if style not in ("normal", "roman", "bold", "italic", "underline", "overstrike"):
            raise TclError(f'unknown font style "{style}"')
    # A point is 4/3 of a pixel, and what is negative is in pixels.
    pixels = -size if size < 0 else round(size * 4 / 3) or 12
    return (family, pixels, "bold" in styles, "italic" in styles, "underline" in styles, "overstrike" in styles)


class PhotoImage:
    _count = 0

    def __init__(self, name=None, cnf={}, master=None, *, file=None, data=None, width=0, height=0, **_):
        PhotoImage._count += 1
        self.name = name or f"pyimage{PhotoImage._count}"
        self._size = (int(width), int(height))
        self._pixels = None
        if file is not None:
            try:
                with open(file, "rb") as source:
                    data = source.read()
            except OSError as error:
                raise TclError(f'couldn\'t open "{file}": {(error.strerror or str(error)).lower()}') from None
            self._read(data, f'couldn\'t recognize data in image file "{file}"')
        elif data is not None:
            if isinstance(data, str):
                import base64

                data = base64.b64decode(data)
            self._read(data, "couldn't recognize image data")

    def _read(self, data, problem):
        # As Tk: these three, and nothing else.
        if not data.startswith((b"GIF8", b"\x89PNG", b"P5", b"P6")):
            raise TclError(problem)
        import io

        from PIL import Image

        try:
            with Image.open(io.BytesIO(data)) as image:
                self._set(image.convert("RGBA"))
        except (OSError, SyntaxError, ValueError):
            raise TclError(problem) from None

    def _set(self, image):
        self._size = image.size
        self._pixels = image.tobytes()

    def _image(self):
        from PIL import Image

        return Image.frombytes("RGBA", self._size, self._pixels) if self._pixels else Image.new("RGBA", self._size)

    def _changed(self, image):
        result = PhotoImage()
        result._set(image)
        return result

    def blank(self):
        self._pixels = None

    def width(self):
        return self._size[0]

    def height(self):
        return self._size[1]

    def copy(self):
        return self._changed(self._image())

    # turtle calls these by their Tcl names, too.
    def zoom(self, x, y=""):
        y = y or x
        return self._changed(self._image().resize((self._size[0] * int(x), self._size[1] * int(y)), 0))

    def subsample(self, x, y=""):
        x, y = int(x), int(y or x)
        image = self._image()
        return self._changed(image.resize((-(-self._size[0] // x), -(-self._size[1] // y)), 0, (0, 0, -(-self._size[0] // x) * x, -(-self._size[1] // y) * y)) if x != 1 or y != 1 else image)

    def __str__(self):
        return self.name


# ---- events ----

_SYMBOLS = {
    " ": "space", "!": "exclam", '"': "quotedbl", "#": "numbersign", "$": "dollar", "%": "percent", "&": "ampersand", "'": "apostrophe", "(": "parenleft", ")": "parenright",
    "*": "asterisk", "+": "plus", ",": "comma", "-": "minus", ".": "period", "/": "slash", ":": "colon", ";": "semicolon", "<": "less", "=": "equal", ">": "greater", "?": "question",
    "@": "at", "[": "bracketleft", "\\": "backslash", "]": "bracketright", "^": "asciicircum", "_": "underscore", "`": "grave", "{": "braceleft", "|": "bar", "}": "braceright", "~": "asciitilde",
    "§": "section", "°": "degree", "´": "acute", "ß": "ssharp", "ä": "adiaeresis", "ö": "odiaeresis", "ü": "udiaeresis", "Ä": "Adiaeresis", "Ö": "Odiaeresis", "Ü": "Udiaeresis", "€": "EuroSign", "µ": "mu",
}  # fmt: skip
_KEYS = {
    "ArrowUp": "Up", "ArrowDown": "Down", "ArrowLeft": "Left", "ArrowRight": "Right", "Enter": "Return", "Escape": "Escape", "Backspace": "BackSpace", "Tab": "Tab", "Delete": "Delete",
    "Insert": "Insert", "Home": "Home", "End": "End", "PageUp": "Prior", "PageDown": "Next", "CapsLock": "Caps_Lock", "NumLock": "Num_Lock", "ScrollLock": "Scroll_Lock", "Pause": "Pause",
    "PrintScreen": "Print", "ContextMenu": "Menu", "Shift": "Shift_L", "Control": "Control_L", "Alt": "Alt_L", "Meta": "Super_L", "AltGraph": "ISO_Level3_Shift", "Dead": "Multi_key",
}  # fmt: skip
_CHARACTERS = {"Return": "\r", "Escape": "\x1b", "BackSpace": "\x08", "Tab": "\t", "Delete": "\x7f"}
_NAMES = {
    *_SYMBOLS.values(), *_KEYS.values(), "Shift_R", "Control_R", "Alt_R", "Super_R", "Linefeed", "Clear", "Cancel", "Break", "Page_Up", "Page_Down", "Begin", "Select", "Execute", "Find", "Help", "Undo", "Redo",
    *(f"F{i}" for i in range(1, 25)), *(f"KP_{name}" for name in ("Enter", "Add", "Subtract", "Multiply", "Divide", "Decimal", "Equal", "Separator", *range(10))),
}  # fmt: skip
_NUMPAD = {"+": "KP_Add", "-": "KP_Subtract", "*": "KP_Multiply", "/": "KP_Divide", ".": "KP_Decimal", ",": "KP_Decimal", "Enter": "KP_Enter"}
_TYPES = {
    "Button": "Button", "ButtonPress": "Button", "ButtonRelease": "ButtonRelease", "Motion": "Motion", "Key": "Key", "KeyPress": "Key", "KeyRelease": "KeyRelease",
    "Enter": "Enter", "Leave": "Leave", "Configure": "Configure", "MouseWheel": "MouseWheel", "FocusIn": "FocusIn", "FocusOut": "FocusOut", "Map": "Map", "Unmap": "Unmap",
    "Expose": "Expose", "Destroy": "Destroy", "Visibility": "Visibility", "Activate": "Activate", "Deactivate": "Deactivate",
}  # fmt: skip
_MODIFIERS = {
    "Shift": 1, "Lock": 2, "Control": 4, "Mod1": 8, "Alt": 8, "M1": 8, "Command": 64, "Mod2": 16, "Mod3": 32, "Mod4": 64, "Mod5": 128, "Any": 0,
    **{name: 128 << i for i in range(1, 6) for name in (f"B{i}", f"Button{i}")},
}  # fmt: skip
_BY_NAME = {name: name for name in _NAMES} | {"Page_Up": "Prior", "Page_Down": "Next"}


def _keysym(name):
    if len(name) == 1:
        return _SYMBOLS.get(name, name)
    if name not in _BY_NAME:
        raise TclError(f'bad event type or keysym "{name}"')
    return _BY_NAME[name]


@functools.lru_cache(1024)
def _parse(sequence):
    """(type, modifiers, how many times, which button or key)"""
    if not (sequence.startswith("<") and sequence.endswith(">") and len(sequence) > 2):
        if len(sequence) != 1:
            raise TclError(f'bad event type or keysym "{sequence}"' if sequence else "no events specified in binding")
        return ("Key", 0, 1, _keysym(sequence))
    if sequence.startswith("<<"):
        return (sequence, 0, 1, "")
    # The key "-" is written as "<KeyPress-->" or "<minus>".
    inside = sequence[1:-1]
    parts = [part for part in (inside[:-2].split("-") + ["-"] if inside.endswith("--") else re.split(r"[-\s]+", inside)) if part]
    kind, state, count, detail = None, 0, 1, ""
    for i, part in enumerate(parts):
        last = i == len(parts) - 1
        if kind is not None:
            detail = part
            if not last:
                raise TclError("extra characters after detail in binding")
        elif part in _TYPES:
            kind = _TYPES[part]
        elif part in ("Double", "Triple", "Quadruple"):
            count = ("Double", "Triple", "Quadruple").index(part) + 2
        elif part in _MODIFIERS and not (last and part.startswith("Button")):
            state |= _MODIFIERS[part]
        elif last and part in "12345":
            kind, detail = "Button", part
        elif last:
            kind, detail = "Key", part
        else:
            raise TclError(f'bad event type or keysym "{part}"')
    if kind is None:
        raise TclError("no event type or button # or keysym")
    if detail and kind in ("Key", "KeyRelease"):
        detail = _keysym(detail)
    elif detail and (kind not in ("Button", "ButtonRelease") or detail not in "12345"):
        raise TclError(f'specified button "{detail}" for non-button event' if detail in "12345" else f'bad button number "{detail}"')
    return (kind, state, count, detail)


class Event:
    def __init__(self, kind, **fields):
        self.type = kind
        self.serial, self.num, self.time, self.state = 0, "??", int(time.monotonic() * 1000) & 0x7FFFFFFF, 0
        self.x = self.y = self.x_root = self.y_root = self.delta = 0
        self.char = self.keysym = self.keycode = self.keysym_num = self.width = self.height = "??"
        self.widget = None
        self.__dict__.update(fields)

    def __repr__(self):
        fields = {name: value for name, value in vars(self).items() if value not in ("??", None) and name not in ("type", "widget", "serial", "time")}
        return f"<{self.type} event {' '.join(f'{name}={value!r}' for name, value in fields.items())}>"


class _Bindings:
    """Of a widget or of an item: for each sequence its functions."""

    def __init__(self):
        self._all = {}

    def bind(self, sequence, function, add):
        key = _parse(sequence)
        if not (add and str(add) != "0"):
            self._all[key] = []
        self._all.setdefault(key, []).append(function)
        return f"{id(function)}{getattr(function, '__name__', '')}"

    def unbind(self, sequence):
        self._all.pop(_parse(sequence), None)

    def sequences(self):
        return tuple(self._all)

    def find(self, kind, detail, state, count):
        """Of those that fit, Tk only takes the most special."""
        best, rank = (), None
        for (each, wanted, times, which), functions in self._all.items():
            if each == kind and wanted & state == wanted and times <= count and which in ("", detail):
                if rank is None or (bool(which), times, wanted.bit_count()) > rank:
                    best, rank = functions, (bool(which), times, wanted.bit_count())
        return list(best)


def _call(function, *args):
    """A mistake in a function that Tk calls is printed, and the program goes on."""
    try:
        return function(*args)
    except (SystemExit, KeyboardInterrupt):
        raise
    except Exception as error:
        if _root is None and is_end(error):
            return None  # The window was closed meanwhile.
        import brownie_run

        brownie_io.flush()
        print("Exception in Tkinter callback", file=sys.stderr)
        brownie_run.report(error)


#: Whether the user has closed the window.
_closed = False


def is_end(error):
    """Whether a program only ended with this because its window was closed."""
    return _closed and (isinstance(error, TclError) or (type(error).__name__, type(error).__module__) == ("Terminator", "turtle"))


# ---- widgets ----


class Misc:
    """What all widgets have. Only one of them, the canvas, is to be seen."""

    master = None

    def _window(self):
        widget = self
        while widget.master is not None:
            widget = widget.master
        if not getattr(widget, "_alive", False):
            raise TclError("can't invoke command: application has been destroyed")
        return widget

    @property
    def tk(self):
        return self._window()

    def winfo_toplevel(self):
        return self._window()

    _root = winfo_toplevel

    def winfo_exists(self):
        try:
            return int(bool(self._window()))
        except TclError:
            return 0

    def winfo_width(self):
        return self._window()._size[0]

    def winfo_height(self):
        return self._window()._size[1]

    winfo_reqwidth, winfo_reqheight = winfo_width, winfo_height

    def winfo_x(self):
        return 0

    winfo_y = winfo_rootx = winfo_rooty = winfo_x

    def winfo_screenwidth(self):
        return host.width

    def winfo_screenheight(self):
        return host.height

    def winfo_pointerx(self):
        return self._window()._pointer[0]

    def winfo_pointery(self):
        return self._window()._pointer[1]

    def winfo_pointerxy(self):
        return self._window()._pointer

    def winfo_children(self):
        return []

    def winfo_rgb(self, color):
        self._window()
        value = _rgb(color)
        return tuple(int(value[i : i + 2], 16) * 257 for i in (1, 3, 5))

    def update(self):
        self._window()._update()

    def update_idletasks(self):
        self._window()._draw()

    def mainloop(self, n=0):
        mainloop()

    def quit(self):
        self._window()._quit = True

    def after(self, ms, func=None, *args):
        window = self._window()
        if func is None:
            brownie_io.sleep(max(0, int(ms)) / 1000)
            return None
        return window._after(max(0, int(ms)) / 1000, functools.partial(func, *args) if args else func)

    def after_idle(self, func, *args):
        return self.after(0, func, *args)

    def after_cancel(self, id):
        self._window()._timers.pop(id, None)

    def bell(self, displayof=0):
        pass

    def focus_set(self):
        self._window()._focus = self

    focus = focus_force = focus_set

    def focus_get(self):
        return self._window()._focus

    def bind(self, sequence=None, func=None, add=None):
        self._window()
        if sequence is None:
            return self._bindings.sequences()
        if func is None:
            return ""
        return self._bindings.bind(sequence, func, add)

    def unbind(self, sequence, funcid=None):
        self._bindings.unbind(sequence)

    bind_all = bind
    unbind_all = unbind

    def _nothing(self, *args, **options):
        pass

    rowconfigure = columnconfigure = grid_rowconfigure = grid_columnconfigure = grid_propagate = pack_propagate = _nothing
    grid = pack = place = grid_configure = pack_configure = place_configure = _nothing
    grid_forget = pack_forget = place_forget = grid_remove = _nothing
    grab_set = grab_release = event_generate = option_add = _nothing

    def nametowidget(self, name):
        return self

    def destroy(self):
        pass


class Tk(Misc):
    def __init__(self, *_, **__):
        global _root, _closed
        self._alive, self._quit = True, False
        self._size = (200, 200)
        self._title = "tk"
        self._protocols = {}
        self._bindings = _Bindings()
        self._timers, self._count = {}, 0
        self._drawn = None
        self._focus = None
        self._pointer = (0, 0)
        self._buttons = 0
        self._click = (0, "", 0, 0, 0)  # when, which button, where, how often
        self._grabbed = None
        self._open = False  # shown yet
        _root, _closed = self, False
        host.canvas(True)

    def geometry(self, newGeometry=None):
        if newGeometry is None:
            return "%dx%d+0+0" % self._size
        match = re.fullmatch(r"=?(?:(\d+)x(\d+))?(?:([+-]-?\d+)([+-]-?\d+))?", str(newGeometry))
        if not match:
            raise TclError(f'bad geometry specifier "{newGeometry}"')
        self._window()
        if match[1]:
            # More than this is a mistake, and would take all memory.
            size = tuple(min(8192, max(1, int(part))) for part in (match[1], match[2]))
            if size != self._size:
                self._size = size
                if self._drawn:
                    self._drawn._place()
                self._send(self._bindings, "Configure", width=size[0], height=size[1])

    wm_geometry = geometry

    def title(self, string=None):
        if string is None:
            return self._title
        self._title = str(string)
        if self._open:
            host.caption(self._title)

    wm_title = title

    def protocol(self, name=None, func=None):
        if name and func:
            self._protocols[name] = func

    wm_protocol = protocol
    # How large the window is shown, and whether it is, is up to the page.
    _nothing = Misc._nothing
    resizable = attributes = iconbitmap = iconphoto = iconname = minsize = maxsize = aspect = overrideredirect = transient = lift = lower = tkraise = _nothing
    wm_resizable = wm_attributes = wm_iconbitmap = wm_iconphoto = wm_minsize = wm_maxsize = withdraw = iconify = deiconify = wm_deiconify = wm_withdraw = config = configure = _nothing

    def state(self, newstate=None):
        if newstate is None:
            return "normal"
        if newstate == "zoomed":
            self.geometry(f"{host.width}x{host.height}")

    wm_state = state

    def destroy(self):
        global _root
        self._window()
        self._draw()  # The last picture stays.
        self._alive = False
        self._timers.clear()
        if _root is self:
            _root = None
            host.canvas(False)

    # ---- what happens ----

    def _after(self, seconds, function):
        self._count += 1
        name = f"after#{self._count}"
        self._timers[name] = (time.monotonic() + seconds, self._count, function)
        return name

    def _run_timers(self):
        """Those that are due now, not those they start."""
        now = time.monotonic()
        for when, number, name in sorted((when, number, name) for name, (when, number, _) in self._timers.items() if when <= now):
            if timer := self._timers.pop(name, None):
                _call(timer[2])
                if not self._alive:
                    return

    def _handle(self):
        for event in json.loads(host.events()):
            self._happened(event)
            if not self._alive:
                return
        if host.quitting():
            self._close()

    def _close(self):
        global _closed
        _closed = True
        _call(self._protocols.get("WM_DELETE_WINDOW", self.destroy))
        if self._alive:
            _closed = False

    def _update(self):
        brownie_io.turn()
        self._handle()
        if self._alive:
            self._run_timers()
        if self._alive:
            self._draw()

    def _wait(self):
        """Until something is to be done, at most for a second."""
        due = min((timer[0] for timer in self._timers.values()), default=None)
        brownie_io.pause(1000 if due is None else min(1000, max(0, due - time.monotonic()) * 1000))

    def _draw(self):
        if self._drawn:
            self._drawn._draw()

    def _shown(self):
        if not self._open:
            self._open = True
            host.caption(self._title)

    def _send(self, bindings, kind, detail="", count=1, **fields):
        for function in bindings.find(kind, detail, fields.get("state", 0), count):
            event = Event(kind, widget=self._drawn or self, **fields)
            if _call(function, event) == "break" or not self._alive:
                return

    def _happened(self, event):
        kind, keys = event["type"], event.get("keys", 0)
        state = (keys & 1) | (keys & 2) << 1 | (keys & 4) << 1 | (keys & 8) << 3
        if kind in ("keydown", "keyup"):
            key = event["key"]
            name = _KEYS.get(key) or (_SYMBOLS.get(key, key) if len(key) == 1 else key)
            if event["location"] == 3:
                name = _NUMPAD.get(key) or (f"KP_{key}" if key.isdigit() else name)
            elif event["location"] == 2 and name.endswith("_L"):
                name = name[:-1] + "R"
            if self._focus:
                char = key if len(key) == 1 else _CHARACTERS.get(name, "")
                for bindings in dict.fromkeys((self._focus._bindings, self._bindings)):
                    if self._alive:
                        self._send(bindings, "Key" if kind == "keydown" else "KeyRelease", name, state=state, keysym=name, char=char, keycode=event["keyCode"], x=self._pointer[0], y=self._pointer[1])
            return
        canvas = self._drawn
        if not canvas:
            return
        if kind == "wheel":
            if not canvas._wheel(event):
                self._send(canvas._bindings, "MouseWheel", state=state, x=event["x"], y=event["y"], delta=-round(event["dy"] * 1.2))
            return
        if not kind.startswith("mouse"):
            return
        x, y = self._pointer = (event["x"], event["y"])
        place = {"x": x, "y": y, "x_root": x, "y_root": y}
        state |= self._buttons
        if kind == "mousemove":
            if not canvas._drag(x, y):
                self._send_to(canvas, "Motion", state=state, **place)
        elif kind in ("mousedown", "mouseup"):
            number = event["button"] + 1
            detail = str(number)
            if kind == "mouseup":
                if canvas._drag(None, None):
                    return
                self._send_to(canvas, "ButtonRelease", detail, state=state, num=number, **place)
                self._buttons &= ~(128 << number)
                if not self._buttons:
                    self._grabbed = None
                return
            if canvas._grab(x, y):
                return
            now = time.monotonic()
            before, button, at_x, at_y, count = self._click
            count = count + 1 if now - before < 0.5 and button == detail and abs(at_x - x) < 5 and abs(at_y - y) < 5 else 1
            self._click = (now, detail, x, y, count)
            if not self._buttons:
                self._grabbed = canvas._item_at(x, y)
            self._buttons |= 128 << number
            self._send_to(canvas, "Button", detail, count, state=state, num=number, **place)
        elif kind in ("mouseenter", "mouseleave"):
            self._send(canvas._bindings, "Enter" if kind == "mouseenter" else "Leave", state=state, **place)

    def _send_to(self, canvas, kind, detail="", count=1, **fields):
        """First to the item that is there, or the one a button was pressed on, then to the canvas."""
        if canvas._item_bindings:
            item = self._grabbed if self._buttons else canvas._item_at(fields["x"], fields["y"])
            if item in canvas._items:
                for tag in ("all", *canvas._items[item].tags, item):
                    if (bindings := canvas._item_bindings.get(tag)) and self._alive:
                        self._send(bindings, kind, detail, count, **fields)
        if self._alive:
            self._send(canvas._bindings, kind, detail, count, **fields)


def mainloop(n=0):
    window = _root
    if window is None:
        return
    window._quit = False
    while window._alive and not window._quit:
        window._update()
        if window._alive and not window._quit:
            window._wait()


class Frame(Misc):
    def __init__(self, master=None, cnf={}, **options):
        self.master = master
        self._bindings = _Bindings()

    configure = config = Misc._nothing


class Scrollbar(Frame):
    def set(self, first, last):
        pass


class _Item:
    __slots__ = ("kind", "coords", "options", "tags")

    def __init__(self, kind, coords, options, tags):
        self.kind, self.coords, self.options, self.tags = kind, coords, options, tags


_OPTIONS = {
    "line": {"fill": "black", "width": 1.0, "capstyle": "butt", "joinstyle": "round", "smooth": 0, "splinesteps": 12, "arrow": "none", "arrowshape": "8 10 3", "dash": ""},
    "polygon": {"fill": "black", "outline": "", "width": 1.0, "joinstyle": "round", "smooth": 0, "splinesteps": 12, "dash": ""},
    "rectangle": {"fill": "", "outline": "black", "width": 1.0, "dash": ""},
    "oval": {"fill": "", "outline": "black", "width": 1.0, "dash": ""},
    "arc": {"fill": "", "outline": "black", "width": 1.0, "start": 0.0, "extent": 90.0, "style": "pieslice", "dash": ""},
    "text": {"fill": "black", "text": "", "font": "TkDefaultFont", "anchor": "center", "justify": "left", "width": 0.0, "angle": 0.0},
    "image": {"image": "", "anchor": "center"},
}  # fmt: skip
_IGNORED = {"activefill", "activeoutline", "activewidth", "activeimage", "activedash", "disabledfill", "disabledoutline", "disabledwidth", "disabledimage", "dashoffset", "offset", "stipple", "outlinestipple"}
_ANCHORS = {"nw": (0, 0), "n": (0.5, 0), "ne": (1, 0), "w": (0, 0.5), "center": (0.5, 0.5), "e": (1, 0.5), "sw": (0, 1), "s": (0.5, 1), "se": (1, 1)}
_SIZES = {"polygon": 0, "line": 4, "rectangle": 4, "oval": 4, "arc": 4, "text": 2, "image": 2}


def _numbers(values):
    """Numbers, also in pairs or in one list."""
    found = []
    for value in values:
        if isinstance(value, (list, tuple)):
            found += _numbers(value)
        else:
            try:
                found.append(float(value))
            except (TypeError, ValueError):
                raise TclError(f'bad screen distance "{value}"') from None
    return found


def _tags(value):
    return tuple(value.split()) if isinstance(value, str) else tuple(str(tag) for tag in value or ())


#: How wide a bar for scrolling is.
_BAR = 12


class Canvas(Misc):
    def __init__(self, master=None, cnf={}, **options):
        self.master = master
        self._bindings, self._item_bindings = _Bindings(), {}
        self._options = {"width": 378, "height": 265, "bg": "#d9d9d9", "scrollregion": "", "relief": "flat", "borderwidth": 0, "cursor": "", "xscrollcommand": "", "yscrollcommand": ""}
        self._items, self._last = {}, 0  # in the order they are drawn in
        self._changed, self._moved, self._deleted, self._images = set(), {}, [], {}
        self._ordered = False  # whether the order is to be sent as a whole
        self._origin = (0.0, 0.0)
        self._dirty = True
        self._held = None  # the bar that is being moved
        window = self._window()
        window._drawn = self
        host.draw(json.dumps({"clear": True}))
        self.configure(cnf, **options)

    # ---- itself ----

    def configure(self, cnf=None, **options):
        self._window()
        options = {name: value for name, value in {**(cnf or {}), **options}.items() if value is not None}
        for name, value in options.items():
            name = {"background": "bg", "bd": "borderwidth"}.get(name, name)
            if name == "bg":
                _rgb(value)
            elif name == "scrollregion" and value:
                value = tuple(_numbers(value.split() if isinstance(value, str) else [value]))
            self._options[name] = value
            self._dirty = True
        if "scrollregion" in options:
            self._place()

    config = configure

    def cget(self, key):
        self._window()
        key = {"background": "bg", "bd": "borderwidth"}.get(key, key)
        if key not in self._options:
            raise TclError(f'unknown option "-{key}"')
        return self._options[key]

    __getitem__ = cget

    def __setitem__(self, key, value):
        self.configure({key: value})

    # ---- scrolling ----

    def _region(self, axis):
        """(where it begins, how large it is, how much of it is seen)"""
        size = self._window()._size[axis]
        region = self._options["scrollregion"]
        return (region[axis], region[axis + 2] - region[axis], size) if region else (0, size, size)

    def _place(self, wanted=None):
        """Shows this place at the upper left, as far as there is something. A small region is in the middle."""
        origin = []
        for axis in (0, 1):
            begin, length, size = self._region(axis)
            at = (wanted or self._origin)[axis]
            origin.append(begin - (size - length) / 2 if length <= size else min(max(at, begin), begin + length - size))
        # Whole pixels keep thin lines sharp.
        origin = tuple(float(round(at)) for at in origin)
        if origin != self._origin:
            self._origin = origin
        self._dirty = True

    def _moveto(self, axis, fraction):
        begin, length, _ = self._region(axis)
        at = list(self._origin)
        at[axis] = begin + float(fraction) * length
        self._place(at)

    def xview_moveto(self, fraction):
        self._moveto(0, fraction)

    def yview_moveto(self, fraction):
        self._moveto(1, fraction)

    def _view(self, axis, args):
        begin, length, size = self._region(axis)
        if not args:
            return ((self._origin[axis] - begin) / length, min(1.0, (self._origin[axis] - begin + size) / length)) if length > size else (0.0, 1.0)
        if args[0] == "moveto":
            self._moveto(axis, args[1])
        elif args[0] == "scroll":
            at = list(self._origin)
            at[axis] += int(args[1]) * size * (0.9 if str(args[2]).startswith("p") else 0.1)
            self._place(at)

    def xview(self, *args):
        return self._view(0, args)

    def yview(self, *args):
        return self._view(1, args)

    def _bars(self):
        """Where the bars for scrolling are: for each axis its begin, its length and that of all."""
        result = []
        for axis in (0, 1):
            begin, length, size = self._region(axis)
            if length > size + 1:
                result.append((axis, (self._origin[axis] - begin) / length * size, max(20, size * size / length), size))
        return result

    def _wheel(self, event):
        bars = [bar[0] for bar in self._bars()]
        if not bars:
            return False
        at = list(self._origin)
        for axis, by in ((0, event["dx"]), (1, event["dy"])):
            at[axis if axis in bars else bars[0]] += by
        self._place(at)
        return True

    def _grab(self, x, y):
        size = self._window()._size
        for axis, begin, length, _ in self._bars():
            if (y, x)[axis] >= size[1 - axis] - _BAR:
                at = (x, y)[axis]
                self._held = (axis, at - begin if begin <= at <= begin + length else length / 2)
                self._drag(x, y)
                return True
        return False

    def _drag(self, x, y):
        if self._held is None:
            return False
        if x is None:
            self._held = None
        else:
            axis, by = self._held
            self._moveto(axis, ((x, y)[axis] - by) / self._window()._size[axis])
        return True

    def canvasx(self, screenx, gridspacing=None):
        return float(screenx) + self._origin[0]

    def canvasy(self, screeny, gridspacing=None):
        return float(screeny) + self._origin[1]

    # ---- items ----

    def _create(self, kind, args, options):
        self._window()
        args = list(args)
        if args and isinstance(args[-1], dict):
            options = {**args.pop(), **options}
        coords = _numbers(args)
        need = _SIZES[kind]
        if len(coords) < need or len(coords) % 2:
            raise TclError(f"wrong # coordinates: expected {'at least ' if kind == 'line' else ''}{need}, got {len(coords)}" if len(coords) < need else f"wrong # coordinates: expected an even number, got {len(coords)}")
        self._last += 1
        item = _Item(kind, coords, dict(_OPTIONS[kind]), _tags(options.pop("tags", options.pop("tag", ()))))
        self._set(item, options)
        self._items[self._last] = item
        self._changed.add(self._last)
        self._moved[self._last] = None
        self._dirty = True
        return self._last

    def _set(self, item, options):
        for name, value in options.items():
            name = name.rstrip("_")
            if value is None:
                continue
            if name in ("tags", "tag"):
                item.tags = _tags(value)
            elif name in item.options:
                if name in ("fill", "outline"):
                    _color(value)
                elif name == "width":
                    value = _numbers([value])[0]
                elif name == "font":
                    _font(value)
                elif name == "anchor" and value not in _ANCHORS:
                    raise TclError(f'bad anchor "{value}": must be n, ne, e, se, s, sw, w, nw, or center')
                elif name == "image" and value and not isinstance(value, PhotoImage):
                    raise TclError(f'image "{value}" doesn\'t exist')
                item.options[name] = value
            elif name == "state":
                item.options["state"] = value
            elif name not in _IGNORED:
                raise TclError(f'unknown option "-{name}"')

    def create_line(self, *args, **options):
        return self._create("line", args, options)

    def create_polygon(self, *args, **options):
        return self._create("polygon", args, options)

    def create_rectangle(self, *args, **options):
        return self._create("rectangle", args, options)

    def create_oval(self, *args, **options):
        return self._create("oval", args, options)

    def create_arc(self, *args, **options):
        return self._create("arc", args, options)

    def create_text(self, *args, **options):
        return self._create("text", args, options)

    def create_image(self, *args, **options):
        return self._create("image", args, options)

    def find_withtag(self, tag):
        self._window()
        if isinstance(tag, int):
            return (tag,) if tag in self._items else ()
        tag = str(tag)
        if tag.isdecimal():
            return self.find_withtag(int(tag))
        if tag == "current":
            found = self._item_at(*self._window()._pointer)
            return (found,) if found else ()
        return tuple(number for number, item in self._items.items() if tag == "all" or tag in item.tags)

    def find_all(self):
        return self.find_withtag("all")

    def find_overlapping(self, x1, y1, x2, y2):
        found = []
        for number in self._items:
            box = self.bbox(number)
            if box and box[0] <= x2 and box[2] >= x1 and box[1] <= y2 and box[3] >= y1:
                found.append(number)
        return tuple(found)

    def coords(self, tag, *args):
        found = self.find_withtag(tag)
        if not args:
            return list(self._items[found[0]].coords) if found else []
        coords = _numbers(args)
        for number in found[:1]:
            item = self._items[number]
            if len(coords) < _SIZES[item.kind] or len(coords) % 2:
                raise TclError(f"wrong # coordinates: expected {_SIZES[item.kind]}, got {len(coords)}")
            if coords != item.coords:
                item.coords = coords
                self._changed.add(number)
                self._dirty = True

    def move(self, tag, x, y):
        by = _numbers([x, y])
        for number in self.find_withtag(tag):
            item = self._items[number]
            item.coords = [value + by[i % 2] for i, value in enumerate(item.coords)]
            self._changed.add(number)
            self._dirty = True

    def moveto(self, tag, x="", y=""):
        box = self.bbox(tag)
        if box:
            self.move(tag, float(x) - box[0] if x != "" else 0, float(y) - box[1] if y != "" else 0)

    def scale(self, tag, x, y, by_x, by_y):
        at, by = _numbers([x, y]), _numbers([by_x, by_y])
        for number in self.find_withtag(tag):
            item = self._items[number]
            item.coords = [at[i % 2] + (value - at[i % 2]) * by[i % 2] for i, value in enumerate(item.coords)]
            self._changed.add(number)
            self._dirty = True

    def itemconfigure(self, tag, cnf=None, **options):
        options = {**(cnf or {}), **options}
        for number in self.find_withtag(tag):
            item = self._items[number]
            before = dict(item.options)
            self._set(item, options)
            if item.options != before:
                self._changed.add(number)
                self._dirty = True

    itemconfig = itemconfigure

    def itemcget(self, tag, option):
        for number in self.find_withtag(tag)[:1]:
            item = self._items[number]
            if option == "tags":
                return " ".join(item.tags)
            if option not in item.options and option != "state":
                raise TclError(f'unknown option "-{option}"')
            return str(item.options.get(option, ""))
        return ""

    def type(self, tag):
        found = self.find_withtag(tag)
        return self._items[found[0]].kind if found else None

    def gettags(self, tag):
        found = self.find_withtag(tag)
        return self._items[found[0]].tags if found else ()

    def addtag_withtag(self, new, tag):
        for number in self.find_withtag(tag):
            if new not in self._items[number].tags:
                self._items[number].tags += (new,)

    def dtag(self, tag, remove=None):
        for number in self.find_withtag(tag):
            self._items[number].tags = tuple(each for each in self._items[number].tags if each != (remove or tag))

    def delete(self, *tags):
        for tag in tags:
            for number in self.find_withtag(tag):
                del self._items[number]
                self._changed.discard(number)
                self._moved.pop(number, None)
                self._deleted.append(number)
                self._item_bindings.pop(number, None)
                self._dirty = True

    def tag_raise(self, tag, above=None):
        self._window()
        found = self.find_withtag(tag)
        if above is not None:
            return self._between(found, self.find_withtag(above)[-1:], 1)
        for number in found:
            self._items[number] = self._items.pop(number)
            self._moved.pop(number, None)
            self._moved[number] = None
            self._dirty = True

    lift = tkraise = tag_raise

    def tag_lower(self, tag, below=None):
        self._window()
        self._between(self.find_withtag(tag), self.find_withtag(below)[:1] if below is not None else self.find_all()[:1], 0)

    lower = tag_lower

    def _between(self, found, place, after):
        if not found or not place or place[0] in found:
            return
        order = [number for number in self._items if number not in found]
        at = order.index(place[0]) + after
        order[at:at] = found
        self._items = {number: self._items[number] for number in order}
        self._ordered = self._dirty = True

    def tag_bind(self, tag, sequence=None, func=None, add=None):
        key = tag if isinstance(tag, int) else int(tag) if str(tag).isdecimal() else str(tag)
        return self._item_bindings.setdefault(key, _Bindings()).bind(sequence, func, add) if func else ""

    def tag_unbind(self, tag, sequence, funcid=None):
        if bindings := self._item_bindings.get(tag):
            bindings.unbind(sequence)
            if not bindings.sequences():
                del self._item_bindings[tag]

    def postscript(self, *args, **options):
        raise TclError("postscript is not possible in the browser")

    # ---- where items are ----

    def _box(self, item):
        coords = item.coords
        if item.kind in ("text", "image"):
            if item.kind == "text":
                width, height, *_ = host.measure(json.dumps(_font(item.options["font"])), str(item.options["text"]), item.options["width"])
            else:
                image = item.options["image"]
                width, height = image._size if image else (0, 0)
            x, y = _ANCHORS[item.options["anchor"]]
            return coords[0] - x * width, coords[1] - y * height, coords[0] + (1 - x) * width, coords[1] + (1 - y) * height
        half = item.options["width"] / 2 if item.kind == "line" or item.options["outline"] else 0
        xs, ys = coords[::2], coords[1::2]
        return min(xs) - half, min(ys) - half, max(xs) + half, max(ys) + half

    def bbox(self, *tags):
        boxes = [self._box(self._items[number]) for tag in tags for number in self.find_withtag(tag) if self._items[number].options.get("state") != "hidden" and self._items[number].coords]
        if not boxes:
            return None
        # Tk leaves a pixel around everything but texts and pictures.
        by = 0 if all(self._items[number].kind in ("text", "image") for tag in tags for number in self.find_withtag(tag)) else 1
        return (int(min(box[0] for box in boxes) // 1) - by, int(min(box[1] for box in boxes) // 1) - by, int(-(-max(box[2] for box in boxes) // 1)) + by, int(-(-max(box[3] for box in boxes) // 1)) + by)

    def _item_at(self, x, y):
        """The uppermost item there, or None."""
        x, y = x + self._origin[0], y + self._origin[1]
        for number in reversed(self._items):
            item = self._items[number]
            if item.options.get("state") != "hidden" and self._is_at(item, x, y):
                return number
        return None

    def _is_at(self, item, x, y):
        coords, options, kind = item.coords, item.options, item.kind
        if len(coords) == 0 or (kind == "line" and not options["fill"]) or (kind == "image" and not options["image"]):
            return False
        if kind == "polygon" and not options["fill"] and not options["outline"]:
            return False  # That of a hidden turtle.
        box = self._box(item)
        if not (box[0] - 1 <= x <= box[2] + 1 and box[1] - 1 <= y <= box[3] + 1):
            return False
        if kind == "line":
            return _distance(coords, x, y) <= options["width"] / 2 + 1
        if kind == "polygon":
            return _inside(coords, x, y) or _distance([*coords, *coords[:2]], x, y) <= options["width"] / 2 + 1
        if kind == "oval":
            half_x, half_y = max(1, (box[2] - box[0]) / 2), max(1, (box[3] - box[1]) / 2)
            return ((x - (box[0] + box[2]) / 2) / half_x) ** 2 + ((y - (box[1] + box[3]) / 2) / half_y) ** 2 <= 1
        return True

    # ---- drawing ----

    def _draw(self, force=False):
        """Shows what has changed."""
        if not self._dirty and not force:
            return
        window = self._window()
        window._shown()
        changes = {"size": window._size, "origin": self._origin, "bg": _rgb(self._options["bg"]), "bars": self._bars(), "deleted": self._deleted}
        changes["items"] = [(number, self._describe(self._items[number])) for number in self._changed]
        if self._ordered:
            changes["order"] = list(self._items)
        else:
            changes["moved"] = list(self._moved)
        host.draw(json.dumps(changes))
        self._changed, self._moved, self._deleted = set(), {}, []
        self._ordered = self._dirty = False
        if recorder:
            recorder.later = self._record

    def _record(self):
        """The picture for the step that comes now."""
        size = self._window()._size if self.winfo_exists() else None
        if size:
            recorder.picture(*size, lambda: host.pixels().to_bytes())

    def _describe(self, item):
        options = item.options
        found = {"kind": item.kind, "coords": item.coords}
        if options.get("state") == "hidden":
            return {"kind": "none", "coords": []}
        for name, value in options.items():
            if name in ("fill", "outline"):
                value = _color(value)
            elif name == "font":
                value = _font(value)
            elif name == "image":
                value = self._picture(value) if value else 0
            elif name == "dash":
                value = [float(part) for part in (value.split() if isinstance(value, str) else [value] if isinstance(value, (int, float)) else value)]
            elif name in ("smooth", "arrow", "text", "style", "anchor", "justify", "capstyle", "joinstyle"):
                value = str(value)
            elif name in ("start", "extent", "angle", "width"):
                value = float(value)
            found[name] = value
        return found

    def _picture(self, image):
        """Its number at the page, which has its pixels then."""
        if not image._pixels:
            return 0
        key = id(image._pixels)
        if key not in self._images:
            self._images[key] = (len(self._images) + 1, image._pixels)  # also keeps the id from being used again
            host.picture(self._images[key][0], *image._size, image._pixels)
        return self._images[key][0]


def _inside(coords, x, y):
    inside = False
    before_x, before_y = coords[-2], coords[-1]
    for i in range(0, len(coords), 2):
        at_x, at_y = coords[i], coords[i + 1]
        if (at_y > y) != (before_y > y) and x < (before_x - at_x) * (y - at_y) / (before_y - at_y) + at_x:
            inside = not inside
        before_x, before_y = at_x, at_y
    return inside


def _distance(coords, x, y):
    best = float("inf")
    for i in range(0, len(coords) - 2, 2):
        from_x, from_y, to_x, to_y = coords[i : i + 4]
        by_x, by_y = to_x - from_x, to_y - from_y
        length = by_x * by_x + by_y * by_y
        at = min(1, max(0, ((x - from_x) * by_x + (y - from_y) * by_y) / length)) if length else 0
        best = min(best, (from_x + at * by_x - x) ** 2 + (from_y + at * by_y - y) ** 2)
    return best**0.5


# ---- questions ----


class simpledialog:
    """The page asks. What was entered is looked at here, as tkinter does it."""

    @staticmethod
    def _ask(title, prompt, kind, initialvalue=None, minvalue=None, maxvalue=None, **_):
        value = "" if initialvalue is None else str(initialvalue)
        problem = None
        while True:
            window = _root
            if window:
                window._draw()
            brownie_io.flush()
            host.ask(json.dumps({"title": str(title or ""), "prompt": str(prompt), "value": value, "problem": problem}))
            try:
                while (answer := host.answer()) is None:
                    if window and window._alive:
                        window._update()
                        if not window._alive:
                            return None
                        if (answer := host.answer()) is not None:
                            break
                        window._wait()
                    else:
                        brownie_io.turn()
                        brownie_io.pause(1000)
            finally:
                host.ask("null")
            value = json.loads(answer)
            if value is None or kind is str:
                return value
            try:
                result = kind(value)
            except ValueError:
                problem = {"kind": "integer" if kind is int else "number"}
                continue
            if minvalue is not None and result < minvalue:
                problem = {"kind": "small", "limit": str(minvalue)}
            elif maxvalue is not None and result > maxvalue:
                problem = {"kind": "large", "limit": str(maxvalue)}
            else:
                return result

    @classmethod
    def askstring(cls, title, prompt, **options):
        return cls._ask(title, prompt, str, **options)

    @classmethod
    def askinteger(cls, title, prompt, **options):
        return cls._ask(title, prompt, int, **options)

    @classmethod
    def askfloat(cls, title, prompt, **options):
        return cls._ask(title, prompt, float, **options)


# ---- the runs of programs ----


def idle():
    """After a program, or after something typed into the console."""
    if _root:
        _root._draw()


def again():
    """The page has forgotten the window meanwhile."""
    if _root and _root._drawn:
        _root._open = False
        _root._drawn._dirty = True


def reset():
    global _root, _closed
    if _root:
        _root._alive = False
        host.canvas(False)
    _root, _closed = None, False


def record(new):
    global recorder
    recorder = new
