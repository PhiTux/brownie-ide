"""Pygame, turtle, matplotlib and Pillow, as far as they show something.

Pygame has a real SDL below it, which draws and gets its events through
screen.ts. What is changed here is only how it waits.
"""

import importlib
import importlib.util
import io
import sys
import time
import warnings

import brownie_host as host
import brownie_io

_hooks = {}


class _Finder:
    """Changes modules right after they were imported."""

    busy = set()

    @classmethod
    def find_spec(cls, name, path=None, target=None):
        if name in cls.busy or name not in _hooks and name != "turtle":
            return None
        if name == "turtle":
            return _turtle()
        cls.busy.add(name)
        try:
            spec = importlib.util.find_spec(name)
        finally:
            cls.busy.discard(name)
        if spec is not None and spec.loader is not None:
            spec.loader = _Loader(spec.loader, _hooks[name])
        return spec


class _Loader:
    def __init__(self, loader, change):
        self._loader = loader
        self._change = change

    def __getattr__(self, name):
        return getattr(self._loader, name)

    def create_module(self, spec):
        return self._loader.create_module(spec)

    def exec_module(self, module):
        self._loader.exec_module(module)
        # A file of the project may have the same name.
        if not (getattr(module, "__file__", None) or "").startswith("/project/"):
            self._change(module)


def after_import(name):
    def register(change):
        _hooks[name] = change
        return change

    return register


def install():
    sys.meta_path.insert(0, _Finder)


# ---- pygame ----


@after_import("pygame")
def _change_pygame(pygame):
    if not hasattr(pygame, "event"):
        return
    _Pygame(pygame)


