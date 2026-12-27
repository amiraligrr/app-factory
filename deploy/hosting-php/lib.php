<?php
// AppFactory AI — PHP/MySQL Central Server library (shared hosting deployment)
$CFG = require __DIR__ . '/config.php';
date_default_timezone_set($CFG['timezone'] ?? 'Asia/Tehran');

class ApiError extends Exception {
    public int $httpStatus;
    public string $errCode;
    public function __construct(string $message, int $status = 400, string $code = 'bad_request') {
        parent::__construct($message);
        $this->httpStatus = $status;
        $this->errCode = $code;
    }
}

function cfg(string $key, $default = null) {
    global $CFG;
    return $CFG[$key] ?? $default;
}

function pdo(): PDO {
    static $db = null;
    if ($db instanceof PDO) return $db;
    global $CFG;
    $db = new PDO($CFG['db_dsn'], $CFG['db_user'], $CFG['db_pass'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    init_db($db);
    return $db;
}

function now_ms(): int { return (int) floor(microtime(true) * 1000); }
function uid(string $prefix): string { return $prefix . '_' . base_convert((string) now_ms(), 10, 36) . bin2hex(random_bytes(4)); }
function jenc($value): string { return json_encode($value ?? null, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); }
function jdec($raw, $fallback = []) {
    if (!is_string($raw) || $raw === '') return $fallback;
    $v = json_decode($raw, true);
    return is_array($v) ? $v : $fallback;
}
function json_out($data, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo jenc($data);
    exit;
}
function api_error(string $message, int $status = 400, string $code = 'bad_request'): void {
    json_out(['error' => ['message' => $message, 'code' => $code]], $status);
}
function read_json_body(): array {
    $raw = file_get_contents('php://input');
    if (!$raw) return [];
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}
function bearer_or_header(string $name): string {
    $key = 'HTTP_' . strtoupper(str_replace('-', '_', $name));
    if (!empty($_SERVER[$key])) return trim((string) $_SERVER[$key]);
    if ($name === 'authorization' && !empty($_SERVER['HTTP_AUTHORIZATION'])) {
        $v = trim((string) $_SERVER['HTTP_AUTHORIZATION']);
        if (stripos($v, 'Bearer ') === 0) return trim(substr($v, 7));
        return $v;
    }
    return '';
}
function start_session(): void {
    if (session_status() === PHP_SESSION_ACTIVE) return;
    session_set_cookie_params([
        'lifetime' => 0, 'path' => '/', 'httponly' => true,
        'secure' => (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'), 'samesite' => 'Lax',
    ]);
    session_name('AFSESSID');
    session_start();
}
function is_owner(): bool {
    start_session();
    return !empty($_SESSION['af_owner']) && $_SESSION['af_owner'] === cfg('owner_user');
}
function require_owner(): void {
    if (!is_owner()) api_error('برای دسترسی به داشبورد ابتدا وارد شوید.', 401, 'unauthorized');
}

function default_config(): array {
    return [
        'version' => 1,
        'app' => ['setupComplete' => true, 'setupStep' => 10, 'installedAt' => now_ms(), 'ownerName' => 'Amiraligrr', 'paused' => false],
        'server' => ['host' => '127.0.0.1', 'port' => 4781],
        'opencode' => ['autoDiscover' => true, 'baseUrl' => '', 'username' => 'opencode', 'provider' => 'opencode-go', 'model' => 'deepseek-v4.1-flash', 'variant' => 'low', 'agent' => 'appfactory-analyst', 'timeoutMs' => 300000, 'analysisTimeoutMs' => 600000, 'hasPassword' => false],
        'telegram' => ['enabled' => false, 'ownerUserId' => '', 'notify' => ['progress' => true, 'reports' => true, 'errors' => true, 'resources' => false, 'network' => true], 'pollTimeoutSec' => 25],
        'network' => ['protocol' => 'http', 'host' => '127.0.0.1', 'port' => 8081, 'autoDetect' => true, 'timeoutMs' => 20000, 'healthIntervalMs' => 120000, 'proxyRequired' => false, 'storePolicy' => 'direct', 'directDomains' => ['myket.ir', 'cafebazaar.ir', 'localhost', '127.0.0.1']],
        'resources' => ['warningAvailableMb' => 1400, 'criticalAvailableMb' => 800, 'recoveryAvailableMb' => 2000, 'monitorIntervalMs' => 5000, 'maxConcurrentResearch' => 1, 'browserIdleShutdownMs' => 600000],
        'research' => ['maxQueries' => 8, 'maxSources' => 24, 'maxCandidates' => 4, 'cycleTimeoutMin' => 40, 'fastCycle' => false, 'locales' => ['en', 'fa'], 'niche' => '', 'useBrowser' => false],
        'build' => ['autoStartOnApprove' => true, 'androidSdkPath' => '', 'timeoutMs' => 1800000, 'maxAttempts' => 1, 'minSdk' => 26, 'proxyHost' => '127.0.0.1', 'proxyPort' => 8081, 'runnerUrl' => '', 'maxFixRounds' => 2],
        'arion' => ['enabled' => true, 'baseUrl' => 'https://arion.amiraligrr.ir/api/v1', 'autoRegister' => true, 'autoSchema' => true, 'defaultCategory' => 'utility', 'hasCredentials' => false, 'ownerUsername' => ''],
        'autopilot' => ['enabled' => true, 'minScore' => 50, 'autoResearch' => true, 'autoApprove' => true, 'maxConcurrentBuilds' => 4, 'autoScale' => true, 'niche' => ''],
        'evolution' => ['enabled' => true, 'intervalHours' => 4, 'researchTrends' => true],
        'myket' => ['enabled' => true, 'baseUrl' => 'https://developer.myket.ir', 'deployArm' => true, 'autoSubmitForReview' => true, 'autoSyncProducts' => false, 'hasPanelCredentials' => false],
        'ui' => ['theme' => 'midnight', 'reduceMotion' => false],
        'distributed' => ['enabled' => true, 'autoSchedule' => true, 'leaseMs' => 1800000, 'heartbeatTimeoutMs' => 75000, 'safetyMarginPercent' => 15, 'enrollmentTokenTtlHours' => 24],
    ];
}
function deep_merge(array $a, array $b): array {
    foreach ($b as $k => $v) {
        if (is_array($v) && isset($a[$k]) && is_array($a[$k])) $a[$k] = deep_merge($a[$k], $v);
        else $a[$k] = $v;
    }
    return $a;
}
function get_config(): array {
    $stored = jdec(meta_get('config_json', ''), []);
    $cfg = deep_merge(default_config(), $stored);
    $cfg['app']['ownerName'] = $cfg['app']['ownerName'] ?: 'Amiraligrr';
    $cfg['app']['setupComplete'] = true;
    return $cfg;
}
function save_config(array $patch): array {
    $cfg = deep_merge(get_config(), $patch);
    meta_set('config_json', jenc($cfg));
    return $cfg;
}

function init_db(PDO $db): void {
    $tables = [
        "CREATE TABLE IF NOT EXISTS af_meta (k VARCHAR(100) PRIMARY KEY, v LONGTEXT NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS af_workers (
            id VARCHAR(80) PRIMARY KEY, name VARCHAR(120) NOT NULL DEFAULT '', hostname VARCHAR(120) NOT NULL DEFAULT '',
            platform VARCHAR(40) NOT NULL DEFAULT '', os_name VARCHAR(80) NOT NULL DEFAULT '', os_version VARCHAR(120) NOT NULL DEFAULT '',
            arch VARCHAR(40) NOT NULL DEFAULT '', agent_version VARCHAR(40) NOT NULL DEFAULT '',
            token_hash CHAR(64) NOT NULL, token_prefix VARCHAR(24) NOT NULL DEFAULT '',
            status VARCHAR(30) NOT NULL DEFAULT 'offline', roles_json LONGTEXT NOT NULL,
            hardware_json LONGTEXT NOT NULL, telemetry_json LONGTEXT NOT NULL, capacity_json LONGTEXT NOT NULL,
            max_opencode INT NOT NULL DEFAULT 0, tested_max_opencode INT NOT NULL DEFAULT 0, active_opencode INT NOT NULL DEFAULT 0,
            active_role VARCHAR(60) NOT NULL DEFAULT '', current_tasks_json LONGTEXT NOT NULL, error VARCHAR(500) NOT NULL DEFAULT '',
            remote_addr VARCHAR(120) NOT NULL DEFAULT '', registered_at BIGINT NOT NULL, last_heartbeat BIGINT NULL,
            token_rotated_at BIGINT NULL, revoked_at BIGINT NULL, updated_at BIGINT NOT NULL,
            KEY idx_workers_status (status, last_heartbeat)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS af_worker_heartbeats (
            id BIGINT AUTO_INCREMENT PRIMARY KEY, worker_id VARCHAR(80) NOT NULL, ts BIGINT NOT NULL,
            cpu_percent DOUBLE NOT NULL DEFAULT 0, total_mb INT NOT NULL DEFAULT 0, available_mb INT NOT NULL DEFAULT 0,
            opencode_rss_mb INT NOT NULL DEFAULT 0, active_opencode INT NOT NULL DEFAULT 0, disk_free_gb DOUBLE NULL,
            load_json LONGTEXT NOT NULL, KEY idx_whb (worker_id, ts)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS af_enrollment_tokens (
            id VARCHAR(80) PRIMARY KEY, token_hash CHAR(64) NOT NULL UNIQUE, label VARCHAR(160) NOT NULL DEFAULT '',
            created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL, used_at BIGINT NULL, used_by VARCHAR(80) NULL, revoked_at BIGINT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS af_network_tasks (
            id VARCHAR(80) PRIMARY KEY, project_id VARCHAR(80) NOT NULL DEFAULT '', role VARCHAR(60) NOT NULL,
            title VARCHAR(240) NOT NULL DEFAULT '', prompt LONGTEXT NOT NULL, payload_json LONGTEXT NOT NULL,
            required_roles_json LONGTEXT NOT NULL, resource_class VARCHAR(20) NOT NULL DEFAULT 'light',
            priority INT NOT NULL DEFAULT 50, status VARCHAR(24) NOT NULL DEFAULT 'queued', worker_id VARCHAR(80) NOT NULL DEFAULT '',
            lease_until BIGINT NULL, claimed_at BIGINT NULL, started_at BIGINT NULL, finished_at BIGINT NULL,
            progress INT NOT NULL DEFAULT 0, result_json LONGTEXT NOT NULL, error VARCHAR(1000) NOT NULL DEFAULT '',
            attempts INT NOT NULL DEFAULT 0, max_attempts INT NOT NULL DEFAULT 2, run_after BIGINT NOT NULL DEFAULT 0,
            depends_on_json LONGTEXT NOT NULL, idempotency_key VARCHAR(200) NULL, source VARCHAR(60) NOT NULL DEFAULT 'central',
            created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL,
            UNIQUE KEY idx_nt_idem (idempotency_key), KEY idx_nt_claim (status, priority, created_at), KEY idx_nt_worker (worker_id, status), KEY idx_nt_project (project_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS af_projects (
            id VARCHAR(80) PRIMARY KEY, candidate_id VARCHAR(100) NOT NULL DEFAULT '', build_id VARCHAR(100) NOT NULL DEFAULT '',
            package_name VARCHAR(160) NOT NULL DEFAULT '', app_name VARCHAR(160) NOT NULL DEFAULT '', title VARCHAR(200) NOT NULL DEFAULT '',
            status VARCHAR(40) NOT NULL DEFAULT 'idea', stage VARCHAR(80) NOT NULL DEFAULT '', source_node_id VARCHAR(100) NOT NULL DEFAULT 'central',
            original_idea LONGTEXT NOT NULL, improved_idea LONGTEXT NOT NULL, problem LONGTEXT NOT NULL, solution LONGTEXT NOT NULL,
            target_audience LONGTEXT NOT NULL, features_json LONGTEXT NOT NULL, design_json LONGTEXT NOT NULL, plan_json LONGTEXT NOT NULL,
            monetization_json LONGTEXT NOT NULL, pricing_json LONGTEXT NOT NULL, arion_json LONGTEXT NOT NULL, myket_json LONGTEXT NOT NULL,
            qa_json LONGTEXT NOT NULL, store_json LONGTEXT NOT NULL, screenshots_json LONGTEXT NOT NULL, workers_json LONGTEXT NOT NULL,
            workspace_ref LONGTEXT NOT NULL, artifact_refs_json LONGTEXT NOT NULL, metadata_json LONGTEXT NOT NULL,
            score INT NOT NULL DEFAULT 0, version INT NOT NULL DEFAULT 1, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, synced_at BIGINT NULL,
            KEY idx_proj_status (status, updated_at), KEY idx_proj_pkg (package_name), KEY idx_proj_cand (candidate_id), KEY idx_proj_build (build_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS af_project_events (
            id BIGINT AUTO_INCREMENT PRIMARY KEY, project_id VARCHAR(80) NOT NULL, ts BIGINT NOT NULL,
            type VARCHAR(60) NOT NULL DEFAULT 'info', stage VARCHAR(80) NOT NULL DEFAULT '', message VARCHAR(1200) NOT NULL DEFAULT '',
            data_json LONGTEXT NOT NULL, node_id VARCHAR(100) NOT NULL DEFAULT 'central', external_key VARCHAR(160) NULL,
            KEY idx_pe (project_id, id), UNIQUE KEY idx_pe_ext (external_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS af_qa_reports (
            id VARCHAR(80) PRIMARY KEY, project_id VARCHAR(80) NOT NULL DEFAULT '', build_id VARCHAR(100) NOT NULL DEFAULT '',
            worker_id VARCHAR(80) NOT NULL DEFAULT '', status VARCHAR(30) NOT NULL DEFAULT 'pending', summary VARCHAR(1200) NOT NULL DEFAULT '',
            checks_json LONGTEXT NOT NULL, screenshots_json LONGTEXT NOT NULL, created_at BIGINT NOT NULL, KEY idx_qa (project_id, created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS af_task_artifacts (
            id BIGINT AUTO_INCREMENT PRIMARY KEY, task_id VARCHAR(80) NOT NULL, project_id VARCHAR(80) NOT NULL DEFAULT '',
            worker_id VARCHAR(80) NOT NULL DEFAULT '', kind VARCHAR(24) NOT NULL, name VARCHAR(200) NOT NULL,
            bytes BIGINT NOT NULL DEFAULT 0, sha256 CHAR(64) NOT NULL DEFAULT '', storage_path VARCHAR(500) NOT NULL DEFAULT '',
            created_at BIGINT NOT NULL, KEY idx_ta (task_id), KEY idx_ta_proj (project_id, kind)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS af_sessions (
            id VARCHAR(100) PRIMARY KEY, title VARCHAR(240) NOT NULL DEFAULT '', query LONGTEXT NOT NULL, status VARCHAR(30) NOT NULL DEFAULT 'completed',
            phase VARCHAR(60) NOT NULL DEFAULT 'completed', summary LONGTEXT NOT NULL, counters_json LONGTEXT NOT NULL,
            source_node_id VARCHAR(100) NOT NULL DEFAULT 'central', created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS af_candidates (
            id VARCHAR(100) PRIMARY KEY, session_id VARCHAR(100) NOT NULL DEFAULT '', title VARCHAR(240) NOT NULL DEFAULT '',
            normalized VARCHAR(240) NOT NULL DEFAULT '', concept LONGTEXT NOT NULL, problem LONGTEXT NOT NULL, target_users LONGTEXT NOT NULL,
            solution LONGTEXT NOT NULL, gaps LONGTEXT NOT NULL, differentiators LONGTEXT NOT NULL, complexity VARCHAR(40) NOT NULL DEFAULT 'MEDIUM',
            monetization_json LONGTEXT NOT NULL, score_json LONGTEXT NOT NULL, total_score INT NOT NULL DEFAULT 0, confidence VARCHAR(30) NOT NULL DEFAULT 'medium',
            evidence_json LONGTEXT NOT NULL, status VARCHAR(30) NOT NULL DEFAULT 'new', source_node_id VARCHAR(100) NOT NULL DEFAULT 'central',
            created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, KEY idx_cand_score (total_score), KEY idx_cand_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS af_sync_log (
            id BIGINT AUTO_INCREMENT PRIMARY KEY, worker_id VARCHAR(80) NOT NULL DEFAULT '', direction VARCHAR(20) NOT NULL DEFAULT 'in',
            entity VARCHAR(40) NOT NULL DEFAULT '', count INT NOT NULL DEFAULT 0, ts BIGINT NOT NULL, detail LONGTEXT NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
    ];
    foreach ($tables as $sql) $db->exec($sql);
    try {
        $cols = $db->query('SHOW COLUMNS FROM af_project_events')->fetchAll();
        $names = array_column($cols, 'Field');
        if (!in_array('external_key', $names, true)) {
            $db->exec('ALTER TABLE af_project_events ADD COLUMN external_key VARCHAR(160) NULL, ADD UNIQUE KEY idx_pe_ext (external_key)');
        }
    } catch (Throwable $e) { /* ignore */ }
    $st = $db->prepare('SELECT v FROM af_meta WHERE k=?'); $st->execute(['config_json']);
    if (!$st->fetch()) $db->prepare('INSERT INTO af_meta(k,v) VALUES(?,?)')->execute(['config_json', jenc(default_config())]);
}

function meta_get(string $key, $default = null) {
    $st = pdo()->prepare('SELECT v FROM af_meta WHERE k=?');
    $st->execute([$key]);
    $row = $st->fetch();
    return $row ? $row['v'] : $default;
}
function meta_set(string $key, string $value): void {
    $st = pdo()->prepare('INSERT INTO af_meta(k,v) VALUES(?,?) ON DUPLICATE KEY UPDATE v=VALUES(v)');
    $st->execute([$key, $value]);
}

// ---------- mapping ----------
function map_worker(array $r): array {
    $timeout = (int) (get_config()['distributed']['heartbeatTimeoutMs'] ?? 75000);
    $last = $r['last_heartbeat'] === null ? null : (int) $r['last_heartbeat'];
    $revoked = $r['revoked_at'] !== null;
    $online = !$revoked && $last !== null && (now_ms() - $last) <= $timeout;
    return [
        'id' => $r['id'], 'name' => $r['name'] ?: ($r['hostname'] ?: $r['id']), 'hostname' => $r['hostname'],
        'platform' => $r['platform'], 'osName' => $r['os_name'], 'osVersion' => $r['os_version'], 'arch' => $r['arch'],
        'agentVersion' => $r['agent_version'], 'tokenPrefix' => $r['token_prefix'],
        'status' => $revoked ? 'revoked' : ($online ? $r['status'] : 'offline'),
        'roles' => jdec($r['roles_json'], []), 'hardware' => jdec($r['hardware_json'], []),
        'telemetry' => jdec($r['telemetry_json'], []), 'capacity' => jdec($r['capacity_json'], []),
        'maxOpencode' => (int) $r['max_opencode'], 'testedMaxOpencode' => (int) $r['tested_max_opencode'],
        'activeOpencode' => (int) $r['active_opencode'], 'currentRole' => $r['active_role'],
        'currentTasks' => jdec($r['current_tasks_json'], []), 'error' => $r['error'],
        'registeredAt' => (int) $r['registered_at'], 'lastHeartbeat' => $last,
        'tokenRotatedAt' => $r['token_rotated_at'] !== null ? (int) $r['token_rotated_at'] : null,
        'revokedAt' => $r['revoked_at'] !== null ? (int) $r['revoked_at'] : null,
        'updatedAt' => (int) $r['updated_at'], 'online' => $online,
    ];
}
function map_project(array $r): array {
    return [
        'id' => $r['id'], 'candidateId' => $r['candidate_id'], 'buildId' => $r['build_id'], 'packageName' => $r['package_name'],
        'appName' => $r['app_name'], 'title' => $r['title'], 'status' => $r['status'], 'stage' => $r['stage'],
        'sourceNodeId' => $r['source_node_id'], 'originalIdea' => $r['original_idea'], 'improvedIdea' => $r['improved_idea'],
        'problem' => $r['problem'], 'solution' => $r['solution'], 'targetAudience' => $r['target_audience'],
        'features' => jdec($r['features_json'], []), 'design' => jdec($r['design_json'], []),
        'plan' => jdec($r['plan_json'], []), 'monetization' => jdec($r['monetization_json'], []),
        'pricing' => jdec($r['pricing_json'], []), 'arion' => jdec($r['arion_json'], []),
        'myket' => jdec($r['myket_json'], []), 'qa' => jdec($r['qa_json'], []),
        'store' => jdec($r['store_json'], []), 'screenshots' => jdec($r['screenshots_json'], []),
        'workers' => jdec($r['workers_json'], []), 'workspaceRef' => $r['workspace_ref'],
        'artifactRefs' => jdec($r['artifact_refs_json'], []), 'metadata' => jdec($r['metadata_json'], []),
        'score' => (int) $r['score'], 'version' => (int) $r['version'],
        'createdAt' => (int) $r['created_at'], 'updatedAt' => (int) $r['updated_at'],
        'syncedAt' => $r['synced_at'] !== null ? (int) $r['synced_at'] : null,
    ];
}
function map_task(array $r): array {
    return [
        'id' => $r['id'], 'projectId' => $r['project_id'], 'role' => $r['role'], 'title' => $r['title'],
        'prompt' => $r['prompt'], 'payload' => jdec($r['payload_json'], []),
        'requiredRoles' => jdec($r['required_roles_json'], []), 'resourceClass' => $r['resource_class'],
        'priority' => (int) $r['priority'], 'status' => $r['status'], 'workerId' => $r['worker_id'],
        'leaseUntil' => $r['lease_until'] !== null ? (int) $r['lease_until'] : null,
        'claimedAt' => $r['claimed_at'] !== null ? (int) $r['claimed_at'] : null,
        'startedAt' => $r['started_at'] !== null ? (int) $r['started_at'] : null,
        'finishedAt' => $r['finished_at'] !== null ? (int) $r['finished_at'] : null,
        'progress' => (int) $r['progress'], 'result' => jdec($r['result_json'], []),
        'error' => $r['error'], 'attempts' => (int) $r['attempts'], 'maxAttempts' => (int) $r['max_attempts'],
        'dependsOn' => jdec($r['depends_on_json'], []), 'idempotencyKey' => $r['idempotency_key'],
        'source' => $r['source'], 'createdAt' => (int) $r['created_at'], 'updatedAt' => (int) $r['updated_at'],
    ];
}

// ---------- identity / auth ----------
const ALL_ROLES = ['market_research','idea_discovery','idea_validation','product_planning','ui_ux_design','android_development','backend_development','content_generation','qa_testing','screenshot_generation','monetization_setup','store_publishing','maintenance'];
function role_meta(string $role): array {
    $map = [
        'market_research' => ['label' => 'پژوهش بازار', 'class' => 'light'],
        'idea_discovery' => ['label' => 'کشف ایده', 'class' => 'light'],
        'idea_validation' => ['label' => 'اعتبارسنجی ایده', 'class' => 'light'],
        'product_planning' => ['label' => 'برنامه‌ریزی محصول', 'class' => 'medium'],
        'ui_ux_design' => ['label' => 'طراحی UI/UX', 'class' => 'medium'],
        'android_development' => ['label' => 'توسعه اندروید', 'class' => 'heavy'],
        'backend_development' => ['label' => 'توسعه بک‌اند', 'class' => 'medium'],
        'content_generation' => ['label' => 'تولید محتوا', 'class' => 'light'],
        'qa_testing' => ['label' => 'کنترل کیفیت', 'class' => 'medium'],
        'screenshot_generation' => ['label' => 'گرفتن اسکرین‌شات', 'class' => 'heavy'],
        'monetization_setup' => ['label' => 'تنظیم درآمد', 'class' => 'light'],
        'store_publishing' => ['label' => 'انتشار در فروشگاه', 'class' => 'medium'],
        'maintenance' => ['label' => 'نگهداری و بهبود', 'class' => 'light'],
    ];
    return $map[$role] ?? ['label' => $role, 'class' => 'light'];
}

function worker_token_from_request(array $body): string {
    $h = bearer_or_header('x-worker-token');
    if ($h !== '') return $h;
    return (string) ($body['deviceToken'] ?? $body['workerToken'] ?? '');
}
function auth_worker(string $workerId, string $token): array {
    if ($workerId === '' || $token === '') throw new ApiError('Worker credentials missing', 401, 'worker_auth_failed');
    $st = pdo()->prepare('SELECT * FROM af_workers WHERE id=?');
    $st->execute([$workerId]);
    $row = $st->fetch();
    if (!$row) throw new ApiError('Worker not found', 404, 'worker_not_found');
    if ($row['revoked_at'] !== null) throw new ApiError('Worker revoked', 403, 'worker_revoked');
    if (!hash_equals((string) $row['token_hash'], hash('sha256', $token))) throw new ApiError('Invalid worker token', 401, 'worker_auth_failed');
    return $row;
}

function create_enrollment(string $label, int $hours = 24): array {
    $plain = 'enr_' . bin2hex(random_bytes(24));
    $id = uid('enr');
    $now = now_ms();
    $st = pdo()->prepare('INSERT INTO af_enrollment_tokens(id,token_hash,label,created_at,expires_at) VALUES(?,?,?,?,?)');
    $st->execute([$id, hash('sha256', $plain), substr($label, 0, 150), $now, $now + max(1, $hours) * 3600000]);
    return ['id' => $id, 'token' => $plain, 'label' => $label, 'expiresAt' => $now + max(1, $hours) * 3600000, 'hours' => $hours];
}
function list_enrollment(): array {
    $rows = pdo()->query('SELECT * FROM af_enrollment_tokens ORDER BY created_at DESC LIMIT 100')->fetchAll();
    $now = now_ms();
    return array_map(fn($r) => [
        'id' => $r['id'], 'label' => $r['label'], 'createdAt' => (int) $r['created_at'], 'expiresAt' => (int) $r['expires_at'],
        'usedAt' => $r['used_at'] !== null ? (int) $r['used_at'] : null, 'usedBy' => $r['used_by'] ?? '',
        'revokedAt' => $r['revoked_at'] !== null ? (int) $r['revoked_at'] : null,
        'active' => $r['revoked_at'] === null && $r['used_at'] === null && (int) $r['expires_at'] > $now,
    ], $rows);
}

// ---------- pricing engine ----------
function pricing_plan(array $plan, int $score = 55, string $appName = ''): array {
    $tiers = [49000, 69000, 79000, 99000, 119000, 149000, 179000, 199000];
    $features = $plan['mvpFeatures'] ?? $plan['features'] ?? $plan['coreFeatures'] ?? [];
    if (!is_array($features)) $features = [];
    $category = strtolower((string) ($plan['category'] ?? 'utility'));
    $boostMap = ['finance' => 10, 'health' => 9, 'productivity' => 8, 'education' => 7, 'travel' => 7, 'lifestyle' => 6, 'utility' => 6, 'food' => 5, 'social' => 4, 'entertainment' => 3, 'game' => 3];
    $monetization = $plan['monetization'] ?? '';
    $hasIap = is_string($monetization) && preg_match('/خرید|اشتراک|premium|iap|billing|پرداخت/i', $monetization) || (is_array($monetization) && count($monetization) > 0);
    $value = (int) round(max(0, min(100, $score)) * 0.35 + min(10, count($features)) * 3.5 + ($boostMap[$category] ?? 5) + ($hasIap ? 6 : 0));
    if ($value >= 92 || (count($features) >= 8 && $category === 'finance')) {
        return make_pricing(229000, 7, 'با توجه به عمق استثنایی محصول، قیمت ۲۲۹٬۰۰۰ تومان (بالاتر از سقف مرجع) پیشنهاد می‌شود.', $plan, $features, $category);
    }
    if ($value >= 78) { $i = 7; $reason = "ارزش محصول بالا (امتیاز {$score}، " . count($features) . " قابلیت) — بالاترین پلهٔ مرجع."; }
    elseif ($value >= 68) { $i = 6; $reason = 'ویژگی‌های قوی و مخاطب هدف مشخص — پلهٔ ۱۷۹٬۰۰۰ تومان متناسب با ارزش محصول.'; }
    elseif ($value >= 58) { $i = 5; $reason = 'کیفیت و دامنهٔ قابلیت‌ها در سطح متوسط-بالا — پلهٔ ۱۴۹٬۰۰۰ تومان.'; }
    elseif ($value >= 48) { $i = 4; $reason = 'محصول کامل با قابلیت‌های مفید — پلهٔ ۱۱۹٬۰۰۰ تومان.'; }
    elseif ($value >= 38) { $i = 3; $reason = 'ارزش متعادل برای مخاطب عمومی — پلهٔ ۹۹٬۰۰۰ تومان.'; }
    elseif ($value >= 28) { $i = 2; $reason = 'قابلیت‌های پایه و مصرف روزمره — پلهٔ ۷۹٬۰۰۰ تومان.'; }
    elseif ($value >= 18) { $i = 1; $reason = 'محصول سبک با قابلیت‌های محدود — پلهٔ ۶۹٬۰۰۰ تومان.'; }
    else { $i = 0; $reason = 'محصول ساده با هدف جذب اولیه — کمترین پلهٔ مرجع ۴۹٬۰۰۰ تومان.'; }
    return make_pricing($tiers[$i], $i, $reason, $plan, $features, $category);
}
function make_pricing(int $price, int $tier, string $reason, array $plan, array $features, string $category): array {
    $premium = $plan['premiumFeatures'] ?? ['دسترسی کامل به همهٔ قابلیت‌ها', 'حذف تبلیغات', 'خروجی‌های پیشرفته', 'دادهٔ نامحدود'];
    if (!is_array($premium) || !$premium) $premium = ['دسترسی کامل به همهٔ قابلیت‌ها', 'حذف تبلیغات', 'خروجی‌های پیشرفته', 'دادهٔ نامحدود'];
    return [
        'strategy' => 'freemium', 'priceToman' => $price, 'currency' => 'IRT', 'tier' => $tier, 'reason' => $reason,
        'freeFeatures' => array_slice(array_values($features), 0, 5), 'premiumFeatures' => array_slice(array_values($premium), 0, 6),
        'products' => [['skuId' => 'premium_unlock', 'title' => 'نسخهٔ کامل', 'titleEn' => 'Premium Unlock', 'price' => $price, 'type' => 'inapp']],
        'adSupported' => true, 'computedAt' => gmdate('c'),
    ];
}

// ---------- project store ----------
function add_event(string $projectId, string $type, string $stage, string $message, array $data = [], string $nodeId = 'central'): void {
    if ($projectId === '') return;
    $st = pdo()->prepare('INSERT INTO af_project_events(project_id,ts,type,stage,message,data_json,node_id) VALUES(?,?,?,?,?,?,?)');
    $st->execute([$projectId, now_ms(), substr($type, 0, 60), substr($stage, 0, 80), substr($message, 0, 1100), jenc($data), substr($nodeId, 0, 100)]);
}
function get_project(string $id): ?array {
    $st = pdo()->prepare('SELECT * FROM af_projects WHERE id=?');
    $st->execute([$id]);
    $row = $st->fetch();
    return $row ? map_project($row) : null;
}
function upsert_project(array $in, array $opts = []): array {
    $db = pdo();
    $now = now_ms();
    $candidateId = substr((string) ($in['candidateId'] ?? ''), 0, 100);
    $buildId = substr((string) ($in['buildId'] ?? ''), 0, 100);
    $packageName = strtolower(trim((string) ($in['packageName'] ?? '')));
    $existing = null;
    $queries = [];
    if (!empty($in['id'])) { $queries[] = ['SELECT * FROM af_projects WHERE id=?', [(string) $in['id']]]; }
    if ($buildId !== '') { $queries[] = ['SELECT * FROM af_projects WHERE build_id=? LIMIT 1', [$buildId]]; }
    if ($candidateId !== '') { $queries[] = ['SELECT * FROM af_projects WHERE candidate_id=? LIMIT 1', [$candidateId]]; }
    if ($packageName !== '') { $queries[] = ['SELECT * FROM af_projects WHERE package_name=? LIMIT 1', [$packageName]]; }
    foreach ($queries as [$sql, $params]) {
        $st = $db->prepare($sql); $st->execute($params); $row = $st->fetch();
        if ($row) { $existing = map_project($row); break; }
    }
    $id = (string) ($in['id'] ?? ($existing['id'] ?? ($candidateId !== '' ? 'prj_' . preg_replace('/^cand_/', '', $candidateId) : ($buildId !== '' ? 'prj_' . preg_replace('/^build_/', '', $buildId) : uid('prj')))));
    $pick = function ($next, $fallback) {
        if ($next === null || $next === '') return $fallback;
        if (is_array($next) && count($next) === 0) return $fallback;
        return $next;
    };
    $base = $existing ?? [];
    $p = [
        'id' => $id,
        'candidate_id' => (string) ($in['candidateId'] ?? ($base['candidateId'] ?? '')),
        'build_id' => (string) ($in['buildId'] ?? ($base['buildId'] ?? '')),
        'package_name' => strtolower((string) ($in['packageName'] ?? ($base['packageName'] ?? ''))),
        'app_name' => (string) $pick($in['appName'] ?? null, $base['appName'] ?? ''),
        'title' => (string) $pick($in['title'] ?? null, $base['title'] ?? ''),
        'status' => (string) ($in['status'] ?? ($base['status'] ?? 'idea')),
        'stage' => (string) ($in['stage'] ?? ($base['stage'] ?? '')),
        'source_node_id' => (string) ($opts['nodeId'] ?? ($in['sourceNodeId'] ?? ($base['sourceNodeId'] ?? 'central'))),
        'original_idea' => (string) $pick($in['originalIdea'] ?? null, $base['originalIdea'] ?? ''),
        'improved_idea' => (string) $pick($in['improvedIdea'] ?? null, $base['improvedIdea'] ?? ''),
        'problem' => (string) $pick($in['problem'] ?? null, $base['problem'] ?? ''),
        'solution' => (string) $pick($in['solution'] ?? null, $base['solution'] ?? ''),
        'target_audience' => (string) $pick($in['targetAudience'] ?? null, $base['targetAudience'] ?? ''),
        'features_json' => jenc($pick($in['features'] ?? null, $base['features'] ?? [])),
        'design_json' => jenc($pick($in['design'] ?? null, $base['design'] ?? [])),
        'plan_json' => jenc($pick($in['plan'] ?? null, $base['plan'] ?? [])),
        'monetization_json' => jenc($pick($in['monetization'] ?? null, $base['monetization'] ?? [])),
        'pricing_json' => jenc($pick($in['pricing'] ?? null, $base['pricing'] ?? [])),
        'arion_json' => jenc($pick($in['arion'] ?? null, $base['arion'] ?? [])),
        'myket_json' => jenc($pick($in['myket'] ?? null, $base['myket'] ?? [])),
        'qa_json' => jenc($pick($in['qa'] ?? null, $base['qa'] ?? [])),
        'store_json' => jenc($pick($in['store'] ?? null, $base['store'] ?? [])),
        'screenshots_json' => jenc($pick($in['screenshots'] ?? null, $base['screenshots'] ?? [])),
        'workers_json' => jenc(array_values(array_unique(array_merge($base['workers'] ?? [], array_map('strval', is_array($in['workers'] ?? null) ? $in['workers'] : []))))),
        'workspace_ref' => (string) $pick($in['workspaceRef'] ?? null, $base['workspaceRef'] ?? ''),
        'artifact_refs_json' => jenc($pick($in['artifactRefs'] ?? null, $base['artifactRefs'] ?? [])),
        'metadata_json' => jenc(array_merge($base['metadata'] ?? [], is_array($in['metadata'] ?? null) ? $in['metadata'] : [])),
        'score' => (int) ($in['score'] ?? ($base['score'] ?? 0)),
        'version' => $existing ? (int) $existing['version'] + 1 : 1,
        'created_at' => $existing ? (int) $existing['createdAt'] : (int) ($in['createdAt'] ?? $now),
        'updated_at' => $now,
        'synced_at' => $now,
    ];
    if ($p['title'] === '') $p['title'] = $p['app_name'];
    if ($p['app_name'] === '') $p['app_name'] = $p['title'];
    if ($existing) {
        $sql = 'UPDATE af_projects SET candidate_id=:candidate_id,build_id=:build_id,package_name=:package_name,app_name=:app_name,title=:title,status=:status,stage=:stage,source_node_id=:source_node_id,original_idea=:original_idea,improved_idea=:improved_idea,problem=:problem,solution=:solution,target_audience=:target_audience,features_json=:features_json,design_json=:design_json,plan_json=:plan_json,monetization_json=:monetization_json,pricing_json=:pricing_json,arion_json=:arion_json,myket_json=:myket_json,qa_json=:qa_json,store_json=:store_json,screenshots_json=:screenshots_json,workers_json=:workers_json,workspace_ref=:workspace_ref,artifact_refs_json=:artifact_refs_json,metadata_json=:metadata_json,score=:score,version=:version,updated_at=:updated_at,synced_at=:synced_at,created_at=:created_at WHERE id=:id';
        $db->prepare($sql)->execute($p);
    } else {
        $cols = array_keys($p);
        $sql = 'INSERT INTO af_projects(' . implode(',', $cols) . ') VALUES(:' . implode(',:', $cols) . ')';
        $db->prepare($sql)->execute($p);
    }
    $statusChanged = !$existing || $existing['status'] !== $p['status'] || $existing['stage'] !== $p['stage'];
    if (!$existing || $statusChanged || !empty($opts['eventMessage'])) {
        add_event($id, $opts['eventType'] ?? 'status', (string) $p['stage'], (string) ($opts['eventMessage'] ?? ($existing ? "وضعیت پروژه: {$p['status']}" : 'پروژه در شبکهٔ مرکزی ثبت شد')), ['status' => $p['status'], 'stage' => $p['stage']], $opts['nodeId'] ?? (string) $p['source_node_id']);
    }
    return get_project($id);
}
function list_projects(int $limit = 200, ?string $status = null, string $search = '', int $offset = 0): array {
    $where = []; $params = [];
    if ($status) { $where[] = 'status=?'; $params[] = $status; }
    if ($search !== '') { $where[] = '(app_name LIKE ? OR title LIKE ? OR package_name LIKE ? OR original_idea LIKE ? OR improved_idea LIKE ?)'; $q = '%' . $search . '%'; array_push($params, $q, $q, $q, $q, $q); }
    $sql = 'SELECT * FROM af_projects' . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY updated_at DESC LIMIT ' . max(1, min(1000, $limit)) . ' OFFSET ' . max(0, $offset);
    $st = pdo()->prepare($sql); $st->execute($params);
    return array_map('map_project', $st->fetchAll());
}
function project_detail(string $id): ?array {
    $p = get_project($id);
    if (!$p) return null;
    $st = pdo()->prepare('SELECT * FROM af_project_events WHERE project_id=? ORDER BY id DESC LIMIT 120'); $st->execute([$id]);
    $events = array_map(fn($e) => ['id' => (int) $e['id'], 'ts' => (int) $e['ts'], 'type' => $e['type'], 'stage' => $e['stage'], 'message' => $e['message'], 'data' => jdec($e['data_json'], []), 'nodeId' => $e['node_id']], $st->fetchAll());
    $st = pdo()->prepare('SELECT t.*, p.app_name AS project_name, w.name AS worker_name FROM af_network_tasks t LEFT JOIN af_projects p ON p.id=t.project_id LEFT JOIN af_workers w ON w.id=t.worker_id WHERE t.project_id=? ORDER BY t.created_at DESC LIMIT 40'); $st->execute([$id]);
    $tasks = [];
    foreach ($st->fetchAll() as $row) { $t = map_task($row); $t['projectName'] = $row['project_name'] ?? ''; $t['workerName'] = $row['worker_name'] ?? ''; $tasks[] = $t; }
    $st = pdo()->prepare('SELECT * FROM af_qa_reports WHERE project_id=? ORDER BY created_at DESC LIMIT 20'); $st->execute([$id]);
    $qa = array_map(fn($r) => ['id' => $r['id'], 'buildId' => $r['build_id'], 'workerId' => $r['worker_id'], 'status' => $r['status'], 'summary' => $r['summary'], 'checks' => jdec($r['checks_json'], []), 'screenshots' => jdec($r['screenshots_json'], []), 'createdAt' => (int) $r['created_at']], $st->fetchAll());
    $p['events'] = $events; $p['tasks'] = $tasks; $p['qaReports'] = $qa;
    return $p;
}

// ---------- worker runtime ----------
function compute_capacity(array $hardware, array $telemetry, int $testedMax = 0): array {
    $cfg = get_config();
    $threads = max(1, (int) ($hardware['cpuThreads'] ?? $telemetry['cpuThreads'] ?? 4));
    $totalMb = (int) ($hardware['totalMemMb'] ?? $telemetry['totalMemMb'] ?? 8192);
    $availableMb = (int) ($telemetry['availableMemMb'] ?? $totalMb);
    $cpuPercent = (float) ($telemetry['cpuPercent'] ?? 0);
    $activeOpencode = (int) ($telemetry['activeOpencode'] ?? $telemetry['opencodeProcesses'] ?? 0);
    $opencodeRss = (int) ($telemetry['opencodeRssMb'] ?? 0);
    $measuredPer = ($activeOpencode > 0 && $opencodeRss > 0) ? $opencodeRss / $activeOpencode : 0;
    $perSession = $measuredPer > 150 ? (int) round($measuredPer * 1.2) : 650;
    $override = (int) ($hardware['maxAgentsOverride'] ?? 0);
    $formula = min(max(1, (int) floor(($totalMb - 3072) / 2560)), max(1, (int) floor($threads / 2)), 16);
    $recommended = max(1, min(16, $override > 0 ? $override : (int) ($hardware['recommendedAgents'] ?? $formula)));
    $reserve = max(512, (int) round($totalMb * 0.12));
    $usableLight = max(0, $availableMb - $reserve);
    $ramSlots = (int) floor($usableLight / max(1, $perSession));
    $estimated = max(1, min(16, min($ramSlots, max(2, (int) floor($threads / 1.5)))));
    $tested = max(0, min(16, $testedMax ?: (int) ($hardware['testedMaxConcurrency'] ?? 0)));
    $maxOpenCode = $tested > 0 ? max(1, min(16, min($tested, max($estimated, 1)))) : $estimated;
    $margin = (int) ($cfg['distributed']['safetyMarginPercent'] ?? 15);
    $safeFactor = 1 - $margin / 100;
    return [
        'threads' => $threads, 'totalMb' => $totalMb, 'availableMb' => $availableMb, 'cpuPercent' => $cpuPercent,
        'systemReserveMb' => $reserve, 'perSessionEstimateMb' => $perSession, 'measuredPerSessionMb' => (int) round($measuredPer),
        'safetyMarginPercent' => $margin, 'hardwareRecommendedAgents' => $recommended, 'maxBuilds' => $recommended,
        'maxOpenCode' => $maxOpenCode, 'testedMaxConcurrency' => $tested, 'estimatedOpenCode' => $estimated,
        'capacitySource' => $tested > 0 ? 'measured-probe' : 'hardware-estimate', 'safeFactor' => $safeFactor,
        'heavyRequiresMb' => max(1400, (int) round(($recommended > 1 ? 1800 : 1400) * $safeFactor)),
        'lightRequiresMb' => (int) round(380 * $safeFactor), 'computedAt' => now_ms(),
    ];
}
function list_workers(): array {
    $rows = pdo()->query('SELECT * FROM af_workers ORDER BY (revoked_at IS NOT NULL), last_heartbeat DESC, registered_at DESC LIMIT 200')->fetchAll();
    $out = [];
    foreach ($rows as $row) {
        $w = map_worker($row);
        $st = pdo()->prepare("SELECT id,role,title,status,progress,project_id FROM af_network_tasks WHERE worker_id=? AND status IN ('claimed','running') ORDER BY created_at ASC");
        $st->execute([$w['id']]);
        $w['currentTasks'] = array_map(fn($t) => ['id' => $t['id'], 'role' => $t['role'], 'title' => $t['title'], 'status' => $t['status'], 'progress' => (int) $t['progress'], 'projectId' => $t['project_id']], $st->fetchAll());
        $out[] = $w;
    }
    return $out;
}
function get_worker(string $id): ?array {
    foreach (list_workers() as $w) if ($w['id'] === $id) return $w;
    return null;
}
function worker_stats(): array {
    $workers = list_workers();
    $online = array_values(array_filter($workers, fn($w) => $w['online'] && $w['status'] !== 'revoked'));
    $totalRam = 0; $availRam = 0; $cpuSum = 0; $cpuN = 0; $ocRss = 0; $active = 0; $maxOc = 0; $cap = 0;
    foreach ($workers as $w) {
        $totalRam += (int) ($w['hardware']['totalMemMb'] ?? $w['telemetry']['totalMemMb'] ?? 0);
        if ($w['online']) {
            $availRam += (int) ($w['telemetry']['availableMemMb'] ?? 0);
            $cpuSum += (float) ($w['telemetry']['cpuPercent'] ?? 0); $cpuN++;
            $ocRss += (int) ($w['telemetry']['opencodeRssMb'] ?? 0);
            $active += count($w['currentTasks']);
            $maxOc += (int) ($w['capacity']['maxOpenCode'] ?? 0);
            $cap += (int) ($w['capacity']['maxBuilds'] ?? 0);
        }
    }
    return [
        'total' => count($workers), 'online' => count($online),
        'offline' => count(array_filter($workers, fn($w) => !$w['online'] && $w['status'] !== 'revoked')),
        'revoked' => count(array_filter($workers, fn($w) => $w['status'] === 'revoked')),
        'totalRamMb' => $totalRam, 'availableRamMb' => $availRam, 'avgCpuPercent' => $cpuN ? (int) round($cpuSum / $cpuN) : 0,
        'opencodeRssMb' => $ocRss, 'activeTasks' => $active, 'maxOpenCode' => $maxOc, 'capacityAgents' => $cap,
        'ramUsagePercent' => $totalRam ? (int) round((($totalRam - $availRam) / $totalRam) * 100) : 0,
    ];
}
function task_stats(): array {
    $db = pdo();
    $by = ['total' => 0, 'queued' => 0, 'running' => 0, 'done' => 0, 'failed' => 0, 'byStatus' => [], 'byRole' => []];
    foreach ($db->query('SELECT status, COUNT(*) c FROM af_network_tasks GROUP BY status')->fetchAll() as $r) {
        $c = (int) $r['c']; $by['byStatus'][$r['status']] = $c; $by['total'] += $c;
        if ($r['status'] === 'queued') $by['queued'] += $c;
        if (in_array($r['status'], ['claimed', 'running'])) $by['running'] += $c;
        if ($r['status'] === 'done') $by['done'] += $c;
        if ($r['status'] === 'failed') $by['failed'] += $c;
    }
    foreach ($db->query('SELECT role, status, COUNT(*) c FROM af_network_tasks GROUP BY role, status')->fetchAll() as $r) {
        $by['byRole'][] = ['role' => $r['role'], 'status' => $r['status'], 'count' => (int) $r['c']];
    }
    return $by;
}
function project_stats(): array {
    $projects = list_projects(1000, null, '', 0);
    $by = []; $prices = []; $priced = 0; $rev = 0; $ideas = 0;
    foreach ($projects as $p) {
        $by[$p['status']] = ($by[$p['status']] ?? 0) + 1;
        $price = (int) ($p['pricing']['priceToman'] ?? 0);
        if ($price > 0) { $priced++; $rev += $price; }
    }
    try { $ideas = (int) pdo()->query('SELECT COUNT(*) c FROM af_candidates')->fetch()['c']; } catch (Throwable $e) {}
    $total = count($projects);
    $published = ($by['published'] ?? 0) + ($by['approved'] ?? 0);
    $developing = max(0, $total - $published - ($by['rejected'] ?? 0) - ($by['cancelled'] ?? 0) - ($by['failed'] ?? 0));
    $activeResearch = (int) (pdo()->query("SELECT COUNT(*) c FROM af_network_tasks WHERE role IN ('market_research','idea_discovery','idea_validation') AND status IN ('queued','claimed','running')")->fetch()['c'] ?? 0);
    $failedPub = (int) (pdo()->query("SELECT COUNT(*) c FROM af_projects WHERE myket_json LIKE '%fail%' OR myket_json LIKE '%reject%'")->fetch()['c'] ?? 0);
    return [
        'total' => $total, 'apps' => count(array_filter($projects, fn($p) => $p['appName'] !== '' || $p['packageName'] !== '')),
        'developing' => $developing, 'published' => $published, 'underReview' => ($by['under_review'] ?? 0) + ($by['submitted'] ?? 0),
        'totalIdeas' => max($ideas, 0), 'activeResearch' => $activeResearch, 'byStatus' => $by, 'priced' => $priced,
        'avgPriceToman' => $priced ? (int) round($rev / $priced) : 0, 'revenuePotentialToman' => $rev,
        'needsRepair' => $by['needs_repair'] ?? 0, 'failedPublications' => $failedPub,
    ];
}
function task_list(?string $status = null, ?string $workerId = null, ?string $projectId = null, ?string $role = null, int $limit = 200): array {
    $where = []; $params = [];
    if ($status) { $where[] = 't.status=?'; $params[] = $status; }
    if ($workerId) { $where[] = 't.worker_id=?'; $params[] = $workerId; }
    if ($projectId) { $where[] = 't.project_id=?'; $params[] = $projectId; }
    if ($role) { $where[] = 't.role=?'; $params[] = $role; }
    $sql = 'SELECT t.*, p.app_name AS project_name, w.name AS worker_name FROM af_network_tasks t LEFT JOIN af_projects p ON p.id=t.project_id LEFT JOIN af_workers w ON w.id=t.worker_id' . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY t.created_at DESC LIMIT ' . max(1, min(1000, $limit));
    $st = pdo()->prepare($sql); $st->execute($params);
    $out = [];
    foreach ($st->fetchAll() as $r) { $t = map_task($r); $t['projectName'] = $r['project_name'] ?? ''; $t['workerName'] = $r['worker_name'] ?? ''; $out[] = $t; }
    return $out;
}

// ---------- network overview / analytics / activity ----------
function network_overview(): array {
    $projects = project_stats(); $workers = worker_stats(); $tasks = task_stats();
    $recent = list_projects(8);
    return [
        'projects' => $projects, 'workers' => $workers, 'tasks' => $tasks, 'recentProjects' => $recent,
        'recentActivity' => list_activity(20),
        'pipeline' => [
            ['key' => 'discovered', 'label' => 'کشف ایده', 'count' => ($projects['byStatus']['idea'] ?? 0) + ($projects['byStatus']['discovered'] ?? 0)],
            ['key' => 'validated', 'label' => 'اعتبارسنجی', 'count' => $projects['byStatus']['validated'] ?? 0],
            ['key' => 'planned', 'label' => 'برنامه‌ریزی', 'count' => $projects['byStatus']['planned'] ?? 0],
            ['key' => 'building', 'label' => 'توسعه', 'count' => $projects['byStatus']['building'] ?? 0],
            ['key' => 'qa', 'label' => 'کیفیت (QA)', 'count' => $projects['byStatus']['qa_passed'] ?? 0],
            ['key' => 'review', 'label' => 'بررسی فروشگاه', 'count' => $projects['underReview']],
            ['key' => 'published', 'label' => 'منتشرشده', 'count' => $projects['published']],
            ['key' => 'repair', 'label' => 'نیاز به تعمیر', 'count' => $projects['needsRepair']],
        ],
        'system' => system_profile(), 'generatedAt' => now_ms(),
    ];
}
function system_profile(): array {
    $totalMb = 8192; $availMb = 4096;
    try {
        if (is_readable('/proc/meminfo')) {
            $raw = file_get_contents('/proc/meminfo');
            if (preg_match('/MemTotal:\s+(\d+)/', $raw, $m)) $totalMb = (int) round(((int) $m[1]) / 1024);
            if (preg_match('/MemAvailable:\s+(\d+)/', $raw, $m)) $availMb = (int) round(((int) $m[1]) / 1024);
        }
    } catch (Throwable $e) {}
    $threads = 2;
    try { $threads = max(2, (int) (trim((string) @shell_exec('nproc')) ?: 2)); } catch (Throwable $e) {}
    $warning = max(700, min(8000, (int) round($totalMb * 0.12)));
    $critical = max(350, min(4000, (int) round($totalMb * 0.055)));
    $agents = max(1, min(16, min(max(1, (int) floor(($totalMb - 3072) / 2560)), max(1, (int) floor($threads / 2)))));
    return [
        'platform' => 'linux', 'osName' => 'CloudLinux Hosting', 'arch' => 'x64', 'release' => php_uname('r'),
        'cpuModel' => 'Shared CloudLinux CPU', 'cpuThreads' => $threads, 'totalMemMb' => $totalMb, 'availableMemMb' => $availMb,
        'freeDiskGb' => (int) round((float) @disk_free_space(__DIR__) / 1073741824 * 10) / 10,
        'recommendedAgents' => 4, 'agentsByRam' => 4, 'agentsByCpu' => max(1, (int) floor($threads / 2)),
        'reservedSystemRamMb' => 3072, 'perAgentRamAllowanceMb' => 2560, 'recommendedResearchSlots' => 1,
        'recommendedThresholds' => ['warningAvailableMb' => $warning, 'criticalAvailableMb' => $critical, 'recoveryAvailableMb' => $warning + 600],
        'reasoning' => 'Central coordinator is hosted on shared PHP/MySQL hosting; build capacity comes from Worker Nodes. Maximum build agents is set per worker.',
        'detectedAt' => now_ms(),
    ];
}
function list_activity(int $limit = 80): array {
    $items = [];
    $st = pdo()->prepare('SELECT e.id,e.ts,e.type,e.stage,e.message,e.node_id,e.project_id,p.app_name AS project_name FROM af_project_events e LEFT JOIN af_projects p ON p.id=e.project_id ORDER BY e.id DESC LIMIT ' . max(1, min(300, $limit)));
    $st->execute();
    foreach ($st->fetchAll() as $e) {
        $items[] = ['id' => 'ev_' . $e['id'], 'ts' => (int) $e['ts'], 'kind' => 'project', 'type' => $e['type'], 'title' => $e['message'],
            'detail' => (string) ($e['stage'] ?? ''), 'projectId' => $e['project_id'] ?? '', 'projectName' => $e['project_name'] ?? '',
            'nodeId' => $e['node_id'] ?? 'central', 'severity' => str_contains((string) $e['type'], 'fail') ? 'error' : 'info'];
    }
    try {
        $st = pdo()->prepare('SELECT * FROM af_sync_log ORDER BY id DESC LIMIT 20'); $st->execute();
        foreach ($st->fetchAll() as $s) {
            $items[] = ['id' => 'sy_' . $s['id'], 'ts' => (int) $s['ts'], 'kind' => 'audit', 'type' => 'sync', 'title' => 'همگام‌سازی داده از Worker',
                'detail' => $s['worker_id'] . ' · ' . $s['count'] . ' رکورد', 'projectId' => '', 'projectName' => '', 'nodeId' => $s['worker_id'], 'severity' => 'info'];
        }
    } catch (Throwable $e) {}
    usort($items, fn($a, $b) => $b['ts'] <=> $a['ts']);
    return array_slice($items, 0, max(1, min(300, $limit)));
}
function analytics_payload(): array {
    $projects = project_stats(); $workers = worker_stats(); $tasks = task_stats();
    $db = pdo();
    $timeline = [];
    for ($i = 13; $i >= 0; $i--) {
        $day = new DateTime('today'); $day->modify("-{$i} day");
        $start = $day->getTimestamp() * 1000; $end = $start + 86400000;
        $st = $db->prepare('SELECT COUNT(*) c FROM af_projects WHERE created_at>=? AND created_at<?'); $st->execute([$start, $end]); $created = (int) $st->fetch()['c'];
        $st = $db->prepare("SELECT COUNT(*) c FROM af_projects WHERE updated_at>=? AND updated_at<? AND status IN ('published','approved','qa_passed','under_review','ready_for_publish')"); $st->execute([$start, $end]); $completed = (int) $st->fetch()['c'];
        $timeline[] = ['date' => $day->format('Y-m-d'), 'created' => $created, 'completed' => $completed];
    }
    $categories = []; $pricing = [];
    foreach (list_projects(1000) as $p) {
        $cat = (string) ($p['plan']['category'] ?? 'other'); if ($cat === '') $cat = 'other';
        $categories[$cat] = ($categories[$cat] ?? 0) + 1;
        $price = (int) ($p['pricing']['priceToman'] ?? 0);
        if ($price > 0) $pricing[$price] = ($pricing[$price] ?? 0) + 1;
    }
    arsort($categories); ksort($pricing);
    return [
        'projects' => $projects, 'workers' => $workers, 'tasks' => $tasks, 'timeline' => $timeline,
        'categories' => array_map(fn($k, $v) => ['category' => (string) $k, 'count' => $v], array_keys($categories), array_values($categories)),
        'pricing' => array_map(fn($k, $v) => ['price' => (int) $k, 'count' => $v], array_keys($pricing), array_values($pricing)),
        'roleLoad' => $tasks['byRole'], 'generatedAt' => now_ms(),
    ];
}

// ---------- task lifecycle & scheduler ----------
function create_task(array $in): array {
    $db = pdo();
    $role = trim((string) ($in['role'] ?? ''));
    if ($role === '') throw new ApiError('Task role required', 400);
    $meta = role_meta($role);
    $class = $in['resourceClass'] ?? $meta['class'] ?? 'light';
    $idem = isset($in['idempotencyKey']) && $in['idempotencyKey'] !== null ? substr((string) $in['idempotencyKey'], 0, 190) : null;
    if ($idem) {
        $st = $db->prepare('SELECT * FROM af_network_tasks WHERE idempotency_key=?'); $st->execute([$idem]); $r = $st->fetch();
        if ($r) return ['task' => map_task($r), 'created' => false];
    }
    $id = uid('ntask'); $now = now_ms();
    try {
        $st = $db->prepare("INSERT INTO af_network_tasks(id,project_id,role,title,prompt,payload_json,required_roles_json,resource_class,priority,status,max_attempts,depends_on_json,idempotency_key,source,created_at,updated_at,result_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
        $st->execute([$id, (string) ($in['projectId'] ?? ''), $role, substr((string) ($in['title'] ?? $meta['label']), 0, 240), (string) ($in['prompt'] ?? ''), jenc($in['payload'] ?? []), jenc($in['requiredRoles'] ?? [$role]), $class, (int) ($in['priority'] ?? 50), 'queued', (int) ($in['maxAttempts'] ?? 2), jenc($in['dependsOn'] ?? []), $idem, (string) ($in['source'] ?? 'central'), $now, $now, '{}']);
    } catch (Throwable $e) {
        if ($idem) { $st = $db->prepare('SELECT * FROM af_network_tasks WHERE idempotency_key=?'); $st->execute([$idem]); $r = $st->fetch(); if ($r) return ['task' => map_task($r), 'created' => false]; }
        throw $e;
    }
    if (!empty($in['projectId'])) add_event((string) $in['projectId'], 'task_queued', $role, "تسک «{$meta['label']}» در صف شبکه قرار گرفت", ['taskId' => $id, 'role' => $role, 'resourceClass' => $class], (string) ($in['source'] ?? 'central'));
    return ['task' => map_task(get_task_row($id)), 'created' => true];
}
function get_task_row(string $id): array {
    $st = pdo()->prepare('SELECT * FROM af_network_tasks WHERE id=?'); $st->execute([$id]);
    $r = $st->fetch(); if (!$r) throw new ApiError('Task not found', 404, 'task_not_found'); return $r;
}
function get_task_full(string $id): array {
    $t = map_task(get_task_row($id));
    $t['project'] = $t['projectId'] ? get_project($t['projectId']) : null;
    $t['worker'] = $t['workerId'] ? get_worker($t['workerId']) : null;
    return $t;
}
function recover_worker_tasks(string $workerId, string $reason): int {
    $db = pdo();
    $st = $db->prepare("SELECT * FROM af_network_tasks WHERE worker_id=? AND status IN ('claimed','running')"); $st->execute([$workerId]);
    $rows = $st->fetchAll(); $n = 0; $now = now_ms();
    foreach ($rows as $r) {
        $t = map_task($r); $retry = $t['attempts'] < $t['maxAttempts'];
        $db->prepare("UPDATE af_network_tasks SET status=?, worker_id='', lease_until=NULL, claimed_at=NULL, error=?, updated_at=?" . ($retry ? '' : ', finished_at=?') . ' WHERE id=?')
           ->execute($retry ? ['queued', substr($reason, 0, 900), $now, $r['id']] : ['failed', substr($reason, 0, 900), $now, $now, $r['id']]);
        if ($t['projectId']) add_event($t['projectId'], $retry ? 'task_reassigned' : 'task_failed', $t['role'], $retry ? 'تسک پس از قطع Worker آزاد و برای Worker دیگر در صف قرار گرفت' : "تسک ناموفق شد: {$reason}", ['taskId' => $r['id'], 'workerId' => $workerId, 'retry' => $retry], 'central');
        $n++;
    }
    return $n;
}
function refresh_worker_status(string $workerId, string $error = ''): void {
    $db = pdo();
    $st = $db->prepare("SELECT COUNT(*) c FROM af_network_tasks WHERE worker_id=? AND status IN ('claimed','running')"); $st->execute([$workerId]);
    $active = (int) $st->fetch()['c'];
    $db->prepare('UPDATE af_workers SET status=?, error=?, updated_at=? WHERE id=? AND revoked_at IS NULL')->execute([$active > 0 ? 'busy' : 'online', substr($error, 0, 480), now_ms(), $workerId]);
}

function scheduler_tick(bool $force = false): void {
    $cfg = get_config(); $db = pdo(); $now = now_ms();
    $last = (int) meta_get('last_tick_at', '0');
    if (!$force && $now - $last < 2500) return;
    meta_set('last_tick_at', (string) $now);
    $timeout = (int) ($cfg['distributed']['heartbeatTimeoutMs'] ?? 75000);
    $leaseMs = (int) ($cfg['distributed']['leaseMs'] ?? 1800000);
    // Offline workers
    $st = $db->prepare("SELECT id FROM af_workers WHERE revoked_at IS NULL AND status <> 'offline' AND (last_heartbeat IS NULL OR last_heartbeat < ?)");
    $st->execute([$now - $timeout]);
    foreach ($st->fetchAll() as $w) {
        $recovered = recover_worker_tasks($w['id'], 'Worker heartbeat timed out');
        $db->prepare("UPDATE af_workers SET status='offline', updated_at=? WHERE id=?")->execute([$now, $w['id']]);
        if ($recovered > 0) add_event('', 'worker_offline', 'network', "ورکر {$w['id']} آفلاین شد؛ {$recovered} تسک آزاد شد", [], 'scheduler');
    }
    // Expired leases
    $st = $db->prepare("SELECT * FROM af_network_tasks WHERE status IN ('claimed','running') AND lease_until IS NOT NULL AND lease_until < ?"); $st->execute([$now]);
    foreach ($st->fetchAll() as $r) {
        $t = map_task($r); $retry = $t['attempts'] < $t['maxAttempts'];
        $db->prepare('UPDATE af_network_tasks SET status=?, worker_id=?, lease_until=NULL, claimed_at=NULL, error=?, updated_at=?' . ($retry ? '' : ', finished_at=?') . ' WHERE id=?')
           ->execute($retry ? ['queued', '', 'Task lease expired; reassigned to scheduler', $now, $r['id']] : ['failed', '', 'Task lease expired; reassigned to scheduler', $now, $now, $r['id']]);
        if ($t['workerId'] !== '') refresh_worker_status($t['workerId'], 'Task lease expired');
        if ($t['projectId']) add_event($t['projectId'], 'task_lease_expired', $t['role'], $retry ? 'مهلت اجرای تسک تمام شد و دوباره در صف قرار گرفت' : 'تسک به دلیل اتمام مهلت ناموفق شد', ['taskId' => $r['id'], 'retry' => $retry], 'central');
    }
    // Backlog
    $paused = !empty($cfg['app']['paused']);
    if (!$paused && !empty($cfg['distributed']['enabled']) && !empty($cfg['distributed']['autoSchedule'])) schedule_backlog($cfg);
}

function schedule_backlog(array $cfg): int {
    $db = pdo(); $now = now_ms();
    $st = $db->prepare('SELECT id FROM af_workers WHERE revoked_at IS NULL AND last_heartbeat >= ?'); $st->execute([$now - (int) ($cfg['distributed']['heartbeatTimeoutMs'] ?? 75000)]);
    $online = count($st->fetchAll());
    if ($online === 0) return 0;
    $created = 0;
    $activeQueue = fn($projectId, $role = null) => (int) (function () use ($db, $projectId, $role) {
        if ($role) { $q = $db->prepare("SELECT COUNT(*) c FROM af_network_tasks WHERE project_id=? AND role=? AND status IN ('queued','claimed','running')"); $q->execute([$projectId, $role]); }
        else { $q = $db->prepare("SELECT COUNT(*) c FROM af_network_tasks WHERE project_id=? AND status IN ('queued','claimed','running')"); $q->execute([$projectId]); }
        return $q->fetch()['c'];
    })();
    $rows = $db->query("SELECT * FROM af_projects WHERE source_node_id = 'network' AND status IN ('idea','validated','planned','needs_repair') ORDER BY updated_at DESC LIMIT 20")->fetchAll();
    foreach ($rows as $row) {
        $p = map_project($row);
        if ($p['status'] === 'idea' && !$activeQueue($p['id'], 'idea_validation')) {
            $key = "validation:{$p['id']}";
            if ((int) $db->query('SELECT COUNT(*) c FROM af_network_tasks WHERE idempotency_key=' . $db->quote($key))->fetch()['c'] === 0) {
                create_task(['projectId' => $p['id'], 'role' => 'idea_validation', 'title' => "اعتبارسنجی ایده: {$p['title']}", 'priority' => 65, 'idempotencyKey' => $key, 'source' => 'scheduler', 'prompt' => build_validation_prompt($p)]);
                $created++;
            }
        } elseif ($p['status'] === 'validated' && !$activeQueue($p['id'], 'product_planning')) {
            $key = "planning:{$p['id']}";
            if ((int) $db->query('SELECT COUNT(*) c FROM af_network_tasks WHERE idempotency_key=' . $db->quote($key))->fetch()['c'] === 0) {
                create_task(['projectId' => $p['id'], 'role' => 'product_planning', 'title' => "برنامه‌ریزی محصول: " . ($p['appName'] ?: $p['title']), 'priority' => 70, 'idempotencyKey' => $key, 'source' => 'scheduler', 'prompt' => build_planning_prompt($p)]);
                $created++;
            }
        } elseif ($p['status'] === 'planned' && !$activeQueue($p['id'], 'android_development')) {
            $key = "development:{$p['id']}:v{$p['version']}";
            if ((int) $db->query('SELECT COUNT(*) c FROM af_network_tasks WHERE idempotency_key=' . $db->quote($key))->fetch()['c'] === 0) {
                create_task(['projectId' => $p['id'], 'role' => 'android_development', 'title' => "ساخت اپ اندروید: " . ($p['appName'] ?: $p['title']), 'priority' => 80, 'idempotencyKey' => $key, 'source' => 'scheduler', 'prompt' => build_development_prompt($p), 'payload' => ['projectId' => $p['id'], 'plan' => $p['plan']]]);
                $created++;
            }
        } elseif ($p['status'] === 'needs_repair' && !$activeQueue($p['id'], 'android_development') && !$activeQueue($p['id'], 'qa_testing')) {
            $fails = (int) (function () use ($db, $p) { $q = $db->prepare("SELECT COUNT(*) c FROM af_network_tasks WHERE project_id=? AND role='android_development' AND status='failed'"); $q->execute([$p['id']]); return $q->fetch()['c']; })();
            if ($fails < 3) {
                $key = "repair:{$p['id']}:" . ($fails + 1);
                if ((int) $db->query('SELECT COUNT(*) c FROM af_network_tasks WHERE idempotency_key=' . $db->quote($key))->fetch()['c'] === 0) {
                    create_task(['projectId' => $p['id'], 'role' => 'android_development', 'title' => "تعمیر خودکار اپ: " . ($p['appName'] ?: $p['title']), 'priority' => 85, 'idempotencyKey' => $key, 'source' => 'scheduler', 'prompt' => build_development_prompt($p, true), 'payload' => ['projectId' => $p['id'], 'plan' => $p['plan'], 'repair' => true]]);
                    $created++;
                }
            }
        }
    }
    // Candidates -> network projects
    $minScore = (int) ($cfg['autopilot']['minScore'] ?? 50);
    $st = $db->prepare("SELECT c.* FROM af_candidates c WHERE c.total_score >= ? AND c.status IN ('approved','new') AND NOT EXISTS (SELECT 1 FROM af_projects p WHERE p.candidate_id=c.id) ORDER BY c.total_score DESC, c.created_at DESC LIMIT 8");
    $st->execute([$minScore]);
    $cands = $st->fetchAll();
    $activeNet = (int) $db->query("SELECT COUNT(*) c FROM af_projects WHERE source_node_id = 'network' AND status NOT IN ('published','rejected','cancelled','failed')")->fetch()['c'];
    $demand = max(1, $online * 2);
    foreach (array_slice($cands, 0, max(0, $demand - $activeNet)) as $cand) {
        $title = trim((string) $cand['title']); if ($title === '') continue;
        $project = upsert_project([
            'id' => 'prj_' . preg_replace('/^cand_/', '', $cand['id']), 'candidateId' => $cand['id'], 'title' => $title, 'appName' => concise_name($title),
            'status' => 'idea', 'stage' => 'discovered', 'sourceNodeId' => 'network',
            'originalIdea' => trim(($cand['concept'] ?? '') . ' — ' . ($cand['problem'] ?? '')), 'improvedIdea' => $cand['solution'] ?? '',
            'problem' => $cand['problem'] ?? '', 'solution' => $cand['solution'] ?? '', 'targetAudience' => $cand['target_users'] ?? '',
            'features' => [], 'score' => (int) $cand['total_score'],
            'metadata' => ['candidateTitle' => $title, 'candidateStatus' => $cand['status']],
        ], ['nodeId' => 'central', 'eventMessage' => 'ایده از پژوهش برای پردازش توزیع‌شده انتخاب شد']);
        $db->prepare("UPDATE af_candidates SET status='approved', updated_at=? WHERE id=?")->execute([$now, $cand['id']]);
        $key = "validation:{$project['id']}";
        $r = create_task(['projectId' => $project['id'], 'role' => 'idea_validation', 'title' => "اعتبارسنجی ایده: {$title}", 'priority' => 65, 'idempotencyKey' => $key, 'source' => 'scheduler', 'prompt' => build_validation_prompt($project)]);
        if ($r['created']) $created++;
    }
    // Research task flow
    if (!empty($cfg['autopilot']['autoResearch'])) {
        $activeResearch = (int) $db->query("SELECT COUNT(*) c FROM af_network_tasks WHERE role IN ('market_research','idea_discovery') AND status IN ('queued','claimed','running')")->fetch()['c'];
        $window = 'research:' . floor($now / 1800000);
        $exists = (int) $db->query('SELECT COUNT(*) c FROM af_network_tasks WHERE idempotency_key=' . $db->quote($window))->fetch()['c'];
        if ($activeResearch < 2 && $exists === 0) {
            $r = create_task(['role' => 'market_research', 'title' => 'پژوهش بازار و کشف ایده‌های تازه', 'priority' => 40, 'idempotencyKey' => $window, 'source' => 'scheduler', 'prompt' => build_research_prompt($minScore)]);
            if ($r['created']) $created++;
        }
    }
    return $created;
}

function claim_task_for_worker(string $workerId, string $token, array $body = []): array {
    $wr = auth_worker($workerId, $token);
    $w = map_worker($wr);
    $db = pdo(); $now = now_ms();
    $cap = $w['capacity'];
    $maxOpenCode = max(1, (int) ($cap['maxOpenCode'] ?? 2));
    $maxBuilds = max(1, (int) ($cap['maxBuilds'] ?? 1));
    $st = $db->prepare("SELECT resource_class, COUNT(*) c FROM af_network_tasks WHERE worker_id=? AND status IN ('claimed','running') GROUP BY resource_class"); $st->execute([$workerId]);
    $counts = ['light' => 0, 'medium' => 0, 'heavy' => 0];
    foreach ($st->fetchAll() as $r) $counts[$r['resource_class']] = (int) $r['c'];
    $avail = (int) ($w['telemetry']['availableMemMb'] ?? $w['hardware']['totalMemMb'] ?? 0);
    $cpu = (float) ($w['telemetry']['cpuPercent'] ?? 0);
    $lightReq = (int) ($cap['lightRequiresMb'] ?? 380);
    $heavyReq = (int) ($cap['heavyRequiresMb'] ?? 1800);
    $roles = $w['roles'] ?: ALL_ROLES;
    $canRun = function (string $class) use ($counts, $maxBuilds, $maxOpenCode, $avail, $cpu, $lightReq, $heavyReq): bool {
        if ($class === 'heavy') return $counts['heavy'] < $maxBuilds && $avail >= $heavyReq && $cpu < 94;
        if ($class === 'medium') return ($counts['light'] + $counts['medium']) < ($maxOpenCode + $maxBuilds) && $avail >= $lightReq * 1.6 && $cpu < 96;
        return ($counts['light'] + $counts['medium']) < ($maxOpenCode + $maxBuilds) && $avail >= $lightReq;
    };
    $st = $db->prepare("SELECT * FROM af_network_tasks WHERE status='queued' AND run_after <= ? ORDER BY priority DESC, created_at ASC LIMIT 30"); $st->execute([$now]);
    $chosen = null;
    foreach ($st->fetchAll() as $row) {
        $t = map_task($row);
        if ($t['dependsOn']) {
            $ok = true;
            foreach ($t['dependsOn'] as $dep) { $q = $db->prepare('SELECT status FROM af_network_tasks WHERE id=?'); $q->execute([$dep]); $dr = $q->fetch(); if (!$dr || $dr['status'] !== 'done') { $ok = false; break; } }
            if (!$ok) continue;
        }
        if ($t['requiredRoles'] && !array_intersect($t['requiredRoles'], $roles)) continue;
        if (!$canRun($t['resourceClass'])) continue;
        $chosen = $t; break;
    }
    if (!$chosen) return ['ok' => true, 'task' => null, 'capacity' => $cap, 'active' => $counts, 'serverTime' => $now, 'message' => 'no eligible tasks for current capacity'];
    $lease = $now + (int) (get_config()['distributed']['leaseMs'] ?? 1800000);
    $db->prepare("UPDATE af_network_tasks SET status='running', worker_id=?, attempts=attempts+1, claimed_at=?, started_at=COALESCE(started_at, ?), lease_until=?, error='', updated_at=? WHERE id=? AND status='queued'")
       ->execute([$workerId, $now, $now, $lease, $now, $chosen['id']]);
    $db->prepare("UPDATE af_workers SET status='busy', active_role=?, last_heartbeat=?, updated_at=? WHERE id=?")->execute([$chosen['role'], $now, $now, $workerId]);
    if ($chosen['projectId']) add_event($chosen['projectId'], 'task_claimed', $chosen['role'], "تسک «{$chosen['title']}» توسط {$w['name']} دریافت شد", ['taskId' => $chosen['id'], 'workerId' => $workerId, 'workerName' => $w['name']], 'worker:' . $workerId);
    return ['ok' => true, 'task' => get_task_full($chosen['id']), 'leaseUntil' => $lease, 'serverTime' => $now, 'capacity' => $cap];
}

function fail_task_internal(array $task, string $workerId, string $error, $result = null): array {
    $db = pdo(); $now = now_ms();
    $retry = $task['attempts'] < $task['maxAttempts'];
    if ($retry) $db->prepare("UPDATE af_network_tasks SET status='queued', worker_id='', lease_until=NULL, claimed_at=NULL, started_at=NULL, progress=0, error=?, updated_at=? WHERE id=?")->execute([substr($error, 0, 900), $now, $task['id']]);
    else $db->prepare("UPDATE af_network_tasks SET status='failed', error=?, result_json=?, finished_at=?, updated_at=?, lease_until=NULL WHERE id=?")->execute([substr($error, 0, 900), jenc($result ?? []), $now, $now, $task['id']]);
    if ($task['projectId']) {
        add_event($task['projectId'], $retry ? 'task_retry' : 'task_failed', $task['role'], $retry ? "تسک ناموفق بود و برای تلاش مجدد در صف قرار گرفت: {$error}" : "تسک ناموفق شد: {$error}", ['taskId' => $task['id'], 'workerId' => $workerId, 'retry' => $retry], 'worker:' . $workerId);
        if (!$retry && in_array($task['role'], ['android_development', 'qa_testing'])) upsert_project(['id' => $task['projectId'], 'status' => 'needs_repair', 'stage' => 'repair', 'metadata' => ['lastError' => $error]]);
    }
    refresh_worker_status($workerId, $error);
    return ['ok' => true, 'retry' => $retry, 'task' => get_task_full($task['id'])];
}

function apply_task_result(array $task, array $result, string $workerId): void {
    if ($task['projectId'] === '') return;
    $project = get_project($task['projectId']); if (!$project) return;
    $w = get_worker($workerId); $workerName = $w['name'] ?? $workerId; $nodeId = 'worker:' . $workerId;
    $data = (isset($result['data']) && is_array($result['data'])) ? $result['data'] : $result;
    if ($task['role'] === 'idea_validation') {
        $features = is_array($data['features'] ?? null) ? $data['features'] : $project['features'];
        $pricing = pricing_plan(['appName' => $data['improvedName'] ?? $project['appName'], 'category' => $data['category'] ?? ($project['plan']['category'] ?? 'utility'), 'mvpFeatures' => $features, 'monetization' => $data['monetization'] ?? []], (int) $project['score'], (string) $project['appName']);
        upsert_project(['id' => $project['id'], 'appName' => (string) ($data['improvedName'] ?? $data['appName'] ?? $project['appName']), 'title' => (string) ($data['improvedName'] ?? $data['appName'] ?? $project['title']), 'improvedIdea' => (string) ($data['improvedIdea'] ?? $data['solution'] ?? $project['improvedIdea']), 'targetAudience' => (string) ($data['targetAudience'] ?? $project['targetAudience']), 'features' => $features, 'design' => array_merge($project['design'], is_array($data['design'] ?? null) ? $data['design'] : []), 'monetization' => array_merge($project['monetization'], is_array($data['monetization'] ?? null) ? $data['monetization'] : []), 'pricing' => $pricing, 'status' => 'validated', 'stage' => 'validated', 'workers' => [$workerId], 'metadata' => ['validation' => $data, 'validatedBy' => $workerName]], ['nodeId' => $nodeId, 'eventMessage' => "ایده توسط {$workerName} اعتبارسنجی و بهبود داده شد"]);
        create_task(['projectId' => $project['id'], 'role' => 'product_planning', 'title' => 'برنامه‌ریزی محصول: ' . ($project['appName'] ?: $project['title']), 'priority' => 70, 'idempotencyKey' => 'planning:' . $project['id'], 'source' => $nodeId, 'payload' => ['projectId' => $project['id']], 'prompt' => build_planning_prompt(get_project($project['id']))]);
        return;
    }
    if ($task['role'] === 'product_planning') {
        $plan = (is_array($data['plan'] ?? null) && count($data['plan'])) ? $data['plan'] : $data;
        $pkg = strtolower((string) ($plan['packageName'] ?? $project['packageName'] ?? ''));
        if (!preg_match('/^amiraligrr\.appfactory\.[a-z0-9_]+$/', $pkg)) $pkg = 'amiraligrr.appfactory.app' . substr(preg_replace('/[^a-z0-9]/i', '', $project['id']), -8);
        $pkg = strtolower($pkg);
        $plan['packageName'] = $pkg;
        $plan['appName'] = (string) ($plan['appName'] ?? $project['appName'] ?? $project['title']);
        $features = is_array($plan['mvpFeatures'] ?? null) ? $plan['mvpFeatures'] : (is_array($plan['coreFeatures'] ?? null) ? $plan['coreFeatures'] : $project['features']);
        $pricing = pricing_plan($plan, (int) $project['score'], (string) $plan['appName']);
        upsert_project(['id' => $project['id'], 'appName' => (string) $plan['appName'], 'title' => (string) $plan['appName'], 'packageName' => $pkg, 'improvedIdea' => (string) ($plan['solution'] ?? $project['improvedIdea']), 'problem' => (string) ($plan['problem'] ?? $project['problem']), 'solution' => (string) ($plan['solution'] ?? $project['solution']), 'targetAudience' => (string) ($plan['targetAudience'] ?? $project['targetAudience']), 'features' => $features, 'design' => ['themeId' => $plan['themeId'] ?? '', 'palette' => $plan['palette'] ?? [], 'designDNA' => $plan['designDNA'] ?? [], 'designDirection' => $plan['designDirection'] ?? ''], 'plan' => $plan, 'pricing' => $pricing, 'monetization' => array_merge($project['monetization'], ['strategy' => $pricing['strategy'], 'adSupported' => true]), 'status' => 'planned', 'stage' => 'planned', 'workers' => [$workerId]], ['nodeId' => $nodeId, 'eventMessage' => "برنامهٔ محصول و هویت طراحی توسط {$workerName} آماده شد"]);
        create_task(['projectId' => $project['id'], 'role' => 'android_development', 'title' => "ساخت اپ اندروید: " . $plan['appName'], 'priority' => 80, 'idempotencyKey' => 'development:' . $project['id'] . ':' . time(), 'source' => $nodeId, 'payload' => ['projectId' => $project['id'], 'plan' => $plan], 'prompt' => build_development_prompt(get_project($project['id']))]);
        return;
    }
    if ($task['role'] === 'android_development') {
        $qa = is_array($data['qa'] ?? null) ? $data['qa'] : [];
        $qaStatus = (string) ($qa['status'] ?? (!empty($data['qaPassed']) ? 'passed' : (($data['qaPassed'] ?? null) === false ? 'failed' : 'pending')));
        $artifacts = is_array($data['artifacts'] ?? null) ? $data['artifacts'] : [];
        $screens = array_values(array_filter($artifacts, fn($a) => ($a['kind'] ?? '') === 'screenshot'));
        $refs = array_map(fn($a) => ['kind' => $a['kind'] ?? '', 'name' => $a['name'] ?? '', 'bytes' => $a['bytes'] ?? 0, 'url' => $a['url'] ?? ''], $artifacts);
        $buildId = $project['buildId'] ?: ('build_remote_' . preg_replace('/^prj_/', '', $project['id']));
        upsert_project(['id' => $project['id'], 'buildId' => $buildId,
            'appName' => (string) ($data['appName'] ?? $project['appName']), 'title' => (string) ($data['appName'] ?? $project['title']),
            'packageName' => (string) ($data['packageName'] ?? $project['packageName']), 'workspaceRef' => (string) ($data['workspacePath'] ?? $project['workspaceRef']),
            'artifactRefs' => $refs ?: $project['artifactRefs'], 'screenshots' => $screens ?: ($project['screenshots'] ?? []),
            'qa' => $qa ?: $project['qa'], 'store' => is_array($data['store'] ?? null) ? $data['store'] : $project['store'],
            'plan' => is_array($data['plan'] ?? null) ? array_merge($project['plan'], $data['plan']) : $project['plan'],
            'status' => $qaStatus === 'failed' ? 'needs_repair' : 'qa_passed', 'stage' => $qaStatus === 'failed' ? 'repair' : 'ready_for_store',
            'workers' => [$workerId], 'metadata' => ['build' => $data, 'builtBy' => $workerName]],
            ['nodeId' => $nodeId, 'eventMessage' => "اپ توسط {$workerName} ساخته و تست شد (QA: {$qaStatus})"]);
        if ($qaStatus !== 'failed') {
            $mon = pricing_plan($project['plan'], (int) $project['score'], (string) ($data['appName'] ?? $project['appName']));
            upsert_project(['id' => $project['id'], 'pricing' => $mon, 'monetization' => ['strategy' => $mon['strategy'], 'adSupported' => true, 'premiumFeatures' => $mon['premiumFeatures']], 'status' => 'ready_for_publish', 'stage' => 'ready_for_publish'], ['nodeId' => 'central', 'eventMessage' => 'قیمت‌گذاری و طرح درآمد به‌صورت خودکار نهایی شد']);
        }
        return;
    }
    if ($task['role'] === 'monetization_setup') {
        $pricing = is_array($data['pricing'] ?? null) ? $data['pricing'] : pricing_plan($project['plan'], (int) $project['score'], (string) $project['appName']);
        upsert_project(['id' => $project['id'], 'pricing' => $pricing, 'monetization' => array_merge($project['monetization'], ['strategy' => $pricing['strategy'] ?? 'freemium', 'adSupported' => true]), 'status' => 'ready_for_publish', 'stage' => 'ready_for_publish', 'workers' => [$workerId]], ['nodeId' => $nodeId, 'eventMessage' => "قیمت‌گذاری توسط {$workerName} نهایی شد"]);
        return;
    }
    if ($task['role'] === 'market_research' || $task['role'] === 'idea_discovery') {
        $cands = is_array($data['candidates'] ?? null) ? $data['candidates'] : [];
        if ($cands) {
            $db = pdo(); $now = now_ms(); $sessionId = (string) ($data['sessionId'] ?? ('ses_net_' . $workerId . '_' . dechex($now)));
            $st = $db->prepare('INSERT IGNORE INTO af_sessions(id,title,query,status,phase,summary,counters_json,source_node_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)');
            $st->execute([$sessionId, substr((string) ($data['title'] ?? "پژوهش توزیع‌شده توسط {$workerName}"), 0, 200), (string) ($data['query'] ?? ''), 'completed', 'completed', (string) ($data['summary'] ?? ''), jenc(['candidates' => count($cands)]), $nodeId, $now, $now]);
            foreach ($cands as $cand) {
                $title = trim((string) ($cand['title'] ?? $cand['name'] ?? '')); if ($title === '') continue;
                $id = (string) ($cand['id'] ?? uid('cand'));
                $st = $db->prepare('INSERT INTO af_candidates(id,session_id,title,normalized,concept,problem,target_users,solution,gaps,differentiators,complexity,monetization_json,score_json,total_score,confidence,evidence_json,status,source_node_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE title=VALUES(title), concept=VALUES(concept), problem=VALUES(problem), solution=VALUES(solution), total_score=GREATEST(total_score, VALUES(total_score)), updated_at=VALUES(updated_at)');
                $st->execute([$id, $sessionId, substr($title, 0, 200), strtolower($title), (string) ($cand['concept'] ?? ''), (string) ($cand['problem'] ?? ''), (string) ($cand['targetUsers'] ?? $cand['targetAudience'] ?? ''), (string) ($cand['solution'] ?? ''), (string) ($cand['gaps'] ?? ''), (string) ($cand['differentiators'] ?? ''), (string) ($cand['complexity'] ?? 'MEDIUM'), jenc($cand['monetization'] ?? []), jenc($cand['score'] ?? []), max(0, min(100, (int) ($cand['totalScore'] ?? $cand['score'] ?? 60))), (string) ($cand['confidence'] ?? 'medium'), jenc($cand['evidence'] ?? []), (string) ($cand['status'] ?? 'new'), $nodeId, $now, $now]);
            }
        }
        return;
    }
    if (in_array($task['role'], ['qa_testing', 'screenshot_generation', 'ui_ux_design', 'content_generation', 'maintenance'])) {
        upsert_project(['id' => $project['id'], 'screenshots' => is_array($data['screenshots'] ?? null) ? $data['screenshots'] : $project['screenshots'], 'design' => is_array($data['design'] ?? null) ? array_merge($project['design'], $data['design']) : $project['design'], 'metadata' => array_merge($project['metadata'], [$task['role'] => $data]), 'workers' => [$workerId]], ['nodeId' => $nodeId, 'eventMessage' => "تسک {$task['role']} توسط {$workerName} تکمیل شد"]);
    }
}

function complete_task_for_worker(string $workerId, string $token, string $taskId, array $payload): array {
    auth_worker($workerId, $token);
    $row = get_task_row($taskId);
    if ($row['worker_id'] !== $workerId) throw new ApiError('Task belongs to another worker', 403, 'forbidden');
    if (!in_array($row['status'], ['claimed', 'running'])) throw new ApiError('Task is not active', 409, 'task_not_active');
    $task = map_task($row);
    if (($payload['ok'] ?? true) === false) return fail_task_internal($task, $workerId, (string) ($payload['error'] ?? $payload['message'] ?? 'Worker reported failure'), $payload['result'] ?? null);
    $now = now_ms();
    $result = (isset($payload['result']) && is_array($payload['result'])) ? $payload['result'] : $payload;
    pdo()->prepare("UPDATE af_network_tasks SET status='done', progress=100, result_json=?, error='', finished_at=?, updated_at=?, lease_until=NULL WHERE id=?")->execute([jenc($result), $now, $now, $taskId]);
    apply_task_result($task, $result, $workerId);
    if ($task['projectId']) add_event($task['projectId'], 'task_done', $task['role'], "تسک «{$task['title']}» کامل شد", ['taskId' => $taskId, 'workerId' => $workerId], 'worker:' . $workerId);
    refresh_worker_status($workerId);
    return ['ok' => true, 'task' => get_task_full($taskId)];
}

function fail_task_for_worker(string $workerId, string $token, string $taskId, array $payload): array {
    auth_worker($workerId, $token);
    $row = get_task_row($taskId);
    if ($row['worker_id'] !== $workerId) throw new ApiError('Task belongs to another worker', 403, 'forbidden');
    $task = map_task($row);
    return fail_task_internal($task, $workerId, (string) ($payload['error'] ?? $payload['message'] ?? 'Worker reported failure'), $payload['result'] ?? null);
}

function build_validation_prompt(array $p): string {
    return "You are a senior product strategist for a Persian Android app factory.\nEvaluate and improve this app idea. Return ONLY valid JSON with keys:\nimprovedName (short memorable Persian name, max 24 chars), improvedIdea, targetAudience, features (array of 6-10 concrete features), differentiation, design (object with palette [2 hex], mood, designDirection, category), monetization (object with strategy, premiumFeatures), category.\nOriginal title: {$p['title']}\nIdea: {$p['originalIdea']}\nProblem: {$p['problem']}\nSolution: {$p['solution']}\nTarget audience: {$p['targetAudience']}\nScore: {$p['score']}\nReject shallow/generic ideas; make it genuinely useful and distinct from existing store apps.";
}
function build_planning_prompt(array $p): string {
    return "You are AppFactory's Product Planner. Turn this validated idea into a concise Android MVP specification.\nReturn ONLY valid JSON with keys:\nappName (max 24 chars Persian), packageName (amiraligrr.appfactory.<lowercase_latin>), tagline, targetAudience, problem, solution,\ndesignDirection, palette (2 hex colors that fit the category), themeId (\"dark-glass\" or \"light\"), category (one of game,utility,productivity,lifestyle,education,finance,health,social,entertainment,other),\ndesignDNA {mood, motif (aurora|mesh|waves|dots|grid|orb|ribbon|constellation), cardStyle (glass|solid|outline), layout (simple|editorial|compact), cornerRadius (16-30)},\nscreens [{name,purpose}] (4-5 purposeful screens), mvpFeatures [8-12], coreFeatures [6-10], dataStorage, permissions [], monetization (object with strategy, premiumFeatures [3-5]),\nacceptanceCriteria [6-10], buildPrompt (Persian detailed build instruction for Kotlin+Jetpack Compose, ARION SDK, RTL, real features, both ad slots, attribution in settings, <=1200 words).\nApp: " . ($p['appName'] ?: $p['title']) . "\nProblem: {$p['problem']}\nSolution: " . ($p['improvedIdea'] ?: $p['solution']) . "\nAudience: {$p['targetAudience']}\nFeatures: " . jenc($p['features']) . "\nDesign hints: " . jenc($p['design']);
}
function build_development_prompt(array $p, bool $repair = false): string {
    return "Build/complete this Android Kotlin + Jetpack Compose app inside the supplied template workspace using the template and OpenCode.\n" . ($repair ? 'This is an automatic repair pass: inspect existing code and fix build/QA issues while preserving all features and ARION integration. ' : '') . "\nPlan JSON:\n" . substr(jenc($p['plan']), 0, 18000) . "\nRules:\n- Persian RTL product, real working features, persisted data, no placeholder screens, no dead buttons.\n- Use the existing template components (ThemeHeader, ThemeNavBar, ThemeActionHost, AppInfoHeader, ArionAccountCard, etc.) but give the app its own category-appropriate visual identity, colors, typography hierarchy and content from plan.designDNA/palette.\n- Keep ARION initialization, OAuth redirect, analytics/events/records, cloud sync helper, maintenance notice, ArionAdSlot(\"home_native\") and TapsellAdSlot(\"home_native\"), AppIntro branding.\n- In Settings/About include subtle attribution: «ساخته‌شده توسط خط تولید خودکار اپلیکیشن Amiraligrr» and official ARION branding.\n- Never launch Android AVD emulators; never run Gradle yourself unless the worker tooling asks.\n- Implement complete apps matching all plan features and acceptance criteria.";
}
function build_research_prompt(int $minScore): string {
    return "You are AppFactory's autonomous market researcher and product scout.\nFind 3-5 fresh, genuinely useful, differentiated Persian Android app ideas for the Iranian market (Myket/Cafe Bazaar), avoiding shallow clones and generic apps.\nFocus on real user pain points, offline usefulness, clear target audience, realistic Kotlin/Compose implementation and fair monetization (premium IAP + ads).\nReturn ONLY a JSON object:\n{\"title\":\"research title\",\"query\":\"summary\",\"summary\":\"Persian summary\",\"candidates\":[{\"id\":\"cand_<unique>\",\"title\":\"short memorable name\",\"concept\":\"...\",\"problem\":\"...\",\"targetUsers\":\"...\",\"solution\":\"...\",\"gaps\":\"...\",\"differentiators\":\"...\",\"complexity\":\"LOW|MEDIUM|HIGH\",\"category\":\"utility|finance|health|education|travel|productivity|lifestyle|game|...\",\"monetization\":{\"strategy\":\"freemium\",\"priceToman\":99000,\"premiumFeatures\":[\"...\"]},\"score\":{\"problem\":0,\"demand\":0,\"differentiation\":0,\"monetization\":0,\"feasibility\":0},\"totalScore\":65-95,\"confidence\":\"high|medium\",\"evidence\":[]}]}\nIdeas must target score >= {$minScore}.";
}
function concise_name(string $raw): string {
    $value = trim(preg_replace('/\s+/u', ' ', str_replace(['"', "'", '“', '”'], '', $raw)));
    $head = trim(preg_split('/[:؛;–—|\-]/u', $value)[0] ?? $value);
    if (mb_strlen($head) >= 2) $value = $head;
    $words = preg_split('/\s+/u', $value, -1, PREG_SPLIT_NO_EMPTY);
    if (count($words) > 3) $value = implode(' ', array_slice($words, 0, 3));
    if (mb_strlen($value) > 24) $value = mb_substr($value, 0, 24);
    return $value ?: 'اپ تازه';
}


// ---------- local Node.js central ingest (push results to shared PHP panel) ----------
function ingest_from_node(array $payload): array {
    $db = pdo();
    $now = now_ms();
    $counts = ['projects' => 0, 'candidates' => 0, 'sessions' => 0, 'tasks' => 0, 'workers' => 0, 'events' => 0, 'qaReports' => 0];
    if (is_array($payload['sessions'] ?? null)) {
        foreach (array_slice($payload['sessions'], 0, 300) as $s) {
            $id = trim((string) ($s['id'] ?? '')); if ($id === '') continue;
            $db->prepare('INSERT INTO af_sessions(id,title,query,status,phase,summary,counters_json,source_node_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE title=VALUES(title),query=VALUES(query),status=VALUES(status),phase=VALUES(phase),summary=VALUES(summary),counters_json=VALUES(counters_json),updated_at=VALUES(updated_at)')
               ->execute([$id, mb_substr((string) ($s['title'] ?? 'Research'), 0, 240), (string) ($s['query'] ?? ''), (string) ($s['status'] ?? 'completed'), (string) ($s['phase'] ?? 'completed'), mb_substr((string) ($s['summary'] ?? ''), 0, 4000), jenc($s['counters'] ?? []), 'local-node', (int) ($s['createdAt'] ?? $now), (int) ($s['updatedAt'] ?? $now)]);
            $counts['sessions']++;
        }
    }
    if (is_array($payload['candidates'] ?? null)) {
        foreach (array_slice($payload['candidates'], 0, 1000) as $c) {
            $id = trim((string) ($c['id'] ?? '')); $title = trim((string) ($c['title'] ?? '')); if ($id === '' || $title === '') continue;
            $sessionId = trim((string) ($c['sessionId'] ?? ''));
            if ($sessionId === '') { $sessionId = 'ses_local_sync'; $db->prepare('INSERT IGNORE INTO af_sessions(id,title,query,status,phase,summary,counters_json,source_node_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')->execute([$sessionId, 'Local node research', '', 'completed', 'completed', '', '{}', 'local-node', $now, $now]); }
            $db->prepare('INSERT INTO af_candidates(id,session_id,title,normalized,concept,problem,target_users,solution,gaps,differentiators,complexity,monetization_json,score_json,total_score,confidence,evidence_json,status,source_node_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE title=VALUES(title),normalized=VALUES(normalized),concept=VALUES(concept),problem=VALUES(problem),target_users=VALUES(target_users),solution=VALUES(solution),gaps=VALUES(gaps),differentiators=VALUES(differentiators),complexity=VALUES(complexity),monetization_json=VALUES(monetization_json),score_json=VALUES(score_json),total_score=VALUES(total_score),confidence=VALUES(confidence),evidence_json=VALUES(evidence_json),status=VALUES(status),updated_at=VALUES(updated_at),source_node_id=VALUES(source_node_id)')
               ->execute([$id, $sessionId, mb_substr($title, 0, 240), mb_substr((string) ($c['normalized'] ?? mb_strtolower($title)), 0, 240), (string) ($c['concept'] ?? ''), (string) ($c['problem'] ?? ''), (string) ($c['targetUsers'] ?? ''), (string) ($c['solution'] ?? ''), (string) ($c['gaps'] ?? ''), (string) ($c['differentiators'] ?? ''), (string) ($c['complexity'] ?? 'MEDIUM'), jenc($c['monetization'] ?? []), jenc($c['score'] ?? []), max(0, min(100, (int) ($c['totalScore'] ?? 0))), (string) ($c['confidence'] ?? 'medium'), jenc($c['evidence'] ?? []), (string) ($c['status'] ?? 'new'), 'local-node', (int) ($c['createdAt'] ?? $now), (int) ($c['updatedAt'] ?? $now)]);
            $counts['candidates']++;
        }
    }
    if (is_array($payload['projects'] ?? null)) {
        foreach (array_slice($payload['projects'], 0, 500) as $p) {
            if (!is_array($p)) continue;
            $p['sourceNodeId'] = !empty($p['sourceNodeId']) ? $p['sourceNodeId'] : 'central';
            $existing = null;
            if (!empty($p['id'])) { $q = $db->prepare('SELECT id FROM af_projects WHERE id=?'); $q->execute([(string) $p['id']]); $existing = $q->fetch(); }
            if (!$existing && !empty($p['buildId'])) { $q = $db->prepare('SELECT id FROM af_projects WHERE build_id=?'); $q->execute([(string) $p['buildId']]); $existing = $q->fetch(); }
            if (!$existing && !empty($p['packageName'])) { $q = $db->prepare('SELECT id FROM af_projects WHERE package_name=?'); $q->execute([(string) $p['packageName']]); $existing = $q->fetch(); }
            if ($existing) $p['id'] = $existing['id'];
            upsert_project($p, ['nodeId' => 'local-node', 'eventMessage' => null]);
            $counts['projects']++;
        }
    }
    if (is_array($payload['tasks'] ?? null)) {
        foreach (array_slice($payload['tasks'], 0, 500) as $t) {
            if (!is_array($t)) continue;
            $id = trim((string) ($t['id'] ?? '')); if ($id === '') continue;
            $exists = $db->prepare('SELECT id FROM af_network_tasks WHERE id=?'); $exists->execute([$id]);
            if ($exists->fetch()) {
                $db->prepare('UPDATE af_network_tasks SET status=?, progress=?, worker_id=?, error=?, result_json=?, updated_at=? WHERE id=?')
                   ->execute([substr((string) ($t['status'] ?? 'queued'), 0, 24), (int) ($t['progress'] ?? 0), substr((string) ($t['workerId'] ?? ''), 0, 80), substr((string) ($t['error'] ?? ''), 0, 900), jenc($t['result'] ?? []), now_ms(), $id]);
            } else {
                $db->prepare("INSERT INTO af_network_tasks(id,project_id,role,title,prompt,payload_json,required_roles_json,resource_class,priority,status,worker_id,progress,result_json,error,attempts,max_attempts,depends_on_json,idempotency_key,source,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
                   ->execute([$id, substr((string) ($t['projectId'] ?? ''), 0, 80), substr((string) ($t['role'] ?? 'maintenance'), 0, 60), mb_substr((string) ($t['title'] ?? ''), 0, 240), (string) ($t['prompt'] ?? ''), jenc($t['payload'] ?? []), jenc($t['requiredRoles'] ?? []), (string) ($t['resourceClass'] ?? 'light'), (int) ($t['priority'] ?? 50), substr((string) ($t['status'] ?? 'queued'), 0, 24), substr((string) ($t['workerId'] ?? ''), 0, 80), (int) ($t['progress'] ?? 0), jenc($t['result'] ?? []), substr((string) ($t['error'] ?? ''), 0, 900), (int) ($t['attempts'] ?? 0), (int) ($t['maxAttempts'] ?? 2), jenc($t['dependsOn'] ?? []), isset($t['idempotencyKey']) ? substr((string) $t['idempotencyKey'], 0, 190) : null, (string) ($t['source'] ?? 'local-node'), (int) ($t['createdAt'] ?? now_ms()), (int) ($t['updatedAt'] ?? now_ms())]);
            }
            $counts['tasks']++;
        }
        // Also ingest artifacts metadata if local projects have none? skipped
    }
    if (is_array($payload['workers'] ?? null)) {
        foreach (array_slice($payload['workers'], 0, 200) as $w) {
            if (!is_array($w)) continue;
            $id = trim((string) ($w['id'] ?? '')); if ($id === '') continue;
            $exists = $db->prepare('SELECT id FROM af_workers WHERE id=?'); $exists->execute([$id]);
            $nowT = now_ms();
            $hardware = is_array($w['hardware'] ?? null) ? $w['hardware'] : [];
            $telemetry = is_array($w['telemetry'] ?? null) ? $w['telemetry'] : [];
            $capacity = is_array($w['capacity'] ?? null) ? $w['capacity'] : [];
            $dummyHash = hash('sha256', 'synced-local-node:' . $id);
            if ($exists->fetch()) {
                $db->prepare('UPDATE af_workers SET name=?, hostname=?, platform=?, os_name=?, os_version=?, arch=?, agent_version=?, status=?, roles_json=?, hardware_json=?, telemetry_json=?, capacity_json=?, max_opencode=?, tested_max_opencode=?, active_opencode=?, active_role=?, error=?, last_heartbeat=?, updated_at=?, revoked_at=? WHERE id=?')
                   ->execute([mb_substr((string) ($w['name'] ?? $id), 0, 100), substr((string) ($w['hostname'] ?? ''), 0, 120), substr((string) ($w['platform'] ?? ''), 0, 40), substr((string) ($w['osName'] ?? ''), 0, 80), substr((string) ($w['osVersion'] ?? ''), 0, 120), substr((string) ($w['arch'] ?? ''), 0, 40), substr((string) ($w['agentVersion'] ?? ''), 0, 40), substr((string) ($w['status'] ?? 'offline'), 0, 30), jenc($w['roles'] ?? ALL_ROLES), jenc($hardware), jenc($telemetry), jenc($capacity), (int) ($w['maxOpencode'] ?? 0), (int) ($w['testedMaxOpencode'] ?? 0), (int) ($w['activeOpencode'] ?? 0), substr((string) ($w['currentRole'] ?? ''), 0, 60), substr((string) ($w['error'] ?? ''), 0, 480), $w['lastHeartbeat'] ?? $nowT, $nowT, !empty($w['revokedAt']) ? (int) $w['revokedAt'] : null, $id]);
            } else {
                $db->prepare('INSERT INTO af_workers(id,name,hostname,platform,os_name,os_version,arch,agent_version,token_hash,token_prefix,status,roles_json,hardware_json,telemetry_json,capacity_json,max_opencode,tested_max_opencode,active_opencode,active_role,current_tasks_json,error,registered_at,last_heartbeat,revoked_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
                   ->execute([$id, mb_substr((string) ($w['name'] ?? $id), 0, 100), substr((string) ($w['hostname'] ?? ''), 0, 120), substr((string) ($w['platform'] ?? ''), 0, 40), substr((string) ($w['osName'] ?? ''), 0, 80), substr((string) ($w['osVersion'] ?? ''), 0, 120), substr((string) ($w['arch'] ?? ''), 0, 40), substr((string) ($w['agentVersion'] ?? ''), 0, 40), $dummyHash, 'sync', substr((string) ($w['status'] ?? 'offline'), 0, 30), jenc($w['roles'] ?? ALL_ROLES), jenc($hardware), jenc($telemetry), jenc($capacity), (int) ($w['maxOpencode'] ?? 0), (int) ($w['testedMaxOpencode'] ?? 0), (int) ($w['activeOpencode'] ?? 0), substr((string) ($w['currentRole'] ?? ''), 0, 60), '[]', substr((string) ($w['error'] ?? ''), 0, 480), (int) ($w['registeredAt'] ?? $nowT), $w['lastHeartbeat'] ?? $nowT, !empty($w['revokedAt']) ? (int) $w['revokedAt'] : null, $nowT]);
            }
            $counts['workers']++;
        }
    }
    if (is_array($payload['events'] ?? null)) {
        foreach (array_slice($payload['events'], 0, 1000) as $e) {
            if (!is_array($e)) continue;
            $pid = trim((string) ($e['projectId'] ?? '')); if ($pid === '') continue;
            $ext = substr((string) ($e['externalKey'] ?? ('local:' . ($e['id'] ?? uniqid()))), 0, 150);
            $db->prepare('INSERT INTO af_project_events(project_id,ts,type,stage,message,data_json,node_id,external_key) VALUES(?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE message=VALUES(message), stage=VALUES(stage), data_json=VALUES(data_json)')
               ->execute([$pid, (int) ($e['ts'] ?? $now), substr((string) ($e['type'] ?? 'info'), 0, 60), substr((string) ($e['stage'] ?? ''), 0, 80), mb_substr((string) ($e['message'] ?? ''), 0, 1100), jenc($e['data'] ?? []), substr((string) ($e['nodeId'] ?? 'local-node'), 0, 100), $ext]);
            $counts['events']++;
        }
    }
    if (is_array($payload['qaReports'] ?? null)) {
        foreach (array_slice($payload['qaReports'], 0, 300) as $q) {
            if (!is_array($q)) continue;
            $id = trim((string) ($q['id'] ?? uid('qa')));
            $db->prepare('INSERT INTO af_qa_reports(id,project_id,build_id,worker_id,status,summary,checks_json,screenshots_json,created_at) VALUES(?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE status=VALUES(status),summary=VALUES(summary),checks_json=VALUES(checks_json)')
               ->execute([$id, (string) ($q['projectId'] ?? ''), (string) ($q['buildId'] ?? ''), (string) ($q['workerId'] ?? 'local-node'), (string) ($q['status'] ?? 'pending'), mb_substr((string) ($q['summary'] ?? ''), 0, 1100), jenc($q['checks'] ?? []), jenc($q['screenshots'] ?? []), (int) ($q['createdAt'] ?? $now)]);
            $counts['qaReports']++;
        }
    }
    $total = array_sum($counts);
    try { $db->prepare('INSERT INTO af_sync_log(worker_id,direction,entity,count,ts,detail) VALUES(?,?,?,?,?,?)')->execute(['local-node', 'in', 'node-snapshot', $total, $now, jenc($counts)]); } catch (Throwable $e) {}
    return ['ok' => true, 'accepted' => $counts, 'total' => $total, 'serverTime' => $now];
}
