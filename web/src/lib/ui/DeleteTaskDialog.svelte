<script lang="ts">
	import { m } from '../paraglide/messages';
	import ConfirmDialog from './ConfirmDialog.svelte';

	/** origin: whether there is a private project of the task, which stays. */
	let { name, origin, published, onconfirm, onclose }: { name: string; origin: boolean; published: boolean; onconfirm: () => void; onclose: () => void } = $props();
</script>

<ConfirmDialog title={m.task_unassign()} text={m.task_unassign_text({ name })} {onconfirm} {onclose}>
	<p>{origin ? m.task_unassign_origin() : m.task_unassign_alone({ keep: m.task_keep() })}</p>
	{#if published}<p>{m.task_unassign_hide({ withdraw: m.publish_withdraw() })}</p>{/if}
</ConfirmDialog>
