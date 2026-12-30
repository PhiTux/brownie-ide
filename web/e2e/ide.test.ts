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
	const name = page.getByRole('textbox', { name: 'Name des Objekts' });
	await expect(page.getByRole('textbox', { name: 'String farbe' })).toBeFocused();
	await expect(name).toHaveValue('kreis1');
	await page.getByRole('textbox', { name: 'String farbe' }).fill('"rot"');
	await page.getByRole('textbox', { name: 'double radius' }).fill('viel');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog')).toContainText('Hier gehört eine Zahl hin');
	await page.getByRole('textbox', { name: 'String farbe' }).fill('rot');
	await page.getByRole('textbox', { name: 'double radius' }).fill('2,5');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog')).toContainText('Text steht in Java in Anführungszeichen');
	await expect(page.getByRole('dialog')).toContainText('Punkt statt des Kommas');
	await page.getByRole('textbox', { name: 'String farbe' }).fill('„rot“'); // as an iPad types it
	await page.getByRole('textbox', { name: 'double radius' }).fill('2');
	await page.keyboard.press('Enter');
	await expect(log(page)).toContainText('Kreis kreis1 = new Kreis("rot", 2);');

	await classBox(page, 'Zeichnung').click({ button: 'right' });
	await menu(page, 'new Zeichnung()');
	await expect(name).toBeFocused(); // no parameters
	await expect(name).toHaveValue('zeichnung1');
	await page.keyboard.type('1a'); // in place of the suggestion
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog')).toContainText('kein Java-Schlüsselwort');
	await name.fill('kreis1');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog')).toContainText('gibt es schon');
	await name.fill('bild');
	await page.keyboard.press('Enter');
	await expect(log(page)).toContainText('Zeichnung bild = new Zeichnung();');
	await objectButton(page, 'bild').click();
	await menu(page, /fuegeHinzu/);
	await page.getByRole('textbox', { name: 'Form form' }).fill('bild');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog')).toContainText('bild ist kein Objekt vom Typ Form');
	await page.getByRole('textbox', { name: 'Form form' }).fill('kreis1');
	await page.keyboard.press('Enter');
	await objectButton(page, 'bild').click();
	await menu(page, /gibAus/);
	await expect(log(page)).toContainText('rot, Fläche 12.566370614359172');

	await objectButton(page, 'kreis1').click();
	await menu(page, 'Geerbt von Form');
	await menu(page, 'String gibFarbe()');
	await expect(log(page)).toContainText('"rot"  (String)');
	await objectButton(page, 'kreis1').click();
	await menu(page, 'Inspizieren');
	const fields = page.getByRole('region', { name: 'Felder von kreis1' });
	await expect(fields).toContainText('double radius');
	await expect(fields).toContainText('String farbe');
	await fields.getByRole('button', { name: 'Schließen' }).click();
	await expect(fields).toHaveCount(0);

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
	await expect(page.getByRole('button', { name: 'Stopp' })).toHaveCount(0);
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
	// The field is only there while the program waits, and one can type right away.
	const input = page.getByLabel('Eingabe');
	await expect(input).toHaveCount(0);
	await page.getByRole('button', { name: 'Ausführen' }).click();
	await expect(input).toBeFocused();
	await expect(page.getByRole('status').first()).toHaveText('Programm wartet auf eine Eingabe');
	await page.keyboard.type('Ümit');
	await page.keyboard.press('Enter');
	await expect(log(page)).toContainText('Hallo Ümit');
	await expect(log(page)).toContainText('Programm beendet');
	await expect(input).toHaveCount(0);

	await classBox(page, 'Lauf').click({ button: 'right' });
	await menu(page, 'new Lauf()');
	await page.keyboard.press('Enter');
	await objectButton(page, 'lauf1').click();
	await menu(page, /fehler/);
	await expect(log(page)).toContainText('ArrayIndexOutOfBoundsException');
	await log(page).getByRole('button', { name: /Zeile 9/ }).click();
	await expect(page.locator('.cm-activeLine')).toHaveText('        a[2] = 1;');

	await objectButton(page, 'lauf1').click();
	await menu(page, /endlos/);
	await expect(page.getByRole('status').first()).toHaveText('Programm läuft');
	await expect(input).toHaveCount(0);
	await page.getByRole('button', { name: 'Stopp' }).click();
	await expect(log(page)).toContainText('Programm angehalten');
	await ready(page);
});

