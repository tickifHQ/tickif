import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { cpus, loadavg } from 'node:os';
import { parseArgs } from 'node:util';
import { brotliCompressSync, constants } from 'node:zlib';
import { environment } from '../perf/environment.js';
import { sampleSchema, type Sample } from '../perf/sample.js';

const renderers = ['react-dom', 'redact'] as const;
type Renderer = (typeof renderers)[number];

const { values } = parseArgs({
  options: {
    runs: { type: 'string', default: '5' },
    renderers: { type: 'string', default: renderers.join(',') },
    'skip-build': { type: 'boolean', default: false },
  },
});
const runs = Number(values.runs);
const selected = values.renderers.split(',') as Renderer[];
if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs must be a positive integer');
if (!selected.every((renderer) => renderers.includes(renderer)))
  throw new Error(`--renderers accepts ${renderers.join(', ')}`);

const root = resolve('..');
const web = resolve(root, 'apps/web');
const served = resolve(web, '.next');
const output = resolve(root, 'test-results/perf');
const builds = resolve(output, 'builds');
const runsDir = resolve(output, 'runs');

function exec(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  return spawnSync(command, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' });
}

// Distinguishes the client runtimes in the emitted chunks; a mismatch means the switch did not apply.
function assertRenderer(renderer: Renderer, dist: string) {
  const chunks = resolve(dist, 'static/chunks');
  const redact = readdirSync(chunks, { recursive: true })
    .map(String)
    .filter((file) => file.endsWith('.js'))
    .some((file) => readFileSync(resolve(chunks, file), 'utf8').includes('identifierStrategy'));
  if (redact !== (renderer === 'redact'))
    throw new Error(`${renderer} build ${redact ? 'contains' : 'lacks'} the Redact client runtime`);
}

function build(renderer: Renderer) {
  rmSync(served, { recursive: true, force: true });
  const env = { ...environment, NODE_ENV: 'production', WEB_RENDERER: renderer };
  let result = exec('pnpm', ['exec', 'next', 'build'], web, env);
  // Next 16.4 stops an agent-run build once to show an upgrade notice; the retry proceeds.
  if (result.status !== 0 && `${result.stdout}${result.stderr}`.includes('SecurityFatalError'))
    result = exec('pnpm', ['exec', 'next', 'build'], web, env);
  if (result.status !== 0)
    throw new Error(`${renderer} build failed:\n${result.stdout}\n${result.stderr}`);
  assertRenderer(renderer, served);
  rmSync(resolve(builds, renderer), { recursive: true, force: true });
  mkdirSync(builds, { recursive: true });
  renameSync(served, resolve(builds, renderer));
}

// Shared machines skew timings; the report states the load each pass ran under.
const loads: number[] = [];

function measure(renderer: Renderer, run: number) {
  const label = `${renderer}-${run}`;
  rmSync(served, { recursive: true, force: true });
  renameSync(resolve(builds, renderer), served);
  loads.push(loadavg()[0]!);
  try {
    const result = spawnSync('pnpm', ['exec', 'playwright', 'test', '--config', 'perf.config.ts'], {
      env: process.env,
      stdio: 'inherit',
    });
    const destination = resolve(runsDir, label);
    rmSync(destination, { recursive: true, force: true });
    cpSync(resolve(output, 'playwright'), destination, { recursive: true });
    // A pass that measured everything but found broken flows still reports its sample.
    if (result.status !== 0) {
      failedPasses.push(label);
      if (!findSample(destination)) throw new Error(`${label} failed; evidence in ${destination}`);
    }
  } finally {
    loads.push(loadavg()[0]!);
    renameSync(served, resolve(builds, renderer));
  }
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

const failedPasses: string[] = [];

function findSample(directory: string) {
  const file = readdirSync(directory, { recursive: true })
    .map(String)
    .find((path) => path.endsWith('sample.json'));
  return file ? resolve(directory, file) : undefined;
}

function readSamples(renderer: Renderer) {
  const samples: Sample[] = [];
  for (let run = 1; run <= runs; run++) {
    const file = findSample(resolve(runsDir, `${renderer}-${run}`));
    if (!file) throw new Error(`Missing sample for ${renderer}-${run}`);
    samples.push(sampleSchema.parse(JSON.parse(readFileSync(file, 'utf8'))));
  }
  return samples;
}

/** Brotli bytes (quality 11) of each distinct asset, read from that renderer's build. */
function brotliBytes(renderer: Renderer, assets: Iterable<string>) {
  const sizes = new Map<string, number>();
  for (const asset of new Set(assets)) {
    const file = resolve(builds, renderer, decodeURIComponent(asset.replace('/_next/', '')));
    const body = readFileSync(file);
    sizes.set(
      asset,
      brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
    );
  }
  return sizes;
}

function bundles(renderer: Renderer, sample: Sample) {
  const routes: Record<string, { js: number; css: number }> = {};
  const all = new Set<string>();
  for (const [route, entry] of Object.entries(sample.coldEntry)) {
    const sizes = brotliBytes(renderer, entry.assets);
    let js = 0;
    let css = 0;
    for (const [asset, size] of sizes) {
      if (asset.endsWith('.js')) js += size;
      if (asset.endsWith('.css')) css += size;
      all.add(asset);
    }
    routes[route] = { js, css };
  }
  let js = 0;
  for (const [asset, size] of brotliBytes(renderer, all)) if (asset.endsWith('.js')) js += size;
  return { routes, allRoutesJs: js };
}

type Summary = {
  runs: number;
  cpuThrottle: number;
  coldEntry: Record<string, Record<string, number>>;
  navigation: Record<string, number>;
  typing: Record<string, { median: number; p75: number; max: number; keystrokes: number }>;
  flows: Record<string, number>;
  failures: Record<string, { runs: number; error: string }>;
  observations: Record<string, Record<string, number>>;
  bundles: ReturnType<typeof bundles>;
};

function summarize(renderer: Renderer): Summary {
  const samples = readSamples(renderer);
  const first = samples[0]!;
  const medianOf = (pick: (sample: Sample) => number) => median(samples.map(pick));
  const coldEntry: Summary['coldEntry'] = {};
  for (const route of Object.keys(first.coldEntry)) {
    coldEntry[route] = {};
    for (const metric of ['fcp', 'lcp', 'cls', 'usable', 'totalBlockingTime'] as const)
      coldEntry[route][metric] = medianOf((sample) => sample.coldEntry[route]![metric]);
  }
  const navigation = Object.fromEntries(
    Object.keys(first.navigation).map((step) => [
      step,
      medianOf((sample) => sample.navigation[step]!),
    ]),
  );
  const typing = Object.fromEntries(
    Object.keys(first.typing).map((target) => {
      const keystrokes = samples.flatMap((sample) => sample.typing[target]!).sort((a, b) => a - b);
      return [
        target,
        {
          median: median(keystrokes),
          p75: keystrokes[Math.floor(keystrokes.length * 0.75)] ?? 0,
          max: keystrokes.at(-1) ?? 0,
          keystrokes: keystrokes.length,
        },
      ];
    }),
  );
  const flowNames = new Set(
    samples.flatMap((sample) => Object.keys({ ...sample.flows, ...sample.failures })),
  );
  const flows: Summary['flows'] = {};
  const failures: Summary['failures'] = {};
  for (const flow of flowNames) {
    const timings = samples.flatMap((sample) => sample.flows[flow] ?? []);
    if (timings.length) flows[flow] = median(timings);
    const errors = samples.flatMap((sample) => sample.failures[flow] ?? []);
    if (errors.length) failures[flow] = { runs: errors.length, error: errors[0]! };
  }
  const observations: Summary['observations'] = {};
  for (const sample of samples)
    for (const [name, value] of Object.entries(sample.observations)) {
      observations[name] ??= {};
      observations[name][value] = (observations[name][value] ?? 0) + 1;
    }
  return {
    runs: samples.length,
    cpuThrottle: first.cpuThrottle,
    coldEntry,
    navigation,
    typing,
    flows,
    failures,
    observations,
    bundles: bundles(renderer, first),
  };
}

const ms = (value: number) => `${Math.round(value)} ms`;
const kb = (value: number) => `${(value / 1024).toFixed(1)} kB`;
const delta = (before: number, after: number) =>
  before
    ? `${after >= before ? '+' : ''}${(((after - before) / before) * 100).toFixed(1)}%`
    : 'n/a';

function markdown(summaries: Partial<Record<Renderer, Summary>>) {
  const [a, b] = selected.map((renderer) => summaries[renderer]!);
  const columns = selected.length === 2 ? [...selected, 'change'] : selected;
  const row = (
    label: string,
    pick: (summary: Summary) => number,
    format: (value: number) => string,
  ) => {
    const cells = [a, b].filter(Boolean).map((summary) => format(pick(summary!)));
    if (a && b) cells.push(delta(pick(a), pick(b)));
    return `| ${label} | ${cells.join(' | ')} |`;
  };
  const header = (title: string) => [
    `### ${title}`,
    '',
    `| Metric | ${columns.join(' | ')} |`,
    `|---|${columns.map(() => '---:').join('|')}|`,
  ];
  const first = a ?? b!;
  const lines = [
    '# Renderer comparison',
    '',
    `Medians of ${first.runs} interleaved runs per renderer, ${first.cpuThrottle}x CPU throttling, loopback network, production build.`,
    `One-minute load average at pass boundaries: min ${Math.min(...loads).toFixed(0)}, median ${median(loads).toFixed(0)}, max ${Math.max(...loads).toFixed(0)} on ${cpus().length} CPUs.`,
    '',
    ...header('Bundle (Brotli, each asset counted once)'),
  ];
  for (const route of Object.keys(first.bundles.routes)) {
    lines.push(row(`${route} JS`, (summary) => summary.bundles.routes[route]!.js, kb));
    lines.push(row(`${route} CSS`, (summary) => summary.bundles.routes[route]!.css, kb));
  }
  lines.push(
    row('All measured routes JS', (summary) => summary.bundles.allRoutesJs, kb),
    '',
  );
  lines.push(...header('Cold entry'));
  for (const route of Object.keys(first.coldEntry)) {
    lines.push(row(`${route} usable`, (summary) => summary.coldEntry[route]!.usable!, ms));
    lines.push(row(`${route} LCP`, (summary) => summary.coldEntry[route]!.lcp!, ms));
    lines.push(row(`${route} TBT`, (summary) => summary.coldEntry[route]!.totalBlockingTime!, ms));
    lines.push(
      row(
        `${route} CLS`,
        (summary) => summary.coldEntry[route]!.cls!,
        (value) => value.toFixed(3),
      ),
    );
  }
  lines.push('', ...header('Warm client navigation'));
  for (const step of Object.keys(first.navigation))
    lines.push(row(step, (summary) => summary.navigation[step]!, ms));
  lines.push('', ...header('Typing (per-keystroke interaction latency)'));
  for (const target of Object.keys(first.typing)) {
    lines.push(row(`${target} median`, (summary) => summary.typing[target]!.median, ms));
    lines.push(row(`${target} p75`, (summary) => summary.typing[target]!.p75, ms));
    lines.push(row(`${target} max`, (summary) => summary.typing[target]!.max, ms));
  }
  lines.push('', ...header('Flows (wall time; a broken flow shows its failed runs)'));
  const flowNames = new Set(
    selected.flatMap((renderer) => [
      ...Object.keys(summaries[renderer]!.flows),
      ...Object.keys(summaries[renderer]!.failures),
    ]),
  );
  for (const flow of flowNames) {
    const cells = selected.map((renderer) => {
      const summary = summaries[renderer]!;
      const failed = summary.failures[flow];
      return failed ? `failed ${failed.runs}/${summary.runs}` : ms(summary.flows[flow]!);
    });
    const [before, after] = selected.map((renderer) => summaries[renderer]!.flows[flow]);
    if (selected.length === 2) cells.push(before && after ? delta(before, after) : 'n/a');
    lines.push(`| ${flow} | ${cells.join(' | ')} |`);
  }
  for (const renderer of selected)
    for (const [flow, failure] of Object.entries(summaries[renderer]!.failures))
      lines.push('', `${renderer} broke "${flow}": ${failure.error}`);
  lines.push('', '### Observations (runs showing each state)', '');
  for (const renderer of selected)
    for (const [name, counts] of Object.entries(summaries[renderer]!.observations))
      lines.push(
        `- ${renderer}, ${name}: ${Object.entries(counts)
          .map(([value, count]) => `${value} (${count})`)
          .join('; ')}`,
      );
  return `${lines.join('\n')}\n`;
}

if (!values['skip-build']) for (const renderer of selected) build(renderer);
for (const renderer of selected) {
  if (!existsSync(resolve(builds, renderer)))
    throw new Error(`No ${renderer} build; omit --skip-build`);
  assertRenderer(renderer, resolve(builds, renderer));
}
// Alternate the order every run so drift on a shared host affects both renderers alike.
for (let run = 1; run <= runs; run++) {
  const order = run % 2 ? selected : [...selected].reverse();
  for (const renderer of order) measure(renderer, run);
}
const summaries = Object.fromEntries(selected.map((renderer) => [renderer, summarize(renderer)]));
writeFileSync(resolve(output, 'report.json'), `${JSON.stringify(summaries, null, 2)}\n`);
writeFileSync(resolve(output, 'report.md'), markdown(summaries));
console.log(markdown(summaries));
if (failedPasses.length) {
  console.error(`Passes with broken flows or browser errors: ${failedPasses.join(', ')}`);
  process.exitCode = 1;
}
