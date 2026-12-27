"""Python's own tkinter in the browser: what it needs to be told of the page.

Below it is the real Tk (web/tk), which draws into memory. Whenever Tk waits,
it asks here: what the user has done goes to its windows, and what they show
goes to the page.
"""

import functools
import importlib.machinery
import importlib.util
import json
import struct
import sys
import time
import weakref

import brownie_host as host
import brownie_io
import _tkinter  # Tk itself, and the module below in the same file

_loader = importlib.machinery.ExtensionFileLoader("_brownie_tk", _tkinter.__file__)
_spec = importlib.util.spec_from_file_location("_brownie_tk", _tkinter.__file__, loader=_loader)
_x = importlib.util.module_from_spec(_spec)
_loader.exec_module(_x)

#: Of a recorded run, see record().
recorder = None

FRAME = 1 / 60

_CURSORS = {
    -1: "none", 0: "default", 1000: "not-allowed", 1030: "crosshair", 1034: "crosshair", 1130: "crosshair", 1090: "crosshair", 1058: "pointer", 1060: "pointer", 1152: "text", 1150: "wait", 1026: "wait",
    1052: "move", 1092: "help", 1108: "ew-resize", 1070: "ew-resize", 1096: "ew-resize", 1116: "ns-resize", 1138: "ns-resize", 1016: "ns-resize", 1042: "ns-resize", 1014: "nwse-resize", 1134: "nwse-resize",
    1012: "nesw-resize", 1136: "nesw-resize", 1088: "not-allowed", 1024: "not-allowed", 1120: "nwse-resize",
}  # fmt: skip


class _Hook:
    """What Tk asks, see module.c."""

    def __init__(self):
        self.drawn = 0.0  # when the page has got the last picture
        self.asked = 0.0  # when the page was asked for events
        self.shown = None  # the size of the picture
        self.old = False  # whether the page still shows what was there before
        self.caption = "tk"

    # ---- time ----

    def wait(self, milliseconds):
        now = time.monotonic()
        if milliseconds == 0 and now - self.asked < 0.004:
            return  # In the middle of something, or of update().
        self.asked = now
        brownie_io.turn()  # This also shows what is new, if it is time for that.
        if milliseconds == 0 or _x.pending():
            brownie_io.pause(0)
            return
        if _x.dirty():
            left = (self.drawn + FRAME - time.monotonic()) * 1000
            if left > 0:
                brownie_io.pause(left if milliseconds < 0 else min(left, milliseconds))
                if 0 <= milliseconds <= left:
                    return
            self.show()
            if _x.pending():
                return
            milliseconds = max(0, milliseconds - (time.monotonic() - now) * 1000) if milliseconds > 0 else milliseconds
        brownie_io.pause(1000 if milliseconds < 0 else min(milliseconds, 1000))
        self.asked = 0

    def turn(self):
        """Also while a program sleeps, or waits for input()."""
        if self.shown:
            self.events()
        if _x.dirty() and time.monotonic() - self.drawn >= FRAME:
            self.show()

    def show(self):
        picture = _x.picture()
        self.drawn = time.monotonic()
        if picture is None:
            if self.shown or self.old:
                self.shown, self.old = None, False
                host.closed()
            return
        new, self.old = not self.shown, False
        if new:
            host.canvas(True)
        self.shown = picture[1:]
        host.show(*picture)
        if new:
            host.caption(self.caption)  # only now does the page have the window

    def look(self):
        """The picture for the step that comes now."""
        if _x.unseen() and recorder and (picture := _x.pixels()):
            width, height, data = picture
            recorder.picture(width, height, lambda: data)

    # ---- what the user does ----

    def events(self):
        events = host.events()
        if events != "[]":
            for event in json.loads(events):
                self.happened(event)
        if host.quitting():
            _x.close()

    def happened(self, event):
        kind, keys = event["type"], event.get("keys", 0)
        state = (keys & 1) | (keys & 2) << 1 | (keys & 4) << 1 | (keys & 8) << 3
        if kind in ("keydown", "keyup"):
            key = event["key"]
            if key in ("Dead", "Unidentified", "Process", "Compose"):
                return
            if keys & 6 == 6 and len(key) == 1:
                state &= ~12  # AltGr, on Windows
            _x.key(kind == "keydown", _CODES.get(event["code"], 0), *_symbol(key, event["location"]), state)
        elif kind == "wheel":
            _x.mouse(event["x"], event["y"], state)
            if delta := -round(event["dy"] * 1.2):
                _x.wheel(delta, state)
        elif kind == "mouseleave":
            _x.outside()
        elif kind.startswith("mouse"):
            _x.mouse(event["x"], event["y"], state)
            if kind != "mousemove" and kind != "mouseenter":
                _x.button({0: 1, 1: 2, 2: 3}.get(event["button"], event["button"] + 5), kind == "mousedown")

    def closed(self):
        global _closed
        _closed = True

    # ---- how it looks ----

    advance = staticmethod(host.advance)

    @staticmethod
    @functools.lru_cache(500)
    def metrics(font):
        return tuple(host.metrics(font).to_py())

    @staticmethod
    @functools.lru_cache(3000)
    def text(font, text, angle):
        found = host.text(font, text, angle)
        if found is None:
            return None
        data = found.to_bytes()
        return *struct.unpack_from("5i", data), data[20:]

    def cursor(self, shape):
        host.cursor(_CURSORS.get(shape, "default"))

    def title(self, text):
        self.caption = text
        if self.shown:
            host.caption(text)

    def families(self):
        return "Arial Courier {Courier New} Georgia Helvetica Times {Times New Roman} Verdana sans-serif serif monospace"

    def size(self, axis):
        return host.height if axis else host.width


