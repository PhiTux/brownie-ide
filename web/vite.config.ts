import { paraglideVitePlugin } from '@inlang/paraglide-js';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { execFileSync } from 'node:child_process';
import { createReadStream, statSync } from 'node:fs';
import { defineConfig, type Connect } from 'vite';

// What server/ does for the finished app. Java's threads need
// SharedArrayBuffer, which a page gets only with these headers. And the JDK is
// unpacked by the page: declared as gzip, the browser would do it before.
const serve: Connect.NextHandleFunction = (request, response, next) => {
	response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
	response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
	if (!request.url?.startsWith('/runtime/jdk.bundle.gz')) return next();
	const file = 'static/runtime/jdk.bundle.gz';
	response.setHeader('Content-Type', 'application/octet-stream');
	response.setHeader('Content-Length', statSync(file).size);
	createReadStream(file).pipe(response);
};

// The tag, which the build for Docker is told because it has no repository.
function version(): string {
	if (process.env.BROWNIE_VERSION) return process.env.BROWNIE_VERSION;
	try {
		const text = execFileSync('git', ['describe', '--tags', '--always', '--match', 'v*'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
		return text.trim().replace(/-(\d+)-g[0-9a-f]+$/, '+$1');
	} catch {
		return '';
	}
}

export default defineConfig({
	// GitHub Pages, which has the app in a directory, has only files.
	define: { __ACCOUNTS__: JSON.stringify(!process.env.BASE_PATH), __VERSION__: JSON.stringify(version()) },
	// While developing, run the server with `go run . -data ../data` in server/.
	// Open to the network, for trying it on other devices (iPads).
	server: { host: true, proxy: { '/api': { target: 'http://localhost:8080', ws: true, xfwd: true } } },
	plugins: [
		// Other devices get Java's threads only over https. The certificate is
		// self-signed, so each browser asks once. Not for builds, previews and tests.
		{
			...basicSsl({ name: 'Brownie', ttlDays: 365 }),
			apply: (_, { command, mode, isPreview }) => command === 'serve' && mode !== 'test' && !isPreview
		},
		{
			name: 'java-runtime',
			configureServer: (server) => void server.middlewares.use(serve),
			configurePreviewServer: (server) => void server.middlewares.use(serve)
		},
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true)
			},
			adapter: adapter({ pages: 'build' }),
			// One page for everything, so any server that has files will do.
			router: { type: 'hash' },
			// For a server that has the app in a directory, such as "/brownie-ide".
			paths: { base: (process.env.BASE_PATH ?? '') as '' | `/${string}` }
		}),
		paraglideVitePlugin({
			project: './project.inlang',
			outdir: './src/lib/paraglide',
			strategy: ['localStorage', 'preferredLanguage', 'baseLocale']
		})
	]
});
