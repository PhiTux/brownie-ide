/* What Tk needs of X11, without a server: windows, their events, and a small
 * window manager. The programs of a project are the only clients.
 *
 * Each window directly on the root window has its own pixels, which its
 * children share. compose() puts them into one picture. */

#include <stdarg.h>
#include <stdio.h>
#include <X11/Xresource.h>
#include "x11.h"

Win *root;
Bool dirty, unseen;
Display display;
static Screen screen;
/* The title that the page has. */
static char told[256];
static Visual visual = { .class = TrueColor, .red_mask = 0xff0000, .green_mask = 0xff00, .blue_mask = 0xff, .bits_per_rgb = 8, .map_entries = 256, .visualid = 0x21 };
static Depth depths[2] = { { 24, 1, &visual }, { 1, 0, NULL } };
/* Changes with every change of the tree. */
static int tree = 1;

#define REQUEST (display.p.request++)

/* ---- regions ---- */

void region_clear(Region r)
{
    free(r->box);
    memset(r, 0, sizeof *r);
}

static void push(Region r, Box b)
{
    if (b.x1 >= b.x2 || b.y1 >= b.y2)
        return;
    if (r->n == r->size)
        r->box = realloc(r->box, (r->size = r->size ? 2 * r->size : 4) * sizeof(Box));
    r->box[r->n++] = b;
}

void region_cut(Region r, Box c)
{
    for (int i = r->n; i--;) {
        Box b = r->box[i];
        if (c.x1 >= b.x2 || c.x2 <= b.x1 || c.y1 >= b.y2 || c.y2 <= b.y1)
            continue;
        r->box[i] = r->box[--r->n];
        push(r, (Box){ b.x1, b.y1, b.x2, MIN_(b.y2, c.y1) });
        push(r, (Box){ b.x1, MAX_(b.y1, c.y2), b.x2, b.y2 });
        b.y1 = MAX_(b.y1, c.y1), b.y2 = MIN_(b.y2, c.y2);
        push(r, (Box){ b.x1, b.y1, MIN_(b.x2, c.x1), b.y2 });
        push(r, (Box){ MAX_(b.x1, c.x2), b.y1, b.x2, b.y2 });
    }
}

void region_add(Region r, Box b)
{
    if (b.x1 >= b.x2 || b.y1 >= b.y2)
        return;
    region_cut(r, b);
    push(r, b);
}

void region_keep(Region r, Box k)
{
    int n = 0;

    for (int i = 0; i < r->n; i++) {
        Box b = r->box[i];
        b = (Box){ MAX_(b.x1, k.x1), MAX_(b.y1, k.y1), MIN_(b.x2, k.x2), MIN_(b.y2, k.y2) };
        if (b.x1 < b.x2 && b.y1 < b.y2)
            r->box[n++] = b;
    }
    r->n = n;
}

void region_copy(Region to, Region from)
{
    to->n = 0;
    for (int i = 0; i < from->n; i++)
        push(to, from->box[i]);
}

Region XCreateRegion(void) { return calloc(1, sizeof(struct _XRegion)); }

int XDestroyRegion(Region r)
{
    region_clear(r);
    free(r);
    return 1;
}

int XEmptyRegion(Region r) { return !r->n; }

int XClipBox(Region r, XRectangle *a)
{
    Box b = r->n ? r->box[0] : (Box){ 0 };

    for (int i = 1; i < r->n; i++) {
        Box c = r->box[i];
        b = (Box){ MIN_(b.x1, c.x1), MIN_(b.y1, c.y1), MAX_(b.x2, c.x2), MAX_(b.y2, c.y2) };
    }
    *a = (XRectangle){ b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1 };
    return 1;
}

int XUnionRectWithRegion(XRectangle *a, Region from, Region to)
{
    Box b = { a->x, a->y, a->x + a->width, a->y + a->height };

    if (to != from)
        region_copy(to, from);
    region_add(to, b);
    return 1;
}

int XUnionRegion(Region a, Region b, Region to)
{
    struct _XRegion r = { 0 };

    region_copy(&r, a);
    for (int i = 0; i < b->n; i++)
        region_add(&r, b->box[i]);
    region_clear(to);
    *to = r;
    return 1;
}

int XSubtractRegion(Region a, Region b, Region to)
{
    struct _XRegion r = { 0 };

    region_copy(&r, a);
    for (int i = 0; i < b->n; i++)
        region_cut(&r, b->box[i]);
    region_clear(to);
    *to = r;
    return 1;
}

int XIntersectRegion(Region a, Region b, Region to)
{
    struct _XRegion r = { 0 }, part = { 0 };

    for (int i = 0; i < b->n; i++) {
        region_copy(&part, a);
        region_keep(&part, b->box[i]);
        for (int j = 0; j < part.n; j++)
            push(&r, part.box[j]);
    }
    region_clear(&part);
    region_clear(to);
    *to = r;
    return 1;
}

int XRectInRegion(Region r, int x, int y, unsigned w, unsigned h)
{
    long long area = 0;

    for (int i = 0; i < r->n; i++) {
        Box b = r->box[i];
        int bw = MIN_(b.x2, x + (int) w) - MAX_(b.x1, x), bh = MIN_(b.y2, y + (int) h) - MAX_(b.y1, y);
        if (bw > 0 && bh > 0)
            area += (long long) bw * bh;
    }
    return !area ? RectangleOut : area == (long long) w * h ? RectangleIn : RectanglePart;
}

/* ---- things and their numbers ---- */

enum { FREE, WINDOW, PIXMAP, CURSOR, OTHER };
typedef struct {
    int kind, turn;
    void *it;
} Slot;
static Slot *slots;
static int n_slots, first_free = -1;

/* A number is not used again soon, since Tk sometimes asks for what is gone. */
static XID number(int kind, void *it)
{
    int i = first_free;

    if (i < 0) {
        int more = n_slots ? n_slots : 256;
        slots = realloc(slots, (n_slots + more) * sizeof(Slot));
        for (int j = n_slots + more; j-- > MAX_(n_slots, 1);)
            slots[j] = (Slot){ FREE, 1, (void *) (intptr_t) first_free }, first_free = j;
        n_slots += more;
        i = first_free;
    }
    first_free = (intptr_t) slots[i].it;
    slots[i].kind = kind;
    slots[i].it = it;
    return i | slots[i].turn << 17;
}

static void *thing(XID id, int kind)
{
    int i = id & 0x1ffff;
    return i && i < n_slots && slots[i].kind == kind && slots[i].turn == (int) (id >> 17) ? slots[i].it : NULL;
}

static void forget(XID id)
{
    int i = id & 0x1ffff;

    slots[i].kind = FREE;
    slots[i].turn = slots[i].turn % 0xfff + 1;
    slots[i].it = (void *) (intptr_t) first_free;
    first_free = i;
}

Win *window_of(XID id) { return thing(id, WINDOW); }
Surface *pixmap_of(XID id) { return thing(id, PIXMAP); }

void surface_size(Surface *s, int w, int h)
{
    uint32_t *px;

    if (s->w == w && s->h == h)
        return;
    px = calloc(MAX_(1, w * h), 4);
    for (int y = 0; y < MIN_(h, s->h); y++)
        memcpy(px + y * w, s->px + y * s->w, MIN_(w, s->w) * 4);
    free(s->px);
    s->px = px, s->w = w, s->h = h;
}

Pixmap XCreatePixmap(Display *dpy, Drawable d, unsigned w, unsigned h, unsigned depth)
{
    Surface *s = calloc(1, sizeof(Surface));

    s->depth = depth;
    surface_size(s, w, h);
    return number(PIXMAP, s);
}

int XFreePixmap(Display *dpy, Pixmap p)
{
    Surface *s = pixmap_of(p);

    if (s) {
        free(s->px);
        free(s);
        forget(p);
    }
    return 1;
}

/* ---- events ---- */

typedef struct {
    KeySym sym;
    char text[24];
    unsigned long serial;
} Key;
static Key keys[64]; /* of the last events, so that Tk can ask for their text */
static int n_keys;

static struct {
    XEvent *all;
    int from, n, size;
} queue;

static void enqueue(XEvent *e)
{
    if (queue.n == queue.size) {
        int size = queue.size ? 2 * queue.size : 64;
        XEvent *all = malloc(size * sizeof(XEvent));
        for (int i = 0; i < queue.n; i++)
            all[i] = queue.all[(queue.from + i) % queue.size];
        free(queue.all);
        queue.all = all, queue.size = size, queue.from = 0;
    }
    e->xany.display = &display;
    e->xany.serial = display.p.request;
    queue.all[(queue.from + queue.n++) % queue.size] = *e;
    display.p.qlen = queue.n;
}

int XNextEvent(Display *dpy, XEvent *e)
{
    if (!queue.n) {
        memset(e, 0, sizeof *e);
        return 0;
    }
    *e = queue.all[queue.from];
    queue.from = (queue.from + 1) % queue.size;
    display.p.qlen = --queue.n;
    display.p.last_request_read = e->xany.serial;
    return 0;
}

/* ---- the tree ---- */

static void place(Win *w, int *x, int *y)
{
    for (*x = *y = 0; w && w != root; w = w->parent)
        *x += w->x, *y += w->y;
}

/* The window on the root window that this one is in, or that it is. */
static Win *top_of(Win *w)
{
    while (w && w->parent && w->parent != root)
        w = w->parent;
    return w == root ? NULL : w;
}

static Bool viewable(Win *w)
{
    for (; w != root; w = w->parent)
        if (!w || !w->mapped)
            return False;
    return True;
}

/* Where a window begins in the pixels of its top. */
static void within(Win *w, Win *top, int *x, int *y)
{
    for (*x = *y = 0; w != top; w = w->parent)
        *x += w->x, *y += w->y;
}

static Region clip_of(Win *w, Bool whole)
{
    struct _XRegion *r = whole ? &w->whole : &w->clip;
    int *at = whole ? &w->whole_at : &w->clip_at, x, y;
    Win *top;
    Box b;

    if (*at == tree)
        return r;
    *at = tree;
    r->n = 0;
    if (!viewable(w))
        return r;
    top = top_of(w);
    within(w, top, &x, &y);
    b = (Box){ 0, 0, w->w, w->h };
    push(r, b);
    if (!whole)
        for (Win *c = w->first; c; c = c->next)
            if (c->mapped && !c->input_only)
                region_cut(r, (Box){ c->x, c->y, c->x + c->w, c->y + c->h });
    /* x, y: where this window is in the one that is looked at. */
    x = y = 0;
    for (Win *in = w; in != top; in = in->parent) {
        for (Win *c = in->next; c; c = c->next)
            if (c->mapped && !c->input_only)
                region_cut(r, (Box){ c->x - in->x - x, c->y - in->y - y, c->x + c->w - in->x - x, c->y + c->h - in->y - y });
        x += in->x, y += in->y;
        region_keep(r, (Box){ -x, -y, in->parent->w - x, in->parent->h - y });
    }
    return r;
}

