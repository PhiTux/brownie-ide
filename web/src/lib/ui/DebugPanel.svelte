<script lang="ts">
	import type { Debugger } from '../debugger.svelte';
	import { m } from '../paraglide/messages';
	import Traced from './Traced.svelte';

	/** outdated: whether the code is no longer the one that ran. */
	let { debug, outdated }: { debug: Debugger; outdated: boolean } = $props();
	const { traces } = $derived(debug);
	const recording = $derived(debug.recording);
	const frames = $derived(debug.state?.frames ?? []);
	const shown = $derived(frames[debug.frame]);
	/** More of them only come from a recursion without an end. */
	const FRAMES = 50;
	const statics = $derived((debug.state?.statics ?? []).filter((c) => c.fields.length > 0));
	const position = $derived(m.debug_step_of({ step: debug.step + 1, all: recording.steps }));
	const ends = { steps: m.debug_end_steps, time: m.debug_end_time, values: m.debug_end_values };
	const notes = $derived([
		...(outdated ? [m.debug_outdated()] : []),
		...(recording.end && recording.end !== 'finished' ? [ends[recording.end]({ count: recording.steps })] : []),
		...(recording.dropped ? [m.debug_dropped()] : []),
		...(debug.hasWindows ? [m.debug_windows()] : [])
	]);
	const running = $derived(debug.live === 'running');
	const atStart = $derived(running || debug.step === 0);
	const atLast = $derived(running || debug.step === debug.last);
	/** While the program waits, there is always a next line. */
	const atEnd = $derived(atLast && debug.live !== 'paused');
</script>

{#snippet control(label: string, path: string, disabled: boolean, onclick: () => void)}
	<button type="button" class="button plain" aria-label={label} title={label} {disabled} {onclick}>
		<svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={path} /></svg>
	</button>
{/snippet}

<section class="card" aria-label={m.debug_title()} aria-busy={debug.busy || running}>
	<div class="controls">
		<div class="buttons">
			{@render control(m.debug_first(), 'M5 5v12M17 5l-8 6 8 6z', atStart, () => void debug.goTo(0))}
			{@render control(m.debug_back(), 'M13.500 5l-6 6 6 6', atStart, () => void debug.goTo(debug.step - 1))}
			{@render control(m.debug_next(), 'M8.500 5l6 6-6 6', atEnd, () => debug.next())}
			{@render control(m.debug_last(), 'M17 5v12M5 5l8 6-8 6z', atLast, () => void debug.goTo(debug.last))}
			<span></span>
			{@render control(traces.over(), 'M3 12a7.500 7.500 0 0 1 14.500-1M18.500 6v5h-5M11 17h.01', atEnd, () => debug.over())}
			{@render control(traces.out(), 'M11 13V3.500M6.500 8 11 3.500 15.500 8M11 18h.01', atEnd, () => debug.out())}
			{#if debug.live}<button type="button" class="button go" title={m.debug_resume_title()} disabled={running} onclick={() => debug.resume()}>{m.debug_resume()}</button>{/if}
		</div>
		<input type="range" min="0" max={debug.last} disabled={running} value={debug.step} aria-label={m.debug_step()} aria-valuetext={position} oninput={(e) => void debug.goTo(e.currentTarget.valueAsNumber)} />
		<p class="where">{position}{#if debug.live}<span role="status">{running ? m.debug_running() : atLast ? m.debug_paused() : m.debug_past()}</span>{/if}</p>
		{#each notes as note (note)}<p class="note">{note}</p>{/each}
	</div>
	{#if shown}
		<div class="state">
			<h3>{traces.active()}</h3>
			<ul class="frames">
				{#each frames.slice(0, FRAMES) as frame, i (i)}
					<li>
						<button type="button" aria-current={debug.frame === i ? 'true' : undefined} onclick={() => debug.choose(i)}><span>{traces.method(frame.class, frame.method)}</span><small>{frame.line ? m.debug_line({ line: frame.line }) : m.output_finished()}</small></button>
					</li>
				{/each}
			</ul>
			{#if frames.length > FRAMES}<p class="muted">{m.debug_more({ count: frames.length - FRAMES })}</p>{/if}
			<h3>{m.debug_variables({ name: traces.method(shown.class, shown.method) })}</h3>
			{#if shown.variables.length}
				<ul>
					{#each shown.variables as variable, i (i + variable.name)}<Traced {debug} name={variable.name} declared={variable.declared} value={variable} changed={!!variable.changed} path={`${shown.class}.${shown.method}/${variable.name}`} />{/each}
				</ul>
			{:else}<p class="muted">{m.debug_no_variables()}</p>{/if}
			{#each statics as c (c.type)}
				<h3>{traces.statics(c.type)}</h3>
				<ul>
					{#each c.fields as field (field.name)}<Traced {debug} name={field.name} declared={field.declared} value={field} changed={!!field.changed} path={`static ${c.type}/${field.name}`} />{/each}
				</ul>
			{/each}
		</div>
	{/if}
</section>

<style>
	section {
		display: flex;
		min-height: 0;
		flex: 1;
		flex-direction: column;
		overflow: hidden;
	}
	.controls {
		padding: 12px 16px 10px;
		border-bottom: 1px solid var(--line);
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.buttons span {
		width: 8px;
	}
	.buttons .button:not(.go) {
		width: 46px;
		padding: 0;
	}
	input {
		width: 100%;
		height: 32px;
		margin: 6px 0 0;
		accent-color: var(--accent);
		cursor: pointer;
	}
	.where {
		font-variant-numeric: tabular-nums;
		font-weight: 600;
	}
	.where span {
		margin-left: 10px;
		color: var(--muted);
		font-weight: 400;
	}
	.note {
		margin-top: 6px;
		color: var(--muted);
		font-size: 15px;
	}
	.state {
		min-height: 0;
		flex: 1;
		overflow: auto;
		padding: 4px 16px 16px;
	}
	h3 {
		margin: 14px 0 4px;
		color: var(--muted);
		font-size: 15px;
		font-weight: 600;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.frames button {
		display: flex;
		width: 100%;
		min-height: 36px;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		padding: 6px 10px;
		border: 0;
		border-radius: 10px;
		background: transparent;
		text-align: left;
		cursor: pointer;
	}
	.frames button:hover {
		background: var(--hover);
	}
	.frames button[aria-current] {
		background: var(--selection);
		font-weight: 600;
	}
	.frames span {
		overflow-wrap: anywhere;
		font-family: var(--mono);
		font-size: 15px;
	}
	small {
		flex: none;
		color: var(--muted);
		font-size: 14px;
	}
	.frames [aria-current] small {
		color: var(--ink);
	}
	@media (max-width: 900px) {
		section {
			max-height: 70dvh;
			flex: none;
		}
	}
</style>
