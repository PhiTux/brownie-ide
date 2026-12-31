import type { Page } from '@playwright/test';
import { choose, expect, test, openFile } from './accounts';

const editor = (page: Page) => page.locator('.code .cm-content');
const saved = (page: Page) => expect(page.locator('header').getByRole('status')).toHaveText('Im Konto gespeichert', { timeout: 40_000 });
const newClass = async (page: Page, name: string) => {
	await page.getByRole('button', { name: 'Neue Klasse' }).click();
	await page.getByLabel('Name der Klasse').fill(name);
	await page.getByRole('dialog').getByRole('button', { name: 'Anlegen' }).click();
	await expect(editor(page)).toContainText(`class ${name}`);
};
/** Writes at the beginning, where nobody else is. */
const write = async (page: Page, text: string) => {
	await editor(page).click();
	await page.keyboard.press('ControlOrMeta+Home');
	await page.keyboard.type(text);
};

test('a request during the working time, and writing together', async ({ browser, school }) => {
	test.setTimeout(90_000);
	const [mira, lena] = [await school.person('Mira'), await school.person('Lena', 'teacher')];
	const { id: course } = await school.api<{ id: string }>('POST', 'courses', { name: `Kurs ${mira.login}`, year: '' });
	await school.api('POST', `courses/${course}/members`, { users: [mira.id] });
	await school.api('PUT', `courses/${course}/teachers/${lena.id}`, { substitute: false });
	const { task } = await school.assign((await school.project('Zusammen')).task, course, Date.now() + 3_600_000);
	await school.api('POST', `tasks/${task}/publish`, { list: [], hidden: [], classes: {} });

	const student = await school.open(browser, mira.login);
	await student.getByRole('button', { name: 'Aufgabe beginnen' }).click();
	await saved(student);
	await newClass(student, 'Hund');
	const teacher = await school.open(browser, lena.login);
	await teacher.getByRole('link', { name: 'Aufgaben' }).click();
	await teacher.getByRole('link', { name: 'Zusammen' }).click();
	const ask = teacher.getByRole('button', { name: `Zugriff bei ${mira.name} anfragen` });

	await expect(ask).toHaveText('Zugriff anfragen (90 min)');
	// Declined, then allowed.
	await ask.click();
	await expect(teacher.getByText('Angefragt, wartet auf Antwort')).toBeVisible();
	await expect(student.getByText(`${lena.name} möchte deinen Code öffnen und mitschreiben.`)).toBeVisible();
	await student.getByRole('button', { name: 'Ablehnen' }).click();
	await ask.click();
	await student.getByRole('button', { name: 'Erlauben (90 min)' }).click();
	await expect(student.getByText(`${lena.name} kann deinen Code öffnen`)).toBeVisible();
	await teacher.getByRole('row', { name: mira.name }).getByRole('link', { name: 'Öffnen' }).click();
	await expect(teacher.getByText(`${mira.name} hat den Code bis`)).toBeVisible();
	await expect(student.getByText(`${lena.name} sieht deinen Code und kann mitschreiben.`)).toBeVisible();

	// Both write, see each other's cursor, and undo only their own.
	await openFile(teacher, 'Hund');
	await write(teacher, '// Lehrkraft\n');
	await expect(editor(student)).toContainText('// Lehrkraft');
	await expect(student.locator('.cm-ySelectionInfo')).toHaveText(lena.name);
	await editor(student).click();
	await student.keyboard.press('ControlOrMeta+End');
	await student.keyboard.type('// Klasse');
	await expect(editor(teacher)).toContainText('// Klasse');
	await expect(teacher.locator('.cm-ySelectionInfo')).toHaveText(mira.name);
	await teacher.keyboard.press('ControlOrMeta+z');
	await expect(editor(student)).not.toContainText('// Lehrkraft');
	await expect(editor(teacher)).toContainText('// Klasse');

	// One click ends it.
	await student.getByRole('button', { name: 'Freigabe beenden' }).click();
	await expect(teacher.getByText('Dieses Projekt ist nicht oder nicht mehr')).toBeVisible();
	await expect(student.getByText(lena.name)).toHaveCount(0);
	for (const page of [student, teacher]) await page.context().close();
});

test('an invitation to a private project', async ({ browser, school }) => {
	test.setTimeout(90_000);
	const [mira, lena] = [await school.person('Mira'), await school.person('Lena', 'teacher')];
	const student = await school.open(browser, mira.login);
	await student.getByRole('link', { name: 'Meine Projekte' }).click();
	await student.getByRole('button', { name: 'Neues Projekt' }).click();
	await student.getByRole('dialog').getByRole('textbox').fill('Geheim');
	await student.getByRole('button', { name: 'Anlegen' }).click();
	await saved(student);

	// Without a course there is nobody to invite.
	await student.getByRole('button', { name: 'Lehrkraft einladen' }).click();
	await expect(student.getByText('Es gibt keine Lehrkraft')).toBeVisible();
	await student.getByRole('button', { name: 'Abbrechen' }).click();
	const { id: course } = await school.api<{ id: string }>('POST', 'courses', { name: `Kurs ${mira.login}`, year: '' });
	await school.api('POST', `courses/${course}/members`, { users: [mira.id] });
	await school.api('PUT', `courses/${course}/teachers/${lena.id}`, { substitute: false });

	const teacher = await school.open(browser, lena.login);
	await expect(teacher.getByText('Geheim')).toHaveCount(0);
	await student.getByRole('button', { name: 'Lehrkraft einladen' }).click();
	await choose(student, 'Lehrkraft', lena.name);
	await student.getByLabel('Wie lange').selectOption('Bis ich es beende');
	await student.getByRole('button', { name: 'Einladen', exact: true }).click();
	await expect(student.getByText('Das gilt, bis du es beendest.')).toBeVisible();
	await teacher.getByRole('link', { name: `${mira.name}: Geheim` }).click();
	await expect(teacher.getByText(`${mira.name} hat den Code freigegeben.`)).toBeVisible();

	// The teacher does not leave tests in a project of a student.
	await teacher.getByRole('button', { name: 'Neue Klasse' }).click();
	await expect(teacher.getByRole('dialog')).toBeVisible();
	await expect(teacher.getByText('Testklasse (JUnit)')).toHaveCount(0);
	await teacher.getByRole('button', { name: 'Abbrechen' }).click();
	await teacher.getByRole('button', { name: 'Zugriff beenden' }).click();
	await expect(student.getByText(lena.name)).toHaveCount(0);
	for (const page of [student, teacher]) await page.context().close();
});

