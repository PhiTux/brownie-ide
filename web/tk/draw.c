/* Drawing: lines, shapes, pictures and text on windows and pixmaps.
 *
 * As X does it, but with smooth edges. */

#include <math.h>
#include "x11.h"

#define DISPLAY_REQUEST(d) ((d)->p.request++)

/* ---- pixels ---- */

static inline uint32_t blend(uint32_t from, uint32_t to, unsigned a)
{
    uint32_t rb = from & 0xff00ff, g = from & 0xff00;

    a += a >> 7;
    rb += (((to & 0xff00ff) - rb) * a) >> 8;
    g += (((to & 0xff00) - g) * a) >> 8;
    return (rb & 0xff00ff) | (g & 0xff00);
}

static uint32_t combine(int function, uint32_t src, uint32_t dst)
{
    switch (function) {
    case GXclear: return 0;
    case GXand: return src & dst;
    case GXandReverse: return src & ~dst & 0xffffff;
    case GXandInverted: return ~src & dst;
    case GXnoop: return dst;
    case GXxor: return src ^ dst;
    case GXor: return src | dst;
    case GXnor: return ~(src | dst) & 0xffffff;
    case GXequiv: return ~(src ^ dst) & 0xffffff;
    case GXinvert: return ~dst & 0xffffff;
    case GXorReverse: return (src | ~dst) & 0xffffff;
    case GXcopyInverted: return ~src & 0xffffff;
    case GXorInverted: return (~src | dst) & 0xffffff;
    case GXnand: return ~(src & dst) & 0xffffff;
    case GXset: return 0xffffff;
    default: return src;
    }
}

static inline int wrap(int a, int n)
{
    a %= n;
    return a < 0 ? a + n : a;
}

/* Where nothing but one color is to be written. */
static inline Bool is_plain(GC gc)
{
    return gc->v.fill_style == FillSolid && gc->v.function == GXcopy && gc->v.clip_mask == None;
}

static Bool masked(GC gc, int x, int y)
{
    Surface *m;

    if (gc->v.clip_mask == None || !(m = pixmap_of(gc->v.clip_mask)))
        return True;
    x -= gc->v.clip_x_origin;
    y -= gc->v.clip_y_origin;
    return x >= 0 && y >= 0 && x < m->w && y < m->h && m->px[y * m->w + x];
}

/* x and y are those of the program, at is the pixel. */
static void paint(Target *t, GC gc, int x, int y, uint32_t *at, unsigned cover)
{
    uint32_t src = gc->v.foreground;
    int style = gc->v.fill_style;

    if (!masked(gc, x, y))
        return;
    if (style != FillSolid) {
        Surface *s = pixmap_of(style == FillTiled ? gc->v.tile : gc->v.stipple);
        if (s) {
            uint32_t p = s->px[wrap(y - gc->v.ts_y_origin, s->h) * s->w + wrap(x - gc->v.ts_x_origin, s->w)];
            if (style == FillTiled)
                src = p;
            else if (!p) {
                if (style == FillStippled)
                    return;
                src = gc->v.background;
            }
        }
    }
    if (gc->v.function != GXcopy || t->s->depth == 1) {
        if (cover >= 128)
            *at = combine(gc->v.function, src, *at) & (t->s->depth == 1 ? 1 : 0xffffff);
    } else
        *at = cover == 255 ? src : blend(*at, src, cover);
}

/* Calls code with b as the part of each box of the clip that is in the given one. */
#define EACH_BOX(t, gc, X, Y, W, H, code)                                                                    \
    for (int i_ = 0; i_ < (t)->clip->n; i_++) {                                                              \
        Box b = (t)->clip->box[i_];                                                                          \
        b.x1 = MAX_(b.x1, (X)), b.y1 = MAX_(b.y1, (Y)), b.x2 = MIN_(b.x2, (X) + (W)), b.y2 = MIN_(b.y2, (Y) + (H)); \
        if (b.x1 >= b.x2 || b.y1 >= b.y2)                                                                    \
            continue;                                                                                        \
        if (!(gc)->clipped) {                                                                                \
            code                                                                                             \
        } else {                                                                                             \
            Box all_ = b;                                                                                    \
            for (int j_ = 0; j_ < (gc)->clip.n; j_++) {                                                      \
                Box c_ = (gc)->clip.box[j_];                                                                 \
                int cx_ = (gc)->v.clip_x_origin, cy_ = (gc)->v.clip_y_origin;                                \
                b = all_;                                                                                    \
                b.x1 = MAX_(b.x1, c_.x1 + cx_), b.y1 = MAX_(b.y1, c_.y1 + cy_);                              \
                b.x2 = MIN_(b.x2, c_.x2 + cx_), b.y2 = MIN_(b.y2, c_.y2 + cy_);                              \
                if (b.x1 >= b.x2 || b.y1 >= b.y2)                                                            \
                    continue;                                                                                \
                code                                                                                         \
            }                                                                                                \
        }                                                                                                    \
    }

#define PIXEL(t, x, y) ((t)->s->px + ((y) + (t)->oy) * (t)->s->w + (x) + (t)->ox)

