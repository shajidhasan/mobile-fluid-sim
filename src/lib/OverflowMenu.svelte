<script lang="ts">
	import { onMount } from 'svelte';
	import { cubicOut } from 'svelte/easing';
	import { fly, fade } from 'svelte/transition';
	import {
		Plus,
		Minus,
		ArrowUpRight,
		Hand,
		ChevronDown,
		ChevronUp,
		Github
	} from '@lucide/svelte/icons';
	import type { InteractionMode } from '$lib/types';

	let {
		resolution = $bindable(70),
		fluidColor = $bindable({ r: 0.09, g: 0.4, b: 1.0 }),
		foamColor = $bindable({ r: 0.75, g: 0.9, b: 1.0 }),
		colorDiffusionCoeff = $bindable(0.0008),
		foamReturnRate = $bindable(0.5),
		viscosity = $bindable(0),
		overRelaxation = $bindable(1.7),
		showParticles = $bindable(true),
		showGrid = $bindable(false),
		particleSize = $bindable(1.0),
		gravityStrength = $bindable(9.81),
		mode = $bindable('add' as InteractionMode)
	} = $props();

	let menuOpen = $state(false);
	let settingsExpanded = $state(false);

	const MODE_DEFS: { id: InteractionMode; label: string }[] = [
		{ id: 'add', label: 'Add' },
		{ id: 'remove', label: 'Remove' },
		{ id: 'push', label: 'Push' },
		{ id: 'grab', label: 'Grab' }
	];

	const MODE_ACTIVE_CLASS: Record<InteractionMode, string> = {
		add: 'bg-blue-500 text-white',
		remove: 'bg-red-500 text-white',
		push: 'bg-amber-500 text-black',
		grab: 'bg-purple-500 text-white'
	};

	function modeIcon(id: InteractionMode) {
		switch (id) {
			case 'add': return Plus;
			case 'remove': return Minus;
			case 'push': return ArrowUpRight;
			case 'grab': return Hand;
		}
	}

	function toggleMenu() {
		if (settingsExpanded) {
			settingsExpanded = false;
			return;
		}
		menuOpen = !menuOpen;
		if (!menuOpen) settingsExpanded = false;
	}

	function presetColor(r: number, g: number, b: number) {
		fluidColor = { r, g, b };
		const foamR = Math.min(1, r + 0.3);
		const foamG = Math.min(1, g + 0.15);
		const foamB = Math.min(1, b + 0.15);
		foamColor = { r: foamR, g: foamG, b: foamB };
	}

	function resetSettings() {
		resolution = 70;
		gravityStrength = 9.81;
		viscosity = 0;
		overRelaxation = 1.7;
		colorDiffusionCoeff = 0.0008;
		foamReturnRate = 0.5;
		showParticles = true;
		showGrid = false;
		particleSize = 1.0;
		presetColor(0.09, 0.4, 1.0);
	}

	onMount(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			if (settingsExpanded) settingsExpanded = false;
			else if (menuOpen) menuOpen = false;
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});
</script>

