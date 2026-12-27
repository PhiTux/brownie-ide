"""How a program talks to the page: printing, input and waiting.

While a program runs, the worker does nothing else. So what would be the task
of an event loop happens here, each time the program waits or asks.
"""

import io
import os
import sys
import time

import brownie_host as host  # made in worker.ts

#: Called whenever a program gives the page a chance, about 60 times a second in a game.
turns = []


class Output(io.TextIOBase):
    """Prints line by line, and what is left of one as soon as the program waits."""

    encoding = "utf-8"
    errors = "backslashreplace"

    def __init__(self, fd):
        self.fd = fd
        self.name = "<stderr>" if fd == 2 else "<stdout>"
        self.mode = "w"
        #: Bytes so far, for the debugger.
        self.count = 0
        self._parts = []
        self._size = 0
        self.buffer = _Bytes(self)

    def write(self, text):
        if not isinstance(text, str):
            raise TypeError(f"write() argument must be str, not {type(text).__name__}")
        if text:
            self._parts.append(text)
            self._size += len(text)
            if "\n" in text or "\r" in text or self._size > 4096:
                self.flush()
        return len(text)

    def flush(self):
        if self._parts:
            data = "".join(self._parts).encode(self.encoding, self.errors)
            self._parts.clear()
            self._size = 0
            self._send(data)

    def _send(self, data):
        self.count += len(data)
        # In pieces that fit into the memory shared with the page.
        for start in range(0, len(data), 32768):
            while not host.write(self.fd, data[start : start + 32768]):
                pause(20)

    def written(self):
        return self.count + sum(len(part.encode(self.encoding, self.errors)) for part in self._parts)

    def writable(self):
        return True

    def isatty(self):
        return False

    def fileno(self):
        return self.fd

    def reconfigure(self, **_):
        pass

    def close(self):
        self.flush()


class _Bytes(io.RawIOBase):
    def __init__(self, text):
        self._text = text

    def writable(self):
        return True

    def write(self, data):
        self._text.flush()
        self._text._send(bytes(data))
        return len(data)

    def fileno(self):
        return self._text.fd


class Input(io.TextIOBase):
    encoding = "utf-8"
    errors = "strict"
    name = "<stdin>"
    mode = "r"

    def __init__(self):
        self._rest = ""

    def readable(self):
        return True

    def isatty(self):
        return False

    def fileno(self):
        return 0

    def readline(self, size=-1):
        if not self._rest:
            self._rest = read_line()
        end = len(self._rest) if size is None or size < 0 else size
        line, self._rest = self._rest[:end], self._rest[end:]
        return line

    def read(self, size=-1):
        parts = []
        while size is None or size < 0 or sum(map(len, parts)) < size:
            line = self.readline()
            if not line:
                break
            parts.append(line)
        text = "".join(parts)
        if size is not None and 0 <= size < len(text):
            text, self._rest = text[:size], text[size:] + self._rest
        return text

    def clear(self):
        self._rest = ""


stdout, stderr, stdin = Output(1), Output(2), Input()


def flush():
    for stream in (stdout, stderr):
        stream.flush()


#: While functions of atexit run after the user has stopped the program: they are not to wait for anything.
stopped = False


def pause(milliseconds):
    """Lets time pass, or less of it if something has happened."""
    if host.wait(milliseconds) or stopped:
        raise KeyboardInterrupt


def turn():
    flush()
    host.pump()
    for each in turns:
        each()


def read_line():
    """The next line of the user, with its end; an empty text if there is no more."""
    turn()
    if (line := host.line()) is not None:
        return line
    host.waiting(True)
    try:
        while (line := host.line()) is None:
            pause(1000)
            turn()
        return line
    finally:
        host.waiting(False)


def input(prompt="", /):
    sys.audit("builtins.input", prompt)
    sys.stdout.write(str(prompt))
    sys.stdout.flush()
    if sys.stdin is not stdin:
        line = sys.stdin.readline()
    else:
        line = stdin.readline()
    if not line:
        raise EOFError("EOF when reading a line")
    return line.removesuffix("\n")


input.__module__ = "builtins"
input.__text_signature__ = "(prompt='', /)"


def sleep(seconds, /):
    if not hasattr(seconds, "__float__") and not hasattr(seconds, "__index__"):
        raise TypeError(f"'{type(seconds).__name__}' object cannot be interpreted as an integer or float")
    seconds = float(seconds)
    if seconds < 0:
        raise ValueError("sleep length must be non-negative")
    end = time.monotonic() + seconds
    turn()
    while (left := end - time.monotonic()) > 0:
        pause(left * 1000)
        if turns or left > 0.02:
            turn()
    if seconds == 0:
        pause(0)


sleep.__module__ = "time"


def system(command):
    """There are no other programs, but many console games clear the screen this way."""
    if isinstance(command, str) and command.strip().lower() in ("cls", "clear"):
        flush()
        host.write(1, b"\x1b[2J")
        return 0
    print(f"sh: {command}: not found", file=sys.stderr)
    return 127


def install():
    import builtins

    sys.stdout = sys.__stdout__ = stdout
    sys.stderr = sys.__stderr__ = stderr
    sys.stdin = sys.__stdin__ = stdin
    builtins.input = input
    time.sleep = sleep
    os.system = system
