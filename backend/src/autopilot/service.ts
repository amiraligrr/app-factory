import type { ConfigStore } from '../config/index.js';
import type { ResearchService } from '../research/service.js';
import type { BuildService } from '../build/service.js';
import type { ResourceManager } from '../resource/manager.js';
import type { TaskQueue } from '../queue/queue.js';
import { detectSystemProfile, effectiveBuildAgents, normalizeBuildAgents } from '../system/profile.js';
import {
  activeSession, addEvent, audit, getSession, listCandidates, updateCandidateStatus, type CandidateRecord,
} from '../db/research.js';
import { activeBuilds, listBuilds } from '../db/builds.js';
import { getDb } from '../db/index.js';
import { bus } from '../lib/bus.js';
import { logger } from '../lib/logger.js';

export const PHASE_PERCENT: Record<string, number> = {
  queued: 5, planning: 15, scaffolding: 30, coding: 50, building: 78, testing: 92, verifying: 97, completed: 100, failed: 100, cancelled: 0,
};

export interface AutoPilotBuildView {
  id: string;
  appName: string;
  status: string;
  phase: string;
  percent: number;
  updatedAt: number;
}

export interface AutoPilotStatus {
  enabled: boolean;
  minScore: number;
  autoResearch: boolean;
  autoApprove: boolean;
  maxConcurrentBuilds: number;
  configuredMaxConcurrentBuilds: number;
  autoScale: boolean;
  recommendedAgents: number;
  state: 'idle' | 'researching' | 'building' | 'working' | 'disabled' | 'error';
  label: string;
  currentResearch: { id: string; status: string; phase: string; title: string; candidates: number } | null;
  currentBuild: AutoPilotBuildView | null;
  currentBuilds: AutoPilotBuildView[];
  buildSlots: { active: number; max: number };
  researchSlot: { active: boolean };
  lastResearchAt: number | null;
  lastBuildId: string | null;
  lastError: string | null;
  updatedAt: number;
}

function buildView(build: ReturnType<typeof activeBuilds>[number]): AutoPilotBuildView {
  return {
    id: build.id,
    appName: String(build.plan?.appName || build.candidateTitle || 'اپ'),
    status: build.status,
    phase: build.phase,
    percent: PHASE_PERCENT[build.phase] ?? PHASE_PERCENT[build.status] ?? 50,
    updatedAt: build.updatedAt,
  };
}

/**
 * Four-arm continuous pipeline:
 *  - 1 research arm: always discovering new ideas (never waits for builds)
 *  - 2 build arms: up to two different apps built simultaneously
 *  - 1 deploy arm: handled by MyketDeployService on the same task queue
 * Auto-approval uses the configurable score gate (default > 60) with no human confirmation.
 */
