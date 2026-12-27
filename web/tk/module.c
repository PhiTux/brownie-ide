/* Joins Tk to Python and the page: how it waits, and what the user does. */

#include <Python.h>
#include <time.h>
#include "tkUnixInt.h"
#include "x11.h"

static PyObject *hook;
extern void tkinter_problem(void);
extern uint8_t *x11_picture(int *w, int *h);
extern void x11_mouse(int x, int y, int state), x11_button(int button, Bool down), x11_outside(void), x11_close(void);
extern void x11_key(Bool down, int code, unsigned long sym, const char *text, int state);
extern Window x11_under(void);

double host_time(void)
{
    struct timespec t;

    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec * 1000.0 + t.tv_nsec / 1e6;
}

/* Tk runs without Python's lock. */
#define ASK(result, ...)                               \
    PyGILState_STATE lock = PyGILState_Ensure();       \
    PyObject *raised = PyErr_GetRaisedException();     \
    PyObject *result = PyObject_CallMethod(hook, __VA_ARGS__); \
    if (!result)                                       \
        PyErr_WriteUnraisable(hook);

#define DONE(result)   \
    Py_XDECREF(result); \
    PyErr_SetRaisedException(raised); \
    PyGILState_Release(lock);

int host_wait(int ms)
{
    PyGILState_STATE lock = PyGILState_Ensure();
    PyObject *r = PyObject_CallMethod(hook, "wait", "i", ms);
    int ok = r ? 0 : -1;

    if (!r) {
        /* The program is to end, also if it waits for something in Tk. */
        tkinter_problem();
        for (TkMainInfo *m = TkGetMainInfoList(); m; m = m->nextPtr)
            Tcl_CancelEval(m->interp, NULL, NULL, TCL_CANCEL_UNWIND);
    }
    Py_XDECREF(r);
    PyGILState_Release(lock);
    return ok;
}

double host_advance(const char *font, int c)
{
    double w = 0;
    ASK(r, "advance", "si", font, c)

    if (r)
        w = PyFloat_AsDouble(r);
    DONE(r)
    return w;
}

void host_metrics(const char *font, int *ascent, int *descent, int *fixed)
{
    ASK(r, "metrics", "s", font)

    *ascent = 10, *descent = 3, *fixed = 0;
    if (r)
        PyArg_ParseTuple(r, "iii", ascent, descent, fixed);
    DONE(r)
}

Bool host_text(const char *font, const char *text, int bytes, double angle, Glyphs *g)
{
    static PyObject *last;
    Bool any = False;
    ASK(r, "text", "sNd", font, PyUnicode_DecodeUTF8(text, bytes, "replace"), angle)

    if (r && r != Py_None) {
        PyObject *px;
        if (PyArg_ParseTuple(r, "iiiiiS", &g->x, &g->y, &g->w, &g->h, &g->colored, &px)) {
            g->px = (const uint8_t *) PyBytes_AS_STRING(px);
            any = True;
            Py_XSETREF(last, Py_NewRef(r));
        } else
            PyErr_WriteUnraisable(hook);
    }
    DONE(r)
    return any;
}

void host_cursor(int shape)
{
    ASK(r, "cursor", "i", shape)
    DONE(r)
}

void host_title(const char *title)
{
    ASK(r, "title", "s", title)
    DONE(r)
}

void host_closed(void)
{
    ASK(r, "closed", NULL)
    DONE(r)
}

const char *host_families(void)
{
    static char list[4096];
    ASK(r, "families", NULL)

    if (r && PyUnicode_Check(r))
        strncpy(list, PyUnicode_AsUTF8(r), sizeof list - 1);
    DONE(r)
    return list;
}

int host_size(int axis)
{
    int n = 1000;
    ASK(r, "size", "i", axis)

    if (r)
        n = PyLong_AsLong(r);
    DONE(r)
    return n;
}

/* ---- how Tcl waits ---- */

static void nothing_timer(const Tcl_Time *t) {}
static void nothing_mode(int mode) {}
static ClientData begin(void) { return (ClientData) 1; }
static void end(ClientData c) {}
static void file(int fd, int mask, Tcl_FileProc *p, ClientData c) {}
static void no_file(int fd) {}

static int wait_for_event(const Tcl_Time *t)
{
    long long ms = t ? t->sec * 1000LL + (t->usec + 999) / 1000 : -1;
    return host_wait(ms > 1000000 ? 1000000 : (int) ms);
}

/* ---- what Python calls ---- */

static PyObject *set_hook(PyObject *self, PyObject *new)
{
    Py_XSETREF(hook, Py_NewRef(new));
    Py_RETURN_NONE;
}

static PyObject *picture(PyObject *self, PyObject *none)
{
    int w, h;
    uint8_t *px = x11_picture(&w, &h);

    if (!px)
        Py_RETURN_NONE;
    return Py_BuildValue("nii", (Py_ssize_t) px, w, h);
}

/* What is shown now, three bytes for each pixel. */
static PyObject *pixels(PyObject *self, PyObject *none)
{
    int w, h;
    Bool was = dirty;
    uint8_t *px = x11_picture(&w, &h), *to;
    PyObject *all;

    dirty = was; /* The page still has to get it. */
    unseen = False;
    if (!px)
        Py_RETURN_NONE;
    all = PyBytes_FromStringAndSize(NULL, 3 * w * h);
    to = (uint8_t *) PyBytes_AS_STRING(all);
    for (int i = 0; i < w * h; i++)
        *to++ = px[4 * i], *to++ = px[4 * i + 1], *to++ = px[4 * i + 2];
    return Py_BuildValue("iiN", w, h, all);
}