class _Pygame:
    def __init__(self, pygame):
        self.pygame = pygame
        self.timers = {}  # type of an event → [event, seconds, how often, when next]
        self.repeat = (0, 0)
        self.held = None  # the last key that is down, and when it comes again
        self.recorder = _recorder
        event, display, clock, mouse, key = pygame.event, pygame.display, pygame.time, pygame.mouse, pygame.key

        self.get_events, self.poll_event, self.post = event.get, event.poll, event.post
        event.get = self.asking(self.seen(event.get))
        event.poll = self.asking(self.seen(event.poll))
        event.wait = self.wait
        for name in ("pump", "peek", "clear"):
            setattr(event, name, self.asking(getattr(event, name)))
        for name in ("get_pos", "get_pressed", "get_rel"):
            setattr(mouse, name, self.asking(getattr(mouse, name)))
        for name in ("get_pressed", "get_mods"):
            setattr(key, name, self.asking(getattr(key, name)))
        key.set_repeat, key.get_repeat = self.set_repeat, lambda: self.repeat

        clock.wait = clock.delay = self.delay
        clock.Clock = Clock
        clock.set_timer = self.set_timer

        self.set_mode = display.set_mode
        display.set_mode = self.open
        for name in ("flip", "update"):
            setattr(display, name, self.shown(getattr(display, name)))
        set_caption = display.set_caption

        def caption(title, *args):
            set_caption(title, *args)
            host.caption(str(title))

        display.set_caption = caption
        if pygame.mixer and hasattr(pygame.mixer, "get_busy"):
            for module in (pygame.mixer, pygame.mixer.music):
                module.get_busy = self.playing(module.get_busy)
        if joystick := getattr(pygame, "joystick", None):
            # There are none, but many programs look for one.
            joystick.init = joystick.quit = lambda: None
            joystick.get_init, joystick.get_count = lambda: True, lambda: 0
        self.init = pygame.init
        pygame.init = self.initialize
        warnings.filterwarnings("ignore", "The system font .* couldn't be found")
        brownie_io.turns.append(self.turn)

    def initialize(self):
        result = self.init()
        if freetype := sys.modules.get("pygame.freetype"):
            freetype.init()
        return result

    def turn(self):
        pygame = self.pygame
        if host.quitting() and pygame.display.get_init():
            self.post(pygame.event.Event(pygame.QUIT))
        if not self.timers and not self.held:
            return
        now = time.monotonic()
        for kind, timer in list(self.timers.items()):
            if now < timer[3]:
                continue
            # Late ones do not pile up.
            timer[3] = max(timer[3] + timer[1], now)
            if pygame.display.get_init():
                self.post(timer[0])
            if timer[2]:
                timer[2] -= 1
                if not timer[2]:
                    del self.timers[kind]
        if self.held and now >= self.held[1]:
            self.held[1] = now + self.repeat[1] / 1000
            if pygame.display.get_init():
                self.post(pygame.event.Event(pygame.KEYDOWN, self.held[0].dict))

    def asking(self, function):
        def ask(*args, **options):
            brownie_io.turn()
            return function(*args, **options)

        return _named(ask, function)

    def seen(self, function):
        """Notes which key is down, for set_repeat."""

        def get(*args, **options):
            result = function(*args, **options)
            if self.repeat[0]:
                for event in result if isinstance(result, list) else [result]:
                    if event.type == self.pygame.KEYDOWN and (not self.held or event.key != self.held[0].key):
                        self.held = [event, time.monotonic() + self.repeat[0] / 1000]
                    elif event.type == self.pygame.KEYUP and self.held and event.key == self.held[0].key:
                        self.held = None
            return result

        return get

    def wait(self, timeout=0):
        end = time.monotonic() + timeout / 1000 if timeout else None
        while True:
            event = self.pygame.event.poll()
            if event.type != self.pygame.NOEVENT or (end and time.monotonic() >= end):
                return event
            brownie_io.sleep(0.01)

    def set_repeat(self, delay=0, interval=0):
        if delay < 0 or interval < 0:
            raise ValueError("delay and interval must be greater than or equal to 0.")
        self.repeat = (delay, interval or delay)
        self.held = None

    def set_timer(self, event, millis, loops=0):
        if isinstance(event, int):
            event = self.pygame.event.Event(event)
        self.timers.pop(event.type, None)
        if millis > 0:
            self.timers[event.type] = [event, millis / 1000, loops, time.monotonic() + millis / 1000]

    @staticmethod
    def delay(milliseconds):
        if not isinstance(milliseconds, int):
            raise TypeError("wait requires one integer argument")
        start = time.monotonic()
        brownie_io.sleep(max(0, milliseconds) / 1000)
        return round((time.monotonic() - start) * 1000)

    def open(self, size=(0, 0), flags=0, *args, **options):
        pygame = self.pygame
        # There is no graphics card, and the page itself decides how large it is shown.
        if (0, 0) == tuple(size):
            size = (host.width, host.height)
        flags &= pygame.NOFRAME | pygame.RESIZABLE
        options.pop("vsync", None)
        surface = self.set_mode(size, flags, *args[:1])
        host.opened(*surface.get_size())
        self.pygame.display.flip()
        return surface

    def shown(self, function):
        def show(*args, **options):
            result = function(*args, **options)
            brownie_io.turn()
            if self.recorder:
                surface = self.pygame.display.get_surface()
                if surface:
                    self.recorder.picture(surface.get_width(), surface.get_height(), lambda: self.pygame.image.tobytes(surface, "RGB"))
            return result

        return _named(show, function)

    def playing(self, function):
        def get_busy():
            brownie_io.turn()
            busy = function()
            if busy:
                brownie_io.pause(1)
            return busy

        return _named(get_busy, function)

    def reset(self):
        self.timers.clear()
        self.set_repeat()
        # numpy may have come after pygame.
        for name in ("surfarray", "sndarray"):
            if type(getattr(self.pygame, name, None)).__name__ == "MissingModule" and importlib.util.find_spec("numpy"):
                sys.modules.pop("pygame." + name, None)
                setattr(self.pygame, name, importlib.import_module("pygame." + name))
        self.pygame.quit()


def _named(function, like):
    for name in ("__name__", "__doc__", "__module__"):
        if hasattr(like, name):
            setattr(function, name, getattr(like, name))
    return function