{#snippet modePill()}
	<div class="flex items-center justify-center rounded-xl bg-gray-800/70 p-1.5" role="group" aria-label="Interaction mode">
		{#each MODE_DEFS as m, i}
			{@const Icon = modeIcon(m.id)}
			<button
				onclick={() => (mode = m.id)}
				aria-pressed={mode === m.id}
				aria-label={m.label}
				class="flex h-10 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-[10px] font-semibold transition-all duration-150 {mode === m.id
					? MODE_ACTIVE_CLASS[m.id]
					: 'text-gray-300 hover:bg-gray-700/70'}"
			>
				<Icon class="h-4 w-4" />
				<span>{m.label}</span>
			</button>
			{#if i < MODE_DEFS.length - 1}
				<div class="mx-0.5 h-5 w-px shrink-0 bg-gray-600/60" aria-hidden="true"></div>
			{/if}
		{/each}
	</div>
{/snippet}

{#snippet triggerIcon()}
	{@const Icon = modeIcon(mode)}
	<Icon class="h-5 w-5" />
{/snippet}

{#if settingsExpanded}
	<!-- Backdrop -->
	<button
		type="button"
		class="fixed inset-0 z-40 cursor-default bg-black/60 backdrop-blur-[2px]"
		onclick={() => (settingsExpanded = false)}
		aria-label="Close settings"
		in:fade={{ duration: 150 }}
		out:fade={{ duration: 120 }}
	></button>
{/if}

<div class="fixed right-4 top-4 z-50 flex flex-col items-end">
	<!-- Trigger button -->
	<button
		onclick={toggleMenu}
		aria-expanded={menuOpen}
		aria-label="Settings menu"
		class="flex h-11 w-11 items-center justify-center rounded-full bg-gray-800/80 text-white shadow-lg backdrop-blur-md transition-all hover:bg-gray-700/90 hover:scale-105 focus:outline-none focus:ring-2 focus:ring-white/20"
	>
		{@render triggerIcon()}
	</button>

	<!-- Compact panel: pill + View More Settings -->
	{#if menuOpen && !settingsExpanded}
		<div
			class="mt-2 w-[min(88vw,340px)] rounded-2xl bg-gray-900/95 p-3 shadow-2xl backdrop-blur-xl"
			in:fly={{ y: -10, duration: 180, easing: cubicOut }}
			out:fade={{ duration: 120 }}
		>
			{@render modePill()}

			<button
				onclick={() => (settingsExpanded = true)}
				class="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 py-2.5 text-sm font-semibold text-white shadow-lg transition-all hover:from-blue-500 hover:to-indigo-500"
			>
				<ChevronDown class="h-4 w-4" />
				View More Settings
			</button>
		</div>
	{/if}
</div>

{#if settingsExpanded}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
		in:fly={{ y: 24, duration: 200, easing: cubicOut }}
		out:fade={{ duration: 130 }}
		role="dialog"
		aria-modal="true"
		aria-label="Simulation settings"
	>
		<div
			class="max-h-[min(92vh,780px)] w-[min(94vw,470px)] overflow-y-auto rounded-2xl bg-gray-900/95 p-4 shadow-2xl backdrop-blur-xl"
			style="scrollbar-width: thin; scrollbar-color: #4b5563 transparent;"
		>
			<!-- Header -->
			<div class="mb-3 flex items-center justify-between">
				<h2 class="text-lg font-bold text-white">Simulation Settings</h2>
				<button
					onclick={() => (settingsExpanded = false)}
					class="rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-800 hover:text-white"
					aria-label="Collapse settings"
				>
					<ChevronUp class="h-5 w-5" />
				</button>
			</div>

			<!-- Mode selector -->
			<div class="mb-4">
				{@render modePill()}
			</div>

			<!-- Fluid Color Presets -->
			<div class="mb-5">
				<p class="mb-2 text-xs font-medium uppercase tracking-wider text-gray-400">Fluid Color</p>
				<div class="grid grid-cols-4 gap-2" role="group" aria-label="Fluid color presets">
					<button onclick={() => presetColor(0.09, 0.4, 1.0)} aria-label="Blue" class="h-9 rounded-lg bg-blue-600 transition-transform hover:scale-105"></button>
					<button onclick={() => presetColor(0.0, 0.7, 0.8)} aria-label="Cyan" class="h-9 rounded-lg bg-cyan-500 transition-transform hover:scale-105"></button>
					<button onclick={() => presetColor(1.0, 0.4, 0.1)} aria-label="Orange" class="h-9 rounded-lg bg-orange-500 transition-transform hover:scale-105"></button>
					<button onclick={() => presetColor(0.5, 0.2, 0.9)} aria-label="Purple" class="h-9 rounded-lg bg-purple-600 transition-transform hover:scale-105"></button>
					<button onclick={() => presetColor(0.1, 0.6, 0.4)} aria-label="Emerald" class="h-9 rounded-lg bg-emerald-500 transition-transform hover:scale-105"></button>
					<button onclick={() => presetColor(0.9, 0.5, 0.6)} aria-label="Pink" class="h-9 rounded-lg bg-pink-500 transition-transform hover:scale-105"></button>
					<button onclick={() => presetColor(0.3, 0.7, 0.9)} aria-label="Sky" class="h-9 rounded-lg bg-sky-500 transition-transform hover:scale-105"></button>
					<button onclick={() => presetColor(0.9, 0.7, 0.2)} aria-label="Yellow" class="h-9 rounded-lg bg-yellow-500 transition-transform hover:scale-105"></button>
				</div>
			</div>

			<!-- Sliders -->
			<div class="space-y-4">
				<div>
					<div class="mb-1 flex justify-between">
						<label for="slider-resolution" class="text-xs font-medium text-gray-300">Resolution</label>
						<span class="text-xs text-gray-400">{resolution}</span>
					</div>
					<input id="slider-resolution" type="range" min="20" max="120" step="1" bind:value={resolution} class="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-gray-700 accent-blue-500" />
				</div>

				<div>
					<div class="mb-1 flex justify-between">
						<label for="slider-gravity-strength" class="text-xs font-medium text-gray-300">Gravity Strength</label>
						<span class="text-xs text-gray-400">{gravityStrength.toFixed(1)}</span>
					</div>
					<input id="slider-gravity-strength" type="range" min="0" max="20" step="0.1" bind:value={gravityStrength} class="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-gray-700 accent-blue-500" />
				</div>


				<div>
					<div class="mb-1 flex justify-between">
						<label for="slider-viscosity" class="text-xs font-medium text-gray-300">Viscosity</label>
						<span class="text-xs text-gray-400">{viscosity.toFixed(2)}</span>
					</div>
					<input id="slider-viscosity" type="range" min="0" max="1" step="0.01" bind:value={viscosity} class="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-gray-700 accent-blue-500" />
				</div>

				<div>
					<div class="mb-1 flex justify-between">
						<label for="slider-particle-size" class="text-xs font-medium text-gray-300">Particle Size</label>
						<span class="text-xs text-gray-400">×{particleSize.toFixed(2)}</span>
					</div>
					<input id="slider-particle-size" type="range" min="0.4" max="1.5" step="0.05" bind:value={particleSize} class="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-gray-700 accent-blue-500" />
				</div>

				<div>
					<div class="mb-1 flex justify-between">
						<label for="slider-color-diffusion" class="text-xs font-medium text-gray-300">Color Diffusion</label>
						<span class="text-xs text-gray-400">{colorDiffusionCoeff.toExponential(1)}</span>
					</div>
					<input id="slider-color-diffusion" type="range" min="0.0001" max="0.003" step="0.0001" bind:value={colorDiffusionCoeff} class="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-gray-700 accent-blue-500" />
				</div>

				<div>
					<div class="mb-1 flex justify-between">
						<label for="slider-foam-rate" class="text-xs font-medium text-gray-300">Foam Return Rate</label>
						<span class="text-xs text-gray-400">{foamReturnRate.toFixed(2)}</span>
					</div>
					<input id="slider-foam-rate" type="range" min="0" max="1" step="0.01" bind:value={foamReturnRate} class="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-gray-700 accent-blue-500" />
				</div>

				<div>
					<div class="mb-1 flex justify-between">
						<label for="slider-over-relaxation" class="text-xs font-medium text-gray-300">Over-Relaxation</label>
						<span class="text-xs text-gray-400">{overRelaxation.toFixed(2)}</span>
					</div>
					<input id="slider-over-relaxation" type="range" min="1" max="1.95" step="0.01" bind:value={overRelaxation} class="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-gray-700 accent-blue-500" />
				</div>
			</div>

			<!-- Toggles -->
			<div class="mt-5 space-y-3">
				<div class="flex items-center justify-between">
					<span class="text-sm text-gray-300">Show Particles</span>
					<button
						onclick={() => (showParticles = !showParticles)}
						class="relative h-6 w-11 rounded-full transition-colors"
						class:bg-blue-600={showParticles}
						class:bg-gray-700={!showParticles}
						aria-pressed={showParticles}
						aria-label="Toggle particles"
					>
						<div
							class="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform"
							class:translate-x-5={showParticles}
							class:translate-x-0={!showParticles}
						></div>
					</button>
				</div>

				<div class="flex items-center justify-between">
					<span class="text-sm text-gray-300">Show Grid</span>
					<button
						onclick={() => (showGrid = !showGrid)}
						class="relative h-6 w-11 rounded-full transition-colors"
						class:bg-blue-600={showGrid}
						class:bg-gray-700={!showGrid}
						aria-pressed={showGrid}
						aria-label="Toggle grid"
					>
						<div
							class="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform"
							class:translate-x-5={showGrid}
							class:translate-x-0={!showGrid}
						></div>
					</button>
				</div>
			</div>

			<!-- Reset button -->
			<button
				onclick={resetSettings}
				class="mt-6 w-full rounded-xl bg-gray-800 py-2.5 text-sm font-medium text-gray-300 transition-colors hover:bg-gray-700"
			>
				Reset to Defaults
			</button>

			<!-- Footer -->
			<a
				href="https://github.com/lsanwick/mobile-fluid-sim"
				target="_blank"
				rel="noopener noreferrer"
				class="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-gray-700 py-2.5 text-xs font-medium text-gray-300 transition-colors hover:border-gray-500 hover:text-white"
			>
				<Github class="h-4 w-4" />
				GitHub Repository
			</a>
		</div>
	</div>
{/if}

<style>
	input[type='range']::-webkit-slider-thumb {
		-webkit-appearance: none;
		appearance: none;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: #3b82f6;
		cursor: pointer;
		box-shadow: 0 0 6px rgba(59, 130, 246, 0.5);
	}

	input[type='range']::-moz-range-thumb {
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: #3b82f6;
		cursor: pointer;
		border: none;
		box-shadow: 0 0 6px rgba(59, 130, 246, 0.5);
	}

	input[type='range']::-webkit-slider-runnable-track {
		height: 6px;
		border-radius: 999px;
		background: #374151;
	}

	input[type='range']::-moz-range-track {
		height: 6px;
		border-radius: 999px;
		background: #374151;
	}
</style>