void fill(Target *t, GC gc, int x, int y, int w, int h)
{
    EACH_BOX(t, gc, x, y, w, h, {
        for (int r = b.y1; r < b.y2; r++) {
            uint32_t *at = PIXEL(t, b.x1, r);
            if (is_plain(gc)) {
                uint32_t c = gc->v.foreground;
                for (int i = b.x2 - b.x1; i--;)
                    *at++ = c;
            } else
                for (int c = b.x1; c < b.x2; c++)
                    paint(t, gc, c, r, at++, 255);
        }
    })
}

/* ---- shapes ---- */

typedef struct {
    double x, y;
} Point;

typedef struct {
    double x, by, y1, y2; /* x at y1, and how it changes */
    int way;
} Edge;

static Edge *edges;
static int n_edges, max_edges;

static void add_edge(Point a, Point b)
{
    Edge *e;

    if (a.y == b.y)
        return;
    if (n_edges == max_edges)
        edges = realloc(edges, (max_edges = max_edges ? 2 * max_edges : 256) * sizeof(Edge));
    e = &edges[n_edges++];
    e->way = a.y < b.y ? 1 : -1;
    if (a.y > b.y) {
        Point c = a;
        a = b;
        b = c;
    }
    e->x = a.x, e->y1 = a.y, e->y2 = b.y;
    e->by = (b.x - a.x) / (b.y - a.y);
}

/* Closed; always around in the same direction if parts of a line are to add up. */
static void add_shape(const Point *p, int n, Bool turn)
{
    double area = 0;

    if (turn)
        for (int i = 0; i < n; i++)
            area += p[i].x * p[(i + 1) % n].y - p[(i + 1) % n].x * p[i].y;
    for (int i = 0; i < n; i++)
        if (area < 0)
            add_edge(p[(i + 1) % n], p[i]);
        else
            add_edge(p[i], p[(i + 1) % n]);
}

static int by_start(const void *a, const void *b)
{
    double d = ((const Edge *) a)->y1 - ((const Edge *) b)->y1;
    return d < 0 ? -1 : d > 0;
}

typedef struct {
    double x;
    int way;
} Crossing;

/* A piece of an edge within one row: from x0 to x1, covering `by` of its height.
 * Adds how much of each pixel is to the right of it, as the change from the one before. */
static void cover_piece(float *cover, float x0, float x1, float by, int *from, int *to)
{
    int first, last;

    if (x0 > x1) {
        float x = x0;
        x0 = x1, x1 = x;
    }
    first = (int) x0, last = (int) x1;
    *from = MIN_(*from, first), *to = MAX_(*to, last + 2);
    if (first == last) {
        float part = by * ((x0 + x1) / 2 - first);
        cover[first] += by - part;
        cover[first + 1] += part;
        return;
    }
    {
        /* Up to here, as if there was nothing more. */
        float slope = by / (x1 - x0), rest = first + 1 - x0, sum = slope * rest * rest / 2, before = sum;
        cover[first] += sum;
        for (int x = first + 1; x < last; x++) {
            sum = slope * (x + 0.5f - x0);
            cover[x] += sum - before;
            before = sum;
        }
        rest = x1 - last;
        sum = by - slope * rest * rest / 2;
        cover[last] += sum - before;
        cover[last + 1] += by - sum;
    }
}

enum { NONZERO, EVEN_ODD, /* nothing goes both ways around the same place */ SIMPLE };

