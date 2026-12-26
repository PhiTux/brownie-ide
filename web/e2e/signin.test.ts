import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, password, test } from './accounts';

/** Answers as IServ is documented to, and logs in whoever is set. */
class IServ {
	person = { sub: '', preferred_username: '', name: '', 'iserv:roles': [{ id: 'ROLE_STUDENT', displayName: 'Schüler' }] };
	private nonce = '';
	private readonly server: Server;

	constructor() {
		this.server = createServer((request, response) => {
			const { pathname, searchParams } = new URL(request.url!, this.url);
			const send = (answer: unknown) => response.setHeader('Content-Type', 'application/json').end(JSON.stringify(answer));
			if (pathname === '/.well-known/openid-configuration') send({ issuer: this.url, authorization_endpoint: `${this.url}/auth`, token_endpoint: `${this.url}/token`, userinfo_endpoint: `${this.url}/userinfo` });
			else if (pathname === '/auth') {
				this.nonce = searchParams.get('nonce')!;
				response.writeHead(302, { Location: `${searchParams.get('redirect_uri')}?${new URLSearchParams({ code: 'x', state: searchParams.get('state')! })}` }).end();
			} else if (pathname === '/token') {
				const claims = { iss: this.url, aud: 'brownie', sub: this.person.sub, nonce: this.nonce, exp: Date.now() / 1000 + 60 };
				send({ access_token: 'x', id_token: `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` });
			} else if (pathname === '/userinfo') send(this.person);
			else response.writeHead(404).end();
		});
	}
	get url() {
		return `http://localhost:${(this.server.address() as AddressInfo).port}`;
	}
	start = () => new Promise<void>((resolve) => this.server.listen(0, 'localhost', resolve));
	stop = () => this.server.close();
}

test('set up IServ, log in with it, connect an account that is there', async ({ browser, page, school }) => {
	const iserv = new IServ();
	await iserv.start();
	const admin = await school.open(browser, 'lea');
	await admin.goto('/#/users');
	await admin.getByRole('link', { name: 'Anmeldung einrichten' }).click();
	await expect(admin.getByText(`${school.url}/api/signin/iserv/callback`)).toBeVisible();
	const form = admin.getByRole('form', { name: 'IServ' });
	await form.getByLabel('Adresse von IServ').fill('localhost:1');
	await form.getByLabel('Client-ID').fill('brownie');
	await form.getByLabel('Client-Geheimnis').fill('geheim');
	await form.getByLabel('Anmeldung mit IServ einschalten').check();
	await form.getByRole('button', { name: 'Speichern' }).click();
	await expect(form.getByRole('alert')).toContainText('antwortet kein IServ');
	await form.getByLabel('Adresse von IServ').fill(iserv.url);
	await form.getByRole('button', { name: 'Speichern' }).click();
	await expect(form.getByRole('status')).toContainText('IServ ist erreichbar');
	await expect(form.getByLabel('Client-Geheimnis')).toHaveValue('');

	// A new person, who goes on to the page that asked for the login.
	const id = Math.random().toString(36).slice(2, 8);
	iserv.person = { ...iserv.person, sub: `neu-${id}`, preferred_username: `neu.${id}`, name: `Nora ${id}` };
	await page.goto(`${school.url}/#/projects`);
	// It comes before the form.
	await expect(page.getByRole('button').first()).toHaveText('Mit IServ anmelden');
	// Below both ways, and the same for both.
	const stay = page.getByRole('checkbox', { name: 'Angemeldet bleiben', exact: true });
	await expect(stay).toHaveCount(2);
	await stay.first().check();
	await expect(stay.last()).toBeChecked();
	await page.getByRole('button', { name: 'Mit IServ anmelden' }).click();
	await expect(page).toHaveURL(`${school.url}/#/projects`);
	expect((await page.context().cookies(school.url)).some((cookie) => cookie.expires > Date.now() / 1000 + 86_400)).toBe(true);
	await page.getByRole('button', { name: `Nora ${id}` }).click();
	await expect(page.getByRole('menuitem', { name: 'Abmelden' })).toBeVisible();
	await expect(page.getByRole('menuitem', { name: 'Passwort ändern' })).toHaveCount(0);
	await page.getByRole('menuitem', { name: 'Abmelden' }).click();

	// Somebody whose account a teacher has made before.
	const mira = await school.person('Mira');
	iserv.person = { ...iserv.person, sub: `mira-${id}`, preferred_username: mira.login, name: mira.name };
	// Logging out leads there. Going there as well would get in its way.
	await expect(page).toHaveURL(`${school.url}/#/login`);
	await page.getByRole('button', { name: 'Mit IServ anmelden' }).click();
	await expect(page.getByRole('heading', { name: 'schon ein Konto' })).toBeVisible();
	await expect(page.getByLabel('Benutzername')).toHaveValue(mira.login);
	await page.getByLabel('Passwort').fill(password);
	await page.getByRole('button', { name: 'Konto verbinden' }).click();
	await page.getByRole('button', { name: mira.name }).click();
	await expect(page.getByRole('menuitem', { name: 'Passwort ändern' })).toBeVisible();
	await expect(page.getByRole('menuitem', { name: 'Mit IServ verbinden' })).toHaveCount(0);

	// Already somebody else's.
	await admin.getByRole('button', { name: 'Lea Lehrkraft' }).click();
	await admin.getByRole('menuitem', { name: 'Mit IServ verbinden' }).click();
	await expect(admin.getByRole('alert')).toContainText('gehört hier schon');

	await admin.goto('/#/users');
	await admin.getByRole('button', { name: `Mehr zu „${mira.name}“` }).click();
	await admin.getByRole('menuitem', { name: 'Verbindung mit IServ lösen' }).click();
	await admin.getByRole('button', { name: 'Verbindung lösen' }).click();
	await expect(admin.getByRole('row', { name: mira.name })).not.toContainText('IServ');

	await admin.goto('/#/users/signin');
	await form.getByLabel('Anmeldung mit IServ einschalten').uncheck();
	await form.getByRole('button', { name: 'Speichern' }).click();
	await expect(form.getByRole('status')).toContainText('ist aus');
	await admin.context().close();
	iserv.stop();
});
