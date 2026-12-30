<script lang="ts">
	import { m } from '../paraglide/messages';
	import { account } from '../account/user.svelte';
	import { api, explain } from '../account/api';
	import { noFill } from './noFill';
	import SignInCard from './SignInCard.svelte';

	let name = $state(account.school);
	let problem = $state('');
	let saved = $state(false);
	let busy = $state(false);

	async function save() {
		problem = '';
		saved = false;
		busy = true;
		try {
			// As the server has tidied it up.
			({ name } = await api<{ name: string }>('PUT', 'settings/school', { name }));
			account.school = name;
			saved = true;
		} catch (error) {
			problem = explain(error);
		} finally {
			busy = false;
		}
	}
</script>

<SignInCard title={m.school_title()} {problem} {busy} {save} saved={saved ? m.school_saved() : ''}>
	<section>
		<label class="field">{m.setup_school()}<input class="input" required maxlength="100" {...noFill} bind:value={name} /></label>
		<p class="muted">{m.school_hint()}</p>
	</section>
</SignInCard>