/* Fills what add_shape() has gathered. */
static void fill_shapes(Target *t, GC gc, int rule)
{
    enum { STEPS = 8 };
    Bool even_odd = rule == EVEN_ODD;
    static float *cover;
    static int cover_size;
    static Crossing *cross;
    static int cross_size;
    static int *active;
    static int active_size;
    Bool smooth = t->s->depth > 1 && gc->v.function == GXcopy;
    int steps = smooth ? STEPS : 1, n_active = 0, next = 0;
    double low = 1e9, high = -1e9, left = 1e9, right = -1e9;
    Box all = { 1 << 30, 1 << 30, -(1 << 30), -(1 << 30) };
    int width;

    for (int i = 0; i < n_edges; i++) {
        double end = edges[i].x + edges[i].by * (edges[i].y2 - edges[i].y1);
        low = MIN_(low, edges[i].y1), high = MAX_(high, edges[i].y2);
        left = MIN_(left, MIN_(edges[i].x, end)), right = MAX_(right, MAX_(edges[i].x, end));
    }
    for (int i = 0; i < t->clip->n; i++) {
        Box b = t->clip->box[i];
        all.x1 = MIN_(all.x1, b.x1), all.y1 = MIN_(all.y1, b.y1), all.x2 = MAX_(all.x2, b.x2), all.y2 = MAX_(all.y2, b.y2);
    }
    if (!n_edges || !t->clip->n)
        goto done;
    all.x1 = MAX_(all.x1, floor(left)), all.x2 = MIN_(all.x2, ceil(right) + 1);
    all.y1 = MAX_(all.y1, floor(low)), all.y2 = MIN_(all.y2, ceil(high));
    if (all.x1 >= all.x2 || all.y1 >= all.y2)
        goto done;
    width = all.x2 - all.x1;
    if (width + 3 > cover_size) {
        free(cover);
        cover = calloc(cover_size = 2 * width + 3, sizeof(float));
    }
    if (n_edges > 32)
        qsort(edges, n_edges, sizeof(Edge), by_start);
    else
        for (int i = 1; i < n_edges; i++) {
            Edge e = edges[i];
            int j = i;
            for (; j && edges[j - 1].y1 > e.y1; j--)
                edges[j] = edges[j - 1];
            edges[j] = e;
        }
    if (n_edges > cross_size)
        cross = realloc(cross, (cross_size = n_edges) * sizeof(Crossing));
    if (n_edges > active_size)
        active = realloc(active, (active_size = n_edges) * sizeof(int));

    for (int y = all.y1; y < all.y2; y++) {
        int from = width, to = 0;
        float sum = 0;

        while (next < n_edges && edges[next].y1 < y + 1)
            active[n_active++] = next++;
        if (rule == SIMPLE && smooth) {
            for (int i = 0; i < n_active; i++) {
                Edge *e = &edges[active[i]];
                double y1 = MAX_(e->y1, y), y2 = MIN_(e->y2, y + 1), x1, x2, by;
                if (e->y2 <= y) {
                    active[i--] = active[--n_active];
                    continue;
                }
                if (y1 >= y2)
                    continue;
                x1 = e->x + e->by * (y1 - e->y1) - all.x1, x2 = e->x + e->by * (y2 - e->y1) - all.x1;
                by = (y2 - y1) * e->way * steps;
                /* What is to the left counts as if it was at the edge, what is to the right not at all. */
                if (MIN_(x1, x2) < 0) {
                    double part = MAX_(x1, x2) <= 0 ? 1 : -MIN_(x1, x2) / fabs(x2 - x1);
                    cover_piece(cover, 0, 0, by * part, &from, &to);
                    if (part >= 1)
                        continue;
                    by *= 1 - part, x1 = MAX_(x1, 0), x2 = MAX_(x2, 0);
                }
                if (MAX_(x1, x2) > width) {
                    to = width;
                    if (MIN_(x1, x2) >= width)
                        continue;
                    by *= (width - MIN_(x1, x2)) / fabs(x2 - x1);
                    x1 = MIN_(x1, width), x2 = MIN_(x2, width);
                }
                cover_piece(cover, x1, x2, by, &from, &to);
            }
        } else
        for (int s = 0; s < steps; s++) {
            double at = y + (s + 0.5) / steps;
            int n = 0, wound = 0;
            for (int i = 0; i < n_active; i++) {
                Edge *e = &edges[active[i]];
                if (e->y2 <= y) {
                    active[i--] = active[--n_active];
                    continue;
                }
                if (e->y1 <= at && at < e->y2) {
                    double x = e->x + e->by * (at - e->y1) - all.x1;
                    int j = n++;
                    for (; j && cross[j - 1].x > x; j--)
                        cross[j] = cross[j - 1];
                    cross[j] = (Crossing){ x, e->way };
                }
            }
            for (int i = 0; i + 1 < n; i++) {
                double a = cross[i].x, b = cross[i + 1].x;
                int ia, ib;
                wound += even_odd ? 1 : cross[i].way;
                if (even_odd ? !(wound & 1) : !wound)
                    continue;
                if (!smooth)
                    a = ceil(a - 0.5), b = ceil(b - 0.5);
                a = MAX_(a, 0), b = MIN_(b, width);
                if (a >= b)
                    continue;
                ia = a, ib = b;
                from = MIN_(from, ia), to = MAX_(to, ib + 1);
                /* How much of each pixel is covered, as the change from the one before. */
                cover[ia] += ia + 1 - a;
                cover[ia + 1] += a - ia;
                cover[ib] -= ib + 1 - b;
                cover[ib + 1] -= b - ib;
            }
        }
        if (from >= to)
            continue;
        for (int i = from; i < to + 2 && i < width + 3; i++) {
            sum += cover[i];
            cover[i] = rule == SIMPLE ? fabsf(sum) : sum;
        }
        EACH_BOX(t, gc, all.x1 + from, y, MIN_(to, width) - from, 1, {
            uint32_t *at = PIXEL(t, b.x1, y);
            Bool plain = is_plain(gc) && t->s->depth > 1;
            uint32_t color = gc->v.foreground;
            for (int x = b.x1; x < b.x2; x++, at++) {
                int c = (int) (cover[x - all.x1] * (255.0f / steps) + 0.5f);
                if (c <= 0)
                    continue;
                if (c > 255)
                    c = 255;
                if (!plain)
                    paint(t, gc, x, y, at, c);
                else
                    *at = c == 255 ? color : blend(*at, color, c);
            }
        })
        memset(cover + from, 0, (MIN_(to + 2, width + 3) - from) * sizeof(float));
    }
done:
    n_edges = 0;
}

static void add_disc(Point m, double r)
{
    Point p[64];
    int n = MIN_(64, 8 + (int) (sqrt(r) * 6));

    for (int i = 0; i < n; i++)
        p[i] = (Point){ m.x + r * cos(2 * M_PI * i / n), m.y + r * sin(2 * M_PI * i / n) };
    add_shape(p, n, True);
}