static PyObject *mouse(PyObject *self, PyObject *args)
{
    int x, y, state;

    if (!PyArg_ParseTuple(args, "iii", &x, &y, &state))
        return NULL;
    x11_mouse(x, y, state);
    Py_RETURN_NONE;
}

static PyObject *button(PyObject *self, PyObject *args)
{
    int which, down;

    if (!PyArg_ParseTuple(args, "ip", &which, &down))
        return NULL;
    x11_button(which, down);
    Py_RETURN_NONE;
}

static PyObject *key(PyObject *self, PyObject *args)
{
    int down, code, state;
    unsigned long sym;
    const char *text;

    if (!PyArg_ParseTuple(args, "pikzi", &down, &code, &sym, &text, &state))
        return NULL;
    x11_key(down, code, sym, text ? text : "", state);
    Py_RETURN_NONE;
}

/* Under X, the wheel is two buttons. But many programs are written on
 * Windows, so whoever asks for <MouseWheel> gets that. */
static PyObject *wheel(PyObject *self, PyObject *args)
{
    int delta, state, wants = 0;
    Tk_Window w = Tk_IdToWindow(&display, x11_under());
    TkMainInfo *m;
    Tcl_InterpState before;
    Tcl_Obj *script;

    if (!PyArg_ParseTuple(args, "ii", &delta, &state))
        return NULL;
    if (!w || !Tk_PathName(w) || !(m = ((TkWindow *) w)->mainPtr) || !m->interp)
        Py_RETURN_NONE;
    before = Tcl_SaveInterpState(m->interp, TCL_OK);
    script = Tcl_ObjPrintf("apply {w {foreach tag [bindtags $w] {"
        "set all [bind $tag]; if {[lsearch -glob $all *MouseWheel*] >= 0} {return 1}; if {[lsearch -glob $all *Button-4*] >= 0} {return 2}}; return 0}} %s", Tk_PathName(w));
    Tcl_IncrRefCount(script);
    if (Tcl_EvalObjEx(m->interp, script, TCL_EVAL_GLOBAL) == TCL_OK)
        Tcl_GetIntFromObj(NULL, Tcl_GetObjResult(m->interp), &wants);
    Tcl_DecrRefCount(script);
    Tcl_RestoreInterpState(m->interp, before);
    if (wants == 1) {
        XEvent e = { 0 };
        Window child, root;
        int x, y, rx, ry;
        unsigned s;
        XQueryPointer(&display, Tk_WindowId(w), &root, &child, &rx, &ry, &x, &y, &s);
        e.xany.type = MouseWheelEvent;
        e.xany.serial = display.p.request;
        e.xany.display = &display;
        e.xany.window = Tk_WindowId(w);
        e.xkey.root = root;
        e.xkey.x = x, e.xkey.y = y, e.xkey.x_root = rx, e.xkey.y_root = ry;
        e.xkey.time = (Time) host_time();
        e.xkey.state = s | state;
        e.xkey.keycode = delta;
        e.xkey.same_screen = True;
        Tk_QueueWindowEvent(&e, TCL_QUEUE_TAIL);
    } else if (wants) {
        x11_button(delta > 0 ? 4 : 5, True);
        x11_button(delta > 0 ? 4 : 5, False);
    }
    Py_RETURN_NONE;
}

static PyObject *outside(PyObject *self, PyObject *none)
{
    x11_outside();
    Py_RETURN_NONE;
}

static PyObject *close_top(PyObject *self, PyObject *none)
{
    x11_close();
    Py_RETURN_NONE;
}

static PyObject *reset(PyObject *self, PyObject *none)
{
    extern void tkinter_reset(void), x11_reset(void);

    tkinter_reset();
    x11_reset();
    Py_RETURN_NONE;
}

/* Whether there is something to draw, and whether something has happened. */
static PyObject *is_dirty(PyObject *self, PyObject *none) { return PyBool_FromLong(dirty); }
static PyObject *is_unseen(PyObject *self, PyObject *none) { return PyBool_FromLong(unseen); }
static PyObject *pending(PyObject *self, PyObject *none) { return PyBool_FromLong(display.p.qlen > 0); }

static PyMethodDef methods[] = {
    { "hook", set_hook, METH_O }, { "picture", picture, METH_NOARGS }, { "mouse", mouse, METH_VARARGS },
    { "button", button, METH_VARARGS }, { "key", key, METH_VARARGS }, { "wheel", wheel, METH_VARARGS },
    { "outside", outside, METH_NOARGS }, { "close", close_top, METH_NOARGS }, { "dirty", is_dirty, METH_NOARGS },
    { "pending", pending, METH_NOARGS }, { "pixels", pixels, METH_NOARGS }, { "unseen", is_unseen, METH_NOARGS }, { "reset", reset, METH_NOARGS }, { 0 }
};
static struct PyModuleDef module = { PyModuleDef_HEAD_INIT, "_brownie_tk", NULL, -1, methods };

PyMODINIT_FUNC PyInit__brownie_tk(void)
{
    static Tcl_NotifierProcs procs = { nothing_timer, wait_for_event, file, no_file, begin, end, NULL, nothing_mode };

    Tcl_SetNotifier(&procs);
    return PyModule_Create(&module);
}
