import { expect, test, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';

const log = (page: Page) => page.getByRole('log');
const panel = (page: Page) => page.getByRole('region', { name: 'Debugger' });
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const debug = async (page: Page, what = 'main-Methode debuggen') => {
	await page.locator('header').getByRole('button', { name: 'Debugger', exact: true }).click();
	await page.getByRole('menuitem', { name: what }).click();
};
const current = (page: Page) => page.locator('.cm-step-now');

async function open(page: Page, files: Record<string, string>) {
	const entries = Object.entries(files).map(([path, text]) => [`Projekt/${path}`, strToU8(text)]);
	await page.goto('/');
	await page.locator('input[type=file]').setInputFiles({ name: 'Projekt.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(Object.fromEntries(entries))) });
	await expect(page.getByRole('status').first()).toHaveText('In diesem Browser gespeichert', { timeout: 40_000 });
}

test('a run can be looked at line by line, back and forth', async ({ page }) => {
	await open(page, {
		'Haupt.java': `public class Haupt {
    public static void main(String[] args) {
        int[] zahlen = {5, 2, 8};
        Konto konto = new Konto("Ada");
        System.out.println("Größe " + zahlen.length);
        konto.einzahlen(7);
        System.out.println("Ende");
    }
}`,
		'Konto.java': `public class Konto {
    private static int anzahl;
    private String inhaber;
    private int stand;
    public Konto(String inhaber) {
        this.inhaber = inhaber;
        anzahl++;
    }
    public void einzahlen(int betrag) {
        stand += betrag;
    }
}`
	});
	await debug(page);
	await expect(panel(page)).toContainText('Schritt 1 von 12');
	await expect(current(page)).toHaveText('        int[] zahlen = {5, 2, 8};');
	await expect(log(page).locator('.later').first()).toContainText('Größe 3');

	// Over the constructor, then into the method, which is in the other file.
	await press(page, 'Schritt vor');
	await expect(panel(page).getByRole('listitem').filter({ hasText: 'zahlen' })).toContainText('int[3]');
	await press(page, 'Nächste Zeile, ohne in aufgerufene Methoden zu gehen');
	await expect(current(page)).toContainText('"Größe "');
	await expect(panel(page)).toContainText('"Ada"');
	await press(page, 'Schritt vor');
	await expect(log(page).locator('.later').first()).toHaveText('Ende\n');
	await press(page, 'Schritt vor');
	await expect(current(page)).toHaveText('        stand += betrag;');
	await expect(page.getByRole('navigation', { name: 'Dateien' }).getByRole('button', { name: 'Konto', exact: true })).toHaveAttribute('aria-current', 'true');
	await expect(panel(page)).toContainText('Statische Felder von Konto');

	// The method that waits, and back.
	await press(page, 'Haupt.main Zeile 6');
	await expect(current(page)).toHaveText('        konto.einzahlen(7);');
	await press(page, 'Bis diese Methode fertig ist');
	await expect(current(page)).toContainText('"Ende"');
	await expect(panel(page).getByRole('listitem').filter({ hasText: 'stand' }).last()).toContainText('7');
	await press(page, 'Schritt zurück');
	await expect(current(page)).toHaveText('    }');
	await page.getByRole('slider', { name: 'Schritt' }).focus();
	await page.keyboard.press('End');
	await expect(panel(page)).toContainText('Schritt 12 von 12');
	await expect(log(page).locator('.later')).toHaveCount(0);

	// What is changed is another program.
	await page.locator('.cm-content').click();
	await page.keyboard.type(' ');
	await expect(panel(page)).toContainText('Der Quelltext wurde seitdem geändert');
	await expect(current(page)).toHaveCount(0);
	await press(page, 'Debugger schließen');
	await expect(panel(page)).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Klassendiagramm' })).toBeVisible();
});

test('an endless loop, an exception, and everything else as without the debugger', async ({ page }) => {
	await open(page, {
		'Lauf.java': `import java.util.Scanner;
public class Lauf {
    public static void main(String[] args) {
        int n = new Scanner(System.in).nextInt();
        while (n == 0) {
            args = null;
        }
        System.out.println(10 / (n - 1));
    }
}`
	});
	const input = async (text: string) => {
		await page.getByLabel('Eingabe').fill(text);
		await page.keyboard.press('Enter');
	};
	await debug(page);
	await input('0');
	await expect(panel(page)).toContainText('Nach 10000 Schritten endet die Aufzeichnung');
	await press(page, 'Stopp');
	await expect(log(page)).toContainText('Programm angehalten');
	await expect(log(page)).not.toContainText('neu gestartet');
	await press(page, 'Zum Ende');
	await expect(panel(page)).toContainText('Schritt 10000 von 10000');
	await expect(panel(page).getByRole('listitem').filter({ hasText: /int\s*n/ })).toContainText('0');

	// It begins where it went wrong.
	await debug(page);
	await expect(panel(page)).toHaveCount(0);
	await input('1');
	await expect(current(page)).toContainText('10 / (n - 1)');
	await expect(log(page)).toContainText('ArithmeticException');

	await press(page, 'Ausführen');
	await expect(panel(page)).toHaveCount(0);
	await input('3');
	await expect(log(page)).toContainText('Programm beendet');
	await expect(panel(page)).toHaveCount(0);

	// Objects stay on the bench from then on.
	await page.getByRole('button', { name: /^Lauf übersetzt$/ }).click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'new Lauf()' }).click();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('button', { name: /^lauf1 / })).toBeVisible();
	await press(page, 'Ausführen');
	await input('3');
	await expect(page.getByRole('button', { name: 'Ausführen', exact: true })).toBeEnabled();
	await expect(page.getByRole('button', { name: /^lauf1 / })).toBeVisible();

	await debug(page);
	await expect(log(page)).toContainText('die Objekte sind weg');
	await expect(page.getByRole('button', { name: /^lauf1 / })).toHaveCount(0);
});