static void expose(Win *w, Region damage, int x, int y)
{
    Region clip = clip_of(w, False);
    struct _XRegion part = { 0 };
    Box all = { 1 << 30, 1 << 30, -(1 << 30), -(1 << 30) };
    Surface *s = &top_of(w)->surface;

    for (int i = 0; i < damage->n; i++) {
        Box d = damage->box[i];
        region_copy(&part, clip);
        region_keep(&part, (Box){ d.x1 - x, d.y1 - y, d.x2 - x, d.y2 - y });
        for (int j = 0; j < part.n; j++) {
            Box b = part.box[j];
            Win *of = w;
            int ox = 0, oy = 0;
            Surface *tile = NULL;
            all = (Box){ MIN_(all.x1, b.x1), MIN_(all.y1, b.y1), MAX_(all.x2, b.x2), MAX_(all.y2, b.y2) };
            while (of->bg == BG_PARENT && of->parent != root)
                ox += of->x, oy += of->y, of = of->parent;
            if (of->bg == BG_NONE)
                continue;
            if (of->bg == BG_PIXMAP && !(tile = pixmap_of(of->bg_pixmap)))
                continue;
            for (int r = b.y1; r < b.y2; r++)
                for (int c = b.x1; c < b.x2; c++)
                    s->px[(r + y) * s->w + c + x] = tile ? tile->px[(r + oy) % tile->h * tile->w + (c + ox) % tile->w] : of->bg_pixel;
        }
    }
    region_clear(&part);
    if (all.x1 < all.x2 && (w->mask & ExposureMask)) {
        XEvent e = { 0 };
        e.xexpose.type = Expose, e.xexpose.window = w->id;
        e.xexpose.x = all.x1, e.xexpose.y = all.y1, e.xexpose.width = all.x2 - all.x1, e.xexpose.height = all.y2 - all.y1;
        enqueue(&e);
    }
    for (Win *c = w->first; c; c = c->next)
        if (c->mapped && !c->input_only)
            expose(c, damage, x + c->x, y + c->y);
}

static void draw_frame(Win *w);

/* Paints what has come to light, and tells the program. */
static void settle(Win *top)
{
    struct _XRegion d = top->damage;

    if (!d.n)
        return;
    memset(&top->damage, 0, sizeof top->damage);
    region_keep(&d, (Box){ 0, 0, top->w, top->h });
    expose(top, &d, 0, 0);
    if (top->client)
        draw_frame(top);
    region_clear(&d);
    dirty = unseen = True;
}

static void settle_all(void)
{
    for (Win *w = root->first; w; w = w->next)
        if (w->mapped)
            settle(w);
}

/* In coordinates of the window. */
static void damage_in(Win *w, Box b)
{
    Win *top = top_of(w);
    int x, y;

    if (!top)
        return;
    within(w, top, &x, &y);
    region_add(&top->damage, (Box){ b.x1 + x, b.y1 + y, b.x2 + x, b.y2 + y });
    dirty = unseen = True;
}

Bool target_of(Drawable d, int mode, Target *t)
{
    static struct _XRegion all = { 1, 0, NULL };
    static Box box;
    Surface *s = pixmap_of(d);
    Win *w, *top;

    if (s) {
        box = (Box){ 0, 0, s->w, s->h };
        all.box = &box;
        /* Two pixmaps at once have the same clip only if they are drawn on one after the other. */
        static struct _XRegion two[2];
        static Box boxes[2];
        static int turn;
        turn ^= 1;
        boxes[turn] = box;
        two[turn] = (struct _XRegion){ 1, 0, &boxes[turn] };
        *t = (Target){ s, 0, 0, &two[turn] };
        return True;
    }
    w = window_of(d);
    if (!w || w == root || w->input_only || !viewable(w))
        return False;
    top = top_of(w);
    settle(top);
    dirty = unseen = True;
    t->s = &top->surface;
    within(w, top, &t->ox, &t->oy);
    t->clip = clip_of(w, mode == IncludeInferiors);
    return True;
}

static void unlink_window(Win *w)
{
    if (w->prev)
        w->prev->next = w->next;
    else
        w->parent->first = w->next;
    if (w->next)
        w->next->prev = w->prev;
    else
        w->parent->last = w->prev;
    w->prev = w->next = NULL;
}

/* Below the one given, or as the uppermost. */
static void link_window(Win *w, Win *parent, Win *below)
{
    w->parent = parent;
    w->next = below;
    w->prev = below ? below->prev : parent->last;
    if (w->prev)
        w->prev->next = w;
    else
        parent->first = w;
    if (below)
        below->prev = w;
    else
        parent->last = w;
}

static void send(Win *w, long mask, XEvent *e)
{
    if (w->mask & mask) {
        if (!e->xany.window)
            e->xany.window = w->id;
        enqueue(e);
    }
}

/* To the window and, if it wants to know of its children, to its parent. */
static void tell(Win *w, XEvent *e)
{
    XEvent f = *e;

    e->xmap.event = e->xmap.window = w->id;
    send(w, StructureNotifyMask, e);
    if (w->parent && (w->parent->mask & SubstructureNotifyMask)) {
        f.xmap.event = w->parent->id, f.xmap.window = w->id;
        enqueue(&f);
    }
}

static void tell_place(Win *w, Bool synthetic)
{
    XEvent e = { 0 };

    e.xconfigure.type = ConfigureNotify;
    e.xconfigure.send_event = synthetic;
    if (synthetic)
        place(w, &e.xconfigure.x, &e.xconfigure.y);
    else
        e.xconfigure.x = w->x, e.xconfigure.y = w->y;
    e.xconfigure.width = w->w, e.xconfigure.height = w->h;
    e.xconfigure.above = w->prev ? w->prev->id : None;
    e.xconfigure.override_redirect = w->override;
    tell(w, &e);
}

static void damage_place(Win *w)
{
    if (w->mapped && !w->input_only && w->parent) {
        if (w->parent == root)
            dirty = unseen = True;
        else
            damage_in(w->parent, (Box){ w->x, w->y, w->x + w->w, w->y + w->h });
    }
}

static void set_place(Win *w, int x, int y, int width, int height)
{
    Bool moved = x != w->x || y != w->y, sized = width != w->w || height != w->h;
    int ow = w->w, oh = w->h;

    if (!moved && !sized)
        return;
    damage_place(w);
    w->x = x, w->y = y, w->w = width, w->h = height;
    tree++;
    if (w->parent == root) {
        if (w->mapped && !w->input_only)
            surface_size(&w->surface, width, height);
        if (w->mapped && sized) {
            region_add(&w->damage, (Box){ ow, 0, width, height });
            region_add(&w->damage, (Box){ 0, oh, width, height });
        }
        dirty = unseen = True;
    } else
        damage_place(w);
}

/* ---- the window manager ---- */

static Win *focus, *grab, *key_grab, *pointer_in;
static Bool grab_owner, grab_button;
static long grab_mask;
static Cursor grab_cursor;
static int mouse_x, mouse_y, mouse_state;
static Win *dragged;
static int drag_x, drag_y, drag_w, drag_h, drag_edges;
/* What is shown of the root window, and where it lies in it. */
static Box shown;
static Atom A_state, A_net_state, A_protocols, A_delete, A_above, A_full, A_zoom_h, A_zoom_v, A_name;

static Prop *prop_of(Win *w, Atom name)
{
    Prop *p = w->props;

    while (p && p->name != name)
        p = p->next;
    return p;
}

static void focus_on(Win *w);
static void cross(void);

static Win *frame_of(Win *w)
{
    return w->parent && w->parent->client == w ? w->parent : w;
}

static void set_state(Win *w, int state)
{
    long data[2] = { state, None };
    XChangeProperty(&display, w->id, A_state, A_state, 32, PropModeReplace, (unsigned char *) data, 2);
}

static int managed(void)
{
    int n = 0;

    for (Win *w = root->first; w; w = w->next)
        n += w->mapped && w->client;
    return n;
}

static XSizeHints *hints_of(Win *w)
{
    Prop *p = prop_of(w, XA_WM_NORMAL_HINTS);
    return p ? (XSizeHints *) p->data : NULL;
}

static Win *owner_of(Win *w)
{
    Prop *p = prop_of(w, XA_WM_TRANSIENT_FOR);
    Win *owner = p ? window_of(*(Window *) p->data) : NULL;
    return owner ? frame_of(owner) : NULL;
}

static void raise_frame(Win *f)
{
    unlink_window(f);
    link_window(f, root, NULL);
    /* What belongs to it, menus and what is to stay above are above. */
    for (Win *w = root->first, *next; w && w != f; w = next) {
        next = w->next;
        if (w->mapped && w->client && owner_of(w->client) == f)
            raise_frame(w);
    }
    for (int menus = 0; menus < 2; menus++)
        for (Win *w = root->first, *next, *last = root->last; w; w = next) {
            next = w == last ? NULL : w->next;
            if (w->mapped && (menus ? w->override : w->above)) {
                unlink_window(w);
                link_window(w, root, NULL);
            }
        }
    tree++;
    dirty = unseen = True;
}

static void frame_place(Win *f, int x, int y, int w, int h)
{
    Win *c = f->client;

    set_place(f, x, y, w + 2 * FRAME_EDGE, h + FRAME_TITLE + FRAME_EDGE);
    if (f->mapped)
        region_add(&f->damage, (Box){ 0, 0, f->w, FRAME_TITLE });
    c->x = FRAME_EDGE, c->y = FRAME_TITLE;
    if (c->w != w || c->h != h) {
        int ow = c->w, oh = c->h;
        c->w = w, c->h = h;
        tree++;
        if (f->mapped) {
            damage_in(c, (Box){ ow, 0, w, h });
            damage_in(c, (Box){ 0, oh, w, h });
        }
    }
    tell_place(c, True);
}

/* Puts a frame around a window that is shown for the first time. */
static Win *manage(Win *c)
{
    Win *f = calloc(1, sizeof(Win));
    XSizeHints *h = hints_of(c);
    XEvent e = { 0 };
    int x = c->x, y = c->y;

    f->id = number(WINDOW, f);
    f->surface.depth = 24;
    f->client = c;
    f->bg = BG_PIXEL;
    f->placed = h && (h->flags & (USPosition | PPosition));
    if (!f->placed) {
        /* In the middle of the one it belongs to, or a bit further than the last one. */
        Win *owner = owner_of(c), *last = root->last;
        while (last && !(last->mapped && last->client))
            last = last->prev;
        if (owner && owner->mapped)
            x = owner->x + (owner->w - c->w) / 2, y = owner->y + (owner->h - c->h) / 2;
        else if (last)
            x = last->x + 40, y = last->y + 40;
        else
            x = y = 40;
        x = MIN_(x, root->w - c->w - 2 * FRAME_EDGE), y = MIN_(y, root->h - c->h - FRAME_TITLE - FRAME_EDGE);
        x = MAX_(x, 0), y = MAX_(y, 0);
    }
    f->x = x, f->y = y, f->w = c->w + 2 * FRAME_EDGE, f->h = c->h + FRAME_TITLE + FRAME_EDGE;
    link_window(f, root, NULL);
    unlink_window(c);
    link_window(c, f, NULL);
    c->x = FRAME_EDGE, c->y = FRAME_TITLE;
    free(c->surface.px);
    c->surface.px = NULL, c->surface.w = c->surface.h = 0;
    tree++;
    e.xreparent.type = ReparentNotify;
    e.xreparent.event = e.xreparent.window = c->id;
    e.xreparent.parent = f->id;
    e.xreparent.x = c->x, e.xreparent.y = c->y;
    send(c, StructureNotifyMask, &e);
    return f;
}