# The keys of a keyboard as X counts them, by the browser's names.
_CODES = {
    name: 9 + number
    for number, name in enumerate(
        "Escape Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace Tab KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Enter ControlLeft "
        "KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Backquote ShiftLeft Backslash KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight NumpadMultiply AltLeft Space CapsLock "
        "F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 NumLock ScrollLock Numpad7 Numpad8 Numpad9 NumpadSubtract Numpad4 Numpad5 Numpad6 NumpadAdd Numpad1 Numpad2 Numpad3 Numpad0 NumpadDecimal".split()
    )
} | {
    "IntlBackslash": 94, "F11": 95, "F12": 96, "NumpadEnter": 104, "ControlRight": 105, "NumpadDivide": 106, "PrintScreen": 107, "AltRight": 108, "Home": 110, "ArrowUp": 111, "PageUp": 112, "ArrowLeft": 113,
    "ArrowRight": 114, "End": 115, "ArrowDown": 116, "PageDown": 117, "Insert": 118, "Delete": 119, "Pause": 127, "MetaLeft": 133, "MetaRight": 134, "ContextMenu": 135,
}  # fmt: skip
_SYMBOLS = {
    "Backspace": (0xFF08, "\x08"), "Tab": (0xFF09, "\t"), "Enter": (0xFF0D, "\r"), "Pause": (0xFF13, ""), "ScrollLock": (0xFF14, ""), "Escape": (0xFF1B, "\x1b"), "Home": (0xFF50, ""), "ArrowLeft": (0xFF51, ""),
    "ArrowUp": (0xFF52, ""), "ArrowRight": (0xFF53, ""), "ArrowDown": (0xFF54, ""), "PageUp": (0xFF55, ""), "PageDown": (0xFF56, ""), "End": (0xFF57, ""), "PrintScreen": (0xFF61, ""), "Insert": (0xFF63, ""),
    "ContextMenu": (0xFF67, ""), "NumLock": (0xFF7F, ""), "Shift": (0xFFE1, ""), "Control": (0xFFE3, ""), "CapsLock": (0xFFE5, ""), "Alt": (0xFFE9, ""), "Meta": (0xFFEB, ""), "AltGraph": (0xFE03, ""), "Delete": (0xFFFF, "\x7f"),
    **{f"F{i}": (0xFFBD + i, "") for i in range(1, 25)},
}  # fmt: skip
_NUMPAD = {"Enter": 0xFF8D, "*": 0xFFAA, "+": 0xFFAB, "-": 0xFFAD, ".": 0xFFAE, ",": 0xFFAE, "/": 0xFFAF}


@functools.lru_cache(1000)
def _symbol(key, location):
    """X's number of a key, and what it writes."""
    if len(key) == 1:
        if location == 3:
            return _NUMPAD.get(key) or 0xFFB0 + int(key) if key.isdecimal() or key in _NUMPAD else ord(key), key
        code = ord(key)
        return 0x20AC if key == "€" else code if code < 256 else 0x1000000 + code, key
    symbol, text = _SYMBOLS.get(key, (0, ""))
    if location == 3 and key == "Enter":
        symbol = 0xFF8D
    if location == 2 and key in ("Shift", "Control", "Alt", "Meta"):
        symbol += 1
    return symbol, text


# ---- the debugger ----


def record(new):
    global recorder
    recorder = new
    if new:
        new.look, new.describe = _hook.look, _describe


