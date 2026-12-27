import fs from 'node:fs';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import type { AppConfig } from '../config/index.js';

export type ResourceLevel = 'normal' | 'warning' | 'critical';

export interface ProcessMemory {
  rssMb: number;
  count: number;
}

export interface ResourceMetrics {
  timestamp: number;
  totalMb: number;
  availableMb: number;
  freeMb: number;
  usedMb: number;
  swapTotalMb: number;
  swapUsedMb: number;
  swapPercent: number;
  cpuPercent: number;
  load1: number;
  load5: number;
  ownRssMb: number;
  browser: ProcessMemory;
  opencode: ProcessMemory;
  processCount: number;
}

export interface ResourceSnapshot extends ResourceMetrics {
  level: ResourceLevel;
  levelReason: string;
  canScheduleHeavy: boolean;
  queueSize: number;
  concurrencyLimit: number;
  thresholds: AppConfig['resources'];
  recommendations: string[];
}

interface CpuSample { idle: number; total: number }

function osFallbackMemInfo(): { totalMb: number; availableMb: number; freeMb: number; swapTotalMb: number; swapUsedMb: number } {
  const mb = (bytes: number) => Math.round(bytes / (1024 * 1024));
  const totalMb = mb(os.totalmem());
  const freeMb = mb(os.freemem());
  return { totalMb, availableMb: freeMb, freeMb, swapTotalMb: 0, swapUsedMb: 0 };
}

function readMemInfo(): { totalMb: number; availableMb: number; freeMb: number; swapTotalMb: number; swapUsedMb: number } {
  if (process.platform === 'linux') {
    try {
      const raw = fs.readFileSync('/proc/meminfo', 'utf8');
      const values = new Map<string, number>();
      for (const line of raw.split('\n')) {
        const match = line.match(/^(\w+):\s+(\d+)\s*kB/);
        if (match) values.set(match[1], Number(match[2]));
      }
      const kbToMb = (kb = 0) => Math.round(kb / 1024);
      const totalKb = values.get('MemTotal') || os.totalmem() / 1024;
      const availKb = values.get('MemAvailable') || os.freemem() / 1024;
      const freeKb = values.get('MemFree') || 0;
      const swapTotalKb = values.get('SwapTotal') || 0;
      const swapFreeKb = values.get('SwapFree') || 0;
      return {
        totalMb: kbToMb(totalKb),
        availableMb: kbToMb(availKb),
        freeMb: kbToMb(freeKb),
        swapTotalMb: kbToMb(swapTotalKb),
        swapUsedMb: kbToMb(swapTotalKb - swapFreeKb),
      };
    } catch { /* fall through to portable os stats */ }
  }
  return osFallbackMemInfo();
}

function readCpuSample(): CpuSample {
  if (process.platform === 'linux') {
    try {
      const line = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0] || '';
      const parts = line.trim().split(/\s+/).slice(1).map(Number);
      const idle = (parts[3] || 0) + (parts[4] || 0);
      const total = parts.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
      return { idle, total };
    } catch { /* fall through to os.cpus() */ }
  }
  let idle = 0, total = 0;
  for (const cpu of os.cpus()) {
    const times = cpu.times;
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}

function readProcessMemory(): { browser: ProcessMemory; opencode: ProcessMemory; processCount: number } {
  let browserCount = 0, browserRssKb = 0, opencodeCount = 0, opencodeRssKb = 0, processCount = 0;
  if (process.platform !== 'linux') return { browser: { rssMb: 0, count: 0 }, opencode: { rssMb: 0, count: 0 }, processCount: 0 };
  let pids: string[] = [];
  try { pids = fs.readdirSync('/proc').filter(p => /^\d+$/.test(p)); } catch { return { browser: { rssMb: 0, count: 0 }, opencode: { rssMb: 0, count: 0 }, processCount: 0 }; }
  const own = String(process.pid);
  for (const pid of pids) {
    if (pid === own) continue;
    try {
      const comm = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
      let cmdline = '';
      try { cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' '); } catch { /* permission */ }
      const isBrowser = /chrom(e|ium)/i.test(comm) || /\/(chromium|chrome)\b/.test(cmdline);
      const isOpencode = /opencode/i.test(comm) || /(^|\s|\/)opencode(\s|$)/.test(cmdline);
      if (!isBrowser && !isOpencode) continue;
      processCount++;
      let rssKb = 0;
      try {
        const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
        const m = status.match(/^VmRSS:\s+(\d+)\s*kB/m);
        rssKb = m ? Number(m[1]) : 0;
      } catch { /* process exited */ }
      if (isBrowser) { browserCount++; browserRssKb += rssKb; }
      else if (isOpencode) { opencodeCount++; opencodeRssKb += rssKb; }
    } catch { /* process exited */ }
  }
  return {
    browser: { rssMb: Math.round(browserRssKb / 1024), count: browserCount },
    opencode: { rssMb: Math.round(opencodeRssKb / 1024), count: opencodeCount },
    processCount,
  };
}