/* A line that is not dashed. */
static void add_line(const Point *p, int n, Bool closed, double width, int cap, int join)
{
    double r = width / 2;
    int count = closed ? n : n - 1;

    for (int i = 0; i < count; i++) {
        Point a = p[i], b = p[(i + 1) % n];
        double dx = b.x - a.x, dy = b.y - a.y, l = hypot(dx, dy);
        Bool first = !closed && i == 0, last = !closed && i == count - 1;
        if (l == 0) {
            if (count == 1 && cap == CapRound)
                add_disc(a, r);
            else if (count == 1 && cap == CapProjecting)
                add_shape((Point[]){ { a.x - r, a.y - r }, { a.x + r, a.y - r }, { a.x + r, a.y + r }, { a.x - r, a.y + r } }, 4, True);
            continue;
        }
        dx *= r / l, dy *= r / l;
        if (first && cap == CapRound && r > 0.6)
            add_disc(a, r);
        if (last && cap == CapRound && r > 0.6)
            add_disc(b, r);
        if (first && (cap == CapProjecting || (cap == CapRound && r <= 0.6)))
            a.x -= dx, a.y -= dy;
        if (last && (cap == CapProjecting || (cap == CapRound && r <= 0.6)))
            b.x += dx, b.y += dy;
        add_shape((Point[]){ { a.x - dy, a.y + dx }, { b.x - dy, b.y + dx }, { b.x + dy, b.y - dx }, { a.x + dy, a.y - dx } }, 4, True);
        if (last)
            continue;
        {
            Point c = p[(i + 1) % n], to = p[(i + 2) % n];
            double ex = to.x - c.x, ey = to.y - c.y, m = hypot(ex, ey), side, scale;
            if (m == 0)
                continue;
            ex *= r / m, ey *= r / m;
            side = dx * ey - dy * ex;
            if (fabs(side) < 1e-9 && dx * ex + dy * ey > 0)
                continue;
            if (join == JoinRound && r > 0.6) {
                add_disc(c, r);
                continue;
            }
            side = side > 0 ? -1 : 1;
            {
                Point u = { c.x - side * dy, c.y + side * dx }, v = { c.x - side * ey, c.y + side * ex };
                /* 1 + cos of the angle between both directions. */
                scale = 1 + (dx * ex + dy * ey) / (r * r);
                if (join != JoinBevel && scale > 0.02)
                    add_shape((Point[]){ c, u, { c.x + side * (-dy - ey) / scale, c.y + side * (dx + ex) / scale }, v }, 4, True);
                else
                    add_shape((Point[]){ c, u, v }, 3, True);
            }
        }
    }
}

/* Lines that go only along the pixels stay as sharp as they are in X. */
static Bool straight(Target *t, GC gc, const Point *p, int n, Bool closed)
{
    int width = MAX_(1, gc->v.line_width), half = width / 2, count = closed ? n : n - 1;
    Bool ends = gc->v.line_width == 0 || gc->v.cap_style == CapProjecting || (gc->v.cap_style == CapRound && width == 1);

    if (width > 2 && ((gc->v.join_style != JoinMiter && (closed || n > 2)) || (!closed && gc->v.cap_style == CapRound)))
        return False;
    for (int i = 0; i < count; i++) {
        Point a = p[i], b = p[(i + 1) % n];
        if (a.x != b.x && a.y != b.y)
            return False;
        if (a.x != floor(a.x) || a.y != floor(a.y))
            return False;
    }
    if (gc->v.function != GXcopy && count > 1)
        return False; /* No pixel twice. */
    for (int i = 0; i < count; i++) {
        Point a = p[i], b = p[(i + 1) % n];
        Bool start = ends || closed || i > 0, end = ends || closed || i < count - 1;
        int x1 = a.x, y1 = a.y, x2 = b.x, y2 = b.y;
        if (x1 == x2 && y1 == y2) {
            if (count == 1 && ends)
                fill(t, gc, x1 - half, y1 - half, width, width);
            continue;
        }
        if (x1 > x2 || y1 > y2) {
            int x = x1, y = y1;
            Bool s = start;
            x1 = x2, y1 = y2, x2 = x, y2 = y;
            start = end, end = s;
        }
        if (y1 == y2) {
            int from = start ? x1 - half : x1, to = end ? x2 - half + width : x2;
            fill(t, gc, from, y1 - half, to - from, width);
        } else {
            int from = start ? y1 - half : y1, to = end ? y2 - half + width : y2;
            fill(t, gc, x1 - half, from, width, to - from);
        }
    }
    return True;
}

