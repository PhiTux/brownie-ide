import { strToU8, zipSync } from 'fflate';
import { expect, password, test } from './accounts';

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
	await page.getByRole('combobox', { name: 'Ordner' }).selectOption('Kein Ordner');
	await page.getByRole('button', { name: 'Verschieben' }).click();
	await expect(page.getByText('Hier ist noch kein Projekt')).toBeVisible();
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
	await one.getByRole('button', { name: 'Ampel' }).click();
	await expect(one.getByRole('status').first()).toHaveText(status.saved, { timeout: 40_000 });
	const two = await school.open(browser, login);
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
	await page.getByLabel('Suchen').fill(`finn ${unique}`);
	await expect(page.getByRole('row')).toHaveCount(2);
	await page.getByRole('button', { name: `Mehr zu „Finn ${unique}“` }).click();
	await page.getByRole('menuitem', { name: 'Löschen' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Löschen' }).click();
	await expect(page.getByRole('row')).toHaveCount(1);
	await page.context().close();
});
