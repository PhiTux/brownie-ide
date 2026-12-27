/* The window system below Tk: what x11.c, draw.c, font.c and module.c share. */
#pragma once

#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <X11/Xlib.h>
#include <X11/Xatom.h>
#include <X11/Xutil.h>
#include <X11/keysym.h>

#define MIN_(a, b) ((a) < (b) ? (a) : (b))
#define MAX_(a, b) ((a) > (b) ? (a) : (b))

typedef struct {
    int x1, y1, x2, y2;
} Box;

/* Boxes that do not overlap. */
struct _XRegion {
    int n, size;
    Box *box;
};

void region_clear(Region r);
void region_add(Region r, Box b);
void region_cut(Region r, Box b);
void region_keep(Region r, Box b);
void region_copy(Region to, Region from);

/* Pixels as 0x00RRGGBB; 0 or 1 if the depth is 1. */
typedef struct {
    int w, h, depth;
    uint32_t *px;
} Surface;

typedef struct Prop {
    struct Prop *next;
    Atom name, type;
    int format;
    unsigned long n;
    unsigned char *data;
} Prop;

typedef struct Win {
    XID id;
    struct Win *parent, *first, *last, *prev, *next; /* from the lowest to the uppermost */
    int x, y, w, h;
    Bool mapped, input_only, override;
    long mask, dont;
    enum { BG_NONE, BG_PARENT, BG_PIXEL, BG_PIXMAP } bg;
    unsigned long bg_pixel;
    Pixmap bg_pixmap;
    Cursor cursor;
    Prop *props;
    /* Only for those directly on the root window. */
    Surface surface;
    struct _XRegion damage;
    /* What of it can be drawn on; with and without its children. */
    struct _XRegion clip, whole;
    int clip_at, whole_at;
    /* What the window manager adds: a frame around a window. */
    struct Win *client;
    Bool iconic, zoomed, full, above, placed;
    int back_x, back_y, back_w, back_h;
} Win;

struct _XGC {
    XExtData *ext_data;
    GContext gid;
    XGCValues v;
    Bool clipped;
    struct _XRegion clip;
    int n_dashes;
    unsigned char dashes[32];
};

/* Something to draw on. */
typedef struct {
    Surface *s;
    int ox, oy;
    Region clip;
} Target;

struct _XDisplay {
    __typeof__(*(_XPrivDisplay) 0) p;
};

extern Display display;
extern Win *root;
/* Whether the picture has changed. */
extern Bool dirty;
/* Whether it has since it was last recorded. */
extern Bool unseen;
#define FRAME_TITLE 26
#define FRAME_EDGE 1

Surface *pixmap_of(XID id);
Win *window_of(XID id);
Bool target_of(Drawable d, int mode, Target *t);
void surface_size(Surface *s, int w, int h);
void damage(Win *top, Box b);

/* ---- draw.c ---- */

/* Text as the browser draws it. */
typedef struct {
    int x, y, w, h;
    Bool colored;
    const uint8_t *px; /* one byte each, or RGBA */
} Glyphs;

void fill(Target *t, GC gc, int x, int y, int w, int h);
void draw_glyphs(Drawable d, GC gc, int x, int y, const Glyphs *g);
void put_glyphs(Surface *s, int x, int y, const Glyphs *g, uint32_t color, int right);

/* ---- module.c ---- */

/* Lets time pass: < 0 is without end. -1 if the program is to end. */
int host_wait(int ms);
double host_advance(const char *font, int c);
void host_metrics(const char *font, int *ascent, int *descent, int *fixed);
/* Valid until the next call. */
Bool host_text(const char *font, const char *text, int bytes, double angle, Glyphs *g);
void host_cursor(int shape);
void host_title(const char *title);
/* The user has closed a window, which the program is yet to hear. */
void host_closed(void);
