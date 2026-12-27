import fs from 'node:fs';
import os from 'node:os';

export const MIN_BUILD_AGENTS = 1;
export const MAX_BUILD_AGENTS = 16;

export interface SystemThresholds {
  warningAvailableMb: number;
  criticalAvailableMb: number;
  recoveryAvailableMb: number;
}

export interface SystemProfile {
  platform: NodeJS.Platform;
  osName: string;
  arch: string;
  release: string;
  cpuModel: string;
  cpuThreads: number;
  totalMemMb: number;
  availableMemMb: number;
  freeDiskGb: number | null;
  recommendedAgents: number;
  agentsByRam: number;
  agentsByCpu: number;
  reservedSystemRamMb: number;
  perAgentRamAllowanceMb: number;
  recommendedResearchSlots: number;
  recommendedThresholds: SystemThresholds;
  reasoning: string;
  detectedAt: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function osName(): string {
  if (process.platform === 'win32') return 'Windows';
  if (process.platform === 'darwin') return 'macOS';
  if (process.platform === 'linux') return 'Linux';
  return process.platform;
}

function freeDiskGbSafe(root: string): number | null {
  try {
    const stats = fs.statfsSync(root);
    const free = Number(stats.bavail) * Number(stats.bsize);
    if (!Number.isFinite(free) || free <= 0) return null;
    return Math.round((free / (1024 ** 3)) * 10) / 10;
  } catch { return null; }
}

/**
 * Detect the host hardware capabilities and derive a safe maximum number of
 * concurrent build agents ("build arms"). Each parallel Android build needs a
 * Gradle/Kotlin daemon, an OpenCode coding session and test headroom, so we
 * budget ~2.5 GB RAM per agent plus ~3 GB reserved for OS/OpenCode/Genymotion,
 * and ~2 CPU threads per agent. Hard cap: 16 agents.
 */
export function detectSystemProfile(): SystemProfile {
  const threads = Math.max(1, typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length);
  const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
  const availableMemMb = Math.round(os.freemem() / (1024 * 1024));
  const ramGb = totalMemMb / 1024;
  const reservedSystemRamMb = 3072;
  const perAgentRamAllowanceMb = 2560;
  const agentsByRam = Math.max(MIN_BUILD_AGENTS, Math.floor(((totalMemMb - reservedSystemRamMb) / perAgentRamAllowanceMb)));
  const agentsByCpu = Math.max(MIN_BUILD_AGENTS, Math.floor(threads / 2));
  const recommendedAgents = clamp(Math.min(agentsByRam, agentsByCpu), MIN_BUILD_AGENTS, MAX_BUILD_AGENTS);
  const warningAvailableMb = clamp(Math.round(totalMemMb * 0.12), 700, 8000);
  const criticalAvailableMb = clamp(Math.round(totalMemMb * 0.055), 350, 4000);
  const recoveryAvailableMb = warningAvailableMb + Math.max(600, Math.round(totalMemMb * 0.04));
  const cpu = os.cpus();
  return {
    platform: process.platform,
    osName: osName(),
    arch: process.arch,
    release: os.release(),
    cpuModel: cpu[0]?.model?.trim() || 'Unknown CPU',
    cpuThreads: threads,
    totalMemMb,
    availableMemMb,
    freeDiskGb: freeDiskGbSafe(os.homedir()),
    recommendedAgents,
    agentsByRam,
    agentsByCpu,
    reservedSystemRamMb,
    perAgentRamAllowanceMb,
    recommendedResearchSlots: 1,
    recommendedThresholds: { warningAvailableMb, criticalAvailableMb, recoveryAvailableMb },
    reasoning: `${recommendedAgents} concurrent build agents recommended (${agentsByRam} by RAM for ${ramGb.toFixed(1)} GB, ${agentsByCpu} by CPU for ${threads} threads; ~${perAgentRamAllowanceMb} MB per agent + ${reservedSystemRamMb} MB reserved; max ${MAX_BUILD_AGENTS})`,
    detectedAt: Date.now(),
  };
}

export function normalizeBuildAgents(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return clamp(Math.floor(n), MIN_BUILD_AGENTS, MAX_BUILD_AGENTS);
}

/** Returns the effective build agent limit for the current config + hardware. */
export function effectiveBuildAgents(autopilot: { autoScale?: boolean; maxConcurrentBuilds?: number }): number {
  if (autopilot.autoScale !== false) return detectSystemProfile().recommendedAgents;
  return normalizeBuildAgents(autopilot.maxConcurrentBuilds);
}