test('one user in two tabs', async ({ browser, school }) => {
	const mira = await school.person('Mira');
	const one = await school.open(browser, mira.login);
	await one.getByRole('link', { name: 'Meine Projekte' }).click();
	await one.getByRole('button', { name: 'Neues Projekt' }).click();
	await one.getByRole('dialog').getByRole('textbox').fill('Doppelt');
	await one.getByRole('button', { name: 'Anlegen' }).click();
	await saved(one);
	const two = await one.context().newPage();
	await two.goto(one.url());
	await saved(two);
	await newClass(one, 'Hund');
	await openFile(two, 'Hund');
	await write(two, '// zwei\n');
	await expect(editor(one)).toContainText('// zwei');
	// That is nobody else.
	await expect(one.getByText('sieht deinen Code')).toHaveCount(0);
	await one.context().close();
});

test('a software project that two students write', async ({ browser, school }) => {
	test.setTimeout(90_000);
	const [mira, ben] = [await school.person('Mira'), await school.person('Ben')];
	const { id: course } = await school.api<{ id: string }>('POST', 'courses', { name: `Kurs ${mira.login}`, year: '' });
	await school.api('POST', `courses/${course}/members`, { users: [mira.id, ben.id] });
	const title = `Spiel ${mira.login}`;
	const { project, task: original } = await school.project(title);
	const teacher = await school.open(browser, 'lea');
	await teacher.goto(`/#/s/${project}`);
	await teacher.getByRole('button', { name: 'Aufgabe', exact: true }).click();
	await Promise.all([teacher.waitForResponse((r) => r.request().method() === 'PATCH'), teacher.getByRole('checkbox', { name: 'Softwareprojekt' }).check()]);
	const { task } = await school.assign(original, course, null);
	await teacher.goto(`/#/tasks/${task}`);
	await school.api('POST', `tasks/${task}/publish`, { list: [{ id: '1', class: 'T', name: 'Ein Test' }], hidden: [], classes: { T: 'AAAA' } });

	const one = await school.open(browser, mira.login);
	await one.getByRole('button', { name: 'Aufgabe beginnen' }).click();
	await saved(one);
	await newClass(one, 'Figur');
	const two = await school.open(browser, ben.login);
	await expect(two.getByRole('button', { name: 'Aufgabe beginnen' })).toBeVisible();
	await one.getByRole('button', { name: 'Einladen' }).click();
	await expect(one.getByRole('combobox', { name: 'Wen' })).toHaveValue(ben.name);
	await one.getByRole('dialog').getByRole('button', { name: 'Einladen' }).click();
	// It appears there without reloading.
	await two.getByRole('button', { name: `Bei ${mira.name} mitarbeiten` }).click();
	await expect(two.getByRole('heading', { name: `${mira.name}: ${title}` })).toBeVisible();
	await expect(two.getByRole('button', { name: 'Testen' })).toBeVisible();
	await expect(two.getByRole('button', { name: 'Einladen' })).toHaveCount(0);
	await openFile(two, 'Figur');
	await write(two, '// Ben\n');
	await expect(editor(one)).toContainText('// Ben');
	await expect(one.getByText(`${ben.name} sieht deinen Code`)).toBeVisible();
	await teacher.reload();
	await expect(teacher.getByRole('row', { name: ben.name })).toContainText(`arbeitet mit bei ${mira.name}`);
	await expect(teacher.getByText('2 von 2 haben begonnen.')).toBeVisible();
	for (const page of [teacher, one, two]) await page.context().close();
});

test('no invitation once the working time is over', async ({ browser, school }) => {
	const mira = await school.person('Mira');
	const { id: course } = await school.api<{ id: string }>('POST', 'courses', { name: `Kurs ${mira.login}`, year: '' });
	await school.api('POST', `courses/${course}/members`, { users: [mira.id] });
	const { task } = await school.assign((await school.project('Kurz')).task, course, Date.now() + 3_600_000);
	await school.api('POST', `tasks/${task}/publish`, { list: [], hidden: [], classes: {} });
	const page = await school.open(browser, mira.login);
	await page.getByRole('button', { name: 'Aufgabe beginnen' }).click();
	const invite = page.getByRole('button', { name: 'Lehrkraft einladen' });
	await expect(invite).toBeVisible();

	// The end comes while the project is open.
	await school.api('PUT', `tasks/${task}/courses/${course}`, { due: Date.now() + 8000 });
	await page.reload();
	await expect(invite).toBeVisible();
	await expect(page.getByRole('button', { name: /^Bearbeitungszeit endete/ })).toBeVisible();
	await expect(invite).toHaveCount(0);
	await page.context().close();
});
