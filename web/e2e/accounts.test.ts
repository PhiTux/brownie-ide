import { strToU8, zipSync } from 'fflate';
import type { Page } from '@playwright/test';
import { choose, expect, password, test, openFile } from './accounts';

const status = { saved: 'Im Konto gespeichert' };

test('log in with a given password, choose an own one, log out', async ({ page, school }) => {
	// Given by the teacher, so it holds for the first login only.
	const [user] = await school.api<[{ login: string; password: string }]>('POST', 'users', [{ name: 'Neu Hier', password: 'fuer alle gleich', temporary: true }]);
	await page.goto(`${school.url}/#/s/gibtesnicht`);
	await page.getByLabel('Benutzername').fill(user.login);
	await page.getByLabel('Passwort').fill('falsch');
	await expect(page.getByLabel('Passwort')).toHaveAttribute('type', 'password');
	await page.getByRole('button', { name: 'Eingabe anzeigen' }).click();
	await expect(page.getByLabel('Passwort')).toHaveAttribute('type', 'text');
	await expect(page.getByLabel('Passwort')).toHaveValue('falsch');
	await expect(page.getByLabel('Passwort')).toHaveAttribute('type', 'password', { timeout: 15_000 });
	await page.getByRole('button', { name: 'Anmelden' }).click();
	await expect(page.getByRole('alert')).toContainText('stimmt nicht');
	await page.getByLabel('Passwort').fill(user.password);
	await page.keyboard.press('Enter');
	await expect(page.getByRole('heading', { name: 'Neues Passwort' })).toBeVisible();
	await page.getByLabel('Neues Passwort (').fill(password);
	// Tab doesn't stop at the button that shows the password.
	await page.keyboard.press('Tab');
	await expect(page.getByLabel('wiederholen')).toBeFocused();
	await page.keyboard.type('anders');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('alert')).toContainText('verschieden');
	await page.getByLabel('wiederholen').fill(password);
	await page.keyboard.press('Enter');
	// Where the login was asked for.
	await expect(page.getByRole('status')).toContainText('nicht oder nicht mehr');
	await page.getByRole('link', { name: 'Zur Übersicht' }).click();
	await page.getByRole('button', { name: 'Neu Hier' }).click();
	await page.getByRole('menuitem', { name: 'Abmelden' }).click();
	await expect(page.getByRole('heading', { name: 'Java und Python, direkt im Browser' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Anmelden' })).toBeVisible();
});

test('an administrator renames the school', async ({ browser, page, school }) => {
	const admin = await school.open(browser, 'lea');
	await admin.goto('/#/users/signin');
	const form = admin.getByRole('form', { name: 'Schule', exact: true });
	const name = form.getByLabel('Name der Schule');
	await expect(name).toHaveValue('Testschule');
	await name.fill(' Schule  am Bach ');
	await form.getByRole('button', { name: 'Speichern' }).click();
	await expect(form.getByRole('status')).toHaveText('Gespeichert.');
	await expect(name).toHaveValue('Schule am Bach');
	await admin.screenshot({ path: test.info().outputPath('school.png') });
	await page.goto(`${school.url}/#/login`);
	await expect(page.getByText('Schule am Bach')).toBeVisible();
	await school.api('PUT', 'settings/school', { name: 'Testschule' });
	await admin.context().close();
});

test('the version is in the corner at the bottom right', async ({ browser, page, school }) => {
	const teacher = await school.open(browser, 'lea');
	await page.goto(school.url);
	for (const [where, path] of [[page, '/'], [teacher, '/'], [teacher, '/#/users'], [teacher, '/#/users/signin']] as const) {
		await where.goto(school.url + path);
		const version = where.getByText(/^Brownie \S*\d\S*$/);
		await expect(version).toBeVisible();
		await where.waitForLoadState('networkidle');
		// Of the page, which may be longer than the window. Nothing is below it.
		const { right, bottom, over } = await version.evaluate((e) => {
			e.scrollIntoView();
			const box = e.getBoundingClientRect();
			const main = document.querySelector('main')!;
			const end = main.getBoundingClientRect().bottom - parseFloat(getComputedStyle(main).paddingBottom);
			return { right: document.documentElement.clientWidth - box.right, bottom: document.documentElement.scrollHeight - scrollY - box.bottom, over: end - box.top };
		});
		expect(right).toBeLessThan(20);
		expect(bottom).toBeLessThan(10);
		expect(over).toBeLessThanOrEqual(0);
		await where.screenshot({ path: test.info().outputPath(`version-${path.replace(/\W/g, '')}-${where === page ? 'guest' : 'teacher'}.png`) });
	}
	await teacher.context().close();
});

test('a project started without an account moves into it', async ({ browser, school }) => {
	const { login } = await school.person('Mira');
	const context = await browser.newContext({ baseURL: school.url, locale: 'de-DE' });
	const page = await context.newPage();
	await page.goto('/');
	const zip = zipSync({ 'Zoo/Tier.java': strToU8('public class Tier { }'), 'Zoo/Affe.java': strToU8('public class Affe extends Tier { }') });
	await page.locator('input[type=file]').setInputFiles({ name: 'Zoo.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
	await expect(page.getByRole('heading', { name: 'Zoo' })).toBeVisible();
	await page.goto('/#/login');
	await page.getByLabel('Benutzername').fill(login);
	await page.getByLabel('Passwort').fill(password);
	await page.keyboard.press('Enter');
	await expect(page.getByText('In diesem Browser liegt ein Projekt')).toContainText('Zoo');
	await page.getByRole('button', { name: 'In mein Konto verschieben' }).click();
	await expect(page.getByText('In diesem Browser liegt')).toHaveCount(0);
	await expect(page.getByRole('listitem')).toContainText(/2 Klassen\s*Letzte Änderung: heute/);
	const changed = page.getByText('Letzte Änderung: heute');
	await changed.hover(); // nothing is above it
	await expect(changed).toHaveAttribute('title', /, \d\d:\d\d Uhr$/);
	await page.getByRole('link', { name: 'Zoo' }).click();
	await expect(page.getByRole('button', { name: /^Affe / })).toBeVisible();
	await expect(page.getByRole('status').first()).toHaveText(status.saved, { timeout: 40_000 });
	await context.close();
});

test('folders', async ({ browser, school }) => {
	const { login } = await school.person('Ben');
	const page = await school.open(browser, login);
	const folders = page.getByRole('navigation', { name: 'Ordner' });
	const name = async (name: string) => {
		await page.getByRole('dialog').getByRole('textbox').fill(name);
		await page.keyboard.press('Enter');
	};
	await page.goto('/#/projects');
	await page.getByRole('button', { name: 'Neuer Ordner' }).click();
	await name('Informatik');
	await folders.getByRole('button', { name: 'Informatik', exact: false }).first().click();
	await page.getByRole('button', { name: 'Neuer Ordner' }).click();
	await name('Vererbung');
	await folders.getByRole('button', { name: /^Vererbung/ }).click();
	await page.getByRole('button', { name: 'Neues Projekt' }).click();
	await name('Formen');
	await expect(page.getByRole('heading', { name: 'Formen' })).toBeVisible();
	await page.getByRole('link', { name: 'Zur Übersicht' }).click();
	// In the folder of before, also after loading the page again.
	await expect(page.getByRole('heading', { name: 'Vererbung' })).toBeVisible();
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Vererbung' })).toBeVisible();

	await expect(folders.getByRole('button', { name: /^Informatik/ })).toHaveText(/1$/);
	await folders.getByRole('button', { name: /^Informatik/ }).click();
	await expect(page.getByRole('main').getByRole('listitem')).toContainText('Vererbung');
	await page.getByRole('button', { name: 'Mehr zu „Formen“' }).click();
	await page.getByRole('menuitem', { name: 'In Ordner verschieben' }).click();
	await choose(page, 'Ordner', 'Kein Ordner');
	const none = folders.getByRole('button', { name: /^Kein Ordner/ });
	await expect(none).toHaveCount(0);
	await page.getByRole('button', { name: 'Verschieben' }).click();
	await expect(page.getByText('Hier ist noch kein privates Projekt')).toBeVisible();
	// What is in no folder has a place of its own, as long as there is something.
	await expect(none).toHaveText(/1$/);
	await none.click();
	await expect(page.getByRole('heading', { name: 'Kein Ordner' })).toBeVisible();
	await page.getByRole('main').getByRole('listitem').dragTo(folders.getByRole('button', { name: /^Vererbung/ }));
	await expect(none).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Alle Projekte' })).toBeVisible();
	await page.getByRole('main').getByRole('listitem').dragTo(folders.getByRole('button', { name: /^Alle Projekte/ }));
	await expect(none).toHaveText(/1$/);
	// The same by dragging the card, there and back.
	const all = folders.getByRole('button', { name: /^Alle Projekte/ });
	await all.click();
	await page.getByRole('main').getByRole('listitem').dragTo(folders.getByRole('button', { name: /^Vererbung/ }));
	await expect(folders.getByRole('button', { name: /^Vererbung/ })).toHaveText(/1$/);
	await page.getByRole('main').getByRole('listitem').dragTo(all);
	await expect(folders.getByRole('button', { name: /^Vererbung/ })).toHaveText(/0$/);
	await page.getByRole('button', { name: 'Mehr zum Ordner „Informatik“' }).click();
	await page.getByRole('menuitem', { name: 'Löschen' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
	await expect(folders.getByRole('button', { name: /^Informatik/ })).toHaveCount(0);
	await expect(folders.getByRole('button', { name: /^Vererbung/ })).toBeVisible();
	await page.context().close();
});

test('nothing moves in the header while one types', async ({ browser, school }) => {
	const { login } = await school.person('Mia');
	const page = await school.open(browser, login);
	await page.goto('/#/projects');
	await page.locator('input[type=file]').setInputFiles({ name: 'P.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'P/A.java': strToU8('class A { }') })) });
	const text = page.locator('header').getByRole('status');
	await expect(text).toHaveText(status.saved, { timeout: 40_000 });
	// Both texts and the place of the buttons, each time something changes.
	await text.evaluate((element) => {
		const seen = ((window as unknown as { seen: string[] }).seen = [] as string[]);
		const look = () => seen.push(`${element.textContent}|${document.querySelector('header .bar')!.getBoundingClientRect().left}`);
		look();
		new MutationObserver(look).observe(element, { childList: true, characterData: true, subtree: true });
	});
	await page.locator('.cm-content').click();
	await page.keyboard.type('// a');
	const seen = () => page.evaluate(() => [...new Set((window as unknown as { seen: string[] }).seen)].map((entry) => entry.split('|')));
	await expect.poll(async () => (await seen()).map(([text]) => text)).toContain('Wird gespeichert …');
	await expect(text).toHaveText(status.saved);
	expect(new Set((await seen()).map(([, left]) => left)).size).toBe(1);
});

test('two devices, the history, and going back', async ({ browser, school }) => {
	const { login } = await school.person('Cem');
	const one = await school.open(browser, login);
	await one.goto('/#/projects');
	await one.getByRole('button', { name: 'Ampel' }).click();
	await expect(one.getByRole('status').first()).toHaveText(status.saved, { timeout: 40_000 });
	const two = await school.open(browser, login);
	await two.goto('/#/projects');
	await two.getByRole('link', { name: 'Ampel' }).click();
	const code = (page: typeof one) => page.locator('.cm-content');
	await openFile(one, 'Lampe');
	await openFile(two, 'Lampe');

	// First a version of the start.
	await one.getByRole('button', { name: 'Verlauf' }).click();
	await expect(one.getByRole('list', { name: 'Verlauf' }).getByRole('listitem')).toHaveCount(1);
	await one.keyboard.press('Escape');

	await code(one).click();
	await one.keyboard.press('ControlOrMeta+Home');
	await one.keyboard.type('// Grüße von Gerät 1\n');
	await expect(code(two)).toContainText('// Grüße von Gerät 1');
	await code(two).click();
	await two.keyboard.press('ControlOrMeta+Home');
	await two.keyboard.type('// und von 2 🙂\n');
	await expect(code(one)).toContainText('und von 2 🙂');

	// Ctrl+S makes a version, but only if something has changed.
	const list = two.getByRole('list', { name: 'Verlauf' }).getByRole('listitem');
	for (let i = 0; i < 2; i++) {
		const saved = two.waitForResponse((r) => r.url().endsWith('/versions') && r.request().method() === 'POST');
		await two.keyboard.press('ControlOrMeta+s');
		expect((await saved).ok()).toBe(true);
	}
	await expect(two.getByRole('status').first()).toHaveText('Im Verlauf gesichert');
	await two.getByRole('button', { name: 'Verlauf' }).click();
	await expect(list).toHaveCount(2);
	await expect(list.first()).toContainText('Gespeichert (jetzt)');
	await two.keyboard.press('Escape');

	// So does compiling.
	await expect(two.getByRole('status').first()).toHaveText(status.saved, { timeout: 40_000 });
	await code(two).click();
	await two.keyboard.press('ControlOrMeta+Home');
	await two.keyboard.type('// übersetzt\n');
	await two.keyboard.press('ControlOrMeta+k');
	await expect(two.getByRole('status').first()).toHaveText('Im Verlauf gesichert');
	await two.getByRole('button', { name: 'Verlauf' }).click();
	await expect(list).toHaveCount(3);
	await expect(list.first()).toContainText('Übersetzt (jetzt)');
	await two.keyboard.press('Escape');

	await one.getByRole('button', { name: 'Verlauf' }).click();
	await one.getByLabel('Diesem Stand einen Namen geben').fill('Mit Grüßen');
	await one.getByRole('button', { name: 'Stand sichern' }).click();
	const versions = one.getByRole('list', { name: 'Verlauf' }).getByRole('listitem');
	await expect(versions.first()).toContainText('Mit Grüßen (jetzt)');
	await versions.last().getByRole('button').click();
	await expect(one.locator('.cm-merge-b')).toContainText('und von 2');
	await expect(one.locator('.cm-merge-a')).not.toContainText('und von 2');
	await one.getByRole('button', { name: 'Ganzen Stand wiederherstellen' }).click();
	await expect(versions.first()).toContainText('Wiederhergestellt');
	await one.keyboard.press('Escape');
	await expect(code(two)).not.toContainText('Grüße');
	await expect(code(two)).toContainText('public class Lampe');
	await one.context().close();
	await two.context().close();
});

test('goes on after the connection was lost, and ends with the session', async ({ browser, school }) => {
	const { id, login } = await school.person('Dana');
	const page = await school.open(browser, login);
	let down = false;
	let cut = async () => {};
	await page.routeWebSocket(/api\/sync/, async (socket) => {
		if (down) return void (await socket.close());
		socket.connectToServer();
		cut = () => socket.close();
	});
	await page.reload(); // Only then the route is in place.
	await page.getByRole('link', { name: 'Meine Projekte' }).click();
	await page.getByRole('button', { name: 'Ampel' }).click();
	const saved = page.getByRole('status').first();
	await expect(saved).toHaveText(status.saved, { timeout: 40_000 });
	down = true;
	await cut();
	await expect(saved).toContainText('Keine Verbindung');
	await openFile(page, 'Lampe');
	await page.locator('.cm-content').click();
	await page.keyboard.type('offline');
	down = false;
	await expect(saved).toHaveText(status.saved, { timeout: 15_000 });
	const second = await school.open(browser, login);
	await second.getByRole('link', { name: 'Meine Projekte' }).click();
	await second.getByRole('link', { name: 'Ampel' }).click();
	await openFile(second, 'Lampe');
	await expect(second.locator('.cm-content')).toContainText('offline');

	// Another password ends every session.
	await school.api('POST', `users/${id}/password`);
	await expect(second.getByRole('status')).toContainText('nicht oder nicht mehr');
	await page.context().close();
	await second.context().close();
});

test('manage accounts', async ({ browser, school }) => {
	const page = await school.open(browser, 'lea');
	await page.getByRole('link', { name: 'Konten' }).click();
	await page.getByRole('button', { name: 'Konten anlegen' }).click();
	const unique = Math.random().toString(36).slice(2, 8);
	await page.getByLabel('Eine Person pro Zeile').fill(`Elif ${unique}\nFinn ${unique}\n`);
	await page.getByRole('button', { name: '2 Konten anlegen' }).click();
	const dialog = page.getByRole('dialog', { name: 'Zugangsdaten' });
	await expect(dialog.getByRole('row')).toHaveCount(3);
	await expect(dialog).toContainText(`finn.${unique}`);
	await expect(dialog.getByRole('row').last()).toContainText('••••••••');
	await dialog.getByLabel('Passwörter anzeigen').check();
	await expect(dialog.getByRole('row').last()).toContainText(/[a-z0-9]{3}-[a-z0-9]{3}-[a-z0-9]{3}/);
	await dialog.getByRole('button', { name: 'Schließen' }).last().click();

	// Who is in which course.
	const elif = (await school.api<{ id: string; name: string }[]>('GET', 'users')).find((u) => u.name === `Elif ${unique}`)!;
	const course = await school.api<{ id: string }>('POST', 'courses', { name: `Kurs ${unique}`, year: '2026/27' });
	await school.api('POST', `courses/${course.id}/members`, { users: [elif.id] });
	await page.reload();
	await page.getByLabel('Suchen').fill(unique);
	await expect(page.getByRole('row')).toHaveCount(3);
	await page.getByLabel('Kurs', { exact: true }).selectOption(course.id);
	await expect(page.getByRole('row')).toHaveCount(2);
	await expect(page.getByRole('row', { name: elif.name }).getByRole('link', { name: `Kurs ${unique}` })).toBeVisible();
	await page.getByLabel('Kurs', { exact: true }).selectOption('');

	await page.getByLabel('Suchen').fill(`finn ${unique}`);
	await expect(page.getByRole('row')).toHaveCount(2);

	// A new password: made up, or typed by the teacher.
	const more = page.getByRole('button', { name: `Mehr zu „Finn ${unique}“` });
	const setting = page.getByRole('dialog', { name: `Neues Passwort für Finn ${unique}` });
	await more.click();
	await page.getByRole('menuitem', { name: 'Neues Passwort vergeben' }).click();
	await setting.getByRole('button', { name: 'Passwort vergeben' }).click();
	await dialog.getByLabel('Passwörter anzeigen').check();
	await expect(dialog.getByRole('row').last()).toContainText(/[a-z0-9]{3}-[a-z0-9]{3}-[a-z0-9]{3}/);
	await dialog.getByRole('button', { name: 'Schließen' }).last().click();
	await more.click();
	await page.getByRole('menuitem', { name: 'Neues Passwort vergeben' }).click();
	await setting.getByLabel('Selbst eins eintippen').check();
	await setting.getByLabel('Neues Passwort (mindestens').fill('sonnenblume');
	await setting.getByRole('button', { name: 'Passwort vergeben' }).click();
	await dialog.getByLabel('Passwörter anzeigen').check();
	await expect(dialog.getByRole('row').last()).toContainText('sonnenblume');
	await dialog.getByRole('button', { name: 'Schließen' }).last().click();

	// A note, which can be searched for.
	await more.click();
	await page.getByRole('menuitem', { name: 'Notiz' }).click();
	await page.getByRole('dialog').getByLabel('Notiz', { exact: true }).fill(`Abi 2028 ${unique}`);
	await page.getByRole('button', { name: 'Speichern' }).click();
	await page.getByLabel('Suchen').fill(`abi 2028 ${unique}`);
	await expect(page.getByRole('row')).toHaveCount(2);
	await page.getByRole('button', { name: `Notiz zu Finn ${unique}` }).click();
	await expect(page.getByRole('dialog').getByLabel('Notiz', { exact: true })).toHaveValue(`Abi 2028 ${unique}`);
	await page.getByRole('button', { name: 'Abbrechen' }).click();

	// The same password for all, to be changed at the first login.
	await page.getByRole('button', { name: 'Konten anlegen' }).click();
	await page.getByLabel('Eine Person pro Zeile').fill(`Gina ${unique}, gina-${unique}\nHugo ${unique}`);
	await page.getByLabel('Für alle dasselbe').check();
	await page.getByLabel('Neues Passwort (mindestens').fill('kirschbaum');
	const [made] = await Promise.all([page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/users')), page.getByRole('button', { name: '2 Konten anlegen' }).click()]);
	expect(made.postDataJSON()).toEqual([
		{ name: `Gina ${unique}`, login: `gina-${unique}`, role: 'student', temporary: true, password: 'kirschbaum' },
		{ name: `Hugo ${unique}`, login: '', role: 'student', temporary: true, password: 'kirschbaum' }
	]);
	await expect(dialog.getByRole('row')).toHaveCount(3);
	await dialog.getByRole('button', { name: 'Schließen' }).last().click();

	// Teachers with administrator rights are among the administrators.
	const boss = await school.person('Ida', 'teacher');
	await page.reload();
	await page.getByLabel('Suchen').fill(boss.name);
	await page.getByRole('button', { name: `Mehr zu „${boss.name}“` }).click();
	await page.getByRole('menuitem', { name: 'Konto bearbeiten' }).click();
	await page.getByLabel('Adminrechte').check();
	await page.getByRole('button', { name: 'Speichern' }).click();
	await page.getByLabel('Rolle', { exact: true }).selectOption('admin');
	await expect(page.getByRole('row', { name: boss.name })).toBeVisible();
	await page.getByLabel('Rolle', { exact: true }).selectOption('teacher');
	await expect(page.getByRole('row', { name: boss.name })).toBeVisible();
	await page.getByLabel('Rolle', { exact: true }).selectOption('');
	await page.getByLabel('Suchen').fill(`finn ${unique}`);

	await more.click();
	await page.getByRole('menuitem', { name: 'Löschen' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
	await expect(page.getByRole('row')).toHaveCount(1);
	await page.context().close();
});

test('the list of accounts is sorted, and only it scrolls', async ({ browser, school }) => {
	const unique = Math.random().toString(36).slice(2, 8);
	await school.api('POST', 'users', Array.from({ length: 40 }, (_, i) => ({ name: `Person ${i + 1} ${unique}`, login: `z${99 - i}.${unique}` })));
	const page = await school.open(browser, 'lea');
	await page.getByRole('link', { name: 'Konten' }).click();
	const search = page.getByLabel('Suchen');
	const table = page.locator('.table');
	const first = page.getByRole('rowheader').first();
	const head = (name: string) => page.getByRole('columnheader', { name });
	const scrolls = (what: 'page' | 'list') => (what === 'page' ? page.locator('html') : table).evaluate((e) => e.scrollHeight > e.clientHeight);
	await expect(search).toHaveAttribute('data-1p-ignore', 'true');
	await expect(head('Erstellt')).toHaveAttribute('aria-sort', 'descending');

	await search.fill(unique);
	await expect(page.getByRole('row')).toHaveCount(41);
	await head('Name').getByRole('button').first().click();
	await expect(first).toHaveText(`Person 1 ${unique}`);
	await expect(page.getByRole('rowheader').nth(1)).toHaveText(`Person 2 ${unique}`);
	await head('Name').getByRole('button').first().click();
	await expect(first).toHaveText(`Person 40 ${unique}`);
	await head('Benutzername').getByRole('button').click();
	await expect(first).toHaveText(`Person 40 ${unique}`);
	await expect(page.getByRole('row').nth(1)).toContainText(new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }));

	// With a menu open, one click opens the one of somebody else, and one more closes it.
	const size = page.viewportSize()!;
	await page.setViewportSize({ ...size, height: 1100 }); // it opens downwards and covers no button above
	const menuOf = (row: number) => page.getByRole('row').nth(row).getByRole('button', { name: 'Mehr zu' });
	for (const row of [5, 3, 1]) {
		const name = await page.getByRole('rowheader').nth(row - 1).textContent();
		await menuOf(row).click();
		await page.waitForTimeout(200); // the one before is closed a little later
		await expect(page.getByRole('menu')).toHaveAccessibleName(name!.trim());
	}
	await menuOf(1).click();
	await page.waitForTimeout(200);
	await expect(page.getByRole('menu')).toHaveCount(0);
	await page.setViewportSize(size);

	// The search and the names of the columns stay.
	expect([await scrolls('page'), await scrolls('list')]).toEqual([false, true]);
	await table.evaluate((e) => (e.scrollTop = e.scrollHeight));
	await expect(page.getByRole('rowheader').last()).toBeInViewport();
	await expect(search).toBeInViewport();
	await expect(head('Erstellt')).toBeInViewport();
	// In a low window, half of it is for the list, and the page scrolls.
	await page.setViewportSize({ width: 1000, height: 400 });
	await expect.poll(async () => (await table.boundingBox())!.height).toBeGreaterThanOrEqual(199);
	expect(await scrolls('page')).toBe(true);
	await page.setViewportSize({ width: 1280, height: 720 });
	// Few accounts: nothing scrolls.
	await search.fill(`Person 7 ${unique}`);
	await expect(page.getByRole('row')).toHaveCount(2);
	expect([await scrolls('page'), await scrolls('list')]).toEqual([false, false]);
	await page.context().close();
});

test('teachers and administrators share the note about somebody', async ({ browser, school }) => {
	const unique = Math.random().toString(36).slice(2, 8);
	const { name } = await school.person(`Ida ${unique}`);
	const teacher = await school.person(`Tom ${unique}`, 'teacher');
	const note = (page: Page) => page.getByRole('button', { name: `Notiz zu ${name}` });
	const field = (page: Page) => page.getByRole('dialog').getByLabel('Notiz', { exact: true });
	const save = (page: Page) => page.getByRole('button', { name: 'Speichern' }).click();
	const theirs = await school.open(browser, teacher.login);
	await theirs.goto('/#/users');
	await theirs.getByRole('row', { name }).getByRole('button', { name: 'Mehr zu' }).click();
	await theirs.getByRole('menuitem', { name: 'Notiz' }).click();
	await expect(theirs.getByRole('dialog')).toContainText('Alle Lehrkräfte und Admins');
	await field(theirs).fill('Abi 2028');
	await save(theirs);
	await expect(note(theirs)).toHaveText('Abi 2028');

	const page = await school.open(browser, 'lea');
	await page.goto('/#/users');
	await note(page).click();
	await expect(field(page)).toHaveValue('Abi 2028');
	await field(page).fill('Abi 2029');
	await save(page);
	await expect(note(page)).toHaveText('Abi 2029');

	// The list of the other one is older, which must not undo it.
	await note(theirs).click();
	await field(theirs).fill('Klasse 10b');
	await save(theirs);
	await expect(theirs.getByRole('alert')).toContainText('inzwischen geändert');
	await expect(note(theirs)).toHaveText('Abi 2029');
	await page.context().close();
	await theirs.context().close();
});

test('a teacher makes somebody a teacher, but no administrator', async ({ browser, school }) => {
	const student = await school.person('Uwe');
	const { login } = await school.person('Lena', 'teacher');
	const page = await school.open(browser, login);
	await page.goto('/#/users');
	const row = page.getByRole('row', { name: student.name });
	const menu = () => row.getByRole('button', { name: 'Mehr zu' }).click();
	await menu();
	await page.getByRole('menuitem', { name: 'Konto bearbeiten' }).click();
	const role = page.getByRole('dialog').getByLabel('Rolle');
	await expect(role.getByRole('option')).toHaveCount(2);
	await role.selectOption('teacher');
	await expect(page.getByRole('dialog')).toContainText('Zurücknehmen können das nur Admins');
	await expect(page.getByLabel('Adminrechte')).toHaveCount(0);
	await page.getByRole('button', { name: 'Speichern' }).click();
	await expect(row).toContainText('Lehrkraft');
	await menu();
	await expect(page.getByRole('menuitem')).toHaveText(['Notiz']);
	await page.context().close();
});

test('several accounts at once: notes, passwords, deleting', async ({ browser, school }) => {
	const unique = Math.random().toString(36).slice(2, 8);
	const [ada, bob] = await school.api<{ id: string }[]>('POST', 'users', ['Ada', 'Bob', 'Cem'].map((name) => ({ name: `${name} ${unique}` })));
	await school.api('PUT', `users/${bob.id}/note`, { text: 'Nachteilsausgleich' });
	const page = await school.open(browser, 'lea');
	await page.getByRole('link', { name: 'Konten' }).click();
	const search = page.getByLabel('Suchen');
	const bar = page.getByRole('group', { name: 'Aktionen für die Auswahl' });
	const dialog = page.getByRole('dialog');
	const row = (name: string) => page.getByRole('row', { name: `${name} ${unique}` });
	await expect(page.getByRole('heading', { name: 'Konten' })).toBeVisible();
	await search.fill(unique);
	await expect(row('Cem')).toBeVisible(); // all of them are loaded
	await expect(page.getByRole('checkbox')).toHaveCount(0);
	await page.getByRole('button', { name: 'Auswählen' }).click();
	await expect(bar.getByRole('button', { name: 'Löschen' })).toBeDisabled();
	await page.getByRole('checkbox', { name: 'Alle angezeigten auswählen' }).check();
	await expect(bar.getByRole('status')).toHaveText('3 ausgewählt');

	// What is noted already stays.
	await bar.getByRole('button', { name: 'Notiz' }).click();
	await dialog.getByLabel('Notiz', { exact: true }).fill('Abi 2028');
	await expect(dialog).toContainText('1 Konto hat schon eine Notiz');
	await dialog.getByRole('button', { name: 'Speichern' }).click();
	await expect(row('Cem')).toContainText('Abi 2028');
	await expect(row('Bob')).toContainText(/Nachteilsausgleich\s+Abi 2028/);

	// Hidden ones stay selected, and are named.
	await search.fill(`Cem ${unique}`);
	await page.getByRole('checkbox', { name: `Cem ${unique}` }).uncheck();
	await expect(bar.getByRole('status')).toHaveText('2 ausgewählt (2 davon gerade ausgeblendet)');
	await bar.getByRole('button', { name: 'Neues Passwort vergeben' }).click();
	await expect(dialog).toContainText(`Ada ${unique}, Bob ${unique}`);
	await dialog.getByLabel('Für alle dasselbe').check();
	await dialog.getByLabel('Neues Passwort (mindestens').fill('kirschbaum');
	await dialog.getByRole('button', { name: 'Passwort vergeben' }).click();
	const given = page.getByRole('dialog', { name: 'Zugangsdaten' });
	await expect(given.getByRole('row')).toHaveCount(3);
	await given.getByLabel('Passwörter anzeigen').check();
	await expect(given.getByText('kirschbaum')).toHaveCount(2);
	await given.getByRole('button', { name: 'Schließen' }).last().click();

	// One that is gone already keeps nobody else from being deleted, and one's own account can't be.
	await search.fill('');
	await page.getByRole('checkbox', { name: 'Lea Lehrkraft' }).check();
	await expect(bar).toContainText('Passwort und Löschen nicht möglich bei: Lea Lehrkraft');
	await school.api('DELETE', `users/${ada.id}`);
	await bar.getByRole('button', { name: 'Löschen' }).click();
	await expect(dialog).toContainText(`Ada ${unique}, Bob ${unique}`);
	await expect(dialog).not.toContainText('Lea Lehrkraft');
	await dialog.getByRole('button', { name: 'Löschen' }).click();
	await expect(page.getByRole('alert')).toContainText(`Ada ${unique}:`);
	await search.fill(unique);
	await expect(page.getByRole('row')).toHaveCount(2);
	await expect(row('Cem')).toBeVisible();
	await page.getByRole('button', { name: 'Auswahl beenden' }).click();
	await expect(page.getByRole('checkbox')).toHaveCount(0);
	await page.context().close();
});

test('the path of a folder is one line, cut off on the left', async ({ browser, school }) => {
	const { login } = await school.person('Ben');
	const page = await school.open(browser, login);
	await page.getByRole('link', { name: 'Meine Projekte' }).click();
	await expect(page.getByRole('heading', { name: 'Alle Projekte' })).toBeVisible();
	const make = async (name: string, parent: string | null) => (await (await page.request.post('/api/folders', { data: { name, parent }, headers: { origin: school.url } })).json()).id as string;
	let parent: string | null = null;
	const names = ['Schule', 'Informatik in der Oberstufe', 'Objektorientierte Modellierung', 'Vererbung und Polymorphie', 'Übungen für die Klausur im Januar'];
	for (const name of names) parent = await make(name, parent);
	await page.reload();
	const tree = page.getByRole('navigation', { name: 'Ordner' });
	const path = page.locator('.path');
	await tree.getByRole('button', { name: new RegExp(`^${names[2]}`) }).click();
	await expect(path).toHaveText(/^Schule\s→\s*Informatik in der Oberstufe\s→\s*Objektorientierte Modellierung$/);
	await tree.getByRole('button', { name: new RegExp(`^${names[4]}`) }).click();
	const last = page.getByRole('heading', { name: names[4] });
	for (const width of [1280, 800, 420]) {
		await page.setViewportSize({ width, height: 720 });
		await expect(last).toBeVisible();
		const [box, whole] = [(await last.boundingBox())!, (await path.boundingBox())!];
		expect(box.x + box.width).toBeLessThanOrEqual(width);
		if (width > 420) expect(whole.height).toBeLessThan(50); // one line
		expect(await last.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await path.getByRole('link', { name: names[3] }).click();
	await expect(page.getByRole('heading', { name: names[3] })).toBeVisible();
	await page.context().close();
});

test('language and theme are kept in the profile', async ({ browser, school }) => {
	const { login, name } = await school.person('Mira');
	const page = await school.open(browser, login);
	const html = page.locator('html');
	await page.emulateMedia({ colorScheme: 'dark' });
	await expect(html).toHaveAttribute('data-theme', 'dark'); // like the device
	await page.getByRole('button', { name }).click();
	await expect(page.getByRole('menuitemradio', { name: 'Auto' })).toBeChecked();
	await Promise.all([page.waitForResponse((r) => r.url().endsWith('me/settings')), page.getByRole('menuitemradio', { name: 'Hell' }).click()]);
	await expect(html).toHaveAttribute('data-theme', 'light');
	await page.getByRole('menuitemradio', { name: 'English' }).click();
	await expect(page.getByRole('link', { name: 'My projects' })).toBeVisible();

	// Another device: at once after the login, and in the editor.
	const context = await browser.newContext({ baseURL: school.url, locale: 'de-DE', colorScheme: 'dark' });
	const other = await context.newPage();
	await other.goto('/#/login');
	await other.getByLabel('Benutzername').fill(login);
	await other.getByLabel('Passwort').fill(password);
	await other.getByRole('button', { name: 'Anmelden' }).click();
	await expect(other.getByRole('link', { name: 'My projects' })).toBeVisible();
	await expect(other.locator('html')).toHaveAttribute('data-theme', 'light');
	const { id } = await (await context.request.post('/api/projects', { data: { name: 'Ampel', state: '' }, headers: { origin: school.url } })).json();
	await other.goto(`/#/s/${id}`);
	await other.getByRole('button', { name }).click();
	await expect(other.getByRole('menuitemradio', { name: 'English' })).toBeChecked();
	await other.getByRole('menuitem', { name: 'Log out' }).click();
	await expect(other).toHaveURL(/#\/$/);
	await expect(other.getByRole('link', { name: 'Log in' })).toBeVisible();
	for (const p of [page, other]) await p.context().close();
});

test('a network without WebSockets is told', async ({ browser, school }) => {
	const { login } = await school.person('Mira');
	const first = await school.open(browser, login);
	const page = await first.context().newPage();
	const { id } = await (await page.request.post('/api/projects', { data: { name: 'Ampel', state: '' }, headers: { origin: school.url } })).json();
	await page.addInitScript(() => {
		const Real = WebSocket;
		window.WebSocket = class extends Real {
			constructor(url: string | URL, protocols?: string | string[]) {
				const blocked = String(url).includes('api/sync') && !sessionStorage.getItem('open');
				super(blocked ? 'ws://localhost:1/' : url, protocols);
			}
		};
	});
	await page.goto(`/#/s/${id}`);
	await expect(page.getByRole('status')).toContainText('(WebSocket)', { timeout: 30_000 });
	// It goes on trying.
	await page.evaluate(() => sessionStorage.setItem('open', '1'));
	await expect(page.getByRole('button', { name: 'Übersetzen' })).toBeVisible();
	await page.context().close();
});

test('accounts go into courses and out of them, one or several', async ({ browser, school }) => {
	const unique = Math.random().toString(36).slice(2, 8);
	const lena = await school.person('Lena', 'teacher');
	const [ada] = await school.api<{ id: string }[]>('POST', 'users', ['Ada', 'Bob'].map((name) => ({ name: `${name} ${unique}` })));
	const page = await school.open(browser, lena.login);
	const names = [`Eins ${unique}`, `Zwei ${unique}`];
	for (const name of names) {
		const answer = await page.request.post(`${school.url}/api/courses`, { data: { name, year: '' }, headers: { origin: school.url } });
		expect(answer.ok()).toBe(true);
	}
	// Not hers, but she may change it as well.
	const { id: foreign } = await school.api<{ id: string }>('POST', 'courses', { name: `Fremd ${unique}`, year: '' });
	await school.api('POST', `courses/${foreign}/members`, { users: [ada.id] });
	await page.getByRole('link', { name: 'Konten' }).click();
	const row = (name: string) => page.getByRole('row', { name: `${name} ${unique}` });
	const dialog = page.getByRole('dialog');
	const choose = async (label: string, name: string) => {
		await dialog.getByRole('combobox', { name: label }).fill(name);
		await dialog.getByRole('option', { name }).click();
	};
	const save = async () => {
		await dialog.getByRole('button', { name: 'Speichern' }).click();
		await expect(dialog).toHaveCount(0);
	};
	await expect(page.getByRole('heading', { name: 'Konten' })).toBeVisible(); // the page before has such a field too
	await page.getByLabel('Suchen').fill(unique);
	await expect(page.getByRole('row')).toHaveCount(3);

	// One.
	await row('Ada').getByRole('button', { name: `Kurse von Ada ${unique} ändern` }).click();
	await expect(dialog.getByRole('button', { name: `Aus Fremd ${unique} entfernen` })).toBeVisible();
	await dialog.getByRole('combobox', { name: 'In Kurse aufnehmen' }).click();
	await expect(dialog.getByRole('option', { name: `Fremd ${unique}` })).toHaveCount(0); // in it already
	await choose('In Kurse aufnehmen', names[0]);
	await save();
	await expect(row('Ada').getByRole('link')).toHaveText([names[0], `Fremd ${unique}`]);

	// Several. Who is in already stays in.
	await page.getByRole('button', { name: 'Auswählen' }).click();
	await page.getByRole('checkbox', { name: 'Alle angezeigten auswählen' }).check();
	const bar = page.getByRole('group', { name: 'Aktionen für die Auswahl' });
	await bar.getByRole('button', { name: 'Kurse' }).click();
	await expect(dialog).toContainText(`Ada ${unique}, Bob ${unique}`);
	await choose('In Kurse aufnehmen', names[0]);
	await choose('In Kurse aufnehmen', names[1]);
	await expect(dialog.getByRole('status')).toHaveCount(0);
	await save();
	await expect(row('Bob').getByRole('link')).toHaveText(names);
	await expect(row('Ada').getByRole('link')).toHaveCount(3);
	await bar.getByRole('button', { name: 'Kurse' }).click();
	await choose('Aus Kursen entfernen', names[1]);
	await expect(dialog.getByRole('status')).toContainText('sieht dessen Aufgaben und Lösungen nicht mehr');
	await save();
	await expect(row('Bob').getByRole('link')).toHaveText([names[0]]);
	await expect(row('Ada').getByRole('link')).toHaveCount(2);

	// Out again, one.
	await row('Bob').getByRole('button', { name: 'Kurse von Bob' }).click();
	await dialog.getByRole('button', { name: `Aus ${names[0]} entfernen` }).click();
	await expect(dialog.getByRole('status')).toBeVisible();
	await save();
	await expect(row('Bob').getByRole('link')).toHaveCount(0);

	// A course needs a teacher.
	await page.getByLabel('Suchen').fill(lena.login);
	await page.getByRole('button', { name: `Kurse von ${lena.name} ändern` }).click();
	await dialog.getByRole('button', { name: `Aus ${names[0]} entfernen` }).click();
	await expect(dialog.getByRole('status')).toHaveCount(0);
	await save();
	await expect(page.getByRole('alert')).toBeVisible();
	await expect(page.getByRole('row', { name: lena.name }).getByRole('link')).toHaveCount(2);
	await page.context().close();
});

test('new accounts come into courses right away', async ({ browser, school }) => {
	const lena = await school.person('Lena', 'teacher');
	const page = await school.open(browser, lena.login);
	const names = [`Eins ${lena.login}`, `Zwei ${lena.login}`];
	for (const name of names) {
		const answer = await page.request.post(`${school.url}/api/courses`, { data: { name, year: '' }, headers: { origin: school.url } });
		expect(answer.ok()).toBe(true);
	}
	await page.getByRole('link', { name: 'Konten' }).click();
	// The course that is looked at is proposed.
	await page.getByRole('combobox', { name: 'Kurs' }).selectOption(names[0]);
	await page.getByRole('button', { name: 'Konten anlegen' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('listitem')).toHaveText([/Eins/]);
	// The filter behind the dialog has the same options.
	await dialog.getByRole('combobox', { name: 'In Kurse aufnehmen' }).fill(names[1]);
	await dialog.getByRole('option', { name: names[1] }).click();
	await expect(dialog.getByRole('listitem')).toHaveCount(2);
	await dialog.getByRole('textbox').first().fill(`Neu ${lena.login}`);
	await page.getByRole('button', { name: '1 Konto anlegen' }).click();
	// The dialog before it can be closed the same way.
	await page.getByRole('dialog', { name: 'Zugangsdaten' }).getByRole('button', { name: 'Schließen' }).last().click();
	await expect(page.getByRole('row').filter({ hasText: `Neu ${lena.login}` })).toContainText(`${names[0]}, ${names[1]}`);
	await page.context().close();
});
