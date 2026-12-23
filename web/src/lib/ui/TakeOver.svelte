<script lang="ts">
	import { m } from '../paraglide/messages';
	import { explain } from '../account/api';
	import { takeOver } from '../account/projects';
	import { listProjects, type Entry } from '../project/store';

	/** Offers to move what was made in this browser without logging in. */
	let { ondone = () => {} }: { ondone?: () => void } = $props();
	let here = $state.raw<Entry[]>([]);
	let busy = $state(false);
	let problem = $state('');
	if (!sessionStorage.getItem('keep-here')) {
		listProjects().then(
			(list) => (here = list),
			() => {}
		);
	}

	async function takeAll() {
		busy = true;
		problem = '';
		try {
			for (const entry of here) {
				await takeOver(entry.id);
				here = here.filter((other) => other !== entry);
			}
		} catch (error) {
			problem = explain(error);
		}
		busy = false;
		ondone();
	}
</script>

{#if here.length}
	<section>
		<p>{m.takeover_text({ count: here.length, names: here.map((entry) => entry.name).join(', ') })}</p>
		<button type="button" class="button primary" disabled={busy} onclick={takeAll}>{m.takeover_action()}</button>
		<button
			type="button"
			class="button plain"
			disabled={busy}
			onclick={() => {
				sessionStorage.setItem('keep-here', 'yes');
				here = [];
			}}>{m.takeover_later()}</button
		>
		{#if problem}<p class="error-text" role="alert">{problem}</p>{/if}
	</section>
{/if}

<style>
	section {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 16px;
		padding: 16px 20px;
		border-radius: 16px;
		background: color-mix(in srgb, var(--accent) 16%, var(--surface));
	}
	p {
		flex: 1 1 380px;
	}
</style>
