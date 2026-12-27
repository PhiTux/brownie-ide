<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Opened, type Openable } from '../opened.svelte';
	import PythonWorkspace from './PythonWorkspace.svelte';
	import Workspace from './Workspace.svelte';

	let props: Openable = $props();
	// svelte-ignore state_referenced_locally
	const opened = new Opened(props);
	onDestroy(() => opened.close());
</script>

{#if opened.project.language === 'python'}<PythonWorkspace {opened} />{:else}<Workspace {opened} />{/if}
