"""An event loop that waits like a normal program.

Pyodide's own one goes back to the browser to wait, so asyncio.run() would
return before anything has happened.
"""

import asyncio
import contextlib
from asyncio import base_events, events, tasks

import brownie_io


class Loop(base_events.BaseEventLoop):
    def __init__(self):
        super().__init__()
        self._selector = self

    def run_forever(self):
        with _alone():
            super().run_forever()

    def run_until_complete(self, future):
        with _alone():
            return super().run_until_complete(future)

    # What it needs of a selector: there is nothing to watch but the time.
    def select(self, timeout):
        if timeout is None:
            raise RuntimeError("This program waits for something that can't happen here. To wait for the browser, use await without asyncio.run().")
        if timeout > 0:
            brownie_io.sleep(timeout)
        else:
            brownie_io.turn()
        return []

    def _process_events(self, events):
        pass

    def _write_to_self(self):
        pass

    def run_in_executor(self, executor, func, *args):
        """There are no threads, so it is done right away."""
        future = self.create_future()
        try:
            future.set_result(func(*args))
        except Exception as error:
            future.set_exception(error)
        return future


_usual_get = events.get_event_loop
_loop = None


@contextlib.contextmanager
def _alone():
    """Forgets for a while that the browser's loop is running."""
    running = events._get_running_loop()
    if isinstance(running, Loop):
        yield  # let asyncio complain
        return
    # Also of what runs in it, if the code outside of functions uses await.
    task = tasks._swap_current_task(running, None) if running else None
    events._set_running_loop(None)
    try:
        yield
    finally:
        events._set_running_loop(running)
        if task:
            tasks._swap_current_task(running, task)


def run(main, *, debug=None, loop_factory=None):
    with _alone(), asyncio.Runner(debug=debug, loop_factory=loop_factory or Loop) as runner:
        return runner.run(main)


def get_event_loop():
    running = events._get_running_loop()
    # The browser's loop always runs, but it only counts for what was started with await.
    if running and (isinstance(running, Loop) or asyncio.current_task(running)):
        return running
    global _loop
    if _loop is None or _loop.is_closed():
        _loop = Loop()
    return _loop


def set_event_loop(loop):
    global _loop
    _loop = loop


def install():
    run.__module__ = "asyncio"
    asyncio.run = run
    asyncio.new_event_loop = events.new_event_loop = Loop
    for module in (asyncio, events):
        module.get_event_loop = get_event_loop
        module.set_event_loop = set_event_loop


def reset():
    global _loop
    if _loop is not None and not _loop.is_running():
        _loop.close()
    _loop = None
