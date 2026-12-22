// JUnit tests in the browser. static/junit has JUnit itself and a small
// program that runs test classes, junit/brownie/tests/Runner.java.

import { asset } from '$app/paths';
import { m } from './paraglide/messages';
import type { ClassFiles, Session } from './runtime/runtime';

export interface Test {
	id: string;
	class: string;
	name: string;
}

export interface TestResult {
	/** Of the test. */
	id: string;
	status: 'passed' | 'failed' | 'skipped';
	/** What the assertion says, or the exception. */
	message?: string;
	/** The message is from an assertion, so its author is the teacher. */
	assertion?: boolean;
	/** The project lacks something that the test needs. */
	missing?: boolean;
}

/** What Runner.java tells. Without an id it is about a whole class. */
interface Report extends Partial<TestResult> {
	class: string;
	name?: string;
	type?: string;
	status: TestResult['status'];
}

const VERSION = '6.1.3';
const JARS = [
	...['platform-commons', 'platform-engine', 'platform-launcher', 'jupiter-api', 'jupiter-engine', 'jupiter-params', 'vintage-engine'].map((name) => `junit-${name}-${VERSION}.jar`),
	'opentest4j-1.3.0.jar',
	'junit-4.13.2.jar',
	'hamcrest-core-1.3.jar',
	'brownie-tests.jar'
];
let jars: Promise<Record<string, Uint8Array>> | null = null;

/** The JARs that tests need besides the project, 2 MB. */
export function loadJUnit(): Promise<Record<string, Uint8Array>> {
	jars ??= Promise.all(
		JARS.map(async (name) => {
			const response = await fetch(`${asset(`junit/${name}` as 'junit/README.txt')}?v=${VERSION}-1`);
			if (!response.ok) throw new Error(`${name}: ${response.status}`);
			return [name, new Uint8Array(await response.arrayBuffer())] as const;
		})
	).then(Object.fromEntries);
	jars.catch(() => (jars = null));
	return jars;
}

/** A single test may take this long. */
const TEST_SECONDS = 5;
const ALL_SECONDS = 90;

/**
 * Runs test classes that are loaded in the session. Whatever ends the
 * program ends the tests, then there are fewer reports than tests.
 */
export async function runTests(session: Session, classes: string[]): Promise<Report[]> {
	const names = [...new Set(classes.map((name) => name.replace(/\$.*/, '')))];
	let late = false;
	// JUnit 6 stops endless loops by itself, but not those in JUnit 4 tests.
	const timer = setTimeout(() => {
		late = true;
		void session.stop();
	}, ALL_SECONDS * 1000);
	try {
		const { value } = await session.invoke('brownie.tests.Runner', 'run', [names, TEST_SECONDS]);
		return (JSON.parse(value as string) as Report[]).map((report) => ({ ...report, ...explainFailure(report) }));
	} catch (error) {
		const { code } = error as { code?: string };
		if (late) return names.map((name) => ({ class: name, status: 'failed', message: m.test_timeout() }));
		if (code === 'exited' || code === 'crashed') return names.map((name) => ({ class: name, status: 'failed', message: m.test_exited() }));
		throw error;
	} finally {
		clearTimeout(timer);
	}
}

function explainFailure({ status, type = '', message = '', assertion, missing }: Report): Pick<TestResult, 'message'> {
	if (status !== 'failed' || assertion) return { message: message || undefined };
	if (missing) {
		// 'void Konto.einzahlen(int)', or just the name of a class
		return { message: m.test_missing({ what: message.replace(/^'(.*)'$/, '$1').replace(/^.*Class (\S+) does not have member field '\S+ (\S+)'$/, '$1.$2').replaceAll('java.lang.', '').replaceAll('/', '.') }) };
	}
	if (type.endsWith('TimeoutException') || type.endsWith('TestTimedOutException')) return { message: m.test_timeout() };
	return { message: `${type.split('.').at(-1)}${message ? `: ${message}` : ''}` };
}

/** The tests among the reports, and how they went. */
export function testsOf(reports: Report[]): { tests: Test[]; results: TestResult[] } {
	const own = reports.filter((report) => report.id || report.status !== 'passed').map((report) => ({ ...report, id: report.id ?? report.class, name: (report.name ?? report.class).replace(/\(\)$/, '') }));
	return { tests: own.map(({ id, class: type, name }) => ({ id, class: type, name })), results: own.map(toResult) };
}

/** How these tests went, also if their whole class could not be run. */
export function resultsFor(tests: Test[], reports: Report[]): TestResult[] {
	return tests.map((test) => {
		const report = reports.find((r) => r.id === test.id) ?? reports.find((r) => !r.id && test.class.replace(/\$.*/, '') === r.class) ?? reports.find((r) => r.class === test.class && r.id && test.id.startsWith(r.id) && r.status === 'failed');
		return report ? toResult({ ...report, id: test.id }) : { id: test.id, status: 'failed' };
	});
}

const toResult = ({ id, status, message, assertion, missing }: Report): TestResult => ({ id: id!, status, message, assertion, missing });

/**
 * What a student gets to read: the text that the teacher gave the assertion,
 * without the values that JUnit adds, or what went wrong before it.
 */
export function hintOf({ status, message = '', assertion }: TestResult): string {
	if (status !== 'failed') return '';
	if (!assertion) return message;
	const text = message.includes(' ==> ') ? message.slice(0, message.indexOf(' ==> ')) : message.replace(/(^|\s)expected:?\s?<[^]*$/, '');
	return /^(expected|Expected|Unexpected exception|array lengths|iterable|Values should|Multiple Failures)/.test(text) ? '' : text.trim();
}

// ---- tests of a task, in a student's browser ----

const encoder = new TextEncoder();
const hex = (data: ArrayBuffer) => [...new Uint8Array(data)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
const sha256 = async (text: string) => hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));

/** Tells the server which state was tested. It computes the same, in tests.go. */
export async function hashSources(sources: Map<string, string>): Promise<string> {
	const hashes = await Promise.all([...sources].filter(([path]) => path.endsWith('.java')).map(([path, text]) => sha256(`${path}\0${text}`)));
	return sha256(hashes.sort().join(''));
}

export async function decryptClasses(key: Uint8Array, data: Uint8Array): Promise<ClassFiles> {
	const aes = await crypto.subtle.importKey('raw', key as BufferSource, 'AES-GCM', false, ['decrypt']);
	const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, aes, data.slice(12));
	const classes = JSON.parse(new TextDecoder().decode(plain)) as Record<string, string>;
	return Object.fromEntries(Object.entries(classes).map(([name, text]) => [name, Uint8Array.from(atob(text), (c) => c.charCodeAt(0))]));
}

export async function sign(key: Uint8Array, text: string): Promise<Uint8Array> {
	const hmac = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	return new Uint8Array(await crypto.subtle.sign('HMAC', hmac, encoder.encode(text)));
}
