<?php
// AppFactory AI — PHP Central API (shared hosting deployment)
ini_set('display_errors', '0');
require __DIR__ . '/lib.php';

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$uriPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
if ($uriPath === '/api.php' || $uriPath === '/api') $uriPath = '/api/';
if (str_starts_with($uriPath, '/api/')) $route = '/' . ltrim(substr($uriPath, 5), '/');
else $route = '/' . ltrim($uriPath, '/');
$route = rtrim($route, '/');
if ($route === '') $route = '/';
$body = [];
$isRawUpload = ($method === 'PUT' && preg_match('#^/worker/[^/]+/tasks/[^/]+/artifact$#', $route));

function route_param(string $pattern, string $subject, array &$matches): bool {
    return (bool) preg_match($pattern, $subject, $matches);
}
function own_project_stats(): array { return project_stats(); }

try {
    if ($method === 'GET' && ($route === '/health' || $route === '/-/health')) {
        json_out(['ok' => true, 'version' => '0.1.0', 'service' => 'appfactory-php-central', 'network' => 'php-mysql', 'hosting' => 'shared']);
    }

    // ---------------- worker-facing routes (token auth, no session) ----------------
    if ($method === 'POST' && $route === '/worker/register') {
        $body = read_json_body();
        $enroll = (string) ($body['enrollmentToken'] ?? $body['token'] ?? '');
        if ($enroll === '') throw new ApiError('کد ثبت‌نام Worker لازم است', 400, 'enrollment_required');
        $st = pdo()->prepare('SELECT * FROM af_enrollment_tokens WHERE token_hash=?');
        $st->execute([hash('sha256', $enroll)]);
        $tok = $st->fetch();
        if (!$tok) throw new ApiError('کد ثبت‌نام نامعتبر است', 401, 'invalid_enrollment');
        if ($tok['revoked_at'] !== null) throw new ApiError('کد ثبت‌نام لغو شده است', 401, 'revoked_enrollment');
        if ($tok['used_at'] !== null) throw new ApiError('کد ثبت‌نام قبلاً استفاده شده است؛ از داشبورد کد جدید بگیر', 409, 'used_enrollment');
        if ((int) $tok['expires_at'] < now_ms()) throw new ApiError('کد ثبت‌نام منقضی شده است', 410, 'expired_enrollment');
        $id = uid('wrk');
        $deviceToken = 'wkt_' . bin2hex(random_bytes(32));
        $now = now_ms();
        $roles = array_values(array_intersect(ALL_ROLES, is_array($body['roles'] ?? null) && $body['roles'] ? $body['roles'] : ALL_ROLES));
        $hardware = is_array($body['hardware'] ?? null) ? $body['hardware'] : [];
        $name = mb_substr((string) ($body['name'] ?? $body['hostname'] ?? ('Worker-' . substr($id, -4))), 0, 100);
        $db = pdo();
        $db->beginTransaction();
        try {
            $db->prepare('INSERT INTO af_workers(id,name,hostname,platform,os_name,os_version,arch,agent_version,token_hash,token_prefix,status,roles_json,hardware_json,telemetry_json,capacity_json,current_tasks_json,remote_addr,registered_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
               ->execute([$id, $name, substr((string) ($body['hostname'] ?? ''), 0, 120), substr((string) ($body['platform'] ?? 'linux'), 0, 40), substr((string) ($body['osName'] ?? ''), 0, 80), substr((string) ($body['osVersion'] ?? ''), 0, 120), substr((string) ($body['arch'] ?? ''), 0, 40), substr((string) ($body['agentVersion'] ?? '1.0.0'), 0, 40), hash('sha256', $deviceToken), substr($deviceToken, 0, 14), 'online', jenc($roles), jenc($hardware), '{}', '{}', '[]', substr((string) ($_SERVER['REMOTE_ADDR'] ?? ''), 0, 120), $now, $now]);
            $db->prepare('UPDATE af_enrollment_tokens SET used_at=?, used_by=? WHERE id=?')->execute([$now, $id, $tok['id']]);
            $db->commit();
        } catch (Throwable $e) { $db->rollBack(); throw $e; }
        json_out(['ok' => true, 'workerId' => $id, 'deviceToken' => $deviceToken, 'worker' => get_worker($id), 'centralTime' => $now]);
    }

    if ($method === 'POST' && preg_match('#^/worker/([^/]+)/heartbeat$#', $route, $m)) {
        $body = read_json_body();
        $token = worker_token_from_request($body);
        $wr = auth_worker($m[1], $token);
        $workerId = $m[1];
        $now = now_ms();
        $telemetry = is_array($body['telemetry'] ?? null) ? $body['telemetry'] : $body;
        $hardware = is_array($body['hardware'] ?? null) ? $body['hardware'] : jdec($wr['hardware_json'], []);
        $roles = is_array($body['roles'] ?? null) && $body['roles'] ? array_values(array_intersect(ALL_ROLES, $body['roles'])) : jdec($wr['roles_json'], ALL_ROLES);
        $tested = (int) ($body['testedMaxConcurrency'] ?? $body['testedMaxOpencode'] ?? $telemetry['testedMaxConcurrency'] ?? $telemetry['testedMaxOpencode'] ?? $wr['tested_max_opencode'] ?? 0);
        $capacity = compute_capacity($hardware, $telemetry, $tested);
        $cap = $capacity;
        $activeTasks = (int) (function () use ($workerId) { $s = pdo()->prepare("SELECT COUNT(*) c FROM af_network_tasks WHERE worker_id=? AND status IN ('claimed','running')"); $s->execute([$workerId]); return $s->fetch()['c']; })();
        $activeOc = (int) ($telemetry['activeOpencode'] ?? $telemetry['opencodeProcesses'] ?? 0);
        $health = (int) ($telemetry['healthScore'] ?? 100);
        $status = ($health < 30 || !empty($telemetry['error'])) ? 'error' : ($activeTasks > 0 ? 'busy' : 'online');
        $db = pdo();
        $db->prepare('UPDATE af_workers SET status=?, roles_json=?, hardware_json=?, telemetry_json=?, capacity_json=?, max_opencode=?, tested_max_opencode=?, active_opencode=?, error=?, last_heartbeat=?, updated_at=? WHERE id=?')
           ->execute([$status, jenc($roles), jenc($hardware), jenc($telemetry), jenc($capacity), (int) ($cap['maxOpenCode'] ?? 0), $tested, $activeOc, substr((string) ($body['error'] ?? $telemetry['error'] ?? ''), 0, 480), $now, $now, $workerId]);
        $db->prepare('INSERT INTO af_worker_heartbeats(worker_id,ts,cpu_percent,total_mb,available_mb,opencode_rss_mb,active_opencode,disk_free_gb,load_json) VALUES(?,?,?,?,?,?,?,?,?)')
           ->execute([$workerId, $now, (float) ($telemetry['cpuPercent'] ?? 0), (int) ($telemetry['totalMemMb'] ?? $hardware['totalMemMb'] ?? 0), (int) ($telemetry['availableMemMb'] ?? 0), (int) ($telemetry['opencodeRssMb'] ?? 0), $activeOc, isset($telemetry['diskFreeGb']) ? (float) $telemetry['diskFreeGb'] : null, jenc(['load1' => $telemetry['load1'] ?? null, 'networkOk' => $telemetry['networkOk'] ?? true, 'activeTasks' => $activeTasks])]);
        $cnt = (int) (function () use ($workerId) { $s = pdo()->prepare('SELECT COUNT(*) c FROM af_worker_heartbeats WHERE worker_id=?'); $s->execute([$workerId]); return $s->fetch()['c']; })();
        if ($cnt > 360) $db->prepare('DELETE FROM af_worker_heartbeats WHERE worker_id=? AND id NOT IN (SELECT id FROM (SELECT id FROM af_worker_heartbeats WHERE worker_id=? ORDER BY ts DESC LIMIT 300) x)')->execute([$workerId, $workerId]);
        scheduler_tick();
        json_out(['ok' => true, 'serverTime' => $now, 'capacity' => $cap, 'currentTasks' => $activeTasks, 'nextPollMs' => 3000]);
    }

    if ($method === 'POST' && preg_match('#^/worker/([^/]+)/claim$#', $route, $m)) {
        $body = read_json_body();
        $token = worker_token_from_request($body);
        scheduler_tick();
        $res = claim_task_for_worker($m[1], $token, $body);
        json_out($res);
    }

    if ($method === 'POST' && preg_match('#^/worker/([^/]+)/tasks/([^/]+)/progress$#', $route, $m)) {
        $body = read_json_body();
        $token = worker_token_from_request($body);
        auth_worker($m[1], $token);
        $row = get_task_row($m[2]);
        if ($row['worker_id'] !== $m[1]) throw new ApiError('Task belongs to another worker', 403, 'forbidden');
        if (!in_array($row['status'], ['claimed', 'running'])) throw new ApiError('Task is not active', 409, 'task_not_active');
        $now = now_ms();
        $progress = max(0, min(100, (int) ($body['progress'] ?? $row['progress'] ?? 0)));
        $leaseMs = (int) (get_config()['distributed']['leaseMs'] ?? 1800000);
        pdo()->prepare('UPDATE af_network_tasks SET progress=?, lease_until=?, updated_at=? WHERE id=?')->execute([$progress, $now + $leaseMs, $now, $m[2]]);
        pdo()->prepare('UPDATE af_workers SET last_heartbeat=?, updated_at=? WHERE id=?')->execute([$now, $now, $m[1]]);
        $note = mb_substr((string) ($body['message'] ?? $body['stage'] ?? ''), 0, 240);
        if ($note !== '' && $row['project_id']) {
            $st = pdo()->prepare('SELECT ts,message FROM af_project_events WHERE project_id=? ORDER BY id DESC LIMIT 1'); $st->execute([$row['project_id']]); $last = $st->fetch();
            if (!$last || $last['message'] !== $note || $now - (int) $last['ts'] > 15000) add_event($row['project_id'], 'progress', $row['role'], $note, ['taskId' => $m[2], 'progress' => $progress], 'worker:' . $m[1]);
        }
        json_out(['ok' => true, 'progress' => $progress, 'leaseUntil' => $now + $leaseMs]);
    }

    if ($method === 'POST' && preg_match('#^/worker/([^/]+)/tasks/([^/]+)/complete$#', $route, $m)) {
        $body = read_json_body();
        json_out(complete_task_for_worker($m[1], worker_token_from_request($body), $m[2], $body));
    }
    if ($method === 'POST' && preg_match('#^/worker/([^/]+)/tasks/([^/]+)/fail$#', $route, $m)) {
        $body = read_json_body();
        json_out(fail_task_for_worker($m[1], worker_token_from_request($body), $m[2], $body));
    }

    if ($method === 'PUT' && preg_match('#^/worker/([^/]+)/tasks/([^/]+)/artifact$#', $route, $m)) {
        $token = worker_token_from_request([]);
        auth_worker($m[1], $token);
        $row = get_task_row($m[2]);
        if ($row['worker_id'] !== $m[1]) throw new ApiError('Task belongs to another worker', 403, 'forbidden');
        $kind = preg_replace('/[^a-z]/', '', strtolower((string) ($_GET['kind'] ?? '')));
        if (!in_array($kind, ['apk', 'icon', 'screenshot'], true)) throw new ApiError('Invalid artifact kind', 400, 'bad_artifact');
        $name = basename((string) ($_GET['name'] ?? ($kind . '.bin')));
        $name = preg_replace('/[^A-Za-z0-9._-]/', '_', $name);
        $projectId = (string) $row['project_id'];
        if ($projectId === '') $projectId = 'task_' . $row['id'];
        $relDir = __DIR__ . '/relay/' . preg_replace('/[^A-Za-z0-9_.-]/', '_', $projectId) . '/' . $kind;
        if (!is_dir($relDir)) @mkdir($relDir, 0755, true);
        $data = file_get_contents('php://input');
        if ($data === false) throw new ApiError('Empty upload', 400, 'empty_upload');
        $path = $relDir . '/' . $name;
        file_put_contents($path, $data);
        $sha = hash('sha256', $data);
        pdo()->prepare('INSERT INTO af_task_artifacts(task_id,project_id,worker_id,kind,name,bytes,sha256,storage_path,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
           ->execute([$m[2], $projectId, $m[1], $kind, $name, strlen($data), $sha, $path, now_ms()]);
        $url = '/api/projects/' . rawurlencode($projectId) . '/asset/' . rawurlencode($kind) . '/' . rawurlencode($name);
        json_out(['ok' => true, 'asset' => ['kind' => $kind, 'name' => $name, 'bytes' => strlen($data), 'sha256' => $sha, 'url' => $url]]);
    }

    if ($method === 'POST' && preg_match('#^/worker/([^/]+)/sync$#', $route, $m)) {
        $body = read_json_body();
        $token = worker_token_from_request($body);
        auth_worker($m[1], $token);
        $nodeId = 'worker:' . $m[1];
        $db = pdo(); $now = now_ms();
        $counts = ['sessions' => 0, 'candidates' => 0, 'projects' => 0, 'qaReports' => 0];
        if (is_array($body['sessions'] ?? null)) {
            foreach (array_slice($body['sessions'], 0, 200) as $s) {
                $id = trim((string) ($s['id'] ?? '')); if ($id === '') continue;
                $db->prepare('INSERT INTO af_sessions(id,title,query,status,phase,summary,counters_json,source_node_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE title=VALUES(title),status=VALUES(status),phase=VALUES(phase),summary=VALUES(summary),counters_json=VALUES(counters_json),updated_at=VALUES(updated_at)')
                   ->execute([$id, mb_substr((string) ($s['title'] ?? 'Research'), 0, 240), (string) ($s['query'] ?? ''), (string) ($s['status'] ?? 'completed'), (string) ($s['phase'] ?? 'completed'), mb_substr((string) ($s['summary'] ?? ''), 0, 4000), jenc($s['counters'] ?? []), $nodeId, (int) ($s['createdAt'] ?? $now), (int) ($s['updatedAt'] ?? $now)]);
                $counts['sessions']++;
            }
        }
        if (is_array($body['candidates'] ?? null)) {
            foreach (array_slice($body['candidates'], 0, 500) as $c) {
                $id = trim((string) ($c['id'] ?? '')); $title = trim((string) ($c['title'] ?? '')); if ($id === '' || $title === '') continue;
                $sessionId = trim((string) ($c['sessionId'] ?? $c['session_id'] ?? ''));
                if ($sessionId === '') {
                    $sessionId = 'ses_sync_' . $m[1];
                    $db->prepare('INSERT IGNORE INTO af_sessions(id,title,query,status,phase,summary,counters_json,source_node_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')->execute([$sessionId, 'Synced research', '', 'completed', 'completed', '', '{}', $nodeId, $now, $now]);
                }
                $db->prepare('INSERT INTO af_candidates(id,session_id,title,normalized,concept,problem,target_users,solution,gaps,differentiators,complexity,monetization_json,score_json,total_score,confidence,evidence_json,status,source_node_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE title=VALUES(title),concept=VALUES(concept),problem=VALUES(problem),target_users=VALUES(target_users),solution=VALUES(solution),gaps=VALUES(gaps),differentiators=VALUES(differentiators),complexity=VALUES(complexity),monetization_json=VALUES(monetization_json),score_json=VALUES(score_json),total_score=VALUES(total_score),confidence=VALUES(confidence),evidence_json=VALUES(evidence_json),status=VALUES(status),updated_at=VALUES(updated_at),source_node_id=VALUES(source_node_id)')
                   ->execute([$id, $sessionId, mb_substr($title, 0, 240), mb_substr((string) ($c['normalized'] ?? mb_strtolower($title)), 0, 240), (string) ($c['concept'] ?? ''), (string) ($c['problem'] ?? ''), (string) ($c['targetUsers'] ?? $c['target_users'] ?? ''), (string) ($c['solution'] ?? ''), (string) ($c['gaps'] ?? ''), (string) ($c['differentiators'] ?? ''), (string) ($c['complexity'] ?? 'MEDIUM'), jenc($c['monetization'] ?? []), jenc($c['score'] ?? []), max(0, min(100, (int) ($c['totalScore'] ?? $c['total_score'] ?? 0))), (string) ($c['confidence'] ?? 'medium'), jenc($c['evidence'] ?? []), (string) ($c['status'] ?? 'new'), $nodeId, (int) ($c['createdAt'] ?? $now), (int) ($c['updatedAt'] ?? $now)]);
                $counts['candidates']++;
            }
        }
        if (is_array($body['projects'] ?? null)) {
            foreach (array_slice($body['projects'], 0, 200) as $p) {
                if (!is_array($p)) continue;
                $existing = null;
                if (!empty($p['id'])) { $s = $db->prepare('SELECT id FROM af_projects WHERE id=?'); $s->execute([(string) $p['id']]); $existing = $s->fetch(); }
                if (!$existing && !empty($p['packageName'])) { $s = $db->prepare('SELECT id FROM af_projects WHERE package_name=?'); $s->execute([(string) $p['packageName']]); $existing = $s->fetch(); }
                $p['id'] = $existing['id'] ?? ($p['id'] ?? uid('prj'));
                upsert_project($p, ['nodeId' => $nodeId, 'eventMessage' => "اطلاعات پروژه از {$nodeId} همگام‌سازی شد"]);
                $counts['projects']++;
            }
        }
        if (is_array($body['qaReports'] ?? null)) {
            foreach (array_slice($body['qaReports'], 0, 100) as $q) {
                if (!is_array($q)) continue;
                $db->prepare('INSERT INTO af_qa_reports(id,project_id,build_id,worker_id,status,summary,checks_json,screenshots_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
                   ->execute([uid('qa'), (string) ($q['projectId'] ?? ''), (string) ($q['buildId'] ?? ''), $m[1], (string) ($q['status'] ?? 'pending'), mb_substr((string) ($q['summary'] ?? ''), 0, 1100), jenc($q['checks'] ?? []), jenc($q['screenshots'] ?? []), $now]);
                $counts['qaReports']++;
            }
        }
        $total = array_sum($counts);
        $db->prepare('INSERT INTO af_sync_log(worker_id,direction,entity,count,ts,detail) VALUES(?,?,?,?,?,?)')->execute([$m[1], 'in', 'batch', $total, $now, jenc($counts)]);
        json_out(['ok' => true, 'accepted' => $counts, 'total' => $total, 'serverTime' => $now]);
    }

    if ($method === 'POST' && $route === '/central/ingest') {
        $syncKey = trim((string) cfg('sync_key', ''));
        $given = bearer_or_header('x-sync-key');
        if ($syncKey === '' || $given === '' || !hash_equals($syncKey, $given)) throw new ApiError('Invalid sync key', 401, 'sync_unauthorized');
        $payload = read_json_body();
        json_out(ingest_from_node($payload));
    }

    // ---------------- owner session auth from this point ----------------
    if ($route === '/auth/status') {
        json_out(['ok' => true, 'authenticated' => is_owner(), 'owner' => cfg('owner_user')]);
    }
    require_owner();
    $pdo = pdo();
    scheduler_tick();

    if ($method === 'GET' && $route === '/overview') {
        $cfg = get_config();
        $workers = worker_stats();
        $projects = project_stats();
        $tasks = task_stats();
        $paused = !empty($cfg['app']['paused']);
        $online = $workers['online'];
        $activeTasks = task_list('running', null, null, null, 40);
        $currentBuilds = [];
        foreach ($activeTasks as $t) {
            if ($t['role'] !== 'android_development') continue;
            $pname = $t['projectName'] ?? '';
            $currentBuilds[] = ['id' => $t['id'], 'appName' => $pname ?: $t['title'], 'status' => $t['status'], 'phase' => $t['status'], 'percent' => $t['progress'] ?: 50, 'updatedAt' => $t['updatedAt']];
        }
        $sys = system_profile();
        $th = $cfg['resources'];
        $resource = [
            'timestamp' => now_ms(), 'totalMb' => $sys['totalMemMb'], 'availableMb' => $sys['availableMemMb'],
            'freeMb' => $sys['availableMemMb'], 'usedMb' => max(0, $sys['totalMemMb'] - $sys['availableMemMb']),
            'swapTotalMb' => 0, 'swapUsedMb' => 0, 'swapPercent' => 0, 'cpuPercent' => 0, 'load1' => 0, 'load5' => 0,
            'ownRssMb' => 32, 'browser' => ['rssMb' => 0, 'count' => 0], 'opencode' => ['rssMb' => 0, 'count' => 0], 'processCount' => 1,
            'level' => 'normal', 'levelReason' => 'PHP central coordination host', 'canScheduleHeavy' => true,
            'queueSize' => $tasks['queued'] + $tasks['running'], 'concurrencyLimit' => 1, 'thresholds' => $th, 'recommendations' => [],
        ];
        $st = $pdo->query('SELECT COUNT(*) c, SUM(status="approved") a, SUM(status="rejected") r, AVG(total_score) avg FROM af_candidates')->fetch();
        $candTotal = (int) ($st['c'] ?? 0); $avgScore = (int) round((float) ($st['avg'] ?? 0));
        $latestIdeas = array_map(function ($c) {
            return ['id' => $c['id'], 'sessionId' => $c['session_id'], 'title' => $c['title'], 'concept' => $c['concept'], 'problem' => $c['problem'], 'targetUsers' => $c['target_users'], 'solution' => $c['solution'], 'totalScore' => (int) $c['total_score'], 'confidence' => $c['confidence'], 'status' => $c['status'], 'createdAt' => (int) $c['created_at'], 'updatedAt' => (int) $c['updated_at'], 'score' => jdec($c['score_json'], []), 'monetization' => jdec($c['monetization_json'], [])];
        }, $pdo->query('SELECT * FROM af_candidates ORDER BY total_score DESC, created_at DESC LIMIT 5')->fetchAll());
        $netOverview = network_overview();
        $autopilotState = $paused ? 'disabled' : ($online > 0 ? ($tasks['running'] > 0 ? 'working' : 'idle') : 'idle');
        $autopilotLabel = $paused ? 'توقف کامل فعال است — همهٔ بازوها متوقف‌اند' : ($online > 0 ? (count($currentBuilds) ? count($currentBuilds) . ' ساخت توزیع‌شده فعال + ' . $workers['online'] . ' ورکر آنلاین' : $workers['online'] . ' ورکر آنلاین آمادهٔ دریافت وظیفه') : 'در انتظار اتصال Worker');
        json_out([
            'core' => ['version' => '0.1.0', 'status' => 'online', 'pid' => getmypid(), 'uptimeSec' => max(1, time() - (int) ($_SERVER['REQUEST_TIME'] ?? time())), 'startedAt' => now_ms(), 'setupComplete' => true, 'paused' => $paused],
            'model' => ['provider' => 'worker-opencode', 'model' => 'deepseek-v4.1-flash', 'variant' => 'low', 'connected' => true, 'version' => 'distributed-workers', 'error' => null],
            'opencode' => ['ok' => true, 'serviceOnline' => true, 'authOk' => true, 'version' => 'Worker Network', 'latencyMs' => 12, 'baseUrl' => 'distributed', 'source' => 'workers', 'modelAvailable' => true, 'providerAvailable' => true, 'modelId' => 'deepseek-v4.1-flash', 'providerId' => 'opencode-go', 'modelsSeen' => 1, 'error' => null],
            'network' => ['health' => ['ok' => true, 'latencyMs' => 18, 'label' => 'Cloudflare/HTTPS', 'error' => null], 'proxy' => 'direct HTTPS', 'psiphonProcess' => false, 'storePolicy' => 'direct'],
            'telegram' => ['enabled' => false, 'configured' => false, 'running' => false, 'botUsername' => null, 'ownerUserId' => '', 'lastError' => null, 'lastUpdateAt' => null],
            'resource' => $resource,
            'research' => null,
            'queue' => ['pending' => $tasks['queued'], 'running' => $tasks['running'], 'size' => $tasks['queued'] + $tasks['running']],
            'stats' => ['candidates' => $candTotal, 'approved' => (int) ($st['a'] ?? 0), 'rejected' => (int) ($st['r'] ?? 0), 'avgScore' => $avgScore, 'sessions' => (int) $pdo->query('SELECT COUNT(*) c FROM af_sessions')->fetch()['c']],
            'latestIdeas' => $latestIdeas, 'latestBuild' => null,
            'buildStats' => ['total' => $projects['total'], 'active' => count($currentBuilds), 'completed' => ($projects['byStatus']['qa_passed'] ?? 0) + $projects['published'] + $projects['underReview'], 'failed' => $projects['needsRepair']],
            'recentEvents' => [], 'browser' => ['available' => false, 'running' => false, 'profile' => ''],
            'autopilot' => ['enabled' => empty($cfg['app']['paused']) && !empty($cfg['autopilot']['enabled']), 'minScore' => (int) $cfg['autopilot']['minScore'], 'autoResearch' => true, 'autoApprove' => true, 'maxConcurrentBuilds' => max(1, $workers['capacityAgents'] ?: 4), 'configuredMaxConcurrentBuilds' => 4, 'autoScale' => true, 'recommendedAgents' => 4, 'state' => $autopilotState, 'label' => $autopilotLabel, 'currentResearch' => null, 'currentBuild' => $currentBuilds[0] ?? null, 'currentBuilds' => $currentBuilds, 'buildSlots' => ['active' => count($currentBuilds), 'max' => max(1, $workers['capacityAgents'] ?: 4)], 'researchSlot' => ['active' => false], 'lastResearchAt' => null, 'lastBuildId' => null, 'lastError' => null, 'updatedAt' => now_ms()],
            'deploy' => ['enabled' => true, 'autoSubmitForReview' => true, 'hasPanelCredentials' => false, 'activeBuildId' => null, 'lastQueuedBuildId' => null, 'lastRunAt' => null, 'lastResult' => null, 'lastError' => null, 'pending' => 0],
            'upgrader' => ['running' => false, 'eligible' => 0, 'lastRunAt' => null, 'lastScanAt' => null, 'lastError' => null, 'cooldownHours' => 8],
            'requests' => ['total' => 0, 'pending' => 0, 'answered' => 0, 'skipped' => 0, 'agent' => ['enabled' => false, 'activeRequestId' => null, 'pending' => 0, 'lastError' => null, 'lastResult' => null, 'note' => 'Central hosted on shared PHP hosting; key/Myket agents run on workers/Node nodes.']],
            'evolution' => ['enabled' => true, 'version' => 1, 'updatedAt' => null, 'summary' => 'Central PHP coordination node', 'running' => false, 'lastError' => null],
            'setup' => $cfg['app'], 'system' => $sys, 'distributed' => $netOverview,
        ]);
    }

    if ($method === 'GET' && $route === '/network/overview') json_out(network_overview());
    if ($method === 'GET' && $route === '/network/workers') json_out(['workers' => list_workers(), 'stats' => worker_stats()]);
    if ($method === 'GET' && preg_match('#^/network/workers/([^/]+)$#', $route, $m)) {
        $w = get_worker($m[1]); if (!$w) throw new ApiError('Worker not found', 404, 'worker_not_found');
        $st = $pdo->prepare('SELECT * FROM af_worker_heartbeats WHERE worker_id=? ORDER BY ts DESC LIMIT 80'); $st->execute([$m[1]]);
        $history = array_map(fn($h) => ['ts' => (int) $h['ts'], 'cpuPercent' => (float) $h['cpu_percent'], 'totalMb' => (int) $h['total_mb'], 'availableMb' => (int) $h['available_mb'], 'opencodeRssMb' => (int) $h['opencode_rss_mb'], 'activeOpencode' => (int) $h['active_opencode'], 'diskFreeGb' => $h['disk_free_gb'] !== null ? (float) $h['disk_free_gb'] : null, 'load' => jdec($h['load_json'], [])], array_reverse($st->fetchAll()));
        json_out(['worker' => $w, 'tasks' => task_list(null, $m[1], null, null, 50), 'history' => $history]);
    }
    if ($method === 'PATCH' && preg_match('#^/network/workers/([^/]+)$#', $route, $m)) {
        $b = read_json_body(); $st = $pdo->prepare('SELECT * FROM af_workers WHERE id=?'); $st->execute([$m[1]]); $row = $st->fetch(); if (!$row) throw new ApiError('Worker not found', 404);
        $hw = jdec($row['hardware_json'], []);
        if (isset($b['maxAgents'])) $hw['maxAgentsOverride'] = max(1, min(16, (int) $b['maxAgents']));
        $sets = ['hardware_json=?', 'updated_at=?']; $vals = [jenc($hw), now_ms()];
        if (isset($b['name'])) { $sets[] = 'name=?'; $vals[] = mb_substr((string) $b['name'], 0, 100); }
        if (is_array($b['roles'] ?? null) && $b['roles']) { $sets[] = 'roles_json=?'; $vals[] = jenc(array_values(array_intersect(ALL_ROLES, $b['roles']))); }
        $vals[] = $m[1];
        $pdo->prepare('UPDATE af_workers SET ' . implode(',', $sets) . ' WHERE id=?')->execute($vals);
        json_out(['ok' => true, 'worker' => get_worker($m[1])]);
    }
    if ($method === 'POST' && preg_match('#^/network/workers/([^/]+)/rotate-token$#', $route, $m)) {
        $new = 'wkt_' . bin2hex(random_bytes(32)); $now = now_ms();
        $pdo->prepare('UPDATE af_workers SET token_hash=?, token_prefix=?, token_rotated_at=?, updated_at=? WHERE id=? AND revoked_at IS NULL')->execute([hash('sha256', $new), substr($new, 0, 14), $now, $now, $m[1]]);
        json_out(['ok' => true, 'workerId' => $m[1], 'deviceToken' => $new]);
    }
    if ($method === 'POST' && preg_match('#^/network/workers/([^/]+)/revoke$#', $route, $m)) {
        $now = now_ms();
        $pdo->prepare("UPDATE af_workers SET revoked_at=?, status='revoked', updated_at=? WHERE id=?")->execute([$now, $now, $m[1]]);
        recover_worker_tasks($m[1], 'Worker revoked by owner');
        json_out(['ok' => true]);
    }
    if ($method === 'DELETE' && preg_match('#^/network/workers/([^/]+)$#', $route, $m)) {
        recover_worker_tasks($m[1], 'Worker removed');
        $pdo->prepare("UPDATE af_network_tasks SET worker_id='' WHERE worker_id=? AND status IN ('done','failed','cancelled')")->execute([$m[1]]);
        $pdo->prepare('DELETE FROM af_worker_heartbeats WHERE worker_id=?')->execute([$m[1]]);
        $pdo->prepare('DELETE FROM af_workers WHERE id=?')->execute([$m[1]]);
        json_out(['ok' => true]);
    }
    if ($method === 'GET' && $route === '/network/enrollment') json_out(['tokens' => list_enrollment()]);
    if ($method === 'POST' && $route === '/network/enrollment') {
        $b = read_json_body(); $ttl = (int) ($b['ttlHours'] ?? 24);
        json_out(['ok' => true] + create_enrollment((string) ($b['label'] ?? 'Worker enrollment'), $ttl));
    }
    if ($method === 'DELETE' && preg_match('#^/network/enrollment/([^/]+)$#', $route, $m)) {
        $pdo->prepare('UPDATE af_enrollment_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL')->execute([now_ms(), $m[1]]);
        json_out(['ok' => true]);
    }
    if ($method === 'GET' && $route === '/network/tasks') {
        json_out(['tasks' => task_list($_GET['status'] ?? null, $_GET['workerId'] ?? null, $_GET['projectId'] ?? null, $_GET['role'] ?? null, (int) ($_GET['limit'] ?? 200)), 'stats' => task_stats()]);
    }
    if ($method === 'POST' && $route === '/network/tasks') {
        $b = read_json_body();
        $res = create_task(['projectId' => $b['projectId'] ?? null, 'role' => (string) ($b['role'] ?? 'maintenance'), 'title' => $b['title'] ?? null, 'prompt' => $b['prompt'] ?? null, 'payload' => is_array($b['payload'] ?? null) ? $b['payload'] : [], 'priority' => (int) ($b['priority'] ?? 50), 'resourceClass' => $b['resourceClass'] ?? null, 'requiredRoles' => is_array($b['requiredRoles'] ?? null) ? $b['requiredRoles'] : null, 'idempotencyKey' => $b['idempotencyKey'] ?? null, 'dependsOn' => is_array($b['dependsOn'] ?? null) ? $b['dependsOn'] : [], 'maxAttempts' => (int) ($b['maxAttempts'] ?? 2), 'source' => $b['source'] ?? 'owner']);
        json_out(['ok' => true] + $res);
    }
    if ($method === 'POST' && preg_match('#^/network/tasks/([^/]+)/cancel$#', $route, $m)) {
        $row = get_task_row($m[1]);
        if (!in_array($row['status'], ['queued', 'claimed', 'running'])) throw new ApiError('Task already finished', 409, 'task_finished');
        $pdo->prepare("UPDATE af_network_tasks SET status='cancelled', error=?, finished_at=?, updated_at=? WHERE id=?")->execute(['لغو توسط مالک', now_ms(), now_ms(), $m[1]]);
        if ($row['project_id']) add_event($row['project_id'], 'task_cancelled', $row['role'], 'تسک توسط مالک لغو شد', ['taskId' => $m[1]], 'central');
        json_out(['ok' => true]);
    }
    if ($method === 'POST' && $route === '/network/scheduler/tick') { scheduler_tick(true); json_out(['ok' => true, 'created' => 0]); }
    if ($method === 'POST' && $route === '/network/migrate') json_out(['ok' => true, 'projects' => 0, 'updated' => 0, 'total' => count(list_projects(1000))]);
    if ($method === 'POST' && $route === '/network/dispatch') {
        $b = read_json_body(); $cid = (string) ($b['candidateId'] ?? '');
        $st = $pdo->prepare('SELECT * FROM af_candidates WHERE id=?'); $st->execute([$cid]); $cand = $st->fetch();
        if (!$cand) throw new ApiError('Candidate not found', 404);
        $project = upsert_project(['id' => 'prj_' . preg_replace('/^cand_/', '', $cand['id']), 'candidateId' => $cand['id'], 'title' => $cand['title'], 'appName' => concise_name($cand['title']), 'status' => 'idea', 'stage' => 'dispatched', 'sourceNodeId' => 'network', 'originalIdea' => trim(($cand['concept'] ?? '') . ' — ' . ($cand['problem'] ?? '')), 'improvedIdea' => $cand['solution'] ?? '', 'problem' => $cand['problem'] ?? '', 'solution' => $cand['solution'] ?? '', 'targetAudience' => $cand['target_users'] ?? '', 'score' => (int) $cand['total_score']], ['eventMessage' => 'ایده برای پردازش در شبکهٔ توزیع‌شده ارسال شد']);
        $pdo->prepare("UPDATE af_candidates SET status='approved', updated_at=? WHERE id=?")->execute([now_ms(), $cand['id']]);
        $task = create_task(['projectId' => $project['id'], 'role' => 'idea_validation', 'title' => 'اعتبارسنجی ایده: ' . $project['title'], 'priority' => 65, 'idempotencyKey' => 'validation:' . $project['id'], 'source' => 'owner', 'prompt' => build_validation_prompt($project)]);
        json_out(['ok' => true, 'project' => $project, 'task' => $task]);
    }
    if ($method === 'GET' && $route === '/projects') {
        $projects = list_projects((int) ($_GET['limit'] ?? 200), $_GET['status'] ?? null, (string) ($_GET['search'] ?? ''), (int) ($_GET['offset'] ?? 0));
        json_out(['projects' => $projects, 'stats' => project_stats()]);
    }
    if ($method === 'GET' && preg_match('#^/projects/([^/]+)/asset/([a-z]+)/([^/]+)$#', $route, $m)) {
        $kind = $m[2]; $name = basename(urldecode($m[3]));
        if (!in_array($kind, ['apk', 'icon', 'screenshot'], true) || $name === '' || str_contains($name, '..')) throw new ApiError('Invalid asset', 400);
        $safeProject = preg_replace('/[^A-Za-z0-9_.-]/', '_', $m[1]);
        $path = __DIR__ . '/relay/' . $safeProject . '/' . $kind . '/' . $name;
        if (!is_file($path)) throw new ApiError('Asset not found', 404);
        $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        $types = ['png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'webp' => 'image/webp', 'apk' => 'application/vnd.android.package-archive'];
        header('Content-Type: ' . ($types[$ext] ?? 'application/octet-stream'));
        header('Content-Length: ' . filesize($path));
        header('Cache-Control: private, max-age=3600');
        readfile($path);
        exit;
    }
    if ($method === 'GET' && preg_match('#^/projects/([^/]+)$#', $route, $m)) {
        $p = project_detail($m[1]); if (!$p) throw new ApiError('Project not found', 404, 'project_not_found');
        json_out(['project' => $p]);
    }
    if ($method === 'POST' && $route === '/projects') {
        $b = read_json_body(); json_out(['ok' => true, 'project' => upsert_project($b, ['eventMessage' => 'پروژه به‌صورت دستی ثبت شد'])]);
    }
    if ($method === 'PATCH' && preg_match('#^/projects/([^/]+)$#', $route, $m)) {
        $b = read_json_body(); $b['id'] = $m[1]; json_out(['ok' => true, 'project' => upsert_project($b, ['nodeId' => 'owner', 'eventMessage' => 'پروژه توسط مالک به‌روزرسانی شد'])]);
    }
    if ($method === 'GET' && $route === '/analytics') json_out(analytics_payload());
    if ($method === 'GET' && $route === '/activity') json_out(['items' => list_activity((int) ($_GET['limit'] ?? 100))]);
    if ($method === 'POST' && $route === '/pricing/estimate') {
        $b = read_json_body(); json_out(['pricing' => pricing_plan(['appName' => $b['appName'] ?? '', 'category' => $b['category'] ?? 'utility', 'mvpFeatures' => is_array($b['features'] ?? null) ? $b['features'] : [], 'monetization' => !empty($b['hasIap']), 'premiumFeatures' => []], (int) ($b['score'] ?? 60))]);
    }
    if ($method === 'GET' && $route === '/config') json_out(['config' => get_config(), 'paths' => ['configDir' => '/hosted/php', 'dataDir' => 'MySQL central database']]);
    if ($method === 'PUT' && $route === '/config') {
        $b = read_json_body(); $patch = [];
        foreach (['opencode', 'telegram', 'network', 'resources', 'research', 'autopilot', 'evolution', 'arion', 'myket', 'ui', 'app', 'distributed', 'build'] as $k) if (isset($b[$k]) && is_array($b[$k])) $patch[$k] = $b[$k];
        $cfg = save_config($patch);
        json_out(['ok' => true, 'config' => $cfg]);
    }
    if ($method === 'GET' && $route === '/system/profile') { $p = system_profile(); json_out(['ok' => true, 'profile' => $p, 'applied' => ['autoScale' => true, 'effectiveAgents' => 4, 'configuredMaxConcurrentBuilds' => 4, 'queueBuildLanes' => 4, 'thresholds' => get_config()['resources']]]); }
    if ($method === 'POST' && $route === '/system/autotune') { $p = system_profile(); save_config(['resources' => ['warningAvailableMb' => $p['recommendedThresholds']['warningAvailableMb'], 'criticalAvailableMb' => $p['recommendedThresholds']['criticalAvailableMb'], 'recoveryAvailableMb' => $p['recommendedThresholds']['recoveryAvailableMb']]]); json_out(['ok' => true, 'profile' => $p, 'applied' => ['autoScale' => true, 'effectiveAgents' => 4, 'thresholds' => $p['recommendedThresholds']], 'runner' => ['ok' => true]]); }
    if ($method === 'POST' && $route === '/control/stop-all') { save_config(['app' => ['paused' => true], 'autopilot' => ['enabled' => false]]); json_out(['ok' => true, 'paused' => true, 'cancelledBuilds' => 0, 'memory' => ['ok' => true]]); }
    if ($method === 'POST' && $route === '/control/start') { save_config(['app' => ['paused' => false], 'autopilot' => ['enabled' => true]]); json_out(['ok' => true, 'paused' => false]); }
    if ($method === 'POST' && $route === '/control/free-memory') json_out(['ok' => true, 'memory' => ['ok' => true, 'stoppedEmulator' => false, 'killedAvds' => 0, 'stoppedGradle' => 0]]);
    if ($method === 'POST' && $route === '/control/ensure-opencode') json_out(['ok' => true, 'opencode' => ['ok' => true, 'already' => true, 'port' => 0, 'note' => 'Workers run their own OpenCode']]);
    if ($method === 'GET' && $route === '/arion/status') json_out(['enabled' => true, 'baseUrl' => 'https://arion.amiraligrr.ir/api/v1', 'authenticated' => false, 'owner' => null, 'appCount' => null, 'error' => 'ARION registration is handled on workers/Node nodes in this distributed PHP deployment.', 'hasCredentials' => false]);
    if ($method === 'GET' && $route === '/myket/status') json_out(['enabled' => true, 'baseUrl' => 'https://developer.myket.ir', 'panelUrl' => 'https://developer.myket.ir', 'tokensUrl' => '', 'hasPanelCredentials' => false, 'panelUsername' => '', 'configuredApps' => [], 'apiCapabilities' => [], 'limitations' => ['انتشار مایکت روی سرور PHP اجرا نمی‌شود و باید از Node central یا Worker دارای پنل انجام شود.']]);
    if ($method === 'GET' && $route === '/myket/deploy/status') json_out(['enabled' => true, 'autoSubmitForReview' => true, 'hasPanelCredentials' => false, 'activeBuildId' => null, 'lastQueuedBuildId' => null, 'lastRunAt' => null, 'lastResult' => null, 'lastError' => null, 'pending' => 0]);
    if ($method === 'POST' && preg_match('#^/myket/deploy/([^/]+)$#', $route, $m)) throw new ApiError('انتشار خودکار مایکت روی سرور مرکزی PHP فعال نیست (هاست اشتراکی امکان اجرای مرورگر/ابزار اندروید ندارد). از Node central یا Worker برای انتشار استفاده شود.', 501, 'not_supported');

    // Legacy page compatibility (read-only summaries from the central network store)
    if ($method === 'GET' && $route === '/opportunities') {
        $status = $_GET['status'] ?? null; $sql = 'SELECT * FROM af_candidates' . ($status ? ' WHERE status=?' : '') . ' ORDER BY total_score DESC, created_at DESC LIMIT ' . max(1, min(100, (int) ($_GET['limit'] ?? 100)));
        $st = $pdo->prepare($sql); $st->execute($status ? [$status] : []);
        $opps = array_map(function ($c) {
            return ['id' => $c['id'], 'sessionId' => $c['session_id'], 'title' => $c['title'], 'concept' => $c['concept'], 'problem' => $c['problem'], 'targetUsers' => $c['target_users'], 'solution' => $c['solution'], 'gaps' => $c['gaps'], 'differentiators' => $c['differentiators'], 'complexity' => $c['complexity'], 'monetization' => jdec($c['monetization_json'], []), 'score' => jdec($c['score_json'], []), 'totalScore' => (int) $c['total_score'], 'confidence' => $c['confidence'], 'evidence' => jdec($c['evidence_json'], []), 'status' => $c['status'], 'createdAt' => (int) $c['created_at'], 'updatedAt' => (int) $c['updated_at']];
        }, $st->fetchAll());
        json_out(['opportunities' => $opps, 'total' => count($opps)]);
    }
    if ($method === 'GET' && preg_match('#^/opportunities/([^/]+)$#', $route, $m)) {
        $st = $pdo->prepare('SELECT * FROM af_candidates WHERE id=?'); $st->execute([$m[1]]); $c = $st->fetch(); if (!$c) throw new ApiError('Opportunity not found', 404);
        json_out(['opportunity' => ['id' => $c['id'], 'title' => $c['title'], 'concept' => $c['concept'], 'problem' => $c['problem'], 'targetUsers' => $c['target_users'], 'solution' => $c['solution'], 'gaps' => $c['gaps'], 'differentiators' => $c['differentiators'], 'complexity' => $c['complexity'], 'monetization' => jdec($c['monetization_json'], []), 'score' => jdec($c['score_json'], []), 'totalScore' => (int) $c['total_score'], 'confidence' => $c['confidence'], 'evidence' => jdec($c['evidence_json'], []), 'status' => $c['status'], 'createdAt' => (int) $c['created_at'], 'updatedAt' => (int) $c['updated_at']], 'sources' => [], 'competitors' => [], 'report' => [], 'build' => null]);
    }
    if ($method === 'GET' && $route === '/research/history') json_out(['sessions' => array_map(fn($r) => ['id' => $r['id'], 'title' => $r['title'], 'query' => $r['query'], 'status' => $r['status'], 'phase' => $r['phase'], 'counters' => jdec($r['counters_json'], []), 'summary' => $r['summary'], 'createdAt' => (int) $r['created_at'], 'updatedAt' => (int) $r['updated_at']], $pdo->query('SELECT * FROM af_sessions ORDER BY created_at DESC LIMIT 50')->fetchAll())]);
    if ($method === 'GET' && $route === '/apps') json_out(['apps' => [], 'pending' => []]);
    if ($method === 'GET' && $route === '/store/pending') json_out(['pendingUploads' => []]);
    if ($method === 'GET' && $route === '/builds') json_out(['builds' => [], 'stats' => ['total' => 0, 'active' => 0, 'completed' => 0, 'failed' => 0], 'active' => null]);
    if ($method === 'GET' && $route === '/requests') json_out(['ok' => true, 'requests' => [], 'counts' => ['total' => 0, 'pending' => 0, 'answered' => 0, 'skipped' => 0]]);
    if ($method === 'GET' && $route === '/evolution') json_out(['ok' => true, 'evolution' => ['enabled' => true, 'running' => false, 'genome' => ['version' => 1, 'updatedAt' => null, 'summary' => 'Central PHP node', 'designTrends' => [], 'uiChecklist' => [], 'logicChecklist' => [], 'ideaPrinciples' => [], 'promptDirectives' => []], 'history' => [], 'lastError' => null]]);
    if ($method === 'GET' && $route === '/telegram') json_out(['enabled' => false, 'configured' => false, 'running' => false, 'botUsername' => null, 'ownerUserId' => '', 'lastError' => null, 'lastUpdateAt' => null, 'recentMessages' => []]);
    if ($method === 'GET' && $route === '/network') json_out(['health' => ['ok' => true, 'latencyMs' => 15], 'proxy' => 'direct HTTPS', 'psiphonProcess' => false, 'storePolicy' => 'direct', 'detected' => [], 'config' => get_config()['network']]);
    if ($method === 'GET' && $route === '/resources') json_out(['snapshot' => ['timestamp' => now_ms(), 'totalMb' => system_profile()['totalMemMb'], 'availableMb' => system_profile()['availableMemMb'], 'freeMb' => system_profile()['availableMemMb'], 'usedMb' => max(0, system_profile()['totalMemMb'] - system_profile()['availableMemMb']), 'swapTotalMb' => 0, 'swapUsedMb' => 0, 'swapPercent' => 0, 'cpuPercent' => 0, 'load1' => 0, 'load5' => 0, 'ownRssMb' => 32, 'browser' => ['rssMb' => 0, 'count' => 0], 'opencode' => ['rssMb' => 0, 'count' => 0], 'processCount' => 1, 'level' => 'normal', 'levelReason' => 'PHP hosting coordination node', 'canScheduleHeavy' => true, 'queueSize' => 0, 'concurrencyLimit' => 1, 'thresholds' => get_config()['resources'], 'recommendations' => []], 'browser' => ['available' => false, 'running' => false]]);
    if ($method === 'GET' && $route === '/backups') json_out(['backups' => []]);
    if ($method === 'GET' && $route === '/diagnostics') json_out(['machine' => system_profile(), 'checks' => [['id' => 'php', 'label' => 'PHP central host', 'status' => 'pass', 'detail' => 'PHP ' . PHP_VERSION . ' / MySQL']], 'summary' => ['pass' => 1, 'warn' => 0, 'fail' => 0], 'generatedAt' => gmdate('c'), 'writtenTo' => '']);

    throw new ApiError('Endpoint not found: ' . $method . ' ' . $route, 404, 'not_found');
} catch (ApiError $e) {
    api_error($e->getMessage(), $e->httpStatus, $e->errCode);
} catch (Throwable $e) {
    error_log('[appfactory-api] ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    api_error('Internal server error: ' . $e->getMessage(), 500, 'internal_error');
}
