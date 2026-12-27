<?php
require __DIR__ . '/lib.php';
start_session();
if (!is_owner()) { header('Location: /login.php'); exit; }
$app = __DIR__ . '/app.html';
if (!is_file($app)) { http_response_code(500); echo 'AppFactory dashboard build missing'; exit; }
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-store');
$html = file_get_contents($app);
$logout = '<a href="/logout.php" style="position:fixed;left:14px;bottom:14px;z-index:999;padding:7px 11px;border-radius:10px;background:rgba(12,16,40,.88);border:1px solid rgba(167,139,250,.3);color:#c4b5fd;font:11px system-ui;text-decoration:none;backdrop-filter:blur(10px)">خروج از حساب</a>';
$html = str_replace('</body>', $logout . '</body>', $html);
echo $html;
