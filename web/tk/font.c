/* Fonts for Tk: the browser's. Takes the place of tkUnixFont.c, and of
 * tkUnixSend.c, since there are no other programs to send anything to. */

#include <math.h>
#include <stdio.h>
#include "tkUnixInt.h"
#include "tkFont.h"
#include "x11.h"

typedef struct {
    TkFont font;
    char name[160]; /* family|size in pixels|bold|italic */
    float widths[256]; /* < 0: not asked for yet */
    Tcl_HashTable more;
} BrowserFont;

void TkpFontPkgInit(TkMainInfo *m)
{
    /* With this answer, ttk chooses fonts that every system has. */
    static const Tcl_Config cfg[] = { { "fontsystem", "xft" }, { 0, 0 } };
    Tcl_RegisterConfig(m->interp, "tk", cfg, "utf-8");
}

static void clean(char *s)
{
    for (; *s; s++)
        if (*s == '|' || *s == '"' || *s == '\\')
            *s = ' ';
}

TkFont *TkpGetFontFromAttributes(TkFont *old, Tk_Window tkwin, const TkFontAttributes *a)
{
    BrowserFont *f = (BrowserFont *) old;
    double size = a->size ? a->size : 10;
    int pixels = (int) (TkFontGetPixels(tkwin, size) + 0.5);
    char family[100];

    if (f)
        Tcl_DeleteHashTable(&f->more);
    else
        f = ckalloc(sizeof *f);
    memset(f->name, 0, sizeof f->name);
    if (!old)
        memset(&f->font, 0, sizeof f->font);
    snprintf(family, sizeof family, "%s", a->family ? a->family : "sans-serif");
    clean(family);
    pixels = MAX_(1, MIN_(pixels, 2000));
    snprintf(f->name, sizeof f->name, "%s|%d|%d|%d", family, pixels, a->weight == TK_FW_BOLD, a->slant == TK_FS_ITALIC);
    for (int i = 0; i < 256; i++)
        f->widths[i] = -1;
    Tcl_InitHashTable(&f->more, TCL_ONE_WORD_KEYS);

    f->font.fid = 1;
    f->font.fa = *a;
    f->font.fa.family = Tk_GetUid(a->family ? a->family : "sans-serif");
    f->font.fa.size = size;
    host_metrics(f->name, &f->font.fm.ascent, &f->font.fm.descent, &f->font.fm.fixed);
    f->font.fm.maxWidth = (int) ceil(host_advance(f->name, 'W'));
    f->font.underlinePos = MAX_(1, f->font.fm.descent / 2);
    f->font.underlineHeight = MAX_(1, pixels / 14);
    return &f->font;
}

TkFont *TkpGetNativeFont(Tk_Window tkwin, const char *name)
{
    TkFontAttributes a;
    TkXLFDAttributes x;

    /* Names as X has them, and nothing else. */
    if (*name != '-' && *name != '*')
        return NULL;
    TkInitFontAttributes(&a);
    if (TkFontParseXLFD(name, &a, &x) != TCL_OK)
        return NULL;
    return TkpGetFontFromAttributes(NULL, tkwin, &a);
}

void TkpDeleteFont(TkFont *f) { Tcl_DeleteHashTable(&((BrowserFont *) f)->more); }

void TkpGetFontFamilies(Tcl_Interp *interp, Tk_Window tkwin)
{
    extern const char *host_families(void);
    Tcl_SetObjResult(interp, Tcl_NewStringObj(host_families(), -1));
}

void TkpGetSubFonts(Tcl_Interp *interp, Tk_Font f)
{
    Tcl_SetObjResult(interp, Tcl_NewStringObj(((TkFont *) f)->fa.family, -1));
}

void TkpGetFontAttrsForChar(Tk_Window tkwin, Tk_Font f, int c, TkFontAttributes *a) { *a = ((TkFont *) f)->fa; }

static double width_of(BrowserFont *f, int c)
{
    Tcl_HashEntry *e;
    int new;
    union {
        ClientData p;
        float w;
    } u;

    if (c < 256) {
        if (f->widths[c] < 0)
            f->widths[c] = host_advance(f->name, c);
        return f->widths[c];
    }
    e = Tcl_CreateHashEntry(&f->more, INT2PTR(c), &new);
    if (new) {
        u.w = host_advance(f->name, c);
        Tcl_SetHashValue(e, u.p);
    }
    u.p = Tcl_GetHashValue(e);
    return u.w;
}

/* Also joins the two halves in which Tcl keeps some of them. */
static int next_char(const char *s, const char *end, int *c)
{
    const unsigned char *p = (const unsigned char *) s;
    int n = 1, left = end - s;

    *c = p[0];
    if (p[0] >= 0xf0 && left >= 4)
        *c = (p[0] & 7) << 18 | (p[1] & 63) << 12 | (p[2] & 63) << 6 | (p[3] & 63), n = 4;
    else if (p[0] >= 0xe0 && left >= 3) {
        *c = (p[0] & 15) << 12 | (p[1] & 63) << 6 | (p[2] & 63), n = 3;
        if ((*c & 0xfc00) == 0xd800 && left >= 6 && p[3] == 0xed) {
            int d = (p[3] & 15) << 12 | (p[4] & 63) << 6 | (p[5] & 63);
            if ((d & 0xfc00) == 0xdc00)
                *c = 0x10000 + ((*c & 0x3ff) << 10) + (d & 0x3ff), n = 6;
        }
    } else if (p[0] >= 0xc0 && left >= 2)
        *c = (p[0] & 31) << 6 | (p[1] & 63), n = 2;
    return n;
}