test('several inputs, with a pause between them, and stopping while it waits', async ({ page }) => {
	await open(page, {
		'Summe.java': `import java.util.Scanner;
public class Summe {
    public static void main(String[] args) throws Exception {
        Scanner in = new Scanner(System.in);
        System.out.print("a: ");
        int a = in.nextInt();
        System.out.print("b: ");
        int b = in.nextInt();
        System.out.println("Summe " + (a + b));
        Thread.sleep(2000);
        System.out.print("noch was? ");
        in.next();
    }
}`
	});
	const input = page.getByLabel('Eingabe');
	for (let run = 0; run < 2; run++) {
		await page.getByRole('button', { name: 'Ausführen' }).click();
		await expect(log(page)).toContainText('a:');
		await expect(input).toBeFocused();
		await page.keyboard.type('20');
		await page.keyboard.press('Enter');
		await expect(log(page)).toContainText('b:');
		await expect(input).toBeFocused();
		await page.keyboard.press('Enter'); // an empty line is no number, so it still waits
		await page.waitForTimeout(400);
		await expect(input).toBeFocused();
		await page.keyboard.type('22');
		await page.keyboard.press('Enter');
		await expect(log(page)).toContainText('Summe 42');
		await expect(input).toHaveCount(0, { timeout: 1200 }); // it sleeps
		await expect(input).toBeVisible();
		await page.getByRole('button', { name: 'Stopp' }).click();
		await expect(log(page)).toContainText('Programm angehalten');
		await expect(input).toHaveCount(0);
		await ready(page);
		await page.getByRole('button', { name: 'Leeren' }).click();
	}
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
	await expect(page.getByRole('listitem').filter({ hasText: 'Übung 1' })).toContainText(/2 Klassen\s*Letzte Änderung: heute/);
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

test('the fields of an object stay open and follow what happens to it', async ({ page }) => {
	await open(page, {
		'Punkt.java': 'public class Punkt { int x = 1; }',
		'Zaehler.java': `public class Zaehler {
    private int stand; private Punkt punkt = new Punkt();
    public void hoch() { stand++; }
    public void neu() { punkt = new Punkt(); punkt.x = 42; }
    public void lange() { while (true) { stand++; pause(); } }
    private void pause() { try { Thread.sleep(1); } catch (InterruptedException e) { throw new RuntimeException(e); } }
}`
	});
	await expect(page.getByRole('button', { name: 'Ausführen' })).toHaveCount(0); // no main
	await expect(page.getByRole('button', { name: 'Stopp' })).toHaveCount(0);
	await classBox(page, 'Zaehler').click({ button: 'right' });
	await menu(page, 'new Zaehler()');
	await page.keyboard.press('Enter');
	const object = objectButton(page, 'zaehler1');
	await object.dblclick();
	const fields = page.getByRole('region', { name: 'Felder von zaehler1' });
	const row = (name: string) => fields.locator('dl > div').filter({ hasText: name });
	await expect(row('stand')).toContainText('0');
	await expect(page.getByRole('menu')).toHaveCount(0);
	// Right above the object.
	const [above, below] = [(await fields.boundingBox())!, (await object.boundingBox())!];
	expect(Math.abs(above.y + above.height + 8 - below.y)).toBeLessThan(2);
	expect(Math.abs(above.x - below.x)).toBeLessThan(2);

	await object.click({ button: 'right' });
	await menu(page, 'void hoch()');
	await expect(row('stand')).toContainText('1');
	await fields.getByRole('button', { name: /Punkt/ }).click();
	const inner = page.getByRole('region', { name: 'Felder von zaehler1.punkt' });
	await expect(inner).toContainText('1');
	await object.click({ button: 'right' });
	await menu(page, 'void neu()'); // another object in the same field
	await expect(inner).toContainText('42');
	await inner.getByRole('button', { name: 'Zurück' }).click();

	await object.click({ button: 'right' });
	await menu(page, 'void lange()');
	const stand = async () => Number((await row('stand').locator('dd').textContent())!.replace(/\D/g, ''));
	await expect.poll(stand).toBeGreaterThan(20);
	const before = await stand();
	await expect.poll(stand).not.toBe(before);
	await page.getByRole('button', { name: 'Stopp' }).click();
	await expect(page.getByRole('button', { name: 'Stopp' })).toHaveCount(0);
	await expect(fields).toBeVisible();
});

test('the output follows new text, but not while one reads further up', async ({ page }) => {
	await open(page, {
		'Viel.java': `public class Viel {
    public static void main(String[] args) throws Exception {
        for (int i = 0; ; i++) { System.out.println("Zeile " + i); Thread.sleep(20); }
    }
}`
	});
	const rest = () => log(page).evaluate((list) => Math.round(list.scrollHeight - list.clientHeight - list.scrollTop));
	const top = () => log(page).evaluate((list) => list.scrollTop);
	await page.getByRole('button', { name: 'Ausführen' }).click();
	await expect(log(page)).toContainText('Zeile 40');
	await expect.poll(top).toBeGreaterThan(300);
	expect(await rest()).toBeLessThan(80);
	await log(page).hover();
	await page.mouse.wheel(0, -200);
	await expect.poll(rest).toBeGreaterThan(250);
	const reading = await top();
	await page.waitForTimeout(500);
	expect(await top()).toBe(reading);
	// Firefox goes one page at most each time.
	await expect.poll(async () => (await page.mouse.wheel(0, 1000), rest()), { intervals: [80] }).toBeLessThan(80);
	await page.waitForTimeout(500);
	expect(await rest()).toBeLessThan(80);
	await page.getByRole('button', { name: 'Stopp' }).click();
	await expect.poll(rest).toBeLessThanOrEqual(1);
});

test('the parts of the window can be made larger and smaller', async ({ page }) => {
	await open(page, { 'A.java': 'public class A { }' });
	const width = async () => (await page.locator('.diagram').boundingBox())!.width;
	const height = async () => (await log(page).boundingBox())!.height;
	const drag = async (name: string, x: number, y: number) => {
		const bar = (await page.getByRole('separator', { name }).boundingBox())!;
		const [fromX, fromY] = [bar.x + bar.width / 2, bar.y + bar.height / 2];
		await page.mouse.move(fromX, fromY);
		await page.mouse.down();
		await page.mouse.move(fromX + x, fromY + y, { steps: 5 });
		await page.mouse.up();
	};
	const [oldWidth, oldHeight] = [await width(), await height()];
	await drag('Breite des Klassendiagramms ändern', 150, 0);
	await drag('Höhe von Code und Ausgabe ändern', 0, -90);
	const near = async () => {
		expect(Math.abs((await width()) - oldWidth - 150)).toBeLessThan(3);
		expect(Math.abs((await height()) - oldHeight - 90)).toBeLessThan(3);
	};
	await near();
	await page.reload();
	await ready(page);
	await near();
	await drag('Breite des Klassendiagramms ändern', -2000, 0);
	expect(await width()).toBeGreaterThan(270);
	await page.getByRole('separator', { name: 'Breite des Klassendiagramms ändern' }).dblclick();
	expect(Math.abs((await width()) - oldWidth)).toBeLessThan(3);
});

/** Drops files on the page, as if from the desktop. */
async function drop(page: Page, target: string, files: Record<string, string | Uint8Array>) {
	const data = await page.evaluateHandle(
		(files) => {
			const transfer = new DataTransfer();
			for (const [name, bytes] of files) transfer.items.add(new File([new Uint8Array(bytes)], name));
			return transfer;
		},
		Object.entries(files).map(([name, data]) => [name, [...(typeof data === 'string' ? strToU8(data) : data)]] as const)
	);
	await page.locator(target).dispatchEvent('dragover', { dataTransfer: data });
	await expect(page.getByText(/Projekt hier ablegen/)).toBeVisible();
	await page.locator(target).dispatchEvent('drop', { dataTransfer: data });
	await expect(page.getByText(/Projekt hier ablegen/)).toHaveCount(0);
}

test('BlueJ projects are dropped on the overview and into an open project', async ({ page }) => {
	const bluej = 'target1.name=Hund\ntarget1.x=40\ntarget1.y=40\n';
	await page.goto('/');
	await page.getByRole('button', { name: 'Neues Projekt' }).waitFor();
	await drop(page, 'body', { 'package.bluej': bluej, 'Hund.java': 'public class Hund { }', 'README.TXT': 'Hallo' });
	await ready(page);
	await expect(classBox(page, 'Hund')).toBeVisible();

	// A ZIP, dropped on the code: it must not land in there.
	const zip = zipSync({ 'Zoo/Katze.java': strToU8('public class Katze { int neu; }'), 'Zoo/Hund.java': strToU8('public class Hund { int neu; }'), 'Zoo/daten.txt': strToU8('eins') });
	await drop(page, '.cm-content', { 'Zoo.zip': zip });
	const dialog = page.getByRole('dialog', { name: 'Diese Dateien gibt es schon' });
	await expect(dialog.getByRole('listitem')).toHaveText(['Hund.java']);
	await dialog.getByRole('button', { name: 'Vorhandene behalten' }).click();
	await expect(classBox(page, 'Katze')).toBeInViewport({ ratio: 1 });
	await classBox(page, 'Hund').click();
	await expect(page.locator('.cm-content')).toHaveText('public class Hund { }');
	await expect(log(page)).toContainText('1 Klasse eingefügt');

	// Single files, one of which reads what came with the ZIP.
	await drop(page, '.diagram', { 'Leser.java': 'public class Leser { public static void main(String[] a) throws Exception { System.out.println(java.nio.file.Files.readString(java.nio.file.Path.of("daten.txt")) + "!"); } }' });
	await expect(classBox(page, 'Leser')).toBeVisible();
	await page.getByRole('button', { name: 'Ausführen' }).click();
	await expect(log(page)).toContainText('eins!');

	// Everything can be deleted again, also for the program.
	const others = page.getByRole('list', { name: 'Weitere Dateien' });
	await expect(others.getByRole('listitem')).toHaveText(['daten.txt', 'README.TXT']);
	for (const name of ['README.TXT', 'daten.txt']) {
		await others.getByRole('button', { name: `${name} löschen` }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
	}
	await expect(others).toHaveCount(0);
	await expect(page.getByRole('navigation', { name: 'Dateien' })).not.toContainText('README');
	await page.getByRole('button', { name: 'Ausführen' }).click();
	await expect(log(page)).toContainText('NoSuchFileException');

	// A library: the classes that use it have to be compiled again.
	await drop(page, '.diagram', { 'leer.jar': zipSync({ 'a.txt': strToU8('a') }), 'Maus.java': 'public class Maus { }' });
	await expect(others.getByRole('listitem')).toHaveText(['leer.jar']);
	await others.getByRole('button', { name: 'leer.jar löschen' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
	await expect(classBox(page, 'Katze')).toHaveAccessibleName(/nicht übersetzt/);
	await page.getByRole('button', { name: 'Übersetzen' }).click();
	await expect(classBox(page, 'Katze')).toHaveAccessibleName('Katze übersetzt');
});

test('new classes come to a free place on the screen, and an arrow makes them inherit', async ({ page }) => {
	await open(page, { 'Tier.java': 'public class Tier {\n}\n', 'Hund.java': 'public class Hund {\n}\n' });
	const area = (await page.locator('.diagram').boundingBox())!;
	const create = async (name: string) => {
		await page.getByRole('textbox', { name: 'Name der Klasse' }).fill(name);
		await page.keyboard.press('Enter');
		await expect(classBox(page, name)).toBeVisible();
	};
	const apart = async (names: string[]) => {
		const boxes = await Promise.all(names.map(async (name) => (await classBox(page, name).boundingBox())!));
		for (const a of boxes) {
			expect(a.x >= area.x && a.y >= area.y && a.x + a.width <= area.x + area.width && a.y + a.height <= area.y + area.height).toBe(true);
			for (const b of boxes) expect(a === b || a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
		}
	};
	// Away from where the classes are.
	await page.mouse.move(area.x + 20, area.y + 20);
	await page.mouse.down();
	await page.mouse.move(area.x + 420, area.y + 320, { steps: 4 });
	await page.mouse.up();
	await page.getByRole('button', { name: 'Neue Klasse' }).click();
	await create('Eins');
	await apart(['Eins']);
	await page.getByRole('button', { name: 'Alles zeigen' }).click();
	await expect(classBox(page, 'Tier')).toBeInViewport();
	await page.waitForTimeout(400);

	// Where the right click was.
	const spot = { x: area.x + 30, y: area.y + area.height - 170 };
	await page.mouse.click(spot.x, spot.y, { button: 'right' });
	await menu(page, 'Neue Klasse');
	await create('Zwei');
	const box = (await classBox(page, 'Zwei').boundingBox())!;
	expect(Math.hypot(box.x - spot.x, box.y - spot.y)).toBeLessThan(120);
	await apart(['Tier', 'Hund', 'Eins', 'Zwei']);

	const inherit = page.getByRole('button', { name: /^Vererbung/ });
	await inherit.click();
	const note = page.locator('.diagram > p:not(.hint)');
	await expect(note).toHaveText('Wähle die abgeleitete Klasse aus');
	await expect(page.locator('.diagram > svg')).toHaveCount(0);
	await classBox(page, 'Hund').click();
	await expect(note).toHaveText('Wähle die Superklasse aus');
	await page.mouse.move(area.x + 200, area.y + 30);
	const at = (await note.boundingBox())!;
	expect(Math.hypot(at.x - area.x - 200, at.y - area.y - 30)).toBeLessThan(40);
	await expect(page.locator('.diagram > svg path').last()).toHaveAttribute('d', / L200 30 /);
	await classBox(page, 'Tier').click();
	await expect(page.locator('.cm-line').first()).toHaveText('public class Hund extends Tier {');
	await expect(inherit).toHaveAttribute('aria-pressed', 'false');
	await inherit.click();
	await classBox(page, 'Tier').click();
	await classBox(page, 'Hund').click();
	await expect(page.locator('.hint')).toContainText('erbt selbst schon');
	await page.keyboard.press('Escape');
	await expect(inherit).toHaveAttribute('aria-pressed', 'false');
	// A click shows the code again.
	await classBox(page, 'Tier').click();
	await expect(page.locator('.cm-line').first()).toHaveText('public class Tier {');
});

test('a class can be put anywhere in the diagram, and the others stay', async ({ page }) => {
	await open(page, { 'A.java': 'public class A { }', 'B.java': 'public class B { }' });
	const area = (await page.locator('.diagram').boundingBox())!;
	const other = (await classBox(page, 'B').boundingBox())!;
	// Left of and above where the diagram began, then to the right.
	for (const [x, y] of [[80, 40], [area.width - 80, 40], [80, area.height - 100]]) {
		const box = (await classBox(page, 'A').boundingBox())!;
		const [fromX, fromY] = [box.x + box.width / 2, box.y + box.height / 2];
		await page.mouse.move(fromX, fromY);
		await page.mouse.down();
		await page.mouse.move(area.x + x, area.y + y, { steps: 20 });
		await page.mouse.up();
		await expect(async () => {
			const now = (await classBox(page, 'A').boundingBox())!;
			// The first step of the mouse only starts the dragging.
			expect(Math.abs(now.x + now.width / 2 - area.x - x)).toBeLessThan(25);
			expect(Math.abs(now.y + now.height / 2 - area.y - y)).toBeLessThan(25);
		}).toPass({ timeout: 3000 });
		expect(await classBox(page, 'B').boundingBox()).toEqual(other);
	}
});

test('what is no project is refused with a reason', async ({ page }) => {
	await page.goto('/');
	const choose = (name: string, buffer: Buffer) => page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/zip', buffer });
	await choose('kaputt.zip', Buffer.from('kein ZIP'));
	await expect(page.getByRole('alert')).toContainText('kein lesbares ZIP');
	await choose('leer.zip', Buffer.from(zipSync({ 'a.txt': strToU8('a') })));
	await expect(page.getByRole('alert')).toContainText('keine Quelltexte in Java oder Python');
});

test('suggestions for methods of superclasses and interfaces', async ({ page }) => {
	await open(page, {
		'Form.java': `public abstract class Form {
    protected String name;
    /** Wie groß sie ist. */
    public abstract double berechneFlaeche(int stellen);
    protected abstract void male(String farbe);
    public void bewege() { }
    public final void bleibe() { }
}`,
		'Kreis.java': `public class Kreis extends Form implements java.awt.event.ActionListener {
    private int radius;

}`
	});
	const popup = page.locator('.cm-tooltip-autocomplete');
	const accept = async () => {
		await page.waitForTimeout(150);
		await page.keyboard.press('Enter');
	};
	const code = () => page.locator('.cm-content').evaluate((content) => [...content.querySelectorAll('.cm-line')].map((line) => line.textContent).join('\n'));
	await classBox(page, 'Kreis').click();
	await page.locator('.cm-line').nth(2).click();

	// Without a word, those that are still missing come first.
	await page.keyboard.type('    ');
	await page.keyboard.press('Control+Space');
	await expect(popup.getByRole('option').first()).toBeVisible();
	await expect(popup).toContainText('male(String farbe)');
	await expect(popup).toContainText('actionPerformed(ActionEvent)');
	await expect(popup).toContainText('bewege()');
	await expect(popup).not.toContainText('bleibe()');
	await page.keyboard.press('Escape');

	await page.keyboard.type('ber');
	await expect(popup.getByRole('option').first()).toContainText('berechneFlaeche(int stellen)');
	await expect(page.locator('.cm-completionInfo')).toContainText('Wie groß sie ist.');
	await accept();
	await page.keyboard.type('return 1;');
	expect(await code()).toContain('    @Override\n    public double berechneFlaeche(int stellen) {\n        return 1;\n    }');

	// Who has begun to write it gets the rest.
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.type('protected void mal');
	await expect(popup.getByRole('option').first()).toContainText('male(String farbe)');
	await accept();
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.type('action');
	await expect(popup.getByRole('option').first()).toContainText('actionPerformed');
	await accept();
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('End');
	await page.keyboard.press('Enter');
	await page.keyboard.type('bew');
	await expect(popup.getByRole('option').first()).toContainText('bewege()');
	await accept();
	const written = await code();
	expect(written).toContain('    @Override\n    protected void male(String farbe) {\n');
	expect(written).toContain('import java.awt.event.ActionEvent;');
	expect(written).toContain('    public void actionPerformed(ActionEvent e) {');
	expect(written).toContain('        super.bewege();');
	expect(written.match(/protected void/g)).toHaveLength(1);
	await page.getByRole('button', { name: 'Übersetzen' }).click();
	await expect(log(page)).toContainText('Übersetzt: 2 Klassen, keine Fehler');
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
	await classBox(page, 'Ampel').click();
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

test('files that are no classes are renamed and deleted at their tabs', async ({ page }) => {
	const read = 'public class Leser { public static void main(String[] a) throws Exception { System.out.println(java.nio.file.Files.readString(java.nio.file.Path.of("neu.csv")) + "!"); } }';
	await open(page, { 'Leser.java': read, 'alt.txt': 'eins', 'README.TXT': 'Hallo' });
	const tabs = page.getByRole('navigation', { name: 'Dateien' });
	await page.getByRole('list', { name: 'Weitere Dateien' }).getByRole('button', { name: 'alt.txt', exact: true }).click();
	await tabs.getByRole('button', { name: 'alt.txt', exact: true }).click({ button: 'right' });
	await menu(page, 'Umbenennen');
	const name = page.getByRole('textbox', { name: 'Name der Datei' });
	for (const [text, problem] of [
		['Neu.java', 'Endung passt nicht'],
		['readme.txt', 'gibt es schon'],
		['a/b.txt', 'geht nicht']
	]) {
		await name.fill(text);
		await page.keyboard.press('Enter');
		await expect(page.getByRole('dialog')).toContainText(problem);
	}
	await name.fill('neu.csv');
	await page.keyboard.press('Enter');
	await expect(tabs.getByRole('button', { name: 'neu.csv', exact: true })).toHaveAttribute('aria-current', 'true');
	await expect(page.locator('.cm-content')).toHaveText('eins');
	await page.getByRole('button', { name: 'Ausführen' }).click();
	await expect(log(page)).toContainText('eins!');

	await page.getByRole('list', { name: 'Weitere Dateien' }).getByRole('button', { name: 'README.TXT', exact: true }).click();
	await tabs.getByRole('button', { name: 'README.TXT', exact: true }).click({ button: 'right' });
	await menu(page, 'Löschen');
	await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
	await expect(tabs).not.toContainText('README');
});

test('tabs are opened by the user, and can be closed', async ({ page }) => {
	await open(page, { 'A.java': 'public class A { }', 'B.java': 'public class B { }', 'C.java': 'public class C { }' });
	const tabs = page.getByRole('navigation', { name: 'Dateien' });
	const tab = (name: string) => tabs.getByRole('button', { name, exact: true });
	await expect(tabs.getByRole('button')).toHaveCount(0);
	await expect(page.getByText('Wähle links eine Klasse.')).toBeVisible();
	for (const name of ['B', 'A', 'C']) await classBox(page, name).click();
	await expect(tabs).toHaveText(/B\s*A\s*C/);
	// A class with another name keeps its place.
	await classBox(page, 'A').click({ button: 'right' });
	await menu(page, 'Umbenennen');
	await page.getByLabel('Name der Klasse').fill('Neu');
	await page.keyboard.press('Enter');
	await expect(tabs).toHaveText(/B\s*Neu\s*C/);
	await expect(tab('Neu')).toHaveAttribute('aria-current', 'true');
	// The next one is shown, or the one before.
	await tabs.getByRole('button', { name: 'Neu schließen' }).click();
	await expect(tab('C')).toHaveAttribute('aria-current', 'true');
	await tab('C').click({ button: 'middle' });
	await expect(page.locator('.cm-content')).toContainText('class B');
	await tabs.getByRole('button', { name: 'B schließen' }).click();
	await expect(page.getByText('Wähle links eine Klasse.')).toBeVisible();
	await classBox(page, 'C').click();
	await expect(page.locator('.cm-content')).toContainText('class C');
	await expect(tabs).toHaveText(/^\s*C\s*$/);
	// Of a single class, one wants to see the code.
	await open(page, { 'Allein.java': 'public class Allein { }', 'notiz.txt': 'eins' }, 'Eins');
	await expect(tab('Allein')).toHaveAttribute('aria-current', 'true');
});

test('blocks in the code have colours, unless they are switched off', async ({ page }) => {
	await open(page, { 'A.java': 'public class A {\n    void f(int x) {\n        if (x > 0) {\n            x--;\n        }\n    }\n}\n' });
	const boxes = page.locator('.cm-scope');
	await expect(boxes).toHaveCount(3);
	// Only what is between the braces, not the head of the method.
	const filled = (line: number, column: number) =>
		page.locator('.cm-scope-method path').evaluate(
			(path: SVGPathElement, { line, column }) => {
				const text = document.createTreeWalker(document.querySelectorAll('.cm-line')[line], NodeFilter.SHOW_TEXT);
				const range = document.createRange();
				// The middle of a letter, across the pieces that the colours make of a line.
				for (let left = column; text.nextNode(); left -= text.currentNode.textContent!.length) {
					if (left >= text.currentNode.textContent!.length) continue;
					range.setStart(text.currentNode, left);
					range.setEnd(text.currentNode, left + 1);
					break;
				}
				const letter = range.getBoundingClientRect();
				const box = path.ownerSVGElement!.getBoundingClientRect();
				return path.isPointInFill(new DOMPoint(letter.x + letter.width / 2 - box.x, letter.y + letter.height / 2 - box.y));
			},
			{ line, column }
		);
	// "    void f(int x) {" up to the brace, the lines inside, and "    }".
	for (const [line, column, inside] of [[1, 4, false], [1, 18, false], [2, 8, true], [3, 12, true], [4, 8, true], [5, 3, true], [5, 4, false], [6, 0, false]] as const) expect(await filled(line, column), `${line}:${column}`).toBe(inside);
	// It begins right after the brace, on the same line.
	const [method, head, end] = await Promise.all([page.locator('.cm-scope-method').boundingBox(), page.locator('.cm-line').nth(1).boundingBox(), page.locator('.cm-line').nth(5).boundingBox()]);
	expect(Math.abs(method!.y - head!.y)).toBeLessThan(2);
	expect(Math.abs(method!.y + method!.height - end!.y - end!.height)).toBeLessThan(2);
	await page.getByRole('button', { name: 'Einstellungen' }).click();
	await page.getByRole('menuitemradio', { name: 'Aus', exact: true }).click();
	await expect(boxes).toHaveCount(0);
	await page.reload();
	await ready(page);
	await expect(page.locator('.cm-line').first()).toBeVisible();
	await expect(boxes).toHaveCount(0);
});

test('the code can be made larger and smaller', async ({ page }) => {
	await open(page, { 'A.java': `public class A {\n    void f() {\n        int x;\n    }\n}\n${'// Zeile\n'.repeat(80)}` });
	const line = page.locator('.cm-line').nth(2);
	const height = async () => (await line.boundingBox())!.height;
	const percent = page.getByRole('button', { name: /zurück auf 100 %/ });
	const before = await height();
	await page.getByRole('button', { name: /^Größer/ }).click();
	await expect(percent).toHaveText('110 %');
	await expect.poll(height).toBeCloseTo(before * 1.1, 0);
	await line.click();
	await page.keyboard.press('Control++');
	await expect(percent).toHaveText('125 %');
	await page.keyboard.press('Control+-');
	await page.keyboard.press('Control+-');
	await page.keyboard.press('Control+-');
	await expect(percent).toHaveText('90 %');
	await line.hover();
	await page.keyboard.down('Control');
	for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100);
	await page.keyboard.up('Control');
	await expect(percent).toHaveText('150 %');
	// The coloured blocks and the numbers go along.
	const together = () => expect(async () => {
		const [box, number, code] = await Promise.all([page.locator('.cm-scope-method').boundingBox(), page.locator('.cm-lineNumbers .cm-gutterElement', { hasText: /^3$/ }).boundingBox(), line.boundingBox()]);
		expect(Math.abs(number!.y - code!.y)).toBeLessThan(2);
		expect(Math.abs(box!.y - (code!.y - code!.height))).toBeLessThan(2);
		expect(Math.abs(box!.height - 3 * code!.height)).toBeLessThan(2);
	}).toPass({ timeout: 5000 });
	await together();
	await page.reload();
	await expect(percent).toHaveText('150 %');
	await percent.click();
	await expect(percent).toHaveText('100 %');
	await expect.poll(height).toBeCloseTo(before, 0);
	await together();
	// Also in sizes it had before, and if all lines fit in.
	await line.click();
	await page.keyboard.press('Control+a');
	await page.keyboard.insertText('public class A {\n    void f() {\n        int x;\n    }\n}\n');
	for (const key of ['+', '+', '-', '-', '-', '+']) {
		await page.keyboard.press(`Control+${key}`);
		await together();
	}
	await page.keyboard.type('// noch da');
	await expect(page.locator('.cm-content')).toContainText('// noch da');
});

test('full screen, also on the way back to the overview', async ({ page, browserName }) => {
	await open(page, { 'A.java': 'public class A { }' });
	const full = () => page.evaluate(() => !!document.fullscreenElement);
	await page.getByRole('button', { name: 'Vollbild', exact: true }).click();
	const leave = page.getByRole('button', { name: 'Vollbild beenden' });
	await expect(leave).toBeVisible();
	expect(await full()).toBe(true);
	// Escape ends it, but first it closes what is open. In Firefox, the page does not get the key.
	await page.locator('.cm-content').click();
	await page.keyboard.press('Control+f');
	await expect(page.locator('.cm-find')).toBeVisible();
	await page.keyboard.press('Escape');
	if (browserName === 'chromium') {
		await expect(page.locator('.cm-find')).toHaveCount(0);
		expect(await full()).toBe(true);
		await page.keyboard.press('Escape');
	}
	await expect.poll(full).toBe(false);
	await page.getByRole('button', { name: 'Vollbild', exact: true }).click();
	await expect.poll(full).toBe(true);
	await page.getByRole('link', { name: 'Zur Übersicht' }).click();
	await expect(page.getByRole('heading', { name: 'Java und Python' })).toBeVisible();
	await leave.click();
	await expect(leave).toHaveCount(0);
	await expect.poll(full).toBe(false);
	await expect(page.getByRole('button', { name: 'Vollbild' })).toHaveCount(0);
});

test('finding and replacing in the code', async ({ page }) => {
	await open(page, { 'A.java': 'public class A {\n    int zahl = 1;\n    int Zahl2 = zahl + zahl;\n}' });
	await page.locator('.cm-content').click();
	await page.keyboard.press('Control+f');
	const bar = page.getByRole('search');
	const find = bar.getByRole('searchbox', { name: 'Suchen' });
	await expect(find).toBeFocused();
	await page.keyboard.type('zahl');
	await expect(bar.getByRole('status')).toHaveText(/ von 4$/);
	await expect(page.locator('.cm-searchMatch')).toHaveCount(4);
	await bar.getByRole('button', { name: 'Groß- und Kleinschreibung beachten' }).click();
	await expect(bar.getByRole('status')).toHaveText(/ von 3$|^3$/);
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await expect(bar.getByRole('status')).toHaveText(/ von 3$/);
	await bar.getByRole('searchbox', { name: 'Ersetzen durch' }).fill('wert');
	await bar.getByRole('button', { name: 'Alle ersetzen' }).click();
	await expect(page.locator('.cm-content')).toContainText('int Zahl2 = wert + wert;');
	await expect(bar.getByRole('status')).toHaveText('Kein Treffer');

	// With groups, also in what replaces it.
	await bar.getByRole('button', { name: 'Regulärer Ausdruck' }).click();
	await find.fill('(wert');
	await expect(bar.getByRole('status')).toHaveText('Ungültig');
	await find.fill('(wert) \\+ \\w+');
	await expect(bar.getByRole('status')).toHaveText('1 von 1');
	await bar.getByRole('searchbox', { name: 'Ersetzen durch' }).fill('$1 * 2');
	await bar.getByRole('button', { name: 'Ersetzen', exact: true }).click();
	await expect(page.locator('.cm-content')).toContainText('int Zahl2 = wert * 2;');
	await find.focus();
	await page.keyboard.press('Escape');
	await expect(bar).toHaveCount(0);
	await expect(page.locator('.cm-content')).toBeFocused();
});
