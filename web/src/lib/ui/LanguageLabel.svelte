<script lang="ts">
	import type { Language } from '../project/language';

	let { language = 'java' }: { language?: Language } = $props();
</script>

<span class={language}>{language === 'python' ? 'Python' : 'Java'}</span>

<style>
	span {
		display: inline-block;
		padding: 1px 9px;
		border-radius: 8px;
		background: color-mix(in srgb, var(--color) 14%, transparent);
		color: var(--color);
		font-size: 14px;
		font-weight: 700;
	}
	.java {
		--color: var(--java);
	}
	.python {
		--color: var(--python);
	}
</style>
