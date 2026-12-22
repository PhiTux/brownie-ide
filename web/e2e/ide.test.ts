import { expect, test, type Page } from '@playwright/test';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { readFileSync } from 'node:fs';

const log = (page: Page) => page.getByRole('log');
const menu = (page: Page, name: string | RegExp) => page.getByRole('menuitem', { name }).click();
const classBox = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^(«.*» )?${name} (übersetzt|nicht übersetzt|Fehler)$`) });
const objectButton = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name} `) });

/** Waits for Java, and for the compilation right after its start. */
async function ready(page: Page) {
	await expect(page.getByRole('status').first()).toHaveText('In diesem Browser gespeichert', { timeout: 40_000 });
}

/** Opens Java files as a project. */
async function open(page: Page, files: Record<string, string>, name = 'Projekt') {
	const entries = Object.entries(files).map(([path, text]) => [`${name}/${path}`, strToU8(text)]);
	await page.goto('/');
	await page.locator('input[type=file]').setInputFiles({ name: `${name}.zip`, mimeType: 'application/zip', buffer: Buffer.from(zipSync(Object.fromEntries(entries))) });
	await ready(page);
}

test('objects: create, call, look into, use as an argument', async ({ page }) => {
	await page.goto('/');
	await page.getByRole('button', { name: 'Formen' }).click();
	await ready(page);

	await classBox(page, 'Form').click({ button: 'right' });
	await expect(page.getByRole('menu')).toContainText('Keine Konstruktoren'); // abstract
	await page.keyboard.press('Escape');

	await classBox(page, 'Kreis').click({ button: 'right' });
	await menu(page, 'new Kreis(String farbe, double radius)');
	await page.getByRole('textbox', { name: 'String farbe' }).fill('rot');
	await page.getByRole('textbox', { name: 'double radius' }).fill('viel');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog')).toContainText('Hier gehört eine Zahl hin');
	await page.getByRole('textbox', { name: 'double radius' }).fill('2');
	await page.keyboard.press('Enter');
	await expect(log(page)).toContainText('kreis1 = new Kreis("rot", 2)');

	await classBox(page, 'Zeichnung').click({ button: 'right' });
	await menu(page, 'new Zeichnung()');
	await objectButton(page, 'zeichnung1').click();
	await menu(page, /fuegeHinzu/);
	await page.getByRole('textbox', { name: 'Form form' }).fill('kreis1');
	await page.keyboard.press('Enter');
	await objectButton(page, 'zeichnung1').click();
	await menu(page, /gibAus/);
	await expect(log(page)).toContainText('rot, Fläche 12.566370614359172');

	await objectButton(page, 'kreis1').click();
	await menu(page, 'Geerbt von Form');
	await menu(page, 'String gibFarbe()');
	await expect(log(page)).toContainText('"rot"  (String)');
	await objectButton(page, 'kreis1').click();
	await menu(page, 'Felder ansehen');
	await expect(page.getByRole('dialog')).toContainText('double radius');
	await expect(page.getByRole('dialog')).toContainText('String farbe');
	await page.keyboard.press('Escape');

	await objectButton(page, 'kreis1').click();
	await menu(page, 'Entfernen');
	await expect(objectButton(page, 'kreis1')).toHaveCount(0);
});

test('a window opens, can be used, and Stopp closes it', async ({ page }) => {
	await page.goto('/');
	await page.getByRole('button', { name: 'Ampel' }).click();
	await ready(page);
	await page.getByRole('button', { name: 'Ausführen' }).click();
	const canvas = page.locator('.java-window canvas');
	await expect(canvas).toBeVisible();
	const red = () => canvas.evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(c.width / 2, c.height * 0.2, 1, 1).data.slice(0, 3)].join());
	await expect.poll(red).toBe('255,0,0');
	const { width, height } = (await canvas.boundingBox())!;
	for (let i = 0; i < 2; i++) await canvas.click({ position: { x: width / 2, y: height - 14 } });
	await expect.poll(red).not.toBe('255,0,0');
	await page.getByRole('button', { name: 'Stopp' }).click();
	await expect(canvas).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Stopp' })).toBeDisabled();
});

