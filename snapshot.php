<?php
/**
 * NetraGo binary snapshot server (WebP / JPEG / PNG).
 * Serves stored snapshot files lazily with Moodle auth or signed portal tokens.
 *
 * @package    local_netrago
 * @copyright  2026 Tateta
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

require_once(__DIR__ . '/../../config.php');
require_once(__DIR__ . '/lib.php');

$logid = required_param('id', PARAM_INT);
$exp   = optional_param('exp', 0, PARAM_INT);
$sig   = optional_param('sig', '', PARAM_ALPHANUMEXT);

$authorized = false;
if ($exp > 0 && !empty($sig)) {
    if (time() <= $exp) {
        $expected = hash_hmac('sha256', $logid . ':' . $exp, local_netrago_snapshot_secret());
        if (hash_equals($expected, $sig)) {
            $authorized = true;
        }
    }
}

$log = $DB->get_record('local_netrago_logs', ['id' => $logid], 'id, cmid, userid, imagedata');
if (!$log || empty($log->imagedata)) {
    http_response_code(404);
    die('Not found');
}

if (!$authorized) {
    require_login();
    $cm = get_coursemodule_from_id('', $log->cmid, 0, false, MUST_EXIST);
    $context = context_module::instance($cm->id);
    if ((int)$USER->id !== (int)$log->userid) {
        require_capability('local/netrago:viewreports', $context);
    }
}

if (class_exists('\core\session\manager')) {
    \core\session\manager::write_close();
}

$imagedata = $log->imagedata;

if (strpos($imagedata, 'file:') === 0) {
    $relpath = substr($imagedata, 5);
    if (strpos($relpath, '..') !== false || !preg_match('/^[0-9]+\/[0-9]+\/[a-zA-Z0-9_.-]+$/', $relpath)) {
        http_response_code(400);
        die('Invalid path');
    }
    $fullpath = $CFG->dataroot . '/netrago_snapshots/' . $relpath;
    if (!is_file($fullpath)) {
        http_response_code(404);
        die('File missing');
    }

    $ext = strtolower(pathinfo($fullpath, PATHINFO_EXTENSION));
    $mime = ($ext === 'webp') ? 'image/webp' : (($ext === 'png') ? 'image/png' : 'image/jpeg');

    header('Content-Type: ' . $mime);
    header('Content-Length: ' . filesize($fullpath));
    header('Cache-Control: private, max-age=86400');
    readfile($fullpath);
    die();
}

// Legacy base64 data URI fallback
if (preg_match('/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/', $imagedata, $m)) {
    $binary = base64_decode($m[2], true);
    if ($binary !== false) {
        header('Content-Type: ' . $m[1]);
        header('Content-Length: ' . strlen($binary));
        header('Cache-Control: private, max-age=86400');
        echo $binary;
        die();
    }
}

http_response_code(404);
die('Unsupported format');
