<script lang="ts">
	import { toHtml } from './markdown';

	/** limit: as high as that, then it scrolls. */
	let { text, limit }: { text: string; limit?: string } = $props();
</script>

<!-- toHtml lets no HTML of the text through. -->
<div class={['markdown', limit && 'limited']} style:max-height={limit}>{@html toHtml(text)}</div>

<style>
	.markdown {
		overflow-wrap: anywhere;
	}
	.limited {
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.markdown :global {
		> :first-child {
			margin-top: 0;
		}
		> :last-child {
			margin-bottom: 0;
		}
		p,
		ul,
		ol,
		pre,
		blockquote,
		table {
			margin: 0 0 0.6em;
		}
		/* The headings of the page are larger. */
		h1,
		h2,
		h3,
		h4,
		h5,
		h6 {
			margin: 0.9em 0 0.3em;
			font-size: 1.05em;
			letter-spacing: 0;
		}
		h1 {
			font-size: 1.3em;
		}
		h2 {
			font-size: 1.17em;
		}
		ul,
		ol {
			padding-left: 1.5em;
		}
		li > p {
			margin: 0;
		}
		code {
			padding: 1px 5px;
			border-radius: 5px;
			background: var(--button);
			font-family: var(--mono);
			font-size: 0.9em;
		}
		pre {
			padding: 10px 12px;
			overflow-x: auto;
			border-radius: 10px;
			background: var(--button);
			overflow-wrap: normal;
		}
		pre code {
			padding: 0;
			background: none;
		}
		blockquote {
			padding-left: 12px;
			border-left: 3px solid var(--strong);
		}
		:is(th, td) {
			padding: 4px 10px;
			border: 1px solid var(--line);
			text-align: left;
		}
		table {
			border-collapse: collapse;
		}
		hr {
			border: 0;
			border-top: 1px solid var(--line);
		}
	}
</style>
