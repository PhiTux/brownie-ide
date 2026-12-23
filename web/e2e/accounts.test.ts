import { strToU8, zipSync } from 'fflate';
import { choose, expect, password, test } from './accounts';

const status = { saved: 'Im Konto gespeichert' };

test('log in with a given password, choose an own one, log out', async ({ page, school }) => {
	const [user] = await school.api<[{ login: string; password: string }]>('POST', 'users', [{ name: 'Neu Hier' }]);
	await page.goto(`${school.url}/#/s/gibtesnicht`);
	await page.getByLabel('Benutzername').fill(user.login);
	await page.getByLabel('Passwort').fill('falsch');
	await page.getByRole('button', { name: 'Anmelden' }).click();
	await expect(page.getByRole('alert')).toContainText('stimmt nicht');
	await page.getByLabel('Passwort').fill(user.password);
	await page.keyboard.press('Enter');
	await expect(page.getByRole('heading', { name: 'Neues Passwort' })).toBeVisible();
	await page.getByLabel('Neues Passwort (').fill(password);
	await page.getByLabel('wiederholen').fill('anders');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('alert')).toContainText('verschieden');
	await page.getByLabel('wiederholen').fill(password);
	await page.keyboard.press('Enter');
	// Where the login was asked for.
	await expect(page.getByRole('status')).toContainText('nicht oder nicht mehr');
	await page.getByRole('link', { name: 'Zur Übersicht' }).click();
	await page.getByRole('button', { name: 'Neu Hier' }).click();
	await page.getByRole('menuitem', { name: 'Abmelden' }).click();
	await expect(page.getByRole('heading', { name: 'Java, direkt im Browser' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Anmelden' })).toBeVisible();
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
	await expect(page.getByRole('listitem')).toContainText('2 Klassen, heute');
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

	await expect(folders.getByRole('button', { name: /^Informatik/ })).toHaveText(/1$/);
	await folders.getByRole('button', { name: /^Informatik/ }).click();
	await expect(page.getByRole('main').getByRole('listitem')).toContainText('Vererbung');
	await page.getByRole('button', { name: 'Mehr zu „Formen“' }).click();
	await page.getByRole('menuitem', { name: 'In Ordner verschieben' }).click();
	await choose(page, 'Ordner', 'Kein Ordner');
	await page.getByRole('button', { name: 'Verschieben' }).click();
	await expect(page.getByText('Hier ist noch kein Projekt')).toBeVisible();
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
	await one.getByRole('navigation', { name: 'Dateien' }).getByRole('button', { name: 'Lampe' }).click();
	await two.getByRole('navigation', { name: 'Dateien' }).getByRole('button', { name: 'Lampe' }).click();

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
	await page.getByRole('navigation', { name: 'Dateien' }).getByRole('button', { name: 'Lampe' }).click();
	await page.locator('.cm-content').click();
	await page.keyboard.type('offline');
	down = false;
	await expect(saved).toHaveText(status.saved, { timeout: 15_000 });
	const second = await school.open(browser, login);
	await second.getByRole('link', { name: 'Meine Projekte' }).click();
	await second.getByRole('link', { name: 'Ampel' }).click();
	await second.getByRole('navigation', { name: 'Dateien' }).getByRole('button', { name: 'Lampe' }).click();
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
	await page.getByLabel('Eine Person pro Zeile').fill(`Elif ${unique}\n${unique}, Finn\n`);
	await page.getByRole('button', { name: '2 Konten anlegen' }).click();
	const dialog = page.getByRole('dialog', { name: 'Zugangsdaten' });
	await expect(dialog.getByRole('row')).toHaveCount(3);
	await expect(dialog).toContainText(`finn.${unique}`);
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
	await expect(dialog.getByRole('row').last()).toContainText(/[a-z0-9]{3}-[a-z0-9]{3}-[a-z0-9]{3}/);
	await dialog.getByRole('button', { name: 'Schließen' }).last().click();
	await more.click();
	await page.getByRole('menuitem', { name: 'Neues Passwort vergeben' }).click();
	await setting.getByLabel('Selbst eins eintippen').check();
	await setting.getByLabel('Neues Passwort (mindestens').fill('sonnenblume');
	await setting.getByRole('button', { name: 'Passwort vergeben' }).click();
	await expect(dialog.getByRole('row').last()).toContainText('sonnenblume');
	await dialog.getByRole('button', { name: 'Schließen' }).last().click();

	await more.click();
	await page.getByRole('menuitem', { name: 'Löschen' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
	await expect(page.getByRole('row')).toHaveCount(1);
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
