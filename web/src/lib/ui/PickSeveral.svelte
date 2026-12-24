<script lang="ts">
	import { m } from '../paraglide/messages';
	import Combobox, { type Option } from './Combobox.svelte';

	/** Several of a long list. dropText: what the button to take one out again is called. */
	let { label, options, chosen = $bindable(), autofocus, dropText }: { label: string; options: Option[]; chosen: string[]; autofocus?: boolean; dropText: (name: string) => string } = $props();
</script>

<Combobox {label} {autofocus} options={options.filter((option) => !chosen.includes(option.value))} onchoose={(value) => (chosen = [...chosen, value])} />
{#if chosen.length}
	<ul>
		{#each chosen as value (value)}
			{const name = $derived(options.find((option) => option.value === value)?.text ?? '')}
			<li>{name}<button type="button" class="link-button" aria-label={dropText(name)} onclick={() => (chosen = chosen.filter((other) => other !== value))}>{m.action_remove()}</button></li>
		{/each}
	</ul>
{/if}

<style>
	ul {
		max-height: 40vh;
		margin: 0;
		padding: 0;
		overflow: auto;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		overflow-wrap: anywhere;
	}
</style>
