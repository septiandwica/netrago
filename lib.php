<?php
/**
 * NetraGo core library functions.
 *
 * @package    local_netrago
 * @copyright  2026 Tateta
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

defined('MOODLE_INTERNAL') || die();

/**
 * Injects NetraGo settings into all activity module configuration forms.
 *
 * @param moodleform_mod $formwrapper The moodle quickforms wrapper object.
 * @param MoodleQuickForm $mform The actual form object.
 */
function local_netrago_coursemodule_standard_elements($formwrapper, $mform) {
    global $DB;

    // Check if plugin is globally enabled
    if (!get_config('local_netrago', 'enable_plugin')) {
        return;
    }

    $mform->addElement('header', 'netragoheader', get_string('netragoproctoring', 'local_netrago'));

    if (get_config('local_netrago', 'allow_camera')) {
        $mform->addElement('selectyesno', 'netrago_requirecamera', get_string('requirecamera', 'local_netrago'));
        $mform->addHelpButton('netrago_requirecamera', 'requirecamera', 'local_netrago');
        $mform->setDefault('netrago_requirecamera', 0);

        $mform->addElement('selectyesno', 'netrago_requirekyc', get_string('requirekyc', 'local_netrago'));
        $mform->addHelpButton('netrago_requirekyc', 'requirekyc', 'local_netrago');
        $mform->setDefault('netrago_requirekyc', 1);
        $mform->hideIf('netrago_requirekyc', 'netrago_requirecamera', 'eq', 0);
    }

    if (get_config('local_netrago', 'allow_audio')) {
        $mform->addElement('selectyesno', 'netrago_requireaudio', get_string('requireaudio', 'local_netrago'));
        $mform->addHelpButton('netrago_requireaudio', 'requireaudio', 'local_netrago');
        $mform->setDefault('netrago_requireaudio', 0);
    }

    if (get_config('local_netrago', 'allow_fullscreen')) {
        $mform->addElement('selectyesno', 'netrago_requirefullscreen', get_string('requirefullscreen', 'local_netrago'));
        $mform->addHelpButton('netrago_requirefullscreen', 'requirefullscreen', 'local_netrago');
        $mform->setDefault('netrago_requirefullscreen', 0);
    }

    if (get_config('local_netrago', 'allow_screencapture')) {
        $mform->addElement('selectyesno', 'netrago_requirescreencapture', get_string('requirescreencapture', 'local_netrago'));
        $mform->addHelpButton('netrago_requirescreencapture', 'requirescreencapture', 'local_netrago');
        $mform->setDefault('netrago_requirescreencapture', 0);
    }

    $allow_dualcam_cfg = get_config('local_netrago', 'allow_dualcam');
    if ($allow_dualcam_cfg === false || $allow_dualcam_cfg == 1) {
        $dualcam_options = [
            0 => 'No (Disabled)',
            1 => 'Optional (Allow Smartphone QR Pairing)',
            2 => 'Yes (Mandatory - Required to Start)',
        ];
        $default_dualcam = get_config('local_netrago', 'require_dualcam') ? 2 : 0;
        $mform->addElement('select', 'netrago_requiredualcam', get_string('requiredualcam', 'local_netrago'), $dualcam_options);
        $mform->setType('netrago_requiredualcam', PARAM_INT);
        $mform->addHelpButton('netrago_requiredualcam', 'requiredualcam', 'local_netrago');
        $mform->setDefault('netrago_requiredualcam', $default_dualcam);
    }

    if (get_config('local_netrago', 'allow_copypaste')) {
        $mform->addElement('selectyesno', 'netrago_disablecopypaste', get_string('disablecopypaste', 'local_netrago'));
        $mform->addHelpButton('netrago_disablecopypaste', 'disablecopypaste', 'local_netrago');
        $mform->setDefault('netrago_disablecopypaste', 0);
    }

    if (get_config('local_netrago', 'allow_focusloss')) {
        $mform->addElement('selectyesno', 'netrago_disablefocusloss', get_string('disablefocusloss', 'local_netrago'));
        $mform->addHelpButton('netrago_disablefocusloss', 'disablefocusloss', 'local_netrago');
        $mform->setDefault('netrago_disablefocusloss', 0);
    }

    if (get_config('local_netrago', 'allow_devtools')) {
        $mform->addElement('selectyesno', 'netrago_disabledevtools', get_string('disabledevtools', 'local_netrago'));
        $mform->addHelpButton('netrago_disabledevtools', 'disabledevtools', 'local_netrago');
        $mform->setDefault('netrago_disabledevtools', 0);
    }

    $default_maxstrikes = get_config('local_netrago', 'default_maxstrikes');
    if ($default_maxstrikes === false || $default_maxstrikes === null) {
        $default_maxstrikes = 3;
    }

    $strike_options = [
        0  => 'No Limit (Disabled - Log Violations Only)',
        1  => '1 Violation',
        2  => '2 Violations',
        3  => '3 Violations',
        5  => '5 Violations',
        10 => '10 Violations',
        15 => '15 Violations',
    ];
    $mform->addElement('select', 'netrago_maxstrikes', get_string('maxstrikes', 'local_netrago'), $strike_options);
    $mform->setType('netrago_maxstrikes', PARAM_INT);
    $mform->addHelpButton('netrago_maxstrikes', 'maxstrikes', 'local_netrago');
    $mform->setDefault('netrago_maxstrikes', (int)$default_maxstrikes);

    // If editing an existing module, load the current settings.
    $cm = $formwrapper->get_coursemodule();
    if ($cm && $cm->id) {
        $settings = $DB->get_record('local_netrago', ['cmid' => $cm->id]);
        if ($settings) {
            $mform->setDefault('netrago_requirecamera', $settings->requirecamera);
            $mform->setDefault('netrago_requirekyc', isset($settings->requirekyc) ? $settings->requirekyc : 1);
            $mform->setDefault('netrago_requireaudio', isset($settings->requireaudio) ? $settings->requireaudio : 0);
            $mform->setDefault('netrago_requirefullscreen', $settings->requirefullscreen);
            $mform->setDefault('netrago_requirescreencapture', $settings->requirescreencapture ?? 0);
            $mform->setDefault('netrago_requiredualcam', $settings->requiredualcam ?? 0);
            $mform->setDefault('netrago_disablecopypaste', $settings->disablecopypaste);
            $mform->setDefault('netrago_disablefocusloss', $settings->disablefocusloss ?? 0);
            $mform->setDefault('netrago_disabledevtools', $settings->disabledevtools ?? 0);
            $mform->setDefault('netrago_maxstrikes', $settings->maxstrikes ?? 3);
        }
    }
}

