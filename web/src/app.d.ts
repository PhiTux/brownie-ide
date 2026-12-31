// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	/** Whether this build may find a server with accounts. See vite.config.ts. */
	const __ACCOUNTS__: boolean;
	/** Which Brownie this is, such as v1.2, or v1.2+3 for three commits later. Empty if not known. */
	const __VERSION__: string;
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
