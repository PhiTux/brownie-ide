import { strToU8, zipSync } from 'fflate';
import type { Page } from '@playwright/test';
import { expect, test } from './accounts';

const KONTO = `public class Konto {
    private int stand;
    public void einzahlen(int betrag) { stand += betrag; }
    public int getStand() { return stand; }
}
`;
const TESTS = `import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.*;
public class KontoTest {
    @Test @DisplayName("Ein neues Konto ist leer") void leer() { assertEquals(0, new Konto().getStand(), "Womit beginnt der Stand?"); }
    @Test @DisplayName("Einzahlen erhöht den Stand") void einzahlen() {
        Konto k = new Konto();
        k.einzahlen(5);
        assertEquals(5, k.getStand(), "Was macht einzahlen mit dem Stand?");
    }
}
`;
const HIDDEN = `import org.junit.Test;
import static org.junit.Assert.*;
public class GeheimTest {
    @Test public void zweimal() { Konto k = new Konto(); k.einzahlen(2); k.einzahlen(3); assertEquals(5, k.getStand()); }
}
`;

const editor = (page: Page) => page.locator('.cm-content');
const file = (page: Page, name: string) => page.getByRole('navigation', { name: 'Dateien' }).getByRole('button', { name, exact: true }).click();
const saved = (page: Page) => expect(page.locator('header').getByRole('status')).toHaveText('Im Konto gespeichert', { timeout: 40_000 });

async function replace(page: Page, text: string) {
	await editor(page).click();
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.insertText(text);
}

