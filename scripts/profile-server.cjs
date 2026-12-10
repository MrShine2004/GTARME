'use strict';

const { performance, monitorEventLoopDelay, PerformanceObserver } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');
const v8 = require('node:v8');
const os = require('node:os');

function reportMemory() {
  const { rss, heapUsed, heapTotal, external, arrayBuffers } = process.memoryUsage();
  return { rss, heapUsed, heapTotal, external, arrayBuffers,
    heapLimit: v8.getHeapStatistics().heap_size_limit,
    peakRss: process.resourceUsage().maxRSS * 1024 };
}

if (process.env.GTA_PROFILE_CHILD === '1') {
  const stages = [{ label: 'before server imports', ...reportMemory() }];
  const log = console.log.bind(console);
  console.log = (...args) => {
    if (typeof args[0] === 'string' && /^\[(BOOT|SUCCESS)\]/.test(args[0])) {
      stages.push({ label: args[0], timeMs: performance.now(), ...reportMemory() });
    }
    log(...args);
  };
  const fetchNetwork = global.fetch;
  global.fetch = (url, options) => /open-meteo\.com/.test(String(url)) ?
    Promise.resolve(new Response('{}', { status: 503 })) : fetchNetwork(url, options);
  const eventLoop = monitorEventLoopDelay({ resolution: 10 });
  eventLoop.enable();
  let start, peak, collections = 0, gcMs = 0;
  new PerformanceObserver((list) => {
    if (!start) return;
    for (const entry of list.getEntries()) { collections++; gcMs += entry.duration; }
  }).observe({ entryTypes: ['gc'] });
  setInterval(() => { if (start) peak = Math.max(peak, process.memoryUsage.rss()); }, 100).unref();
  process.on('message', ({ method, id, snapshot }) => {
    if (method === 'start') {
      eventLoop.reset();
      collections = gcMs = 0;
      const memory = reportMemory();
      peak = memory.rss;
      start = { at: performance.now(), cpu: process.cpuUsage(), memory };
    }
    if (method === 'profile') {
      const memory = reportMemory();
      const file = snapshot ? v8.writeHeapSnapshot(snapshot) : undefined;
      process.send({ id, stages, memory, file, availableParallelism: os.availableParallelism() });
      return;
    }
    const memory = reportMemory(), elapsed = performance.now() - start.at;
    const cpu = process.cpuUsage(start.cpu);
    process.send({ id, elapsed, memory, deltaHeap: memory.heapUsed - start.memory.heapUsed,
      phasePeakRss: Math.max(peak, memory.rss), cpuOneCorePct: (cpu.user + cpu.system) / elapsed / 10,
      gcCount: collections, gcMs, eventLoopP95Ms: eventLoop.percentile(95) / 1e6,
      eventLoopMaxMs: eventLoop.max / 1e6 });
    if (method === 'stop') start = null;
  });
} else if (require.main === module) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}