export function evaluateLevel(availableMb: number, swapPercent: number, thresholds: AppConfig['resources'], previous: ResourceLevel = 'normal'): { level: ResourceLevel; reason: string } {
  const { criticalAvailableMb, warningAvailableMb, recoveryAvailableMb } = thresholds;
  if (previous === 'critical' && availableMb < recoveryAvailableMb) {
    return { level: 'critical', reason: `Recovery hysteresis: ${availableMb} MB available is below recovery threshold ${recoveryAvailableMb} MB` };
  }
  if (availableMb <= criticalAvailableMb) {
    return { level: 'critical', reason: `${availableMb} MB available ≤ critical threshold ${criticalAvailableMb} MB` };
  }
  if (swapPercent >= 95 && availableMb <= warningAvailableMb) {
    return { level: 'warning', reason: `Swap ${swapPercent}% used and only ${availableMb} MB RAM available; research continues with reduced background activity` };
  }
  if (availableMb <= warningAvailableMb) {
    return { level: 'warning', reason: `${availableMb} MB available ≤ warning threshold ${warningAvailableMb} MB` };
  }
  return { level: 'normal', reason: `${availableMb} MB available` };
}

export class ResourceManager extends EventEmitter {
  private config: AppConfig['resources'];
  private timer: NodeJS.Timeout | null = null;
  private cpuSample: CpuSample | null = null;
  private level: ResourceLevel = 'normal';
  private queueSizeProvider: () => number;
  private snapshot: ResourceSnapshot | null = null;
  private pausedForResources = false;

  constructor(config: AppConfig['resources'], queueSizeProvider: () => number = () => 0) {
    super();
    this.config = config;
    this.queueSizeProvider = queueSizeProvider;
  }

  setConfig(config: AppConfig['resources']): void { this.config = config; }

  setQueueSizeProvider(fn: () => number): void { this.queueSizeProvider = fn; }

  getLevel(): ResourceLevel { return this.level; }
  getLatest(): ResourceSnapshot | null { return this.snapshot; }
  isPausedForResources(): boolean { return this.pausedForResources; }

  sampleOnce(): ResourceSnapshot {
    const mem = readMemInfo();
    const cpuNow = readCpuSample();
    let cpuPercent = 0;
    if (this.cpuSample && cpuNow.total > this.cpuSample.total) {
      const totalDelta = cpuNow.total - this.cpuSample.total;
      const idleDelta = cpuNow.idle - this.cpuSample.idle;
      cpuPercent = Math.max(0, Math.min(100, Math.round((1 - idleDelta / totalDelta) * 100)));
    }
    this.cpuSample = cpuNow;
    const procs = readProcessMemory();
    const load = os.loadavg();
    const swapPercent = mem.swapTotalMb > 0 ? Math.round((mem.swapUsedMb / mem.swapTotalMb) * 100) : 0;
    const prev = this.level;
    const evaluated = evaluateLevel(mem.availableMb, swapPercent, this.config, prev);

    if (evaluated.level !== prev) {
      const direction = evaluated.level === 'normal' ? 'recovered' : evaluated.level === 'critical' ? 'critical' : 'warning';
      this.emit('level', { level: evaluated.level, previous: prev, reason: evaluated.reason, direction });
    }
    if (evaluated.level === 'critical' && !this.pausedForResources) {
      this.pausedForResources = true;
      this.emit('critical', { reason: evaluated.reason });
    }
    if (evaluated.level === 'normal' && this.pausedForResources) {
      this.pausedForResources = false;
      this.emit('recovered', { reason: evaluated.reason });
    }
    this.level = evaluated.level;

    const recommendations: string[] = [];
    if (this.level === 'warning') recommendations.push('Background activity reduced; heavy tasks will wait for memory to recover.');
    if (this.level === 'critical') recommendations.push('New heavy research is blocked. Pause or finish current work before starting another cycle.');
    if (procs.browser.rssMb > 500) recommendations.push('Browser memory is high. Close the research browser when idle.');
    if (swapPercent > 80) recommendations.push('Swap usage is high. The system may be unstable despite showing free memory.');
    if (mem.availableMb < this.config.warningAvailableMb) recommendations.push('Consider closing unused applications to free RAM.');

    this.snapshot = {
      timestamp: Date.now(),
      ...mem,
      usedMb: mem.totalMb - mem.availableMb,
      swapPercent,
      cpuPercent,
      load1: Number(load[0].toFixed(2)),
      load5: Number(load[1].toFixed(2)),
      ownRssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      browser: procs.browser,
      opencode: procs.opencode,
      processCount: procs.processCount,
      level: this.level,
      levelReason: evaluated.reason,
      canScheduleHeavy: this.level === 'normal' && this.queueSizeProvider() < 5,
      queueSize: this.queueSizeProvider(),
      concurrencyLimit: this.config.maxConcurrentResearch,
      thresholds: this.config,
      recommendations,
    };
    return this.snapshot;
  }

  start(): void {
    if (this.timer) return;
    this.sampleOnce();
    this.timer = setInterval(() => {
      try { this.emit('sample', this.sampleOnce()); }
      catch (err) { this.emit('error', err); }
    }, this.config.monitorIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
