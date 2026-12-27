export type PageKey = 'overview' | 'hunter' | 'history' | 'opportunities' | 'builds' | 'apps' | 'evolution' | 'requests' | 'telegram' | 'network' | 'resources' | 'settings';

export interface ResourceSnapshot {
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
  browser: { rssMb: number; count: number };
  opencode: { rssMb: number; count: number };
  processCount: number;
  level: 'normal' | 'warning' | 'critical';
  levelReason: string;
  canScheduleHeavy: boolean;
  queueSize: number;
  concurrencyLimit: number;
  thresholds: {
    warningAvailableMb: number;
    criticalAvailableMb: number;
    recoveryAvailableMb: number;
    monitorIntervalMs: number;
    maxConcurrentResearch: number;
    browserIdleShutdownMs: number;
  };
  recommendations: string[];
}

export type SessionStatus = 'queued' | 'running' | 'paused' | 'stopped' | 'completed' | 'failed';
export type CandidateStatus = 'new' | 'approved' | 'rejected' | 'needs_more' | 'built' | 'revisit';

export interface ResearchSession {
  id: string;
  title: string;
  query: string;
  status: SessionStatus;
  phase: string;
  phaseIndex: number;
  options: Record<string, unknown>;
  counters: Record<string, number>;
  opencodeSessionId: string;
  summary: string;
  error: string;
  startedAt: number | null;
  finishedAt: number | null;
  createdAt: number;
  updatedAt: number;
  sourceCount?: number;
  candidateCount?: number;
}

export interface Competitor {
  id: string;
  candidateId: string;
  store: 'myket' | 'cafebazaar' | 'google_play' | string;
  appId: string;
  name: string;
  developer: string;
  url: string;
  installsText: string;
  rating: number | null;
  reviewsText: string;
  updatedText: string;
  description: string;
  weaknesses: string;
  screenshots: string[];
  fetchedAt: number;
  meta: Record<string, unknown>;
}

export interface Source {
  id: string;
  sessionId: string;
  url: string;
  title: string;
  sourceType: string;
  publishedAt: string;
  fetchedAt: number;
  status: string;
  httpStatus: number | null;
  excerpt: string;
  meta: Record<string, unknown>;
}

export interface ScoreComponent { score: number; max: number; reason: string }
export interface ScoreBreakdown {
  components: Record<string, ScoreComponent>;
  total: number;
  confidence: 'high' | 'medium' | 'low';
  confidenceReason: string;
}

export interface Candidate {
  id: string;
  sessionId: string;
  title: string;
  normalized: string;
  concept: string;
  problem: string;
  targetUsers: string;
  solution: string;
  gaps: string;
  differentiators: string;
  complexity: 'EASY' | 'MEDIUM' | 'HARD' | string;
  monetization: Record<string, unknown>;
  score: Partial<ScoreBreakdown>;
  totalScore: number;
  confidence: string;
  evidence: unknown[];
  status: CandidateStatus;
  reportMdPath: string;
  reportJsonPath: string;
  competitorCount?: number;
  competitorCounts?: { myket: number; cafebazaar: number; google_play: number };
  createdAt: number;
  updatedAt: number;
  competitors?: Competitor[];
  sources?: Source[];
  sessionTitle?: string;
}

export interface ResearchEvent {
  id: number;
  sessionId?: string;
  ts: number;
  phase: string;
  type: string;
  message: string;
  data: Record<string, unknown>;
}

export interface ProxyHealth {
  ok: boolean;
  protocol: 'http' | 'socks5';
  host: string;
  port: number;
  checkedAt: number;
  latencyMs: number | null;
  exitIp: string | null;
  error: string | null;
  consecutiveFailures: number;
}

export interface OpencodeConnection {
  ok: boolean;
  serviceOnline: boolean;
  authOk: boolean;
  version: string | null;
  latencyMs: number | null;
  baseUrl: string;
  source: string;
  modelAvailable: boolean;
  providerAvailable: boolean;
  modelId: string;
  providerId: string;
  modelsSeen: number;
  error: string | null;
}

export interface TelegramStatus {
  configured: boolean;
  enabled: boolean;
  running: boolean;
  botUsername: string | null;
  ownerConfigured: boolean;
  lastPollAt: number | null;
  lastError: string | null;
  updatesReceived: number;
  commandsHandled: number;
  proxy: string;
}