int Tk_MeasureChars(Tk_Font font, const char *s, int bytes, int max, int flags, int *length)
{
    BrowserFont *f = (BrowserFont *) font;
    const char *end = s + bytes, *p = s, *word = NULL;
    double x = 0, word_x = 0;
    Bool full = False;

    while (p < end) {
        int c, n = next_char(p, end, &c);
        double w = width_of(f, c);
        if (max >= 0 && (int) (x + w + 0.5) > max) {
            full = True;
            if ((flags & TK_PARTIAL_OK) && (int) (x + 0.5) < max) {
                x += w, p += n;
                /* As long as it is not cut at the end of a word. */
                word = NULL, flags &= ~TK_WHOLE_WORDS;
            } else if ((flags & TK_AT_LEAST_ONE) && p == s)
                x += w, p += n, flags &= ~TK_WHOLE_WORDS;
            break;
        }
        if (c == ' ' || c == '\t') {
            /* Up to here it can be cut. */
            word = p + n, word_x = x + w;
        }
        x += w, p += n;
    }
    if (full && (flags & TK_WHOLE_WORDS) && p < end && *p != ' ') {
        if (word)
            p = word, x = word_x;
        else if (!(flags & TK_AT_LEAST_ONE))
            p = s, x = 0;
    }
    *length = (int) (x + 0.5);
    return p - s;
}

int TkpMeasureCharsInContext(Tk_Font font, const char *s, int bytes, int start, int n, int max, int flags, int *length)
{
    return Tk_MeasureChars(font, s + start, n, max, flags, length);
}

void TkDrawAngledChars(Display *dpy, Drawable d, GC gc, Tk_Font font, const char *s, int bytes, double x, double y, double angle)
{
    BrowserFont *f = (BrowserFont *) font;
    char buffer[512], *text = bytes < (int) sizeof buffer ? buffer : ckalloc(bytes + 1), *to = text;
    int width = 0, ascent = f->font.fm.ascent;
    Glyphs g;

    for (const char *p = s, *end = s + bytes; p < end;) {
        int c, n = next_char(p, end, &c);
        if (n == 6) {
            *to++ = 0xf0 | c >> 18, *to++ = 0x80 | (c >> 12 & 63), *to++ = 0x80 | (c >> 6 & 63), *to++ = 0x80 | (c & 63);
        } else if (n == 2 && c == 0)
            *to++ = ' ';
        else
            for (int i = 0; i < n; i++)
                *to++ = p[i];
        p += n;
    }
    if (host_text(f->name, text, to - text, angle, &g))
        draw_glyphs(d, gc, (int) floor(x + 0.5), (int) floor(y + 0.5), &g);
    if (text != buffer)
        ckfree(text);
    if (f->font.fa.underline || f->font.fa.overstrike) {
        Tk_MeasureChars(font, s, bytes, -1, 0, &width);
        for (int i = 0; i < 2; i++) {
            double at = i ? -ascent * 0.32 : f->font.underlinePos, h = f->font.underlineHeight, c = cos(angle * M_PI / 180), n = sin(angle * M_PI / 180);
            if (!(i ? f->font.fa.overstrike : f->font.fa.underline))
                continue;
            if (angle == 0)
                XFillRectangle(dpy, d, gc, x, y + at, width, h);
            else {
                double corner[4][2] = { { 0, at }, { width, at }, { width, at + h }, { 0, at + h } };
                XPoint p[4];
                for (int j = 0; j < 4; j++)
                    p[j].x = x + corner[j][0] * c + corner[j][1] * n + 0.5, p[j].y = y - corner[j][0] * n + corner[j][1] * c + 0.5;
                XFillPolygon(dpy, d, gc, p, 4, Convex, CoordModeOrigin);
            }
        }
    }
}

void Tk_DrawChars(Display *dpy, Drawable d, GC gc, Tk_Font font, const char *s, int bytes, int x, int y)
{
    TkDrawAngledChars(dpy, d, gc, font, s, bytes, x, y, 0);
}

void TkpDrawCharsInContext(Display *dpy, Drawable d, GC gc, Tk_Font font, const char *s, int bytes, int start, int n, int x, int y)
{
    TkDrawAngledChars(dpy, d, gc, font, s + start, n, x, y, 0);
}

void TkpDrawAngledCharsInContext(Display *dpy, Drawable d, GC gc, Tk_Font font, const char *s, int bytes, int start, int n, double x, double y, double angle)
{
    int width;

    Tk_MeasureChars(font, s, start, -1, 0, &width);
    TkDrawAngledChars(dpy, d, gc, font, s + start, n, x + width * cos(angle * M_PI / 180), y - width * sin(angle * M_PI / 180), angle);
}

/* ---- instead of tkUnixSend.c ---- */

const char *Tk_SetAppName(Tk_Window tkwin, const char *name) { return name; }

int Tk_SendObjCmd(ClientData c, Tcl_Interp *interp, int n, Tcl_Obj *const v[])
{
    Tcl_SetObjResult(interp, Tcl_NewStringObj("there are no other applications", -1));
    return TCL_ERROR;
}

int TkGetInterpNames(Tcl_Interp *interp, Tk_Window tkwin) { return TCL_OK; }
void TkSendCleanup(TkDisplay *d) {}
int TkpTestsendCmd(ClientData c, Tcl_Interp *interp, int n, Tcl_Obj *const v[]) { return TCL_ERROR; }