export class AutoPilotService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private lastResearchAt = 0;
  private lastBuildId: string | null = null;
  private lastError: string | null = null;
  private updatedAt = Date.now();
  private lastEmit = 0;

  constructor(
    private configStore: ConfigStore,
    private research: ResearchService,
    private builds: BuildService,
    private resources?: ResourceManager,
    private queue?: TaskQueue,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, 5000);
    this.timer.unref?.();
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private emit(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastEmit < 1000) return;
    this.lastEmit = now;
    bus.emit('autopilot:status', this.status());
  }

  status(): AutoPilotStatus {
    const cfg = this.configStore.get();
    const ap = cfg.autopilot;
    const research = activeSession();
    const builds = activeBuilds();
    const buildViews = builds.map(buildView);
    const profile = detectSystemProfile();
    const maxConcurrentBuilds = effectiveBuildAgents(ap);
    const now = Date.now();
    let state: AutoPilotStatus['state'] = 'idle';
    let label = 'در حال آماده‌سازی بازوهای خودکار';
    if (cfg.app.paused) { state = 'disabled'; label = 'توقف کامل فعال است — همهٔ بازوها متوقف‌اند'; }
    else if (!ap.enabled) { state = 'disabled'; label = 'خلبان خودکار خاموش است'; }
    else if (builds.length && research) {
      state = 'working';
      label = `${builds.length} بازوی ساخت فعال (${buildViews.map(item => `${item.appName} ${item.percent}٪`).join(' · ')}) + پژوهش فعال`;
    } else if (builds.length) {
      state = 'building';
      label = buildViews.map(item => `در حال ساخت ${item.appName} — ${item.percent}٪`).join(' · ');
    } else if (research) {
      state = 'researching';
      label = `در حال کشف و اعتبارسنجی ایده (${research.phase})`;
    } else if (this.lastError) {
      state = 'error';
      label = `خطای آخر: ${this.lastError.slice(0, 120)}`;
    } else if (now - this.updatedAt < 60_000) {
      label = 'در حال جستجوی ایدهٔ بعدی با امتیاز بالای ' + ap.minScore;
    }
    const paused = Boolean(cfg.app.paused);
    return {
      enabled: ap.enabled && !paused,
      minScore: ap.minScore,
      autoResearch: ap.autoResearch,
      autoApprove: ap.autoApprove,
      maxConcurrentBuilds,
      configuredMaxConcurrentBuilds: normalizeBuildAgents(ap.maxConcurrentBuilds),
      autoScale: ap.autoScale !== false,
      recommendedAgents: profile.recommendedAgents,
      state,
      label,
      currentResearch: research ? {
        id: research.id, status: research.status, phase: research.phase, title: research.title,
        candidates: Number((research.counters as { candidates?: number })?.candidates || 0),
      } : null,
      currentBuild: buildViews[0] || null,
      currentBuilds: buildViews,
      buildSlots: { active: builds.length, max: maxConcurrentBuilds },
      researchSlot: { active: Boolean(research) },
      lastResearchAt: this.lastResearchAt || null,
      lastBuildId: this.lastBuildId,
      lastError: this.lastError,
      updatedAt: this.updatedAt,
    };
  }

  private pickCandidate(minScore: number): CandidateRecord | null {
    const items = listCandidates({ limit: 200, sort: 'score' }).filter(candidate => {
      if (candidate.totalScore < minScore || !['approved', 'new'].includes(candidate.status)) return false;
      const attempts = listBuilds(300).filter(build => build.candidateId === candidate.id);
      // Never rebuild something completed or already running.
      if (attempts.some(build => ['completed', 'queued', 'planning', 'scaffolding', 'coding', 'building'].includes(build.status))) return false;
      // Failed ideas get at most one automatic retry; after that move on to a fresh idea.
      const failures = attempts.filter(build => build.status === 'failed').length;
      return failures < 3;
    });
    // Prefer owner-approved; otherwise highest score.
    return items.sort((a, b) => {
      const pa = a.status === 'approved' ? 0 : 1;
      const pb = b.status === 'approved' ? 0 : 1;
      return pa - pb || b.totalScore - a.totalScore;
    })[0] || null;
  }

  private researchQueueBusy(): boolean {
    try {
      return Boolean(getDb().prepare(`SELECT 1 FROM queue_tasks WHERE type='research_cycle' AND status IN ('pending','running') LIMIT 1`).get());
    } catch { return false; }
  }

  private async startResearchArm(ap: ReturnType<ConfigStore['get']>['autopilot'], reason: string): Promise<void> {
    this.lastResearchAt = Date.now();
    try {
      const session = await this.research.start({
        request: ap.niche ? `Autonomous discovery in ${ap.niche}` : 'Autonomous discovery of a validated mobile app opportunity with strong user value, score target above ' + ap.minScore,
        niche: ap.niche || undefined,
      });
      addEvent(session.id, 'autopilot', 'info', `بازوی پژوهش خودکار شروع کرد: ${reason}. حد امتیاز ساخت ${ap.minScore} از ۱۰۰ است.`);
      audit('autopilot', 'autopilot.research_started', `${session.id} · ${reason}`);
      this.lastError = null;
      this.updatedAt = Date.now();
      this.emit(true);
    } catch (err) {
      this.lastError = (err as Error).message;
      this.updatedAt = Date.now();
      logger.warn('autopilot research arm could not start', { error: this.lastError });
      this.emit(true);
    }
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const cfg = this.configStore.get();
      if (cfg.app.paused) { this.emit(); return; }
      const ap = cfg.autopilot;
      if (!ap.enabled) { this.emit(); return; }
      this.updatedAt = Date.now();
      const configuredMaxBuilds = effectiveBuildAgents(ap);
      this.queue?.setBuildConcurrency(configuredMaxBuilds);
      // Memory/swap guard using user-configured limits: keep building back-to-back, but slow down under pressure.
      const snap = this.resources?.getLatest() || this.resources?.sampleOnce();
      const availableMb = Number(snap?.availableMb ?? 99999);
      const swapPercent = Number(snap?.swapPercent ?? 0);
      const warningMb = Number(cfg.resources.warningAvailableMb || 1400);
      const criticalMb = Number(cfg.resources.criticalAvailableMb || 800);
      const critical = snap?.level === 'critical' || availableMb < criticalMb || swapPercent >= 90;
      const pressured = snap?.level === 'warning' || availableMb < warningMb || swapPercent >= 70;
      if (critical) {
        this.lastError = `رم/سواپ بحرانی (${availableMb}MB آزاد، سواپ ${swapPercent}٪)؛ شروع ساخت جدید موقتاً متوقف است`;
        this.emit();
        return;
      }
      const maxBuilds = pressured ? 1 : configuredMaxBuilds;

      // Arm 1 — research: always keep exactly one research cycle in flight (never blocked by builds).
      if (ap.autoResearch) {
        const research = activeSession();
        if (research) {
          this.lastResearchAt = this.lastResearchAt || research.createdAt;
        } else if (!this.researchQueueBusy()) {
          const cooldownMs = this.lastError ? 90_000 : 4_000;
          if (Date.now() - this.lastResearchAt >= cooldownMs) {
            void this.startResearchArm(ap, 'کشف پیوستهٔ ایدهٔ جدید در کنار ساخت');
          }
        }
      }

      // Arms 2 & 3 — build: fill up to maxBuilds slots back-to-back with different ideas.
      let started = 0;
      while (activeBuilds().length < maxBuilds) {
        const candidate = this.pickCandidate(ap.minScore);
        if (!candidate) break;
        try {
          if (candidate.status !== 'approved' && ap.autoApprove) {
            updateCandidateStatus(candidate.id, 'approved');
            audit('autopilot', 'autopilot.auto_approved', `${candidate.id} · ${candidate.title} · ${candidate.totalScore}`);
          }
          const created = this.builds.start(candidate.id, { auto: true });
          this.lastBuildId = created.id;
          this.lastError = null;
          this.updatedAt = Date.now();
          audit('autopilot', 'autopilot.build_started', `${created.id} · ${candidate.title} (${candidate.totalScore})`);
          started++;
        } catch (err) {
          this.lastError = (err as Error).message;
          logger.warn('autopilot build arm could not start', { candidateId: candidate.id, error: this.lastError });
          break;
        }
      }

      this.emit(started > 0);
    } finally {
      this.ticking = false;
    }
  }
}