export interface AppConfig {
  version: number;
  app: { setupComplete: boolean; setupStep: number; installedAt: number; ownerName: string };
  server: { host: string; port: number };
  opencode: {
    autoDiscover: boolean; baseUrl: string; username: string; provider: string; model: string;
    variant: string; agent: string; timeoutMs: number; analysisTimeoutMs: number; hasPassword?: boolean;
  };
  telegram: {
    enabled: boolean; ownerUserId: string; pollTimeoutSec: number;
    hasBotToken?: boolean; botTokenMasked?: string;
    notify: { progress: boolean; reports: boolean; errors: boolean; resources: boolean; network: boolean };
  };
  network: {
    protocol: 'http' | 'socks5'; host: string; port: number; autoDetect: boolean; timeoutMs: number;
    healthIntervalMs: number; proxyRequired: boolean; storePolicy: 'direct' | 'proxy'; directDomains: string[];
    hasAuth?: boolean;
  };
  resources: {
    warningAvailableMb: number; criticalAvailableMb: number; recoveryAvailableMb: number;
    monitorIntervalMs: number; maxConcurrentResearch: number; browserIdleShutdownMs: number;
  };
  research: {
    maxQueries: number; maxSources: number; maxCandidates: number; cycleTimeoutMin: number;
    fastCycle: boolean; locales: string[]; niche: string; useBrowser: boolean;
  };
  arion: {
    enabled: boolean; baseUrl: string; autoRegister: boolean; autoSchema: boolean;
    defaultCategory: 'game' | 'utility' | 'productivity' | 'lifestyle' | 'education' | 'finance' | 'health' | 'social' | 'entertainment' | 'other';
    hasCredentials?: boolean; ownerUsername?: string;
  };
  autopilot?: { enabled: boolean; minScore: number; autoResearch: boolean; autoApprove: boolean; maxConcurrentBuilds: number; autoScale?: boolean; niche: string };
  evolution?: { enabled: boolean; intervalHours: number; researchTrends: boolean };
  myket?: { enabled: boolean; baseUrl: string; deployArm: boolean; autoSubmitForReview: boolean; autoSyncProducts: boolean; hasPanelCredentials?: boolean; panelUsername?: string };
  ui: { theme: string; reduceMotion: boolean };
}

export interface ArionTestResult {
  ok: boolean;
  baseUrl: string;
  authenticated: boolean;
  owner: { username: string | null; name: string | null } | null;
  appCount: number | null;
  error: string | null;
}

export interface ArionStatus {
  enabled: boolean;
  baseUrl: string;
  autoRegister: boolean;
  autoSchema: boolean;
  defaultCategory: string;
  hasCredentials: boolean;
  ownerUsername: string;
  connection: ArionTestResult | null;
}

export interface SystemProfile {
  platform: string;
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
  recommendedThresholds: { warningAvailableMb: number; criticalAvailableMb: number; recoveryAvailableMb: number };
  reasoning: string;
  detectedAt: number;
}

export interface Overview {
  core: { version: string; status: string; pid: number; uptimeSec: number; startedAt: number; setupComplete: boolean; paused?: boolean };
  model: { provider: string; model: string; variant: string; connected: boolean; version: string | null; error: string | null };
  opencode: OpencodeConnection;
  network: { health: ProxyHealth | null; proxy: string; psiphonProcess: boolean; storePolicy: string };
  telegram: TelegramStatus;
  resource: ResourceSnapshot;
  research: ResearchSession | null;
  queue: { pending: number; running: number; size: number };
  stats: { candidates: number; approved: number; rejected: number; avgScore: number; sessions: number };
  latestIdeas: Candidate[];
  latestBuild?: BuildRecord | null;
  buildStats?: { total: number; active: number; completed: number; failed: number };
  recentEvents: Array<ResearchEvent & { sessionId: string }>;
  browser: { available: boolean; running: boolean; profile: string };
  autopilot?: AutoPilotStatus;
  deploy?: DeployStatus;
  requests?: { total: number; pending: number; answered: number; skipped: number };
  evolution?: { enabled: boolean; version: number; updatedAt: string | null; summary: string; running: boolean; lastError: string | null };
  system?: SystemProfile;
  setup: { setupComplete: boolean; setupStep: number; installedAt: number; ownerName: string; paused?: boolean };
}

export interface DiagnosticCheck {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail' | 'skip';
  detail: string;
  durationMs?: number;
}

export interface Diagnostics {
  machine: {
    hostname: string; platform: string; release: string; kernel: string;
    cpu: { model: string; cores: number };
    memory: { totalMb: number; availableMb: number; swapTotalMb: number; swapUsedMb: number };
    disk: { path: string; totalGb: number; freeGb: number; usedPercent: number };
    gpu: string[]; node: string;
    opencode: { path: string; version: string };
    browsers: string[];
    psiphon: { processRunning: boolean; readableConfig: string | null; ports: Record<string, number> };
    display: { DISPLAY: string; WAYLAND_DISPLAY: string };
  };
  checks: DiagnosticCheck[];
  summary: { pass: number; warn: number; fail: number };
  generatedAt: string;
  writtenTo: string;
}

export interface DetectedProxy { protocol: 'http' | 'socks5'; host: string; port: number; latencyMs: number | null; exitIp: string | null; source: string }

export interface LeakTest {
  passed: boolean;
  proxiedExitIp: string | null;
  directExitIp: string | null;
  proxyCheckOk: boolean;
  directCheckOk: boolean;
  distinctExitIps: boolean | null;
  noSilentFallback: boolean;
  proxyOnlyHosts: string[];
  checkedAt: number;
  notes: string[];
}