async function main() {
  const { fork } = require('node:child_process');
  const { randomUUID, randomBytes } = require('node:crypto');
  const path = require('node:path');
  const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
  const seconds = Number(process.argv[3] || 15);
  const levels = (process.argv[4] || '0,1,2,4,8,16,32').split(',').map(Number);
  const scenario = process.argv[5] || 'road';
  const encoding = process.env.GTA_PROFILE_ENCODING === 'gzip' ? 'gzip' : 'identity';
  if (!(seconds >= 2) || levels.some((n) => !Number.isInteger(n) || n < 0 || n > 32) ||
      !['road', 'mixed'].includes(scenario)) throw Error('Usage: profile-server.cjs [root] [seconds] [counts] [road|mixed]');
  const env = { ...process.env, GTA_PROFILE_CHILD: '1', HOST: '127.0.0.1', SURVIVAL_SAVE_FILE: '',
    GAME_TRAFFIC_DENSITY: '35', GAME_ADMIN_PASSWORD: '', GOOGLE_MAPS_BROWSER_KEY: '', MAP_PROFILE: 'standard' };
  delete env.PORT;
  const started = performance.now();
  const child = fork(path.join(root, 'serve-lan.cjs'), ['127.0.0.1', '0'], {
    cwd: root, env, silent: true, execArgv: [...process.execArgv, '--require', __filename],
  });
  let logs = '', errors = '', sequence = 0;
  child.stderr.on('data', (data) => { errors = (errors + data).slice(-8000); });
  const responses = new Map();
  child.on('message', (data) => responses.get(data.id)?.(data));
  const sample = (method, snapshot) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { responses.delete(id); reject(new Error('Profiler IPC timed out')); }, 120000);
    responses.set(id, (result) => { clearTimeout(timer); responses.delete(id); resolve(result); });
    child.send({ method, id, snapshot });
  });

  try {
    const startup = AbortSignal.timeout(120000);
    const origin = await new Promise((resolve, reject) => {
      child.stdout.on('data', (data) => {
        logs += data;
        const match = logs.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) resolve(match[0]);
      });
      child.once('error', reject);
      child.once('exit', (code) => reject(Error(`Server exited (${code}): ${errors}`)));
      startup.addEventListener('abort', () => reject(startup.reason), { once: true });
    });
    const endpoint = origin + '/multiplayer';
    let ready;
    do {
      const response = await fetch(endpoint, { signal: startup });
      ready = response.ok;
      await response.body.cancel();
      if (!ready) await delay(50);
    } while (!ready);
    const startupMs = performance.now() - started;
    const boot = await sample('profile', process.env.GTA_HEAP_SNAPSHOT);
    const coordinates = [[57825,114225], [137338,79092], [144780,129310], [104900,130800], [174850,52100], [129750,77920]];
    const actors = Array.from({ length: 32 }, (_, i) => {
      const [x, y] = coordinates[i % coordinates.length];
      const survival = scenario === 'mixed' && i % 2 === 0;
      return { packet: { id: randomUUID(), sessionToken: randomBytes(24).toString('hex'),
        x: x + 20 * Math.floor(i / coordinates.length), y, mode: 'foot', angle: 0, model: 'vaz' },
        survival, difficulty: ['normal', 'easy', 'hard'][Math.floor(i / 12)], joined: false, layout: null };
    });
    const results = [];
    for (const count of levels) {
      const selected = actors.slice(0, count);
      async function exchange(actor, stats) {
        const packet = actor.packet;
        const fullMap = !actor.mapTime || performance.now()-actor.mapTime>=1000;
        if(fullMap) actor.mapTime=performance.now();
        const body = JSON.stringify({ ...packet, playerScope:fullMap?'map':'near', supplyMap: 1, survivalLayout: actor.layout,
          ...(actor.survival ? { survivalMove: { x: 0.4, y: 0, angle: 0 },
            ...(!actor.joined ? { survivalCommand: { id: 'join', action: 'join', level: actor.difficulty,
              spawn: { x: packet.x, y: packet.y } } } : {}) } : {}) });
        const at = performance.now();
        const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json',
          'Accept-Encoding': encoding }, body, signal: AbortSignal.timeout(10000) });
        const data = await response.text();
        if (!response.ok) throw Error(`Game request failed: ${response.status}`);
        if (actor.survival) {
          const { survival: view, survivalError } = JSON.parse(data);
          if (!view) throw Error(`Survival sync failed (${actor.difficulty}): ${survivalError || 'no snapshot'}`);
          actor.joined = true;
          actor.layout = view.layout;
        }
        if (stats) {
          stats.rtt.push(performance.now() - at);
          stats.up += Buffer.byteLength(body);
          stats.down += Buffer.byteLength(data);
          stats.wireDown += Number(response.headers.get('content-length')) || Buffer.byteLength(data);
          if (response.headers.get('content-encoding') === 'gzip') stats.gzip++;
        }
      }
      await Promise.all(selected.map((actor) => exchange(actor)));
      const run = async (duration, stats) => {
        const until = performance.now() + duration;
        if (!selected.length) return delay(duration);
        await Promise.all(selected.map(async (actor, index) => {
          await delay(index % 33);
          while (performance.now() < until) {
            const at = performance.now();
            await exchange(actor, stats);
            await delay(Math.max(1, 33 - (performance.now() - at)));
          }
        }));
      };
      await run(2000);
      const beginning = await sample('start');
      const stats = { rtt: [], up: 0, down: 0, wireDown: 0, gzip: 0 };
      await run(seconds * 1000, stats);
      const end = await sample('stop');
      stats.rtt.sort((a, b) => a - b);
      results.push({ players: count, ...end, id: undefined, startMemory: beginning.memory,
        requests: stats.rtt.length, upBytes: stats.up, downBytes: stats.down, wireDownBytes: stats.wireDown, gzipResponses: stats.gzip,
        p95Ms: stats.rtt[Math.ceil(stats.rtt.length * 0.95) - 1] ?? null });
      console.error(`Measured ${count} player(s)`);
    }
    console.log(JSON.stringify({ node: process.version, platform: process.platform, scenario, encoding, seconds, startupMs, boot, results }, null, 2));
  } catch (error) {
    await delay(200);
    console.error(logs.slice(-4000), errors);
    throw error;
  } finally {
    child.kill();
  }
}