/* Some wait for it, for example to take the focus. */
static void tell_seen(Win *w)
{
    XEvent e = { 0 };

    e.xvisibility.type = VisibilityNotify, e.xvisibility.state = VisibilityUnobscured;
    if (!w->mapped)
        return;
    send(w, VisibilityChangeMask, &e);
    for (Win *c = w->first; c; c = c->next)
        tell_seen(c);
}

static void map(Win *w)
{
    XEvent e = { 0 };

    if (w->mapped)
        return;
    w->mapped = True;
    tree++;
    if (w->parent == root && !w->input_only) {
        surface_size(&w->surface, w->w, w->h);
        w->damage.n = 0;
        region_add(&w->damage, (Box){ 0, 0, w->w, w->h });
        dirty = unseen = True;
    } else
        damage_place(w);
    if (!w->client) {
        e.xmap.type = MapNotify;
        e.xmap.override_redirect = w->override;
        tell(w, &e);
    }
    if (viewable(w))
        tell_seen(w);
}

static void release(Win *w)
{
    if (dragged == w)
        dragged = NULL;
    for (Win *in = grab; in; in = in->parent)
        if (in == w) {
            grab = NULL;
            break;
        }
    for (Win *in = key_grab; in; in = in->parent)
        if (in == w) {
            key_grab = NULL;
            break;
        }
    for (Win *in = focus; in; in = in->parent)
        if (in == w) {
            Win *next = root->last;
            focus_on(NULL);
            for (; next; next = next->prev)
                if (next->mapped && next->client && next != w && next != w->parent)
                    break;
            if (next)
                focus_on(next->client);
            break;
        }
}

static void unmap(Win *w)
{
    XEvent e = { 0 };

    if (!w->mapped)
        return;
    damage_place(w);
    w->mapped = False;
    tree++;
    if (w->parent == root) {
        free(w->surface.px);
        w->surface.px = NULL, w->surface.w = w->surface.h = 0;
        dirty = unseen = True;
    }
    release(w);
    if (!w->client) {
        e.xunmap.type = UnmapNotify;
        tell(w, &e);
    }
}

int XMapWindow(Display *dpy, Window id)
{
    Win *w = window_of(id), *f;

    REQUEST;
    if (!w || w->mapped)
        return 0;
    if (w->override || w->input_only || (w->parent != root && !w->parent->client)) {
        map(w);
        if (w->parent == root && w->override)
            raise_frame(w);
        cross();
        return 1;
    }
    f = w->parent == root ? manage(w) : w->parent;
    f->iconic = False;
    tell_place(w, True);
    set_state(w, NormalState);
    map(f);
    map(w);
    raise_frame(f);
    {
        /* As it was asked for before it was shown. */
        Prop *p = prop_of(w, A_net_state);
        XEvent e = { 0 };
        for (unsigned long i = 0; p && i < p->n; i++) {
            Atom a = ((Atom *) p->data)[i];
            e.xclient.type = ClientMessage, e.xclient.window = w->id, e.xclient.message_type = A_net_state;
            e.xclient.data.l[0] = 1, e.xclient.data.l[1] = a;
            XSendEvent(dpy, root->id, False, 0, &e);
            p = prop_of(w, A_net_state);
        }
    }
    focus_on(w);
    cross();
    return 1;
}

int XUnmapWindow(Display *dpy, Window id)
{
    Win *w = window_of(id);

    REQUEST;
    if (!w || w == root)
        return 0;
    unmap(w);
    if (w->parent->client == w) {
        unmap(w->parent);
        set_state(w, WithdrawnState);
    }
    cross();
    return 1;
}

Status XWithdrawWindow(Display *dpy, Window w, int s) { return XUnmapWindow(dpy, w); }

Status XIconifyWindow(Display *dpy, Window id, int s)
{
    Win *w = window_of(id);

    if (!w || w->parent->client != w)
        return 0;
    XUnmapWindow(dpy, id);
    w->parent->iconic = True;
    set_state(w, IconicState);
    return 1;
}

int XMapRaised(Display *dpy, Window w)
{
    XRaiseWindow(dpy, w);
    return XMapWindow(dpy, w);
}

Window XCreateWindow(Display *dpy, Window parent, int x, int y, unsigned w, unsigned h, unsigned bw, int depth, unsigned class, Visual *v, unsigned long mask, XSetWindowAttributes *a)
{
    Win *n = calloc(1, sizeof(Win)), *in = window_of(parent);

    REQUEST;
    n->id = number(WINDOW, n);
    n->x = x, n->y = y, n->w = MAX_(1, (int) w), n->h = MAX_(1, (int) h);
    n->input_only = class == InputOnly;
    n->surface.depth = 24;
    link_window(n, in ? in : root, NULL);
    XChangeWindowAttributes(dpy, n->id, mask, a);
    return n->id;
}

Window XCreateSimpleWindow(Display *dpy, Window parent, int x, int y, unsigned w, unsigned h, unsigned bw, unsigned long border, unsigned long bg)
{
    XSetWindowAttributes a = { .background_pixel = bg };
    return XCreateWindow(dpy, parent, x, y, w, h, bw, 24, InputOutput, &visual, CWBackPixel, &a);
}

int XChangeWindowAttributes(Display *dpy, Window id, unsigned long mask, XSetWindowAttributes *a)
{
    Win *w = window_of(id);

    REQUEST;
    if (!w)
        return 0;
    if (mask & CWBackPixmap) {
        w->bg = a->background_pixmap == None ? BG_NONE : a->background_pixmap == ParentRelative ? BG_PARENT : BG_PIXMAP;
        w->bg_pixmap = a->background_pixmap;
    }
    if (mask & CWBackPixel)
        w->bg = BG_PIXEL, w->bg_pixel = a->background_pixel & 0xffffff;
    if (mask & CWOverrideRedirect)
        w->override = a->override_redirect;
    if (mask & CWEventMask)
        w->mask = a->event_mask;
    if (mask & CWDontPropagate)
        w->dont = a->do_not_propagate_mask;
    if (mask & CWCursor)
        XDefineCursor(dpy, id, a->cursor);
    return 1;
}

static void destroy(Win *w)
{
    XEvent e = { 0 };
    Win *of = w->parent;

    if (!of)
        return;
    if (w->mapped)
        unmap(w);
    while (w->last)
        destroy(w->last);
    e.xdestroywindow.type = DestroyNotify;
    if (!w->client)
        tell(w, &e);
    if (pointer_in == w)
        pointer_in = NULL;
    if (grab == w)
        grab = NULL;
    if (key_grab == w)
        key_grab = NULL;
    if (focus == w)
        focus = NULL;
    if (dragged == w)
        dragged = NULL;
    unlink_window(w);
    while (w->props) {
        Prop *p = w->props;
        w->props = p->next;
        free(p->data);
        free(p);
    }
    region_clear(&w->clip);
    region_clear(&w->whole);
    region_clear(&w->damage);
    free(w->surface.px);
    forget(w->id);
    tree++;
    if (of->client == w) {
        of->client = NULL;
        destroy(of);
    }
    free(w);
}

int XDestroyWindow(Display *dpy, Window id)
{
    Win *w = window_of(id);

    REQUEST;
    if (!w || w == root)
        return 0;
    destroy(w);
    cross();
    return 1;
}

int XReparentWindow(Display *dpy, Window id, Window parent, int x, int y)
{
    Win *w = window_of(id), *to = window_of(parent), *old;
    Bool was;
    XEvent e = { 0 };

    REQUEST;
    if (!w || !to)
        return 0;
    was = w->mapped;
    if (was)
        unmap(w);
    old = w->parent;
    unlink_window(w);
    if (old->client == w) {
        old->client = NULL;
        destroy(old);
    }
    link_window(w, to, NULL);
    w->x = x, w->y = y;
    tree++;
    e.xreparent.type = ReparentNotify;
    e.xreparent.event = e.xreparent.window = id;
    e.xreparent.parent = parent, e.xreparent.x = x, e.xreparent.y = y;
    e.xreparent.override_redirect = w->override;
    send(w, StructureNotifyMask, &e);
    if (was)
        XMapWindow(dpy, id);
    return 1;
}

int XConfigureWindow(Display *dpy, Window id, unsigned mask, XWindowChanges *c)
{
    Win *w = window_of(id), *f;
    int width, height, x, y;

    REQUEST;
    if (!w || w == root)
        return 0;
    f = frame_of(w);
    width = mask & CWWidth ? MAX_(1, c->width) : w->w, height = mask & CWHeight ? MAX_(1, c->height) : w->h;
    x = mask & CWX ? c->x : f->x, y = mask & CWY ? c->y : f->y;
    if (mask & CWStackMode) {
        Win *s = mask & CWSibling ? window_of(c->sibling) : NULL;
        if (s)
            s = frame_of(s);
        if (s == f || (s && s->parent != f->parent))
            s = NULL;
        if (!s && c->stack_mode == Above && f->parent == root)
            raise_frame(f);
        else {
            Win *below = c->stack_mode == Above ? (s ? s->next : NULL) : (s ? s : f->parent->first);
            if (below == f)
                below = f->next;
            if (f->next != below) {
                damage_place(f);
                unlink_window(f);
                link_window(f, f->parent, below);
                tree++;
                damage_place(f);
            }
        }
    }
    if (f != w) {
        if ((mask & (CWX | CWY)) && (x != f->x || y != f->y))
            f->placed = True;
        frame_place(f, x, y, width, height);
    } else {
        Bool changed = x != w->x || y != w->y || width != w->w || height != w->h;
        set_place(w, x, y, width, height);
        if (changed || (mask & CWStackMode) || w->parent == root)
            tell_place(w, False);
    }
    cross();
    return 1;
}

int XReconfigureWMWindow(Display *dpy, Window w, int s, unsigned mask, XWindowChanges *c) { return XConfigureWindow(dpy, w, mask, c); }

int XMoveResizeWindow(Display *dpy, Window w, int x, int y, unsigned width, unsigned height)
{
    XWindowChanges c = { .x = x, .y = y, .width = width, .height = height };
    return XConfigureWindow(dpy, w, CWX | CWY | CWWidth | CWHeight, &c);
}

int XMoveWindow(Display *dpy, Window w, int x, int y)
{
    XWindowChanges c = { .x = x, .y = y };
    return XConfigureWindow(dpy, w, CWX | CWY, &c);
}

int XResizeWindow(Display *dpy, Window w, unsigned width, unsigned height)
{
    XWindowChanges c = { .width = width, .height = height };
    return XConfigureWindow(dpy, w, CWWidth | CWHeight, &c);
}

int XRaiseWindow(Display *dpy, Window w)
{
    XWindowChanges c = { .stack_mode = Above };
    return XConfigureWindow(dpy, w, CWStackMode, &c);
}

int XLowerWindow(Display *dpy, Window w)
{
    XWindowChanges c = { .stack_mode = Below };
    return XConfigureWindow(dpy, w, CWStackMode, &c);
}

