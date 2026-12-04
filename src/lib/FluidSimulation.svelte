<script lang="ts">
	import { onMount } from 'svelte';

	import {
		setupFluidScene,
		FluidRenderer,
		FluidRendererWebGPU,
		WebGPUSimulation,
		type RenderConfig
	} from '$lib/fluid';
	import type { FlipFluid } from '$lib/fluid';
	import type { InteractionMode } from '$lib/types';

	let {
		gravity = { x: 0, y: -9.81 },
		resolution = 70,
		fluidColor = { r: 0.09, g: 0.4, b: 1.0 },
		foamColor = { r: 0.75, g: 0.9, b: 1.0 },
		colorDiffusionCoeff = 0.0008,
		foamReturnRate = 0.5,
		viscosity = 0,
		overRelaxation = 1.7,
		showParticles = true,
		showGrid = false,
		particleSize = 1.0,
		mode = 'add'
	}: {
		gravity?: { x: number; y: number };
		resolution?: number;
		fluidColor?: { r: number; g: number; b: number };
		foamColor?: { r: number; g: number; b: number };
		colorDiffusionCoeff?: number;
		foamReturnRate?: number;
		viscosity?: number;
		overRelaxation?: number;
		showParticles?: boolean;
		showGrid?: boolean;
		particleSize?: number;
		mode?: InteractionMode;
	} = $props();

	let canvas: HTMLCanvasElement;
	let fluid: FlipFluid | null = null;

	// WebGL pipeline (CPU simulation + WebGL render)
	let webglRenderer: FluidRenderer | null = null;

	// WebGPU pipeline (GPU simulation + WebGPU render)
	let gpuDevice: GPUDevice | null = null;
	let gpuSimulation: WebGPUSimulation | null = null;
	let gpuRenderer: FluidRendererWebGPU | null = null;
	let gpuInitialized = $state(false);

	// Animation
	let animationId: number | undefined;

	let simHeight = 3.0;
	let simWidth = 4.0;

	const dt = 1.0 / 120.0;
	const flipRatio = 0.95;
	const numPressureIters = 60;
	const numParticleIters = 3;
	const compensateDrift = true;
	const separateParticles = true;

	// The viscosity knob [0..1] is converted to a per-step velocity retention
	// factor. exp(-rate * v * dt) is <= 1 for any v >= 0 (the knob can never
	// inject energy the way a raw damping multiplier > 1 does), scales with the
	// timestep so it behaves identically in simulated time, and maps 0 -> water
	// and 1 -> a thick, slow-flowing fluid (terminal velocity ~ g / rate).
	const VISCOSITY_RATE = 6;
	function viscosityDamping(): number {
		return Math.exp(-viscosity * VISCOSITY_RATE * dt);
	}

	// The pressure solver's over-relaxation factor is only stable below 2
	// (SOR theory); at >= 2.2 velocities blow up to NaN within a fraction of a
	// second. Clamp defensively so no out-of-range value can wreck the sim.
	const MAX_OVER_RELAXATION = 1.95;
	function safeOverRelaxation(): number {
		return Math.min(Math.max(overRelaxation, 1), MAX_OVER_RELAXATION);
	}

	// Particle count controls
	const relWaterWidth = 0.6;
	const relWaterHeight = 0.8;

	// Interaction state
	let pointerDown = false;
	let holdPosition = { x: 0, y: 0 };
	let holdTimer: ReturnType<typeof setTimeout> | null = null;
	let holdInterval: ReturnType<typeof setInterval> | null = null;

	// FPS tracking
	let frameCount = 0;
	let lastFpsUpdate = 0;
	let fps = $state(0);
	let fpsSmooth = $state(0);

	const TAP_RADIUS = 0.15;
	const HOLD_THRESHOLD = 300;
	const HOLD_INTERVAL = 30;
	const PUSH_RADIUS = 0.55;
	const PUSH_STRENGTH = 0.14;
	const GRAB_RADIUS = 0.5;
	const GRAB_STRENGTH = 0.12;

	// WebGPU availability check
	let webgpuAvailable = $state(false);

	$effect(() => {
		if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
			webgpuAvailable = true;
		}
	});

	function resizeCanvas() {
		if (!canvas) return;

		const rect = canvas.getBoundingClientRect();
		const devicePixelRatio = window.devicePixelRatio || 1;

		canvas.width = rect.width * devicePixelRatio;
		canvas.height = rect.height * devicePixelRatio;

		// Update simulation dimensions to maintain aspect ratio
		const cScale = canvas.height / simHeight;
		simWidth = canvas.width / cScale;

		if (webglRenderer) {
			webglRenderer.resize(canvas.width, canvas.height);
		}
		if (gpuRenderer) {
			gpuRenderer.resize(canvas.width, canvas.height);
		}
	}

	function initWebGL() {
		// A canvas that already handed out a 'webgpu' context can't provide 'webgl',
		// so swap in a fresh one if the WebGPU attempt got that far.
		if (canvas.getContext('webgl') === null) {
			const fresh = canvas.cloneNode() as HTMLCanvasElement;
			canvas.replaceWith(fresh);
			canvas = fresh;
			resizeCanvas();
		}
		webglRenderer = new FluidRenderer(canvas);
		gpuInitialized = false;
	}

	async function initWebGPU() {
		if (!canvas || !webgpuAvailable) return false;

		try {
			if (!gpuDevice) {
				const adapter = await navigator.gpu.requestAdapter();
				if (!adapter) {
					console.warn('WebGPU: No adapter found');
					return false;
				}
				gpuDevice = await adapter.requestDevice();
				gpuDevice.lost.then((info) => console.warn('WebGPU device lost:', info.message));
				gpuDevice.addEventListener('uncapturederror', (e: Event) =>
					console.error('WebGPU error:', (e as GPUUncapturedErrorEvent).error.message)
				);
			}

			// Catch shader/pipeline validation failures so we can fall back to WebGL
			gpuDevice.pushErrorScope('validation');
			gpuRenderer = new FluidRendererWebGPU(canvas, gpuDevice);
			gpuSimulation = new WebGPUSimulation(gpuDevice);
			gpuSimulation.initialize(fluid!);
			const error = await gpuDevice.popErrorScope();
			if (error) throw new Error(error.message);

			gpuInitialized = true;
			console.log('WebGPU pipeline initialized');
			return true;
		} catch (err) {
			console.warn('WebGPU initialization failed, falling back to WebGL:', err);
			gpuRenderer?.destroy();
			gpuRenderer = null;
			gpuSimulation?.destroy();
			gpuSimulation = null;
			// A device that failed validation can't be trusted; drop it so the
			// next attempt requests a fresh one.
			gpuDevice?.destroy();
			gpuDevice = null;
			return false;
		}
	}

	function applyCurrentProps() {
		if (!fluid) return;
		fluid.setFluidColor(fluidColor);
		fluid.setFoamColor(foamColor);
		fluid.setColorDiffusionCoeff(colorDiffusionCoeff);
		fluid.setFoamReturnRate(foamReturnRate);
	}

	async function initialize(isReinit: boolean) {
		if (isReinit) {
			// Free GPU resources from the previous fluid instance
			gpuRenderer?.destroy();
			gpuRenderer = null;
			gpuSimulation?.destroy();
			gpuSimulation = null;
			gpuInitialized = false;
		}

		resizeCanvas();

		// Initialize fluid simulation. The particleSize multiplier is applied
		// here so the radius (and the particle grid the GPU buckets are sized
		// from) is final before any GPU resources are allocated.
		fluid = setupFluidScene(
			simWidth,
			simHeight,
			resolution,
			relWaterWidth,
			relWaterHeight,
			fluidColor,
			foamColor,
			colorDiffusionCoeff,
			foamReturnRate,
			particleSize
		);

		// Try WebGPU first, fall back to WebGL
		const success = await initWebGPU();
		if (!success) {
			initWebGL();
			console.log('Running with WebGL fallback');
		}

		applyCurrentProps();
	}

	function simulateCPU() {
		if (!fluid) return;

		fluid.simulate(
			dt,
			gravity.x,
			gravity.y,
			flipRatio,
			numPressureIters,
			numParticleIters,
			safeOverRelaxation(),
			compensateDrift,
			separateParticles,
			viscosityDamping()
		);
	}

	function simulateGPU() {
		if (!fluid || !gpuSimulation) return;

		gpuSimulation.simulate(
			fluid,
			dt,
			gravity.x,
			gravity.y,
			flipRatio,
			numPressureIters,
			numParticleIters,
			safeOverRelaxation(),
			compensateDrift,
			separateParticles,
			viscosityDamping(),
			showGrid
		);
	}

	function screenToSim(screenX: number, screenY: number): { x: number; y: number } {
		if (!canvas) return { x: 0, y: 0 };
		const rect = canvas.getBoundingClientRect();
		const scaleX = simWidth / rect.width;
		const scaleY = simHeight / rect.height;
		return {
			x: (screenX - rect.left) * scaleX,
			y: simHeight - (screenY - rect.top) * scaleY
		};
	}

	// Particle edits happen on the CPU copy (kept fresh by the GPU readback)
	// and are then pushed to the GPU when that pipeline is active.
	function addParticles(x: number, y: number, radius: number) {
		if (!fluid) return;
		const before = fluid.numParticles;
		fluid.addParticlesAt(x, y, radius);
		if (gpuSimulation && fluid.numParticles !== before) {
			gpuSimulation.syncParticles(fluid, before);
		}
	}

	function removeParticles(x: number, y: number, radius: number) {
		if (!fluid) return;
		const removed = fluid.removeParticlesNear(x, y, radius);
		if (gpuSimulation && removed > 0) {
			gpuSimulation.syncParticles(fluid, 0);
		}
	}

	function applyAddOrRemove(adding: boolean) {
		if (!fluid) return;
		if (adding) {
			addParticles(holdPosition.x, holdPosition.y, TAP_RADIUS * 0.6);
		} else {
			removeParticles(holdPosition.x, holdPosition.y, TAP_RADIUS * 0.7);
		}
	}

	function applyPush() {
		if (!fluid) return;
		fluid.pushAt(holdPosition.x, holdPosition.y, PUSH_RADIUS, PUSH_STRENGTH);
		gpuSimulation?.syncParticles(fluid, 0);
	}

	function applyGrab() {
		if (!fluid) return;
		fluid.grabAt(holdPosition.x, holdPosition.y, GRAB_RADIUS, GRAB_STRENGTH);
		gpuSimulation?.syncParticles(fluid, 0);
	}

	function stopHoldAction() {
		if (holdInterval) {
			clearInterval(holdInterval);
			holdInterval = null;
		}
	}

	function clearHoldTimer() {
		if (holdTimer) {
			clearTimeout(holdTimer);
			holdTimer = null;
		}
	}

	function handlePointerDown(e: PointerEvent) {
		if (!fluid) return;
		e.preventDefault();
		try {
			canvas.setPointerCapture(e.pointerId);
		} catch {
			// Pointer capture is a progressive enhancement; ignore failures.
		}

		const simPos = screenToSim(e.clientX, e.clientY);
		holdPosition = { x: simPos.x, y: simPos.y };
		pointerDown = true;

		if (mode === 'add' || mode === 'remove') {
			const adding = mode === 'add';
			// Immediate feedback on tap
			applyAddOrRemove(adding);
			holdTimer = setTimeout(() => {
				holdInterval = setInterval(() => applyAddOrRemove(adding), HOLD_INTERVAL);
			}, HOLD_THRESHOLD);
		}
	}

	function handlePointerMove(e: PointerEvent) {
		if (!fluid || !pointerDown) return;
		const simPos = screenToSim(e.clientX, e.clientY);
		holdPosition = { x: simPos.x, y: simPos.y };
	}

	function handlePointerUp(e: PointerEvent) {
		if (!fluid) return;
		e.preventDefault();
		pointerDown = false;
		try {
			canvas.releasePointerCapture(e.pointerId);
		} catch {
			// Ignore if the capture was never set.
		}
		stopHoldAction();
		clearHoldTimer();
	}

	function renderCPU() {
		if (!fluid || !webglRenderer) return;

		const config: RenderConfig = {
			showParticles,
			showGrid,
			simWidth,
			simHeight
		};

		webglRenderer.render(fluid, config);
	}

	function renderGPU() {
		if (!fluid || !gpuRenderer || !gpuSimulation) return;

		const config: RenderConfig = {
			showParticles,
			showGrid,
			simWidth,
			simHeight
		};

		gpuRenderer.setSimulationBuffers({
			particlePosBuffer: gpuSimulation.particlePosBuffer,
			particleColorBuffer: gpuSimulation.particleColorBuffer,
			cellColorBuffer: gpuSimulation.gridBuffer,
			cellColorOffset: gpuSimulation.cellColorOffset,
			fNumX: gpuSimulation.fNumX,
			fNumY: gpuSimulation.fNumY,
			fNumCells: gpuSimulation.fNumCells,
			h: gpuSimulation.h,
			numParticles: gpuSimulation.numParticles
		});

		gpuRenderer.render(fluid, config);
	}

	function update() {
		const now = performance.now();
		frameCount++;

		if (lastFpsUpdate === 0) {
			lastFpsUpdate = now;
		} else {
			const elapsed = now - lastFpsUpdate;
			if (elapsed >= 500) {
				fps = Math.round((frameCount * 1000) / elapsed);
				fpsSmooth = Math.round(fpsSmooth * 0.7 + fps * 0.3);
				frameCount = 0;
				lastFpsUpdate = now;
			}
		}

		try {
			if (pointerDown && fluid) {
				if (mode === 'push') {
					applyPush();
				} else if (mode === 'grab') {
					applyGrab();
				}
			}

			if (gpuInitialized) {
				simulateGPU();
				renderGPU();
			} else {
				simulateCPU();
				renderCPU();
			}
		} catch (err) {
			console.error('update error:', err);
		}
		animationId = requestAnimationFrame(update);
	}

	let didInit = false;
	let reinitDebounce: ReturnType<typeof setTimeout> | undefined;

	function cleanup() {
		didInit = false;
		window.removeEventListener('resize', handleResize);
		if (canvas) {
			canvas.removeEventListener('pointerdown', handlePointerDown);
			canvas.removeEventListener('pointermove', handlePointerMove);
			canvas.removeEventListener('pointerup', handlePointerUp);
			canvas.removeEventListener('pointercancel', handlePointerUp);
		}
		if (animationId) {
			cancelAnimationFrame(animationId);
			animationId = undefined;
		}
		stopHoldAction();
		clearHoldTimer();
		pointerDown = false;

		destroyGpu();
		webglRenderer = null;
		fluid = null;
	}

	function destroyGpu() {
		gpuRenderer?.destroy();
		gpuRenderer = null;
		gpuSimulation?.destroy();
		gpuSimulation = null;
		gpuDevice?.destroy();
		gpuDevice = null;
		gpuInitialized = false;
	}

	function handleResize() {
		resizeCanvas();
	}

	// Rebuild the simulation (debounced) when resolution or particle size changes;
	// GPU buffers are sized from the final grid, so a reinit is required.
	$effect(() => {
		void resolution;
		void particleSize;
		if (!didInit) return;
		clearTimeout(reinitDebounce);
		reinitDebounce = setTimeout(() => {
			if (didInit) {
				void initialize(true);
			}
		}, 400);
		return () => clearTimeout(reinitDebounce);
	});

	// Watch for color changes and update fluid
	$effect(() => {
		if (fluid) {
			fluid.setFluidColor(fluidColor);
			gpuSimulation?.syncColors(fluid);
		}
	});

	$effect(() => {
		if (fluid) {
			fluid.setFoamColor(foamColor);
		}
	});

	$effect(() => {
		if (fluid) {
			fluid.setColorDiffusionCoeff(colorDiffusionCoeff);
		}
	});

	$effect(() => {
		if (fluid) {
			fluid.setFoamReturnRate(foamReturnRate);
		}
	});

	// Start the animation loop & listeners once mounted
	onMount(() => {
		let mounted = true;

		void (async () => {
			await initialize(false);
			if (!mounted) {
				cleanup();
				return;
			}

			didInit = true;

			window.addEventListener('resize', handleResize);
			canvas.addEventListener('pointerdown', handlePointerDown, { passive: false });
			canvas.addEventListener('pointermove', handlePointerMove);
			canvas.addEventListener('pointerup', handlePointerUp, { passive: false });
			canvas.addEventListener('pointercancel', handlePointerUp, { passive: false });

			update();
		})();

		return () => {
			mounted = false;
			cleanup();
		};
	});
</script>

<div class="relative h-full w-full">
	<!-- FPS Counter - Top Left -->
	<div class="pointer-events-none absolute left-2 top-2 z-30">
		<div class="rounded-md bg-black/70 px-2 py-1 text-xs font-mono font-medium text-green-400 backdrop-blur-sm">
			{fpsSmooth} FPS
		</div>
	</div>

	<canvas bind:this={canvas} class="absolute inset-0 z-10 h-full w-full" style="touch-action: none;"></canvas>
</div>
