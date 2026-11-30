define(['jquery', 'core/ajax', 'core/notification'], function($, ajax, notification) {

    var NetraGoKYC = {
        config: null,
        videoElement: null,
        selfieDescriptor: null,
        selfieDataUrl: null,
        idCardDescriptor: null,
        idCardDataUrl: null,

        modelsReady: false,
        startRequested: false,

        init: function(config) {
            this.config = config;
            window.netragoKycInstance = this;
            this.isSEB = (this.config && this.config.is_seb) || 
                         (window.netragoIsSEB === true) || 
                         (navigator.userAgent && navigator.userAgent.indexOf('SafeExamBrowser') !== -1);
            
            // Only show browser recommendations if NOT running inside Safe Exam Browser
            if (!this.isSEB && window.screen && window.screen.isExtended === undefined) {
                notification.alert('Browser Recommendation', 'You are using a browser that does not fully support NetraGo Advanced Security (e.g., Safari or Firefox). For the best experience and to avoid false violation flags, we strongly recommend using Google Chrome or Microsoft Edge.', 'I Understand');
            }
            
            // In SEB, dual-monitor policy is already enforced natively by SEB kiosk
            if (!this.isSEB && window.screen && window.screen.isExtended) {
                $('#nf-loading-spinner').hide();
                $('#nf-loading-text').text('Multiple Displays Detected');
                $('#nf-loading-desc').html('<span class="text-danger">You must disconnect all external monitors to proceed with the exam. Dual-monitor setups are prohibited.</span>');
                notification.alert('NetraGo Security Warning', 'Multiple displays detected! You must disconnect all external monitors to proceed.', 'I Understand');
                return;
            }
            
            this.videoElement = document.getElementById('webcam');
            this.bindEvents();
            
            // Preload models in the background immediately when page loads
            this.preloadModels();
        },

        preloadModels: async function() {
            try {
                if (!window._netragoModelsPromise) {
                    var modelPath = M.cfg.wwwroot + '/local/netrago/models';
                    window._netragoModelsPromise = Promise.all([
                        faceapi.nets.ssdMobilenetv1.isLoaded ? Promise.resolve() : faceapi.nets.ssdMobilenetv1.loadFromUri(modelPath),
                        faceapi.nets.faceLandmark68Net.isLoaded ? Promise.resolve() : faceapi.nets.faceLandmark68Net.loadFromUri(modelPath),
                        faceapi.nets.faceRecognitionNet.isLoaded ? Promise.resolve() : faceapi.nets.faceRecognitionNet.loadFromUri(modelPath)
                    ]);
                }
                await window._netragoModelsPromise;
                
                // If models loaded successfully, update text
                this.modelsReady = true;
                $('#nf-loading-spinner').hide();
                $('#nf-loading-text').html('<i class="fa fa-check-circle" style="color: #28a745;"></i> Environment Ready');
                $('#nf-loading-desc').text('AI Models loaded successfully. Click Start Setup if you haven\'t already.');
                
                if (window.netragoKycCompleted || !this.config.requirecamera) {
                    $('#nf-loading-spinner').hide();
                }
            } catch (err) {
                $('#nf-loading-text').text('Failed to load AI models. Please check your connection.');
                console.error(err);
                notification.alert('NetraGo Error', 'Failed to load AI models. Please ensure your internet connection is stable.', 'OK');
            }
        },

        startCamera: function() {
            var self = this;
            var needAudio = (self.config && self.config.requireaudio == 1);
            var constraints = {
                video: { width: { ideal: 640 }, height: { ideal: 480 } },
                audio: needAudio
            };

            var handleStream = function(stream) {
                var track = stream.getVideoTracks()[0];
                var label = (track && track.label) ? track.label.toLowerCase() : '';
                var forbidden = ['obs', 'virtual', 'manycam', 'splitcam', 'logicapture', 'xsplit', 'camtwist'];
                
                var isForbidden = forbidden.some(function(keyword) {
                    return label.indexOf(keyword) !== -1;
                });
                
                if (isForbidden) {
                    stream.getTracks().forEach(t => t.stop());
                    $('#nf-loading-text').text("Virtual Cameras are prohibited. (" + (track.label || 'Unknown') + ")");
                    notification.alert('NetraGo Security Warning', 'Virtual cameras (' + (track.label || 'Unknown') + ') are strictly prohibited. Please use a real hardware webcam and reload the page.', 'I Understand');
                    return;
                }
                
                self.videoElement.srcObject = stream;
                $('#kyc-video-container').show();
                self.showStep('nf-step-kyc-selfie');
                $('#kyc-status').text('Camera ready. Please proceed.');
                self.startKycLiveTracker();
            };

            navigator.mediaDevices.getUserMedia(constraints)
                .then(handleStream)
                .catch(function(err) {
                    // Fallback: If audio failed or specific constraints failed, retry with pure video
                    if (constraints.audio) {
                        navigator.mediaDevices.getUserMedia({ video: true, audio: false })
                            .then(handleStream)
                            .catch(function(err2) {
                                $('#nf-loading-text').text("Camera access is required. " + err2.message);
                                notification.alert('NetraGo Error', 'Camera access is required for identity verification. Please allow camera access in your browser/SEB settings and reload the page.', 'OK');
                            });
                        return;
                    }
                    $('#nf-loading-text').text("Camera access is required. " + err.message);
                    notification.alert('NetraGo Error', 'Camera access is required for identity verification. Please allow camera access in your browser/SEB settings and reload the page.', 'OK');
                });
        },

        showStep: function(stepId) {
            $('.netrago-step').removeClass('active');
            $('#' + stepId).addClass('active');
        },

        bindEvents: function() {
            var self = this;

            // btn-agree-intro removed, starts automatically after models load.

            $('#btn-selfie').on('click', async function() {
                var btn = $(this);
                btn.prop('disabled', true).text('Detecting face...');
                $('#selfie-error').hide();
                
                if (self.videoElement.videoWidth === 0 || self.videoElement.videoHeight === 0) {
                    $('#selfie-error').text('Camera is still initializing. Please wait a moment and try again.').show();
                    btn.prop('disabled', false).text('Capture Selfie');
                    return;
                }
                
                self.videoElement.pause(); // Freeze video
                
                var canvas = document.createElement('canvas');
                canvas.width = self.videoElement.videoWidth;
                canvas.height = self.videoElement.videoHeight;
                canvas.getContext('2d', { willReadFrequently: true }).drawImage(self.videoElement, 0, 0);
                
                var detection = null;
                try {
                    detection = await faceapi.detectSingleFace(canvas).withFaceLandmarks().withFaceDescriptor();
                } catch (e) {
                    console.error("Face detection error:", e);
                    self.videoElement.play(); // Unfreeze
                    $('#selfie-error').text('An error occurred during face detection. Please try again.').show();
                    btn.prop('disabled', false).text('Capture Selfie');
                    return;
                }
                
                if (detection) {
                    var faceArea = detection.detection.box.width * detection.detection.box.height;
                    var canvasArea = canvas.width * canvas.height;
                    var ratio = faceArea / canvasArea;

                    if (ratio < 0.05) {
                        self.videoElement.play(); // Unfreeze
                        $('#selfie-error').text('Face is too small. Do not use an ID Card, please ensure your real face is close to the camera.').show();
                        btn.prop('disabled', false).text('Capture Selfie');
                        return;
                    }

                    self.selfieDescriptor = detection.descriptor;
                    self.selfieDataUrl = canvas.toDataURL('image/jpeg', 0.6);
                    
                    if (self.config.has_master_face && self.config.master_descriptor) {
                        // Master face exists, verify directly
                        try {
                            self.idCardDescriptor = new Float32Array(JSON.parse(self.config.master_descriptor));
                            self.verifyMatch();
                        } catch (e) {
                            console.error("Invalid master descriptor data:", e);
                            self.videoElement.play(); // Unfreeze
                            notification.alert('NetraGo Error', 'Stored identity data is corrupted. Please contact your instructor to reset your KYC.', 'OK');
                            btn.prop('disabled', false).text('Capture Selfie');
                        }
                    } else {
                        // No master face, proceed to ID card capture
                        self.videoElement.play(); // Unfreeze for ID
                        self.showStep('nf-step-kyc-idcard');
                    }
                } else {
                    self.videoElement.play(); // Unfreeze
                    $('#selfie-error').text('Face not detected! Please ensure you are in a well-lit area and looking at the camera.').show();
                    btn.prop('disabled', false).text('Capture Selfie');
                }
            });

            $('#btn-idcard').on('click', async function() {
                var btn = $(this);
                btn.prop('disabled', true).text('Detecting face...');
                $('#idcard-error').hide();
                
                if (self.videoElement.videoWidth === 0 || self.videoElement.videoHeight === 0) {
                    $('#idcard-error').text('Camera is still initializing. Please wait a moment and try again.').show();
                    btn.prop('disabled', false).text('Capture ID & Verify');
                    return;
                }
                
                self.videoElement.pause(); // Freeze video
                
                var canvas = document.createElement('canvas');
                canvas.width = self.videoElement.videoWidth;
                canvas.height = self.videoElement.videoHeight;
                canvas.getContext('2d', { willReadFrequently: true }).drawImage(self.videoElement, 0, 0);
                
                var detection = null;
                try {
                    detection = await faceapi.detectSingleFace(canvas).withFaceLandmarks().withFaceDescriptor();
                } catch (e) {
                    console.error("Face detection error:", e);
                    self.videoElement.play(); // Unfreeze
                    $('#idcard-error').text('An error occurred during face detection. Please try again.').show();
                    btn.prop('disabled', false).text('Capture ID & Verify');
                    return;
                }
                
                if (detection) {
                    var faceArea = detection.detection.box.width * detection.detection.box.height;
                    var canvasArea = canvas.width * canvas.height;
                    var ratio = faceArea / canvasArea;

                    if (ratio > 0.15) {
                        self.videoElement.play(); // Unfreeze
                        $('#idcard-error').text('Face in camera is too large. Please show your Official ID Card, NOT your actual face.').show();
                        btn.prop('disabled', false).text('Capture ID & Verify');
                        return;
                    }

                    self.idCardDescriptor = detection.descriptor;
                    self.idCardDataUrl = canvas.toDataURL('image/jpeg', 0.6);
                    self.verifyMatch();
                } else {
                    self.videoElement.play(); // Unfreeze
                    $('#idcard-error').text('Face on ID Card not detected! Please hold it closer to the camera and ensure there is no glare.').show();
                    btn.prop('disabled', false).text('Capture ID & Verify');
                }
            });

            $('#btn-retry').on('click', function() {
                $('#kyc-video-container').show();
                self.resetLivenessState();
                self.showStep('nf-step-kyc-selfie');
                self.videoElement.play(); // unfreeze
                $('#btn-retry').hide();
                $('#btn-selfie').prop('disabled', true).html('<i class="fa fa-spinner fa-spin"></i> Complete Live Scan Above...');
                $('#btn-idcard').prop('disabled', false).text('Capture & Verify');
            });
        },

        resetLivenessState: function() {
            this._liveness = {
                stage: 'scan', // 'scan' -> 'blink' -> 'smile' -> 'verified'
                scanSamples: 0,
                earSum: 0,
                mouthSum: 0,
                baselineEAR: 0.28,
                baselineMouthRatio: 0.36,
                sawEyesClosed: false,
                smileFrames: 0,
                autoCaptured: false,
                scanY: 0,
                scanDir: 1
            };
            $('#liveness-pill-scan').text('1. Face Scan').css({ background: '#eff6ff', color: '#1d4ed8', borderColor: '#bfdbfe' });
            $('#liveness-pill-blink').text('2. Blink Eyes').css({ background: '#f1f5f9', color: '#64748b', borderColor: '#e2e8f0' });
            $('#liveness-pill-smile').text('3. Smile').css({ background: '#f1f5f9', color: '#64748b', borderColor: '#e2e8f0' });
        },

        playChime: function() {
            try {
                var ctx = new (window.AudioContext || window.webkitAudioContext)();
                var osc = ctx.createOscillator();
                var gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(660, ctx.currentTime);
                osc.frequency.setValueAtTime(880, ctx.currentTime + 0.08);
                gain.gain.setValueAtTime(0.08, ctx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start();
                osc.stop(ctx.currentTime + 0.22);
            } catch (e) {}
        },

        startKycLiveTracker: function() {
            var self = this;
            self.resetLivenessState();
            if (self._kycTrackerRunning) return;
            self._kycTrackerRunning = true;

            var offCanvas = document.createElement('canvas');
            offCanvas.width = 240;
            offCanvas.height = 180;
            var offCtx = offCanvas.getContext('2d', { willReadFrequently: true });

            var dist2d = function(p1, p2) {
                return Math.hypot(p1.x - p2.x, p1.y - p2.y);
            };
            var calcEAR = function(eye) {
                if (!eye || eye.length < 6) return 0.30;
                var A = dist2d(eye[1], eye[5]);
                var B = dist2d(eye[2], eye[4]);
                var C = dist2d(eye[0], eye[3]);
                return (A + B) / (2.0 * C + 0.001);
            };
            var calcMouthRatio = function(mouth, jaw) {
                if (!mouth || mouth.length < 7 || !jaw || jaw.length < 17) return 0.36;
                var mW = dist2d(mouth[0], mouth[6]);
                var jW = dist2d(jaw[0], jaw[16]);
                return mW / (jW + 0.001);
            };

            var tickKyc = async function() {
                if (!self._kycTrackerRunning) return;
                if (!$('#kyc-video-container').is(':visible') || !self.videoElement || self.videoElement.paused || self.videoElement.videoWidth === 0 || typeof faceapi === 'undefined' || !self.modelsReady) {
                    setTimeout(tickKyc, 300);
                    return;
                }

                var overlayCanvas = document.getElementById('kyc-overlay-canvas');
                var guidanceEl = document.getElementById('kyc-ai-guidance');
                var isIdStep = $('#nf-step-kyc-idcard').hasClass('active');

                if (overlayCanvas) {
                    if (overlayCanvas.width !== self.videoElement.clientWidth || overlayCanvas.height !== self.videoElement.clientHeight) {
                        overlayCanvas.width = self.videoElement.clientWidth || 480;
                        overlayCanvas.height = self.videoElement.clientHeight || 360;
                    }
                }

                try {
                    offCtx.drawImage(self.videoElement, 0, 0, offCanvas.width, offCanvas.height);
                    var opts = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.50 });
                    var detections = await faceapi.detectAllFaces(offCanvas, opts).withFaceLandmarks();

                    if (overlayCanvas) {
                        var ctx = overlayCanvas.getContext('2d');
                        var cw = overlayCanvas.width;
                        var ch = overlayCanvas.height;
                        ctx.clearRect(0, 0, cw, ch);

                        var scaleX = cw / offCanvas.width;
                        var scaleY = ch / offCanvas.height;

                        var guideColor = '#f59e0b';
                        var guideMsg = isIdStep ? 'Align ID Card inside the box' : 'Position your face inside the oval';

                        if (isIdStep) {
                            // Step 2: ID Card Rectangular Frame
                            var boxW = cw * 0.72;
                            var boxH = ch * 0.62;
                            var boxX = (cw - boxW) / 2;
                            var boxY = (ch - boxH) / 2;

                            if (detections.length === 1) {
                                var db = detections[0].detection.box;
                                var ratio = (db.width * db.height) / (offCanvas.width * offCanvas.height);
                                if (ratio <= 0.16) {
                                    guideColor = '#22c55e';
                                    guideMsg = 'ID Photo Detected · Click Capture & Verify';
                                } else {
                                    guideColor = '#ef4444';
                                    guideMsg = 'Too Close · Hold Your ID Card, Not Your Face';
                                }
                            } else if (detections.length > 1) {
                                guideColor = '#ef4444';
                                guideMsg = 'Multiple Faces · Hold Only Your ID Card';
                            }

                            ctx.strokeStyle = guideColor;
                            ctx.lineWidth = 2.5;
                            ctx.setLineDash([8, 5]);
                            ctx.strokeRect(boxX, boxY, boxW, boxH);
                            ctx.setLineDash([]);
                        } else {
                            // Step 1: Active Liveness Detection inside Face Oval
                            var cx = cw / 2;
                            var cy = ch * 0.48;
                            var rx = cw * 0.22;
                            var ry = ch * 0.36;
                            var lv = self._liveness;

                            if (detections.length === 0) {
                                guideColor = '#f59e0b';
                                guideMsg = 'Position your face inside the oval';
                            } else if (detections.length > 1) {
                                guideColor = '#ef4444';
                                guideMsg = 'Multiple faces detected · Only 1 person allowed';
                            } else {
                                var face = detections[0];
                                var b = face.detection.box;
                                var areaRatio = (b.width * b.height) / (offCanvas.width * offCanvas.height);
                                var centerX = (b.x + b.width / 2) / offCanvas.width;
                                var centerY = (b.y + b.height / 2) / offCanvas.height;

                                var lm = face.landmarks;
                                var yawOk = true;
                                var avgEAR = 0.28;
                                var mouthRatio = 0.36;

                                if (lm) {
                                    var jaw = lm.getJawOutline();
                                    var nose = lm.getNose();
                                    var leftEye = lm.getLeftEye();
                                    var rightEye = lm.getRightEye();
                                    var mouth = lm.getMouth();

                                    var dL = dist2d(nose[3], jaw[0]);
                                    var dR = dist2d(nose[3], jaw[16]);
                                    var yawDeg = Math.abs(((dL - dR) / (dL + dR + 0.001)) * 90);
                                    if (yawDeg > 28) yawOk = false;

                                    avgEAR = (calcEAR(leftEye) + calcEAR(rightEye)) / 2.0;
                                    mouthRatio = calcMouthRatio(mouth, jaw);
                                }

                                if (areaRatio < 0.06) {
                                    guideColor = '#f59e0b';
                                    guideMsg = 'Move closer to the camera';
                                } else if (centerX < 0.26 || centerX > 0.74 || centerY < 0.20 || centerY > 0.80) {
                                    guideColor = '#f59e0b';
                                    guideMsg = 'Center your face inside the oval';
                                } else if (!yawOk) {
                                    guideColor = '#f59e0b';
                                    guideMsg = 'Look straight at the camera';
                                } else {
                                    // Face is well-aligned -> Run Active Liveness State Machine!
                                    if (lv.stage === 'scan') {
                                        guideColor = '#38bdf8';
                                        lv.scanSamples++;
                                        lv.earSum += avgEAR;
                                        lv.mouthSum += mouthRatio;
                                        var pct = Math.min(100, lv.scanSamples * 20);
                                        guideMsg = 'Scanning Facial Geometry... ' + pct + '%';

                                        // Draw animated AI laser scan line inside oval
                                        lv.scanY = (lv.scanY + 12) % (ry * 2);
                                        var ly = (cy - ry) + lv.scanY;
                                        ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
                                        ctx.lineWidth = 2;
                                        ctx.beginPath();
                                        ctx.moveTo(cx - rx * 0.85, ly);
                                        ctx.lineTo(cx + rx * 0.85, ly);
                                        ctx.stroke();

                                        if (lv.scanSamples >= 5) {
                                            lv.baselineEAR = lv.earSum / lv.scanSamples;
                                            lv.baselineMouthRatio = lv.mouthSum / lv.scanSamples;
                                            lv.stage = 'blink';
                                            self.playChime();
                                            $('#liveness-pill-scan').html('<i class="fa fa-check"></i> 1. Face Scanned').css({ background: '#dcfce7', color: '#166534', borderColor: '#86efac' });
                                            $('#liveness-pill-blink').css({ background: '#eff6ff', color: '#1d4ed8', borderColor: '#bfdbfe' });
                                        }
                                    } else if (lv.stage === 'blink') {
                                        guideColor = '#38bdf8';
                                        if (!lv.sawEyesClosed) {
                                            guideMsg = 'Challenge 1: Close Your Eyes Briefly';
                                            if (avgEAR < lv.baselineEAR * 0.74) {
                                                lv.sawEyesClosed = true;
                                                guideMsg = 'Eyes Closed! Now Open Your Eyes';
                                            }
                                        } else {
                                            guideMsg = 'Now Open Your Eyes';
                                            if (avgEAR > lv.baselineEAR * 0.84) {
                                                lv.stage = 'smile';
                                                self.playChime();
                                                $('#liveness-pill-blink').html('<i class="fa fa-check"></i> 2. Blink Verified').css({ background: '#dcfce7', color: '#166534', borderColor: '#86efac' });
                                                $('#liveness-pill-smile').css({ background: '#eff6ff', color: '#1d4ed8', borderColor: '#bfdbfe' });
                                            }
                                        }
                                    } else if (lv.stage === 'smile') {
                                        guideColor = '#38bdf8';
                                        guideMsg = 'Challenge 2: Smile Clearly at Camera';
                                        if (mouthRatio > lv.baselineMouthRatio * 1.12) {
                                            lv.smileFrames++;
                                            if (lv.smileFrames >= 2) {
                                                lv.stage = 'verified';
                                                self.playChime();
                                                $('#liveness-pill-smile').html('<i class="fa fa-check"></i> 3. Smile Verified').css({ background: '#dcfce7', color: '#166534', borderColor: '#86efac' });
                                                $('#btn-selfie').prop('disabled', false).html('<i class="fa fa-camera"></i> Capture Verified Selfie');
                                            }
                                        } else {
                                            lv.smileFrames = 0;
                                        }
                                    } else if (lv.stage === 'verified') {
                                        guideColor = '#22c55e';
                                        guideMsg = 'Human Liveness Verified · Capturing...';
                                        if (!lv.autoCaptured) {
                                            lv.autoCaptured = true;
                                            setTimeout(function() {
                                                if ($('#nf-step-kyc-selfie').hasClass('active')) {
                                                    $('#btn-selfie').trigger('click');
                                                }
                                            }, 450);
                                        }
                                    }
                                }
                            }

                            ctx.strokeStyle = guideColor;
                            ctx.lineWidth = 3;
                            ctx.beginPath();
                            ctx.ellipse(cx, cy, rx, ry, 0, 0, 2 * Math.PI);
                            ctx.stroke();
                        }

                        // Draw live FaceID reticle & 68-landmark mesh on detected face
                        if (detections.length >= 1) {
                            var det = detections[0];
                            var fb = det.detection.box;
                            var fx = (offCanvas.width - (fb.x + fb.width)) * scaleX;
                            var fy = fb.y * scaleY;
                            var fw = fb.width * scaleX;
                            var fh = fb.height * scaleY;
                            var cLen = Math.max(10, Math.min(fw, fh) * 0.2);

                            ctx.strokeStyle = guideColor;
                            ctx.lineWidth = 2.5;
                            ctx.beginPath();
                            ctx.moveTo(fx, fy + cLen); ctx.lineTo(fx, fy); ctx.lineTo(fx + cLen, fy);
                            ctx.moveTo(fx + fw - cLen, fy); ctx.lineTo(fx + fw, fy); ctx.lineTo(fx + fw, fy + cLen);
                            ctx.moveTo(fx + fw, fy + fh - cLen); ctx.lineTo(fx + fw, fy + fh); ctx.lineTo(fx + fw - cLen, fy + fh);
                            ctx.moveTo(fx + cLen, fy + fh); ctx.lineTo(fx, fy + fh); ctx.lineTo(fx, fy + fh - cLen);
                            ctx.stroke();

                            if (det.landmarks && det.landmarks.positions && !isIdStep) {
                                var pts = det.landmarks.positions;
                                ctx.fillStyle = guideColor;
                                ctx.globalAlpha = 0.75;
                                for (var i = 0; i < pts.length; i++) {
                                    // Draw jawline, nose, eyes, and mouth landmarks
                                    if (i <= 16 || (i >= 27 && i <= 67)) {
                                        var px = (offCanvas.width - pts[i].x) * scaleX;
                                        var py = pts[i].y * scaleY;
                                        ctx.beginPath();
                                        ctx.arc(px, py, (i >= 36 && i <= 67) ? 1.4 : 1.1, 0, 2 * Math.PI);
                                        ctx.fill();
                                    }
                                }
                                ctx.globalAlpha = 1.0;
                            }
                        }

                        if (guidanceEl) {
                            guidanceEl.innerText = guideMsg;
                            guidanceEl.style.color = guideColor;
                            guidanceEl.style.borderColor = guideColor;
                        }
                    }
                } catch (e) {}

                setTimeout(tickKyc, 140);
            };

            setTimeout(tickKyc, 200);
        },

        verifyMatch: function() {
            var self = this;
            
            self.showStep('nf-step-kyc-result');
            
            if ($('#nf-step-kyc-result').length === 0) {
                console.error("CRITICAL: #nf-step-kyc-result is missing from the DOM!");
                notification.alert('NetraGo Error', 'Verification step is missing from the page. Please hard refresh (Cmd+Shift+R).', 'OK');
                self.videoElement.play();
                $('#btn-selfie').prop('disabled', false).text('Capture Selfie');
                return;
            }
            
            $('#kyc-result-spinner').show();
            $('#result-title').text('Verifying Identity...').removeClass('text-success text-danger');
            $('#kyc-match-score').hide();
            $('#btn-retry').hide();
            
            try {
                var distance = faceapi.euclideanDistance(this.selfieDescriptor, this.idCardDescriptor);
                var matchPct = Math.round(Math.max(0, Math.min(99, (1 - distance / 0.85) * 100)));
                
                // 0.60 is standard threshold for ssdMobilenetv1
                if (distance < 0.60) {
                    // Match successful
                    $('#kyc-result-spinner').hide();
                    $('#kyc-match-score')
                        .text('Biometric Match: ' + matchPct + '%')
                        .css({ background: '#dcfce7', color: '#166534', border: '1px solid #86efac' })
                        .show();
                    this.saveKYCResult('success', Array.from(this.selfieDescriptor));
                } else {
                    // Match failed
                    $('#kyc-result-spinner').hide();
                    $('#kyc-match-score')
                        .text('Biometric Match: ' + matchPct + '% (Failed)')
                        .css({ background: '#fee2e2', color: '#991b1b', border: '1px solid #fca5a5' })
                        .show();
                    $('#result-title').text('Verification Failed').addClass('text-danger');
                    $('#result-desc').text('Faces do not match. Please ensure the ID card belongs to you and is clearly visible.');
                    $('#btn-retry').show();
                    this.saveKYCResult('failed', null);
                }
            } catch (e) {
                console.error("Error calculating distance:", e);
                $('#kyc-result-spinner').hide();
                $('#result-title').text('Verification Error').addClass('text-danger');
                $('#result-desc').text('An error occurred while comparing faces. The identity data might be corrupted.');
                $('#btn-retry').show();
            }
        },

        saveKYCResult: function(status, descriptorArray) {
            var self = this;
            
            $.post(this.config.ajaxurl, {
                cmid: this.config.cmid,
                status: status,
                selfiedata: status === 'success' ? self.selfieDataUrl : '',
                ktpdata: status === 'success' && !self.config.has_master_face ? self.idCardDataUrl : '',
                descriptor: JSON.stringify(descriptorArray),
                sesskey: M.cfg.sesskey
            }).done(function(response) {
                var res;
                try {
                    res = typeof response === 'string' ? JSON.parse(response) : response;
                } catch (e) {
                    console.error("Raw Server Response:", response);
                    $('#kyc-result-spinner').hide();
                    $('#result-title').text('Server Error').addClass('text-danger');
                    
                    // Extract title from HTML if it's a Moodle error page
                    var errorMatch = response.match(/<title>(.*?)<\/title>/);
                    var errorMsg = errorMatch ? errorMatch[1] : response.substring(0, 150) + '...';
                    
                    $('#result-desc').text('The server returned an invalid response (HTML instead of JSON). This usually means a database table is missing or a PHP fatal error occurred. Response snippet: ' + errorMsg);
                    $('#btn-retry').show();
                    return;
                }

                if (res.success) {
                    if (status === 'success') {
                        self._kycTrackerRunning = false;
                        $('#result-title').text('Verification Successful!');
                        $('#result-desc').text('Your identity has been verified. Moving to next step...');
                        $('#kyc-video-container').hide();
                        
                        // Hand off to Proctoring Step 1 (Password) with fresh biometric descriptor
                        setTimeout(function() {
                            window.netragoKycCompleted = true;
                            var descArr = self.selfieDescriptor ? Array.from(self.selfieDescriptor) : null;
                            $(document).trigger('netrago_kyc_done', [descArr]);
                        }, 1500);
                    } else {
                        $('#result-title').text('Verification Failed').addClass('text-danger');
                        $('#result-desc').text('The face on the ID card does not match the selfie. Please try again.');
                        $('#btn-retry').show();
                    }
                } else if (res.locked) {
                    $('#result-title').text('Locked Out').addClass('text-danger');
                    $('#result-desc').text(res.message);
                } else {
                    $('#result-title').text('Server Error').addClass('text-danger');
                    $('#result-desc').text(res.error || 'Failed to save KYC verification data.');
                    $('#btn-retry').show();
                }
            }).fail(function(jqXHR, textStatus, errorThrown) {
                $('#kyc-result-spinner').hide();
                $('#result-title').text('Network Error').addClass('text-danger');
                $('#result-desc').text('Failed to contact server: ' + textStatus + '. Please try again.');
                $('#btn-retry').show();
            });
        }
    };

    return NetraGoKYC;
});
