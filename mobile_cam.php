<?php
/**
 * NetraGo Dual-Camera Mobile Side-Angle Proctoring Page.
 * Features: Session Login/Logout, Mandatory Landscape Orientation,
 * Camera-Covered Detection, Tab-Switch Detection & AI Object/Person Detection.
 *
 * @package    local_netrago
 * @copyright  2026 Tateta
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

require_once(__DIR__ . '/../../config.php');

$cmid = required_param('cmid', PARAM_INT);
$uid  = required_param('uid', PARAM_INT);
$exp  = required_param('exp', PARAM_INT);
$sig  = required_param('sig', PARAM_ALPHANUMEXT);

$secret = !empty($CFG->passwordsaltmain) ? $CFG->passwordsaltmain : 'netrago_dualcam_secret_2026';
$expected_sig = hash_hmac('sha256', $cmid . ':' . $uid . ':' . $exp, $secret);

if (!hash_equals($expected_sig, $sig) || time() > $exp) {
    die('<!DOCTYPE html><html><body style="font-family:sans-serif;text-align:center;padding:40px;background:#0f172a;color:#f8fafc;"><h2>Invalid or Expired QR Pairing Link</h2><p>Please refresh your exam page on your laptop and scan the new QR code.</p></body></html>');
}

$student = $DB->get_record('user', ['id' => $uid], 'id, firstname, lastname, email');
$student_name = $student ? fullname($student) : ('User #' . $uid);
$cm = get_coursemodule_from_id('', $cmid, 0, false, IGNORE_MISSING);
$activity_name = $cm ? $cm->name : ('Exam #' . $cmid);
$ajax_url = (new moodle_url('/local/netrago/ajax_mobile.php'))->out(false);
?>
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
    <title>NetraGo Side-Camera Proctor</title>
    <script src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.17.0/dist/tf.min.js" async></script>
    <script src="https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js" async></script>
    <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            background: #0f172a;
            color: #f8fafc;
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 10px;
            overflow-x: hidden;
        }
        #landscape-blocker {
            position: fixed;
            inset: 0;
            background: rgba(15, 23, 42, 0.98);
            z-index: 999999;
            display: none;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            text-align: center;
            padding: 28px;
        }
        .rotate-icon {
            animation: rotatePhone 2s ease-in-out infinite;
            margin-bottom: 18px;
        }
        @keyframes rotatePhone {
            0%, 100% { transform: rotate(0deg); }
            50% { transform: rotate(-90deg); }
        }
        .shell {
            width: 100%;
            max-width: 780px;
            background: #1e293b;
            border: 1px solid #334155;
            border-radius: 14px;
            overflow: hidden;
            box-shadow: 0 20px 40px rgba(0,0,0,0.45);
        }
        .header {
            padding: 10px 16px;
            background: rgba(15, 23, 42, 0.9);
            border-bottom: 1px solid #334155;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
        }
        .header-left {
            display: flex;
            flex-direction: column;
        }
        .header-title {
            font-size: 13px;
            font-weight: 700;
            color: #f8fafc;
        }
        .header-sub {
            font-size: 11px;
            color: #94a3b8;
        }
        .header-right {
            display: flex;
            align-items: center;
            gap: 8px;
        }
        .badge {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            font-size: 11px;
            font-weight: 700;
            padding: 4px 10px;
            border-radius: 20px;
            background: rgba(245, 158, 11, 0.15);
            color: #fbbf24;
            border: 1px solid rgba(245, 158, 11, 0.4);
        }
        .badge.live {
            background: rgba(34, 197, 94, 0.15);
            color: #4ade80;
            border-color: rgba(34, 197, 94, 0.4);
        }
        .badge.alert {
            background: rgba(239, 68, 68, 0.2);
            color: #f87171;
            border-color: rgba(239, 68, 68, 0.5);
        }
        .dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
        .btn-logout {
            background: rgba(239, 68, 68, 0.15);
            color: #fca5a5;
            border: 1px solid rgba(239, 68, 68, 0.4);
            padding: 5px 10px;
            border-radius: 8px;
            font-size: 11px;
            font-weight: 700;
            cursor: pointer;
            display: none;
        }
        .main-grid {
            display: grid;
            grid-template-columns: 1.4fr 1fr;
            gap: 0;
        }
        .video-wrap {
            position: relative;
            width: 100%;
            aspect-ratio: 16/9;
            background: #000;
        }
        video {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
        }
        #mobile-overlay-canvas {
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            pointer-events: none;
        }
        .guide-overlay {
            position: absolute;
            inset: 10px;
            border: 2px dashed rgba(255,255,255,0.3);
            border-radius: 8px;
            pointer-events: none;
            display: flex;
            align-items: flex-end;
            justify-content: center;
            padding: 8px;
        }
        .guide-text {
            background: rgba(0,0,0,0.75);
            color: #e2e8f0;
            font-size: 10px;
            padding: 4px 8px;
            border-radius: 6px;
            text-align: center;
        }
        .panel {
            padding: 14px 16px;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            border-left: 1px solid #334155;
            font-size: 12px;
            color: #cbd5e1;
        }
        .btn {
            width: 100%;
            padding: 10px 14px;
            border-radius: 8px;
            border: none;
            font-size: 13px;
            font-weight: 700;
            cursor: pointer;
            background: #2563eb;
            color: white;
            margin-top: 8px;
        }
        .btn-secondary {
            background: #334155;
            color: #f8fafc;
            font-size: 11px;
            padding: 8px;
        }
        .telemetry {
            background: rgba(15, 23, 42, 0.7);
            border: 1px solid #334155;
            border-radius: 8px;
            padding: 8px 10px;
            font-size: 11px;
            margin-top: 10px;
        }
        .telemetry-row {
            display: flex;
            justify-content: space-between;
            margin-bottom: 4px;
        }
        .telemetry-row:last-child { margin-bottom: 0; }
        @media (max-width: 580px) {
            .main-grid { grid-template-columns: 1fr; }
            .panel { border-left: none; border-top: 1px solid #334155; }
        }
    </style>
</head>
<body>
    <!-- Mandatory Landscape Orientation Lock Overlay -->
    <div id="landscape-blocker">
        <svg class="rotate-icon" width="72" height="72" viewBox="0 0 64 64" fill="none">
            <rect x="18" y="8" width="28" height="48" rx="4" stroke="#38bdf8" stroke-width="3" fill="#1e293b"/>
            <circle cx="32" cy="49" r="2.5" fill="#38bdf8"/>
            <line x1="27" y1="13" x2="37" y2="13" stroke="#64748b" stroke-width="2" stroke-linecap="round"/>
        </svg>
        <h2 style="font-size:20px; font-weight:700; margin-bottom:8px; color:#f8fafc;">Landscape Mode Required</h2>
        <p style="font-size:13px; color:#94a3b8; max-width:340px; line-height:1.5;">
            Please rotate your smartphone horizontally into <strong>Landscape Mode</strong> so your hands, desk, and laptop screen fit clearly in the side-camera frame.
        </p>
    </div>

    <div class="shell">
        <div class="header">
            <div class="header-left">
                <span class="header-title">NetraGo Side-Camera Proctor</span>
                <span class="header-sub"><?php echo s($student_name); ?> &middot; <?php echo s($activity_name); ?></span>
            </div>
            <div class="header-right">
                <div id="status-badge" class="badge">
                    <span class="dot"></span>
                    <span id="status-text">Logged Out</span>
                </div>
                <button id="btn-logout" class="btn-logout" type="button">Logout</button>
            </div>
        </div>

        <div class="main-grid">
            <div class="video-wrap">
                <video id="mobile-video" autoplay muted playsinline></video>
                <canvas id="mobile-overlay-canvas"></canvas>
                <div class="guide-overlay">
                    <div class="guide-text">45° Side Angle: Keep desk, hands &amp; laptop screen visible</div>
                </div>
            </div>

            <div class="panel">
                <div>
                    <p id="instruction-text" style="line-height:1.45; color:#cbd5e1;">
                        Sign in to start your <strong>Side-Angle Camera</strong>. Place your phone horizontally beside your desk at a <strong>45° angle</strong>.
                    </p>

                    <div class="telemetry">
                        <div class="telemetry-row">
                            <span style="color:#94a3b8;">AI Detection:</span>
                            <strong id="ai-detect-status" style="color:#fbbf24;">Waiting Login</strong>
                        </div>
                        <div class="telemetry-row">
                            <span style="color:#94a3b8;">Orientation:</span>
                            <strong id="orient-status" style="color:#4ade80;">Landscape OK</strong>
                        </div>
                        <div class="telemetry-row">
                            <span style="color:#94a3b8;">Sync Status:</span>
                            <strong id="sync-status" style="color:#cbd5e1;">Disconnected</strong>
                        </div>
                        <div class="telemetry-row">
                            <span style="color:#94a3b8;">Heartbeats:</span>
                            <strong id="frame-count" style="font-family:monospace;">0</strong>
                        </div>
                    </div>
                </div>

                <div>
                    <button id="btn-start-cam" class="btn" type="button">Login &amp; Start Side-Cam</button>
                    <button id="btn-flip-cam" class="btn btn-secondary" type="button" style="display:none;">Switch Front / Rear Camera</button>
                </div>
            </div>
        </div>
    </div>

    <canvas id="capture-canvas" width="320" height="180" style="display:none;"></canvas>

    <script>
        (function() {
            var ajaxUrl = <?php echo json_encode($ajax_url); ?>;
            var cmid = <?php echo (int)$cmid; ?>;
            var uid = <?php echo (int)$uid; ?>;
            var exp = <?php echo (int)$exp; ?>;
            var sig = <?php echo json_encode($sig); ?>;

            var video = document.getElementById('mobile-video');
            var overlayCanvas = document.getElementById('mobile-overlay-canvas');
            var canvas = document.getElementById('capture-canvas');
            var btnStart = document.getElementById('btn-start-cam');
            var btnFlip = document.getElementById('btn-flip-cam');
            var btnLogout = document.getElementById('btn-logout');
            var badge = document.getElementById('status-badge');
            var statusText = document.getElementById('status-text');
            var syncStatus = document.getElementById('sync-status');
            var frameCountEl = document.getElementById('frame-count');
            var aiStatusEl = document.getElementById('ai-detect-status');
            var orientStatusEl = document.getElementById('orient-status');
            var landscapeBlocker = document.getElementById('landscape-blocker');

            var currentStream = null;
            var facingMode = 'environment';
            var isLoggedIn = false;
            var isLandscape = true;
            var tickCount = 0;
            var framesSent = 0;
            var loopId = null;
            var aiLoopId = null;
            var isUploading = false;
            var pendingAiAlert = '';
            var aiModel = null;
            var aiBusy = false;
            var noPersonStreak = 0;

            function checkOrientation() {
                isLandscape = window.innerWidth > window.innerHeight;
                if (!isLandscape) {
                    landscapeBlocker.style.display = 'flex';
                    orientStatusEl.innerText = 'Portrait (Blocked)';
                    orientStatusEl.style.color = '#ef4444';
                } else {
                    landscapeBlocker.style.display = 'none';
                    orientStatusEl.innerText = 'Landscape OK';
                    orientStatusEl.style.color = '#4ade80';
                }
            }
            window.addEventListener('resize', checkOrientation);
            window.addEventListener('orientationchange', function() { setTimeout(checkOrientation, 150); });
            checkOrientation();

            async function lockLandscapeAndWake() {
                try {
                    if (screen.orientation && screen.orientation.lock) {
                        await screen.orientation.lock('landscape').catch(function(){});
                    }
                    if ('wakeLock' in navigator) {
                        await navigator.wakeLock.request('screen').catch(function(){});
                    }
                } catch (e) {}
            }

            function loadAiModelOnce() {
                if (aiModel || typeof cocoSsd === 'undefined') return;
                aiStatusEl.innerText = 'Loading AI...';
                cocoSsd.load({ base: 'lite_mobilenet_v2' }).then(function(m) {
                    aiModel = m;
                    aiStatusEl.innerText = 'AI Active';
                    aiStatusEl.style.color = '#4ade80';
                }).catch(function() {
                    aiStatusEl.innerText = 'Basic Monitor';
                });
            }

            function startCamera() {
                if (currentStream) {
                    currentStream.getTracks().forEach(function(t) { t.stop(); });
                }

                navigator.mediaDevices.getUserMedia({
                    video: { facingMode: facingMode, width: { ideal: 800 }, height: { ideal: 450 } },
                    audio: false
                }).then(onStreamReady).catch(function() {
                    navigator.mediaDevices.getUserMedia({ video: true, audio: false })
                        .then(onStreamReady)
                        .catch(function() {
                            alert('Camera permission denied. Please allow camera access in your mobile browser settings.');
                        });
                });
            }

            function onStreamReady(stream) {
                currentStream = stream;
                video.srcObject = stream;
                isLoggedIn = true;
                btnStart.style.display = 'none';
                btnFlip.style.display = 'block';
                btnLogout.style.display = 'inline-block';
                badge.className = 'badge live';
                statusText.innerText = 'LIVE STREAMING';
                syncStatus.innerText = 'Connected';
                syncStatus.style.color = '#4ade80';
                lockLandscapeAndWake();
                loadAiModelOnce();

                if (!loopId) {
                    sendFrame();
                    loopId = setInterval(sendFrame, 1000);
                }
                if (!aiLoopId) {
                    aiLoopId = setInterval(runSideCamAiTick, 3500);
                }
            }

            function logoutSideCam() {
                isLoggedIn = false;
                if (loopId) {
                    clearInterval(loopId);
                    loopId = null;
                }
                if (aiLoopId) {
                    clearInterval(aiLoopId);
                    aiLoopId = null;
                }
                if (currentStream) {
                    currentStream.getTracks().forEach(function(t) { t.stop(); });
                    currentStream = null;
                }
                video.srcObject = null;
                btnStart.style.display = 'block';
                btnFlip.style.display = 'none';
                btnLogout.style.display = 'none';
                badge.className = 'badge';
                statusText.innerText = 'Logged Out';
                syncStatus.innerText = 'Disconnected';
                syncStatus.style.color = '#cbd5e1';
                aiStatusEl.innerText = 'Waiting Login';
                aiStatusEl.style.color = '#fbbf24';

                var fd = new FormData();
                fd.append('action', 'disconnect');
                fd.append('cmid', cmid);
                fd.append('uid', uid);
                fd.append('exp', exp);
                fd.append('sig', sig);
                fetch(ajaxUrl, { method: 'POST', body: fd }).catch(function(){});
            }

            function checkCameraDarkness(ctx) {
                var imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                var data = imgData.data;
                var totalLuma = 0;
                var step = 16; // Sample every 4th pixel for speed
                var count = 0;
                for (var i = 0; i < data.length; i += step) {
                    totalLuma += (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
                    count++;
                }
                var avgLuma = totalLuma / Math.max(1, count);
                if (avgLuma < 14) {
                    aiStatusEl.innerText = 'ALERT: Camera Covered!';
                    aiStatusEl.style.color = '#ef4444';
                    badge.className = 'badge alert';
                    return 'side_cam_covered';
                }
                return '';
            }

            // Asynchronous AI person/phone detection (runs independently so it never blocks 1 FPS upload)
            async function runSideCamAiTick() {
                if (!isLoggedIn || !currentStream || !isLandscape || video.videoWidth === 0) return;
                if (!aiModel) {
                    if (typeof cocoSsd !== 'undefined') loadAiModelOnce();
                    return;
                }
                if (aiBusy) return;

                aiBusy = true;
                try {
                    var preds = await aiModel.detect(canvas);
                    if (overlayCanvas.width !== video.clientWidth || overlayCanvas.height !== video.clientHeight) {
                        overlayCanvas.width = video.clientWidth || 480;
                        overlayCanvas.height = video.clientHeight || 270;
                    }
                    var oCtx = overlayCanvas.getContext('2d');
                    oCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

                    var sx = overlayCanvas.width / canvas.width;
                    var sy = overlayCanvas.height / canvas.height;
                    var personCount = 0;
                    var forbiddenObj = null;

                    for (var p = 0; p < preds.length; p++) {
                        var pred = preds[p];
                        if (pred.score < 0.50) continue;
                        if (pred.class === 'person') personCount++;
                        if (pred.class === 'cell phone' || pred.class === 'book') {
                            forbiddenObj = pred;
                        }

                        var isRed = (pred.class === 'cell phone' || pred.class === 'book');
                        oCtx.strokeStyle = isRed ? '#ef4444' : '#22c55e';
                        oCtx.lineWidth = 2;
                        oCtx.strokeRect(pred.bbox[0] * sx, pred.bbox[1] * sy, pred.bbox[2] * sx, pred.bbox[3] * sy);
                        oCtx.fillStyle = isRed ? '#ef4444' : '#22c55e';
                        oCtx.font = 'bold 10px sans-serif';
                        oCtx.fillText(pred.class.toUpperCase() + ' ' + Math.round(pred.score * 100) + '%', pred.bbox[0] * sx + 3, Math.max(12, pred.bbox[1] * sy - 4));
                    }

                    if (forbiddenObj) {
                        aiStatusEl.innerText = 'ALERT: ' + forbiddenObj.class.toUpperCase();
                        aiStatusEl.style.color = '#ef4444';
                        badge.className = 'badge alert';
                        pendingAiAlert = 'side_cam_prohibited_object';
                    } else if (personCount === 0) {
                        noPersonStreak++;
                        if (noPersonStreak >= 3) {
                            aiStatusEl.innerText = 'ALERT: No Person';
                            aiStatusEl.style.color = '#f59e0b';
                            pendingAiAlert = 'side_cam_no_person';
                        }
                    } else {
                        noPersonStreak = 0;
                        aiStatusEl.innerText = 'AI Verified (' + personCount + ' Person)';
                        aiStatusEl.style.color = '#4ade80';
                        badge.className = 'badge live';
                    }
                } catch (e) {}
                aiBusy = false;
            }

            function encodeSnapshot(cnv, quality) {
                try {
                    var webp = cnv.toDataURL('image/webp', quality);
                    if (webp && webp.indexOf('data:image/webp') === 0) {
                        return webp;
                    }
                } catch (e) {}
                return cnv.toDataURL('image/jpeg', quality);
            }

            function sendFrame(forcedAlert) {
                if (!isLoggedIn || !currentStream || video.videoWidth === 0) return;
                if (isUploading && !forcedAlert) return; // Prevent request pileup on slow connections
                if (!isLandscape && !forcedAlert) {
                    syncStatus.innerText = 'Paused (Rotate to Landscape)';
                    syncStatus.style.color = '#fbbf24';
                    return;
                }

                tickCount++;
                // Keep persistent DB snapshot log at ~30s intervals (or immediately on alert)
                var saveLog = (tickCount % 30 === 1 || forcedAlert) ? 1 : 0;

                var ctx = canvas.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                var dataUrl = encodeSnapshot(canvas, 0.40);

                var darknessAlert = checkCameraDarkness(ctx);
                var detectedAlert = forcedAlert || darknessAlert || pendingAiAlert;
                pendingAiAlert = '';

                var formData = new FormData();
                formData.append('action', 'upload');
                formData.append('cmid', cmid);
                formData.append('uid', uid);
                formData.append('exp', exp);
                formData.append('sig', sig);
                formData.append('savelog', saveLog);
                formData.append('imagedata', dataUrl);
                if (detectedAlert) {
                    formData.append('alertevent', detectedAlert);
                }

                isUploading = true;
                fetch(ajaxUrl, {
                    method: 'POST',
                    body: formData
                }).then(function(res) {
                    return res.json();
                }).then(function(data) {
                    if (data && data.terminated) {
                        // Laptop finished exam or hit max strikes -> auto-stop & logout Side-Cam
                        isLoggedIn = false;
                        if (loopId) {
                            clearInterval(loopId);
                            loopId = null;
                        }
                        if (aiLoopId) {
                            clearInterval(aiLoopId);
                            aiLoopId = null;
                        }
                        if (currentStream) {
                            currentStream.getTracks().forEach(function(t) { t.stop(); });
                            currentStream = null;
                        }
                        video.srcObject = null;
                        btnStart.style.display = 'none';
                        btnFlip.style.display = 'none';
                        btnLogout.style.display = 'none';
                        badge.className = 'badge';
                        statusText.innerText = 'Session Ended';
                        syncStatus.innerText = 'Auto-Logged Out';
                        syncStatus.style.color = '#94a3b8';
                        aiStatusEl.innerText = 'Stopped';
                        aiStatusEl.style.color = '#94a3b8';
                        document.getElementById('instruction-text').innerHTML = '<strong>Exam Session Ended:</strong> Your exam has been submitted or terminated. Side-Camera has been automatically disconnected.';
                        return;
                    }
                    if (data && data.success) {
                        framesSent++;
                        frameCountEl.innerText = framesSent;
                        syncStatus.innerText = 'Live (' + new Date().toLocaleTimeString() + ')';
                        syncStatus.style.color = '#4ade80';
                    }
                }).catch(function() {
                    syncStatus.innerText = 'Reconnecting...';
                    syncStatus.style.color = '#fbbf24';
                }).finally(function() {
                    isUploading = false;
                });
            }

            // Detect if student minimizes/switches app on smartphone
            document.addEventListener('visibilitychange', function() {
                if (isLoggedIn && document.visibilityState === 'hidden') {
                    sendFrame('side_cam_tab_switched');
                }
            });

            btnStart.addEventListener('click', startCamera);
            btnLogout.addEventListener('click', logoutSideCam);
            btnFlip.addEventListener('click', function() {
                facingMode = (facingMode === 'environment') ? 'user' : 'environment';
                startCamera();
            });
        })();
    </script>
</body>
</html>
