import { paraglideVitePlugin } from '@inlang/paraglide-js';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { createReadStream, readFileSync, statSync } from 'node:fs';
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

export default defineConfig({
	// GitHub Pages, which has the app in a directory, has only files.
	define: { __ACCOUNTS__: JSON.stringify(!process.env.BASE_PATH) },
	// While developing, run the server with `go run . -data ../data` in server/.
	// `npm run dev` makes a certificate and passes it here: then over https and
	// open to the network, since other devices get Java's threads only that way.
	server: {
		proxy: { '/api': { target: 'http://localhost:8080', ws: true } },
		...(process.env.BROWNIE_CERT && {
			host: true,
			https: { key: readFileSync(process.env.BROWNIE_KEY!), cert: readFileSync(process.env.BROWNIE_CERT) }
		})
	},
	plugins: [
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