def _describe(value):
    """How the variables show what belongs to a window, or None."""
    kind = type(value)
    if kind.__module__ == "turtle":
        if hasattr(value, "_position"):
            x, y = value._position
            return f"{kind.__name__} ({round(x, 2) + 0:g}, {round(y, 2) + 0:g})"
        return None
    if not kind.__module__.startswith("tkinter"):
        return None
    tkinter = sys.modules["tkinter"]
    text = None
    try:
        if isinstance(value, tkinter.Variable):
            # Reading it may call the program.
            if not any("read" in str(trace) or "r" == str(trace)[:1] for trace in value._tk.splitlist(value._tk.call("trace", "info", "variable", value._name))):
                text = repr(value.get())
        elif isinstance(value, tkinter.Image):
            text = f"{value.width()} × {value.height()}"
        elif isinstance(value, tkinter.Wm):
            text = repr(value.wm_title())
        elif isinstance(value, tkinter.Entry):  # and those of ttk
            text = repr(value.get())
        elif isinstance(value, (tkinter.Scale, tkinter.Spinbox)):
            text = str(value.get())
        elif isinstance(value, tkinter.Misc):
            text = repr(str(value.tk.call(value._w, "cget", "-text")))
        else:
            return None
    except _tkinter.TclError, ValueError:
        pass  # It has none, or was destroyed.
    return f"{kind.__name__} {text}" if text else kind.__name__


# ---- the runs of programs ----

_hook = _Hook()
_x.hook(_hook)
brownie_io.turns.append(_hook.turn)
_windows = weakref.WeakSet()
#: Whether the user has closed a window.
_closed = False
#: While windows of a program before are removed, nothing of it runs any more.
_ending = False
#: While nothing runs but the windows, see between(): whether one of them has ended the program. Otherwise None.
_left = None


def change(tkinter):
    """Called with the module right after it was imported."""
    init, call = tkinter.Tk.__init__, tkinter.CallWrapper.__call__

    @functools.wraps(init)
    def __init__(self, *args, **options):
        init(self, *args, **options)
        _windows.add(self)

    def __call__(self, *args):
        global _left
        if _ending:
            return None
        try:
            if self.subst:
                args = self.subst(*args)
            return self.func(*args)
        except (SystemExit, KeyboardInterrupt) as error:
            if _left is None:
                raise
            _left = _left or isinstance(error, SystemExit)  # Only mainloop() would pass it on.
        except:  # noqa: E722 as in tkinter
            self.widget._report_exception()

    def report_callback_exception(self, exc, val, tb):
        import brownie_run

        if _closed and is_end(val):
            return
        brownie_io.flush()
        print("Exception in Tkinter callback", file=sys.stderr)
        sys.last_exc, sys.last_type, sys.last_value, sys.last_traceback = val, exc, val, tb
        brownie_run.report(val.with_traceback(tb))

    tkinter.Tk.__init__, tkinter.CallWrapper.__call__ = __init__, __call__
    tkinter.Tk.report_callback_exception = report_callback_exception


def is_end(error):
    """Whether a program only ended with this because its window was closed."""
    if not _closed:
        return False
    if isinstance(error, _tkinter.TclError):
        return any(text in str(error) for text in ("application has been destroyed", "invalid command name", "bad window path name"))
    return (type(error).__name__, type(error).__module__) == ("Terminator", "turtle")


def idle():
    """After a program, or after something typed into the console: what it has changed is shown."""
    if _ending:
        return
    for window in list(_windows):
        try:
            window.update_idletasks()
        except _tkinter.TclError:
            pass  # It was closed.
    _hook.show()


def _exists(window):
    try:
        return window.winfo_exists()
    except _tkinter.TclError:
        return False


def is_open():
    return bool(_hook.shown) and any(map(_exists, _windows))


def between():
    """Windows work without mainloop() while the console waits, as in IDLE and Thonny."""
    global _left
    _left = False
    try:
        for window in list(_windows):
            try:
                window.update()
                if _left:
                    window.destroy()
            except _tkinter.TclError:
                pass  # It was closed.
    finally:
        _left = None
    if not any(map(_exists, _windows)):
        _hook.show()


def again():
    """The page has forgotten the window meanwhile."""
    if _hook.shown:
        _hook.shown, _hook.old = None, True


def reset():
    global _ending, _closed
    _ending = True
    try:
        for window in list(_windows):
            try:
                window.tk.eval("foreach timer [after info] {after cancel $timer}; destroy .")
            except _tkinter.TclError:
                pass
    finally:
        _ending = _closed = False
    _windows.clear()
    _x.reset()
    if tkinter := sys.modules.get("tkinter"):
        tkinter._default_root = None
        tkinter._support_default_root = True
    _hook.shown, _hook.old, _hook.caption = None, False, "tk"
    host.canvas(False)