test('a window, and a program that ends Java', async ({ page }) => {
	await open(page, {
		'Fenster.java': `import javax.swing.*;
public class Fenster {
    public static void main(String[] args) {
        JFrame f = new JFrame("Titel");
        f.setBounds(700, 300, 200, 100);
        f.setVisible(true);
        if (args == null) System.exit(1);
    }
}`
	});
	await debug(page);
	await expect(panel(page)).toContainText('Was nach einem Klick in einem Fenster passiert, wird nicht aufgezeichnet');
	await expect(page.locator('.java-window canvas')).toBeVisible();
	await press(page, 'Schritt vor');
	await expect(panel(page)).toContainText('JFrame');
	await press(page, 'Stopp');
	await expect(page.locator('.java-window canvas')).toHaveCount(0);
	await expect(panel(page)).toBeVisible();

	await page.locator('.cm-content').click();
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.insertText('public class Fenster { public static void main(String[] args) { System.exit(3); } }');
	await debug(page);
	await expect(log(page)).toContainText('Diesen Lauf kann der Debugger nicht zeigen');
	await press(page, 'Übersetzen');
	await expect(log(page)).toContainText('Übersetzt: 1 Klasse');
});

test('all of the code is replaced while a line is marked', async ({ page }) => {
	const code = 'public class A {\n    public static void main(String[] args) {\n        int x = 1;\n        x++;\n    }\n}';
	await open(page, { 'A.java': code });
	const lines = page.locator('.cm-line');
	const mark = async () => {
		await debug(page);
		await press(page, 'Schritt vor');
		await expect(current(page)).toHaveText('        x++;');
		await lines.first().click();
		await page.keyboard.press('ControlOrMeta+a');
	};
	await mark();
	await page.keyboard.press('ControlOrMeta+c');
	await page.keyboard.press('ControlOrMeta+v');
	await expect(lines).toHaveText(code.split('\n'));

	await mark();
	await page.keyboard.insertText('class B { }');
	await expect(lines).toHaveText(['class B { }']);
	await expect(current(page)).toHaveCount(0);
	await expect(panel(page)).toContainText('Der Quelltext wurde seitdem geändert');
	await page.keyboard.press('ControlOrMeta+z');
	await expect(lines).toHaveText(code.split('\n'));
});