static void close_window(Win *c)
{
    XEvent e = { 0 };

    e.xclient.type = ClientMessage;
    e.xclient.window = c->id;
    e.xclient.message_type = A_protocols;
    e.xclient.format = 32;
    e.xclient.data.l[0] = A_delete;
    enqueue(&e);
    host_closed();
}

/* Zoomed, on the whole screen, or as before. */
static void fit(Win *f)
{
    Win *c = f->client;

    if (f->full || f->zoomed) {
        if (!f->back_w)
            f->back_x = f->x, f->back_y = f->y, f->back_w = c->w, f->back_h = c->h;
        frame_place(f, -FRAME_EDGE, -FRAME_TITLE, root->w, root->h);
    } else if (f->back_w) {
        frame_place(f, f->back_x, f->back_y, f->back_w, f->back_h);
        f->back_w = 0;
    }
}

static void set_net_state(Win *c, long action, Atom a, Atom b)
{
    Win *f = c->parent;
    Atom list[4];
    int n = 0;

    if (f->client != c)
        return;
    for (int i = 0; i < 2; i++) {
        Atom each = i ? b : a;
        Bool *flag = each == A_above ? &f->above : each == A_full ? &f->full : each == A_zoom_h || each == A_zoom_v ? &f->zoomed : NULL;
        if (flag && !(i && b == a))
            *flag = action == 2 ? !*flag : action;
        if (each == A_zoom_h || each == A_zoom_v)
            break;
    }
    fit(f);
    if (f->above)
        list[n++] = A_above, raise_frame(f);
    if (f->full)
        list[n++] = A_full;
    if (f->zoomed)
        list[n++] = A_zoom_v, list[n++] = A_zoom_h;
    XChangeProperty(&display, c->id, A_net_state, XA_ATOM, 32, PropModeReplace, (unsigned char *) list, n);
}

Status XSendEvent(Display *dpy, Window id, Bool propagate, long mask, XEvent *e)
{
    Win *w = window_of(id);
    XEvent copy = *e;

    if (!w)
        return 0;
    if (w == root) {
        Win *c = window_of(e->xclient.window);
        if (e->type == ClientMessage && e->xclient.message_type == A_net_state && c)
            set_net_state(c, e->xclient.data.l[0], e->xclient.data.l[1], e->xclient.data.l[2]);
        return 1;
    }
    copy.xany.window = id;
    if (!mask || (w->mask & mask))
        enqueue(&copy);
    return 1;
}

/* ---- focus and keys ---- */

static void focus_event(Win *w, int type)
{
    XEvent e = { 0 };

    e.xfocus.type = type;
    e.xfocus.mode = NotifyNormal;
    e.xfocus.detail = NotifyNonlinear;
    send(w, FocusChangeMask, &e);
}

static void focus_on(Win *w)
{
    Win *old = focus;

    if (w == old)
        return;
    REQUEST;
    focus = w;
    if (old) {
        focus_event(old, FocusOut);
        if (top_of(old)->client && (!w || top_of(old) != top_of(w)))
            region_add(&top_of(old)->damage, (Box){ 0, 0, top_of(old)->w, FRAME_TITLE });
    }
    if (w) {
        focus_event(w, FocusIn);
        if (top_of(w)->client)
            region_add(&top_of(w)->damage, (Box){ 0, 0, top_of(w)->w, FRAME_TITLE });
    }
    dirty = unseen = True;
}

int XSetInputFocus(Display *dpy, Window id, int revert, Time time)
{
    Win *w = window_of(id);

    REQUEST;
    if (w && w != root && viewable(w))
        focus_on(w);
    return 1;
}

int XGetInputFocus(Display *dpy, Window *w, int *revert)
{
    *w = focus ? focus->id : root->id;
    *revert = RevertToParent;
    return 1;
}

static struct {
    Atom name;
    Window owner;
} selections[16];
static KeySym keymap[256][2];

static void fill_keymap(void)
{
    static const char low[] = "1234567890-=\b\tqwertyuiop[]\r\0asdfghjkl;'`\0\\zxcvbnm,./";
    static const char high[] = "!@#$%^&*()_+\b\tQWERTYUIOP{}\r\0ASDFGHJKL:\"~\0|ZXCVBNM<>?";
    static const struct {
        int code;
        KeySym sym;
    } more[] = { { 9, XK_Escape }, { 22, XK_BackSpace }, { 23, XK_Tab }, { 36, XK_Return }, { 37, XK_Control_L }, { 50, XK_Shift_L }, { 62, XK_Shift_R }, { 64, XK_Alt_L }, { 65, XK_space }, { 66, XK_Caps_Lock }, { 67, XK_F1 }, { 68, XK_F2 }, { 69, XK_F3 }, { 70, XK_F4 }, { 71, XK_F5 }, { 72, XK_F6 }, { 73, XK_F7 }, { 74, XK_F8 }, { 75, XK_F9 }, { 76, XK_F10 }, { 95, XK_F11 }, { 96, XK_F12 }, { 77, XK_Num_Lock }, { 78, XK_Scroll_Lock }, { 104, XK_KP_Enter }, { 105, XK_Control_R }, { 108, XK_ISO_Level3_Shift }, { 110, XK_Home }, { 111, XK_Up }, { 112, XK_Prior }, { 113, XK_Left }, { 114, XK_Right }, { 115, XK_End }, { 116, XK_Down }, { 117, XK_Next }, { 118, XK_Insert }, { 119, XK_Delete }, { 127, XK_Pause }, { 133, XK_Super_L }, { 135, XK_Menu } };

    for (int i = 0; i < (int) sizeof low - 1; i++)
        if (low[i] > ' ')
            keymap[10 + i][0] = (unsigned char) low[i], keymap[10 + i][1] = (unsigned char) high[i];
    for (int i = 0; i < (int) (sizeof more / sizeof *more); i++)
        keymap[more[i].code][0] = keymap[more[i].code][1] = more[i].sym;
}

KeySym XKeycodeToKeysym(Display *dpy, unsigned int code, int index)
{
    return code < 256 && index >= 0 && index < 2 ? keymap[code][index] : NoSymbol;
}

KeySym XLookupKeysym(XKeyEvent *e, int index) { return XKeycodeToKeysym(e->display, e->keycode, index); }

KeyCode XKeysymToKeycode(Display *dpy, KeySym sym)
{
    static int next = 200;

    for (int level = 0; level < 2; level++)
        for (int i = 8; i < 256; i++)
            if (keymap[i][level] == sym)
                return i;
    if (++next > 254)
        next = 201;
    keymap[next][0] = keymap[next][1] = sym;
    return next;
}

int XDisplayKeycodes(Display *dpy, int *from, int *to)
{
    *from = 8, *to = 255;
    return 1;
}

XModifierKeymap *XGetModifierMapping(Display *dpy)
{
    static const KeyCode codes[16] = { 50, 62, 66, 0, 37, 105, 64, 0, 77, 0, 0, 0, 133, 0, 108, 0 };
    XModifierKeymap *m = malloc(sizeof *m);

    m->max_keypermod = 2;
    m->modifiermap = malloc(sizeof codes);
    memcpy(m->modifiermap, codes, sizeof codes);
    return m;
}

int XFreeModifiermap(XModifierKeymap *m)
{
    free(m->modifiermap);
    free(m);
    return 1;
}

static int utf8(KeySym sym, char *to)
{
    unsigned c = sym >= 0x01000000 ? sym - 0x01000000 : sym;

    if (sym == XK_EuroSign)
        c = 0x20ac;
    else if (sym >= XK_KP_Multiply && sym <= XK_KP_9)
        c = sym - 0xff80;
    else if (sym == XK_KP_Enter)
        c = '\r';
    else if (sym == XK_BackSpace || sym == XK_Tab || sym == XK_Return || sym == XK_Escape)
        c = sym & 0x7f;
    else if (sym == XK_Delete)
        c = 0x7f;
    else if (sym > 0xff && sym < 0x01000000)
        return 0;
    if (c < 0x80) {
        to[0] = c;
        return 1;
    }
    if (c < 0x800) {
        to[0] = 0xc0 | c >> 6, to[1] = 0x80 | (c & 63);
        return 2;
    }
    if (c < 0x10000) {
        to[0] = 0xe0 | c >> 12, to[1] = 0x80 | (c >> 6 & 63), to[2] = 0x80 | (c & 63);
        return 3;
    }
    /* Tcl 8.6 keeps these in two halves. */
    c -= 0x10000;
    return utf8(0x01000000 + (0xd800 | c >> 10), to) + utf8(0x01000000 + (0xdc00 | (c & 0x3ff)), to + 3);
}

/* What the key of this event has written. */
int Xutf8LookupString(XIC ic, XKeyEvent *e, char *buffer, int size, KeySym *sym, Status *status)
{
    int n;
    char text[24];

    *sym = NoSymbol;
    for (int i = 0; i < 64; i++)
        if (keys[i].serial == e->serial && keys[i].sym && !e->send_event) {
            *sym = keys[i].sym;
            n = strlen(keys[i].text);
            memcpy(text, keys[i].text, n);
            goto found;
        }
    {
        int index = e->state & ShiftMask ? 1 : 0;
        *sym = XKeycodeToKeysym(e->display, e->keycode, index);
        if ((e->state & LockMask) && !index && *sym >= 'a' && *sym <= 'z')
            *sym -= 32;
        n = utf8(*sym, text);
    }
found:
    if ((e->state & ControlMask) && n == 1 && text[0] >= '@')
        text[0] &= 31;
    n = MIN_(n, size);
    memcpy(buffer, text, n);
    if (status)
        *status = n ? XLookupBoth : *sym ? XLookupKeySym : XLookupNone;
    return n;
}

int XLookupString(XKeyEvent *e, char *buffer, int size, KeySym *sym, XComposeStatus *c)
{
    KeySym s;
    int n = Xutf8LookupString(NULL, e, buffer, size, &s, NULL);

    if (sym)
        *sym = s;
    return n;
}

static const struct {
    const char *name;
    KeySym sym;
} names[] = {
#include "ks_names.h"
    { NULL, 0 }
};

char *XKeysymToString(KeySym s)
{
    static char other[16];

    for (int i = 0; names[i].name; i++)
        if (names[i].sym == s)
            return (char *) names[i].name;
    if (s < 0x01000100 || s > 0x0110ffff)
        return NULL;
    sprintf(other, "U%04X", (unsigned) s - 0x01000000);
    return other;
}

KeySym XStringToKeysym(const char *s)
{
    unsigned code;
    int end = 0;

    for (int i = 0; names[i].name; i++)
        if (!strcmp(names[i].name, s))
            return names[i].sym;
    return sscanf(s, "U%x%n", &code, &end) == 1 && !s[end] ? (code < 256 ? code : 0x01000000 + code) : NoSymbol;
}

static Time now(void)
{
    static double from;
    extern double host_time(void);

    if (!from)
        from = host_time() - 1000;
    return (Time) (host_time() - from);
}

