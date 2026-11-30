<script lang="ts">
	import { onMount } from 'svelte';
	import { fly } from 'svelte/transition';
	import type { InteractionMode } from '$lib/types';

	let { mode = 'add' }: { mode?: InteractionMode } = $props();

	let show = $state(false);

	const modeHints: Record<InteractionMode, string> = {
		add: 'Tap empty space to add fluid · hold to add more',
		remove: 'Tap fluid to remove it · hold to remove more',
		push: 'Touch & drag to push the fluid',
		grab: 'Touch & drag to pull the fluid'
	};

	onMount(() => {
		let hideTimer: ReturnType<typeof setTimeout> | undefined;

		const showTimer = setTimeout(() => {
			show = true;

			hideTimer = setTimeout(() => {
				show = false;
			}, 5000);
		}, 1000);

		return () => {
			clearTimeout(showTimer);
			if (hideTimer) clearTimeout(hideTimer);
		};
	});
</script>

{#if show}
	<div
		transition:fly={{ y: 20 }}
		class="absolute top-1/2 z-20 -translate-y-1/2 rounded-lg bg-black/90 px-3 py-2 text-sm text-gray-100"
	>
		<p>Tilt your device to control the fluid</p>
		<p class="mt-1 text-center text-xs opacity-75">{modeHints[mode]}</p>
	</div>
{/if}