/**
 * Saves NetraGo settings when an activity module is saved.
 *
 * @param stdClass $data The data submitted from the form.
 * @param stdClass $course The course object.
 */
function local_netrago_coursemodule_edit_post_actions($data, $course) {
    global $DB;

    // If we don't have a coursemodule ID, we can't save. This hook is called after the CM is created.
    if (!isset($data->coursemodule)) {
        return $data;
    }

    $cmid = $data->coursemodule;
    $settings = $DB->get_record('local_netrago', ['cmid' => $cmid]);

    $requirecamera = isset($data->netrago_requirecamera) ? $data->netrago_requirecamera : 0;
    $requirekyc = isset($data->netrago_requirekyc) ? $data->netrago_requirekyc : 1;
    $requireaudio = isset($data->netrago_requireaudio) ? $data->netrago_requireaudio : 0;
    $requirefullscreen = isset($data->netrago_requirefullscreen) ? $data->netrago_requirefullscreen : 0;
    $requirescreencapture = isset($data->netrago_requirescreencapture) ? $data->netrago_requirescreencapture : 0;
    $requiredualcam = isset($data->netrago_requiredualcam) ? (int)$data->netrago_requiredualcam : 0;
    $disablecopypaste = isset($data->netrago_disablecopypaste) ? $data->netrago_disablecopypaste : 0;
    $disablefocusloss = isset($data->netrago_disablefocusloss) ? $data->netrago_disablefocusloss : 0;
    $disabledevtools = isset($data->netrago_disabledevtools) ? $data->netrago_disabledevtools : 0;
    $maxstrikes = isset($data->netrago_maxstrikes) ? $data->netrago_maxstrikes : 3;

    if ($requirecamera || $requireaudio || $requirefullscreen || $requirescreencapture || $requiredualcam || $disablecopypaste || $disablefocusloss || $disabledevtools) {
        $record = new stdClass();
        $record->cmid = $cmid;
        $record->requirecamera = $requirecamera;
        $record->requirekyc = $requirekyc;
        $record->requireaudio = $requireaudio;
        $record->requirefullscreen = $requirefullscreen;
        $record->requirescreencapture = $requirescreencapture;
        $record->requiredualcam = $requiredualcam;
        $record->disablecopypaste = $disablecopypaste;
        $record->disablefocusloss = $disablefocusloss;
        $record->disabledevtools = $disabledevtools;
        $record->maxstrikes = $maxstrikes;

        if ($settings) {
            $record->id = $settings->id;
            $DB->update_record('local_netrago', $record);
        } else {
            $DB->insert_record('local_netrago', $record);
        }
    } else if ($settings) {
        $DB->delete_records('local_netrago', ['id' => $settings->id]);
    }

    return $data;
}

