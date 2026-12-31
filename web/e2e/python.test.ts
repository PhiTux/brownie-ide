import { expect, test, type Page } from '@playwright/test';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { readFileSync } from 'node:fs';

// Packages other than pygame come from the server, which gets them from
// jsDelivr, or from a directory: BROWNIE_PACKAGES.

const log = (page: Page) => page.getByRole('log');
const prompt = (page: Page) => page.getByRole('textbox', { name: 'Python-Eingabe' });
const files = (page: Page) => page.getByRole('navigation', { name: 'Dateien' });
const file = (page: Page, name: string) => files(page).getByRole('button', { name, exact: true });
const editor = (page: Page) => page.locator('.cm-content');
const run = (page: Page) => page.getByRole('button', { name: 'Ausführen' }).click();
const finished = (page: Page) => expect(log(page)).toContainText('Programm beendet', { timeout: 40_000 });
const debugPanel = (page: Page) => page.getByRole('region', { name: 'Debugger' });

async function ready(page: Page) {
	await expect(prompt(page)).toBeVisible({ timeout: 40_000 });
}
async function open(page: Page, files: Record<string, string>) {
	const entries = Object.entries(files).map(([path, text]) => [`Projekt/${path}`, strToU8(text)]);
	await page.goto('/');
	await page.locator('input[type=file]').setInputFiles({ name: 'Projekt.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(Object.fromEntries(entries))) });
	await ready(page);
}
async function enter(page: Page, text: string) {
	await prompt(page).fill(text);
	await prompt(page).press('Enter');
}

test('a new project in Python, and how it differs from one in Java', async ({ page }) => {
	await page.goto('/');
	await page.getByRole('button', { name: 'Neues Projekt' }).click();
	await page.getByRole('textbox', { name: 'Name des Projekts' }).fill('Schlangen');
	await page.getByRole('radio', { name: /^Python/ }).check();
	await page.getByRole('button', { name: 'Anlegen' }).click();
	await ready(page);
	await expect(file(page, 'main.py')).toHaveAttribute('aria-current', 'true');
	await run(page);
	await finished(page);
	await expect(log(page)).toContainText('Hallo Welt');

	// A ZIP of it has no files of BlueJ, and is a project in Python again.
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Als ZIP sichern' }).click();
	const buffer = readFileSync(await (await download).path());
	expect(Object.keys(unzipSync(buffer))).toEqual(['Schlangen/main.py']);

	await page.goto('/');
	await expect(page.getByRole('listitem').filter({ hasText: 'Schlangen' })).toContainText('Python 1 Python-Datei');
	await page.getByRole('button', { name: 'Formen' }).click();
	await expect(page.getByRole('status').first()).toHaveText('In diesem Browser gespeichert', { timeout: 40_000 });
	await page.goto('/');
	await expect(page.getByRole('listitem').filter({ hasText: /Formen Java \d+ Klassen/ })).toHaveCount(1);

	await page.locator('input[type=file]').setInputFiles({ name: 'Schlangen.zip', mimeType: 'application/zip', buffer });
	await ready(page);
});

test('the console', async ({ page }) => {
	await open(page, { 'main.py': 'quadrate = [n * n for n in range(5)]\n' });
	await enter(page, '3 * 14');
	await expect(log(page)).toContainText('>>> 3 * 14\n42', { useInnerText: true });
	// What belongs together goes on until an empty line.
	await enter(page, 'def doppelt(x):');
	await expect(prompt(page)).toHaveValue('def doppelt(x):\n    ');
	await page.keyboard.type('return 2 * x');
	await page.keyboard.press('Enter');
	await expect(prompt(page)).toHaveValue('def doppelt(x):\n    return 2 * x\n    ');
	await page.keyboard.press('Enter');
	await expect(prompt(page)).toHaveValue('');
	await enter(page, 'doppelt("ab")');
	await expect(log(page)).toContainText("'abab'");
	await enter(page, '1 / 0');
	await expect(log(page)).toContainText('ZeroDivisionError: division by zero');

	await prompt(page).press('ArrowUp');
	await prompt(page).press('ArrowUp');
	await expect(prompt(page)).toHaveValue('doppelt("ab")');
	await prompt(page).press('ArrowDown');
	await prompt(page).press('ArrowDown');
	await expect(prompt(page)).toHaveValue('');
	await prompt(page).pressSequentially('dopp');
	await prompt(page).press('Tab');
	await expect(prompt(page)).toHaveValue('doppelt');
	await prompt(page).fill('"".is');
	await prompt(page).press('Tab');
	await log(page).getByRole('button', { name: 'isdigit' }).click();
	await expect(prompt(page)).toHaveValue('"".isdigit');
	await prompt(page).press('Control+c');
	await expect(prompt(page)).toHaveValue('');

	// The variables of a program are still there when it has ended.
	await run(page);
	await finished(page);
	await enter(page, 'quadrate');
	await expect(log(page)).toContainText('[0, 1, 4, 9, 16]');
});

test('each program begins below a line, and what was before is pale', async ({ page }) => {
	await open(page, { 'main.py': 'import sys\nprint("Lauf", len(sys.argv))\n1 / 0\n' });
	const starts = log(page).locator('.start');
	const old = log(page).locator('.old');
	const mistakes = log(page).getByText('ZeroDivisionError');
	const color = (nth: number) => mistakes.nth(nth).evaluate((e) => getComputedStyle(e).color);
	await enter(page, '3 * 14');
	await run(page);
	await expect(mistakes).toHaveCount(1);
	await expect(starts).toHaveText([/^main\.py · \d\d:\d\d$/]);
	await expect(old).toHaveText(['>>> 3 * 14', /42/]);
	const red = await color(0);

	await run(page);
	await expect(mistakes).toHaveCount(2);
	await expect(starts).toHaveCount(2);
	await expect(starts.first()).toContainClass('old');
	await expect(starts.last()).not.toContainClass('old');
	expect(await color(0)).not.toBe(red);
	expect(await color(1)).toBe(red);
	// What is tried after it belongs to it.
	const count = await old.count();
	await enter(page, '5 * 5');
	await expect(log(page)).toContainText('25');
	await expect(old).toHaveCount(count);
	await expect(starts).toHaveCount(2);
	const [line, whole] = await Promise.all([starts.last().boundingBox(), log(page).boundingBox()]);
	expect(line!.width).toBeGreaterThan(whole!.width - 80);
	await page.screenshot({ path: test.info().outputPath('console.png') });
});

test('mistakes below the line are explained, with what was probably meant', async ({ page }) => {
	await open(page, { 'main.py': '', 'random.py': 'zahl = 3\n' });
	const message = page.locator('.cm-message');
	const place = page.locator('.cm-error-place');
	const write = async (code: string) => {
		// First without the message in between.
		await editor(page).press('ControlOrMeta+a');
		await page.keyboard.press('Delete');
		await expect(message).toHaveCount(0);
		await editor(page).fill(code);
	};
	const mistake = async (code: string, text: string, part: string) => {
		await write(code);
		await page.keyboard.press('F5');
		await expect(message).toHaveText(text);
		await expect(place).toHaveText(part);
	};
	await file(page, 'main.py').click();
	await mistake('def flaeche(a):\n    return a\n\nprint("Ä😀", flaech(3))', '„flaech“ gibt es hier nicht. Meintest du „flaeche“? (NameError)', 'flaech');
	await page.screenshot({ path: test.info().outputPath('mistake.png') });
	// The console keeps what Python says.
	await expect(log(page)).toContainText("NameError: name 'flaech' is not defined. Did you mean: 'flaeche'?");
	await mistake('name = "Ada"\nprint(name.uper())', 'str (Text) hat kein „uper“. Meintest du „upper“? (AttributeError)', 'name.uper');
	await mistake('import maht', 'Das Modul „maht“ gibt es nicht. Meintest du „math“? (ModuleNotFoundError)', 'import maht');
	await mistake('import random\nrandom.randint(1, 6)', 'Deine Datei „random.py“ heißt wie das Modul „random“ und wird stattdessen geladen. Benenne sie um. (AttributeError)', 'random.randint');
	await mistake('whiel True:\n    pass', 'Hier ist wohl ein Wort falsch geschrieben. Meintest du „while“? (SyntaxError)', 'True');
	await mistake('def tief(n):\n    return tief(n + 1)\n\ntief(0)', 'Die Funktion ruft sich endlos selbst auf. Es fehlt eine Bedingung, bei der sie aufhört. (RecursionError)', 'tief(n + 1)');
	// Words of the program itself stay as they are, also those that Python uses.
	await mistake('def ab(n):\n    raise KeyError("Konto")\n\nab(1)', "KeyError: 'Konto'", 'raise KeyError("Konto")');
	await mistake('konten = {}\nkonten["Ada"]', "Den Schlüssel 'Ada' gibt es nicht. (KeyError)", 'konten["Ada"]');

	// Also while one types, when the mouse is over it.
	await write('if 3 = 3:\n    pass');
	await expect(place).toHaveAttribute('title', /^Zum Vergleichen braucht man „==“/, { timeout: 40_000 });
});

test('a program asks, makes a mistake, does not end', async ({ page }) => {
	await open(page, {
		'main.py': `import time
from hilfe import teile

name = input("Name: ")
print("Hallo", name)
for i in range(3):
    print(f"\\rnoch {3 - i}", end="")
    time.sleep(0.1)
print("\\n\\x1b[31mrot\\x1b[0m")
teile(int(input("Zahl: ")))
`,
		'hilfe.py': 'def teile(zahl):\n    while zahl < 0:\n        pass\n    return 1 / zahl\n'
	});
	await run(page);
	const answer = page.getByRole('textbox', { name: 'Eingabe für das Programm' });
	await expect(log(page).getByText('Name:')).toBeVisible();
	await expect(answer).toBeFocused();
	await page.keyboard.type('Ada');
	await page.keyboard.press('Enter');
	await expect(log(page)).toContainText('Name: Ada\nHallo Ada\nnoch 1\nrot', { useInnerText: true });
	await expect(log(page).getByText('Zahl:')).toBeVisible();
	await page.keyboard.type('0');
	await page.keyboard.press('Enter');
	await expect(log(page)).toContainText('ZeroDivisionError');
	// The file with the mistake is opened, and the message leads to the other one.
	await expect(file(page, 'hilfe.py')).toHaveAttribute('aria-current', 'true');
	await expect(page.locator('.cm-error-place')).toHaveText('1 / zahl');
	await log(page).getByRole('button', { name: 'File "main.py", line 10' }).click();
	await expect(file(page, 'main.py')).toHaveAttribute('aria-current', 'true');

	await run(page);
	await answer.fill('x');
	await answer.press('Enter');
	await expect(log(page).getByText('Zahl:')).toHaveCount(2);
	await answer.fill('-1');
	await answer.press('Enter');
	await page.getByRole('button', { name: 'Stopp' }).click();
	await expect(log(page)).toContainText('Programm angehalten');
	await expect(prompt(page)).toBeVisible();
	await enter(page, 'name');
	await expect(log(page)).toContainText("'x'");
});

const GAME = `import sys; sys.modules.pop('src.welt', None)
from src.welt import *

for _ in range(3):
    vor()
warte()
`;
const WORLD = `import pathlib
import sys
import pygame

ordner = pathlib.Path(__file__).parent
pygame.init()
fenster = pygame.display.set_mode((300, 200))
pygame.display.set_caption((ordner / 'titel.txt').read_text(encoding='utf-8').strip())
schrift = pygame.font.SysFont(None, 24)
x = 0


def zeichne(farbe=(200, 40, 40)):
    fenster.fill((10, 20, 30))
    pygame.draw.rect(fenster, farbe, (x, 80, 40, 40))
    pygame.display.flip()


def vor():
    global x
    x += 40
    zeichne()
    pygame.time.wait(50)


def warte():
    while True:
        for e in pygame.event.get():
            if e.type == pygame.QUIT:
                print('zu')
                pygame.quit()
                sys.exit()
            if e.type == pygame.KEYDOWN:
                print('Taste', pygame.key.name(e.key), e.unicode)
                if e.key == pygame.K_SPACE:
                    zeichne((40, 200, 40))
            if e.type == pygame.MOUSEBUTTONDOWN:
                print('Klick', e.pos, e.button)
        pygame.time.Clock().tick(60)
`;
/** The colour in the middle of where the rectangle is at the end. */
const color = (page: Page) => page.getByRole('application').evaluate((canvas: HTMLCanvasElement) => [...canvas.getContext('2d')!.getImageData(140, 100, 1, 1).data].join());

test('a window of pygame, from code in a directory below', async ({ page }) => {
	await open(page, { 'Level1.py': GAME, 'Level2.py': GAME.replace('range(3)', 'range(1)'), 'src/welt.py': WORLD, 'src/titel.txt': 'Größe' });
	await file(page, 'Level1.py').click();
	for (let i = 0; i < 2; i++) {
		await run(page);
		const area = page.getByRole('application', { name: 'Größe' });
		await expect(area).toBeFocused();
		await expect.poll(() => color(page)).toBe('200,40,40,255');
		await page.keyboard.press('Space');
		await expect.poll(() => color(page)).toBe('40,200,40,255');
		await page.keyboard.press('z');
		await expect(log(page)).toContainText('Taste z z');
		await area.click({ position: { x: 10, y: 20 } });
		await expect(log(page)).toContainText(/Klick \((9|10), (19|20)\) 1/);
		await page.getByRole('button', { name: 'Fenster schließen' }).click();
		await finished(page);
		await expect(log(page)).toContainText('zu\nProgramm beendet', { useInnerText: true });
		await expect(area).toHaveCount(0);
		await page.getByRole('button', { name: 'Leeren' }).click();
	}
	// Another file, while the window of the first is open.
	await run(page);
	await expect.poll(() => color(page)).toBe('200,40,40,255');
	await file(page, 'Level2.py').click();
	await run(page);
	await expect(log(page)).toContainText('Programm angehalten');
	await expect.poll(() => color(page)).toBe('10,20,30,255');
	await page.getByRole('button', { name: 'Stopp' }).click();
	await expect(log(page).getByText('Programm angehalten')).toHaveCount(2);
});

test('the debugger, also with pictures of a window', async ({ page }) => {
	await open(page, {
		'main.py': `class Konto:
    anzahl = 0

    def __init__(self, name):
        self.name = name
        Konto.anzahl += 1


zahlen = [3, 1, 2]
konto = Konto("Ada")
print("Größe", len(zahlen))
zahlen.append({"a": (1, 2)})
`,
		'Spiel.py': GAME.replace('warte()\n', ''),
		'src/welt.py': WORLD,
		'src/titel.txt': 'Größe'
	});
	const press = (name: string) => page.getByRole('button', { name, exact: true }).click();
	const debug = async (what: string) => {
		await page.locator('header').getByRole('button', { name: 'Debugger', exact: true }).click();
		await page.getByRole('menuitem', { name: what }).click();
	};
	const current = page.locator('.cm-step-now');
	const panel = debugPanel(page);
	await file(page, 'main.py').click();
	await debug('main.py debuggen');
	await expect(panel).toContainText('Schritt 1 von');
	await expect(current).toHaveText('class Konto:');
	for (let step = 2; !(await current.textContent())?.includes('konto ='); step++) {
		await press('Schritt vor');
		await expect(panel).toContainText(`Schritt ${step} von`);
		// The number changes at once, the line only when the state is there.
		await expect(panel).toHaveAttribute('aria-busy', 'false');
	}
	await expect(panel.getByRole('listitem').filter({ hasText: 'zahlen' })).toContainText('[3, 1, 2]');
	await expect(log(page).locator('.later').first()).toContainText('Größe 3');
	await press('Schritt vor');
	await expect(panel).toContainText('__init__()');
	await expect(panel).toContainText("'Ada'");
	await press('Bis diese Funktion fertig ist');
	await expect(current).toContainText('print(');
	await expect(panel).toContainText('Klassenattribute von Konto');
	await press('Zum Ende');
	await expect(panel).toContainText("[3, 1, 2, {'a': (…)}]");
	await press('Schritt zurück');
	await expect(current).toContainText('append');
	await press('Debugger schließen');
	await expect(panel).toHaveCount(0);

	await file(page, 'Spiel.py').click();
	await debug('Spiel.py debuggen');
	await expect(panel).toContainText('Schritt 1 von', { timeout: 40_000 });
	await press('Zum Ende');
	await expect.poll(() => color(page)).toBe('200,40,40,255');
	for (let i = 0; i < 2; i++) await press('Schritt zurück');
	await expect.poll(() => color(page)).toBe('10,20,30,255');
});

const TURTLE = `import turtle

schirm = turtle.Screen()
schirm.setup(400, 300)
name = schirm.textinput("Wer?", "Wie heißt du?")
anzahl = schirm.numinput("Ecken", "Wie viele Ecken?", 4, minval=3, maxval=8)
print(name, anzahl)
stift = turtle.Turtle("turtle")
stift.speed(0)
stift.dot(200, "red")
stift.write("Hallo", font=("Arial", 16, "bold"))
stift.goto(0, 100)


def gruen():
    schirm.bgcolor("green1")
    stift.clear()


def hoch():
    print("hoch")


stift.onclick(lambda x, y: print("auf der Schildkröte"))
schirm.onclick(lambda x, y: print("Klick", round(x / 10), round(y / 10)))
schirm.onkey(gruen, "g")
schirm.onkeypress(hoch, "Up")
schirm.listen()
schirm.title("Zeichnung")
schirm.mainloop()
`;

/** Answers the question that a program asks in a window of its own, once that is there. */
async function answers(page: Page, text: string) {
	const area = page.getByRole('application');
	const size = () => area.evaluate((canvas: HTMLCanvasElement) => `${canvas.width}x${canvas.height}`);
	await expect.poll(async () => (await size()) !== '400x300').toBe(true);
	await page.waitForTimeout(300);
	for (const letter of text) await page.keyboard.press(letter === '\b' ? 'Backspace' : letter);
	await page.keyboard.press('Enter');
	await page.waitForTimeout(300);
}

test('turtle: drawing, keys, clicks and questions', async ({ page }) => {
	await open(page, { 'main.py': TURTLE, 'quadrat.py': 'import turtle\n\nfor i in range(4):\n    turtle.forward(60)\n    turtle.left(90)\nturtle.bgcolor("green1")\n' });
	await run(page);
	// The questions come in windows of Tk.
	const area = page.getByRole('application');
	await expect(area).toBeVisible({ timeout: 40_000 });
	await answers(page, 'Anna');
	await answers(page, '\b5');
	await expect(log(page)).toContainText('Anna 5.0');
	await expect(page.getByRole('application', { name: 'Zeichnung' })).toBeVisible();

	const at = (x: number, y: number) => area.evaluate((canvas: HTMLCanvasElement, [x, y]) => [...canvas.getContext('2d')!.getImageData(x, y, 1, 1).data].slice(0, 3).join(), [x, y]);
	await expect.poll(() => at(150, 190)).toBe('255,0,0');
	expect(await at(5, 150)).toBe('255,255,255');
	const click = async (x: number, y: number) => {
		const box = (await area.boundingBox())!;
		await area.click({ position: { x: (x * box.width) / 400, y: (y * box.height) / 300 } });
	};
	await click(250, 200);
	await expect(log(page)).toContainText(/Klick [56] -6/);
	await click(200, 50);
	await expect(log(page)).toContainText('auf der Schildkröte');
	await page.keyboard.press('ArrowUp');
	await expect(log(page)).toContainText('hoch');
	await page.keyboard.press('g');
	await expect.poll(() => at(150, 190)).toBe('0,255,0');
	await page.getByRole('button', { name: 'Fenster schließen' }).click();
	await finished(page);
	await expect(area).toHaveCount(0);

	// In the debugger, each step has its picture.
	await file(page, 'quadrat.py').click();
	await page.locator('header').getByRole('button', { name: 'Debugger', exact: true }).click();
	await page.getByRole('menuitem', { name: 'quadrat.py debuggen' }).click();
	await expect(debugPanel(page)).toContainText('Schritt 1 von', { timeout: 40_000 });
	await page.getByRole('button', { name: 'Zum Ende', exact: true }).click();
	await expect.poll(() => color(page)).toBe('0,255,0,255');
	await page.getByRole('button', { name: 'Schritt zurück', exact: true }).click();
	await expect.poll(() => color(page)).toBe('255,255,255,255');
	await page.getByRole('button', { name: 'Debugger schließen', exact: true }).click();

	// From the console, the window is still there.
	await enter(page, 'turtle.bgcolor("blue")');
	await expect.poll(() => color(page)).toBe('0,0,255,255');

	await editor(page).click();
	await page.keyboard.press('Control+End');
	await page.keyboard.type('\nturtle.begin_f');
	await expect(page.locator('.cm-tooltip-autocomplete').getByRole('option', { name: /begin_fill/ })).toBeVisible({ timeout: 40_000 });
});

test('a window goes on while the console waits, as in Thonny', async ({ page }) => {
	const world = `import atexit, tkinter
root = tkinter.Tk()
canvas = tkinter.Canvas(root, width=200, height=100, bg='#ff0000')
canvas.pack()
def click(event): print('Klick', event.x)
canvas.bind('<Button-1>', click)
def later(): print('Uhr')
def color(name):
    canvas.configure(bg=name)
def end():
    print('Noch nicht gelöst')
    root.mainloop()
atexit.register(end)
print('Aufgabe: Bewege dich.')
`;
	await open(page, { 'level.py': 'from src.world import *\n', 'src/world.py': world, 'ende.py': "import atexit\natexit.register(print, 'Tschüss')\nexit()\n" });
	await file(page, 'level.py').click();
	await run(page);
	await expect(log(page)).toContainText('Aufgabe: Bewege dich.', { timeout: 40_000 });
	// Nobody has to stop it, and one can type right away.
	await expect(prompt(page)).toBeFocused();
	const canvas = page.getByRole('application');
	const pixel = () => canvas.evaluate((canvas: HTMLCanvasElement) => [...canvas.getContext('2d')!.getImageData(100, 50, 1, 1).data].join());
	await expect.poll(pixel).toBe('255,0,0,255');
	await enter(page, "color('#0000ff')");
	await expect.poll(pixel).toBe('0,0,255,255');
	await canvas.click();
	await expect(log(page)).toContainText(/Klick \d+/);
	await enter(page, 'root.after(300, later) and None');
	await expect(log(page)).toContainText('\nUhr', { useInnerText: true });
	// Neither code that goes on nor a mistake keeps it from working.
	await enter(page, 'if True:');
	await prompt(page).fill('');
	await enter(page, 'color(');
	await prompt(page).fill('');
	await enter(page, "color('#00ff00'))");
	await expect(log(page)).toContainText('SyntaxError');
	await enter(page, 'root.after(100, color, "#00ff00") and None');
	await expect.poll(pixel).toBe('0,255,0,255');
	// The mistake is in another file, which nobody has asked for.
	await enter(page, "color('nichts')");
	await expect(log(page)).toContainText('unknown color name');
	await expect(prompt(page)).toBeVisible();
	await expect(file(page, 'level.py')).toHaveAttribute('aria-current', 'true');
	await expect(log(page)).not.toContainText('Noch nicht gelöst');
	await expect(log(page)).not.toContainText('Programm beendet');
	await page.getByRole('button', { name: 'Fenster schließen' }).click();
	await expect(canvas).toHaveCount(0);
	await enter(page, '6 * 7');
	await expect(log(page)).toContainText('42');

	// Who ends Python has its last words.
	await file(page, 'ende.py').click();
	await run(page);
	await expect(log(page)).toContainText('Tschüss\nProgramm beendet', { useInnerText: true });
});

test('tkinter: buttons, fields, dialogs, and the debugger', async ({ page }) => {
	await open(page, {
		'main.py': `import tkinter as tk
from tkinter import messagebox, ttk


class Zaehler(tk.Frame):
    def __init__(self, fenster):
        super().__init__(fenster, width=300, height=200, bg="white")
        self.stand = 0
        self.knopf = tk.Button(self, text="Plus", bg="yellow", activebackground="yellow", command=self.plus)
        self.knopf.place(x=0, y=0, width=100, height=50)
        self.feld = tk.Entry(self)
        self.feld.place(x=0, y=60, width=200, height=30)
        self.flaeche = tk.Canvas(self, width=80, height=80, bg="blue", highlightthickness=0)
        self.flaeche.place(x=0, y=100)
        self.pack()

    def plus(self):
        self.stand += 1
        self.flaeche.config(bg="red")
        print("Stand", self.stand, self.feld.get())


fenster = tk.Tk()
fenster.title("Zähler")
app = Zaehler(fenster)
app.feld.bind("<Return>", lambda e: messagebox.showinfo("Hinweis", app.feld.get()))
fenster.protocol("WM_DELETE_WINDOW", lambda: (print("zu"), fenster.destroy()))
fenster.mainloop()
print("Ende")
`
	});
	const area = page.getByRole('application', { name: 'Zähler' });
	const at = (x: number, y: number) => area.evaluate((canvas: HTMLCanvasElement, [x, y]) => [...canvas.getContext('2d')!.getImageData(x, y, 1, 1).data].slice(0, 3).join(), [x, y]);
	const click = async (x: number, y: number) => {
		const box = (await area.boundingBox())!;
		await area.click({ position: { x: (x * box.width) / 300, y: (y * box.height) / 200 } });
	};
	const width = () => area.evaluate((canvas: HTMLCanvasElement) => canvas.width);
	await run(page);
	await expect(area).toBeVisible({ timeout: 40_000 });
	await expect.poll(() => at(20, 150)).toBe('0,0,255');
	expect(await at(10, 10)).toBe('255,255,0');
	await click(50, 25);
	await expect(log(page)).toContainText('Stand 1');
	await expect.poll(() => at(20, 150)).toBe('255,0,0');
	await click(100, 75);
	await page.keyboard.type('Hallo du');
	await click(50, 25);
	await expect(log(page)).toContainText('Stand 2 Hallo du');
	await click(100, 75);
	await page.keyboard.press('Enter');
	await expect.poll(width).not.toBe(300); // Now there are two windows.
	await page.waitForTimeout(300);
	await page.keyboard.press('Enter');
	await expect.poll(width).toBe(300);
	await page.getByRole('button', { name: 'Fenster schließen' }).click();
	await finished(page);
	await expect(log(page)).toContainText('zu\nEnde', { useInnerText: true });

	// What a button does is recorded, too.
	await page.locator('header').getByRole('button', { name: 'Debugger', exact: true }).click();
	await page.getByRole('menuitem', { name: 'main.py debuggen' }).click();
	await expect.poll(() => at(20, 150)).toBe('0,0,255');
	await click(50, 25);
	await expect.poll(() => at(20, 150)).toBe('255,0,0');
	await page.getByRole('button', { name: 'Fenster schließen' }).click();
	const panel = debugPanel(page);
	await expect(panel).toContainText('Schritt 1 von', { timeout: 40_000 });
	await page.getByRole('button', { name: 'Zum Ende', exact: true }).click();
	const shown = () => page.getByRole('application').evaluate((canvas: HTMLCanvasElement) => [...canvas.getContext('2d')!.getImageData(20, 150, 1, 1).data].join());
	await expect.poll(shown).toBe('255,0,0,255');
	const current = page.locator('.cm-step-now');
	for (const line of ['print("Ende")', 'WM_DELETE_WINDOW', 'print("Stand"']) {
		await page.getByRole('button', { name: 'Schritt zurück', exact: true }).click();
		await expect(current).toContainText(line);
	}
	await expect(panel).toContainText('plus()');
	await expect(panel).toContainText("Button 'Plus'");
});

test('a keyboard on the screen types into a window', async ({ browser, browserName }) => {
	test.skip(browserName === 'firefox', 'It has no touch here.');
	const context = await browser.newContext({ hasTouch: true, viewport: { width: 1100, height: 800 } });
	const page = await context.newPage();
	await open(page, { 'main.py': 'import tkinter as tk\nr = tk.Tk()\ne = tk.Entry(r)\ne.pack()\ne.focus()\ne.bind("<Return>", lambda _: print("<" + e.get() + ">"))\nr.mainloop()\n' });
	await run(page);
	await expect(page.getByRole('application')).toBeVisible({ timeout: 40_000 });
	await page.getByRole('button', { name: 'Tastatur' }).click();
	const field = page.getByRole('region', { name: 'Grafik' }).getByRole('textbox');
	await expect(field).toBeFocused();
	await page.keyboard.insertText('Größe');
	await page.keyboard.type('nx');
	await page.keyboard.press('Backspace');
	await page.keyboard.press('Enter');
	await expect(log(page)).toContainText('<Größen>');
	await page.getByRole('button', { name: 'Tastatur' }).click();
	await expect(page.getByRole('application')).toBeFocused();
	await context.close();
});

test('files: written by a program, moved, renamed, deleted', async ({ page }) => {
	await open(page, {
		'main.py': `import csv, json, os
from werkzeug_a.rechnen import plus
os.makedirs('daten', exist_ok=True)
with open('daten/werte.csv', 'w', newline='') as f:
    csv.writer(f).writerows([['a', plus(1, 2)]])
with open('stand.json') as f:
    stand = json.load(f)
stand['n'] += 1
with open('stand.json', 'w') as f:
    json.dump(stand, f)
print(open('daten/werte.csv').read().strip(), stand)
`,
		'stand.json': '{"n": 1}',
		'werkzeug_a/rechnen.py': 'def plus(a, b):\n    return a + b\n'
	});
	await file(page, 'main.py').click();
	await run(page);
	await finished(page);
	await expect(log(page)).toContainText("a,3 {'n': 2}");
	await file(page, 'stand.json').click();
	await expect(editor(page)).toHaveText('{"n": 2}');
	await file(page, 'daten').click();
	await file(page, 'werte.csv').click();
	await expect(editor(page)).toContainText('a,3');

	await file(page, 'werkzeug_a').click();
	await page.getByRole('button', { name: 'Datei werkzeug_a/rechnen.py' }).click();
	await page.getByRole('menuitem', { name: 'Umbenennen' }).click();
	await page.getByRole('textbox').last().fill('neu/plus.py');
	await page.keyboard.press('Enter');
	await expect(file(page, 'neu')).toBeVisible();
	await page.getByRole('button', { name: 'Neue Datei' }).click();
	const name = page.getByRole('dialog').getByRole('textbox');
	await name.fill('main');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog')).toContainText('schon');
	await name.fill('probe');
	await page.keyboard.press('Enter');
	await expect(file(page, 'probe.py')).toHaveAttribute('aria-current', 'true');
	await editor(page).click();
	await page.keyboard.type('from neu.plus import plus\nprint(plus(20, 22))');
	await page.keyboard.press('F5');
	await expect(log(page)).toContainText(/probe\.py · \d\d:\d\d\n42/, { useInnerText: true });
	await page.getByRole('button', { name: 'Datei probe.py' }).click();
	await page.getByRole('menuitem', { name: 'Löschen' }).click();
	await page.getByRole('button', { name: 'Löschen' }).click();
	await expect(file(page, 'probe.py')).toHaveCount(0);
});

test('folders: made, filled by dragging, renamed, deleted', async ({ page }) => {
	await open(page, { 'main.py': "import os\nprint(sorted(os.listdir('daten')), sorted(os.listdir()))\n", 'eins.txt': '1', 'zwei.txt': '2', 'tief/drei.txt': '3' });
	const dialog = page.getByRole('dialog');
	const folder = async (name: string) => {
		await dialog.getByRole('textbox').fill(name);
		await page.keyboard.press('Enter');
	};
	const more = (name: string) => page.getByRole('button', { name: `Mehr zum Ordner „${name}“` }).click();
	const choose = (name: string) => page.getByRole('menuitem', { name, exact: true }).click();
	await page.getByRole('button', { name: 'Neuer Ordner' }).click();
	await folder('eins.txt');
	await expect(dialog).toContainText('Diesen Namen gibt es hier schon.');
	await folder('daten');
	await expect(file(page, 'daten')).toBeVisible();
	// It is there for programs, although it is empty.
	await file(page, 'main.py').click();
	await run(page);
	await expect(log(page)).toContainText("[] ['daten', 'eins.txt', 'main.py', 'tief', 'zwei.txt']", { timeout: 40_000 });

	await file(page, 'eins.txt').click();
	await file(page, 'eins.txt').dragTo(file(page, 'daten'));
	await expect(files(page).locator('[data-directory="daten/"]').getByRole('button', { name: 'eins.txt', exact: true })).toHaveAttribute('aria-current', 'true');
	// Onto a file in the folder counts as well.
	await file(page, 'zwei.txt').dragTo(file(page, 'eins.txt'));
	await expect(files(page).locator('[data-directory="daten/"]').getByRole('button', { name: 'zwei.txt', exact: true })).toBeVisible();
	await run(page);
	await expect(log(page)).toContainText("['eins.txt', 'zwei.txt'] ['daten', 'main.py', 'tief']");
	// A whole folder into another one, and a file out again to the free space below.
	await file(page, 'tief').dragTo(file(page, 'daten'));
	await expect(files(page).locator('[data-directory="daten/tief/"]')).toBeVisible();
	await file(page, 'daten').dragTo(files(page).locator('[data-directory="daten/tief/"] button').first());
	await expect(files(page).locator('[data-directory="daten/tief/"]')).toBeVisible(); // not into itself
	const box = (await files(page).boundingBox())!;
	await file(page, 'zwei.txt').dragTo(files(page), { targetPosition: { x: box.width / 2, y: box.height - 12 } });
	await expect(files(page).locator('[data-directory="daten/"]').getByRole('button', { name: 'zwei.txt', exact: true })).toHaveCount(0);
	await expect(file(page, 'zwei.txt')).toBeVisible();

	// The same without dragging.
	await page.getByRole('button', { name: 'Datei zwei.txt' }).click();
	await choose('In Ordner verschieben');
	await dialog.getByRole('combobox').fill('tief');
	await page.getByRole('option', { name: 'daten / tief' }).click();
	await dialog.getByRole('button', { name: 'Verschieben' }).click();
	await expect(files(page).locator('[data-directory="daten/tief/"]').getByRole('button', { name: 'zwei.txt', exact: true })).toBeVisible();
	await more('daten');
	await choose('Umbenennen');
	await folder('werte');
	await file(page, 'eins.txt').click();
	await more('werte/tief');
	await choose('Neue Datei darin');
	await dialog.getByRole('textbox').fill('werte/tief/neu');
	await page.keyboard.press('Enter');
	await expect(file(page, 'neu.py')).toHaveAttribute('aria-current', 'true');

	// Empty ones stay, also after loading the page again.
	await more('werte');
	await choose('Neuer Ordner darin');
	await folder('leer');
	await expect(page.getByRole('status').first()).toHaveText('In diesem Browser gespeichert');
	await page.waitForTimeout(1500);
	await page.reload();
	await ready(page);
	await file(page, 'werte').click();
	await expect(file(page, 'leer')).toBeVisible();
	await more('werte');
	await choose('Löschen');
	await expect(dialog).toContainText('mit allen Dateien darin');
	await dialog.getByRole('button', { name: 'Löschen' }).click();
	await expect(files(page).getByRole('button', { name: 'main.py', exact: true })).toBeVisible();
	await expect(file(page, 'werte')).toHaveCount(0);
});

test('help while typing', async ({ page }) => {
	await open(page, { 'main.py': 'import random\n\n\ndef flaeche(breite, hoehe):\n    """Rechnet die Fläche aus."""\n    return breite*hoehe\n' });
	await editor(page).click();
	await page.keyboard.press('Control+End');
	await page.keyboard.type('\nwert = fla');
	const options = page.locator('.cm-tooltip-autocomplete');
	await expect(options.getByRole('option', { name: /flaeche/ })).toBeVisible({ timeout: 40_000 });
	await expect(page.locator('.cm-completionInfo')).toContainText('Rechnet die Fläche aus.');
	await page.waitForTimeout(200); // it is not taken by a key that was meant for something else
	await page.keyboard.press('Enter');
	await expect(editor(page)).toContainText('wert = flaeche()');
	await expect(page.locator('.cm-tooltip', { hasText: 'hoehe' })).toBeVisible();
	await page.keyboard.type('2,');
	await page.keyboard.type('3');
	await page.keyboard.press('Control+End');
	await page.keyboard.type('\nrandom.randi');
	await expect(options.getByRole('option', { name: /randint/ })).toBeVisible();
	await page.keyboard.press('Escape');
	for (let i = 0; i < 'random.randi'.length; i++) await page.keyboard.press('Backspace');
	await page.getByRole('button', { name: 'Formatieren' }).click();
	await expect(editor(page)).toContainText('wert = flaeche(2, 3)');
	await editor(page).click();
	await page.keyboard.press('Control+End');
	await page.keyboard.type('if wert\n');
	await expect(page.locator('.cm-error-place')).toBeVisible();
});

test('packages: a plot of numpy and matplotlib', async ({ page }) => {
	await open(page, {
		'main.py': `import matplotlib.pyplot as plt
import numpy as np
x = np.linspace(0, 6, 50)
plt.plot(x, np.sin(x))
plt.title("Sinus")
plt.show()
print(x.shape)
`
	});
	await run(page);
	await finished(page);
	await expect(log(page)).toContainText('(50,)');
	const picture = page.getByRole('region', { name: 'Grafik' }).getByRole('img');
	await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(300);
	// Its modules import each other over many levels, which takes much of the stack.
	await enter(page, 'import xlrd; print("Excel", xlrd.__version__[0])');
	await expect(log(page)).toContainText('Excel 2', { timeout: 40_000 });
	await enter(page, 'help("while")');
	await expect(log(page)).toContainText('The "while" statement', { timeout: 40_000 });
});

const dot = (page: Page, line: number) => page.locator('.cm-breakpoints .cm-gutterElement').nth(line - 1);
const debugFile = async (page: Page, name: string) => {
	await page.locator('header').getByRole('button', { name: 'Debugger', exact: true }).click();
	await page.getByRole('menuitem', { name: `${name} debuggen` }).click();
};
const goLive = async (page: Page) => {
	await page.locator('header').getByRole('button', { name: 'Debugger', exact: true }).click();
	await page.getByRole('menuitemradio', { name: 'Live anhalten' }).click();
	await page.keyboard.press('Escape');
};

const SUM = `import hilfe

summe = 0


def dazu(zahl):
    """Zählt."""
    global summe
    vorher = summe
    summe = vorher + zahl


for zahl in [5, 2, 8]:
    # dazu
    dazu(zahl)
print("Summe", summe)
alter = int(input("Alter? "))
print("Alter", alter + hilfe.eins())
`;

test('red points: the recording begins there, or the program waits live', async ({ page }) => {
	await open(page, { 'main.py': SUM, 'hilfe.py': 'def eins():\n    return 1\n' });
	const panel = debugPanel(page);
	const current = page.locator('.cm-step-now');
	const press = (name: string) => page.getByRole('button', { name, exact: true }).click();
	const settled = () => expect(panel).toHaveAttribute('aria-busy', 'false');
	const answer = async (text: string) => {
		const input = page.getByRole('textbox', { name: /Eingabe|Konsole/ });
		await input.fill(text);
		await input.press('Enter');
	};
	await file(page, 'main.py').click();

	// The head of a function means its first line.
	await dot(page, 6).click();
	await debugFile(page, 'main.py');
	await expect(log(page)).toContainText('Alter?');
	await answer('17');
	await expect(panel).toContainText('Schritt 1 von');
	await expect(current).toHaveText('    vorher = summe');
	await expect(dot(page, 9)).toHaveClass(/cm-breakpoint/);
	await expect(page.locator('.cm-step-waiting')).toHaveText('    dazu(zahl)');
	await expect(panel.getByRole('listitem').filter({ hasText: 'zahl' }).first()).toContainText('5');
	await press('Debugger schließen');

	// Live, with the console in between.
	await goLive(page);
	await debugFile(page, 'main.py');
	await expect(panel).toContainText('Das Programm wartet vor dieser Zeile.');
	await expect(current).toHaveText('    vorher = summe');
	await expect(panel).toContainText('Schritt 1 von 1');
	await settled();
	await press('Schritt vor');
	await expect(current).toHaveText('    summe = vorher + zahl');
	await settled();
	await press('Schritt zurück');
	await expect(panel).toContainText('Schon gelaufen');
	await expect(current).toHaveText('    vorher = summe');
	await settled();
	await press('Weiter');
	await expect(panel).toContainText('Das Programm wartet vor dieser Zeile.');
	await expect(current).toHaveText('    vorher = summe');
	await expect(panel.getByRole('listitem').filter({ hasText: 'zahl' }).first()).toContainText('2');
	await settled();
	await press('Bis diese Funktion fertig ist');
	await expect(current).toContainText('for zahl');
	await settled();
	// Points can be changed meanwhile, also in another file.
	await dot(page, 9).click();
	await file(page, 'hilfe.py').click();
	await dot(page, 2).click();
	await press('Weiter');
	await expect(panel).toContainText('Das Programm läuft');
	await expect(log(page)).toContainText('Summe 15');
	await answer('17');
	await expect(current).toHaveText('    return 1');
	await expect(panel).toContainText('Das Programm wartet vor dieser Zeile.');
	await settled();
	await press('Weiter');
	await expect(log(page)).toContainText('Alter 18');
	await expect(panel).not.toContainText('Das Programm wartet');
	await settled();
	await press('Schritt zurück');
	await settled();

	// Stopping one that waits keeps Python.
	await debugFile(page, 'hilfe.py');
	await expect(log(page)).toContainText('an keinem roten Punkt vorbeigekommen');
	await dot(page, 2).click();
	await debugFile(page, 'hilfe.py');
	await expect(current).toHaveText('def eins():');
	await press('Stopp');
	await expect(log(page)).toContainText('Programm angehalten');
	await expect(log(page)).not.toContainText('neu gestartet');
});

test('live with a window, longer than the recording, and closing the debugger', async ({ page }) => {
	await open(page, {
		'main.py': `import pygame

schirm = pygame.display.set_mode((300, 200))
for i in range(12000):
    x = i
schirm.fill((200, 40, 40))
pygame.display.flip()
fertig = True
schirm.fill((10, 20, 30))
pygame.display.flip()
print("Ende", x)
`
	});
	const panel = debugPanel(page);
	const press = (name: string) => page.getByRole('button', { name, exact: true }).click();
	await goLive(page);
	await dot(page, 3).click();
	await dot(page, 8).click();
	await debugFile(page, 'main.py');
	await expect(page.locator('.cm-step-now')).toContainText('set_mode', { timeout: 40_000 });
	await expect(panel).toHaveAttribute('aria-busy', 'false');
	await press('Weiter');
	await expect(page.locator('.cm-step-now')).toHaveText('fertig = True', { timeout: 60_000 });
	await expect(panel).toContainText('ältere Schritte sind nicht mehr dabei');
	await expect.poll(() => color(page)).toBe('200,40,40,255');
	await press('Debugger schließen');
	await expect(log(page)).toContainText('Ende 11999');
	await expect.poll(() => color(page)).toBe('10,20,30,255');
	await expect(panel).toHaveCount(0);
});