test('a mistake is shown at its line and gone when corrected', async ({ page }) => {
	await open(page, { 'Hallo.java': 'public class Hallo {\n    public static void main(String[] args) {\n        System.out.println("Hallo")\n    }\n}\n' });
	await expect(page.locator('.cm-message')).toHaveText("';' erwartet");
	await expect(classBox(page, 'Hallo')).toHaveAccessibleName(/Fehler/);
	await page.getByRole('button', { name: 'Übersetzen' }).click();
	await log(page).getByRole('button', { name: /Hallo\.java:3/ }).click();
	await page.keyboard.press('End');
	await page.keyboard.type(';');
	await expect(page.locator('.cm-message')).toHaveCount(0);
	// "Ausführen" compiles by itself.
	await page.getByRole('button', { name: 'Ausführen' }).click();
	await expect(log(page)).toContainText('Programm beendet');
	await expect(classBox(page, 'Hallo')).toHaveAccessibleName(/ übersetzt/);
});

test('input, an endless loop and an exception', async ({ page }) => {
	await open(page, {
		'Lauf.java': `import java.util.Scanner;
public class Lauf {
    public static void main(String[] args) {
        System.out.println("Hallo " + new Scanner(System.in).nextLine());
    }
    public void endlos() { while (true) { } }
    public void fehler() {
        int[] a = new int[2];
        a[2] = 1;
    }
}`
	});
	await page.getByRole('button', { name: 'Ausführen' }).click();
	await page.getByLabel('Eingabe').fill('Ümit');
	await page.keyboard.press('Enter');
	await expect(log(page)).toContainText('Hallo Ümit');
	await expect(log(page)).toContainText('Programm beendet');

	await classBox(page, 'Lauf').click({ button: 'right' });
	await menu(page, 'new Lauf()');
	await objectButton(page, 'lauf1').click();
	await menu(page, /fehler/);
	await expect(log(page)).toContainText('ArrayIndexOutOfBoundsException');
	await log(page).getByRole('button', { name: /Zeile 9/ }).click();
	await expect(page.locator('.cm-activeLine')).toHaveText('        a[2] = 1;');

	await objectButton(page, 'lauf1').click();
	await menu(page, /endlos/);
	await expect(page.getByRole('status').first()).toHaveText('Programm läuft');
	await page.getByRole('button', { name: 'Stopp' }).click();
	await expect(log(page)).toContainText('Programm angehalten');
	await ready(page);
});

test('new project, new class, rename; all there after a reload', async ({ page }) => {
	await page.goto('/');
	await page.getByRole('button', { name: 'Neues Projekt' }).click();
	await page.getByRole('textbox', { name: 'Name des Projekts' }).fill('Übung 1');
	await page.keyboard.press('Enter');
	await ready(page);
	const create = async (name: string, kind: string) => {
		await page.getByRole('button', { name: 'Neue Klasse' }).click();
		await page.getByLabel('Name der Klasse').fill(name);
		await page.getByLabel('Art').selectOption({ label: kind });
		await page.keyboard.press('Enter');
	};
	await create('2te', 'Klasse');
	await expect(page.getByRole('dialog')).toContainText('beginnt mit einem Buchstaben');
	await page.keyboard.press('Escape');
	await create('Tier', 'Interface');
	await create('Hund', 'Klasse');
	await classBox(page, 'Tier').click({ button: 'right' });
	await menu(page, 'Umbenennen');
	await page.getByLabel('Name der Klasse').fill('Lebewesen');
	await page.keyboard.press('Enter');
	await expect(page.locator('.cm-content')).toContainText('interface Lebewesen');
	await page.getByRole('button', { name: 'Übersetzen' }).click();
	await expect(log(page)).toContainText('Übersetzt: 2 Klassen, keine Fehler');

	await page.reload();
	await ready(page);
	await expect(classBox(page, 'Lebewesen')).toBeVisible();
	await page.getByRole('link', { name: 'Zur Übersicht' }).click();
	await expect(page.getByRole('listitem').filter({ hasText: 'Übung 1' })).toContainText('2 Klassen, heute');
	await page.getByRole('button', { name: 'Mehr zu „Übung 1“' }).click();
	await menu(page, 'Löschen');
	await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
	await expect(page.getByRole('link', { name: 'Übung 1' })).toHaveCount(0);
});