/**
 * Injects NetraGo Proctoring Javascript on relevant activity pages.
 * We use extend_navigation as it is a standard Moodle callback that runs on every page.
 */
function local_netrago_extend_navigation(global_navigation $nav) {
    global $PAGE, $USER, $DB, $CFG;

    // Check global enable (default to 1 if not set in db yet)
    $enabled = get_config('local_netrago', 'enable_plugin');
    if ($enabled === false) {
        $enabled = 1;
    }
    if (!$enabled) {
        return;
    }

    // Ignore if not logged in or is guest
    if (!isloggedin() || isguestuser()) {
        return;
    }

        $urlpath = '';
        if ($PAGE->url) {
            $urlpath = $PAGE->url->out_as_local_url(false);
        } else {
            $urlpath = optional_param('', '', PARAM_LOCALURL);
        }

    // Inject into Course Grader Report (Course Gradebook)
    if (strpos($urlpath, '/grade/report/grader/index.php') !== false) {
        $courseid = optional_param('id', 0, PARAM_INT);
        if ($courseid && has_capability('moodle/course:manageactivities', context_course::instance($courseid))) {
            $sql = "SELECT l.userid, COUNT(l.id) as vcount 
                    FROM {local_netrago_logs} l
                    JOIN {course_modules} cm ON cm.id = l.cmid
                    WHERE cm.course = ? AND (l.eventtype LIKE '%violation%' OR l.eventtype LIKE '%focus_loss%' OR l.eventtype LIKE '%tab_switch%')
                    GROUP BY l.userid";
            $violators = $DB->get_records_sql($sql, [$courseid]);
            
            if ($violators) {
                $violator_data = [];
                foreach ($violators as $v) {
                    $violator_data[$v->userid] = $v->vcount;
                }
                $js = "
                    document.addEventListener('DOMContentLoaded', function() {
                        var violators = " . json_encode($violator_data) . ";
                        var links = document.querySelectorAll('a[href*=\"user/view.php\"]');
                        links.forEach(function(link) {
                            try {
                                var url = new URL(link.href, window.location.origin);
                                var uid = url.searchParams.get('id');
                                if (uid && violators[uid]) {
                                    // Check if badge already exists
                                    if (link.parentNode.querySelector('.netrago-course-badge')) return;
                                    
                                    var badge = document.createElement('span');
                                    badge.className = 'badge badge-danger ml-2 netrago-course-badge';
                                    badge.style.cssText = 'background-color:#dc3545;color:white;padding:3px 6px;border-radius:4px;font-size:0.85em;';
                                    badge.title = 'Total NetraGo Violations in this Course';
                                    badge.innerHTML = '⚠️ ' + violators[uid] + ' Violations';
                                    link.parentNode.appendChild(badge);
                                }
                            } catch (e) {}
                        });
                    });
                ";
                $CFG->additionalhtmlhead .= "<script>{$js}</script>";
            }
        }
        return; // Stop execution here, no need for cmid logic on gradebook
    }

    // Try to get cmid from PAGE or from URL parameters
    $cmid = 0;
    if (isset($PAGE->cm) && !empty($PAGE->cm->id)) {
        $cmid = $PAGE->cm->id;
    } else {
        $cmid = optional_param('cmid', 0, PARAM_INT);
        if (!$cmid) {
            $cmid = optional_param('id', 0, PARAM_INT);
        }
    }

    if (!$cmid) {
        return;
    }

    // We only want to inject on view/attempt pages, not course pages or edit pages
    $urlpath = '';
    if ($PAGE->url) {
        $urlpath = $PAGE->url->out_as_local_url(false);
    } else {
        $urlpath = optional_param('', '', PARAM_LOCALURL);
    }
    
    if (strpos($urlpath, '/mod/') === false || strpos($urlpath, 'edit') !== false) {
        return;
    }

    $cm = get_coursemodule_from_id('', $cmid, 0, false, MUST_EXIST);
    $context = context_module::instance($cmid);

    // Check if this module has NetraGo enabled.
    $settings = $DB->get_record('local_netrago', ['cmid' => $cmid]);
    if (!$settings) {
        return;
    }

    if (!$settings->requirecamera && !$settings->requirefullscreen && !($settings->requirescreencapture ?? 0) && !$settings->disablecopypaste && !$settings->disablefocusloss && !$settings->disabledevtools) {
        return;
    }

    // Do not proctor users who can manage activities (Teachers/Admins).
    if (has_capability('moodle/course:manageactivities', $context)) {
        if (strpos($urlpath, '/mod/') !== false && strpos($urlpath, 'report.php') !== false) {
            // Inject Badges to Grading Table
            $violators = $DB->get_records_sql("SELECT userid, COUNT(id) as vcount FROM {local_netrago_logs} WHERE cmid = ? AND (eventtype LIKE '%violation%' OR eventtype LIKE '%focus_loss%' OR eventtype LIKE '%tab_switch%') GROUP BY userid", [$cmid]);
            $violator_data = [];
            foreach ($violators as $v) {
                $violator_data[$v->userid] = $v->vcount;
            }
            
            $rep_url = (new moodle_url('/local/netrago/report.php', ['cmid' => $cmid]))->out(false);
            $js = "
                document.addEventListener('DOMContentLoaded', function() {
                    var violators = " . json_encode($violator_data) . ";
                    var links = document.querySelectorAll('table.generaltable a[href*=\"user/view.php\"]');
                    links.forEach(function(link) {
                        var url = new URL(link.href, window.location.origin);
                        var uid = url.searchParams.get('id');
                        if (uid && violators[uid]) {
                            var badge = document.createElement('span');
                            badge.className = 'badge badge-danger ml-2';
                            badge.style.cssText = 'background-color:#dc3545;color:white;padding:3px 6px;border-radius:4px;font-size:0.85em;';
                            badge.innerHTML = '⚠️ ' + violators[uid] + ' Violations';
                            var repLink = document.createElement('a');
                            repLink.href = '{$rep_url}&userid=' + uid;
                            repLink.title = 'View Proctoring Report';
                            repLink.target = '_blank';
                            repLink.appendChild(badge);
                            link.parentNode.appendChild(repLink);
                        }
                    });
                });
            ";
            $CFG->additionalhtmlhead .= "<script>{$js}</script>";
        }
        return;
    }

    // Require KYC Onboarding if they don't have a baseline for this CM.
    $kyc = $DB->get_record('local_netrago_kyc', ['userid' => $USER->id, 'cmid' => $cmid]);
    
    // Check if user has master face
    $master_field = $DB->get_record('user_info_field', ['shortname' => 'netrago_master_face']);
    $master_descriptor = null;
    if ($master_field) {
        $master_data = $DB->get_record('user_info_data', ['userid' => $USER->id, 'fieldid' => $master_field->id]);
        if ($master_data && !empty($master_data->data)) {
            $master_descriptor = $master_data->data;
        }
    }

    // KYC is now handled inside proctor.php modal
    // Bypass KYC redirect here

    $descriptor_to_use = $kyc ? $kyc->descriptor : ($master_descriptor ? $master_descriptor : null);

    // Get current strikes for persistent tracking
    $violation_count = $DB->count_records_select('local_netrago_logs', 
        "userid = ? AND cmid = ? AND (eventtype LIKE '%violation%' OR eventtype LIKE '%focus_loss%' OR eventtype LIKE '%tab_switch%')", 
        [$USER->id, $cmid]);

    // iFrame breakout for non-attempt pages (e.g. review.php)
    if (strpos($urlpath, 'attempt.php') === false && 
        strpos($urlpath, 'startattempt.php') === false && 
        strpos($urlpath, 'view.php') === false && 
        strpos($urlpath, 'proctor.php') === false && 
        strpos($urlpath, 'summary.php') === false && 
        strpos($urlpath, 'processattempt.php') === false) {
        
        $js = "
            if (window !== window.top) {
                sessionStorage.setItem('netrago_just_finished', '1');
                window.top.location.href = window.location.href; // Break out of iframe!
            }
        ";
        
        if (strpos($urlpath, 'review.php') !== false) {
            $js .= "
            else {
                document.addEventListener('DOMContentLoaded', function() {
                    if (typeof require !== 'undefined') {
                        require(['core/notification'], function(notification) {
                            var isViolation = sessionStorage.getItem('netrago_violation_termination');
                            var justFinished = sessionStorage.getItem('netrago_just_finished');
                            
                            if (isViolation === '1') {
                                sessionStorage.removeItem('netrago_violation_termination');
                                sessionStorage.removeItem('netrago_just_finished'); // clear both just in case
                                setTimeout(function() {
                                    notification.alert('NetraGo: Terminated', 'Your attempt was terminated due to policy violations. Please contact your lecturer.', 'OK');
                                }, 500);
                            } else if (justFinished === '1') {
                                sessionStorage.removeItem('netrago_just_finished');
                                setTimeout(function() {
                                    notification.alert('NetraGo: Completed', 'Congratulations on completing the proctored activity.', 'OK');
                                }, 500);
                            }
                        });
                    }
                });
            }
            ";
        }
        
        $CFG->additionalhtmlhead .= "<script>{$js}</script>";
        return; // Do not load proctoring on review pages!
    }
    
    // Intercept "Attempt quiz now" / "Continue" button on view.php BEFORE the timer starts
    if (strpos($urlpath, 'view.php') !== false) {
        $proctor_url = (new moodle_url('/local/netrago/proctor.php', ['cmid' => $cmid, 'courseid' => $cm->course]))->out(false);
        $js = "
            if (window !== window.top) {
                window.top.location.href = window.location.href; // Break out of iframe!
            }
            document.addEventListener('submit', function(e) {
                var form = e.target;
                if (form && form.tagName === 'FORM') {
                    var action = form.getAttribute('action') || form.action || '';
                    if (action.indexOf('startattempt.php') !== -1 || action.indexOf('attempt.php') !== -1) {
                        if (action.indexOf('proctor.php') === -1) {
                            form.action = '{$proctor_url}&url=' + encodeURIComponent(form.action);
                        }
                    }
                }
            }, true); // Use capture phase to intercept before anything else

        ";
        $CFG->additionalhtmlhead .= "<script>{$js}</script>";
        return; // Do not load proctoring.js inside view.php!
    }
    
    // If inside iframe on attempt.php, startattempt.php, summary.php, or processattempt.php, do NOT redirect to proctor.php!
    // We want the attempt to load natively inside the iframe.
    if (strpos($urlpath, 'attempt.php') !== false || 
        strpos($urlpath, 'startattempt.php') !== false || 
        strpos($urlpath, 'summary.php') !== false || 
        strpos($urlpath, 'processattempt.php') !== false) {
        
        $hide_widgets_css = "<style>
            #aurasupport-widget-container, 
            .aurasupport-floating-btn,
            #chat-widget-container { 
                display: none !important; 
            }
        </style>";
        
        if (strpos($urlpath, 'startattempt.php') !== false) {
            // Force the confirmation modal to fit in the iframe if needed
            $CFG->additionalhtmlhead .= "<style>body { background: transparent !important; } .moodle-dialogue-base { left: 50% !important; transform: translateX(-50%) !important; }</style>";
        }
        
        $CFG->additionalhtmlhead .= $hide_widgets_css;
        return; // Stop here. The iframe should NOT load the AMD script for NetraGo proctoring.
    }
    
    // If we are here, we must be on proctor.php. Load proctoringv2.js!
    $is_seb = (!empty($_SERVER['HTTP_X_SAFEEXAMBROWSER_CONFIGKEYHASH']) || 
               !empty($_SERVER['HTTP_X_SAFEEXAMBROWSER_REQUESTHASH']) || 
               (isset($_SERVER['HTTP_USER_AGENT']) && stripos($_SERVER['HTTP_USER_AGENT'], 'SafeExamBrowser') !== false) ||
               optional_param('seb', 0, PARAM_INT) == 1);

    // Inject our AMD module.
    $config = [
        'cmid' => $cmid,
        'courseid' => (int)$cm->course,
        'current_strikes' => $violation_count,
        'userid' => $USER->id,
        'is_seb' => $is_seb ? 1 : 0,
        'requirecamera' => get_config('local_netrago', 'allow_camera') ? $settings->requirecamera : 0,
        'requireaudio' => get_config('local_netrago', 'allow_audio') ? ($settings->requireaudio ?? 0) : 0,
        'requirefullscreen' => get_config('local_netrago', 'allow_fullscreen') ? $settings->requirefullscreen : 0,
        'requirescreencapture' => get_config('local_netrago', 'allow_screencapture') ? ($settings->requirescreencapture ?? 0) : 0,
        'disablecopypaste' => get_config('local_netrago', 'allow_copypaste') ? $settings->disablecopypaste : 0,
        'allow_focusloss' => get_config('local_netrago', 'allow_focusloss') ? $settings->disablefocusloss : 0,
        'allow_devtools' => get_config('local_netrago', 'allow_devtools') ? $settings->disabledevtools : 0,
        'maxstrikes' => isset($settings->maxstrikes) ? $settings->maxstrikes : 3,
        'ajaxurl' => (new moodle_url('/local/netrago/ajax.php'))->out(false),
        'descriptor' => $descriptor_to_use
    ];

    $PAGE->requires->js(new moodle_url('/local/netrago/amd/src/face-api.min.js'));
    $PAGE->requires->js_call_amd('local_netrago/proctoringv2', 'init', [$config]);
}

