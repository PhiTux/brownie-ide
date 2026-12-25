import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { expect, password, test } from './accounts';

interface Person {
	dn: string;
	password: string;
	attributes: Record<string, string>;
	groups: string[];
}

const block = (tag: number, ...content: (Buffer | string)[]): Buffer => {
	const data = Buffer.concat(content.map((c) => Buffer.from(c)));
	return Buffer.concat([Buffer.from([tag, 0x82, data.length >> 8, data.length & 255]), data]);
};
const text = (s: string) => block(0x04, s);

/** A directory that knows just enough LDAP for what Brownie asks. */
class Directory {
	people: Person[] = [];
	private readonly server: Server = createServer((socket) => {
		let waiting = Buffer.alloc(0);
		socket.on('error', () => {});
		socket.on('data', (data) => {
			waiting = Buffer.concat([waiting, data]);
			for (;;) {
				const message = read(waiting, 0);
				if (!message) return;
				waiting = waiting.subarray(message.end);
				this.answer(socket, message.content);
			}
		});
	});

	private answer(socket: Socket, message: Buffer) {
		const id = read(message, 0)!;
		const request = read(message, id.end)!;
		const send = (tag: number, ...content: Buffer[]) => socket.write(block(0x30, message.subarray(0, id.end), block(tag, ...content)));
		const done = (tag: number, code: number) => send(tag, block(0x0a, Buffer.from([code])), text(''), text(''));
		const entry = (dn: string, attributes: Record<string, string>) => send(0x64, text(dn), block(0x30, ...Object.entries(attributes).map(([name, value]) => block(0x30, text(name), block(0x31, text(value))))));
		if (request.tag === 0x60) {
			const dn = read(request.content, read(request.content, 0)!.end)!;
			const secret = read(request.content, dn.end)!.content.toString();
			const right = (dn.content.toString() === 'cn=leser' && secret === 'geheim') || this.people.some((p) => p.dn === dn.content.toString() && p.password === secret);
			done(0x61, right ? 0 : 49);
		} else if (request.tag === 0x63) {
			const asked = request.content.toString();
			const base = read(request.content, 0)!.content.toString();
			if (!base) entry('', { namingContexts: 'dc=schule' });
			// Only the filter for people has their login, and only the one for groups their full name.
			else for (const p of this.people) if (asked.includes('uniqueMember')) asked.includes(p.dn) && p.groups.forEach((cn) => entry(`cn=${cn},dc=schule`, { cn }));
			else if (asked.toLowerCase().includes(p.attributes.uid) || request.content.includes(Buffer.from([0x87, 3, 0x75, 0x69, 0x64]))) entry(p.dn, p.attributes);
			done(0x65, 0);
		}
	}
	get address() {
		return `localhost:${(this.server.address() as AddressInfo).port}`;
	}
	start = () => new Promise<void>((resolve) => this.server.listen(0, 'localhost', resolve));
	stop = () => this.server.close();
}

/** One element, or null if not all of it is there yet. */
function read(data: Buffer, at: number): { tag: number; content: Buffer; end: number } | null {
	if (data.length < at + 2) return null;
	let length = data[at + 1];
	let start = at + 2;
	if (length & 0x80) {
		const bytes = length & 0x7f;
		if (data.length < start + bytes) return null;
		length = data.readUIntBE(start, bytes);
		start += bytes;
	}
	return data.length < start + length ? null : { tag: data[at], content: data.subarray(start, start + length), end: start + length };
}