test('a class keeps the place it was dragged to, also in the ZIP', async ({ page }) => {
	const bluej = '#BlueJ package file\npackage.numTargets=1\ntarget1.name=A\ntarget1.type=ClassTarget\ntarget1.x=100\ntarget1.y=50\ntarget1.width=80\ntarget1.height=50\npackage.editor.width=900\n';
	await open(page, { 'A.java': 'public class A { }', 'package.bluej': bluej }, 'Aufgabe');
	const box = (await classBox(page, 'A').boundingBox())!;
	await page.mouse.move(box.x + 30, box.y + 20);
	await page.mouse.down();
	await page.mouse.move(box.x + 90, box.y + 60, { steps: 5 });
	await page.mouse.up();
	await expect(page.getByRole('menu')).toHaveCount(0);
	const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Als ZIP sichern' }).click()]);
	expect(download.suggestedFilename()).toBe('Aufgabe.zip');
	const files = unzipSync(readFileSync(await download.path()));
	const text = Buffer.from(files['Aufgabe/package.bluej']).toString('latin1');
	expect(text).toContain('package.editor.width=900');
	const [x, y] = ['x', 'y'].map((axis) => Number(text.match(new RegExp(`target1\\.${axis}=(\\d+)`))![1]));
	// The first step of the mouse only starts the dragging.
	expect(Math.abs(x - 160)).toBeLessThan(15);
	expect(Math.abs(y - 90)).toBeLessThan(15);
});

test('what is no project is refused with a reason', async ({ page }) => {
	await page.goto('/');
	const choose = (name: string, buffer: Buffer) => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/zip', buffer });
	await choose('kaputt.zip', Buffer.from('kein ZIP'));
	await expect(page.getByRole('alert')).toContainText('kein lesbares ZIP');
	await choose('leer.zip', Buffer.from(zipSync({ 'a.txt': strToU8('a') })));
	await expect(page.getByRole('alert')).toContainText('keine Java-Quelltexte');
});

test('suggestions while typing, also in code with mistakes', async ({ page }) => {
	await open(page, {
		'Lampe.java': `public class Lampe {
    /** Schaltet die Lampe an oder aus. */
    public void schalte(boolean an) { }
    public String gibFarbe() { return "rot"; }
}`,
		'Ampel.java': `public class Ampel {
    private Lampe rot = new Lampe();

    public void weiter() {
        int zahl = "falsch"

    }
}`
	});
	const popup = page.locator('.cm-tooltip-autocomplete');
	// The editor ignores Enter in the first 75 ms, when it was meant for the text.
	const accept = async () => {
		await page.waitForTimeout(150);
		await page.keyboard.press('Enter');
	};
	const code = page.locator('.cm-content');
	await page.getByRole('navigation').getByRole('button', { name: 'Ampel' }).click();
	await page.locator('.cm-line').nth(5).click();

	await page.keyboard.type('        rot.');
	await expect(popup).toContainText('schalte(boolean an)');
	await expect(popup).toContainText('gibFarbe()');
	await page.keyboard.type('sch');
	await expect(page.locator('.cm-completionInfo')).toContainText('Schaltet die Lampe an oder aus.');
	await accept();
	await expect(code).toContainText('rot.schalte()');
	const hint = page.locator('.cm-call-hint');
	await expect(hint.locator('strong')).toHaveText('boolean an');
	await page.keyboard.type('true');
	await page.keyboard.press('Escape');
	await page.keyboard.press('End');
	await page.keyboard.type(';');
	await expect(hint).toHaveCount(0);

	// A class of the JDK brings its import.
	await page.keyboard.press('Enter');
	await page.keyboard.type('ArrayLis');
	await expect(popup.getByRole('option').first()).toContainText('ArrayList');
	await accept();
	await expect(page.locator('.cm-line').first()).toHaveText('import java.util.ArrayList;');
	await page.keyboard.type('<Lampe> liste = new ArrayList<>();');

	// Enter after a whole word is a new line.
	await page.keyboard.press('Enter');
	await page.keyboard.type('zahl');
	await expect(popup).toBeVisible();
	const lines = await page.locator('.cm-line').count();
	await accept();
	await expect(page.locator('.cm-line')).toHaveCount(lines + 1);

	// Deleting letters brings back what they ruled out.
	await page.keyboard.type('; zah'); // the line above has no semicolon
	await expect(popup).toContainText('zahl');
	await page.keyboard.press('Backspace');
	await page.keyboard.press('Backspace');
	await page.keyboard.press('Backspace');
	await page.keyboard.type('ro');
	await expect(popup).toContainText('rot');
	await page.keyboard.press('Backspace');
	await expect(popup).toContainText('return');
	await page.keyboard.press('Escape');
	await page.keyboard.press('Backspace');

	// None in comments.
	await page.keyboard.type('// rot.');
	await page.waitForTimeout(500);
	await expect(popup).toHaveCount(0);
});