/**
 * Injects NetraGo Report link into the module's secondary navigation (Results tab).
 */
function local_netrago_extend_settings_navigation(settings_navigation $settingsnav, context $context) {
    global $DB;
    if ($context->contextlevel == CONTEXT_MODULE) {
        $cm = get_coursemodule_from_id('', $context->instanceid, 0, false, MUST_EXIST);
        if (has_capability('moodle/course:manageactivities', $context)) {
            // Check if NetraGo is enabled
            $settings = $DB->get_record('local_netrago', ['cmid' => $cm->id]);
            if ($settings && ($settings->requirecamera || $settings->requirefullscreen || $settings->disablecopypaste || $settings->disablefocusloss || $settings->disabledevtools)) {
                $reporturl = new moodle_url('/local/netrago/report.php', ['cmid' => $cm->id]);
                
                // Try to add to the "Results" report node for Quiz
                $reportnode = $settingsnav->find('mod_quiz_report', navigation_node::TYPE_SETTING);
                if ($reportnode) {
                    $reportnode->add('NetraGo Proctoring', $reporturl, navigation_node::TYPE_SETTING, null, 'netrago_report', new pix_icon('i/report', ''));
                } else {
                    // Fallback to module settings node
                    $modulenode = $settingsnav->get('modulesettings');
                    if ($modulenode) {
                        $modulenode->add('NetraGo Proctoring', $reporturl, navigation_node::TYPE_SETTING, null, 'netrago_report', new pix_icon('i/report', ''));
                    }
                }
            }
        }
    }
}