static void stroke(Target *t, GC gc, Point *p, int n, Bool closed)
{
    double width = MAX_(1, gc->v.line_width), offset = (int) width % 2 ? 0.5 : 0;

    if (n < 1)
        return;
    if (gc->v.line_style == LineSolid || !gc->n_dashes) {
        if (straight(t, gc, p, n, closed))
            return;
        for (int i = 0; i < n; i++)
            p[i].x += offset, p[i].y += offset;
        if (n == 1)
            p = (Point[]){ p[0], p[0] }, n = 2;
        add_line(p, n, closed, width, gc->v.cap_style, gc->v.join_style);
        fill_shapes(t, gc, SIMPLE);
        return;
    }
    {
        /* In dashes: each is a line of its own. */
        int k = 0, count = closed ? n : n - 1, m = 0;
        double left, skip = gc->v.dash_offset;
        Point *part = malloc((count + 2) * sizeof(Point));
        Bool on = True;
        XGCValues v = gc->v;

        while (skip >= gc->dashes[k % gc->n_dashes])
            skip -= gc->dashes[k++ % gc->n_dashes], on = !on;
        left = gc->dashes[k % gc->n_dashes] - skip;
        part[m++] = p[0];
        gc->v.line_style = LineSolid;
        for (int i = 0; i < count; i++) {
            Point a = p[i], b = p[(i + 1) % n];
            double l = hypot(b.x - a.x, b.y - a.y), at = 0;
            while (l - at > left) {
                at += left;
                part[m++] = (Point){ a.x + (b.x - a.x) * at / l, a.y + (b.y - a.y) * at / l };
                if (on) {
                    for (int j = 0; j < m; j++)
                        if (a.x == b.x || a.y == b.y)
                            part[j].x = floor(part[j].x + 0.5), part[j].y = floor(part[j].y + 0.5);
                    stroke(t, gc, part, m, False);
                }
                part[0] = (Point){ a.x + (b.x - a.x) * at / l, a.y + (b.y - a.y) * at / l };
                m = 1;
                on = !on;
                left = gc->dashes[++k % gc->n_dashes];
            }
            left -= l - at;
            part[m++] = b;
        }
        if (on && m > 1)
            stroke(t, gc, part, m, False);
        gc->v = v;
        free(part);
    }
}

/* Angles in 1/64 of a degree. */
static int arc_points(Point **p, double x, double y, double w, double h, int from, int by)
{
    double a = from * M_PI / (180 * 64), d = MAX_(-2 * M_PI, MIN_(2 * M_PI, by * M_PI / (180 * 64)));
    /* So many that nobody sees the corners. */
    int n = 2 + (int) (fabs(d) / (2 * acos(1 - 0.06 / MAX_(1, MAX_(w, h) / 2))));

    *p = malloc((n + 2) * sizeof(Point));
    for (int i = 0; i <= n; i++)
        (*p)[i] = (Point){ x + w / 2 * (1 + cos(a + d * i / n)), y + h / 2 * (1 - sin(a + d * i / n)) };
    return n + 1;
}

#define BEGIN(d, gc)                                       \
    Target t;                                              \
    DISPLAY_REQUEST(dpy);                                  \
    if (!target_of(d, (gc)->v.subwindow_mode, &t))         \
        return 0;

int XDrawLines(Display *dpy, Drawable d, GC gc, XPoint *points, int n, int mode)
{
    Point *p;
    int x = 0, y = 0;
    Bool closed;
    BEGIN(d, gc)

    if (n < 1)
        return 0;
    p = malloc((n + 1) * sizeof(Point));
    for (int i = 0; i < n; i++) {
        x = mode == CoordModePrevious ? x + points[i].x : points[i].x;
        y = mode == CoordModePrevious ? y + points[i].y : points[i].y;
        p[i] = (Point){ x, y };
    }
    closed = n > 2 && p[0].x == p[n - 1].x && p[0].y == p[n - 1].y;
    stroke(&t, gc, p, closed ? n - 1 : n, closed);
    free(p);
    return 1;
}

int XDrawLine(Display *dpy, Drawable d, GC gc, int x1, int y1, int x2, int y2)
{
    Point p[2] = { { x1, y1 }, { x2, y2 } };
    BEGIN(d, gc)

    stroke(&t, gc, p, 2, False);
    return 1;
}

int XDrawSegments(Display *dpy, Drawable d, GC gc, XSegment *s, int n)
{
    for (; n--; s++)
        XDrawLine(dpy, d, gc, s->x1, s->y1, s->x2, s->y2);
    return 1;
}

int XDrawPoint(Display *dpy, Drawable d, GC gc, int x, int y)
{
    BEGIN(d, gc)
    fill(&t, gc, x, y, 1, 1);
    return 1;
}

int XDrawRectangle(Display *dpy, Drawable d, GC gc, int x, int y, unsigned w, unsigned h)
{
    Point p[4] = { { x, y }, { x + (int) w, y }, { x + (int) w, y + (int) h }, { x, y + (int) h } };
    BEGIN(d, gc)

    stroke(&t, gc, p, 4, True);
    return 1;
}

int XFillRectangle(Display *dpy, Drawable d, GC gc, int x, int y, unsigned w, unsigned h)
{
    BEGIN(d, gc)
    if ((int) w > 0 && (int) h > 0)
        fill(&t, gc, x, y, w, h);
    return 1;
}

int XFillRectangles(Display *dpy, Drawable d, GC gc, XRectangle *r, int n)
{
    BEGIN(d, gc)
    for (; n--; r++)
        fill(&t, gc, r->x, r->y, r->width, r->height);
    return 1;
}

static Bool is_convex(const XPoint *p, int n, int mode)
{
    int way = 0, turns = 0, last = 0;

    if (mode != CoordModeOrigin || n < 3)
        return n == 3 && mode == CoordModeOrigin;
    for (int i = 0; i < n; i++) {
        const XPoint *a = &p[i], *b = &p[(i + 1) % n], *c = &p[(i + 2) % n];
        int side = (b->x - a->x) * (c->y - b->y) - (b->y - a->y) * (c->x - b->x), go = b->x - a->x;
        if (side && way && (side > 0) != (way > 0))
            return False;
        if (side)
            way = side;
        if (go && last && (go > 0) != (last > 0))
            turns++;
        if (go)
            last = go;
    }
    /* Not more than once around. */
    return turns <= 2;
}