test('suggestions while a program runs', async ({ page }) => {
	await open(page, { 'Lauf.java': 'public class Lauf {\n    public static void main(String[] args) { while (true) { } }\n\n}' });
	await page.getByRole('button', { name: 'Ausführen' }).click();
	await expect(page.getByRole('status').first()).toHaveText('Programm läuft');
	await page.locator('.cm-line').nth(2).click();
	await page.keyboard.type('    int x = Math.ma');
	await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('max(');
	await page.getByRole('button', { name: 'Stopp' }).click();
	await expect(log(page)).toContainText('Programm angehalten');
});

test('format and compile with the keyboard, and undo in one step', async ({ page }) => {
	await open(page, { 'A.java': 'public class A {\nint x=1;\nvoid f( ){\nif(x>0)\nx--;\n}\n}\n' });
	const code = page.locator('.cm-content');
	const text = () => code.evaluate((element) => [...element.querySelectorAll('.cm-line')].map((line) => line.textContent).join('\n'));
	await page.locator('.cm-line').nth(1).click();
	await page.keyboard.press('End');
	await page.keyboard.type(' ');
	await page.keyboard.press('Control+Shift+I');
	await expect.poll(text).toBe('public class A {\n    int x = 1;\n    void f() {\n        if (x > 0)\n            x--;\n    }\n}\n');
	await page.keyboard.press('Control+K');
	await expect(log(page)).toContainText('Übersetzt: 1 Klasse');
	await page.keyboard.press('Control+z');
	await expect.poll(text).toBe('public class A {\nint x=1; \nvoid f( ){\nif(x>0)\nx--;\n}\n}\n');
	await page.getByRole('button', { name: 'Formatieren' }).click();
	await expect.poll(text).toContain('    int x = 1;');
});

test('a click on a class shows its code, a right click its menu', async ({ page }) => {
	await open(page, { 'A.java': 'public class A { }', 'B.java': 'public class B { }' });
	await classBox(page, 'B').click();
	await expect(page.locator('.cm-content')).toContainText('class B');
	await expect(page.getByRole('menu')).toHaveCount(0);
	// The menu stays when the button is released.
	const box = (await classBox(page, 'A').boundingBox())!;
	await page.mouse.move(box.x + 20, box.y + 20);
	await page.mouse.down({ button: 'right' });
	await page.waitForTimeout(200);
	await page.mouse.up({ button: 'right' });
	await expect(page.getByRole('menuitem', { name: 'new A()' })).toBeVisible();
	await page.waitForTimeout(300);
	await expect(page.getByRole('menuitem', { name: 'new A()' })).toBeVisible();
	await page.keyboard.press('Escape');
	await classBox(page, 'A').focus();
	await page.keyboard.press('Shift+F10');
	await expect(page.getByRole('menuitem', { name: 'new A()' })).toBeVisible();
});