void x11_key(Bool down, int code, unsigned long sym, const char *text, int state)
{
    XEvent e = { 0 };
    Win *w = key_grab ? key_grab : focus;

    mouse_state = (mouse_state & ~0xff) | state;
    if (!w)
        return;
    REQUEST;
    if (sym) {
        Key *k = &keys[n_keys++ % 64];
        k->sym = sym, k->serial = display.p.request;
        strncpy(k->text, text, sizeof k->text - 1);
        /* For its release, and whoever asks later. */
        if (code)
            for (int i = 0; i < 2; i++)
                if (i == !!(state & ShiftMask) || !keymap[code][i] || code >= 200)
                    keymap[code][i] = sym;
    }
    if (!code)
        code = XKeysymToKeycode(&display, sym);
    e.xkey.type = down ? KeyPress : KeyRelease;
    e.xkey.window = w->id;
    e.xkey.root = root->id;
    e.xkey.time = now();
    place(w, &e.xkey.x, &e.xkey.y);
    e.xkey.x = mouse_x - e.xkey.x, e.xkey.y = mouse_y - e.xkey.y;
    e.xkey.x_root = mouse_x, e.xkey.y_root = mouse_y;
    e.xkey.state = mouse_state;
    e.xkey.keycode = code;
    e.xkey.same_screen = True;
    enqueue(&e);
}

/* ---- the mouse ---- */

static Win *window_at(int x, int y)
{
    Win *w = root, *c;

    do {
        for (c = w->last; c; c = c->prev)
            if (c->mapped && x >= c->x && y >= c->y && x < c->x + c->w && y < c->y + c->h)
                break;
        if (c)
            x -= c->x, y -= c->y, w = c;
    } while (c);
    return w;
}

static void crossing(Win *w, int type, int detail)
{
    XEvent e = { 0 };
    int x, y;

    if (w == root)
        return;
    place(w, &x, &y);
    e.xcrossing.type = type;
    e.xcrossing.root = root->id;
    e.xcrossing.time = now();
    e.xcrossing.x = mouse_x - x, e.xcrossing.y = mouse_y - y;
    e.xcrossing.x_root = mouse_x, e.xcrossing.y_root = mouse_y;
    e.xcrossing.mode = NotifyNormal, e.xcrossing.detail = detail;
    e.xcrossing.same_screen = True;
    e.xcrossing.state = mouse_state;
    for (Win *in = focus; in; in = in->parent)
        if (in == w)
            e.xcrossing.focus = True;
    send(w, type == EnterNotify ? EnterWindowMask : LeaveWindowMask, &e);
}

static Bool is_in(Win *w, Win *of)
{
    for (; w; w = w->parent)
        if (w == of)
            return True;
    return False;
}

static void enter_down(Win *from, Win *to, int detail)
{
    if (to->parent == from || !to->parent)
        return;
    enter_down(from, to->parent, detail);
    crossing(to->parent, EnterNotify, detail);
}

static void show_cursor(void)
{
    static int last = -1;
    int shape = 0;
    Cursor c = grab ? grab_cursor : None;

    for (Win *w = pointer_in; !c && w; w = w->parent)
        c = w->cursor;
    if (c)
        shape = (intptr_t) thing(c, CURSOR);
    if (drag_edges)
        shape = drag_edges == 1 ? 1108 : drag_edges == 2 ? 1116 : 1014;
    if (shape != last)
        host_cursor(last = shape);
}

/* The mouse may be over another window now. */
static void cross(void)
{
    Win *to, *from = pointer_in, *both;

    if (!root)
        return;
    to = window_at(mouse_x, mouse_y);
    if (to == from)
        return;
    pointer_in = to;
    if (!from)
        from = root;
    if (grab && (grab_button || !grab_owner)) {
        /* While something is held, only it hears of this. */
        if (from == grab)
            crossing(grab, LeaveNotify, NotifyNonlinear);
        if (to == grab)
            crossing(grab, EnterNotify, NotifyNonlinear);
        return;
    }
    if (is_in(to, from)) {
        crossing(from, LeaveNotify, NotifyInferior);
        enter_down(from, to, NotifyVirtual);
        crossing(to, EnterNotify, NotifyAncestor);
    } else if (is_in(from, to)) {
        crossing(from, LeaveNotify, NotifyAncestor);
        for (Win *w = from->parent; w != to; w = w->parent)
            crossing(w, LeaveNotify, NotifyVirtual);
        crossing(to, EnterNotify, NotifyInferior);
    } else {
        for (both = from; !is_in(to, both);)
            both = both->parent;
        crossing(from, LeaveNotify, NotifyNonlinear);
        for (Win *w = from->parent; w != both; w = w->parent)
            crossing(w, LeaveNotify, NotifyNonlinearVirtual);
        enter_down(both, to, NotifyNonlinearVirtual);
        crossing(to, EnterNotify, NotifyNonlinear);
    }
    show_cursor();
}

/* To the first window from here upwards that wants it. */
static Win *mouse_event(int type, int detail, long mask)
{
    XEvent e = { 0 };
    Win *w = pointer_in ? pointer_in : root, *child = NULL;
    int x, y;

    if (grab && !(grab_owner && !grab_button))
        w = NULL;
    for (; w; child = w, w = w->parent) {
        if (w->mask & mask)
            break;
        if (w->dont & mask) {
            w = NULL;
            break;
        }
    }
    if (!w && grab && (grab_button || (grab_mask & mask)))
        w = grab, child = NULL;
    if (!w)
        return NULL;
    place(w, &x, &y);
    e.xbutton.type = type;
    e.xbutton.window = w->id;
    e.xbutton.root = root->id;
    e.xbutton.subwindow = child ? child->id : None;
    e.xbutton.time = now();
    e.xbutton.x = mouse_x - x, e.xbutton.y = mouse_y - y;
    e.xbutton.x_root = mouse_x, e.xbutton.y_root = mouse_y;
    e.xbutton.state = mouse_state;
    if (type == MotionNotify)
        e.xmotion.is_hint = NotifyNormal, e.xmotion.same_screen = True;
    else
        e.xbutton.button = detail, e.xbutton.same_screen = True;
    if (type == MotionNotify && !(w->mask & mask) && grab_button)
        return w;
    REQUEST;
    enqueue(&e);
    return w;
}

/* 1: at the right edge, 2: at the bottom, 3: at the corner of a window that can be resized. */
static int edges_at(int x, int y, Win **frame)
{
    for (Win *f = root->last; f; f = f->prev) {
        int right = f->x + f->w - x, bottom = f->y + f->h - y;
        XSizeHints *h;
        if (!f->mapped || x < f->x || y < f->y || right < -3 || bottom < -3)
            continue;
        if (!f->client)
            return 0;
        *frame = f;
        h = hints_of(f->client);
        if (f->full || f->zoomed || (h && (h->flags & PMaxSize) && h->max_width == h->min_width && h->max_height == h->min_height))
            return 0;
        if (right <= 12 && bottom <= 12)
            return 3;
        /* Alone, it has no edges that can be seen. */
        if (managed() < 2)
            return 0;
        return right <= 2 ? 1 : bottom <= 2 ? 2 : 0;
    }
    return 0;
}

static void drag(void)
{
    Win *f = dragged, *c = f->client;
    XSizeHints *h = hints_of(c);
    int w = drag_w, t = drag_h;

    if (!drag_edges) {
        set_place(f, MAX_(shown.x1 + 40 - f->w, MIN_(shown.x2 - 40, mouse_x - drag_x)), MAX_(shown.y1, MIN_(shown.y2 - FRAME_TITLE, mouse_y - drag_y)), f->w, f->h);
        f->placed = True;
        return;
    }
    if (drag_edges & 1)
        w += mouse_x - drag_x;
    if (drag_edges & 2)
        t += mouse_y - drag_y;
    w = MAX_(w, 40), t = MAX_(t, 20);
    if (h && (h->flags & PMinSize))
        w = MAX_(w, h->min_width), t = MAX_(t, h->min_height);
    if (h && (h->flags & PMaxSize) && h->max_width > 0 && h->max_height > 0)
        w = MIN_(w, h->max_width), t = MIN_(t, h->max_height);
    if (h && (h->flags & PResizeInc) && (h->flags & PBaseSize)) {
        w = h->base_width + (w - h->base_width) / MAX_(1, h->width_inc) * MAX_(1, h->width_inc);
        t = h->base_height + (t - h->base_height) / MAX_(1, h->height_inc) * MAX_(1, h->height_inc);
    }
    w = MIN_(w, root->w), t = MIN_(t, root->h);
    if (w != c->w || t != c->h) {
        REQUEST;
        frame_place(f, f->x, f->y, w, t);
    }
}

/* x and y are those of the picture. */
void x11_mouse(int x, int y, int state)
{
    Win *f;

    x += shown.x1, y += shown.y1;
    mouse_state = (mouse_state & ~0xff) | state;
    if (x == mouse_x && y == mouse_y)
        return;
    mouse_x = x, mouse_y = y;
    if (dragged) {
        drag();
        return;
    }
    drag_edges = grab ? 0 : edges_at(x, y, &f);
    cross();
    show_cursor();
    mouse_event(MotionNotify, 0, PointerMotionMask | (mouse_state & 0x1f00 ? ButtonMotionMask | (mouse_state & 0x1f00) : 0));
}

void x11_button(int button, Bool down)
{
    int bit = Button1Mask << (button - 1);
    Win *w, *f = NULL;

    if (!down) {
        mouse_event(ButtonRelease, button, ButtonReleaseMask);
        mouse_state &= ~bit;
        dragged = NULL;
        if (grab_button && !(mouse_state & 0x1f00)) {
            grab = NULL, grab_button = False;
            pointer_in = pointer_in ? pointer_in : root;
            cross();
            show_cursor();
        }
        return;
    }
    if (!grab && button == 1 && (drag_edges = edges_at(mouse_x, mouse_y, &f))) {
        dragged = f;
        drag_x = mouse_x, drag_y = mouse_y, drag_w = f->client->w, drag_h = f->client->h;
        raise_frame(f);
        mouse_state |= bit;
        return;
    }
    cross();
    f = pointer_in && pointer_in != root ? top_of(pointer_in) : NULL;
    if (f && f->client && button <= 3 && !(grab && !grab_button)) {
        if (root->last != f)
            raise_frame(f);
        if (!focus || top_of(focus) != f)
            focus_on(f->client);
        if (pointer_in == f && button == 1) {
            if (mouse_x >= f->x + f->w - FRAME_TITLE)
                close_window(f->client);
            else
                dragged = f, drag_edges = 0, drag_x = mouse_x - f->x, drag_y = mouse_y - f->y;
            mouse_state |= bit;
            return;
        }
    }
    if (!f) {
        /* Nothing else could bring it back. */
        for (Win *i = root->first; i; i = i->next)
            if (i->iconic && i->client) {
                XMapWindow(&display, i->client->id);
                break;
            }
    }
    w = mouse_event(ButtonPress, button, ButtonPressMask);
    mouse_state |= bit;
    if (!grab && w)
        grab = w, grab_button = True, grab_owner = False, grab_mask = w->mask, grab_cursor = None;
}

/* The innermost window under the mouse. */
Window x11_under(void) { return pointer_in ? pointer_in->id : None; }

void x11_outside(void)
{
    if (!dragged && !grab)
        x11_mouse(-10000, -10000, mouse_state & 0xff);
}

