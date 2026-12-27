#!/usr/bin/env node
/**
 * Cross-platform hardware profile helper shared by installers, doctor and the
 * host build runner. The backend has the same formula in src/system/profile.ts.
 */
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const MIN_BUILD_AGENTS = 1;
export const MAX_BUILD_AGENTS = 16;

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }

function osName(platform = process.platform) {
  if (platform === 'win32') return 'Windows';
  if (platform === 'darwin') return 'macOS';
  if (platform === 'linux') return 'Linux';
  return platform;
}

function freeDiskGbSafe(root) {
  try {
    const stats = fs.statfsSync(root);
    const free = Number(stats.bavail) * Number(stats.bsize);
    if (!Number.isFinite(free) || free <= 0) return null;
    return Math.round((free / (1024 ** 3)) * 10) / 10;
  } catch { return null; }
}

export function detectSystemProfile() {
  const threads = Math.max(1, typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length);
  const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
  const availableMemMb = Math.round(os.freemem() / (1024 * 1024));
  const ramGb = totalMemMb / 1024;
  const reservedSystemRamMb = 3072;
  const perAgentRamAllowanceMb = 2560;
  const agentsByRam = Math.max(MIN_BUILD_AGENTS, Math.floor((totalMemMb - reservedSystemRamMb) / perAgentRamAllowanceMb));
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

export function formatProfile(profile) {
  return [
    `OS: ${profile.osName} ${profile.arch} (${profile.release})`,
    `CPU: ${profile.cpuModel} (${profile.cpuThreads} threads)`,
    `RAM: ${(profile.totalMemMb / 1024).toFixed(1)} GB total, ${(profile.availableMemMb / 1024).toFixed(1)} GB available`,
    `Disk free: ${profile.freeDiskGb == null ? 'unknown' : profile.freeDiskGb + ' GB'}`,
    `Recommended build agents: ${profile.recommendedAgents}`,
    `Reasoning: ${profile.reasoning}`,
    `Recommended RAM thresholds: warning ${profile.recommendedThresholds.warningAvailableMb} MB, critical ${profile.recommendedThresholds.criticalAvailableMb} MB, recovery ${profile.recommendedThresholds.recoveryAvailableMb} MB`,
  ].join('\n');
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1]);
if (isMain) {
  const profile = detectSystemProfile();
  if (process.argv.includes('--json')) console.log(JSON.stringify(profile, null, 2));
  else if (process.argv.includes('--env')) {
    console.log(`APPFACTORY_MAX_AGENTS=${profile.recommendedAgents}`);
    console.log(`APPFACTORY_WARNING_MB=${profile.recommendedThresholds.warningAvailableMb}`);
    console.log(`APPFACTORY_CRITICAL_MB=${profile.recommendedThresholds.criticalAvailableMb}`);
    console.log(`APPFACTORY_RECOVERY_MB=${profile.recommendedThresholds.recoveryAvailableMb}`);
  } else console.log(formatProfile(profile));
}
