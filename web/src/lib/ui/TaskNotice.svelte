<script lang="ts">
	import { m } from '../paraglide/messages';
	import type { ProjectInfo } from '../account/connection.svelte';
	import { titleOf } from '../account/teaching';
	import Close from './icons/Close.svelte';

	/** Says for a moment that a course has a copy of this private project. */
	let { tasks }: { tasks: ProjectInfo['tasks'] } = $props();
	let shown = $state(true);
	/** Whoever is reading it has the mouse or the focus there. */
	let kept = $state(false);
	$effect(() => {
		if (kept) return;
		const timer = setTimeout(() => (shown = false), 12_000);
		return () => clearTimeout(timer);
	});
</script>

{#if shown}
	<aside role="status" onpointerenter={() => (kept = true)} onpointerleave={() => (kept = false)} onfocusin={() => (kept = true)} onfocusout={() => (kept = false)}>
		<div>
			<strong>{m.notice_private()}</strong>
			<p>{m.notice_private_text()}</p>
			<ul>
				{#each tasks as { project, ...course } (project ?? course.id)}<li>{#if project}<a href="#/s/{project}">{m.notice_private_open({ course: titleOf(course) })}</a>{:else}{titleOf(course)}{/if}</li>{/each}
			</ul>
		</div>
		<button type="button" aria-label={m.action_close()} onclick={() => (shown = false)}><Close /></button>
	</aside>
{/if}

<style>
	aside {
		position: fixed;
		z-index: 15;
		bottom: 24px;
		left: 50%;
		display: flex;
		width: min(460px, calc(100vw - 28px));
		gap: 10px;
		padding: 16px 10px 16px 20px;
		border: 1px solid var(--strong);
		border-left: 5px solid var(--accent);
		border-radius: 16px;
		background: var(--surface);
		box-shadow: var(--shadow-high);
		transform: translateX(-50%);
	}
	div {
		flex: 1;
	}
	p {
		margin-top: 4px;
		font-size: 15px;
	}
	ul {
		max-height: 30vh;
		margin: 8px 0 0;
		padding: 0;
		overflow: auto;
		list-style: none;
	}
	button {
		display: inline-flex;
		width: 40px;
		height: 40px;
		flex: none;
		align-items: center;
		justify-content: center;
		border: 0;
		border-radius: 10px;
		background: transparent;
		cursor: pointer;
	}
	button:hover {
		background: var(--hover);
	}
</style>