void x11_close(void)
{
    /* The page asks to end the program: its first window, unless another one has to be answered first. */
    Win *first = NULL, *held = grab && !grab_button ? top_of(grab) : NULL;

    for (Win *w = root->first; w; w = w->next)
        if (w->mapped && w->client && (!first || w->client->id < first->client->id))
            first = w;
    if (held && held->client)
        first = held;
    if (first)
        close_window(first->client);
}

/* For the next program. */
void x11_reset(void)
{
    queue.n = 0;
    display.p.qlen = 0;
    memset(selections, 0, sizeof selections);
    memset(keymap, 0, sizeof keymap);
    fill_keymap();
    grab = key_grab = dragged = NULL;
    grab_button = False;
    mouse_x = mouse_y = -10000, mouse_state = 0;
    memset(&shown, 0, sizeof shown);
    told[0] = 0;
    show_cursor();
}

int XGrabPointer(Display *dpy, Window id, Bool owner, unsigned mask, int a, int b, Window in, Cursor c, Time t)
{
    Win *w = window_of(id);

    REQUEST;
    if (!w || !viewable(w))
        return GrabNotViewable;
    grab = w, grab_owner = owner, grab_mask = mask, grab_button = False, grab_cursor = c;
    show_cursor();
    return GrabSuccess;
}

int XUngrabPointer(Display *dpy, Time t)
{
    REQUEST;
    grab = NULL, grab_button = False;
    cross();
    show_cursor();
    return 1;
}

int XGrabKeyboard(Display *dpy, Window id, Bool owner, int a, int b, Time t)
{
    REQUEST;
    key_grab = window_of(id);
    return key_grab ? GrabSuccess : GrabNotViewable;
}

int XUngrabKeyboard(Display *dpy, Time t)
{
    REQUEST;
    key_grab = NULL;
    return 1;
}

Bool XQueryPointer(Display *dpy, Window id, Window *r, Window *child, int *rx, int *ry, int *x, int *y, unsigned *state)
{
    Win *w = window_of(id), *c = pointer_in;

    *r = root->id, *rx = mouse_x, *ry = mouse_y, *state = mouse_state;
    place(w, x, y);
    *x = mouse_x - *x, *y = mouse_y - *y;
    while (c && c->parent != w)
        c = c->parent;
    *child = c ? c->id : None;
    return True;
}

int XWarpPointer(Display *dpy, Window from, Window to, int sx, int sy, unsigned sw, unsigned sh, int x, int y)
{
    int wx, wy;

    place(window_of(to), &wx, &wy);
    x11_mouse(wx + x - shown.x1, wy + y - shown.y1, mouse_state & 0xff);
    return 1;
}

Cursor XCreateGlyphCursor(Display *dpy, Font a, Font b, unsigned shape, unsigned mask, XColor const *f, XColor const *g)
{
    return number(CURSOR, (void *) (intptr_t) (shape + 1000));
}

/* Made from pixels: the only one that Tk itself has is "none". */
Cursor XCreatePixmapCursor(Display *dpy, Pixmap p, Pixmap mask, XColor *f, XColor *b, unsigned x, unsigned y)
{
    Surface *s = pixmap_of(mask ? mask : p);
    Bool any = False;

    for (int i = 0; s && i < s->w * s->h; i++)
        any |= s->px[i];
    return number(CURSOR, (void *) (intptr_t) (any ? 0 : -1));
}

int XFreeCursor(Display *dpy, Cursor c)
{
    if ((c & 0x1ffff) < (XID) n_slots && slots[c & 0x1ffff].kind == CURSOR)
        forget(c);
    return 1;
}

int XDefineCursor(Display *dpy, Window id, Cursor c)
{
    Win *w = window_of(id);

    if (w) {
        w->cursor = c;
        show_cursor();
    }
    return 1;
}

/* ---- the picture ---- */

static const char TITLE_FONT[] = "sans-serif|13|1|0";
#define TITLE_ON 0xe3e6eb
#define TITLE_OFF 0xf1f2f4
#define EDGE 0xa9adb5
#define DESK 0x5d7b8f

static void draw_frame(Win *f)
{
    Surface *s = &f->surface;
    Bool on = focus && top_of(focus) == f;
    Prop *p = prop_of(f->client, A_name);
    uint32_t color = on ? 0x202226 : 0x85888e;
    Glyphs g;

    for (int y = 0; y < s->h; y++)
        for (int x = 0; x < s->w; x++) {
            Bool edge = !x || !y || x == s->w - 1 || y == s->h - 1 || y == FRAME_TITLE - 1;
            if (y < FRAME_TITLE || edge)
                s->px[y * s->w + x] = edge ? EDGE : on ? TITLE_ON : TITLE_OFF;
            else
                x = MAX_(x, s->w - 2);
        }
    if (p && p->n && host_text(TITLE_FONT, (char *) p->data, p->n, 0, &g))
        put_glyphs(s, 9, 18, &g, color, s->w - FRAME_TITLE - 4);
    for (int i = 0; i < 9; i++)
        for (int k = 0; k < 2; k++) {
            int x = s->w - 18 + i, y = 9 + i;
            if (x > 0 && x < s->w - 1)
                s->px[y * s->w + MIN_(s->w - 2, x + (i < 8 ? k : 0))] = color;
            x = s->w - 10 - i;
            if (x > 0 && x < s->w - 1)
                s->px[y * s->w + MIN_(s->w - 2, x + (i ? k : 0))] = color;
        }
}

static void include(Box *b, int x, int y, int w, int h)
{
    if (b->x1 >= b->x2)
        *b = (Box){ x, y, x + w, y + h };
    else
        *b = (Box){ MIN_(b->x1, x), MIN_(b->y1, y), MAX_(b->x2, x + w), MAX_(b->y2, y + h) };
}

/* RGBA of everything that is shown; NULL if there are no windows. */
uint8_t *x11_picture(int *width, int *height)
{
    static uint8_t *px;
    static int size;
    Box b = { 0 };
    int n;

    settle_all();
    dirty = False;
    n = managed();
    for (Win *f = root->first; f; f = f->next) {
        if (!f->mapped || !f->client)
            continue;
        if (n == 1)
            include(&b, f->x + FRAME_EDGE, f->y + FRAME_TITLE, f->client->w, f->client->h);
        else
            include(&b, f->x, f->y, f->w, f->h);
    }
    if (n > 1)
        /* Some space to move them. */
        b = (Box){ b.x1 - 12, b.y1 - 12, b.x2 + 12, b.y2 + 12 };
    for (Win *w = root->first; w; w = w->next)
        if (w->mapped && !w->client && !w->input_only && w->w > 1 && w->h > 1)
            include(&b, w->x, w->y, w->w, w->h);
    if (b.x1 >= b.x2)
        return NULL;
    /* It does not shrink while something is moved in it. */
    if (dragged && !drag_edges)
        include(&b, shown.x1, shown.y1, shown.x2 - shown.x1, shown.y2 - shown.y1);
    shown = b;
    *width = b.x2 - b.x1, *height = b.y2 - b.y1;
    if (*width * *height > size)
        px = realloc(px, 4 * (size = *width * *height));
    for (int i = 0; i < *width * *height; i++)
        ((uint32_t *) px)[i] = 0xff000000 | (DESK & 0xff) << 16 | (DESK & 0xff00) | DESK >> 16;
    for (Win *w = root->first; w; w = w->next) {
        Surface *s = &w->surface;
        int top = 0, left = 0, right = s->w, bottom = s->h;
        if (!w->mapped || w->input_only || !s->px)
            continue;
        if (n == 1 && w->client)
            left = FRAME_EDGE, top = FRAME_TITLE, right -= FRAME_EDGE, bottom -= FRAME_EDGE;
        for (int y = MAX_(top, b.y1 - w->y); y < MIN_(bottom, b.y2 - w->y); y++) {
            uint32_t *to = (uint32_t *) px + (w->y + y - b.y1) * *width + w->x - b.x1, *from = s->px + y * s->w;
            for (int x = MAX_(left, b.x1 - w->x), end = MIN_(right, b.x2 - w->x); x < end; x++) {
                uint32_t c = from[x];
                to[x] = 0xff000000 | (c & 0xff) << 16 | (c & 0xff00) | (c >> 16 & 0xff);
            }
        }
    }
    {
        Win *f = root->last;
        Prop *p;
        while (f && !(f->mapped && f->client))
            f = f->prev;
        /* The first one stands for the program. */
        for (Win *w = f; w; w = w->prev)
            if (w->mapped && w->client && w->client->id < f->client->id)
                f = w;
        p = f ? prop_of(f->client, A_name) : NULL;
        if (p && strncmp(told, (char *) p->data, sizeof told - 1)) {
            strncpy(told, (char *) p->data, sizeof told - 1);
            host_title(told);
        }
    }
    return px;
}

/* ---- names and properties ---- */

static char **atoms;
static int n_atoms;

Atom XInternAtom(Display *dpy, const char *name, Bool only)
{
    for (int i = 1; i < n_atoms; i++)
        if (!strcmp(atoms[i], name))
            return i;
    if (only)
        return None;
    if (n_atoms % 64 == 0)
        atoms = realloc(atoms, (n_atoms + 64) * sizeof(char *));
    atoms[n_atoms] = strdup(name);
    return n_atoms++;
}

char *XGetAtomName(Display *dpy, Atom a) { return a > 0 && a < (Atom) n_atoms ? strdup(atoms[a]) : NULL; }

/* In a property, 32 bits are a long. */
#define UNIT(format) ((format) == 32 ? (int) sizeof(long) : (format) / 8)

int XChangeProperty(Display *dpy, Window id, Atom name, Atom type, int format, int mode, const unsigned char *data, int n)
{
    Win *w = window_of(id);
    Prop *p;
    XEvent e = { 0 };
    int unit = UNIT(format);

    REQUEST;
    if (!w)
        return 0;
    p = prop_of(w, name);
    if (!p) {
        p = calloc(1, sizeof *p);
        p->name = name, p->next = w->props, w->props = p;
    }
    if (mode == PropModeReplace || !p->data)
        p->n = 0;
    p->type = type, p->format = format;
    p->data = realloc(p->data, (p->n + n) * unit + 1);
    if (mode == PropModePrepend)
        memmove(p->data + n * unit, p->data, p->n * unit);
    memcpy(p->data + (mode == PropModeAppend ? p->n * unit : 0), data, n * unit);
    p->n += n;
    p->data[p->n * unit] = 0;
    if (name == A_name && w->parent && w->parent->client == w && w->parent->mapped)
        region_add(&w->parent->damage, (Box){ 0, 0, w->parent->w, FRAME_TITLE }), dirty = unseen = True;
    e.xproperty.type = PropertyNotify, e.xproperty.atom = name, e.xproperty.time = now(), e.xproperty.state = PropertyNewValue;
    send(w, PropertyChangeMask, &e);
    return 1;
}

int XDeleteProperty(Display *dpy, Window id, Atom name)
{
    Win *w = window_of(id);
    XEvent e = { 0 };

    REQUEST;
    if (!w)
        return 0;
    for (Prop **p = &w->props; *p; p = &(*p)->next)
        if ((*p)->name == name) {
            Prop *gone = *p;
            *p = gone->next;
            free(gone->data);
            free(gone);
            e.xproperty.type = PropertyNotify, e.xproperty.atom = name, e.xproperty.time = now(), e.xproperty.state = PropertyDelete;
            send(w, PropertyChangeMask, &e);
            break;
        }
    return 1;
}

