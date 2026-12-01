<?php
/**
 * NetraGo Mobile Side-Camera AJAX endpoint.
 * Handles smartphone heartbeat, snapshot uploads, and laptop status polling.
 *
 * @package    local_netrago
 * @copyright  2026 Tateta
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

define('AJAX_SCRIPT', true);
require_once(__DIR__ . '/../../config.php');
require_once(__DIR__ . '/lib.php');

// Release Moodle session lock immediately so 1 FPS uploads & polls never block each other.
if (class_exists('\core\session\manager')) {
    \core\session\manager::write_close();
}

$action = required_param('action', PARAM_ALPHA);
$cmid   = required_param('cmid', PARAM_INT);
$uid    = required_param('uid', PARAM_INT);
$exp    = required_param('exp', PARAM_INT);
$sig    = required_param('sig', PARAM_ALPHANUMEXT);

header('Content-Type: application/json');

// Verify HMAC signature
$secret = !empty($CFG->passwordsaltmain) ? $CFG->passwordsaltmain : 'netrago_dualcam_secret_2026';
$expected_sig = hash_hmac('sha256', $cmid . ':' . $uid . ':' . $exp, $secret);

if (!hash_equals($expected_sig, $sig)) {
    echo json_encode(['error' => 'Invalid security signature']);
    die();
}

if (time() > $exp) {
    echo json_encode(['error' => 'Pairing session expired']);
    die();
}

$tempdir = $CFG->dataroot . '/temp';
if (!is_dir($tempdir)) {
    @mkdir($tempdir, 0777, true);
}
$statusfile = $tempdir . '/netrago_mobile_' . $cmid . '_' . $uid . '.json';
$framefile  = $tempdir . '/netrago_mobile_frame_' . $cmid . '_' . $uid . '.txt';

if ($action === 'upload') {
    // Check if laptop already terminated the exam session (finished or max strikes)
    if (file_exists($statusfile)) {
        $existing = json_decode(@file_get_contents($statusfile), true);
        if (!empty($existing['terminated'])) {
            echo json_encode([
                'success'    => false,
                'terminated' => true,
                'reason'     => $existing['reason'] ?? 'Exam session ended',
            ]);
            die();
        }
    }

    $imagedata   = optional_param('imagedata', '', PARAM_RAW);
    $save_log    = optional_param('savelog', 0, PARAM_INT);
    $alert_event = optional_param('alertevent', '', PARAM_ALPHANUMEXT);

    if (strlen($imagedata) > 1500000) {
        echo json_encode(['error' => 'Image payload too large']);
        die();
    }

    $now = time();
    $state = [
        'connected' => true,
        'last_seen' => $now,
        'cmid'      => $cmid,
        'userid'    => $uid,
        'alert'     => $alert_event,
    ];
    file_put_contents($statusfile, json_encode($state));

    if (!empty($imagedata)) {
        @file_put_contents($framefile, $imagedata);
    }

    // Persist periodic snapshot OR immediate alert snapshot to Moodle proctoring logs
    if (($save_log === 1 || !empty($alert_event)) && !empty($imagedata)) {
        $evtype = !empty($alert_event) ? $alert_event : 'side_cam_snapshot';
        $log = new stdClass();
        $log->cmid        = $cmid;
        $log->userid      = $uid;
        $log->eventtype   = $evtype;
        $log->imagedata   = local_netrago_save_snapshot_file($imagedata, $cmid, $uid, $evtype);
        $log->timecreated = $now;
        $DB->insert_record('local_netrago_logs', $log);
    }

    echo json_encode(['success' => true, 'timestamp' => $now]);
    die();
}

if ($action === 'terminate') {
    $reason = optional_param('reason', 'Exam session ended', PARAM_TEXT);
    $state = [
        'connected'  => false,
        'terminated' => true,
        'reason'     => $reason,
        'last_seen'  => time(),
    ];
    file_put_contents($statusfile, json_encode($state));
    if (file_exists($framefile)) @unlink($framefile);

    $log = new stdClass();
    $log->cmid        = $cmid;
    $log->userid      = $uid;
    $log->eventtype   = 'side_cam_auto_logout';
    $log->imagedata   = '';
    $log->timecreated = time();
    $DB->insert_record('local_netrago_logs', $log);

    echo json_encode(['success' => true, 'terminated' => true]);
    die();
}

if ($action === 'disconnect') {
    if (file_exists($statusfile)) @unlink($statusfile);
    if (file_exists($framefile)) @unlink($framefile);

    $log = new stdClass();
    $log->cmid        = $cmid;
    $log->userid      = $uid;
    $log->eventtype   = 'side_cam_logout';
    $log->imagedata   = '';
    $log->timecreated = time();
    $DB->insert_record('local_netrago_logs', $log);

    echo json_encode(['success' => true, 'disconnected' => true]);
    die();
}

if ($action === 'status') {
    if (!file_exists($statusfile)) {
        echo json_encode(['connected' => false, 'last_seen' => 0, 'age' => 9999]);
        die();
    }

    $raw = @file_get_contents($statusfile);
    $data = json_decode($raw, true);
    $last_seen = isset($data['last_seen']) ? (int)$data['last_seen'] : 0;
    $age = time() - $last_seen;
    $is_connected = ($last_seen > 0 && $age <= 20);
    $latest_frame = ($is_connected && file_exists($framefile)) ? @file_get_contents($framefile) : '';

    echo json_encode([
        'connected'    => $is_connected,
        'last_seen'    => $last_seen,
        'age'          => $age,
        'latest_frame' => $latest_frame,
    ]);
    die();
}

echo json_encode(['error' => 'Invalid action']);
