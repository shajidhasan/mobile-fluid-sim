/**
 * Headless knob audit: sweeps every user-facing simulation setting across its
 * UI range and classifies the resulting behavior (stable / exploded / frozen /
 * jittery). Uses the CPU pipeline (FlipFluid) which mirrors the GPU one.
 *
 * Usage: node scripts/knob-audit.ts [onlyKnob]
 */

import { setupFluidScene } from '../src/lib/fluid/FluidScene';
import type { FlipFluid } from '../src/lib/fluid/FlipFluid';

const SIM_WIDTH = 4.0;
const SIM_HEIGHT = 3.0;

// Fixed pipeline constants from FluidSimulation.svelte
const DT = 1.0 / 120.0;
const FLIP_RATIO = 0.95;
const PRESSURE_ITERS = 60;
const PARTICLE_ITERS = 3;
const OVER_RELAXATION = 1.7;
const COMPENSATE_DRIFT = true;
const SEPARATE_PARTICLES = true;
// Mirrors FluidSimulation.svelte
const VISCOSITY_RATE = 6;

const SAMPLE_EVERY = 30; // steps between metric samples

interface RunOptions {
    resolution?: number;
    gravityStrength?: number;
    viscosity?: number;
    particleSize?: number;
    colorDiffusion?: number;
    foamReturnRate?: number;
    overRelaxation?: number;
    steps?: number;
}

interface RunResult {
    label: string;
    nan: boolean;
    maxSpeed: number;
    firstSecondMeanSpeed: number;
    lastSecondMeanSpeed: number;
    maxDensityRatio: number;
    keGrowth: number; // last-second KE / mid-run KE
    verdict: string;
    ms: number;
}

function speedStats(fluid: FlipFluid): { mean: number; max: number; nan: boolean } {
    let sum = 0;
    let max = 0;
    let nan = false;
    const n = fluid.numParticles;
    for (let i = 0; i < n; i++) {
        const vx = fluid.particleVel[2 * i];
        const vy = fluid.particleVel[2 * i + 1];
        const px = fluid.particlePos[2 * i];
        const py = fluid.particlePos[2 * i + 1];
        if (!Number.isFinite(vx) || !Number.isFinite(vy) || !Number.isFinite(px) || !Number.isFinite(py)) {
            nan = true;
            continue;
        }
        const s = Math.hypot(vx, vy);
        sum += s;
        if (s > max) max = s;
    }
    return { mean: n > 0 ? sum / n : 0, max, nan };
}

function maxDensityRatio(fluid: FlipFluid): number {
    if (fluid.particleRestDensity <= 0) return 0;
    let max = 0;
    for (let i = 0; i < fluid.fNumCells; i++) {
        if (fluid.cellType[i] === 0 /* FLUID_CELL */) {
            const r = fluid.particleDensity[i] / fluid.particleRestDensity;
            if (r > max) max = r;
        }
    }
    return max;
}

function kineticEnergy(fluid: FlipFluid): number {
    let ke = 0;
    for (let i = 0; i < fluid.numParticles; i++) {
        const vx = fluid.particleVel[2 * i];
        const vy = fluid.particleVel[2 * i + 1];
        if (Number.isFinite(vx) && Number.isFinite(vy)) ke += vx * vx + vy * vy;
    }
    return ke;
}