int XGetWindowProperty(Display *dpy, Window id, Atom name, long offset, long length, Bool gone, Atom type, Atom *actual, int *format, unsigned long *n, unsigned long *after, unsigned char **data)
{
    Win *w = window_of(id);
    Prop *p = w ? prop_of(w, name) : NULL;
    long from, count, unit;

    REQUEST;
    *actual = None, *format = 0, *n = *after = 0, *data = NULL;
    if (!p)
        return w ? Success : BadWindow;
    *actual = p->type, *format = p->format;
    unit = UNIT(p->format);
    if (type != AnyPropertyType && type != p->type) {
        *after = p->n * p->format / 8;
        return Success;
    }
    from = offset * 32 / p->format;
    count = MAX_(0, MIN_((long) p->n - from, length > (1 << 24) ? 1 << 26 : length * 32 / p->format));
    *n = count, *after = (p->n - from - count) * p->format / 8;
    *data = calloc(1, count * unit + 1);
    memcpy(*data, p->data + from * unit, count * unit);
    if (gone && !*after)
        XDeleteProperty(dpy, id, name);
    return Success;
}

int XSetSelectionOwner(Display *dpy, Atom name, Window id, Time t)
{
    int i = 0;
    Win *old;

    REQUEST;
    while (i < 15 && selections[i].name && selections[i].name != name)
        i++;
    old = selections[i].name ? window_of(selections[i].owner) : NULL;
    if (old && old->id != id) {
        XEvent e = { 0 };
        e.xselectionclear.type = SelectionClear, e.xselectionclear.window = old->id, e.xselectionclear.selection = name, e.xselectionclear.time = now();
        enqueue(&e);
    }
    selections[i].name = name, selections[i].owner = id;
    return 1;
}

Window XGetSelectionOwner(Display *dpy, Atom name)
{
    for (int i = 0; i < 16; i++)
        if (selections[i].name == name && window_of(selections[i].owner))
            return selections[i].owner;
    return None;
}

int XConvertSelection(Display *dpy, Atom name, Atom target, Atom prop, Window to, Time t)
{
    Window owner = XGetSelectionOwner(dpy, name);
    XEvent e = { 0 };

    REQUEST;
    if (owner) {
        e.xselectionrequest.type = SelectionRequest;
        e.xselectionrequest.owner = owner, e.xselectionrequest.requestor = to;
        e.xselectionrequest.selection = name, e.xselectionrequest.target = target;
        e.xselectionrequest.property = prop, e.xselectionrequest.time = t;
    } else {
        e.xselection.type = SelectionNotify;
        e.xselection.requestor = to, e.xselection.selection = name, e.xselection.target = target, e.xselection.time = t;
    }
    enqueue(&e);
    return 1;
}

/* ---- questions ---- */

Status XGetGeometry(Display *dpy, Drawable d, Window *r, int *x, int *y, unsigned *w, unsigned *h, unsigned *bw, unsigned *depth)
{
    Win *win = window_of(d);
    Surface *s = pixmap_of(d);

    if (!win && !s)
        return 0;
    *r = root->id, *bw = 0;
    if (win)
        *x = win->x, *y = win->y, *w = win->w, *h = win->h, *depth = 24;
    else
        *x = *y = 0, *w = s->w, *h = s->h, *depth = s->depth;
    return 1;
}

Status XGetWindowAttributes(Display *dpy, Window id, XWindowAttributes *a)
{
    Win *w = window_of(id);

    memset(a, 0, sizeof *a);
    if (!w)
        return 0;
    a->x = w->x, a->y = w->y, a->width = w->w, a->height = w->h, a->depth = 24, a->visual = &visual, a->root = root->id;
    a->class = w->input_only ? InputOnly : InputOutput;
    a->colormap = 1, a->map_installed = True;
    a->map_state = !w->mapped ? IsUnmapped : viewable(w) ? IsViewable : IsUnviewable;
    a->all_event_masks = a->your_event_mask = w->mask;
    a->override_redirect = w->override, a->screen = &screen;
    return 1;
}

Status XQueryTree(Display *dpy, Window id, Window *r, Window *parent, Window **children, unsigned *n)
{
    Win *w = window_of(id);
    int i = 0;

    *children = NULL, *n = 0;
    if (!w)
        return 0;
    *r = root->id, *parent = w->parent ? w->parent->id : None;
    for (Win *c = w->first; c; c = c->next)
        i++;
    *n = i;
    if (i) {
        *children = malloc(i * sizeof(Window));
        i = 0;
        for (Win *c = w->first; c; c = c->next)
            (*children)[i++] = c->id;
    }
    return 1;
}

Bool XTranslateCoordinates(Display *dpy, Window from, Window to, int sx, int sy, int *x, int *y, Window *child)
{
    Win *a = window_of(from), *b = window_of(to);
    int ax, ay, bx, by;

    *child = None;
    if (!a || !b)
        return False;
    place(a, &ax, &ay);
    place(b, &bx, &by);
    *x = sx + ax - bx, *y = sy + ay - by;
    for (Win *c = b->last; c; c = c->prev)
        if (c->mapped && *x >= c->x && *y >= c->y && *x < c->x + c->w && *y < c->y + c->h) {
            *child = c->id;
            break;
        }
    return True;
}

/* ---- how to draw ---- */

GC XCreateGC(Display *dpy, Drawable d, unsigned long mask, XGCValues *v)
{
    GC gc = calloc(1, sizeof *gc);

    gc->v.function = GXcopy;
    gc->v.background = 1;
    gc->v.graphics_exposures = True;
    gc->v.arc_mode = ArcPieSlice;
    gc->v.cap_style = CapButt;
    gc->gid = 1;
    gc->n_dashes = 1, gc->dashes[0] = 4;
    XChangeGC(dpy, gc, mask, v);
    return gc;
}

int XChangeGC(Display *dpy, GC gc, unsigned long mask, XGCValues *v)
{
#define SET(bit, field)       \
    if (mask & (bit))         \
        gc->v.field = v->field;
    SET(GCFunction, function)
    SET(GCForeground, foreground)
    SET(GCBackground, background)
    SET(GCLineWidth, line_width)
    SET(GCLineStyle, line_style)
    SET(GCCapStyle, cap_style)
    SET(GCJoinStyle, join_style)
    SET(GCFillStyle, fill_style)
    SET(GCFillRule, fill_rule)
    SET(GCTile, tile)
    SET(GCStipple, stipple)
    SET(GCTileStipXOrigin, ts_x_origin)
    SET(GCTileStipYOrigin, ts_y_origin)
    SET(GCFont, font)
    SET(GCSubwindowMode, subwindow_mode)
    SET(GCGraphicsExposures, graphics_exposures)
    SET(GCClipXOrigin, clip_x_origin)
    SET(GCClipYOrigin, clip_y_origin)
    SET(GCDashOffset, dash_offset)
    SET(GCArcMode, arc_mode)
    if (mask & GCClipMask)
        XSetClipMask(dpy, gc, v->clip_mask);
    if (mask & GCDashList && v->dashes)
        gc->n_dashes = 1, gc->dashes[0] = v->dashes;
    return 1;
}

int XCopyGC(Display *dpy, GC from, unsigned long mask, GC to)
{
    XChangeGC(dpy, to, mask, &from->v);
    if (mask & GCDashList)
        to->n_dashes = from->n_dashes, memcpy(to->dashes, from->dashes, sizeof to->dashes);
    return 1;
}

int XFreeGC(Display *dpy, GC gc)
{
    region_clear(&gc->clip);
    free(gc);
    return 1;
}

int XSetForeground(Display *d, GC gc, unsigned long c) { return gc->v.foreground = c, 1; }
int XSetBackground(Display *d, GC gc, unsigned long c) { return gc->v.background = c, 1; }
int XSetFont(Display *d, GC gc, Font f) { return gc->v.font = f, 1; }
int XSetFunction(Display *d, GC gc, int f) { return gc->v.function = f, 1; }
int XSetTSOrigin(Display *d, GC gc, int x, int y) { return gc->v.ts_x_origin = x, gc->v.ts_y_origin = y, 1; }
int XSetClipOrigin(Display *d, GC gc, int x, int y) { return gc->v.clip_x_origin = x, gc->v.clip_y_origin = y, 1; }

int XSetClipMask(Display *d, GC gc, Pixmap p)
{
    gc->v.clip_mask = p;
    gc->clipped = False;
    return 1;
}

int XSetRegion(Display *d, GC gc, Region r)
{
    gc->v.clip_mask = None;
    gc->clipped = True;
    region_copy(&gc->clip, r);
    return 1;
}

int XSetClipRectangles(Display *d, GC gc, int x, int y, XRectangle *r, int n, int order)
{
    gc->v.clip_mask = None;
    gc->clipped = True;
    gc->clip.n = 0;
    XSetClipOrigin(d, gc, x, y);
    for (; n--; r++)
        region_add(&gc->clip, (Box){ r->x, r->y, r->x + r->width, r->y + r->height });
    return 1;
}

int XSetDashes(Display *d, GC gc, int offset, const char *list, int n)
{
    gc->v.dash_offset = offset;
    gc->n_dashes = 0;
    /* An odd number of them is as if they were there twice. */
    for (int turn = 0; turn < 1 + n % 2; turn++)
        for (int i = 0; i < n && gc->n_dashes < 32; i++)
            gc->dashes[gc->n_dashes++] = MAX_(1, (unsigned char) list[i]);
    return 1;
}

/* ---- colors ---- */

Status XAllocColor(Display *d, Colormap m, XColor *c)
{
    c->pixel = (c->red >> 8) << 16 | (c->green >> 8) << 8 | c->blue >> 8;
    c->red = (c->red >> 8) * 257, c->green = (c->green >> 8) * 257, c->blue = (c->blue >> 8) * 257;
    c->flags = DoRed | DoGreen | DoBlue;
    return 1;
}

Status XAllocNamedColor(Display *d, Colormap m, const char *name, XColor *c, XColor *exact)
{
    if (!XParseColor(d, m, name, exact))
        return 0;
    XAllocColor(d, m, exact);
    *c = *exact;
    return 1;
}

Status XLookupColor(Display *d, Colormap m, const char *name, XColor *exact, XColor *c)
{
    return XAllocNamedColor(d, m, name, c, exact);
}

int XQueryColors(Display *d, Colormap m, XColor *c, int n)
{
    for (; n--; c++) {
        c->red = (c->pixel >> 16 & 255) * 257, c->green = (c->pixel >> 8 & 255) * 257, c->blue = (c->pixel & 255) * 257;
        c->flags = DoRed | DoGreen | DoBlue;
    }
    return 1;
}

/* ---- the display ---- */

static int no_wire(Display *d) { return 0; }

