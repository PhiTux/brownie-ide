import { expect, test, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';

const log = (page: Page) => page.getByRole('log');
const panel = (page: Page) => page.getByRole('region', { name: 'Debugger' });
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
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
	await press(page, 'Debugger starten');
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
	await expect(page.getByRole('navigation', { name: 'Dateien' }).getByRole('button', { name: 'Konto' })).toHaveAttribute('aria-current', 'true');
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
	await press(page, 'Debugger starten');
	await input('0');
	await expect(panel(page)).toContainText('Nach 10000 Schritten endet die Aufzeichnung');
	await press(page, 'Stopp');
	await expect(log(page)).toContainText('Programm angehalten');
	await expect(log(page)).not.toContainText('neu gestartet');
	await press(page, 'Zum Ende');
	await expect(panel(page)).toContainText('Schritt 10000 von 10000');
	await expect(panel(page).getByRole('listitem').filter({ hasText: /int\s*n/ })).toContainText('0');

	// It begins where it went wrong.
	await press(page, 'Debugger starten');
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

	await press(page, 'Debugger starten');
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
	await press(page, 'Debugger starten');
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
	await press(page, 'Debugger starten');
	await expect(log(page)).toContainText('Diesen Lauf kann der Debugger nicht zeigen');
	await press(page, 'Übersetzen');
	await expect(log(page)).toContainText('Übersetzt: 1 Klasse');
});

test('all of the code is replaced while a line is marked', async ({ page }) => {
	const code = 'public class A {\n    public static void main(String[] args) {\n        int x = 1;\n        x++;\n    }\n}';
	await open(page, { 'A.java': code });
	const lines = page.locator('.cm-line');
	const mark = async () => {
		await press(page, 'Debugger starten');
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
