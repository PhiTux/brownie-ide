import { defineConfig, devices } from '@playwright/test';

// Tests the finished app as the server delivers it. Run `npm run build` first.
export default defineConfig({
	testDir: 'e2e',
	globalSetup: './e2e/accounts.ts',
	timeout: 60_000,
	expect: { timeout: 20_000 },
	fullyParallel: true,
	workers: 2,
	forbidOnly: !!process.env.CI,
	// GitHub shows what failed on the page of the run, also to who isn't logged in.
	reporter: process.env.CI ? [['github'], ['list']] : 'list',
	use: { baseURL: 'http://localhost:4180', locale: 'de-DE' },
	projects: [
		{ name: 'chromium', use: devices['Desktop Chrome'] },
		{ name: 'firefox', use: devices['Desktop Firefox'] }
	],
	webServer: {
		command: 'cd ../server && go run . -addr localhost:4180 -www ../web/build',
		url: 'http://localhost:4180',
		reuseExistingServer: !process.env.CI,
		// A signal would only reach `go run`, not the server it has started.
		gracefulShutdown: { signal: 'SIGINT', timeout: 2000 }
	}
});