int XFillPolygon(Display *dpy, Drawable d, GC gc, XPoint *points, int n, int shape, int mode)
{
    int x = 0, y = 0;
    Point first = { 0, 0 }, before = { 0, 0 };
    BEGIN(d, gc)

    for (int i = 0; i < n; i++) {
        Point p;
        x = mode == CoordModePrevious ? x + points[i].x : points[i].x;
        y = mode == CoordModePrevious ? y + points[i].y : points[i].y;
        p = (Point){ x, y };
        if (i)
            add_edge(before, p);
        else
            first = p;
        before = p;
    }
    add_edge(before, first);
    fill_shapes(&t, gc, is_convex(points, n, mode) ? SIMPLE : gc->v.fill_rule == EvenOddRule ? EVEN_ODD : NONZERO);
    return 1;
}

int XDrawArc(Display *dpy, Drawable d, GC gc, int x, int y, unsigned w, unsigned h, int from, int by)
{
    Point *p;
    int n;
    Bool closed = abs(by) >= 360 * 64;
    BEGIN(d, gc)

    if (gc->v.line_style == LineSolid && gc->v.cap_style != CapRound && w && h) {
        /* What is between two arcs. */
        double r = MAX_(1, gc->v.line_width) / 2.0, o = (int) (2 * r) % 2 ? 0.5 : 0;
        Point *in = NULL, *all;
        int m = 0;
        n = arc_points(&p, x + o - r, y + o - r, w + 2 * r, h + 2 * r, from, by);
        if (w > 2 * r && h > 2 * r)
            m = arc_points(&in, x + o + r, y + o + r, w - 2 * r, h - 2 * r, from, by);
        else if (!closed)
            in = malloc(sizeof(Point)), in[0] = (Point){ x + o + w / 2.0, y + o + h / 2.0 }, m = 1;
        if (closed) {
            add_shape(p, n - 1, True);
            for (int i = 0; i < m / 2; i++) {
                Point q = in[i];
                in[i] = in[m - 1 - i], in[m - 1 - i] = q;
            }
            if (m) {
                /* The other way round: a hole. */
                double area = 0;
                for (int i = 0; i < m - 1; i++)
                    area += in[i].x * in[i + 1].y - in[i + 1].x * in[i].y;
                if (area > 0)
                    for (int i = 0; i < (m - 1) / 2; i++) {
                        Point q = in[i];
                        in[i] = in[m - 2 - i], in[m - 2 - i] = q;
                    }
                add_shape(in, m - 1, False);
            }
        } else {
            all = malloc((n + m) * sizeof(Point));
            memcpy(all, p, n * sizeof(Point));
            for (int i = 0; i < m; i++)
                all[n + i] = in[m - 1 - i];
            add_shape(all, n + m, True);
            free(all);
        }
        fill_shapes(&t, gc, SIMPLE);
        free(in);
        free(p);
        return 1;
    }
    n = arc_points(&p, x, y, w, h, from, by);
    stroke(&t, gc, p, closed ? n - 1 : n, closed);
    free(p);
    return 1;
}

int XFillArc(Display *dpy, Drawable d, GC gc, int x, int y, unsigned w, unsigned h, int from, int by)
{
    Point *p;
    int n;
    BEGIN(d, gc)

    n = arc_points(&p, x, y, w, h, from, by);
    if (abs(by) >= 360 * 64)
        n--;
    else if (gc->v.arc_mode == ArcPieSlice)
        p[n++] = (Point){ x + w / 2.0, y + h / 2.0 };
    add_shape(p, n, True);
    fill_shapes(&t, gc, SIMPLE);
    free(p);
    return 1;
}

/* ---- pictures ---- */

static void copy_box(Target *t, GC gc, const uint32_t *from, int stride, int x, int y, int w, int h)
{
    EACH_BOX(t, gc, x, y, w, h, {
        for (int r = b.y1; r < b.y2; r++) {
            const uint32_t *src = from + (r - y) * stride + b.x1 - x;
            uint32_t *at = PIXEL(t, b.x1, r);
            if (gc->v.function == GXcopy && gc->v.clip_mask == None)
                memcpy(at, src, (b.x2 - b.x1) * 4);
            else
                for (int c = b.x1; c < b.x2; c++, at++, src++)
                    if (masked(gc, c, r))
                        *at = combine(gc->v.function, *src, *at);
        }
    })
}