test('objects and methods that are called by hand', async ({ page }) => {
	await open(page, {
		'Konto.java': `public class Konto {
    private int stand;
    public Konto(int stand) {
        this.stand = stand;
    }
    public int einzahlen(int betrag) {
        stand += betrag;
        System.out.println("Neu: " + stand);
        return stand;
    }
    public void teilen(int durch) {
        stand = stand / durch;
    }
}`,
		'Leer.java': 'public class Leer { }'
	});
	const create = async (type: string, constructor: string, value?: string) => {
		await page.getByRole('button', { name: new RegExp(`^${type} übersetzt$`) }).click({ button: 'right' });
		await page.getByRole('menuitem', { name: constructor }).click();
		if (value) await page.getByRole('dialog').getByRole('textbox').last().fill(value);
		await page.getByRole('dialog').getByRole('button', { name: 'Erzeugen' }).click();
	};
	const object = page.getByRole('button', { name: /^konto1 / });
	const invoke = async (method: RegExp, value: string) => {
		await object.click();
		await page.getByRole('menuitem', { name: method }).click();
		await page.getByRole('dialog').getByRole('textbox').last().fill(value);
		await page.getByRole('dialog').getByRole('button', { name: 'Aufrufen' }).click();
	};

	// Without main there is only this choice. What is there already gets lost.
	await create('Konto', 'new Konto(int stand)', '1');
	await expect(object).toBeVisible();
	await expect(panel(page)).toHaveCount(0);
	await debug(page, 'Eigene Aufrufe debuggen (vorhandene Objekte gehen verloren)');
	await expect(log(page)).toContainText('Der Debugger zeigt ab jetzt jeden Aufruf');
	await expect(object).toHaveCount(0);

	await create('Konto', 'new Konto(int stand)', '5');
	await expect(panel(page)).toContainText('new Konto');
	await expect(current(page)).toContainText('public Konto(int stand)');

	// The object stays, and can be used right there.
	await invoke(/einzahlen/, '7');
	await expect(current(page)).toHaveText('        stand += betrag;');
	await expect(panel(page).getByRole('listitem').filter({ hasText: 'betrag' })).toContainText('7');
	await expect(log(page).locator('.later').first()).toHaveText('Neu: 12\n');
	await press(page, 'Zum Ende');
	await expect(log(page).locator('.later')).toHaveCount(0);
	await expect(log(page)).toContainText('12  (int)');

	await invoke(/teilen/, '0');
	await expect(log(page)).toContainText('ArithmeticException');
	await expect(current(page)).toHaveText('        stand = stand / durch;');

	// Compiling ends it.
	await press(page, 'Übersetzen');
	await expect(object).toHaveCount(0);
	await expect(panel(page)).toHaveCount(0);
	await create('Konto', 'new Konto(int stand)', '2');
	await expect(object).toBeVisible();
	await object.click();
	await page.getByRole('menuitem', { name: 'Entfernen' }).click();
	await expect(panel(page)).toHaveCount(0);

	// Changed code is compiled first, so that it stays on. Also a class without code has a step.
	await page.locator('.cm-content').click();
	await page.keyboard.press('ControlOrMeta+End');
	await page.keyboard.type(' ');
	await debug(page, 'Eigene Aufrufe debuggen');
	await expect(log(page).getByText('Der Debugger zeigt ab jetzt jeden Aufruf')).toHaveCount(2);
	await create('Leer', 'new Leer()');
	await expect(page.getByRole('button', { name: /^leer1 / })).toBeVisible();
	await expect(panel(page)).toContainText('new Leer');
	await press(page, 'Klassendiagramm');
	await create('Konto', 'new Konto(int stand)', '3');
	await expect(panel(page)).toContainText('new Konto');

	// Switched off, the objects are still there.
	await debug(page, 'Eigene Aufrufe nicht mehr debuggen');
	await invoke(/einzahlen/, '4');
	await expect(log(page)).toContainText('7  (int)');
	await expect(panel(page)).toHaveCount(0);
	await expect(object).toBeVisible();
	await debug(page, 'Eigene Aufrufe debuggen');
	await expect(object).toBeVisible();
	await invoke(/einzahlen/, '1');
	await expect(panel(page)).toContainText('Konto.einzahlen');
	await page.screenshot({ path: process.env.SHOT ?? test.info().outputPath('calls.png') });
});