test('set up LDAP, log in with it, connect an account that is there', async ({ browser, page, school }) => {
	const directory = new Directory();
	await directory.start();
	const id = Math.random().toString(36).slice(2, 8);
	const person = (name: string, uid: string, groups: string[]): Person => ({ dn: `uid=${uid},ou=leute,dc=schule`, password: `${name}-passwort`, attributes: { uid, cn: name, entryUUID: uid }, groups });
	const nora = `Nora ${id}`;
	directory.people = [person(nora, `nora.${id}`, ['Kollegium'])];

	const admin = await school.open(browser, 'lea');
	await admin.goto('/#/users/signin');
	const form = admin.getByRole('form', { name: 'Schulverzeichnis' });
	await form.getByLabel('Adresse des Servers').fill(directory.address);
	await form.getByLabel('Verschlüsselung').selectOption({ label: 'Keine (Port 389)' });
	await expect(form.getByText('können andere im Netz die Passwörter mitlesen')).toBeVisible();
	await form.getByLabel('Konto, zum Beispiel').fill('cn=leser');
	await form.getByLabel('Passwort dieses Kontos').fill('falsch');
	await form.getByLabel('Anmeldung mit dem Schulverzeichnis einschalten').check();
	await form.getByRole('button', { name: 'Speichern' }).click();
	await expect(form.getByRole('alert')).toContainText('lehnt das Konto zum Suchen ab');
	await form.getByLabel('Passwort dieses Kontos').fill('geheim');

	// Looking somebody up shows what to enter for the groups.
	await form.getByLabel('Benutzername', { exact: true }).fill(`nora.${id}`);
	await form.getByLabel('Diese Gruppen werden Schülerinnen').fill('Klasse 9');
	await form.getByLabel('Benutzername', { exact: true }).press('Enter');
	await expect(form.getByRole('status')).toContainText('Bekommt kein Konto');
	await expect(form.getByRole('listitem').filter({ hasText: /^Kollegium$/ })).toBeVisible();
	await form.getByLabel('Diese Gruppen werden Lehrkräfte').fill('Kollegium');
	await form.getByRole('button', { name: 'Nachsehen' }).click();
	await expect(form.getByRole('status')).toContainText('Wird: Lehrkraft');
	await form.getByRole('button', { name: 'Speichern' }).click();
	await expect(form.getByText('Gespeichert, das Verzeichnis ist erreichbar')).toBeVisible();

	// The usual form, which goes on to the page that asked for the login.
	const logIn = async (login: string, password: string) => {
		await page.getByLabel('Benutzername').fill(login);
		await page.getByLabel('Passwort').fill(password);
		await page.getByRole('button', { name: 'Anmelden' }).click();
	};
	await page.goto(`${school.url}/#/courses`);
	await expect(page.getByText('aus der Schule gelten auch hier')).toBeVisible();
	await logIn(`nora.${id}`, 'falsch');
	await expect(page.getByRole('alert')).toBeVisible();
	await logIn(`nora.${id}`, `${nora}-passwort`);
	await expect(page).toHaveURL(`${school.url}/#/courses`);
	await page.getByRole('button', { name: nora }).click();
	await expect(page.getByRole('menuitem', { name: 'Abmelden' })).toBeVisible();
	await expect(page.getByRole('menuitem', { name: 'Passwort ändern' })).toHaveCount(0);
	await page.getByRole('menuitem', { name: 'Abmelden' }).click();
	await expect(page).toHaveURL(`${school.url}/#/login`);

	// Somebody whose account a teacher has made before.
	const mira = await school.person('Mira');
	directory.people.push(person(mira.name, mira.login, ['Klasse 9']));
	await logIn(mira.login, `${mira.name}-passwort`);
	await expect(page.getByRole('heading', { name: 'schon ein Konto' })).toBeVisible();
	await expect(page.getByLabel('Benutzername')).toHaveValue(mira.login);
	await page.getByLabel('Passwort').fill(password);
	await page.getByRole('button', { name: 'Konto verbinden' }).click();
	await page.getByRole('button', { name: mira.name }).click();
	await expect(page.getByRole('menuitem', { name: 'Passwort ändern' })).toBeVisible();
	await expect(page.getByRole('menuitem', { name: 'Mit Schulkonto verbinden' })).toHaveCount(0);

	// Already somebody else's.
	await admin.getByRole('button', { name: 'Lea Lehrkraft' }).click();
	await admin.getByRole('menuitem', { name: 'Mit Schulkonto verbinden' }).click();
	await admin.getByLabel('Benutzername').fill(mira.login);
	await admin.getByLabel('Passwort').fill(`${mira.name}-passwort`);
	await admin.getByRole('button', { name: 'Konto verbinden' }).click();
	await expect(admin.getByRole('alert')).toContainText('gehört hier schon');

	await admin.goto('/#/users');
	await expect(admin.getByRole('row', { name: mira.name })).toContainText(`${mira.login} (LDAP)`);
	await admin.getByRole('button', { name: `Mehr zu „${mira.name}“` }).click();
	await admin.getByRole('menuitem', { name: 'Verbindung mit LDAP lösen' }).click();
	await admin.getByRole('button', { name: 'Verbindung lösen' }).click();
	await expect(admin.getByRole('row', { name: mira.name })).not.toContainText('LDAP');

	await admin.goto('/#/users/signin');
	await form.getByLabel('Anmeldung mit dem Schulverzeichnis einschalten').uncheck();
	await form.getByRole('button', { name: 'Speichern' }).click();
	await expect(form.getByText('ist aus')).toBeVisible();
	await admin.context().close();
	directory.stop();
});