int XCopyArea(Display *dpy, Drawable from, Drawable d, GC gc, int sx, int sy, unsigned width, unsigned height, int x, int y)
{
    int w = width, h = height;
    Target f, t;
    struct _XRegion lost = { 0 };
    Box all;

    DISPLAY_REQUEST(dpy);
    if (w <= 0 || h <= 0 || !target_of(from, gc->v.subwindow_mode, &f) || !target_of(d, gc->v.subwindow_mode, &t))
        return 0;
    /* What can't be seen of the source can't be copied. */
    all = (Box){ x, y, x + w, y + h };
    region_add(&lost, all);
    for (int i = 0; i < f.clip->n; i++) {
        Box b = f.clip->box[i];
        b.x1 = MAX_(b.x1, sx), b.y1 = MAX_(b.y1, sy), b.x2 = MIN_(b.x2, sx + w), b.y2 = MIN_(b.y2, sy + h);
        if (b.x1 >= b.x2 || b.y1 >= b.y2)
            continue;
        region_cut(&lost, (Box){ b.x1 - sx + x, b.y1 - sy + y, b.x2 - sx + x, b.y2 - sy + y });
        if (f.s != t.s)
            copy_box(&t, gc, PIXEL(&f, b.x1, b.y1), f.s->w, b.x1 - sx + x, b.y1 - sy + y, b.x2 - b.x1, b.y2 - b.y1);
    }
    if (f.s == t.s) {
        /* By way of a copy, since both may overlap. */
        uint32_t *copy = calloc(w * h, 4);
        struct _XRegion kept = { 0 }, *clip = t.clip, both = { 0 };
        region_add(&kept, all);
        for (int i = 0; i < lost.n; i++)
            region_cut(&kept, lost.box[i]);
        for (int r = MAX_(0, -(sy + f.oy)); r < h && sy + f.oy + r < f.s->h; r++) {
            int c = MAX_(0, -(sx + f.ox)), n = MIN_(w, f.s->w - sx - f.ox) - c;
            if (n > 0)
                memcpy(copy + r * w + c, PIXEL(&f, sx + c, sy + r), n * 4);
        }
        for (int i = 0; i < kept.n; i++) {
            region_copy(&both, clip);
            region_keep(&both, kept.box[i]);
            t.clip = &both;
            copy_box(&t, gc, copy, w, x, y, w, h);
        }
        free(copy);
        region_clear(&kept);
        region_clear(&both);
        t.clip = clip;
    }
    if (gc->v.graphics_exposures && window_of(d)) {
        XEvent e = { 0 };
        struct _XRegion seen = { 0 };
        for (int i = 0; i < lost.n; i++) {
            struct _XRegion part = { 0 };
            region_copy(&part, t.clip);
            region_keep(&part, lost.box[i]);
            for (int j = 0; j < part.n; j++)
                region_add(&seen, part.box[j]);
            region_clear(&part);
        }
        e.xgraphicsexpose.type = seen.n ? GraphicsExpose : NoExpose;
        for (int i = 0; i < MAX_(1, seen.n); i++) {
            if (seen.n) {
                Box b = seen.box[i];
                e.xgraphicsexpose.x = b.x1, e.xgraphicsexpose.y = b.y1;
                e.xgraphicsexpose.width = b.x2 - b.x1, e.xgraphicsexpose.height = b.y2 - b.y1;
                e.xgraphicsexpose.count = seen.n - 1 - i;
            }
            XSendEvent(dpy, d, False, 0, &e);
        }
        region_clear(&seen);
    }
    region_clear(&lost);
    return 1;
}

int XCopyPlane(Display *dpy, Drawable from, Drawable d, GC gc, int sx, int sy, unsigned w, unsigned h, int x, int y, unsigned long plane)
{
    Target f, t;
    uint32_t *copy;
    Region was;

    DISPLAY_REQUEST(dpy);
    if (!target_of(from, gc->v.subwindow_mode, &f) || !target_of(d, gc->v.subwindow_mode, &t))
        return 0;
    copy = malloc(w * h * 4);
    for (int r = 0; r < (int) h; r++)
        for (int c = 0; c < (int) w; c++) {
            int px = sx + c + f.ox, py = sy + r + f.oy;
            Bool on = px >= 0 && py >= 0 && px < f.s->w && py < f.s->h && (f.s->px[py * f.s->w + px] & plane);
            copy[r * w + c] = on ? gc->v.foreground : gc->v.background;
        }
    was = t.clip;
    copy_box(&t, gc, copy, w, x, y, w, h);
    t.clip = was;
    free(copy);
    if (gc->v.graphics_exposures && window_of(d)) {
        XEvent e = { 0 };
        e.type = NoExpose;
        XSendEvent(dpy, d, False, 0, &e);
    }
    return 1;
}

static unsigned long image_get(XImage *i, int x, int y)
{
    if (x < 0 || y < 0 || x >= i->width || y >= i->height)
        return 0;
    if (i->bits_per_pixel == 1)
        return i->data[y * i->bytes_per_line + (x + i->xoffset) / 8] >> ((x + i->xoffset) % 8) & 1;
    if (i->bits_per_pixel == 8)
        return (unsigned char) i->data[y * i->bytes_per_line + x];
    return *(uint32_t *) (i->data + y * i->bytes_per_line + 4 * x);
}

static int image_put(XImage *i, int x, int y, unsigned long p)
{
    if (x < 0 || y < 0 || x >= i->width || y >= i->height)
        return 0;
    if (i->bits_per_pixel == 1) {
        char *at = i->data + y * i->bytes_per_line + (x + i->xoffset) / 8;
        int bit = 1 << (x + i->xoffset) % 8;
        *at = p & 1 ? *at | bit : *at & ~bit;
    } else if (i->bits_per_pixel == 8)
        i->data[y * i->bytes_per_line + x] = p;
    else
        *(uint32_t *) (i->data + y * i->bytes_per_line + 4 * x) = p;
    return 1;
}

static int image_free(XImage *i)
{
    free(i->data);
    free(i);
    return 1;
}