const dot = (page: Page, line: number) => page.locator('.cm-breakpoints .cm-gutterElement').nth(line - 1);
const dots = (page: Page) => page.locator('.cm-breakpoint');
const settled = (page: Page) => expect(panel(page)).toHaveAttribute('aria-busy', 'false');
const live = async (page: Page) => {
	await page.locator('header').getByRole('button', { name: 'Debugger', exact: true }).click();
	await page.getByRole('menuitemradio', { name: 'Live anhalten' }).click();
	await page.keyboard.press('Escape');
};

const LOOP = `import java.util.Scanner;

public class Haupt {
    static int summe;

    public static void main(String[] args) {
        int[] zahlen = {5, 2, 8};
        for (int zahl : zahlen) {
            // dazu
            dazu(zahl);
        }
        System.out.println("Summe " + summe);
        int alter = new Scanner(System.in).nextInt();
        System.out.println("Alter " + alter);
    }

    static void dazu(int zahl) {
        int vorher = summe;
        summe = vorher + zahl;
    }
}`;

test('a red point: the recording begins there', async ({ page }) => {
	await open(page, { 'Haupt.java': LOOP.replace(/.*alter.*\n/g, '') });
	// Next to the head of a method, it goes to the first line in it.
	await dot(page, 15).click();
	await expect(dots(page)).toHaveCount(1);
	await dot(page, 15).hover();
	await page.mouse.move(0, 0);
	await dot(page, 15).hover();
	await expect(dot(page, 15)).toHaveAttribute('title', /Der Debugger beginnt erst ab hier/);
	await debug(page);
	await expect(panel(page)).toContainText('Schritt 1 von');
	await expect(current(page)).toHaveText('        int vorher = summe;');
	await expect(dot(page, 16)).toHaveClass(/cm-breakpoint/);
	await expect(panel(page)).toContainText('Haupt.dazu');
	await press(page, 'Haupt.main Zeile 10');
	await expect(panel(page).getByRole('listitem').filter({ hasText: 'zahlen' })).toContainText('int[3]');
	await expect(panel(page).getByRole('listitem').filter({ hasText: 'summe' })).toContainText('0');
	await press(page, 'Bis diese Methode fertig ist');
	await settled(page);
	await expect(current(page)).toContainText('for (int zahl');
	await press(page, 'Debugger schließen');

	// The point moves along with the code, and can be taken away.
	await page.locator('.cm-line').first().click();
	await page.keyboard.press('Home');
	await page.keyboard.press('Enter');
	await expect(dot(page, 17)).toHaveClass(/cm-breakpoint/);
	await expect(dots(page)).toHaveCount(1);
	await dot(page, 17).click();
	await expect(dots(page)).toHaveCount(0);

	// One that is never reached.
	await page.keyboard.press('Control+End');
	await page.keyboard.press('Enter');
	await page.keyboard.type('class Nie { void nie() { int x = 1; } }');
	await page.keyboard.press('F9');
	await expect(dots(page)).toHaveCount(1);
	await debug(page);
	await expect(log(page)).toContainText('an keinem roten Punkt vorbeigekommen');
});

