import { strToU8, zipSync } from 'fflate';
import type { Page } from '@playwright/test';
import { choose, classBox, expect, openFile, test } from './accounts';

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
const file = openFile;
/** What the open project is, and of which course. */
const origin = (page: Page) => page.locator('header p.origin');
const files = (page: Page) => page.getByRole('navigation', { name: 'Dateien' });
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
	await choose(teacher, 'Person suchen', mira.name);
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

	// Its text, and a solution that begins as a copy of it.
	await teacher.getByRole('button', { name: 'Aufgabe', exact: true }).click();
	await expect(teacher.getByText('Dieses Projekt ist privat')).toBeVisible();
	await Promise.all([teacher.waitForResponse((r) => r.request().method() === 'PATCH'), teacher.getByLabel('Aufgabenstellung').fill('Schreibe die Klasse Konto.')]);
	await teacher.getByRole('button', { name: 'Lösung anlegen' }).click();
	await teacher.getByRole('dialog').getByRole('button', { name: 'Lösung anlegen' }).click();
	await expect(origin(teacher)).toHaveText('Lösung Privates Projekt');
	await teacher.getByRole('button', { name: 'Klassendiagramm', exact: true }).click();
	await expect(classBox(teacher, 'KontoTest')).toBeVisible();
	// More can be imported there.
	await teacher.locator('input[type=file]').setInputFiles({ name: 'Zusatz.java', mimeType: 'text/plain', buffer: Buffer.from('public class Zusatz {}') });
	await expect(files(teacher).getByRole('button', { name: 'Zusatz', exact: true })).toBeVisible();
	await saved(teacher);
	await teacher.getByRole('link', { name: 'Vorlage' }).click();
	await expect(teacher.getByRole('heading', { name: 'Konto', exact: true })).toBeVisible();
	await saved(teacher);
	await file(teacher, 'Konto');
	await replace(teacher, 'public class Konto {\n    // Hier fehlt noch alles.\n}\n');
	await saved(teacher);

	// Only the project is listed. The course gets it in a folder.
	await teacher.getByRole('link', { name: 'Zur Übersicht' }).click();
	await expect(teacher.getByRole('listitem').getByRole('link', { name: 'Lösung', exact: true })).toHaveCount(1);
	await expect(teacher.getByRole('listitem')).toHaveCount(1);
	await teacher.getByRole('button', { name: 'Neuer Ordner' }).click();
	await teacher.getByLabel('Name des Ordners').fill('Klasse 10');
	await teacher.getByRole('button', { name: 'Anlegen' }).click();
	await teacher.getByRole('listitem').dragTo(teacher.getByRole('button', { name: 'Klasse 10 0' }));
	await expect(teacher.getByRole('button', { name: 'Klasse 10 1' })).toBeVisible();
	await teacher.getByRole('link', { name: 'Aufgaben' }).click();
	await teacher.getByRole('button', { name: 'Neuer Ordner' }).click();
	await teacher.getByLabel('Name des Ordners').fill('Erste Klassen');
	await teacher.getByRole('button', { name: 'Anlegen' }).click();
	await teacher.getByRole('button', { name: 'Erste Klassen 0' }).click();
	await teacher.getByRole('button', { name: 'Neue Aufgabe' }).click();
	await teacher.getByRole('menuitem', { name: 'Aus meinen Projekten' }).click();
	await expect(teacher.getByText('Wähle eines deiner privaten Projekte.')).toBeVisible();
	// By its place, as well as by its name.
	const tree = teacher.getByRole('group', { name: 'Oder in deinen Ordnern auswählen' });
	await expect(tree.getByRole('button', { name: 'Konto', exact: true })).toHaveCount(0);
	await tree.getByRole('button', { name: 'Klasse 10' }).click();
	await tree.getByRole('button', { name: 'Konto', exact: true }).click();
	await expect(teacher.getByRole('combobox', { name: 'Projekt' })).toHaveValue('Konto');
	await choose(teacher, 'Projekt', 'Konto');
	await expect(tree.getByRole('button', { name: 'Konto', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await teacher.getByRole('dialog').getByRole('button', { name: 'Als Aufgabe stellen' }).click();
	await expect(teacher.getByRole('button', { name: 'Erste Klassen 1' })).toBeVisible();
	await expect(teacher.getByRole('dialog')).toHaveCount(0);
	await expect(teacher.getByText('Entwurf: für den Kurs noch nicht sichtbar.')).toBeVisible();
	const early = await school.open(browser, mira.login);
	await expect(early.getByText('Alle Aufgaben')).toBeVisible();
	await expect(early.getByRole('button', { name: 'Aufgabe beginnen' })).toHaveCount(0);
	await teacher.getByRole('button', { name: 'Veröffentlichen' }).click();
	await expect(teacher.getByText('Alle 3 Tests bestehen')).toBeVisible({ timeout: 40_000 });
	await expect(teacher.getByLabel('Bearbeitungszeit bis')).toHaveValue(/T23:59$/); // in a week
	await teacher.getByRole('group', { name: 'GeheimTest' }).getByRole('checkbox').check();
	await teacher.getByRole('dialog').getByRole('button', { name: 'Veröffentlichen' }).click();
	await expect(teacher.getByText('0 von 2 haben begonnen.')).toBeVisible();
	// It appears without reloading.
	await expect(early.getByRole('button', { name: 'Aufgabe beginnen' })).toBeVisible();
	await early.context().close();
	await teacher.getByRole('link', { name: 'Konto', exact: true }).click();
	await expect(teacher.getByText(/^Veröffentlicht/)).toBeVisible();

	// The student begins.
	const student = await school.open(browser, mira.login);
	await expect(student.getByRole('combobox', { name: 'Kurs' }).locator('option:checked')).toContainText(course);
	await student.getByRole('button', { name: 'Erste Klassen 1' }).click();
	await expect(student.getByRole('button', { name: 'Neuer Ordner' })).toHaveCount(0);
	await student.getByRole('button', { name: 'Aufgabe beginnen' }).click();
	await expect(student.getByText('Schreibe die Klasse Konto.')).toBeVisible();
	await expect(student.getByText('Du musst nichts abgeben')).toBeVisible();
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
	await teacher.getByRole('button', { name: 'Bearbeitungszeit ändern' }).click();
	const past = new Date(Date.now() - 60_000);
	await teacher.getByLabel('Bearbeitungszeit bis').fill(new Date(past.getTime() - past.getTimezoneOffset() * 60_000).toISOString().slice(0, 16));
	await teacher.getByRole('button', { name: 'Speichern' }).click();
	await teacher.getByRole('button', { name: 'Alle nachprüfen' }).click();
	await expect(row).toContainText('stimmt überein', { timeout: 40_000 });
	await expect(row).toContainText('3 von 3');
	await row.getByRole('link', { name: 'Öffnen' }).click();
	await expect(teacher.getByRole('heading', { name: `${mira.name}: Konto` })).toBeVisible();
	await expect(origin(teacher)).toHaveText(`Schülerlösung ${course}`);
	await file(teacher, 'Konto');
	await editor(teacher).click();
	await teacher.keyboard.press('ControlOrMeta+Home');
	await teacher.keyboard.type('// Gut gemacht!\n');
	await expect(editor(student)).toContainText('// Gut gemacht!');
	await student.reload();
	await expect(student.getByText('Die Bearbeitungszeit ist vorbei')).toBeVisible();
	await expect(student.getByRole('button', { name: 'Lösung', exact: true })).toHaveCount(0);
	// The solution has to be released.
	await teacher.getByRole('link', { name: 'Zur Aufgabe' }).click();
	await expect(teacher.getByText('Lösung noch nicht freigeschaltet')).toBeVisible();
	await teacher.goto('/#/tasks');
	await expect(teacher.getByText('Noch nicht freigeschaltet')).toBeVisible();
	await teacher.getByRole('button', { name: 'Ab sofort freischalten' }).click();
	await expect(teacher.getByText('✓ Lösung: Freigeschaltet')).toBeVisible();
	await student.reload();
	await student.getByRole('button', { name: 'Lösung', exact: true }).click();
	await expect(origin(student)).toHaveText(`Lösung ${course}`);
	await student.getByRole('button', { name: 'Mit meinem Code vergleichen' }).click();
	await expect(student.getByRole('dialog').locator('.cm-merge-a')).toContainText('Gut gemacht!');
	await expect(student.getByRole('dialog').locator('.cm-merge-b')).toContainText('stand += betrag');
	await student.getByRole('dialog').getByRole('button', { name: 'Schließen' }).last().click();
	await student.getByRole('link', { name: 'Zu meinem Projekt' }).click();
	await expect(student.getByRole('heading', { name: 'Konto', exact: true }).first()).toBeVisible();
	await expect(student.getByRole('button', { name: 'Neue Klasse' })).toBeVisible();
	// Also for somebody who has never begun. It runs as usual, but nothing can be changed.
	await two.reload();
	await two.getByRole('link', { name: 'Lösung', exact: true }).click();
	await expect(origin(two)).toHaveText(`Lösung ${course}`);
	await expect(two.getByRole('link', { name: 'Zu meinem Projekt' })).toHaveCount(0);
	await file(two, 'Konto');
	await expect(editor(two)).toContainText('stand += betrag');
	const before = await editor(two).textContent();
	await editor(two).click();
	await two.keyboard.type('x');
	for (const key of ['Backspace', 'Delete', 'Enter', 'Tab', 'ControlOrMeta+x', 'ControlOrMeta+v', 'ControlOrMeta+z', 'ControlOrMeta+Shift+i', 'Alt+ArrowDown']) {
		await editor(two).focus();
		await two.keyboard.press('ControlOrMeta+a');
		await two.keyboard.press(key);
	}
	expect(await editor(two).textContent()).toBe(before);
	for (const name of ['Neue Klasse', 'Formatieren', 'Importieren']) await expect(two.getByRole('button', { name })).toHaveCount(0);
	await two.getByRole('button', { name: 'Übersetzen' }).click();
	await expect(two.getByRole('status').filter({ hasText: 'Nur zum Ansehen' })).toBeVisible({ timeout: 40_000 });
	await two.getByRole('button', { name: /^Konto (nicht )?übersetzt$/ }).click({ button: 'right' });
	await expect(two.getByRole('menuitem', { name: 'new Konto()' })).toBeVisible();
	await expect(two.getByRole('menuitem', { name: 'Umbenennen' })).toHaveCount(0);
	await two.getByRole('menuitem', { name: 'new Konto()' }).click();
	await two.getByRole('dialog').getByRole('button', { name: 'Erzeugen' }).click();
	await expect(two.getByRole('dialog')).toHaveCount(0);
	await two.getByRole('link', { name: 'Zur Übersicht' }).click();
	await expect(two.getByRole('button', { name: 'Aufgabe beginnen' })).toBeVisible();
	for (const page of [teacher, student, two]) await page.context().close();
});

test('a changed template, with a file the student has edited', async ({ browser, school }) => {
	const mira = await school.person('Mira');
	const { id: course } = await school.api<{ id: string }>('POST', 'courses', { name: `Kurs ${mira.login}`, year: '' });
	await school.api('POST', `courses/${course}/members`, { users: [mira.id] });
	const { project, task } = await school.assign((await school.project('Tiere')).task, course, null);

	const teacher = await school.open(browser, 'lea');
	const publish = async (again = false) => {
		await teacher.goto(`/#/tasks/${task}`);
		await teacher.getByRole('button', { name: /eröffentlichen$/ }).click();
		// The first time, it is about the working time as well.
		await expect(teacher.getByLabel('Bearbeitungszeit bis')).toHaveCount(again ? 0 : 1);
		await teacher.getByRole('dialog').getByRole('button', { name: 'Veröffentlichen' }).click();
		await expect(teacher.getByText(/^Veröffentlicht/)).toContainText('sieht den aktuellen Stand');
		await expect(teacher.getByRole('button', { name: 'Änderungen veröffentlichen' })).toHaveCount(0);
	};
	const template = async () => {
		await teacher.goto(`/#/s/${project}`);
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
	// Also told next to the code, at once.
	await teacher.getByRole('button', { name: 'Aufgabe', exact: true }).click();
	await expect(teacher.getByText(/hast du geändert: Vorlage\./)).toBeVisible();
	await publish(true);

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
	await page.getByLabel('Kurscode').fill('FALS');
	await page.getByLabel('Vor- und Nachname').fill('Nele Neu');
	await page.getByLabel('Benutzername').fill(login);
	await page.getByLabel('Neues Passwort').fill('noch ein Passwort');
	await page.getByRole('button', { name: 'Konto anlegen' }).click();
	await expect(page.getByRole('alert')).toBeVisible();
	await page.getByLabel('Kurscode').fill(code);
	await page.getByRole('button', { name: 'Konto anlegen' }).click();
	await expect(page.getByRole('heading', { name: 'Kurs mit Code' })).toBeVisible();
	const { members } = await school.api<{ members: { login: string }[] }>('GET', `courses/${course}`);
	expect(members.map((member) => member.login)).toEqual([login]);

	await page.getByRole('link', { name: 'Meine Projekte' }).click();
	await page.getByRole('button', { name: 'Neues Projekt' }).waitFor();
	const zip = zipSync({ 'Konto/Konto.java': strToU8(KONTO), 'Konto/KontoTest.java': strToU8(TESTS) });
	await page.locator('input[type=file]').setInputFiles({ name: 'Konto.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
	await expect(page.getByText(/Ohne die Testklassen KontoTest/)).toBeVisible();
	await context.close();
});

test('a teacher leaves, the course goes to somebody else', async ({ browser, school }) => {
	const [lena, tom] = [await school.person('Lena', 'teacher'), await school.person('Tom', 'teacher')];
	const theirs = await school.open(browser, lena.login);
	const ask = async (method: string, path: string, data: object = {}) => {
		const answer = await theirs.request.fetch(`${school.url}/api/${path}`, { method, ...(method === 'GET' ? {} : { data }), headers: { origin: school.url } });
		expect(answer.ok()).toBe(true);
		return answer.json();
	};
	const { id: project } = await ask('POST', 'projects', { name: `Von ${lena.name}`, state: '' });
	const { task } = await ask('GET', `projects/${project}`);
	const { id: course } = await ask('POST', 'courses', { name: 'Verwaist', year: '' });
	await ask('POST', `tasks/${task}/courses`, { course });
	const { id: empty } = await ask('POST', 'courses', { name: 'Leer', year: '' });
	const { id: shared } = await ask('POST', 'courses', { name: 'Zu zweit', year: '' });
	await ask('PUT', `courses/${shared}/teachers/${tom.id}`, { substitute: false });
	const admin = await school.open(browser, 'lea');
	await admin.goto('/#/users');
	await admin.getByLabel('Suchen').fill(lena.name);
	await admin.getByRole('button', { name: `Mehr zu „${lena.name}“` }).click();
	await admin.getByRole('menuitem', { name: /öschen/ }).click();
	// Only the course without another teacher is asked about.
	const remove = admin.getByRole('dialog').getByRole('button', { name: 'Löschen' });
	await expect(admin.getByRole('dialog').getByRole('combobox')).toHaveCount(2);
	await expect(admin.getByRole('dialog').getByText('Kurse, in denen es noch eine andere Lehrkraft gibt')).toBeVisible();
	await choose(admin, 'Der Kurs „Verwaist“ geht an', tom.name);
	await expect(remove).toBeDisabled();
	await choose(admin, 'Der Kurs „Leer“ geht an', 'Niemanden');
	await remove.click();
	await expect(admin.getByRole('row', { name: lena.name })).toHaveCount(0);
	const next = await school.open(browser, tom.login);
	await next.getByRole('link', { name: 'Aufgaben' }).click();
	await expect(next.getByRole('link', { name: `Von ${lena.name}` })).toBeVisible();
	const left = await school.api<{ id: string }[]>('GET', 'courses');
	expect(left.map((c) => c.id)).toEqual(expect.arrayContaining([course, shared]));
	expect(left.map((c) => c.id)).not.toContain(empty);
	for (const page of [theirs, admin, next]) await page.context().close();
});

test('a project becomes the solution of another one, and the last course is remembered', async ({ browser, school }) => {
	const lena = await school.person('Lena', 'teacher');
	const page = await school.open(browser, lena.login);
	const more = (name: string) => page.getByRole('button', { name: `Mehr zu „${name}“` });
	for (const name of ['Vorlage A', 'Fertig A']) {
		await page.getByRole('button', { name: 'Neues Projekt' }).click();
		await page.getByRole('dialog').getByRole('textbox').fill(name);
		await page.getByRole('button', { name: 'Anlegen' }).click();
		await saved(page);
		await page.getByRole('link', { name: 'Zur Übersicht' }).click();
	}
	await more('Fertig A').click();
	await page.getByRole('menuitem', { name: 'Zur Lösung eines anderen Projekts machen' }).click();
	// With the keyboard; Escape closes only the list.
	const field = page.getByRole('combobox', { name: 'Projekt' });
	await expect(field).toBeFocused();
	await page.keyboard.type('gibt es nicht');
	await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('listbox')).toHaveCount(0);
	await expect(field).toBeVisible();
	await page.keyboard.type('vorl');
	await page.keyboard.press('Enter');
	await expect(field).toHaveValue('Vorlage A');
	await page.getByRole('button', { name: 'Als Lösung verwenden' }).click();
	await expect(page.getByRole('link', { name: 'Fertig A' })).toHaveCount(0);
	await page.getByRole('link', { name: 'Vorlage A' }).click();
	await page.getByRole('link', { name: 'Lösung', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Vorlage A' })).toBeVisible();
	await expect(origin(page)).toHaveText('Lösung Privates Projekt');
	await page.getByRole('link', { name: 'Zur Übersicht' }).click();
	await more('Vorlage A').click();
	await page.getByRole('menuitem', { name: 'Lösung abtrennen' }).click();
	await page.getByRole('button', { name: 'Abtrennen' }).click();
	await expect(page.getByRole('link', { name: 'Fertig A' })).toBeVisible();

	// Straight from the overview to a course; without tests, that is all.
	for (const name of ['Kurs A', 'Kurs B']) {
		const answer = await page.request.post(`${school.url}/api/courses`, { data: { name, year: '' }, headers: { origin: school.url } });
		expect(answer.ok()).toBe(true);
	}
	await more('Vorlage A').click();
	await page.getByRole('menuitem', { name: 'Als Aufgabe stellen' }).click();
	await choose(page, 'Kurs', 'Kurs B');
	await expect(page.getByLabel('Bearbeitungszeit bis')).toHaveCount(0);
	await page.getByRole('button', { name: 'Als Aufgabe stellen' }).click();
	// It goes on where the task is now, which says that it is a draft.
	await expect(page).toHaveURL(/#\/tasks$/);
	await expect(page.getByRole('listitem').filter({ hasText: 'Vorlage A' })).toContainText('Entwurf');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/assigned.png` });
	await expect(page.getByRole('combobox', { name: 'Kurs' }).locator('option:checked')).toHaveText('Kurs B');
	await page.getByRole('link', { name: 'Meine Projekte' }).click();
	await expect(page.getByText('Als Aufgabe in Kurs B')).toBeVisible();
	// The course has a copy: another name for the private project is not one for it.
	await more('Vorlage A').click();
	await page.getByRole('menuitem', { name: 'Umbenennen' }).click();
	await page.getByRole('dialog').getByRole('textbox').fill('Mein Original');
	await page.getByRole('dialog').getByRole('button', { name: 'Umbenennen' }).click();
	await expect(page.getByRole('link', { name: 'Mein Original' })).toBeVisible();
	await page.getByRole('link', { name: 'Aufgaben' }).click();
	const course = page.getByRole('combobox', { name: 'Kurs' });
	await course.selectOption('Kurs B');
	await page.getByRole('button', { name: 'Veröffentlichen' }).click();
	await page.getByRole('dialog').getByRole('combobox', { name: 'Bearbeitungszeit' }).selectOption('Ohne Ende');
	await expect(page.getByLabel('Bearbeitungszeit bis')).toHaveCount(0);
	await expect(page.getByText('werden aber nicht gefragt')).toBeVisible();
	await page.getByRole('dialog').getByRole('button', { name: 'Veröffentlichen' }).click();
	await expect(page.getByText('Ohne Ende der Bearbeitungszeit')).toBeVisible();
	// Nobody is in it yet: it leads to where they are added.
	await page.getByRole('link', { name: 'Noch keine Mitglieder' }).click();
	await expect(page.getByRole('heading', { name: 'Kurs B' })).toBeVisible();
	await page.getByRole('link', { name: 'Aufgaben' }).first().click();
	// Into a folder by dragging, and out again.
	await page.getByRole('button', { name: 'Neuer Ordner' }).click();
	await page.getByLabel('Name des Ordners').fill('Thema');
	await page.getByRole('button', { name: 'Anlegen' }).click();
	const card = page.getByRole('listitem').filter({ hasText: 'Vorlage A' });
	await card.dragTo(page.getByRole('button', { name: 'Thema 0' }));
	await expect(page.getByRole('button', { name: 'Thema 1' })).toBeVisible();
	await card.dragTo(page.getByRole('button', { name: 'Alle Aufgaben' }));
	await expect(page.getByRole('button', { name: 'Thema 0' })).toBeVisible();
	await page.reload();
	await expect(course.locator('option:checked')).toHaveText('Kurs B');
	// Away from the course again. It is gone, and the private project is still there.
	await page.getByRole('link', { name: 'Vorlage A' }).click();
	await expect(page.getByRole('link', { name: 'Noch keine Mitglieder' })).toBeVisible();
	await expect(page.getByRole('table')).toHaveCount(0);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/no-members.png` });
	await page.getByRole('button', { name: 'Aufgabe löschen' }).click();
	await expect(page.getByRole('dialog')).toContainText('Auch das private Projekt, aus dem die Aufgabe entstanden ist, bleibt erhalten.');
	await expect(page.getByRole('dialog')).not.toContainText('In meine Projekte kopieren');
	await page.getByRole('dialog').getByRole('button', { name: 'Löschen', exact: true }).click();
	await expect(page.getByText('In diesem Kurs gibt es noch keine Aufgabe.')).toBeVisible();
	await page.getByRole('link', { name: 'Meine Projekte' }).click();
	await expect(page.getByRole('link', { name: 'Mein Original' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Vorlage A' })).toHaveCount(0);
	await page.context().close();
});

test('the text of a task cannot run anything', async ({ browser, school }) => {
	const lena = await school.person('Lena', 'teacher');
	const mira = await school.person('Mira');
	const { id: course } = await school.api<{ id: string }>('POST', 'courses', { name: `X ${lena.login}`, year: '' });
	await school.api('POST', `courses/${course}/members`, { users: [mira.id] });
	const { task } = await school.assign((await school.project('Böse')).task, course, null);
	await school.api('POST', `tasks/${task}/publish`, { list: [], hidden: [], classes: {} });
	const run = 'window.hacked=1';
	const text = [
		`<script>${run}</script>`,
		`<img src=x onerror="${run}">`,
		`<svg onload="${run}"><iframe srcdoc="<script>parent.${run}</script>">`,
		`[a](javascript:${run})`,
		`[b](java&#115;cript:${run})`,
		`<javascript:${run}>`,
		`[c](data:text/html,<script>${run}</script>)`,
		`![d](x"onerror="${run})`,
		`[e](https://example.org/"onmouseover="${run} "f\" onclick=\"${run}")`,
		`\`\`\`"><img src=x onerror=${run}>\n</code></pre><img src=x onerror=${run}>\n\`\`\``,
		'Ende'
	].join('\n\n');
	await school.api('PATCH', `tasks/${task}`, { text });
	const page = await school.open(browser, mira.login);
	const shown = page.locator('.markdown');
	await page.getByRole('button', { name: 'Karten' }).click();
	await expect(shown).toContainText('Ende');
	const found = await shown.evaluate((root) => {
		const all = [...root.querySelectorAll('*')];
		return {
			tags: all.map((e) => e.tagName).filter((tag) => !['P', 'A', 'PRE', 'CODE', 'BR'].includes(tag)),
			handlers: all.flatMap((e) => e.getAttributeNames()).filter((name) => name.startsWith('on')),
			links: all.filter((e) => e.tagName === 'A').map((e) => new URL((e as HTMLAnchorElement).href).protocol)
		};
	});
	expect(found).toEqual({ tags: [], handlers: [], links: found.links.map(() => 'https:') });
	for (const link of await shown.locator('a').all()) await link.hover();
	expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
	await page.context().close();
});

test('a task belongs to one course, and its text is Markdown', async ({ browser, school }) => {
	const [lena, mira] = [await school.person('Lena', 'teacher'), await school.person('Mira')];
	const courses = await Promise.all(['A', 'B'].map((name) => school.api<{ id: string }>('POST', 'courses', { name: `${name} ${lena.login}`, year: '' })));
	for (const { id } of courses) {
		await school.api('PUT', `courses/${id}/teachers/${lena.id}`, { substitute: false });
		await school.api('POST', `courses/${id}/members`, { users: [mira.id] });
	}
	const { task } = await school.assign((await school.project('Bank')).task, courses[0].id, null);
	await school.api('POST', `tasks/${task}/publish`, { list: [], hidden: [], classes: {} });

	const page = await school.open(browser, lena.login);
	// The course looked at last is there again, wherever one comes from.
	const chosen = page.getByRole('main').getByRole('combobox', { name: 'Kurs' });
	const [a, b] = courses.map((course) => course.id);
	await page.goto(`/#/courses/${b}`);
	await page.getByRole('main').getByRole('link', { name: 'Aufgaben' }).click();
	await expect(chosen).toHaveValue(b);
	await Promise.all([page.waitForResponse((r) => r.url().endsWith('/me/course')), chosen.selectOption(a)]);
	await page.reload();
	await expect(chosen).toHaveValue(a);
	await page.getByRole('link', { name: 'Meine Projekte' }).click();
	await expect(chosen).toHaveCount(0);
	await page.goBack();
	await expect(chosen).toHaveValue(a);
	const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Bank' }) });
	await expect(card).toBeVisible();
	await expect(page.getByRole('button', { name: /^Aufgabenstellung/ })).toHaveCount(0);

	// Written on the page of the task, with the buttons.
	await card.getByRole('link', { name: 'Bank' }).click();
	await page.getByRole('button', { name: /^Aufgabenstellung schreiben/ }).click();
	const field = page.getByRole('textbox', { name: 'Aufgabenstellung' });
	await expect(field).toBeFocused();
	await page.keyboard.type('Schreibe ');
	await page.getByRole('button', { name: 'Fett (Strg+B)' }).click();
	await page.keyboard.type('zwei');
	await page.keyboard.press('ControlOrMeta+b');
	await expect(field).toHaveValue('Schreibe **zwei**');
	await page.keyboard.press('ControlOrMeta+z');
	await expect(field).not.toHaveValue('Schreibe **zwei**');
	await field.fill(`Schreibe **zwei** Klassen:\n\n<b>Konto</b>\n${'\n1. Zeile'.repeat(30)}`);
	await page.getByRole('button', { name: 'Vorschau' }).click();
	await expect(page.locator('strong', { hasText: 'zwei' })).toBeVisible();
	await page.getByRole('button', { name: 'Speichern' }).click();
	await expect(page.getByRole('button', { name: 'Speichern' })).toHaveCount(0);

	// The card shows it, but not all at once.
	await page.getByRole('link', { name: `Aufgaben A ${lena.login}` }).click();
	await page.getByRole('button', { name: 'Karten' }).click();
	await expect(card.locator('strong')).toHaveText('zwei');
	await expect(card.getByText('<b>Konto</b>')).toBeVisible();
	const text = card.locator('.markdown');
	const { height } = (await text.boundingBox())!;
	expect(height).toBeLessThan(200);
	await text.hover();
	await page.mouse.wheel(0, 200);
	await expect.poll(() => text.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

	// The other course gets a copy, and there is no way from one to the other.
	await card.getByRole('link', { name: 'Bank' }).click();
	await expect(page.getByRole('link', { name: `Aufgaben A ${lena.login}` })).toBeVisible();
	await page.getByRole('button', { name: 'Weiterem Kurs geben' }).click();
	await expect(page.getByText('mit dem aktuellen Stand der Vorlage')).toBeVisible();
	await expect(page.getByRole('combobox', { name: 'Kurs' })).toHaveValue(`B ${lena.login}`);
	await page.getByRole('button', { name: 'Als Aufgabe stellen' }).click();
	await expect(page).toHaveURL(/#\/tasks$/);
	await page.getByRole('listitem').getByRole('link', { name: 'Bank' }).click();
	await expect(page.getByRole('link', { name: `Aufgaben B ${lena.login}` })).toBeVisible();
	await expect(page.getByText(`A ${lena.login}`)).toHaveCount(0);
	expect(page.url()).not.toContain(task);
	await page.getByRole('button', { name: /^Aufgabenstellung bearbeiten/ }).click();
	await field.fill('Nur für B');
	await page.getByRole('button', { name: 'Speichern' }).click();
	await expect(page.getByText('Nur für B')).toBeVisible();
	await page.goto(`/#/tasks/${task}`);
	await expect(page.locator('strong', { hasText: 'zwei' })).toBeVisible();
	await expect(page.getByText('Nur für B')).toHaveCount(0);

	// Back to a draft, and published again.
	await page.getByRole('button', { name: 'Zurück zum Entwurf' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Zurück zum Entwurf' }).click();
	await expect(page.getByText('Diese Aufgabe ist noch ein Entwurf')).toBeVisible();
	await page.getByRole('button', { name: 'Veröffentlichen', exact: true }).click();
	await page.getByRole('dialog').getByRole('button', { name: /eröffentlichen$/ }).click();
	await expect(page.getByRole('button', { name: 'Zurück zum Entwurf' })).toBeVisible();

	// Only the time can be changed there.
	await page.getByRole('button', { name: 'Bearbeitungszeit ändern' }).click();
	await expect(page.getByLabel('Bearbeitungszeit bis')).toBeVisible();
	await expect(page.getByRole('dialog').getByRole('combobox')).toHaveCount(1);
	await page.getByRole('button', { name: 'Abbrechen' }).click();

	const student = await school.open(browser, mira.login);
	const theirs = student.getByRole('main').getByRole('combobox', { name: 'Kurs' });
	for (const id of [b, a]) {
		await Promise.all([student.waitForResponse((r) => r.url().endsWith('/me/course')), theirs.selectOption(id)]);
		await student.reload();
		await expect(theirs).toHaveValue(id);
	}
	await student.getByRole('button', { name: 'Karten' }).click();
	await expect(student.locator('strong', { hasText: 'zwei' })).toBeVisible();
	await student.getByRole('button', { name: 'Aufgabe beginnen' }).click();
	await expect(student.locator('strong', { hasText: 'zwei' })).toBeVisible();
	for (const each of [page, student]) await each.context().close();
});

test('running tasks and those opened last come first, and a teacher works along', async ({ browser, school }) => {
	const mira = await school.person('Mira');
	const { id: course } = await school.api<{ id: string }>('POST', 'courses', { name: `Kurs ${mira.login}` });
	await school.api('POST', `courses/${course}/members`, { users: [mira.id] });
	const { id: folder } = await school.api<{ id: string }>('POST', `courses/${course}/folders`, { name: 'Thema' });
	const tasks: Record<string, string> = {};
	const hour = 3_600_000;
	for (const [name, due] of [['A', null], ['B', null], ['C', -hour], ['D', null], ['E', null], ['Morgen', 24 * hour], ['Jetzt', hour]] as const) {
		const { task } = await school.assign((await school.project(name)).task, course, due && Date.now() + due);
		tasks[name] = task;
		await school.api('POST', `tasks/${task}/publish`, { list: [], hidden: [], classes: {} });
	}
	await school.api('PUT', `tasks/${tasks.A}/courses/${course}`, { folder });
	const lists = (page: Page) => page.locator('main section ul').evaluateAll((all) => all.map((ul) => `${ul.previousElementSibling!.textContent}: ${[...ul.querySelectorAll('h3')].map((h) => h.textContent!.trim()).join(' ')}`));

	const student = await school.open(browser, mira.login);
	const card = (page: Page, name: string) => page.locator('main li').filter({ has: page.getByRole('heading', { name, exact: true }) });
	await expect.poll(() => lists(student)).toEqual(['Läuft gerade: Jetzt Morgen', 'Weitere Aufgaben: E D C B A']);
	for (const name of ['E', 'B', 'D', 'C', 'Morgen']) {
		await card(student, name).getByRole('button', { name: 'Aufgabe beginnen' }).click();
		await expect(student.getByRole('heading', { name, exact: true }).first()).toBeVisible();
		await saved(student);
		await student.getByRole('link', { name: 'Zurück' }).click();
		await expect(card(student, name).getByRole('button', { name: 'Weiter bearbeiten' })).toBeVisible();
	}
	expect(await lists(student)).toEqual(['Läuft gerade: Jetzt Morgen', 'Zuletzt geöffnet: C D B', 'Weitere Aufgaben: E A']);
	// Everybody chooses how they are listed, and it is kept.
	const saves = () => student.waitForResponse((r) => r.url().endsWith('me/settings'));
	await Promise.all([saves(), student.getByRole('combobox', { name: 'Sortierung' }).selectOption('Name')]);
	expect((await lists(student))[2]).toBe('Weitere Aufgaben: A E');
	expect((await card(student, 'A').boundingBox())!.height).toBeLessThan(90);
	await Promise.all([saves(), student.getByRole('button', { name: 'Karten' }).click()]);
	await student.reload();
	await expect(student.getByRole('button', { name: 'Karten' })).toHaveAttribute('aria-pressed', 'true');
	await expect.poll(() => lists(student)).toEqual(['Läuft gerade: Jetzt Morgen', 'Zuletzt geöffnet: C D B', 'Weitere Aufgaben: A E']);
	expect((await card(student, 'A').boundingBox())!.height).toBeGreaterThan(90);
	await student.getByRole('button', { name: 'Thema 1' }).click();
	await expect.poll(() => lists(student)).toEqual(['Läuft gerade: Jetzt Morgen', 'In diesem Ordner: A']);
	await student.getByRole('button', { name: 'Kein Ordner 6' }).click();
	await expect.poll(() => lists(student)).toEqual(['Läuft gerade: Jetzt Morgen', 'Kein Ordner: B C D E']);

	// The teacher begins like a student. The class doesn't see that, nor does the table.
	const teacher = await school.open(browser, 'lea');
	await teacher.getByRole('link', { name: 'Aufgaben' }).click();
	await teacher.getByRole('combobox', { name: 'Kurs' }).selectOption(course);
	await card(teacher, 'Jetzt').getByRole('button', { name: 'Selbst beginnen' }).click();
	await expect(teacher.getByText('Das ist dein eigener Stand')).toBeVisible();
	await teacher.getByRole('button', { name: 'Neue Klasse' }).click();
	await teacher.getByRole('dialog').getByRole('textbox').fill('Vorgemacht');
	await teacher.getByRole('button', { name: 'Anlegen' }).click();
	await saved(teacher);
	await teacher.getByRole('link', { name: 'Zur Übersicht' }).click();
	await expect(card(teacher, 'Jetzt').getByText('0 von 1 haben begonnen.')).toBeVisible();
	// On the page of the task as well.
	await teacher.getByRole('link', { name: 'Jetzt', exact: true }).click();
	await expect(teacher.getByRole('rowheader')).toHaveCount(1);
	await teacher.getByRole('button', { name: 'Selbst weiterarbeiten' }).click();
	await expect(files(teacher).getByRole('button', { name: 'Vorgemacht', exact: true })).toBeVisible();

	// Removing a student warns first.
	await teacher.goto(`/#/courses/${course}`);
	const remove = teacher.getByRole('button', { name: `${mira.name} aus dem Kurs entfernen` });
	await remove.click();
	const dialog = teacher.getByRole('dialog');
	await expect(dialog.getByText('Bereits begonnene Aufgaben bleiben vollständig erhalten')).toBeVisible();
	await dialog.getByRole('button', { name: 'Abbrechen' }).click();
	await expect(remove).toBeVisible();
	await remove.click();
	await dialog.getByRole('button', { name: 'Aus dem Kurs entfernen' }).click();
	await expect(remove).toHaveCount(0);
	await student.goto('/#/projects');
	await expect(student.getByRole('link', { name: 'Morgen' })).toBeVisible();
	await teacher.context().close();
	await student.context().close();
});

test('a student starts over; without a text there is no tab for it', async ({ browser, school }) => {
	const mira = await school.person('Mira');
	const { id: course } = await school.api<{ id: string }>('POST', 'courses', { name: `Kurs ${mira.login}` });
	await school.api('POST', `courses/${course}/members`, { users: [mira.id] });
	const { task } = await school.assign((await school.project('Leer')).task, course, null);
	await school.api('POST', `tasks/${task}/publish`, { list: [], hidden: [], classes: {} });
	const page = await school.open(browser, mira.login);
	const more = page.getByRole('button', { name: 'Mehr zur Aufgabe „Leer“' });
	await expect(page.getByRole('button', { name: 'Aufgabe beginnen' })).toBeVisible();
	await expect(more).toHaveCount(0);
	await page.getByRole('button', { name: 'Aufgabe beginnen' }).click();
	await saved(page);
	const tab = page.getByRole('button', { name: 'Aufgabe', exact: true });
	await expect(page.getByRole('heading', { name: 'Klassendiagramm' })).toBeVisible();
	await expect(tab).toHaveCount(0);
	await page.getByRole('button', { name: 'Neue Klasse' }).click();
	await page.getByRole('dialog').getByRole('textbox').fill('Meins');
	await page.getByRole('button', { name: 'Anlegen' }).click();
	await expect(files(page).getByRole('button', { name: 'Meins', exact: true })).toBeVisible();
	await saved(page);
	await page.getByRole('link', { name: 'Zur Übersicht' }).click();

	await school.api('PATCH', `tasks/${task}`, { text: 'Schreibe etwas.' });
	const restart = async (sure: string) => {
		await more.click();
		await page.getByRole('menuitem', { name: 'Neu beginnen' }).click();
		await expect(page.getByRole('dialog')).toContainText('unter „Verlauf“ erhalten');
		await page.getByRole('dialog').getByRole('button', { name: sure }).click();
	};
	// Not in a software project.
	await expect(more).toBeVisible(); // the overview is there
	await school.api('PATCH', `tasks/${task}`, { team: true });
	await page.reload();
	await expect(page.getByRole('button', { name: 'Weiter bearbeiten' })).toBeVisible();
	await expect(more).toHaveCount(0);
	await school.api('PATCH', `tasks/${task}`, { team: false });
	await page.reload();
	await restart('Abbrechen');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await restart('Neu beginnen');
	await saved(page);
	await expect(tab).toBeVisible();
	await expect(page.getByText('Schreibe etwas.')).toBeVisible();
	await expect(files(page).getByRole('button', { name: 'Meins', exact: true })).toHaveCount(0);

	// What there was can be fetched back.
	await page.getByRole('button', { name: 'Verlauf' }).click();
	await page.getByRole('list', { name: 'Verlauf' }).getByRole('listitem').nth(1).getByRole('button').click();
	await page.getByRole('dialog').getByRole('button', { name: 'Ganzen Stand wiederherstellen' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Schließen' }).click();
	await page.getByRole('button', { name: 'Klassendiagramm', exact: true }).click();
	await expect(classBox(page, 'Meins')).toBeVisible();
	await page.context().close();
});

test('a task in Python', async ({ browser, school }) => {
	const lena = await school.person('Lena', 'teacher');
	const mira = await school.person('Mira');
	const course = `Python ${mira.login}`;
	const teacher = await school.open(browser, lena.login);
	await teacher.getByRole('link', { name: 'Kurse' }).click();
	await teacher.getByRole('button', { name: 'Neuer Kurs' }).click();
	await teacher.getByRole('dialog').getByLabel('Kurs', { exact: true }).fill(course);
	await teacher.getByRole('button', { name: 'Anlegen' }).click();
	await teacher.getByRole('button', { name: 'Vorhandene Konten hinzufügen' }).click();
	await choose(teacher, 'Person suchen', mira.name);
	await teacher.getByRole('button', { name: '1 hinzufügen' }).click();

	await teacher.getByRole('link', { name: 'Meine Projekte' }).click();
	await teacher.getByRole('button', { name: 'Neues Projekt' }).click();
	await teacher.getByRole('textbox', { name: 'Name des Projekts' }).fill('Schleifen');
	await teacher.getByRole('radio', { name: /^Python/ }).check();
	await teacher.getByRole('button', { name: 'Anlegen' }).click();
	await saved(teacher);
	await file(teacher, 'main.py');
	await replace(teacher, 'for i in range(3):\n    print("Zeile", i)\n');
	await saved(teacher);
	await teacher.getByRole('button', { name: 'Aufgabe', exact: true }).click();
	await Promise.all([teacher.waitForResponse((r) => r.request().method() === 'PATCH'), teacher.getByLabel('Aufgabenstellung').fill('Gib vier Zeilen aus.')]);
	await teacher.getByRole('link', { name: 'Zur Übersicht' }).click();
	await expect(teacher.getByRole('listitem').filter({ hasText: 'Schleifen' })).toContainText('Python');
	await teacher.getByRole('link', { name: 'Aufgaben' }).click();
	await teacher.getByRole('button', { name: 'Neue Aufgabe' }).click();
	await teacher.getByRole('menuitem', { name: 'Aus meinen Projekten' }).click();
	await choose(teacher, 'Projekt', 'Schleifen');
	await teacher.getByRole('dialog').getByRole('button', { name: 'Als Aufgabe stellen' }).click();
	await teacher.getByRole('button', { name: 'Veröffentlichen' }).click();
	await teacher.getByRole('dialog').getByRole('button', { name: 'Veröffentlichen' }).click();
	await expect(teacher.getByText('0 von 1 haben begonnen.')).toBeVisible();

	const student = await school.open(browser, mira.login);
	await student.getByRole('button', { name: 'Aufgabe beginnen' }).click();
	await expect(student.getByText('Gib vier Zeilen aus.')).toBeVisible();
	await saved(student);
	await student.getByRole('button', { name: 'Ausführen' }).click();
	await expect(student.getByRole('log')).toContainText('Zeile 2', { timeout: 40_000 });
	await student.getByRole('navigation', { name: 'Aufgabe' }).getByRole('button', { name: 'Dateien' }).click();
	await file(student, 'main.py');
	await replace(student, 'for i in range(4):\n    print("Zeile", i)\n');
	await saved(student);
	await student.getByRole('link', { name: 'Zur Übersicht' }).click();
	await expect(student.getByRole('listitem').filter({ hasText: 'Schleifen' })).toContainText('Python');

	// The teacher looks at it, and can run it.
	await teacher.getByRole('link', { name: 'Schleifen', exact: true }).first().click();
	await expect(teacher.getByText(/^Veröffentlicht/)).toBeVisible();
});

test('files dropped where there is no place for them: it says where they belong', async ({ browser, school }) => {
	const [lena, mira, timo] = [await school.person('Lena', 'teacher'), await school.person('Mira'), await school.person('Timo', 'teacher')];
	const { id: course } = await school.api<{ id: string }>('POST', 'courses', { name: `Kurs ${lena.login}`, year: '' });
	await school.api('PUT', `courses/${course}/teachers/${lena.id}`, { substitute: false });
	await school.api('POST', `courses/${course}/members`, { users: [mira.id] });
	for (const [person, there, text, go] of [
		[timo, 'Du hast noch keinen Kurs.', 'Jede Aufgabe gehört zu einem Kurs.', 'Zu „Kurse“'],
		[mira, 'In diesem Kurs gibt es noch keine Aufgabe.', 'Aufgaben stellt deine Lehrkraft.', 'Zu „Meine Projekte“']
	] as const) {
		const page = await school.open(browser, person.login);
		await page.getByRole('link', { name: person === timo ? 'Aufgaben' : 'Kurse', exact: true }).click();
		await expect(page.getByText(there)).toBeVisible();
		await drop(page, { 'A.java': 'class A {}' });
		await expect(page.getByRole('dialog')).toContainText('Hier lassen sich keine Dateien ablegen');
		await expect(page.getByRole('dialog')).toContainText(text);
		await page.getByRole('button', { name: go }).click();
		await expect(page).toHaveURL(person === timo ? /#\/courses$/ : /#\/projects$/);
		await page.context().close();
	}
});

test('a teacher makes tasks in the course: empty, dropped and uploaded', async ({ browser, school }) => {
	const [lena, mira] = [await school.person('Lena', 'teacher'), await school.person('Mira')];
	const name = `Kurs ${lena.login}`;
	const { id: course } = await school.api<{ id: string }>('POST', 'courses', { name, year: '' });
	await school.api('PUT', `courses/${course}/teachers/${lena.id}`, { substitute: false });
	await school.api('POST', `courses/${course}/members`, { users: [mira.id] });
	await school.api('POST', `courses/${course}/folders`, { name: 'Woche 1', parent: null });
	const page = await school.open(browser, lena.login);
	const tasks = page.getByRole('link', { name: 'Aufgaben', exact: true });
	const entry = (name: string) => page.getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });
	const toCourse = async () => {
		await page.getByRole('link', { name: /^Zu/ }).first().click();
		await tasks.click();
	};
	await tasks.click();
	await expect(page.getByText('Lege mit „Neue Aufgabe“ eine an oder ziehe Dateien hierher.')).toBeVisible();

	// Empty, in the folder that is shown.
	await page.getByRole('button', { name: 'Woche 1 0' }).click();
	await page.getByRole('button', { name: 'Neue Aufgabe' }).click();
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/new-task-menu.png` });
	await page.getByRole('menuitem', { name: 'Leer beginnen' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText('Die Aufgabe ist zuerst ein Entwurf.');
	await expect(dialog.getByRole('combobox', { name: 'Ordner' })).toHaveValue('Woche 1');
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/new-task.png` });
	await dialog.getByLabel('Name', { exact: false }).first().fill('Leere Aufgabe');
	await dialog.getByRole('button', { name: 'Anlegen' }).click();
	await expect(origin(page)).toContainText(name);
	await toCourse();
	await expect(page.getByRole('button', { name: 'Woche 1 1' })).toBeVisible();
	await expect(entry('Leere Aufgabe')).toContainText('Entwurf');

	// Dropped, with what belongs to its text.
	await page.getByRole('button', { name: /^Alle Aufgaben/ }).click();
	await drop(page, { 'Konto.java': KONTO, 'README.md': 'Schreibe ein **Konto**.', 'Blatt.pdf': '%PDF-1' });
	await expect(origin(page)).toContainText(name);
	await expect(classBox(page, 'Konto')).toBeVisible();
	await page.getByRole('button', { name: 'Aufgabe', exact: true }).click();
	await expect(page.getByLabel('Aufgabenstellung')).toHaveValue('Schreibe ein **Konto**.');
	await expect(page.getByRole('list', { name: 'PDFs zur Aufgabe' }).getByRole('listitem')).toHaveText(['Blatt.pdf']);
	await toCourse();
	await expect(entry('Konto')).toContainText('Entwurf');

	// With the menu.
	const choosing = page.waitForEvent('filechooser');
	await page.getByRole('button', { name: 'Neue Aufgabe' }).click();
	await page.getByRole('menuitem', { name: 'Vom Computer hochladen' }).click();
	await (await choosing).setFiles({ name: 'schleife.py', mimeType: 'text/x-python', buffer: Buffer.from('print(1)\n') });
	await expect(origin(page)).toContainText(name);
	await toCourse();
	await expect(entry('schleife')).toContainText('Python');
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/new-tasks.png` });

	// None of them is a private project, and a student gets what is published.
	await page.getByRole('link', { name: 'Meine Projekte' }).click();
	await expect(page.getByText('Hier ist noch kein privates Projekt.')).toBeVisible();
	await tasks.click();
	await entry('schleife').getByRole('button', { name: 'Veröffentlichen' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Veröffentlichen' }).click();
	await expect(page.getByText('0 von 1 haben begonnen.')).toBeVisible();
	const student = await school.open(browser, mira.login);
	await expect(student.getByRole('button', { name: 'Aufgabe beginnen' })).toHaveCount(1);
	await student.getByRole('button', { name: 'Aufgabe beginnen' }).click();
	await expect(origin(student)).toContainText(name);
	await student.context().close();

	// On the page of a task, it says where they belong.
	await entry('Konto').getByRole('link', { name: 'Konto', exact: true }).click();
	await expect(page).toHaveURL(/#\/tasks\/\w+$/); // the overview has a heading of that name too
	await expect(page.getByRole('heading', { name: 'Konto', level: 1 })).toBeVisible();
	await drop(page, { 'A.java': 'class A {}' });
	await expect(page.getByRole('dialog')).toContainText('öffne ihr Projekt und ziehe sie dort hinein.');
	await page.getByRole('dialog').getByRole('button', { name: 'Abbrechen' }).click();

	// Only a task without a private project has to be kept before it is deleted.
	const removing = async (text: string) => {
		await page.getByRole('button', { name: 'Aufgabe löschen' }).click();
		await expect(dialog).toContainText(text);
		await dialog.getByRole('button', { name: 'Abbrechen' }).click();
	};
	await removing('wähle vorher „In meine Projekte kopieren“');
	const place = page.url();

	// Kept in a folder of the teacher's own, from its page and from the menu.
	await page.request.post(`${school.url}/api/folders`, { data: { name: 'Material', parent: null }, headers: { origin: school.url } });
	await page.getByRole('button', { name: 'In meine Projekte kopieren' }).click();
	await choose(page, 'Ordner', 'Material');
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/keep.png` });
	await dialog.getByRole('button', { name: 'Kopieren', exact: true }).click();
	await expect(page).toHaveURL(/#\/projects$/);
	await expect(page.getByRole('button', { name: 'Material 1' })).toBeVisible();
	await expect(entry('Konto')).toBeVisible();
	await expect(dialog).toHaveCount(0);
	await page.goto(place);
	await removing('Auch das private Projekt');
	await tasks.click();
	await page.getByRole('button', { name: 'Mehr zur Aufgabe „schleife“' }).click();
	await page.getByRole('menuitem', { name: 'In meine Projekte kopieren' }).click();
	await dialog.getByRole('button', { name: 'Kopieren', exact: true }).click();
	await expect(entry('schleife')).toBeVisible();
	await entry('Konto').getByRole('link', { name: 'Konto', exact: true }).click();
	await expect(origin(page)).toHaveText('Privates Projekt');
	await expect(classBox(page, 'Konto')).toBeVisible();
	await page.getByRole('button', { name: 'Aufgabe', exact: true }).click();
	await expect(page.getByLabel('Aufgabenstellung')).toHaveValue('Schreibe ein **Konto**.');
	await expect(page.getByRole('list', { name: 'PDFs zur Aufgabe' }).getByRole('listitem')).toHaveText(['Blatt.pdf']);
	await page.context().close();
});

test('back in the folder of before, and what an open project is', async ({ browser, school }) => {
	const lena = await school.person('Lena', 'teacher');
	const mira = await school.person('Mira');
	const page = await school.open(browser, lena.login);
	const ask = async (method: string, path: string, data?: object) => (await page.request.fetch(`/api/${path}`, { method, data, headers: { origin: school.url } })).json();
	const name = `Kurs ${mira.login}`;
	const { id: course } = await ask('POST', 'courses', { name, year: '2026/27' });
	await ask('POST', 'courses', { name: `Anderer ${mira.login}`, year: '2026/27' });
	await ask('POST', `courses/${course}/members`, { users: [mira.id] });
	const { id: project } = await ask('POST', 'projects', { name: 'Bank', state: '' });
	const { task: from } = await ask('GET', `projects/${project}`);
	const { task } = await ask('POST', `tasks/${from}/courses`, { course, due: null });
	const { id: folder } = await ask('POST', `courses/${course}/folders`, { name: 'Woche 1', parent: null });
	await ask('POST', `tasks/${task}/publish`, { list: [], hidden: [], classes: {} });
	await ask('PUT', `tasks/${task}/courses/${course}`, { published: true, folder });

	await page.getByRole('link', { name: 'Aufgaben' }).click();
	await page.locator('.side select').selectOption(course);
	const tree = page.getByRole('navigation', { name: 'Ordner' });
	const inFolder = (page: Page) => expect(page.getByRole('heading', { name: 'Woche 1' })).toBeVisible();
	await tree.getByRole('button', { name: /^Woche 1/ }).click();
	await inFolder(page);
	await page.getByRole('link', { name: 'Bank' }).click();
	await page.getByRole('link', { name: 'Vorlage öffnen' }).click();
	await expect(origin(page)).toHaveText(`Vorlage ${name}`);
	await page.getByRole('link', { name: 'Zur Aufgabe' }).first().click();
	await page.locator('.page-head a[href="#/tasks"]').click();
	await inFolder(page);
	await page.getByRole('button', { name: 'Selbst beginnen' }).click();
	await expect(origin(page)).toHaveText(`Meine Bearbeitung ${name}`);
	await page.goBack();
	await inFolder(page);
	await page.reload();
	await inFolder(page);
	// Among the projects it is another one.
	await page.getByRole('link', { name: 'Meine Projekte' }).click();
	await expect(page.getByRole('heading', { name: 'Alle Projekte' })).toBeVisible();
	await page.getByRole('link', { name: 'Bank' }).click();
	await expect(origin(page)).toHaveText('Privates Projekt');

	// Students have their own.
	const student = await school.open(browser, mira.login);
	await expect(student.getByRole('heading', { name: 'Bank' })).toBeVisible();
	await expect(student.getByRole('heading', { name: 'Woche 1' })).toHaveCount(0);
	await student.getByRole('navigation', { name: 'Ordner' }).getByRole('button', { name: /^Woche 1/ }).click();
	await student.getByRole('button', { name: 'Aufgabe beginnen' }).click();
	await expect(origin(student)).toHaveText(`Meine Bearbeitung ${name}`);
	await student.getByRole('link', { name: 'Zur Übersicht' }).click();
	await inFolder(student);

	// It is gone meanwhile.
	await ask('DELETE', `courses/${course}/folders/${folder}`);
	for (const one of [page, student]) {
		await one.goto('/#/tasks');
		await expect(one.getByRole('heading', { name: new RegExp(name) }).first()).toBeVisible();
		await expect(one.getByRole('heading', { name: 'Woche 1' })).toHaveCount(0);
	}
	await page.context().close();
	await student.context().close();
});

/** Drops files anywhere on the page. */
async function drop(page: Page, dropped: Record<string, string>) {
	const data = await page.evaluateHandle((dropped) => {
		const data = new DataTransfer();
		for (const [name, text] of Object.entries(dropped)) data.items.add(new File([text], name));
		return data;
	}, dropped);
	await page.locator('body').dispatchEvent('dragover', { dataTransfer: data });
	await page.locator('body').dispatchEvent('drop', { dataTransfer: data });
}

test('PDFs and Markdown files are the text of a task', async ({ browser, school }) => {
	const lena = await school.person('Lena', 'teacher');
	const mira = await school.person('Mira');
	const page = await school.open(browser, lena.login);
	const ask = async (method: string, path: string, data?: object) => (await page.request.fetch(`/api/${path}`, { method, data, headers: { origin: school.url } })).json();
	const { id: course } = await ask('POST', 'courses', { name: `Kurs ${mira.login}`, year: '2026/27' });
	await ask('POST', `courses/${course}/members`, { users: [mira.id] });
	const pdfs = (page: Page) => page.getByRole('list', { name: 'PDFs zur Aufgabe' });
	const text = page.getByLabel('Aufgabenstellung');

	// Without a project there is nothing they could belong to.
	await drop(page, { 'Blatt.pdf': '%PDF-1' });
	await expect(page.getByRole('alert')).toContainText('Öffne das Projekt und lege sie dort ab.');

	// A whole project with one Markdown file and a PDF.
	const zip = zipSync({ 'Konto/Konto.java': strToU8(KONTO), 'Konto/README.md': strToU8('Schreibe ein **Konto**.'), 'Konto/Blatt 1.pdf': strToU8('%PDF-eins') });
	await page.locator('input[type=file]').setInputFiles({ name: 'Konto.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
	await expect(classBox(page, 'Konto')).toBeVisible();
	await expect(page.getByRole('list', { name: 'Weitere Dateien' })).toHaveCount(0);
	await page.getByRole('button', { name: 'Aufgabe', exact: true }).click();
	await expect(text).toHaveValue('Schreibe ein **Konto**.');
	await expect(pdfs(page).getByRole('listitem')).toHaveText(['Blatt 1.pdf']);

	// Dropped into the open project, from the diagram too.
	await page.getByRole('button', { name: 'Klassendiagramm', exact: true }).click();
	await drop(page, { 'Blatt 2.pdf': '%PDF-zwei', 'mehr.md': 'Und eine Bank.' });
	await page.getByRole('dialog').getByRole('button', { name: 'Darunter anfügen' }).click();
	await expect(text).toHaveValue('Schreibe ein **Konto**.\n\nUnd eine Bank.');
	await expect(pdfs(page).getByRole('listitem')).toHaveText(['Blatt 1.pdf', 'Blatt 2.pdf']);
	await page.getByRole('button', { name: 'Klassendiagramm', exact: true }).click();
	await expect(page.getByRole('list', { name: 'Weitere Dateien' })).toHaveCount(0);
	await page.getByRole('button', { name: 'Aufgabe', exact: true }).click();

	// With the button, which refuses what is none.
	await page.locator('input[data-pdf]').setInputFiles([{ name: 'falsch.pdf', mimeType: 'application/pdf', buffer: Buffer.from('nein') }, { name: 'Blatt 3.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-drei') }]);
	await expect(page.getByText('falsch.pdf: Das ist keine PDF-Datei.')).toBeVisible();
	await expect(pdfs(page).getByRole('listitem')).toHaveCount(3);
	await page.getByRole('button', { name: 'Blatt 3.pdf löschen' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
	await expect(pdfs(page).getByRole('listitem')).toHaveCount(2);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/teach.png` });

	// All of it is there again later, and in the copy of the course.
	await saved(page);
	await page.reload();
	await page.getByRole('button', { name: 'Aufgabe', exact: true }).click();
	await expect(text).toHaveValue('Schreibe ein **Konto**.\n\nUnd eine Bank.');
	const project = page.url().split('/').at(-1);
	const { task: from } = await ask('GET', `projects/${project}`);
	const { task } = await ask('POST', `tasks/${from}/courses`, { course, due: null });
	await ask('POST', `tasks/${task}/publish`, { list: [], hidden: [], classes: {} });
	await ask('PUT', `tasks/${task}/courses/${course}`, { published: true });
	await page.goto(`/#/tasks/${task}`);
	await expect(pdfs(page).getByRole('listitem')).toHaveCount(2);
	await expect(page.getByRole('button', { name: 'PDF hochladen' })).toBeVisible();

	// Students have them below the text, or alone.
	const student = await school.open(browser, mira.login);
	await student.getByRole('button', { name: 'Karten' }).click();
	await expect(pdfs(student).getByRole('listitem')).toHaveText(['Blatt 1.pdf', 'Blatt 2.pdf']);
	if (process.env.SHOTS) await student.screenshot({ path: `${process.env.SHOTS}/cards.png` });
	await student.getByRole('button', { name: 'Aufgabe beginnen' }).click();
	await expect(origin(student)).toBeVisible(); // the overview has the same text and PDFs
	await expect(student.getByText('Und eine Bank.')).toBeVisible();
	const link = student.getByRole('link', { name: 'Blatt 1.pdf', exact: true });
	await expect(link).toHaveAttribute('target', '_blank');
	const answer = await student.request.get((await link.getAttribute('href'))!);
	expect(answer.headers()['content-type']).toBe('application/pdf');
	expect(await answer.text()).toBe('%PDF-eins');
	const download = student.waitForEvent('download');
	await student.getByRole('link', { name: 'Blatt 1.pdf herunterladen' }).click();
	expect((await download).suggestedFilename()).toBe('Blatt 1.pdf');
	await expect(student.getByRole('button', { name: 'PDF hochladen' })).toHaveCount(0);
	await ask('PATCH', `tasks/${task}`, { text: '' });
	await student.reload();
	await expect(student.getByRole('button', { name: 'Aufgabe', exact: true })).toHaveAttribute('aria-current', 'true');
	await expect(pdfs(student).getByRole('listitem')).toHaveCount(2);
	if (process.env.SHOTS) await student.screenshot({ path: `${process.env.SHOTS}/student.png` });
	await page.context().close();
	await student.context().close();
});

test('students begin projects of their own among the tasks', async ({ browser, school }) => {
	const lena = await school.person('Lena', 'teacher');
	const mira = await school.person('Mira');
	const teacher = await school.open(browser, lena.login);
	const ask = async (method: string, path: string, data?: object) => (await teacher.request.fetch(`/api/${path}`, { method, data, headers: { origin: school.url } })).json();
	const name = `Kurs ${mira.login}`;
	const { id: course } = await ask('POST', 'courses', { name, year: '2026/27' });
	await ask('POST', `courses/${course}/members`, { users: [mira.id] });
	for (const folder of ['Woche 1', 'Woche 2']) await ask('POST', `courses/${course}/folders`, { name: folder, parent: null });

	const page = await school.open(browser, mira.login);
	const tree = page.getByRole('navigation', { name: 'Ordner' });
	await tree.getByRole('button', { name: 'Woche 1 0' }).click();
	await page.getByRole('button', { name: 'Eigenes Projekt beginnen' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText('Lehrkräfte sehen dieses Projekt nicht, außer du lädst sie ein.');
	await expect(dialog.getByRole('combobox', { name: 'Ordner' })).toHaveValue('Woche 1');
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/new.png` });
	await dialog.getByLabel('Name', { exact: false }).first().fill('Mein Spiel');
	await dialog.getByRole('button', { name: 'Anlegen' }).click();
	await expect(origin(page)).toHaveText(`Privates Projekt ${name}`);
	await saved(page);
	await expect(page.getByRole('button', { name: 'Aufgabe', exact: true })).toHaveCount(0);
	await page.getByRole('link', { name: 'Zur Übersicht' }).click();

	// It is where the student has put it, and moves by dragging or the menu.
	await expect(tree.getByRole('button', { name: 'Woche 1 1' })).toBeVisible();
	const entry = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Mein Spiel' }) });
	await entry.dragTo(tree.getByRole('button', { name: 'Woche 2 0' }));
	await expect(tree.getByRole('button', { name: 'Woche 2 1' })).toBeVisible();
	await tree.getByRole('button', { name: new RegExp('^Alle Aufgaben') }).click();
	await expect(page.getByRole('listitem').getByText('Eigenes Projekt')).toBeVisible();
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/own.png` });
	const more = page.getByRole('button', { name: /^Mehr .*Mein Spiel/ });
	await more.click();
	await page.getByRole('menuitem', { name: 'In Ordner verschieben' }).click();
	await choose(page, 'Ordner', 'Woche 1');
	await page.getByRole('dialog').getByRole('button', { name: 'Verschieben' }).click();
	await expect(tree.getByRole('button', { name: 'Woche 1 1' })).toBeVisible();
	await more.click();
	await page.getByRole('menuitem', { name: 'Umbenennen' }).click();
	await page.getByRole('dialog').getByRole('textbox').fill('Unser Spiel');
	await page.getByRole('dialog').getByRole('button', { name: 'Umbenennen' }).click();
	await expect(page.getByRole('link', { name: 'Unser Spiel' })).toBeVisible();

	// The teacher sees nothing of it.
	await teacher.getByRole('link', { name: 'Aufgaben' }).click();
	await expect(teacher.getByRole('button', { name: 'Woche 1 0' })).toBeVisible();
	await expect(teacher.getByText('Unser Spiel')).toHaveCount(0);

	// Without the course it is among the other projects.
	await page.getByRole('link', { name: 'Meine Projekte' }).click();
	await expect(page.getByRole('button', { name: 'Neues Projekt' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Unser Spiel' })).toHaveCount(0);
	await ask('DELETE', `courses/${course}`);
	await page.reload();
	await expect(page.getByRole('link', { name: 'Unser Spiel' })).toBeVisible();
	await page.context().close();
	await teacher.context().close();
});

test('hints on the way: for a teacher', async ({ browser, school }) => {
	const lena = await school.person('Lena', 'teacher');
	const page = await school.open(browser, lena.login);
	const ask = async (method: string, path: string, data?: object) => (await page.request.fetch(`/api/${path}`, { method, data, headers: { origin: school.url } })).json();

	// What a project is made of is in the list, also right after it was left.
	await page.route('**/summary', async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 700));
		await route.continue();
	});
	await page.getByRole('button', { name: 'Neues Projekt' }).click();
	await page.getByRole('dialog').getByRole('textbox').fill('Zoo');
	await page.getByRole('button', { name: 'Anlegen' }).click();
	await expect(origin(page)).toHaveText('Privates Projekt');
	const project = page.url().split('/').at(-1);
	await page.getByRole('button', { name: 'Neue Klasse' }).click();
	await page.getByRole('dialog').getByRole('textbox').first().fill('Hund');
	await page.getByRole('dialog').getByRole('button', { name: 'Anlegen' }).click();
	await expect(classBox(page, 'Hund')).toBeVisible();
	await page.getByRole('link', { name: 'Zur Übersicht' }).click();
	await expect(page.getByRole('listitem').filter({ hasText: 'Zoo' })).toContainText('1 Klasse');

	// Without a course, one can be made at once.
	await page.getByRole('link', { name: 'Aufgaben', exact: true }).click();
	await expect(page.getByText('Du hast noch keinen Kurs.')).toBeVisible();
	await page.getByRole('button', { name: 'Kurs anlegen' }).click();
	await page.getByRole('dialog').getByLabel('Kurs', { exact: true }).fill('Kurs A');
	await page.getByRole('dialog').getByRole('button', { name: 'Anlegen' }).click();
	await expect(page.getByRole('heading', { name: /^Kurs A/ })).toBeVisible();
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/course.png` });

	// A private project says which course has a copy, for a moment.
	const { task } = await ask('GET', `projects/${project}`);
	const { task: made } = await ask('POST', `tasks/${task}/courses`, { course: page.url().split('/').at(-1) });
	await page.getByRole('link', { name: 'Meine Projekte' }).click();
	await page.getByRole('link', { name: 'Zoo' }).click();
	const notice = page.locator('aside');
	await expect(notice).toContainText('Du bearbeitest dein privates Projekt');
	await expect(classBox(page, 'Hund')).toBeVisible();
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/notice.png` });
	await notice.getByRole('link', { name: /^Zur Aufgabe in Kurs A/ }).click();
	await expect(origin(page)).toContainText('Vorlage');
	await expect(page.locator('aside')).toHaveCount(0);

	// The text applies at once, the code does not.
	const { project: template } = await ask('GET', `tasks/${made}`);
	expect(page.url()).toContain(template);
	await ask('POST', `tasks/${made}/publish`, { list: [], hidden: [], classes: {} });
	const { course } = await ask('GET', `tasks/${made}`);
	await ask('PUT', `tasks/${made}/courses/${course.id}`, { published: true });
	await page.goto(`/#/tasks/${made}`);
	await expect(page.getByText('Aufgabenstellung und PDFs sieht der Kurs sofort.')).toBeVisible();
	await page.context().close();
});

test('hints on the way: for a student', async ({ browser, school }) => {
	const mira = await school.person('Mira');
	const { id: course } = await school.api<{ id: string }>('POST', 'courses', { name: `Kurs ${mira.login}`, year: '' });
	const lena = await school.person('Lena', 'teacher');
	await school.api('PUT', `courses/${course}/teachers/${lena.id}`, { substitute: false });
	const page = await school.open(browser, mira.login);

	// Without a course, joining one is what there is to do.
	await expect(page.getByText('Du bist noch in keinem Kurs.')).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Kurse' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Kurs beitreten' })).toHaveCount(1);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/s-no-course.png` });
	await page.getByRole('link', { name: 'Meine Projekte' }).click();
	await expect(page.getByText('Hier ist noch kein privates Projekt.')).toBeVisible();
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/s-projects.png` });
	await page.getByRole('link', { name: 'Deine Aufgaben findest du unter „Kurse“.' }).click();
	await expect(page.getByText('Du bist noch in keinem Kurs.')).toBeVisible();

	await school.api('POST', `courses/${course}/members`, { users: [mira.id] });
	const teacher = await school.open(browser, lena.login);
	const ask = async (method: string, path: string, data?: object) => (await teacher.request.fetch(`/api/${path}`, { method, data, headers: { origin: school.url } })).json();
	await teacher.getByRole('link', { name: 'Aufgaben', exact: true }).click();
	await expect(teacher.getByText('Lege mit „Neue Aufgabe“ eine an')).toBeVisible();
	await drop(teacher, { 'Konto.java': KONTO });
	await expect(classBox(teacher, 'Konto')).toBeVisible();
	const { task } = await ask('GET', `projects/${teacher.url().split('/').at(-1)}`);
	await ask('PATCH', `tasks/${task}`, { text: 'Schreibe ein **Konto**.' });
	await ask('POST', `tasks/${task}/publish`, { list: [], hidden: [], classes: {} });
	await ask('PUT', `tasks/${task}/courses/${course}`, { published: true, due: Date.now() + 86_400_000 });

	// The whole row leads to the text, before anything is begun.
	await page.reload();
	await expect(page.getByRole('heading', { name: `Kurs ${mira.login}`, exact: true })).toBeVisible();
	const row = page.getByRole('listitem').filter({ hasText: 'Konto' });
	await row.getByText(/^Bearbeitungszeit bis/).click({ force: true }); // what is clicked is above the text
	const dialog = page.getByRole('dialog');
	await expect(dialog).toContainText('Schreibe ein Konto.');
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/s-begin.png` });
	expect((await ask('GET', `tasks/${task}/courses/${course}`))[0].project).toBeNull();
	await dialog.getByRole('button', { name: 'Aufgabe beginnen' }).click();

	// In the IDE: until when, also without the text, and that nothing is handed in.
	await expect(origin(page)).toContainText('Meine Bearbeitung');
	await saved(page);
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/s-ide.png` });
	await page.getByRole('button', { name: /^Bearbeitungszeit bis/ }).click();
	await expect(dialog).toContainText('Du musst nichts abgeben: Alles wird automatisch gespeichert.');
	await dialog.getByRole('button', { name: 'Schließen' }).click();
	await expect(page.getByRole('button', { name: 'Lehrkraft einladen' })).toHaveText('Lehrkraft einladen');

	// What the stripes mean.
	await page.getByRole('button', { name: 'Klassendiagramm', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Übersetzen' })).toBeEnabled({ timeout: 40_000 });
	const hint = page.locator('.uncompiled');
	await replace(page, KONTO.replace('stand;', 'stand = 0;'));
	await expect(page.getByRole('button', { name: 'Konto nicht übersetzt' })).toBeVisible();
	await expect(hint).toHaveCount(0); // not while typing
	await classBox(page, 'Konto').click();
	await expect(hint).toContainText('„Konto“ ist noch nicht übersetzt.');
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/s-stale.png` });
	await hint.getByRole('button', { name: 'Übersetzen' }).click();
	await expect(page.getByRole('button', { name: 'Konto übersetzt', exact: true })).toBeVisible({ timeout: 40_000 });
	await expect(hint).toHaveCount(0);

	// Once begun, the row opens it. What they begin on their own is only theirs.
	await page.getByRole('link', { name: 'Zur Übersicht' }).click();
	await row.getByRole('button', { name: 'Konto', exact: true }).click();
	await expect(page.getByRole('button', { name: /^Bearbeitungszeit bis/ })).toBeVisible();
	await page.getByRole('link', { name: 'Zur Übersicht' }).click();
	await page.getByRole('button', { name: 'Eigenes Projekt beginnen' }).click();
	await dialog.getByRole('textbox').fill('Mein Spiel');
	await dialog.getByRole('button', { name: 'Anlegen' }).click();
	await expect(origin(page)).toContainText('Privates Projekt');
	await page.getByRole('link', { name: 'Zur Übersicht' }).click();
	await expect(page.getByRole('listitem').filter({ hasText: 'Mein Spiel' })).toContainText('Nur für dich sichtbar');
	if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/s-rows.png` });
	await teacher.context().close();
	await page.context().close();
});

test('on a tablet, the hints are about touching', async ({ browser, browserName, school }) => {
	test.skip(browserName === 'firefox', 'Playwright has no touch screen for it');
	const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 1180, height: 820 }, locale: 'de-DE', baseURL: school.url });
	const page = await context.newPage();
	await page.goto('/');
	await page.getByRole('button', { name: 'Neues Projekt' }).click();
	await page.getByRole('button', { name: 'Anlegen' }).click();
	await expect(page.getByText('Drücke im Klassendiagramm lange auf eine Klasse und wähle new.')).toBeVisible();
	await context.close();
});
