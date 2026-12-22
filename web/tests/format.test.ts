import { describe, expect, test } from 'vitest';
import { apply, format } from '../src/lib/java/format';

const formatted = (source: string) => apply(source, format(source));
/** The same code without any indentation and with odd spaces must come out as it is here. */
function keeps(source: string) {
	expect(formatted(source)).toBe(source);
	const flat = source.replace(/^[ \t]+(?!\*)/gm, '').replace(/^ +\*/gm, '*');
	expect(formatted(flat)).toBe(source);
}

describe('indentation', () => {
	test('classes, methods and statements', () => keeps(`package a;

import java.util.*;

/**
 * Eine Ampel.
 */
@Deprecated
public class Ampel extends Object implements Runnable {
    private int[] werte = {1, 2, 3};
    private static final Map<String, List<Integer>> TABELLE = new HashMap<>();

    /**
     * Schaltet.
     */
    @Override
    @SuppressWarnings("unchecked")
    public void run() {
        for (int i = 0; i < 3; i++) {
            if (i == 1 && werte[i] > 0) {
                System.out.println("a" + i);
            } else if (i > 1) {
                i--;
            } else {
                return;
            }
        }
        do {
            i++;
        } while (i < 5);
        // Kommentar nach einem Block
        for (;;) {
            if (x) {
                break;
            }
            /* noch einer */
            y();
        }
        // und noch einer
        try {
            lauf();
        } catch (Exception e) {
            // nichts
        } finally {
            ende();
        }
    }
}
`));
	test('braces on lines of their own stay there', () => keeps(`public class A
{
    public void f()
    {
        if (x)
        {
            g();
        }
        else
        {
            h();
        }
    }
}
`));
	test('bodies without braces', () => keeps(`class A {
    void f() {
        if (a)
            if (b)
                x();
            else
                y();
        else
            z();
        for (int i : werte)
            while (i > 0)
                i--;
        do
            i++;
        while (i < 3);
        if (a) return;
        else if (b)
            y();
        else
            z();
        ende();
    }
}
`));
	test('switch, old and new', () => keeps(`class A {
    int f(int x) {
        switch (x) {
            case 1:
            case 2:
                x++;
                break;
            case 3: {
                x--;
            }
            // sonst
            default:
                x = 0;
        }
        return switch (x) {
            case 1 -> 5;
            case 2 -> {
                yield 3;
            }
            default -> throw new Error();
        };
    }
}
`));
	test('lambdas, anonymous classes and long statements', () => keeps(`class A {
    void f() {
        knopf.addActionListener(new ActionListener() {
            public void actionPerformed(ActionEvent e) {
                g();
            }
        });
        knopf.addActionListener(e -> {
            g();
        });
        Runnable r = () -> {
            g();
        };
        String s = "a"
                + "b";
        int y = liste.stream()
                .map(x -> {
                    return x;
                })
                .count();
        if (a
                && b) {
            g(1,
                    2);
        }
        g();
    }
}
`));
	test('enums', () => keeps(`public enum Farbe {
    ROT("r"),
    GRUEN("g") {
        void f() {
        }
    },
    BLAU("b");

    private final String kurz;

    Farbe(String kurz) {
        this.kurz = kurz;
    }
}
`));
	test('text blocks and comments keep what is inside', () => {
		const block = 'String s = """\n   a\n     b""";';
		expect(formatted(`class A {\n${block}\n}`)).toBe(`class A {\n    ${block}\n}\n`);
		expect(formatted('class A {\n/* a\n   b\n     c */\nint x;\n}')).toBe('class A {\n    /* a\n       b\n         c */\n    int x;\n}\n');
	});
	test('empty lines: at most one', () => expect(formatted('\n\nclass A {\n\n\n\n    int x;  \n\t\n}\n\n\n')).toBe('class A {\n\n    int x;\n\n}\n'));
});

test.each([
	['int  x=3 ;', 'int x = 3;'],
	['if(a<b&&c>=d){', 'if (a < b && c >= d) {'],
	['for(int i=0;i<n;i++)', 'for (int i = 0; i < n; i++)'],
	['for(;;){}', 'for (;;) {}'],
	['for(String s:liste){', 'for (String s : liste) {'],
	['f ( a,b ) ;', 'f(a, b);'],
	['x=-1+ -y- -z;', 'x = -1 + -y - -z;'],
	['x=a?-1:b;', 'x = a ? -1 : b;'],
	['return(a+b)*2;', 'return (a + b) * 2;'],
	['x+=y>>2;z>>>=1;', 'x += y >> 2; z >>>= 1;'],
	['Map<String,List<int[]>>m=new HashMap<>();', 'Map<String, List<int[]>> m = new HashMap<>();'],
	['int y=(int)-x;double d=(double)a/b;', 'int y = (int) -x; double d = (double) a / b;'],
	['Kreis k=(Kreis)form;', 'Kreis k = (Kreis) form;'],
	['a=(b)-c;', 'a = (b) - c;'],
	['public<T extends Comparable<T>>T max(List<? extends T>l){', 'public <T extends Comparable<T>> T max(List<? extends T> l) {'],
	['int[]a=new int[]{1,2};', 'int[] a = new int[]{1, 2};'],
	['void f(String...args){}', 'void f(String... args) {}'],
	['Function<A,B>f=A::new;', 'Function<A, B> f = A::new;'],
	['List.<String>of(a);', 'List.<String>of(a);'],
	['while(!fertig){i++;}', 'while (!fertig) {i++;}'],
	['x=.5e-3f*0xFFL;', 'x = .5e-3f * 0xFFL;'],
	['a[i]=b [ j ]++ + ++c;', 'a[i] = b[j]++ + ++c;'],
	['s="a  b"+\'"\'+c; // x  y', 's = "a  b" + \'"\' + c; // x  y']
])('%s', (source, wanted) => expect(formatted(source)).toBe(wanted + '\n'));

test.each(['class A { void f( { int x = "a', 'x = (((', '}}}} else ) ;', '/* offen', '"""offen\n  x', 'if (', 'else else', '', '\n\n', 'case 1: case', '@', 'do while do'])('unfinished code does not hurt: %s', (source) => {
	const once = formatted(source);
	expect(once.replace(/\s/g, '')).toBe(source.replace(/\s/g, ''));
	expect(formatted(once)).toBe(once);
});
