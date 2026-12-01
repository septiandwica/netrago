<?php
/**
 * NetraGo Proctoring iFrame Wrapper Page
 *
 * @package    local_netrago
 * @copyright  2026 Tateta
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

require_once(__DIR__ . '/../../config.php');

$cmid = required_param('cmid', PARAM_INT);
$url = required_param('url', PARAM_URL); // The original attempt.php URL to load in the iframe

// Capture all POST data so we can relay it to the iframe later
$post_data = $_POST;


require_login();

$cm = get_coursemodule_from_id('', $cmid, 0, false, MUST_EXIST);
$course = $DB->get_record('course', ['id' => $cm->course], '*', MUST_EXIST);
$context = context_module::instance($cm->id);

// Prevent open redirect: only allow URLs within this Moodle installation.
if (strpos($url, $CFG->wwwroot) !== 0) {
    throw new \moodle_exception('invalidurl', 'error');
}

$PAGE->set_url('/local/netrago/proctor.php', ['cmid' => $cmid]);
$PAGE->set_context($context);
$PAGE->set_cm($cm, $course);
$PAGE->set_title('NetraGo Proctoring Session');
$PAGE->set_heading($course->fullname);

// VERY IMPORTANT: Use embedded layout so Moodle header/footer doesn't take up space
$PAGE->set_pagelayout('embedded');

// Fetch Settings
$settings = $DB->get_record('local_netrago', ['cmid' => $cmid]);
if (!$settings) {
    // No proctoring settings for this CM — redirect to the attempt directly.
    redirect(new moodle_url($url));
}

// Persistent Strikes Calculation (Per-Attempt)
$violation_count = 0;
if ($cm->modname === 'quiz') {
    $quiz = $DB->get_record('quiz', ['id' => $cm->instance]);
    $lastattempts = $DB->get_records('quiz_attempts', ['quiz' => $quiz->id, 'userid' => $USER->id], 'attempt DESC', '*', 0, 1);
    if ($lastattempts) {
        $lastattempt = reset($lastattempts);
        if (empty($lastattempt->timefinish)) {
            // Attempt is currently in progress. Count violations since it started.
            $violation_count = $DB->count_records_select('local_netrago_logs', 
                "userid = ? AND cmid = ? AND timecreated >= ? AND (eventtype LIKE '%violation%' OR eventtype LIKE '%focus_loss%' OR eventtype LIKE '%tab_switch%')", 
                [$USER->id, $cmid, $lastattempt->timestart]);
        }
    }
} else {
    // For non-quiz activities, we count everything in the last 2 hours as a heuristic
    $twelvehoursago = time() - (2 * 3600);
    $violation_count = $DB->count_records_select('local_netrago_logs', 
        "userid = ? AND cmid = ? AND timecreated >= ? AND (eventtype LIKE '%violation%' OR eventtype LIKE '%focus_loss%' OR eventtype LIKE '%tab_switch%')", 
        [$USER->id, $cmid, $twelvehoursago]);
}

$kyc = $DB->get_record('local_netrago_kyc', ['userid' => $USER->id, 'cmid' => $cmid]);
$master_field = $DB->get_record('user_info_field', ['shortname' => 'netrago_master_face']);
$master_descriptor = null;
if ($master_field) {
    $master_data = $DB->get_record('user_info_data', ['userid' => $USER->id, 'fieldid' => $master_field->id]);
    if ($master_data && !empty($master_data->data)) {
        $master_descriptor = $master_data->data;
    }
}
$descriptor_to_use = $kyc ? $kyc->descriptor : ($master_descriptor ? $master_descriptor : null);

// Detect Safe Exam Browser (SEB) via HTTP headers or User-Agent
$is_seb = (!empty($_SERVER['HTTP_X_SAFEEXAMBROWSER_CONFIGKEYHASH']) || 
           !empty($_SERVER['HTTP_X_SAFEEXAMBROWSER_REQUESTHASH']) || 
           (isset($_SERVER['HTTP_USER_AGENT']) && stripos($_SERVER['HTTP_USER_AGENT'], 'SafeExamBrowser') !== false) ||
           optional_param('seb', 0, PARAM_INT) == 1);

$cfg_tabswitch = get_config('local_netrago', 'allow_tabswitch');
$cfg_objdetect = get_config('local_netrago', 'allow_object_detection');
$cfg_dualcam   = get_config('local_netrago', 'allow_dualcam');
$cfg_req_dual  = get_config('local_netrago', 'require_dualcam');
$default_maxstrikes = get_config('local_netrago', 'default_maxstrikes');
$fallback_maxstrikes = ($default_maxstrikes !== false && $default_maxstrikes !== null) ? (int)$default_maxstrikes : 3;

$global_allow_dual = ($cfg_dualcam === false) ? 1 : (int)$cfg_dualcam;
if ($global_allow_dual === 0) {
    $activity_allow_dual = 0;
    $activity_req_dual = 0;
} elseif (isset($settings->requiredualcam)) {
    $dc_mode = (int)$settings->requiredualcam;
    $activity_allow_dual = ($dc_mode > 0) ? 1 : 0;
    $activity_req_dual = ($dc_mode === 2) ? 1 : 0;
} else {
    $activity_allow_dual = 1;
    $activity_req_dual = ($cfg_req_dual === false) ? 0 : (int)$cfg_req_dual;
}

$config = [
    'cmid' => $cmid,
    'courseid' => (int)$cm->course,
    'current_strikes' => $violation_count,
    'userid' => $USER->id,
    'is_seb' => $is_seb ? 1 : 0,
    'requirecamera' => get_config('local_netrago', 'allow_camera') ? ($settings->requirecamera ?? 0) : 0,
    'requireaudio' => get_config('local_netrago', 'allow_audio') ? ($settings->requireaudio ?? 0) : 0,
    'requirefullscreen' => get_config('local_netrago', 'allow_fullscreen') ? ($settings->requirefullscreen ?? 0) : 0,
    'requirescreencapture' => get_config('local_netrago', 'allow_screencapture') ? ($settings->requirescreencapture ?? 0) : 0,
    'disablecopypaste' => get_config('local_netrago', 'allow_copypaste') ? ($settings->disablecopypaste ?? 0) : 0,
    'allow_focusloss' => get_config('local_netrago', 'allow_focusloss') ? ($settings->disablefocusloss ?? 0) : 0,
    'allow_devtools' => get_config('local_netrago', 'allow_devtools') ? ($settings->disabledevtools ?? 0) : 0,
    'allow_tabswitch' => ($cfg_tabswitch === false) ? 1 : (int)$cfg_tabswitch,
    'allow_object_detection' => ($cfg_objdetect === false) ? 1 : (int)$cfg_objdetect,
    'allow_dualcam' => $activity_allow_dual,
    'require_dualcam' => $activity_req_dual,
    'maxstrikes' => isset($settings->maxstrikes) ? (int)$settings->maxstrikes : $fallback_maxstrikes,
    'ajaxurl' => (new moodle_url('/local/netrago/ajax.php'))->out(false),
    'descriptor' => $descriptor_to_use,
    'attempt_url' => $url,
    'requirekyc' => isset($settings->requirekyc) ? $settings->requirekyc : 1
];

// Generate Dual-Camera Mobile Pairing URLs
$pair_exp = time() + 14400; // 4 hours validity
$pair_secret = !empty($CFG->passwordsaltmain) ? $CFG->passwordsaltmain : 'netrago_dualcam_secret_2026';
$pair_sig = hash_hmac('sha256', $cmid . ':' . $USER->id . ':' . $pair_exp, $pair_secret);
$mobile_cam_url = (new moodle_url('/local/netrago/mobile_cam.php', [
    'cmid' => $cmid,
    'uid'  => $USER->id,
    'exp'  => $pair_exp,
    'sig'  => $pair_sig,
]))->out(false);
$mobile_status_url = (new moodle_url('/local/netrago/ajax_mobile.php', [
    'action' => 'status',
    'cmid'   => $cmid,
    'uid'    => $USER->id,
    'exp'    => $pair_exp,
    'sig'    => $pair_sig,
]))->out(false);

$config['mobile_cam_url'] = $mobile_cam_url;
$config['mobile_status_url'] = $mobile_status_url;

// Reset any stale terminated flag from a previous attempt so a fresh QR pairing works cleanly
$stale_status_file = $CFG->dataroot . '/temp/netrago_mobile_' . $cmid . '_' . $USER->id . '.json';
if (file_exists($stale_status_file)) {
    @unlink($stale_status_file);
}

$requirekyc = isset($settings->requirekyc) ? $settings->requirekyc : 1;
$requires_password = false;
if ($cm->modname === 'quiz') {
    $quiz = $DB->get_record('quiz', ['id' => $cm->instance], 'password', IGNORE_MISSING);
    if ($quiz && !empty($quiz->password)) {
        $requires_password = true;
    }
}

// No-JS Fallback / Loading Overlay
$warningmsg = get_string('js_required_warning', 'local_netrago');
$context_data = [
    'is_seb' => $is_seb,
    'requirekyc' => $requirekyc,
    'requirecamera' => $config['requirecamera'],
    'requireaudio' => $config['requireaudio'],
    'requirefullscreen' => $config['requirefullscreen'],
    'requirescreencapture' => $config['requirescreencapture'],
    'disablecopypaste' => $config['disablecopypaste'],
    'disablefocusloss' => $config['allow_focusloss'],
    'disabledevtools' => $config['allow_devtools'],
    'allow_dualcam' => $config['allow_dualcam'],
    'require_dualcam' => ($config['allow_dualcam'] && $config['require_dualcam']) ? 1 : 0,
    'maxstrikes' => $config['maxstrikes'],
    'mobile_cam_url' => $mobile_cam_url,
    'mobile_qr_url' => 'https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=' . urlencode($mobile_cam_url),
];

// Generate a hidden form containing all original POST variables
$hidden_form_html = "<form id='nf-hidden-start-form' method='POST' action='" . htmlspecialchars($url) . "' target='netrago-quiz-iframe' style='display:none;'>";
foreach ($post_data as $key => $val) {
    if (is_array($val)) {
        foreach ($val as $v) {
            $hidden_form_html .= "<input type='hidden' name='" . htmlspecialchars($key) . "[]' value='" . htmlspecialchars($v) . "'>";
        }
    } else {
        $hidden_form_html .= "<input type='hidden' name='" . htmlspecialchars($key) . "' value='" . htmlspecialchars($val) . "'>";
    }
}
$hidden_form_html .= "</form>";

$context_data['hidden_form'] = $hidden_form_html;

$faceapi_url = new moodle_url('/local/netrago/amd/src/face-api.min.js');
$js_injection = "
<script>var _temp_define = window.define; window.define = undefined;</script>
<script src=\"{$faceapi_url}\"></script>
<script>window.define = _temp_define;</script>
<script>
    window.netragoKycCompleted = " . (($kyc || !$requirekyc) ? 'true' : 'false') . ";
    window.netragoHasMasterFace = " . ($master_descriptor ? 'true' : 'false') . ";
    window.netragoKycAjaxUrl = '" . (new moodle_url('/local/netrago/ajax_kyc.php'))->out(false) . "';
    window.netragoIsSEB = " . ($is_seb ? 'true' : 'false') . ";
</script>
";
$CFG->additionalhtmlhead .= $js_injection;
$PAGE->requires->js_call_amd('local_netrago/proctoringv2', 'init', [$config]);
// Load KYC script directly
$PAGE->requires->js_call_amd('local_netrago/kycv2', 'init', [[
    'cmid' => $cmid,
    'ajaxurl' => (new moodle_url('/local/netrago/ajax_kyc.php'))->out(false),
    'has_master_face' => $master_descriptor ? true : false,
    'requirecamera' => $settings->requirecamera,
    'requireaudio' => $settings->requireaudio ?? 0,
    'requirekyc' => $requirekyc,
    'is_seb' => $is_seb ? 1 : 0
]]);

echo $OUTPUT->header();

echo $OUTPUT->render_from_template('local_netrago/proctor', $context_data);

echo $OUTPUT->footer();
