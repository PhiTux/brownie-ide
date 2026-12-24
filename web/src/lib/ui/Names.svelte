<script lang="ts">
	/** Whom something is about to happen to. */
	let { people }: { people: { name: string }[] } = $props();
</script>

<p>{people.map((person) => person.name).join(', ')}</p>

<style>
	p {
		max-height: 7.5em;
		padding: 10px 12px;
		overflow: auto;
		border-radius: 12px;
		background: var(--button);
		overflow-wrap: anywhere;
	}
</style>