test('live: the program waits at the red points, and one can go back meanwhile', async ({ page }) => {
	await open(page, { 'Haupt.java': LOOP });
	await live(page);
	await dot(page, 10).click();
	await debug(page);
	await expect(panel(page)).toContainText('Das Programm wartet vor dieser Zeile.');
	await expect(current(page)).toHaveText('            dazu(zahl);');
	await expect(panel(page)).toContainText('Schritt 1 von 1');
	await expect(log(page)).not.toContainText('Summe');

	// Into the method, line by line, and back to what was recorded.
	await press(page, 'Schritt vor');
	await expect(current(page)).toHaveText('        int vorher = summe;');
	await settled(page);
	await expect(panel(page)).toContainText('Schritt 2 von 2');
	await press(page, 'Schritt zurück');
	await expect(panel(page)).toContainText('Schon gelaufen');
	await expect(current(page)).toHaveText('            dazu(zahl);');
	await settled(page);
	await press(page, 'Schritt vor');
	await expect(panel(page)).toContainText('Das Programm wartet vor dieser Zeile.');
	await settled(page);
	await press(page, 'Bis diese Methode fertig ist');
	await expect(current(page)).toContainText('for (int zahl');
	await settled(page);
	await press(page, 'Weiter');
	await expect(current(page)).toHaveText('            dazu(zahl);');
	await expect(panel(page).getByRole('listitem').filter({ hasText: 'zahl' }).first()).toContainText('2');
	await settled(page);
	// Over the call; what is recorded of it stays.
	await press(page, 'Nächste Zeile, ohne in aufgerufene Methoden zu gehen');
	await expect(current(page)).toContainText('for (int zahl');
	await settled(page);

	// Without the point, it runs on until it needs an input. That can be typed as usual.
	await dot(page, 10).click();
	await dot(page, 14).click();
	await press(page, 'Weiter');
	await expect(panel(page)).toContainText('Das Programm läuft');
	await expect(log(page)).toContainText('Summe 15');
	const input = page.getByRole('textbox', { name: /Eingabe/ });
	await input.fill('17');
	await input.press('Enter');
	await expect(panel(page)).toContainText('Das Programm wartet vor dieser Zeile.');
	await expect(panel(page).getByRole('listitem').filter({ hasText: 'alter' })).toContainText('17');
	await press(page, 'Weiter');
	await expect(log(page)).toContainText('Alter 17');
	await expect(panel(page)).not.toContainText('Das Programm wartet');
	await settled(page);
	await press(page, 'Zum Anfang');
	await expect(current(page)).toHaveText('            dazu(zahl);');
});

test('live: stopping, closing the debugger, and a run longer than the recording', async ({ page }) => {
	await open(page, {
		'Haupt.java': `public class Haupt {
    public static void main(String[] args) {
        long summe = 0;
        for (int i = 0; i < 12000; i++) {
            summe += i;
        }
        System.out.println("Summe " + summe);
    }
}`
	});
	await live(page);
	// Without a point, it waits at the first line.
	await debug(page);
	await expect(current(page)).toHaveText('        long summe = 0;');
	await press(page, 'Stopp');
	await expect(log(page)).toContainText('Programm angehalten');
	await expect(page.getByRole('button', { name: 'Ausführen' })).toBeEnabled();
	await expect(log(page)).not.toContainText('Summe');

	await dot(page, 7).click();
	await dot(page, 3).click();
	await debug(page);
	await expect(current(page)).toHaveText('        long summe = 0;');
	await settled(page);
	await press(page, 'Weiter');
	await expect(current(page)).toContainText('"Summe "', { timeout: 60_000 });
	await expect(panel(page)).toContainText('ältere Schritte sind nicht mehr dabei');
	await expect(panel(page).getByRole('listitem').filter({ hasText: 'summe' })).toContainText('71994000');
	await settled(page);
	// It does not wait for somebody who is gone.
	await press(page, 'Debugger schließen');
	await expect(log(page)).toContainText('Summe 71994000');
	await expect(page.getByRole('button', { name: 'Ausführen' })).toBeEnabled();
	await expect(panel(page)).toHaveCount(0);
});