test('a task from its creation to the check', async ({ browser, school }) => {
	test.setTimeout(150_000);
	const lena = await school.person('Lena', 'teacher');
	const mira = await school.person('Mira');
	const ben = await school.person('Ben');
	const course = `Informatik ${mira.login}`;

	// The course, with one student added and one who joins.
	const teacher = await school.open(browser, lena.login);
	await teacher.getByRole('link', { name: 'Kurse' }).click();
	await teacher.getByRole('button', { name: 'Neuer Kurs' }).click();
	await teacher.getByRole('dialog').getByLabel('Kurs', { exact: true }).fill(course);
	await teacher.getByRole('button', { name: 'Anlegen' }).click();
	await teacher.getByRole('button', { name: 'Vorhandene Konten hinzufügen' }).click();
	await teacher.getByLabel('Suchen').fill(mira.name);
	await teacher.getByRole('checkbox', { name: mira.name }).check();
	await teacher.getByRole('button', { name: '1 hinzufügen' }).click();
	await expect(teacher.getByRole('rowheader', { name: mira.name })).toBeVisible();
	await teacher.getByRole('button', { name: 'Kurscode erzeugen' }).click();
	const code = await teacher.locator('strong.code').textContent();
	const two = await school.open(browser, ben.login);
	await two.getByRole('button', { name: 'Kurs beitreten' }).click();
	await two.getByLabel('Kurscode').fill(code!.toLowerCase());
	await two.getByRole('button', { name: 'Beitreten', exact: true }).click();

	// A task from a project with tests.
	await teacher.getByRole('link', { name: 'Meine Projekte' }).click();
	const zip = zipSync({ 'Konto/Konto.java': strToU8(KONTO), 'Konto/KontoTest.java': strToU8(TESTS), 'Konto/GeheimTest.java': strToU8(HIDDEN) });
	await teacher.locator('input[type=file]').setInputFiles({ name: 'Konto.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
	await saved(teacher);
	await teacher.getByRole('button', { name: 'Testen' }).click();
	await expect(teacher.getByRole('button', { name: 'Tests (3 von 3)' })).toBeVisible({ timeout: 30_000 });
	await teacher.getByRole('link', { name: 'Zur Übersicht' }).click();
	await teacher.getByRole('link', { name: 'Aufgaben' }).click();
	await teacher.getByRole('button', { name: 'Neue Aufgabe' }).click();
	await teacher.getByLabel('Titel').fill('Das Konto');
	await teacher.getByLabel('Aufgabentext').fill('Schreibe die Klasse Konto.');
	await teacher.getByLabel('Beginnen mit').selectOption('Konto');
	await teacher.getByRole('button', { name: 'Anlegen' }).click();
	await expect(teacher.getByRole('heading', { name: 'Das Konto' })).toBeVisible();

	// The template without the solution, and without the tests.
	await teacher.getByRole('link', { name: 'Vorlage bearbeiten' }).click();
	await saved(teacher);
	await expect(teacher.getByRole('button', { name: 'KontoTest', exact: true })).toHaveCount(0);
	await file(teacher, 'Konto');
	await replace(teacher, 'public class Konto {\n    // Hier fehlt noch alles.\n}\n');
	await saved(teacher);
	await teacher.getByRole('link', { name: 'Zur Aufgabe' }).click();
	await teacher.getByRole('button', { name: 'Kurs zuweisen' }).click();
	await teacher.getByRole('dialog').getByRole('checkbox', { name: 'Musterlösung' }).check();
	await teacher.getByRole('dialog').getByRole('button', { name: 'Kurs zuweisen' }).click();
	await expect(teacher.getByText('0 von 2 haben begonnen.')).toBeVisible();
	await teacher.getByRole('button', { name: 'Veröffentlichen' }).click();
	await expect(teacher.getByText('Alle 3 Tests bestehen')).toBeVisible({ timeout: 40_000 });
	await teacher.getByRole('group', { name: 'GeheimTest' }).getByRole('checkbox').check();
	await teacher.getByRole('dialog').getByRole('button', { name: 'Veröffentlichen' }).click();
	await expect(teacher.getByText(/^Veröffentlicht/)).toBeVisible();

	// The student begins.
	const student = await school.open(browser, mira.login);
	await expect(student.getByText(course)).toBeVisible();
	await student.getByRole('button', { name: 'Aufgabe beginnen' }).click();
	await expect(student.getByText('Schreibe die Klasse Konto.')).toBeVisible();
	await expect(student.getByText('Du musst nichts abschicken')).toBeVisible();
	await saved(student);
	await expect(student.getByRole('button', { name: /Test$/ })).toHaveCount(0);
	await student.getByRole('button', { name: 'Testen' }).click();
	await expect(student.getByText('Es fehlt oder passt nicht: int Konto.getStand()')).toHaveCount(1, { timeout: 40_000 });
	await expect(student.getByText('Beim Nachprüfen durch die Lehrkraft läuft noch ein weiterer Test.')).toBeVisible();
	await file(student, 'Konto');
	await replace(student, KONTO.replace('stand += betrag', 'System.out.println(betrag)'));
	await student.getByRole('button', { name: 'Testen' }).click();
	await expect(student.getByRole('button', { name: 'Tests (1 von 2)' })).toBeVisible({ timeout: 30_000 });
	await expect(student.getByText('Tipp deiner Lehrkraft: Was macht einzahlen mit dem Stand?')).toBeVisible();

	// The teacher sees that, but not the code.
	const row = teacher.getByRole('row', { name: mira.name });
	await expect(row).toContainText('1 von 2', { timeout: 15_000 });
	await expect(row.getByRole('link', { name: 'Öffnen' })).toHaveCount(0);
	await expect(teacher.getByRole('row', { name: ben.name })).toContainText('Noch nicht begonnen');

	// A test class of one's own is refused.
	await replace(student, TESTS);
	await student.getByRole('button', { name: 'Übersetzen' }).click();
	await expect(student.getByText('Testklassen können nur Lehrkräfte anlegen.').first()).toBeVisible();
	await replace(student, KONTO);
	await student.getByRole('button', { name: 'Testen' }).click();
	await expect(student.getByRole('button', { name: 'Tests (2 von 2)' })).toBeVisible({ timeout: 30_000 });

	// The end of the working time.
	await teacher.getByRole('button', { name: 'Bearbeitungszeit und Lösung' }).click();
	const past = new Date(Date.now() - 60_000);
	await teacher.getByLabel('Bearbeitungszeit bis').fill(new Date(past.getTime() - past.getTimezoneOffset() * 60_000).toISOString().slice(0, 16));
	await teacher.getByRole('button', { name: 'Speichern' }).click();
	await teacher.getByRole('button', { name: 'Alle nachprüfen' }).click();
	await expect(row).toContainText('stimmt überein', { timeout: 40_000 });
	await expect(row).toContainText('3 von 3');
	await row.getByRole('link', { name: 'Öffnen' }).click();
	await expect(teacher.getByRole('heading', { name: `${mira.name}: Das Konto` })).toBeVisible();
	await file(teacher, 'Konto');
	await editor(teacher).click();
	await teacher.keyboard.press('ControlOrMeta+Home');
	await teacher.keyboard.type('// Gut gemacht!\n');
	await expect(editor(student)).toContainText('// Gut gemacht!');
	await student.reload();
	await expect(student.getByText('Die Bearbeitungszeit ist vorbei')).toBeVisible();
	await student.getByRole('button', { name: 'Musterlösung ansehen' }).click();
	await expect(student.getByRole('dialog').locator('.cm-merge-b')).toContainText('stand += betrag');
	for (const page of [teacher, student, two]) await page.context().close();
});

const files = (page: Page) => page.getByRole('navigation', { name: 'Dateien' });

test('a changed template, with a file the student has edited', async ({ browser, school }) => {
	const mira = await school.person('Mira');
	const { id: course } = await school.api<{ id: string }>('POST', 'courses', { name: `Kurs ${mira.login}`, year: '' });
	await school.api('POST', `courses/${course}/members`, { users: [mira.id] });
	const { id: task } = await school.api<{ id: string }>('POST', 'tasks', { title: 'Tiere', text: '', template: '', solution: '' });
	await school.api('PUT', `tasks/${task}/courses/${course}`, { due: null, showSolution: false });

	const teacher = await school.open(browser, 'lea');
	const publish = async () => {
		await teacher.goto(`/#/tasks/${task}`);
		await teacher.getByRole('button', { name: /eröffentlichen$/ }).click();
		await teacher.getByRole('dialog').getByRole('button', { name: 'Veröffentlichen' }).click();
		await expect(teacher.getByText(/^Veröffentlicht/)).not.toContainText('Seitdem geändert');
	};
	const template = async () => {
		await teacher.goto(`/#/tasks/${task}`);
		await teacher.getByRole('link', { name: 'Vorlage bearbeiten' }).click();
		await saved(teacher);
	};
	await template();
	for (const name of ['Hund', 'Katze']) {
		await teacher.getByRole('button', { name: 'Neue Klasse' }).click();
		await teacher.getByLabel('Name der Klasse').fill(name);
		await teacher.getByRole('dialog').getByRole('button', { name: 'Anlegen' }).click();
		await expect(files(teacher).getByRole('button', { name, exact: true })).toBeVisible();
	}
	await saved(teacher);
	await publish();

	const student = await school.open(browser, mira.login);
	await student.getByRole('button', { name: 'Aufgabe beginnen' }).click();
	await saved(student);
	await file(student, 'Hund');
	await replace(student, 'public class Hund { int meins; }\n');
	await saved(student);
	await student.getByRole('link', { name: 'Zur Übersicht' }).click();

	await template();
	for (const name of ['Hund', 'Katze']) {
		await file(teacher, name);
		await replace(teacher, `public class ${name} { int neu; }\n`);
	}
	await saved(teacher);
	await publish();

	await student.getByRole('button', { name: 'Weiter bearbeiten' }).click();
	await expect(student.getByText('Die Vorlage wurde geändert, und du hast')).toBeVisible();
	await file(student, 'Katze');
	await expect(editor(student)).toContainText('int neu');
	await file(student, 'Hund');
	await expect(editor(student)).toContainText('int meins');
	await student.getByRole('button', { name: 'Hund.java vergleichen' }).click();
	await expect(student.getByRole('dialog').locator('.cm-merge-b')).toContainText('int neu');
	await student.getByRole('button', { name: 'Vorlage übernehmen' }).click();
	await expect(student.getByRole('dialog')).toHaveCount(0);
	await expect(student.getByText('Die Vorlage wurde geändert, und du hast')).toHaveCount(0);
	await expect(editor(student)).toContainText('int neu');
	for (const page of [teacher, student]) await page.context().close();
});

test('an account with a course code; imported tests are left out', async ({ browser, school }) => {
	const { id: course } = await school.api<{ id: string }>('POST', 'courses', { name: 'Kurs mit Code', year: '' });
	await school.api('POST', `courses/${course}/code`);
	const { code } = await school.api<{ code: string }>('GET', `courses/${course}`);
	const context = await browser.newContext({ baseURL: school.url, locale: 'de-DE' });
	const page = await context.newPage();
	await page.goto('/#/login');
	await page.getByRole('link', { name: 'Konto mit Kurscode anlegen' }).click();
	const login = `neu${Math.random().toString(36).slice(2, 7)}`;
	await page.getByLabel('Kurscode').fill('FALSCH00');
	await page.getByLabel('Vor- und Nachname').fill('Nele Neu');
	await page.getByLabel('Benutzername').fill(login);
	await page.getByLabel('Neues Passwort').fill('noch ein Passwort');
	await page.getByRole('button', { name: 'Konto anlegen' }).click();
	await expect(page.getByRole('alert')).toBeVisible();
	await page.getByLabel('Kurscode').fill(code);
	await page.getByRole('button', { name: 'Konto anlegen' }).click();
	await expect(page.getByRole('heading', { name: 'Aktuelle Aufgaben' })).toBeVisible();
	const { members } = await school.api<{ members: { login: string }[] }>('GET', `courses/${course}`);
	expect(members.map((member) => member.login)).toEqual([login]);

	const zip = zipSync({ 'Konto/Konto.java': strToU8(KONTO), 'Konto/KontoTest.java': strToU8(TESTS) });
	await page.locator('input[type=file]').setInputFiles({ name: 'Konto.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
	await expect(page.getByText(/Ohne die Testklassen KontoTest/)).toBeVisible();
	await context.close();
});

test('a teacher leaves, the tasks go to somebody else', async ({ browser, school }) => {
	const [lena, tom] = [await school.person('Lena', 'teacher'), await school.person('Tom', 'teacher')];
	const theirs = await school.open(browser, lena.login);
	const answer = await theirs.request.post(`${school.url}/api/tasks`, { data: { title: `Von ${lena.name}`, text: '', template: '', solution: '' }, headers: { origin: school.url } });
	expect(answer.ok()).toBe(true);
	const admin = await school.open(browser, 'lea');
	await admin.goto('/#/users');
	await admin.getByLabel('Suchen').fill(lena.name);
	await admin.getByRole('row', { name: lena.name }).getByRole('button').click();
	await admin.getByRole('menuitem', { name: /öschen/ }).click();
	await admin.getByLabel('Aufgaben gehen an').selectOption(tom.name);
	await admin.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
	await expect(admin.getByRole('row', { name: lena.name })).toHaveCount(0);
	const next = await school.open(browser, tom.login);
	await next.goto('/#/tasks');
	await expect(next.getByRole('link', { name: `Von ${lena.name}` })).toBeVisible();
	for (const page of [theirs, admin, next]) await page.context().close();
});