Status _XInitImageFuncPtrs(XImage *i)
{
    i->f.create_image = XCreateImage;
    i->f.destroy_image = image_free;
    i->f.get_pixel = image_get;
    i->f.put_pixel = image_put;
    return 1;
}

XImage *XCreateImage(Display *dpy, Visual *visual, unsigned depth, int format, int offset, char *data, unsigned w, unsigned h, int pad, int line)
{
    XImage *i = calloc(1, sizeof(XImage));

    i->width = w, i->height = h, i->xoffset = offset, i->format = format, i->data = data;
    i->byte_order = i->bitmap_bit_order = LSBFirst;
    i->bitmap_unit = i->bitmap_pad = pad;
    i->depth = depth;
    i->bits_per_pixel = depth == 1 ? 1 : 32;
    i->bytes_per_line = line ? line : ((int) (w * i->bits_per_pixel) + offset + pad - 1) / pad * (pad / 8);
    i->red_mask = 0xff0000, i->green_mask = 0xff00, i->blue_mask = 0xff;
    _XInitImageFuncPtrs(i);
    return i;
}

XImage *XGetImage(Display *dpy, Drawable d, int x, int y, unsigned w, unsigned h, unsigned long planes, int format)
{
    Target t;
    XImage *i;
    int depth;

    DISPLAY_REQUEST(dpy);
    if (!target_of(d, IncludeInferiors, &t))
        return NULL;
    depth = t.s->depth == 1 ? 1 : 24;
    i = XCreateImage(dpy, NULL, depth, format, 0, NULL, w, h, 32, 0);
    i->data = calloc(h, i->bytes_per_line);
    for (int r = 0; r < (int) h; r++)
        for (int c = 0; c < (int) w; c++) {
            int px = x + c + t.ox, py = y + r + t.oy;
            if (px >= 0 && py >= 0 && px < t.s->w && py < t.s->h)
                image_put(i, c, r, t.s->px[py * t.s->w + px] & planes);
        }
    return i;
}

int XPutImage(Display *dpy, Drawable d, GC gc, XImage *i, int sx, int sy, int x, int y, unsigned w, unsigned h)
{
    BEGIN(d, gc)

    w = MIN_((int) w, i->width - sx), h = MIN_((int) h, i->height - sy);
    if ((int) w <= 0 || (int) h <= 0)
        return 0;
    if (i->bits_per_pixel == 32) {
        copy_box(&t, gc, (uint32_t *) (i->data + sy * i->bytes_per_line) + sx, i->bytes_per_line / 4, x, y, w, h);
        return 1;
    }
    {
        uint32_t *copy = malloc(w * h * 4);
        for (int r = 0; r < (int) h; r++)
            for (int c = 0; c < (int) w; c++) {
                unsigned long p = image_get(i, sx + c, sy + r);
                copy[r * w + c] = i->format == XYBitmap ? (p ? gc->v.foreground : gc->v.background) : p;
            }
        copy_box(&t, gc, copy, w, x, y, w, h);
        free(copy);
    }
    return 1;
}

Pixmap XCreateBitmapFromData(Display *dpy, Drawable d, const char *data, unsigned w, unsigned h)
{
    Pixmap p = XCreatePixmap(dpy, d, w, h, 1);
    Surface *s = pixmap_of(p);

    for (int y = 0; y < (int) h; y++)
        for (int x = 0; x < (int) w; x++)
            s->px[y * w + x] = data[y * ((w + 7) / 8) + x / 8] >> (x % 8) & 1;
    return p;
}

/* ---- text ---- */

static inline uint32_t mix(uint32_t at, const Glyphs *g, int i, uint32_t color)
{
    if (!g->colored)
        return g->px[i] ? blend(at, color, g->px[i]) : at;
    {
        const uint8_t *p = g->px + 4 * i;
        /* Black is what has no color of its own. */
        return p[3] ? blend(at, p[0] | p[1] | p[2] ? p[0] << 16 | p[1] << 8 | p[2] : color, p[3]) : at;
    }
}

void draw_glyphs(Drawable d, GC gc, int x, int y, const Glyphs *g)
{
    Target t;

    if (!target_of(d, gc->v.subwindow_mode, &t))
        return;
    x += g->x, y += g->y;
    EACH_BOX(&t, gc, x, y, g->w, g->h, {
        for (int r = b.y1; r < b.y2; r++) {
            uint32_t *at = PIXEL(&t, b.x1, r);
            int i = (r - y) * g->w + b.x1 - x;
            for (int c = b.x1; c < b.x2; c++, at++, i++)
                if (is_plain(gc) && t.s->depth > 1)
                    *at = mix(*at, g, i, gc->v.foreground);
                else {
                    int cover = g->colored ? g->px[4 * i + 3] : g->px[i];
                    if (cover)
                        paint(&t, gc, c, r, at, cover);
                }
        }
    })
}

void put_glyphs(Surface *s, int x, int y, const Glyphs *g, uint32_t color, int right)
{
    x += g->x, y += g->y;
    for (int r = MAX_(0, -y); r < g->h && y + r < s->h; r++)
        for (int c = MAX_(0, -x); c < g->w && x + c < MIN_(right, s->w); c++)
            s->px[(y + r) * s->w + x + c] = mix(s->px[(y + r) * s->w + x + c], g, r * g->w + c, color);
}