class Clock:
    """As pygame's, but it sleeps where that one would keep the processor busy."""

    __module__ = "pygame.time"

    def __init__(self):
        self._last = time.perf_counter()
        self._time = self._raw = 0
        self._begin, self._count, self._fps = self._last, 0, 0.0

    def tick(self, framerate=0):
        now = time.perf_counter()
        self._raw = round((now - self._last) * 1000)
        if framerate:
            left = 1 / framerate - (now - self._last)
            brownie_io.sleep(max(0, left))
        else:
            brownie_io.turn()
        now = time.perf_counter()
        self._time = round((now - self._last) * 1000)
        self._last = now
        self._count += 1
        if self._count >= 10:
            self._fps = self._count / max(1e-6, now - self._begin)
            self._begin, self._count = now, 0
        return self._time

    tick_busy_loop = tick

    def get_time(self):
        return self._time

    def get_rawtime(self):
        return self._raw

    def get_fps(self):
        return self._fps

    def __repr__(self):
        return f"<Clock(fps={self._fps:.2f})>"


def _pygame():
    for turn in brownie_io.turns:
        if isinstance(owner := getattr(turn, "__self__", None), _Pygame):
            return owner


def record(recorder):
    """From now on, also what windows show is recorded; None ends it."""
    global _recorder
    _recorder = recorder
    if tk := sys.modules.get("brownie_tk"):
        tk.record(recorder)
    if owner := _pygame():
        owner.recorder = recorder


_recorder = None


# ---- turtle ----


class _Turtle:
    """Python's own turtle.py, with brownie_tk where it expects tkinter."""

    code = None

    def create_module(self, spec):
        return None

    def exec_module(self, module):
        import brownie_tk

        if _Turtle.code is None:
            with open(module.__file__, "rb") as file:
                _Turtle.code = compile(file.read(), module.__file__, "exec", dont_inherit=True)
        names = ("tkinter", "tkinter.simpledialog")
        before = {name: sys.modules.get(name) for name in names}
        sys.modules.update(zip(names, (brownie_tk, brownie_tk.simpledialog)))
        try:
            exec(_Turtle.code, module.__dict__)
        finally:
            for name in names:
                del sys.modules[name]
                if before[name]:
                    sys.modules[name] = before[name]


def _turtle():
    """None if it was not loaded, or if a file of the project has this name."""
    _Finder.busy.add("turtle")
    importlib.invalidate_caches()
    try:
        spec = importlib.util.find_spec("turtle")
    finally:
        _Finder.busy.discard("turtle")
    if spec is None or not (spec.origin or "").startswith("/lib/"):
        return spec
    return importlib.util.spec_from_file_location("turtle", spec.origin, loader=_Turtle())


# ---- pictures ----


@after_import("PIL.ImageShow")
def _change_pillow(module):
    class Viewer(module.Viewer):
        def show(self, image, **options):
            buffer = io.BytesIO()
            image.save(buffer, "PNG")
            host.image(buffer.getvalue(), options.get("title") or "")
            return 1

    module._viewers[:] = [Viewer()]


#: matplotlib.use() finds it under this name.
BACKEND = "module://brownie_plots"


def reset():
    """Before another program: what the last one has left is gone."""
    if owner := _pygame():
        owner.reset()
    if tk := sys.modules.get("brownie_tk"):
        tk.reset()
        sys.modules.pop("turtle", None)  # It keeps its screen.
    if plots := sys.modules.get("matplotlib.pyplot"):
        plots.close("all")
        plots.rcdefaults()


def again():
    """Before anything runs."""
    if tk := sys.modules.get("brownie_tk"):
        tk.again()


def is_end(error):
    """Whether closing the window has led to this."""
    tk = sys.modules.get("brownie_tk")
    return bool(tk and tk.is_end(error))


def silence():
    """After a program: its last picture stays, its sounds do not."""
    if tk := sys.modules.get("brownie_tk"):
        tk.idle()
    pygame = sys.modules.get("pygame")
    mixer = pygame and getattr(pygame, "mixer", None)
    if mixer and hasattr(mixer, "get_init") and mixer.get_init():
        mixer.stop()
        mixer.music.stop()
