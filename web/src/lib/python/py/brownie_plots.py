"""What matplotlib shows goes to the page as a picture."""

import io
import itertools
import time
from weakref import WeakKeyDictionary

import brownie_host as host
import brownie_io
from matplotlib._pylab_helpers import Gcf
from matplotlib.backend_bases import FigureManagerBase, TimerBase, _Backend
from matplotlib.backends.backend_agg import FigureCanvasAgg
from PIL import Image

_timers = []


class Timer(TimerBase):
    def _timer_start(self):
        self._next = time.monotonic() + self._interval / 1000
        if self not in _timers:
            _timers.append(self)

    def _timer_stop(self):
        if self in _timers:
            _timers.remove(self)

    def due(self):
        if time.monotonic() < self._next:
            return
        self._next = max(self._next + self._interval / 1000, time.monotonic())
        self._on_timer()
        if self._single:
            self._timer_stop()


class FigureCanvas(FigureCanvasAgg):
    _timer_cls = Timer
    changed = False

    def __init__(self, figure=None):
        super().__init__(figure)
        # Sharp also on fine screens.
        self._set_device_pixel_ratio(2)

    def draw_idle(self, *args, **options):
        self.changed = True

    def flush_events(self):
        if self.changed:
            self.send()

    def blit(self, bbox=None):
        self._push()

    def start_event_loop(self, timeout=0):
        """For plt.pause()."""
        self.send()
        end = time.monotonic() + max(0, timeout)
        while (left := end - time.monotonic()) > 0:
            _wait(left)

    def send(self):
        """Draws it anew, which also is what animations wait for to begin."""
        self.draw()
        self._push()

    def _push(self):
        self.changed = False
        buffer = io.BytesIO()
        Image.frombuffer("RGBA", self.get_width_height(physical=True), self.buffer_rgba()).save(buffer, "PNG", compress_level=1)
        manager = self.manager
        host.image(buffer.getvalue(), manager.get_window_title() if manager else "", _slot(self))


_slots = WeakKeyDictionary()


def _slot(canvas):
    """The same picture changes, a new figure is another one."""
    if canvas not in _slots:
        _slots[canvas] = next(_numbers)
    return _slots[canvas]


_numbers = itertools.count()


class FigureManager(FigureManagerBase):
    def __init__(self, canvas, num):
        super().__init__(canvas, num)
        self._title = f"Figure {num}"

    def show(self):
        self.canvas.send()

    def get_window_title(self):
        return self._title

    def set_window_title(self, title):
        self._title = title

    @classmethod
    def pyplot_show(cls, *, block=None):
        managers = Gcf.get_all_fig_managers()
        for manager in managers:
            manager.show()
            manager.canvas.flush_events()
        if block is False:
            return
        # An animation goes on until its end or that of the program.
        while _timers:
            _wait(1)
        for manager in managers:
            Gcf.destroy(manager)


def _wait(longest):
    if _timers:
        longest = min(longest, max(0, min(timer._next for timer in _timers) - time.monotonic()))
    brownie_io.sleep(longest)
    for timer in list(_timers):
        timer.due()
    for manager in Gcf.get_all_fig_managers():
        manager.canvas.flush_events()


FigureCanvas.manager_class = FigureManager


@_Backend.export
class _BackendBrownie(_Backend):
    FigureCanvas = FigureCanvas
    FigureManager = FigureManager
