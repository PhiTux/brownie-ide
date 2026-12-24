<script lang="ts" module>
	export interface Credentials {
		name: string;
		login: string;
		password: string;
	}
</script>

<script lang="ts">
	import { flushSync } from 'svelte';
	import { m } from '../paraglide/messages';
	import Dialog from './Dialog.svelte';

	let { people, onclose }: { people: Credentials[]; onclose: () => void } = $props();

	/** Others may be looking at the screen. */
	let shown = $state(false);

	function download() {
		const cell = (text: string) => (/[";\n]/.test(text) || /^[=+@-]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
		const rows = [[m.user_name(), m.login_name(), m.login_password()], ...people.map((p) => [p.name, p.login, p.password])];
		const link = document.createElement('a');
		// With a byte order mark, so that Excel reads the umlauts.
		link.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((row) => row.map(cell).join(';')).join('\r\n')], { type: 'text/csv' }));
		link.download = `${m.passwords_file()}.csv`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
	}

	function print() {
		flushSync(() => (shown = true));
		document.documentElement.classList.add('print-dialog');
		window.print();
		document.documentElement.classList.remove('print-dialog');
	}
</script>

<Dialog title={m.passwords_title()} {onclose} width="640px">
	<p>{m.passwords_text()}</p>
	<div class="table">
		<table>
			<thead><tr><th scope="col">{m.user_name()}</th><th scope="col">{m.login_name()}</th><th scope="col">{m.login_password()}</th></tr></thead>
			<tbody>
				{#each people as person (person.login)}<tr><td>{person.name}</td><td class="code">{person.login}</td><td class="code">{shown ? person.password : '••••••••'}</td></tr>{/each}
			</tbody>
		</table>
	</div>
	<label class="check"><input type="checkbox" bind:checked={shown} />{m.passwords_show()}</label>
	{#snippet actions()}
		<button type="button" class="button primary" onclick={print}>{m.action_print()}</button>
		<button type="button" class="button" onclick={download}>{m.action_csv()}</button>
		<button type="button" class="button" onclick={onclose}>{m.action_close()}</button>
	{/snippet}
</Dialog>

<style>
	.code {
		font-family: var(--mono);
	}
	@media print {
		:global(.print-dialog body > *) {
			visibility: hidden;
		}
		:global(.print-dialog dialog) {
			position: absolute;
			inset: 0;
			max-width: none;
			max-height: none;
			border: 0;
			visibility: visible;
		}
		:global(.print-dialog dialog footer),
		:global(.print-dialog dialog .close),
		.check {
			display: none;
		}
	}
</style>