export type BuildStatus = 'queued' | 'planning' | 'scaffolding' | 'coding' | 'building' | 'completed' | 'failed' | 'cancelled';

export interface BuildPlan {
  appName: string;
  packageName: string;
  tagline?: string;
  targetAudience?: string;
  problem?: string;
  solution?: string;
  coreFeatures?: string[];
  screens?: Array<{ name: string; purpose?: string }>;
  dataStorage?: string;
  monetization?: string;
  permissions?: string[];
  mvpFeatures?: string[];
  acceptanceCriteria?: string[];
  designDirection?: string;
  buildPrompt?: string;
}

export interface BuildRecord {
  id: string;
  candidateId: string;
  candidateTitle?: string;
  candidateScore?: number;
  status: BuildStatus;
  phase: string;
  plan: BuildPlan;
  buildPrompt: string;
  agentPrompt: string;
  workspacePath: string;
  apkPath: string;
  log: string;
  error: string;
  opencodeSessionId: string;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  updatedAt: number;
}

export interface BuildEvent {
  id: number;
  ts: number;
  type: string;
  phase: string;
  message: string;
  data: Record<string, unknown>;
}

export interface TelegramMessage {
  id: number;
  chatId: string;
  userId: string;
  direction: string;
  text: string;
  ts: number;
}

export interface ExportedAppSummary {
  buildId: string;
  appName: string;
  packageName: string;
  version: string;
  builtAt: string;
  folder: string;
  apkBytes: number;
  tagline: string;
  targetAudience: string;
  device: string | null;
  deviceTested: boolean;
  screenshotCount: number;
  hasIcon: boolean;
  hasStoreDescription: boolean;
  plan: BuildPlan;
  store?: { myketUrl?: string; bazaarUrl?: string; googlePlayUrl?: string; published?: boolean; uploadStatus?: string; lastReviewScanAt?: string | null; lastAnalysis?: string; pendingUpdateBuildId?: string };
  updatesCount?: number;
  lastUpdate?: Record<string, unknown> | null;
  arion?: {
    appId?: string;
    baseUrl?: string;
    connectionStatus?: string;
    schemaName?: string;
    packageName?: string;
    redirectUri?: string;
    oauthClientId?: string;
    firstConnectedAt?: string | null;
    lastConnectedAt?: string | null;
    sdkVersion?: string | null;
    appVersion?: string | null;
    modulesVerified?: boolean;
    reportedModules?: string[];
    verifiedModules?: string[];
    pendingModules?: string[];
  } | null;
}

export interface AppsResponse {
  apps: ExportedAppSummary[];
  stats: { total: number; tested: number; screenshots: number; apkBytes: number };
}


export interface AutoPilotBuildView { id: string; appName: string; status: string; phase: string; percent: number; updatedAt: number }
export interface AutoPilotStatus {
  enabled: boolean; minScore: number; autoResearch: boolean; autoApprove: boolean; maxConcurrentBuilds: number;
  configuredMaxConcurrentBuilds?: number; autoScale?: boolean; recommendedAgents?: number;
  state: string; label: string;
  currentResearch: { id: string; status: string; phase: string; title: string; candidates: number } | null;
  currentBuild: AutoPilotBuildView | null; currentBuilds: AutoPilotBuildView[];
  buildSlots: { active: number; max: number }; researchSlot: { active: boolean };
  lastResearchAt: number | null; lastBuildId: string | null; lastError: string | null; updatedAt: number;
}
export interface DeployStatus {
  enabled: boolean; autoSubmitForReview: boolean; hasPanelCredentials: boolean;
  activeBuildId: string | null; lastQueuedBuildId: string | null; lastRunAt: number | null;
  lastResult: { buildId: string; ok: boolean; stage: string; message: string; at: number } | null;
  lastError: string | null; pending: number;
}
export interface EvolutionGenome {
  version: number; updatedAt: string | null; summary: string;
  designTrends: string[]; uiChecklist: string[]; logicChecklist: string[]; ideaPrinciples: string[]; promptDirectives: string[];
  sources: Array<{ title: string; url: string }>;
  lessons: Array<{ at: string; ok: boolean; appName: string; summary: string }>;
  history: Array<{ version: number; at: string; summary: string; reason: string }>;
}
export interface EvolutionStatus {
  enabled: boolean; intervalHours: number; researchTrends: boolean; running: boolean;
  lastError: string | null; lastRunAt: number | null; nextRunAt: number | null; activeResearch: boolean; genome: EvolutionGenome;
}
export interface RequestField { key: string; label: string; type: 'text' | 'password' | 'textarea' | 'url'; required: boolean; placeholder?: string }
export interface SecretRequest {
  id: string; createdAt: number; updatedAt: number; provider: string; title: string; reason: string;
  appName: string; packageName: string; buildId?: string; status: 'pending' | 'answered' | 'skipped';
  fields: RequestField[]; preview?: Record<string, string>; answeredAt?: number; answerNote?: string;
}
