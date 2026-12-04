<script lang="ts">
	import Loader2 from '@lucide/svelte/icons/loader-2';
	import Smartphone from '@lucide/svelte/icons/smartphone';

	import { onMount, onDestroy } from 'svelte';

	import { browser } from '$app/environment';
	import FluidSimulation from '$lib/FluidSimulation.svelte';
	import OverflowMenu from '$lib/OverflowMenu.svelte';
	import PopupInfo from '$lib/PopupInfo.svelte';
	import type { InteractionMode } from '$lib/types';

	const MAX_GRAVITY = 9.81;

	type AppState =
		| 'loading'
		| 'needs-permission'
		| 'ready'
		| 'denied'
		| 'no-motion'
		| 'not-supported';

	const fluidTypes = [
		{
			fluidColor: { r: 0.09, g: 0.4, b: 1.0 },
			foamColor: { r: 0.75, g: 0.9, b: 1.0 },
			colorDiffusionCoeff: 0.0008,
			foamReturnRate: 0.5
		},
		{
			fluidColor: { r: 0.0, g: 0.7, b: 0.8 },
			foamColor: { r: 0.6, g: 0.95, b: 0.9 },
			colorDiffusionCoeff: 0.0012,
			foamReturnRate: 0.6
		},
		{
			fluidColor: { r: 1.0, g: 0.4, b: 0.1 },
			foamColor: { r: 1.0, g: 0.8, b: 0.6 },
			colorDiffusionCoeff: 0.0004,
			foamReturnRate: 0.3
		},
		{
			fluidColor: { r: 0.5, g: 0.2, b: 0.9 },
			foamColor: { r: 0.8, g: 0.7, b: 1.0 },
			colorDiffusionCoeff: 0.001,
			foamReturnRate: 0.7
		},
		{
			fluidColor: { r: 0.1, g: 0.6, b: 0.4 },
			foamColor: { r: 0.7, g: 0.95, b: 0.8 },
			colorDiffusionCoeff: 0.0015,
			foamReturnRate: 0.4
		},
		{
			fluidColor: { r: 0.9, g: 0.5, b: 0.6 },
			foamColor: { r: 1.0, g: 0.85, b: 0.9 },
			colorDiffusionCoeff: 0.0006,
			foamReturnRate: 0.8
		},
		{
			fluidColor: { r: 0.3, g: 0.7, b: 0.9 },
			foamColor: { r: 0.9, g: 0.95, b: 1.0 },
			colorDiffusionCoeff: 0.0009,
			foamReturnRate: 0.5
		},
		{
			fluidColor: { r: 0.9, g: 0.7, b: 0.2 },
			foamColor: { r: 1.0, g: 0.9, b: 0.7 },
			colorDiffusionCoeff: 0.0005,
			foamReturnRate: 0.2
		}
	];

	let currentFluidIndex = $state(0);

	let gravity = $state({ x: 0, y: -MAX_GRAVITY });
	let gravityStrength = $state(MAX_GRAVITY);
	// Last known device tilt (degrees); gravity is derived from this + strength
	let tilt = $state({ beta: 0, gamma: 0 });
	let fluidColor = $state({ ...fluidTypes[0].fluidColor });
	let foamColor = $state({ ...fluidTypes[0].foamColor });
	let resolution = $state(70);
	let colorDiffusionCoeff = $state(fluidTypes[0].colorDiffusionCoeff);
	let foamReturnRate = $state(fluidTypes[0].foamReturnRate);
	let viscosity = $state(0);
	let overRelaxation = $state(1.7);
	let showParticles = $state(true);
	let showGrid = $state(false);
	let particleSize = $state(1.0);
	let mode = $state<InteractionMode>('add');

	let appState: AppState = $state('loading');

	// Shake detection
	let lastShakeTime = 0;
	let lastAcceleration = { x: 0, y: 0, z: 0 };
	const shakeThreshold = 15;
	const shakeTimeThreshold = 600;

	// Color animation (manual rAF lerp, ~500ms)
	const COLOR_ANIM_MS = 500;
	let colorAnimId: number | undefined;

	const requestPermission = async () => {
		if (!browser) return;

		if (
			'DeviceOrientationEvent' in window &&
			typeof (DeviceOrientationEvent as any).requestPermission === 'function'
		) {
			try {
				// Start both requests synchronously within the tap: awaiting the first
				// can consume the user activation and make iOS reject the second.
				const orientationPromise = (DeviceOrientationEvent as any).requestPermission();
				const motionPromise =
					'DeviceMotionEvent' in window &&
					typeof (DeviceMotionEvent as any).requestPermission === 'function'
						? (DeviceMotionEvent as any).requestPermission()
						: Promise.resolve('granted');
				const [orientationResponse, motionResponse] = await Promise.all([
					orientationPromise,
					motionPromise
				]);

				if (orientationResponse === 'granted' && motionResponse === 'granted') {
					startListening();
					appState = 'ready';
				} else {
					appState = 'denied';
				}
			} catch (error) {
				console.error('Error requesting device motion/orientation permission:', error);
				appState = 'denied';
			}
		} else if ('DeviceOrientationEvent' in window) {
			startListening();
			appState = 'ready';
		} else {
			appState = 'not-supported';
		}
	};

	const startListening = () => {
		if (!browser) return;
		window.addEventListener('deviceorientation', onOrientationChange);
		window.addEventListener('devicemotion', onDeviceMotion);
	};

	const onDeviceMotion = (event: DeviceMotionEvent) => {
		if (!event.accelerationIncludingGravity) return;

		const acceleration = event.accelerationIncludingGravity;
		const x = acceleration.x || 0;
		const y = acceleration.y || 0;
		const z = acceleration.z || 0;

		const deltaX = Math.abs(x - lastAcceleration.x);
		const deltaY = Math.abs(y - lastAcceleration.y);
		const deltaZ = Math.abs(z - lastAcceleration.z);

		const totalDelta = deltaX + deltaY + deltaZ;
		const currentTime = Date.now();

		if (totalDelta > shakeThreshold && currentTime - lastShakeTime > shakeTimeThreshold) {
			onShake();
			lastShakeTime = currentTime;
		}

		lastAcceleration = { x, y, z };
	};

	const onOrientationChange = (event: DeviceOrientationEvent) => {
		if (event.beta !== null && event.gamma !== null) {
			tilt = { beta: event.beta, gamma: event.gamma };
		}
	};

	// Gravity is derived exclusively from the tilt sensors plus the strength setting
	$effect(() => {
		const betaRad = tilt.beta * (Math.PI / 180);
		const gammaRad = tilt.gamma * (Math.PI / 180);

		const gx = Math.sin(gammaRad) * Math.cos(betaRad);
		const gy = -Math.sin(betaRad);

		gravity.x = gravityStrength * Math.max(-1, Math.min(1, gx));
		gravity.y = gravityStrength * Math.max(-1, Math.min(1, gy));
	});

	onMount(() => {
		if (!browser) return;

		if (!('DeviceOrientationEvent' in window)) {
			tilt = { beta: 0, gamma: 0 };
			appState = 'not-supported';
			return;
		}

		// iOS 13+ only delivers motion events after requestPermission() is called
		// from a user gesture, so show the "Enable Motion Sensors" button there.
		if (typeof (DeviceOrientationEvent as any).requestPermission === 'function') {
			appState = 'needs-permission';
			return;
		}

		appState = 'ready';
		startListening();
	});

	onDestroy(() => {
		if (browser && window) {
			window.removeEventListener('deviceorientation', onOrientationChange);
			window.removeEventListener('devicemotion', onDeviceMotion);
		}
		if (colorAnimId) cancelAnimationFrame(colorAnimId);
	});

	const onShake = () => {
		currentFluidIndex = (currentFluidIndex + 1) % fluidTypes.length;
		const newFluid = fluidTypes[currentFluidIndex];

		const startFluid = { ...fluidColor };
		const startFoam = { ...foamColor };
		const startTime = performance.now();

		if (colorAnimId) cancelAnimationFrame(colorAnimId);

		const step = (now: number) => {
			const t = Math.min(1, (now - startTime) / COLOR_ANIM_MS);
			const eased = 1 - Math.pow(1 - t, 3); // cubicOut
			fluidColor = {
				r: startFluid.r + (newFluid.fluidColor.r - startFluid.r) * eased,
				g: startFluid.g + (newFluid.fluidColor.g - startFluid.g) * eased,
				b: startFluid.b + (newFluid.fluidColor.b - startFluid.b) * eased
			};
			foamColor = {
				r: startFoam.r + (newFluid.foamColor.r - startFoam.r) * eased,
				g: startFoam.g + (newFluid.foamColor.g - startFoam.g) * eased,
				b: startFoam.b + (newFluid.foamColor.b - startFoam.b) * eased
			};
			if (t < 1) {
				colorAnimId = requestAnimationFrame(step);
			} else {
				colorAnimId = undefined;
			}
		};
		colorAnimId = requestAnimationFrame(step);

		// Update the other properties immediately
		colorDiffusionCoeff = newFluid.colorDiffusionCoeff;
		foamReturnRate = newFluid.foamReturnRate;
	};