Display *XOpenDisplay(const char *name)
{
    if (name && *name && strcmp(name, ":0") && strcmp(name, ":0.0"))
        return NULL;
    if (!root) {
        extern int host_size(int);
        XInternAtom(&display, "", False);
        /* These have fixed numbers. */
        while (n_atoms <= XA_LAST_PREDEFINED) {
            static const char *const names[] = { "", "PRIMARY", "SECONDARY", "ARC", "ATOM", "BITMAP", "CARDINAL", "COLORMAP", "CURSOR", "CUT_BUFFER0", "CUT_BUFFER1", "CUT_BUFFER2", "CUT_BUFFER3", "CUT_BUFFER4", "CUT_BUFFER5", "CUT_BUFFER6", "CUT_BUFFER7", "DRAWABLE", "FONT", "INTEGER", "PIXMAP", "POINT", "RECTANGLE", "RESOURCE_MANAGER", "RGB_COLOR_MAP", "RGB_BEST_MAP", "RGB_BLUE_MAP", "RGB_DEFAULT_MAP", "RGB_GRAY_MAP", "RGB_GREEN_MAP", "RGB_RED_MAP", "STRING", "VISUALID", "WINDOW", "WM_COMMAND", "WM_HINTS", "WM_CLIENT_MACHINE", "WM_ICON_NAME", "WM_ICON_SIZE", "WM_NAME", "WM_NORMAL_HINTS", "WM_SIZE_HINTS", "WM_ZOOM_HINTS", "MIN_SPACE", "NORM_SPACE", "MAX_SPACE", "END_SPACE", "SUPERSCRIPT_X", "SUPERSCRIPT_Y", "SUBSCRIPT_X", "SUBSCRIPT_Y", "UNDERLINE_POSITION", "UNDERLINE_THICKNESS", "STRIKEOUT_ASCENT", "STRIKEOUT_DESCENT", "ITALIC_ANGLE", "X_HEIGHT", "QUAD_WIDTH", "WEIGHT", "POINT_SIZE", "RESOLUTION", "COPYRIGHT", "NOTICE", "FONT_NAME", "FAMILY_NAME", "FULL_NAME", "CAP_HEIGHT", "WM_CLASS", "WM_TRANSIENT_FOR" };
            XInternAtom(&display, names[n_atoms], False);
        }
        A_state = XInternAtom(&display, "WM_STATE", False);
        A_net_state = XInternAtom(&display, "_NET_WM_STATE", False);
        A_protocols = XInternAtom(&display, "WM_PROTOCOLS", False);
        A_delete = XInternAtom(&display, "WM_DELETE_WINDOW", False);
        A_above = XInternAtom(&display, "_NET_WM_STATE_ABOVE", False);
        A_full = XInternAtom(&display, "_NET_WM_STATE_FULLSCREEN", False);
        A_zoom_h = XInternAtom(&display, "_NET_WM_STATE_MAXIMIZED_HORZ", False);
        A_zoom_v = XInternAtom(&display, "_NET_WM_STATE_MAXIMIZED_VERT", False);
        A_name = XInternAtom(&display, "_NET_WM_NAME", False);
        root = calloc(1, sizeof(Win));
        root->id = number(WINDOW, root);
        root->mapped = True;
        root->w = host_size(0), root->h = host_size(1);
        screen = (Screen){ .display = &display, .root = root->id, .width = root->w, .height = root->h, .mwidth = root->w * 25.4 / 96 + 0.5, .mheight = root->h * 25.4 / 96 + 0.5, .ndepths = 2, .depths = depths, .root_depth = 24, .root_visual = &visual, .cmap = 1, .white_pixel = 0xffffff, .black_pixel = 0, .max_maps = 1, .min_maps = 1 };
        screen.default_gc = XCreateGC(&display, root->id, 0, NULL);
        display.p.nscreens = 1, display.p.screens = &screen, display.p.display_name = ":0", display.p.fd = 100;
        display.p.vendor = "Brownie", display.p.proto_major_version = 11, display.p.release = 1;
        display.p.byte_order = display.p.bitmap_bit_order = LSBFirst, display.p.bitmap_unit = display.p.bitmap_pad = 32;
        display.p.min_keycode = 8, display.p.max_keycode = 255, display.p.max_request_size = 65535;
        display.p.request = 1;
        fill_keymap();
    }
    return &display;
}

/* What Tk leaves behind if a program ends without closing its windows is its own; this only forgets. */
int XCloseDisplay(Display *d)
{
    queue.n = 0;
    display.p.qlen = 0;
    return 0;
}

VisualID XVisualIDFromVisual(Visual *v) { return v->visualid; }
Window XRootWindow(Display *d, int s) { return root->id; }

XVisualInfo *XGetVisualInfo(Display *d, long mask, XVisualInfo *want, int *n)
{
    XVisualInfo *v;

    *n = 0;
    if (((mask & VisualDepthMask) && want->depth != 24) || ((mask & VisualClassMask) && want->class != TrueColor) || ((mask & VisualIDMask) && want->visualid != visual.visualid))
        return NULL;
    v = calloc(1, sizeof *v);
    *v = (XVisualInfo){ .visual = &visual, .visualid = visual.visualid, .depth = 24, .class = TrueColor, .red_mask = 0xff0000, .green_mask = 0xff00, .blue_mask = 0xff, .colormap_size = 256, .bits_per_rgb = 8 };
    *n = 1;
    return v;
}

int XFree(void *p)
{
    free(p);
    return 1;
}

int XEventsQueued(Display *d, int mode) { return queue.n; }
int XFlush(Display *d)
{
    settle_all();
    return 1;
}
int XSync(Display *d, Bool discard) { return XFlush(d); }
int XNoOp(Display *d) { return REQUEST, 1; }

int XSelectInput(Display *d, Window id, long mask)
{
    XSetWindowAttributes a = { .event_mask = mask };
    return XChangeWindowAttributes(d, id, CWEventMask, &a);
}

int XSetWindowBackground(Display *d, Window id, unsigned long c)
{
    XSetWindowAttributes a = { .background_pixel = c };
    return XChangeWindowAttributes(d, id, CWBackPixel, &a);
}

int XSetWindowBackgroundPixmap(Display *d, Window id, Pixmap p)
{
    XSetWindowAttributes a = { .background_pixmap = p };
    return XChangeWindowAttributes(d, id, CWBackPixmap, &a);
}

/* ---- hints ---- */

XSizeHints *XAllocSizeHints(void) { return calloc(1, sizeof(XSizeHints)); }
XClassHint *XAllocClassHint(void) { return calloc(1, sizeof(XClassHint)); }
XWMHints *XAllocWMHints(void) { return calloc(1, sizeof(XWMHints)); }

void XSetWMNormalHints(Display *d, Window w, XSizeHints *h)
{
    XChangeProperty(d, w, XA_WM_NORMAL_HINTS, XA_WM_SIZE_HINTS, 8, PropModeReplace, (unsigned char *) h, sizeof *h);
}

int XSetTransientForHint(Display *d, Window w, Window of)
{
    return XChangeProperty(d, w, XA_WM_TRANSIENT_FOR, XA_WINDOW, 32, PropModeReplace, (unsigned char *) &of, 1);
}

int XStoreName(Display *d, Window w, const char *name)
{
    return XChangeProperty(d, w, XA_WM_NAME, XA_STRING, 8, PropModeReplace, (unsigned char *) name, strlen(name));
}

/* ---- input methods: what the browser has written comes this way ---- */

XIM XOpenIM(Display *d, XrmDatabase db, char *a, char *b) { return (XIM) 1; }
Status XCloseIM(XIM im) { return 1; }
char *XSetIMValues(XIM im, ...) { return NULL; }

char *XGetIMValues(XIM im, ...)
{
    va_list a;
    XIMStyles **to, *s = calloc(1, sizeof(XIMStyles) + sizeof(XIMStyle));

    va_start(a, im);
    va_arg(a, char *);
    to = va_arg(a, XIMStyles **);
    va_end(a);
    s->count_styles = 1;
    s->supported_styles = (XIMStyle *) (s + 1);
    s->supported_styles[0] = XIMPreeditNothing | XIMStatusNothing;
    *to = s;
    return NULL;
}

XIC XCreateIC(XIM im, ...) { return (XIC) 1; }
void XDestroyIC(XIC ic) {}
void XSetICFocus(XIC ic) {}
char *XSetICValues(XIC ic, ...) { return NULL; }

char *XGetICValues(XIC ic, ...)
{
    va_list a;
    const char *name;

    va_start(a, ic);
    while ((name = va_arg(a, const char *)))
        *va_arg(a, long *) = 0;
    va_end(a);
    return NULL;
}

XVaNestedList XVaCreateNestedList(int n, ...) { return calloc(1, 4); }
Bool XFilterEvent(XEvent *e, Window w) { return False; }
char *XSetLocaleModifiers(const char *m) { return ""; }
Bool XRegisterIMInstantiateCallback(Display *d, XrmDatabase db, char *a, char *b, XIDProc p, XPointer c) { return True; }
Bool XUnregisterIMInstantiateCallback(Display *d, XrmDatabase db, char *a, char *b, XIDProc p, XPointer c) { return True; }
XFontSet XCreateFontSet(Display *d, const char *name, char ***missing, int *n, char **text) { return *n = 0, *missing = NULL, NULL; }
void XFreeFontSet(Display *d, XFontSet f) {}
void XFreeStringList(char **l) {}

/* ---- what has no meaning here ---- */

int XBell(Display *d, int percent) { return 1; }
Colormap XCreateColormap(Display *d, Window w, Visual *v, int alloc) { return 1; }
int XFreeColormap(Display *d, Colormap m) { return 1; }
int XFreeColors(Display *d, Colormap m, unsigned long *p, int n, unsigned long planes) { return 1; }
int XForceScreenSaver(Display *d, int mode) { return 1; }
int XResetScreenSaver(Display *d) { return 1; }
Status XGetWMColormapWindows(Display *d, Window w, Window **l, int *n) { return 0; }
Status XSetWMColormapWindows(Display *d, Window w, Window *l, int n) { return 1; }
int XGrabServer(Display *d) { return 1; }
int XUngrabServer(Display *d) { return 1; }
XHostAddress *XListHosts(Display *d, int *n, Bool *on) { return *n = 0, *on = True, NULL; }
Font XLoadFont(Display *d, const char *name) { return 1; }
int XRefreshKeyboardMapping(XMappingEvent *e) { return 1; }
int XSetClassHint(Display *d, Window w, XClassHint *h) { return 1; }
int XSetCommand(Display *d, Window w, char **argv, int n) { return 1; }
XErrorHandler XSetErrorHandler(XErrorHandler h) { return NULL; }
int XSetIconName(Display *d, Window w, const char *n) { return 1; }
void XSetWMClientMachine(Display *d, Window w, XTextProperty *p) {}
int XSetWMHints(Display *d, Window w, XWMHints *h) { return 1; }
int XSetWindowBorder(Display *d, Window w, unsigned long c) { return 1; }
int XSetWindowBorderPixmap(Display *d, Window w, Pixmap p) { return 1; }
int XSetWindowBorderWidth(Display *d, Window w, unsigned n) { return 1; }
int XSetWindowColormap(Display *d, Window w, Colormap m) { return 1; }
Status XStringListToTextProperty(char **l, int n, XTextProperty *p) { return 0; }
int (*XSynchronize(Display *d, Bool on))(Display *) { return no_wire; }
