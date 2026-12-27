"""Changes the few places of Tk and _tkinter.c that wait without asking anyone."""

import pathlib
import sys

tk, source, target = map(pathlib.Path, sys.argv[1:])


def change(text, *changes):
    for old, new in changes:
        assert text.count(old) == 1, f"{text.count(old)} times: {old}"
        text = text.replace(old, new)
    return text


event = tk / "unix/tkUnixEvent.c"
text = event.read_text()
if "host_wait" not in text:
    event.write_text(
        change(
            text,
            (
                "numFound = select(numFdBits, (SELECT_MASK *) readMaskPtr, NULL, NULL,\n\t    timeoutPtr);",
                "{\n\textern int host_wait(int ms);\n\t(void) numFdBits, (void) readMaskPtr;\n"
                "\tnumFound = host_wait(timeoutPtr ? (int) (blockTime.tv_sec * 1000 + blockTime.tv_usec / 1000) : -1);\n\tif (numFound < 0) return 0;\n    }",
            ),
        )
    )

target.write_text(
    change(
        source.read_text(),
        # What was raised while Tk was waiting comes out where the program called Tk.
        (
            "    PyObject *res = Tkapp_UnicodeResult(self);\n    if (res != NULL) {\n        PyErr_SetObject(Tkinter_TclError, res);",
            "    if (errorInCmd && excInCmd && PyErr_GivenExceptionMatches(excInCmd, PyExc_KeyboardInterrupt)) {\n"
            "        errorInCmd = 0;\n        PyErr_SetRaisedException(excInCmd);\n        excInCmd = NULL;\n        return NULL;\n    }\n"
            "    PyObject *res = Tkapp_UnicodeResult(self);\n    if (res != NULL) {\n        PyErr_SetObject(Tkinter_TclError, res);",
        ),
        (
            "            result = Tcl_DoOneEvent(TCL_DONT_WAIT);\n            tcl_tstate = NULL;\n            if(tcl_lock)PyThread_release_lock(tcl_lock);\n"
            "            if (result == 0)\n                Sleep(Tkinter_busywaitinterval);\n            Py_END_ALLOW_THREADS\n        }\n\n        if (PyErr_CheckSignals()",
            "            result = Tcl_DoOneEvent(0);\n            tcl_tstate = NULL;\n            if(tcl_lock)PyThread_release_lock(tcl_lock);\n"
            "            Py_END_ALLOW_THREADS\n        }\n\n        if (PyErr_CheckSignals()",
        ),
    )
    + "\n/* Called when what Tk asks while it waits has raised an exception. */\nvoid tkinter_problem(void)\n{\n    PyObject *e = PyErr_GetRaisedException();\n\n"
    "    if (errorInCmd)\n        Py_XDECREF(excInCmd);\n    errorInCmd = 1;\n    excInCmd = e;\n}\n"
    "\nvoid tkinter_reset(void)\n{\n    if (errorInCmd)\n        Py_XDECREF(excInCmd);\n    errorInCmd = 0;\n    excInCmd = NULL;\n}\n"
)