</script>

<div
	class="relative flex h-screen flex-col items-center justify-center bg-gradient-to-b from-gray-900 via-gray-800 to-gray-950"
>
	<OverflowMenu
		bind:gravityStrength
		bind:resolution
		bind:fluidColor
		bind:foamColor
		bind:colorDiffusionCoeff
		bind:foamReturnRate
		bind:viscosity
		bind:overRelaxation
		bind:showParticles
		bind:showGrid
		bind:particleSize
		bind:mode
	/>
	{#if appState === 'loading'}
		<div class="text-center">
			<Loader2 class="mx-auto mb-4 h-12 w-12 animate-spin text-blue-400" />
			<h1 class="mb-2 text-2xl font-bold text-white">Fluid Simulation</h1>
			<p class="text-gray-300">Initializing...</p>
		</div>
	{:else if appState === 'needs-permission'}
		<div class="text-center">
			<Smartphone class="mx-auto mb-6 h-16 w-16 text-blue-400" />
			<h1 class="mb-4 text-2xl font-bold text-white">Motion Sensors Required</h1>
			<p class="mb-6 max-w-sm text-gray-300">
				This fluid simulation responds to your device's tilt and orientation. It also detects shake
				gestures to change fluid colors! Please grant permission to access motion sensors for the
				best experience.
			</p>
			<button
				onclick={requestPermission}
				class="rounded-lg bg-blue-500 px-8 py-3 font-semibold text-white shadow-lg transition-colors hover:bg-blue-600 focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 focus:ring-offset-gray-900 focus:outline-none"
			>
				Enable Motion Sensors
			</button>
		</div>
	{:else if appState === 'denied'}
		<div class="text-center">
			<div class="mb-6 text-6xl">🚫</div>
			<h2 class="mb-4 text-xl font-semibold text-white">Permission Denied</h2>
			<p class="max-w-sm text-center text-gray-300">
				Motion sensor access was denied. You can still use the simulation, but it won't respond to
				device tilt. To enable this feature, please allow motion access in your browser settings.
			</p>
			<button
				onclick={requestPermission}
				class="mt-4 rounded-lg bg-gray-600 px-6 py-2 text-white transition-colors hover:bg-gray-500"
			>
				Try Again
			</button>
			<button
				onclick={() => (appState = 'no-motion')}
				class="mt-4 ml-2 rounded-lg bg-blue-500 px-6 py-2 font-semibold text-white transition-colors hover:bg-blue-600"
			>
				Continue Without Tilt
			</button>
		</div>
	{:else}
		<FluidSimulation
			gravity={gravity}
			{resolution}
			{fluidColor}
			{foamColor}
			{colorDiffusionCoeff}
			{foamReturnRate}
			{viscosity}
			{overRelaxation}
			{showParticles}
			{showGrid}
			{particleSize}
			{mode}
		/>

		{#if appState === 'ready'}
			<PopupInfo {mode} />
		{/if}
	{/if}
</div>
