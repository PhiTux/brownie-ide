<script lang="ts">
	import type { Snippet } from 'svelte';

	/** Scrolls to the end when something is added, unless the user is reading above. changed: another value after each change. */
	let { changed, labelledby, children, onclick }: { changed: unknown; labelledby: string; children: Snippet; onclick?: (e: MouseEvent) => void } = $props();
	let list = $state<HTMLElement>();
	/** Whether the end is shown, also when there is more to come. */
	let following = true;
	let top = 0;
	let frame = 0;
	/** Where the end was when the user began to scroll down, and when that went on last. */
	let goal = { top: 0, time: 0 };
	/** A finger is on it. */
	let touched = false;

	/** Gliding on would undo in some browsers what the user is about to do. */
	function up() {
		if (!list || list.scrollTop <= 0) return;
		following = false;
		cancelAnimationFrame(frame);
	}
	function touch(down: boolean) {
		touched = down;
		follow();
	}

	const rest = (list: HTMLElement) => list.scrollHeight - list.clientHeight - list.scrollTop;

	function onscroll({ currentTarget: list }: { currentTarget: HTMLElement }) {
		// Only the user goes up: this file scrolls down, and the browser is told
		// not to move the text when old lines go.
		if (list.scrollTop < top - 1 && rest(list) > 2) following = false;
		else if (rest(list) <= 4 && list.scrollTop !== top) following = true;
		else if (list.scrollTop > top && !following) {
			// New text may come faster than one can scroll, so it is enough to reach the end of before.
			const time = performance.now();
			goal = { top: time - goal.time > 200 ? list.scrollHeight - list.clientHeight : goal.top, time };
			if (list.scrollTop >= goal.top - 60) {
				following = true;
				top = list.scrollTop;
				follow();
			}
		}
		top = list.scrollTop;
	}

	/** Glides to the end, unless the user has scrolled up. */
	function follow() {
		cancelAnimationFrame(frame);
		if (!list) return;
		list.style.overflowAnchor = following ? 'none' : '';
		if (!following || touched) return;
		// Up since the last time, but the event is yet to come.
		if (list.scrollTop < top - 1 && rest(list) > 2) return void (following = false);
		let step = Math.ceil(rest(list) * 0.22);
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) step = rest(list);
		// A lot of text at once: only the last part of the way is to be seen.
		step = Math.max(step, rest(list) - 2 * list.clientHeight);
		if (step > 0) list.scrollTop += step;
		top = list.scrollTop;
		if (rest(list) > 1) frame = requestAnimationFrame(follow);
	}
	$effect(() => {
		void changed;
		follow();
		return () => cancelAnimationFrame(frame);
	});

	/** Starts at the end, and stays there when the size changes. */
	function stay(list: HTMLElement) {
		following = true;
		top = 0;
		const observer = new ResizeObserver(() => {
			if (!following) return;
			list.scrollTop = list.scrollHeight;
			top = list.scrollTop;
		});
		observer.observe(list);
		return () => observer.disconnect();
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events (it scrolls) -->
<div class="output" role="log" aria-labelledby={labelledby} tabindex="0" bind:this={list} {@attach stay} {onscroll} {onclick}
	onwheel={(e) => e.deltaY < 0 && up()}
	onkeydown={(e) => ['ArrowUp', 'PageUp', 'Home'].includes(e.key) && e.target === list && up()}
	ontouchstart={() => touch(true)} ontouchend={() => touch(false)} ontouchcancel={() => touch(false)}>
	{@render children()}
</div>

<style>
	.output {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding: 8px 24px;
		font: 15px/1.55 var(--mono);
	}
	.output:focus-visible {
		outline-offset: -3px;
	}
</style>