/**
 * Secret key for signing snapshot image URLs consumed by PJJ Portal.
 *
 * @return string
 */
function local_netrago_snapshot_secret() {
    global $CFG;
    $apiToken = get_config('local_netrago', 'api_token');
    if (!empty($apiToken)) {
        return hash('sha256', 'netrago_snap_' . $apiToken);
    }
    return !empty($CFG->passwordsaltmain) ? $CFG->passwordsaltmain : 'netrago_snapshot_secret_2026';
}

/**
 * Saves a base64 data URI snapshot (WebP/JPEG/PNG) as a binary file under dataroot
 * and returns a lightweight 'file:...' reference for the database.
 *
 * @param string $imagedata
 * @param int $cmid
 * @param int $userid
 * @param string $prefix
 * @return string
 */
function local_netrago_save_snapshot_file($imagedata, $cmid, $userid, $prefix = 'snap') {
    global $CFG;

    if (empty($imagedata) || strpos($imagedata, 'file:') === 0) {
        return $imagedata;
    }

    if (!preg_match('/^data:image\/(webp|jpeg|jpg|png);base64,(.+)$/i', $imagedata, $matches)) {
        return $imagedata;
    }

    $ext = strtolower($matches[1]);
    if ($ext === 'jpeg') {
        $ext = 'jpg';
    }

    $binary = base64_decode($matches[2], true);
    if ($binary === false || $binary === '') {
        return $imagedata;
    }

    $cmid = max(0, (int)$cmid);
    $userid = max(0, (int)$userid);
    $safePrefix = preg_replace('/[^a-zA-Z0-9_-]/', '', $prefix) ?: 'snap';

    $basedir = $CFG->dataroot . '/netrago_snapshots/' . $cmid . '/' . $userid;
    if (!is_dir($basedir)) {
        @mkdir($basedir, 0775, true);
    }
    if (!is_dir($basedir)) {
        return $imagedata;
    }

    $filename = $safePrefix . '_' . date('Ymd_His') . '_' . bin2hex(random_bytes(4)) . '.' . $ext;
    $fullpath = $basedir . '/' . $filename;

    if (@file_put_contents($fullpath, $binary, LOCK_EX) === false) {
        return $imagedata;
    }

    return 'file:' . $cmid . '/' . $userid . '/' . $filename;
}

