import { asset } from '$app/paths';

// See static/sw.js. The page has to be loaded again once it is there; the
// note in sessionStorage keeps this from going on forever.
if (!crossOriginIsolated && isSecureContext && 'serviceWorker' in navigator) {
	void (async () => {
		await navigator.serviceWorker.register(asset('sw.js'));
		await navigator.serviceWorker.ready;
		if (sessionStorage.getItem('isolated')) return;
		sessionStorage.setItem('isolated', 'tried');
		location.reload();
	})();
}
