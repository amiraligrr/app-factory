<?php
require __DIR__ . '/lib.php';
start_session();
$error = '';
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $user = trim((string) ($_POST['username'] ?? ''));
    $pass = (string) ($_POST['password'] ?? '');
    if (hash_equals((string) cfg('owner_user'), $user) && hash_equals((string) cfg('owner_pass'), $pass)) {
        $_SESSION['af_owner'] = $user;
        session_regenerate_id(true);
        header('Location: /');
        exit;
    }
    usleep(400000);
    $error = 'نام کاربری یا رمز عبور نادرست است.';
}
if (is_owner()) { header('Location: /'); exit; }
?>
<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>ورود — AppFactory AI</title>
<style>
*{box-sizing:border-box}html,body{margin:0;height:100%;font-family:system-ui,'Segoe UI',Tahoma,sans-serif;background:#050616;color:#f4f6ff;overflow:hidden}
.wrap{min-height:100%;display:flex;align-items:center;justify-content:center;padding:24px;background:radial-gradient(800px 500px at 80% 0%,rgba(139,92,246,.35),transparent 60%),radial-gradient(700px 500px at 0% 100%,rgba(56,189,248,.2),transparent 60%),linear-gradient(160deg,#070a20,#050616)}
.card{width:min(410px,94vw);padding:30px;border-radius:24px;background:linear-gradient(165deg,rgba(22,28,66,.85),rgba(10,14,38,.82));border:1px solid rgba(167,139,250,.28);box-shadow:0 30px 90px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.08);backdrop-filter:blur(20px);text-align:center}
.icon{width:78px;height:78px;border-radius:24px;margin:0 auto 12px;box-shadow:0 0 42px rgba(139,92,246,.6);display:block;object-fit:cover}
h1{font-size:22px;margin:0 0 4px;font-weight:760;letter-spacing:-.02em}.sub{color:#9aa5cc;font-size:12px;line-height:1.9;margin-bottom:18px}
label{display:block;text-align:right;font-size:11px;color:#9aa5cc;margin:10px 0 5px}
input{width:100%;padding:11px 13px;border-radius:12px;border:1px solid rgba(148,163,255,.18);background:rgba(6,10,30,.6);color:#fff;font-size:13px;outline:0}
input:focus{border-color:rgba(167,139,250,.6);box-shadow:0 0 0 3px rgba(139,92,246,.16)}
button{width:100%;margin-top:18px;padding:12px;border:0;border-radius:12px;background:linear-gradient(135deg,#8b5cf6,#6d28d9 55%,#4f46e5);color:#fff;font-size:13px;font-weight:650;cursor:pointer;box-shadow:0 10px 28px rgba(109,40,217,.4)}
button:hover{filter:brightness(1.08)}
.err{background:rgba(255,107,139,.12);border:1px solid rgba(255,107,139,.35);color:#ffb3c2;border-radius:11px;padding:9px 11px;font-size:11.5px;margin-bottom:12px;text-align:right}
.foot{margin-top:16px;display:flex;align-items:center;justify-content:center;gap:8px;font-size:10px;color:#6e7aa3}
.foot img{height:34px;border-radius:8px}
</style>
</head>
<body>
<div class="wrap"><form class="card" method="post" action="/login.php">
  <img class="icon" src="/appfactory-icon.png" alt="AppFactory">
  <h1>AppFactory AI</h1>
  <div class="sub">شبکهٔ خودمختار تولید اپلیکیشن — ورود مالک<br>Powered by ARION</div>
  <?php if ($error): ?><div class="err"><?= htmlspecialchars($error, ENT_QUOTES, 'UTF-8') ?></div><?php endif; ?>
  <label for="username">نام کاربری</label>
  <input id="username" name="username" autocomplete="username" autofocus required>
  <label for="password">رمز عبور</label>
  <input id="password" name="password" type="password" autocomplete="current-password" required>
  <button type="submit">ورود به داشبورد</button>
  <div class="foot"><span>AppFactory · Distributed Network</span></div>
</form></div>
</body>
</html>