function run(opts: RunOptions): RunResult {
    const label = Object.entries(opts)
        .map(([k, v]) => `${k}=${v}`)
        .join(' ');
    const start = performance.now();

    const resolution = opts.resolution ?? 70;
    const gravityStrength = opts.gravityStrength ?? 9.81;
    const viscosity = opts.viscosity ?? 0;
    const particleSize = opts.particleSize ?? 1.0;
    const colorDiffusion = opts.colorDiffusion ?? 0.0008;
    const foamReturnRate = opts.foamReturnRate ?? 0.5;
    const overRelaxation = opts.overRelaxation ?? OVER_RELAXATION;
    const steps = opts.steps ?? 360; // 3 simulated seconds

    const fluid = setupFluidScene(
        SIM_WIDTH,
        SIM_HEIGHT,
        resolution,
        0.6,
        0.8,
        { r: 0.09, g: 0.4, b: 1.0 },
        { r: 0.75, g: 0.9, b: 1.0 },
        colorDiffusion,
        foamReturnRate,
        particleSize
    );

    // Mirror FluidSimulation: viscosity knob -> per-step damping multiplier
    const damping = Math.exp(-viscosity * VISCOSITY_RATE * DT);

    let nan = false;
    let maxSpeed = 0;
    let peakDensityRatio = 0;
    const samples: { t: number; mean: number; ke: number }[] = [];

    for (let step = 0; step < steps; step++) {
        fluid.simulate(
            DT,
            0,
            -gravityStrength,
            FLIP_RATIO,
            PRESSURE_ITERS,
            PARTICLE_ITERS,
            overRelaxation,
            COMPENSATE_DRIFT,
            SEPARATE_PARTICLES,
            damping
        );

        if (step % SAMPLE_EVERY === 0 || step === steps - 1) {
            const s = speedStats(fluid);
            if (s.nan) nan = true;
            if (s.max > maxSpeed) maxSpeed = s.max;
            const d = maxDensityRatio(fluid);
            if (d > peakDensityRatio) peakDensityRatio = d;
            samples.push({ t: step, mean: s.mean, ke: kineticEnergy(fluid) });
        }

        if (nan) break; // exploded, no point continuing
    }

    const last = samples[samples.length - 1];
    const first = samples[0];
    const mid = samples[Math.floor(samples.length / 2)];
    const lastSecond = samples.filter((s) => s.t >= steps - 120);
    const lastMean = lastSecond.length
        ? lastSecond.reduce((a, s) => a + s.mean, 0) / lastSecond.length
        : last.mean;
    const keGrowth = mid.ke > 1e-9 ? last.ke / mid.ke : last.ke;

    let verdict = 'OK';
    if (nan) verdict = 'EXPLODED (NaN)';
    else if (maxSpeed > 25) verdict = `EXPLODED (v=${maxSpeed.toFixed(1)})`;
    else if (lastMean < 0.005 && steps >= 240) verdict = 'FROZEN';
    else if (lastMean > 2.0) verdict = `AGITATED (v=${lastMean.toFixed(2)})`;
    else if (peakDensityRatio > 3) verdict = `COMPRESSED (ρ=${peakDensityRatio.toFixed(1)}x)`;

    return {
        label,
        nan,
        maxSpeed,
        firstSecondMeanSpeed: first.mean,
        lastSecondMeanSpeed: lastMean,
        maxDensityRatio: peakDensityRatio,
        keGrowth,
        verdict,
        ms: performance.now() - start
    };
}

function printResult(r: RunResult) {
    console.log(
        `${r.verdict.padEnd(24)} | maxV ${r.maxSpeed.toFixed(2).padStart(7)} | ` +
            `lastV ${r.lastSecondMeanSpeed.toFixed(3).padStart(6)} | ` +
            `ρmax ${r.maxDensityRatio.toFixed(2).padStart(5)} | ` +
            `KEgrowth ${r.keGrowth.toFixed(2).padStart(6)} | ${r.label} (${(r.ms / 1000).toFixed(1)}s)`
    );
}

const only = process.argv[2];

function section(name: string, runs: () => RunOptions[]) {
    if (only && only !== name) return;
    console.log(`\n=== ${name} ===`);
    for (const opts of runs()) {
        printResult(run(opts));
    }
}

console.log('=== Knob Audit (CPU pipeline, 3 simulated seconds each) ===');

section('baseline', () => [{}]);

section('resolution', () => [20, 40, 70, 100, 120].map((resolution) => ({ resolution, steps: resolution > 90 ? 180 : 360 })));

section('gravityStrength', () => [0, 5, 9.81, 15, 20].map((gravityStrength) => ({ gravityStrength })));

section('viscosity (remapped knob)', () =>
    [0, 0.25, 0.5, 0.75, 1.0].map((viscosity) => ({ viscosity }))
);

section('particleSize', () => [0.4, 0.7, 1.0, 1.25, 1.5].map((particleSize) => ({ particleSize })));

section('overRelaxation', () =>
    [1.0, 1.5, 1.7, 1.9, 1.95].map((overRelaxation) => ({ overRelaxation }))
);

section('colorDiffusion', () => [0.0001, 0.0008, 0.003].map((colorDiffusion) => ({ colorDiffusion })));

section('foamReturnRate', () => [0, 0.5, 1.0].map((foamReturnRate) => ({ foamReturnRate })));

console.log('\nDone.');