/**
 * Deletes a stored snapshot file from dataroot if it uses the 'file:' reference format.
 *
 * @param string $imagedata
 * @return void
 */
function local_netrago_delete_snapshot_file($imagedata) {
    global $CFG;
    if (empty($imagedata) || strpos($imagedata, 'file:') !== 0) {
        return;
    }

    $relpath = substr($imagedata, 5);
    if (strpos($relpath, '..') !== false || !preg_match('/^[0-9]+\/[0-9]+\/[a-zA-Z0-9_.-]+$/', $relpath)) {
        return;
    }

    $fullpath = $CFG->dataroot . '/netrago_snapshots/' . $relpath;
    if (is_file($fullpath)) {
        @unlink($fullpath);
    }
}

/**
 * Resolves a stored snapshot reference ('file:...' or legacy 'data:image/...')
 * into a URL suitable for <img> rendering.
 *
 * @param string $imagedata
 * @param int $logid
 * @param bool $withToken
 * @return string
 */
function local_netrago_resolve_snapshot_url($imagedata, $logid = 0, $withToken = false) {
    if (empty($imagedata)) {
        return '';
    }
    if (strpos($imagedata, 'file:') !== 0) {
        return $imagedata; // Legacy base64 data URI
    }
    $logid = (int)$logid;
    if ($logid <= 0) {
        return '';
    }

    $params = ['id' => $logid];
    if ($withToken) {
        $exp = time() + 7200; // 2 hours
        $sig = hash_hmac('sha256', $logid . ':' . $exp, local_netrago_snapshot_secret());
        $params['exp'] = $exp;
        $params['sig'] = $sig;
    }

    return (new moodle_url('/local/netrago/snapshot.php', $params))->out(false);
}

/**
 * Generates a signed URL for the latest live mobile Side-Cam frame.
 *
 * @param int $cmid
 * @param int $userid
 * @return string
 */
function local_netrago_resolve_live_sidecam_url($cmid, $userid) {
    $cmid = (int)$cmid;
    $userid = (int)$userid;
    if ($cmid <= 0 || $userid <= 0) {
        return '';
    }
    $exp = time() + 7200;
    $sig = hash_hmac('sha256', 'live:' . $cmid . ':' . $userid . ':' . $exp, local_netrago_snapshot_secret());
    return (new moodle_url('/local/netrago/snapshot.php', [
        'live_sidecam' => 1,
        'cmid'         => $cmid,
        'uid'          => $userid,
        'exp'          => $exp,
        'sig'          => $sig,
    ]))->out(false);
}
