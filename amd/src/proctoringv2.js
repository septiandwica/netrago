define(['jquery', 'core/ajax', 'core/notification'], function($, ajax, notification) {

    var NetraGoProctor = {
        config: null,
        videoElement: null,
        canvasElement: null,
        stream: null,
        screenVideoElement: null,
        screenCanvasElement: null,
        screenStream: null,
        intervalId: null,
        faceLoopId: null,
        baselineDescriptor: null,
        strikes: 0,
        devToolsLogged: false,
        proctoringStarted: false,

        init: function(config) {
            window.netragoProctorInstance = this;
            this.config = config;
            this.proctoringStarted = false;
            this.isSEB = (this.config && this.config.is_seb) || 
                         (window.netragoIsSEB === true) || 
                         (navigator.userAgent && navigator.userAgent.indexOf('SafeExamBrowser') !== -1);
            
            this.initOfflineVault();
            
            // Only show browser recommendation if NOT running inside Safe Exam Browser
            if (!this.isSEB && window.screen && window.screen.isExtended === undefined) {
                notification.alert('Browser Recommendation', 'You are using a browser that does not fully support NetraGo Advanced Security (e.g., Safari or Firefox). For the best experience and to avoid false violation flags, we strongly recommend using Google Chrome or Microsoft Edge.', 'I Understand');
            }
            
            // In SEB, dual-monitor policy is enforced natively by SEB kiosk at startup
            if (!this.isSEB && window.screen && window.screen.isExtended) {
                document.getElementById('netrago-preflight-container').style.display = 'block';
                document.getElementById('netrago-quiz-frame').style.display = 'none';
                
                var overlay = document.getElementById('netrago-preflight-container');
                overlay.innerHTML = '<div style="background:white;padding:30px;border-radius:10px;text-align:center;box-shadow:0 0 20px rgba(0,0,0,0.1);max-width:500px;margin: 50px auto;">' +
                    '<h2 class="text-danger"><i class="fa fa-ban"></i> Multiple Displays Detected</h2>' +
                    '<p class="mt-3">Dual-monitor setups are strictly prohibited during this exam. You must disconnect all external monitors to proceed.</p>' +
                    '<button onclick="window.location.reload()" class="btn btn-primary mt-3">I have disconnected it. Reload</button>' +
                    '</div>';
                return;
            }
            
            // Persistent Strikes
            this.strikes = this.config.current_strikes || 0;
            if (this.config.maxstrikes > 0 && this.strikes > 0 && this.strikes < this.config.maxstrikes) {
                notification.alert('NetraGo Proctoring', 'Warning: You have ' + this.strikes + ' recorded violations for this activity. A total of ' + this.config.maxstrikes + ' violations will terminate your attempt automatically.', 'I Understand');
            } else if (this.config.maxstrikes > 0 && this.strikes >= this.config.maxstrikes) {
                this.handleViolation('You have already exceeded the maximum allowed violations.');
                return;
            }
            
            if (this.config.descriptor) {
                try {
                    var parsed = JSON.parse(this.config.descriptor);
                    if (Array.isArray(parsed)) {
                        this.baselineDescriptor = new Float32Array(parsed);
                    } else if (typeof parsed === 'object' && parsed !== null) {
                        this.baselineDescriptor = new Float32Array(Object.values(parsed));
                    } else {
                        console.error("KYC Descriptor is not an array or object:", parsed);
                    }
                } catch (e) {
                    console.error("Invalid KYC descriptor data from database:", e);
                }
            }

            if (this.config.disablecopypaste == 1) {
                this.disableCopyPaste();
            }

            if (this.config.requirefullscreen == 1) {
                this.enforceFullscreen();
            }

            if (this.config.allow_tabswitch != 0) {
                this.monitorTabSwitching();
            }
            
            if (this.config.allow_focusloss == 1) {
                this.monitorFocusLoss();
            }

            if (this.config.allow_devtools == 1) {
                this.blockKeyboardShortcuts();
                this.detectDevTools();
            }
            
            this.monitorMultipleDisplays();
            
            this.monitorRemoteDesktop();

            if (this.config.allow_dualcam == 1) {
                this.initMobileSideCamMonitor();
            }

            this.initSystemHealthMonitor();

            // If camera is not required, or if KYC isn't preloading models, unlock Start Setup smoothly
            if (this.config.requirecamera != 1) {
                var bar = document.getElementById('nf-entry-load-bar');
                var pctEl = document.getElementById('nf-entry-load-pct');
                var statusEl = document.getElementById('nf-entry-load-status');
                var spinner = document.getElementById('nf-loading-spinner');
                var btn = document.getElementById('nf-btn-start-setup');
                if (bar) bar.style.width = '100%';
                if (pctEl) pctEl.innerText = '100%';
                if (statusEl) statusEl.innerText = 'Proctoring Environment Ready!';
                if (spinner) spinner.style.display = 'none';
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = '<i class="fa fa-play"></i> Start Setup';
                }
            } else if (!window.netragoKycInstance) {
                this.preloadAiModelsOnce().then(function() {
                    var bar = document.getElementById('nf-entry-load-bar');
                    var pctEl = document.getElementById('nf-entry-load-pct');
                    var statusEl = document.getElementById('nf-entry-load-status');
                    var spinner = document.getElementById('nf-loading-spinner');
                    var btn = document.getElementById('nf-btn-start-setup');
                    if (bar) bar.style.width = '100%';
                    if (pctEl) pctEl.innerText = '100%';
                    if (statusEl) statusEl.innerText = 'AI Proctoring Models Ready!';
                    if (spinner) spinner.style.display = 'none';
                    if (btn) {
                        btn.disabled = false;
                        btn.innerHTML = '<i class="fa fa-play"></i> Start Setup';
                    }
                });
            }

            this.syncOfflineVault();

            this.bindSubmitListener();

            var self = this;
            document.addEventListener('netrago_start_clicked', function() {
                document.getElementById('nf-step-loading').classList.remove('active');
                document.getElementById('nf-step-1').classList.add('active');
                self.bindPreflightEvents();
            });

            $(document).on('netrago_kyc_done', function(e, descriptorArr) {
                if (descriptorArr && Array.isArray(descriptorArr) && descriptorArr.length > 0) {
                    self.baselineDescriptor = new Float32Array(descriptorArr);
                    if (self._trackState) {
                        self._trackState.matchPct = 99;
                    }
                }
                $('.netrago-step').removeClass('active').css('display', '');
                var step2 = document.getElementById('nf-step-2');
                var step3 = document.getElementById('nf-step-3');
                if (!self.isSEB && self.config.requirescreencapture == 1) {
                    if (step2) step2.classList.add('active');
                } else {
                    if (self.config.requirecamera == 1 && !self.stream) {
                        self.requestCameraForPreview();
                    } else {
                        self.moveToStep3();
                    }
                }
            });

            this.bindPreflightEvents();
        },

        bindPreflightEvents: function() {
            var self = this;
            
            // Step 1 -> Step 2
            var btnNext1 = document.getElementById('nf-btn-next-1');
            if (btnNext1) {
                btnNext1.onclick = function(e) {
                    if (e) e.preventDefault();
                    
                    var step1 = document.getElementById('nf-step-1');
                    if (step1) {
                        step1.classList.remove('active');
                        step1.style.display = '';
                    }
                    
                    if (self.config.requirekyc == 1 && !window.netragoKycCompleted) {
                        if (window.netragoKycInstance) {
                            window.netragoKycInstance.startCamera();
                        }
                    } else {
                        var step2 = document.getElementById('nf-step-2');
                        var step3 = document.getElementById('nf-step-3');
                        if (!self.isSEB && self.config.requirescreencapture == 1) {
                            if (step2) step2.classList.add('active');
                        } else {
                            if (self.config.requirecamera == 1 && !self.stream) {
                                self.requestCameraForPreview();
                            } else {
                                self.moveToStep3();
                            }
                        }
                    }
                };
            }

            // Step 2 Screen Share
            var btnShare = document.getElementById('nf-btn-share-screen');
            if (btnShare) {
                btnShare.onclick = function(e) {
                    if (e) e.preventDefault();
                    this.disabled = true;
                    this.innerHTML = "<i class='fa fa-spinner fa-spin'></i> Requesting Access...";
                    self.initScreenCapture();
                };
            }

            // Step 3 Consent Checkbox
            var consentCheckbox = document.getElementById('nf-consent-checkbox');
            if (consentCheckbox) {
                consentCheckbox.onchange = function(e) {
                    self.updateStartAttemptButton();
                };
            }

            // Step 3 Start Button
            var btnStart = document.getElementById('nf-btn-start-attempt');
            if (btnStart) {
                btnStart.onclick = function(e) {
                    if (e) e.preventDefault();
                    if (this.disabled) return;
                    if (self.config.requirefullscreen == 1 && !self.isSEB) {
                        self.requestFullscreenDirect();
                    }
                    document.getElementById('nf-step-3').classList.remove('active');
                    document.getElementById('nf-step-warning').classList.add('active');
                    self.startProctoringAndUnlock();
                };
            }
        },

        moveToStep3: function() {
            var step2 = document.getElementById('nf-step-2');
            if (step2) {
                step2.classList.remove('active');
                step2.style.display = 'none';
            }
            var step3 = document.getElementById('nf-step-3');
            if (step3) {
                step3.classList.add('active');
                step3.style.display = 'block';
            }
            this.updateStartAttemptButton();
        },

        updateStartAttemptButton: function() {
            var consentCheckbox = document.getElementById('nf-consent-checkbox');
            var btnStart = document.getElementById('nf-btn-start-attempt');
            if (!btnStart) return;

            var consentOk = consentCheckbox ? consentCheckbox.checked : false;
            var needDual = (this.config && this.config.allow_dualcam == 1 && this.config.require_dualcam == 1);
            var dualOk = !needDual || (this.mobileSideCamConnected === true);

            btnStart.disabled = !(consentOk && dualOk);
            if (needDual && !dualOk) {
                btnStart.innerHTML = '<i class="fa fa-mobile"></i> Connect Mobile Side-Camera to Start';
            } else {
                btnStart.innerHTML = 'Start attempt';
            }
        },
        
        requestCameraForPreview: function() {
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
                    notification.alert('NetraGo Security Warning', 'Virtual cameras (' + (track.label || 'Unknown') + ') are strictly prohibited. Please use a real hardware webcam and reload the page.', 'I Understand');
                    var btnShare2 = document.getElementById('nf-btn-share-screen');
                    if (btnShare2) {
                        btnShare2.disabled = false;
                        btnShare2.innerHTML = "<i class='fa fa-desktop'></i> Allow Share Screen";
                    }
                    return;
                }
            
                self.stream = stream;
                
                var video = document.createElement('video');
                video.autoplay = true;
                video.muted = true;
                video.playsInline = true;
                video.srcObject = stream;
                // Do NOT use display:none (browsers pause decoding frames on display:none videos!)
                video.style.cssText = 'position:fixed; top:-9999px; left:-9999px; width:320px; height:240px; opacity:0.01; pointer-events:none;';
                document.body.appendChild(video);
                video.play().catch(function() {});
                self.videoElement = video;
                
                var preview = document.getElementById('nf-preview-camera');
                if (preview) { preview.srcObject = stream; }
                
                self.moveToStep3();
            };

            navigator.mediaDevices.getUserMedia(constraints)
                .then(handleStream)
                .catch(function(err) {
                    // Fallback: If audio failed, retry with pure video
                    if (constraints.audio) {
                        navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 }, audio: false })
                            .then(handleStream)
                            .catch(function(err2) {
                                notification.alert('NetraGo Error', 'Camera permission denied. You must allow camera access to proceed.', 'OK');
                            });
                        return;
                    }
                    notification.alert('NetraGo Error', 'Camera permission denied. You must allow camera access to proceed.', 'OK');
                    var btnShare = document.getElementById('nf-btn-share-screen');
                    if (btnShare) {
                        btnShare.disabled = false;
                        btnShare.innerHTML = "<i class='fa fa-desktop'></i> Allow Share Screen";
                    }
                });
        },
        
        preloadAiModelsOnce: function() {
            var self = this;
            if (self.modelsLoaded) return Promise.resolve();
            if (typeof faceapi === 'undefined') return Promise.resolve();

            if (!window._netragoModelsPromise) {
                var modelPath = M.cfg.wwwroot + '/local/netrago/models';
                window._netragoModelsPromise = Promise.all([
                    faceapi.nets.ssdMobilenetv1.isLoaded ? Promise.resolve() : faceapi.nets.ssdMobilenetv1.loadFromUri(modelPath),
                    faceapi.nets.faceLandmark68Net.isLoaded ? Promise.resolve() : faceapi.nets.faceLandmark68Net.loadFromUri(modelPath),
                    faceapi.nets.faceRecognitionNet.isLoaded ? Promise.resolve() : faceapi.nets.faceRecognitionNet.loadFromUri(modelPath)
                ]);
            }

            return window._netragoModelsPromise.then(function() {
                self.modelsLoaded = true;
            }).catch(function(err) {
                console.error("NetraGo AI Model Load Error:", err);
            });
        },

        startProctoringAndUnlock: function() {
            var self = this;
            if (this._startAttemptFired) return;
            this._startAttemptFired = true;

            var setLoadProgress = function(pct, text) {
                var bar = document.getElementById('nf-ai-load-bar');
                var pctEl = document.getElementById('nf-ai-load-pct');
                var statusEl = document.getElementById('nf-ai-load-status');
                if (bar) bar.style.width = pct + '%';
                if (pctEl) pctEl.innerText = pct + '%';
                if (statusEl && text) statusEl.innerText = text;
            };

            var launchQuiz = function() {
                setLoadProgress(100, 'AI Proctoring Ready! Launching Quiz...');
                var startForm = document.getElementById('nf-hidden-start-form');
                if (startForm) {
                    startForm.submit();
                } else {
                    document.getElementById('netrago-quiz-frame').src = self.config.attempt_url;
                }
                setTimeout(function() {
                    self.unlockPage();
                }, 900);
            };
            
            if (this.config.requirecamera == 1 && this.stream) {
                this.canvasElement = document.createElement('canvas');
                this.canvasElement.width = 320;
                this.canvasElement.height = 240;
                this.canvasElement.style.display = 'none';
                document.body.appendChild(this.canvasElement);

                setLoadProgress(30, 'Loading Face & Landmark AI Models...');

                this.preloadAiModelsOnce().then(function() {
                    setLoadProgress(75, 'Initializing Object Detection & Audio...');

                    self.intervalId = setInterval(function() {
                        self.takeSnapshot('snapshot');
                        if (self.config.requirescreencapture == 1 && self.screenStream) {
                            self.takeScreenSnapshot('periodic');
                        }
                    }, 60000);

                    if (self.config.requireaudio == 1) {
                        self.monitorAudio();
                    }

                    // Start continuous real-time AI Face & 68-Landmark Tracker
                    self.startRealtimeFaceTracker();

                    if (self.config.allow_object_detection != 0) {
                        if (!self.objectWorker) {
                            self.initObjectDetector();
                        }
                        self.objectLoopId = setInterval(function() {
                            self.detectObjectsLoop();
                        }, 12000);
                    }

                    setTimeout(function() {
                        self.takeSnapshot('snapshot');
                        if (self.config.requirescreencapture == 1 && self.screenStream) {
                            self.takeScreenSnapshot('periodic');
                        }
                    }, 3500);

                    setTimeout(launchQuiz, 450);
                });
            } else {
                if (this.config.requirescreencapture == 1 && this.screenStream) {
                    setTimeout(function() {
                        self.takeScreenSnapshot('periodic');
                    }, 3500);
                    this.screenIntervalId = setInterval(function() {
                        self.takeScreenSnapshot('periodic');
                    }, 60000);
                }
                setLoadProgress(85, 'Preparing Exam Environment...');
                setTimeout(launchQuiz, 800);
            }
        },

        initScreenCapture: function() {
            var self = this;
            if (self.isSEB) {
                // In Safe Exam Browser, desktop kiosk is already locked down at the OS level
                if (self.config.requirecamera == 1 && !self.stream) {
                    self.requestCameraForPreview();
                } else {
                    self.moveToStep3();
                }
                return;
            }

            if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
                var warningText = document.getElementById('netrago-warning-text');
                if (warningText) {
                    warningText.innerText = "Screen sharing is not supported on this browser/device. Please use a desktop browser (Chrome/Edge/Firefox).";
                }
                return;
            }
            navigator.mediaDevices.getDisplayMedia({ 
                video: { displaySurface: "monitor" }, 
                audio: false 
            })
                .then(function(stream) {
                    var trackSettings = stream.getVideoTracks()[0].getSettings();
                    if (trackSettings.displaySurface && trackSettings.displaySurface !== 'monitor') {
                        stream.getTracks().forEach(track => track.stop());
                        var warningText = document.getElementById('netrago-warning-text');
                        var btn = document.getElementById('nf-btn-share-screen');
                        if (btn) {
                            btn.disabled = false;
                            btn.innerHTML = "<i class='fa fa-desktop'></i> Allow Share Screen";
                        }
                        if (warningText) {
                            warningText.innerText = "You MUST share your 'Entire Screen'. Sharing a Window or Tab is prohibited.";
                        } else {
                            notification.alert('NetraGo Warning', 'You MUST share your "Entire Screen". Sharing a Window or Tab is prohibited.', 'Try Again');
                        }
                        return;
                    }

                    self.screenStream = stream;
                    
                    self.screenVideoElement = document.createElement('video');
                    self.screenVideoElement.autoplay = true;
                    self.screenVideoElement.muted = true;
                    self.screenVideoElement.playsInline = true;
                    // Avoid display:none so browser compositor keeps decoding screen frames
                    self.screenVideoElement.style.cssText = 'position:fixed; top:-9999px; left:-9999px; width:320px; height:180px; opacity:0.01; pointer-events:none;';
                    self.screenVideoElement.srcObject = stream;
                    document.body.appendChild(self.screenVideoElement);
                    self.screenVideoElement.play().catch(function() {});

                    self.screenCanvasElement = document.createElement('canvas');
                    self.screenCanvasElement.style.display = 'none';
                    document.body.appendChild(self.screenCanvasElement);

                    stream.getVideoTracks()[0].addEventListener('ended', () => {
                        self.handleViolation('Screen sharing was stopped.');
                    });

                    var previewScreen = document.getElementById('nf-preview-screen');
                    if (previewScreen) { previewScreen.srcObject = stream; }

                    if (self.config.requirecamera == 1) {
                        self.requestCameraForPreview();
                    } else {
                        self.moveToStep3();
                    }
                })
                .catch(function(err) {
                    console.error("Screen sharing error:", err);
                    var btnShare = document.getElementById('nf-btn-share-screen');
                    if (btnShare) {
                        btnShare.disabled = false;
                        btnShare.innerHTML = "<i class='fa fa-desktop'></i> Allow Share Screen";
                    }
                    notification.alert('NetraGo Error', 'Screen sharing permission denied. You must allow it to proceed.', 'OK');
                });
        },

        unlockPage: function() {
            var overlay = document.getElementById('netrago-preflight-container');
            if (overlay) {
                overlay.style.display = 'none';
            }
            var frame = document.getElementById('netrago-quiz-frame');
            if (frame) {
                frame.style.display = 'block';
                frame.focus();
            }
            this.proctoringStarted = true;

            if (this.config.requirefullscreen == 1 && !this.isSEB) {
                var isFS = document.fullscreenElement || document.mozFullScreenElement || document.webkitFullscreenElement || document.msFullscreenElement;
                if (!isFS) {
                    this.requestFullscreenDirect();
                }
            }

            if (this.config.requirecamera == 1 || this.config.requirescreencapture == 1 || this.config.allow_dualcam == 1) {
                this.createProctorHud();
            }
        },

        requestFullscreenDirect: function() {
            var docElm = document.documentElement;
            try {
                if (docElm.requestFullscreen) {
                    docElm.requestFullscreen().catch(function(e) { console.warn("Fullscreen request error:", e); });
                } else if (docElm.webkitRequestFullscreen) {
                    docElm.webkitRequestFullscreen();
                } else if (docElm.mozRequestFullScreen) {
                    docElm.mozRequestFullScreen();
                } else if (docElm.msRequestFullscreen) {
                    docElm.msRequestFullscreen();
                }
            } catch (err) {
                console.warn("Fullscreen trigger exception:", err);
            }
        },

        createProctorHud: function() {
            var self = this;
            if (document.getElementById('netrago-proctor-hud')) return;

            var showCam1 = (self.config.requirecamera == 1 && self.stream);
            var showScreen = (!self.isSEB && self.config.requirescreencapture == 1 && self.screenStream);
            var showCam2 = (self.config.allow_dualcam == 1);

            var hud = document.createElement('div');
            hud.id = 'netrago-proctor-hud';
            hud.style.cssText = 'position:fixed; bottom:18px; right:18px; width:240px; background:rgba(15, 23, 42, 0.95); border:1px solid rgba(255, 255, 255, 0.2); border-radius:12px; box-shadow:0 12px 30px rgba(0,0,0,0.55); z-index:2147483640; overflow:hidden; font-family:-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; backdrop-filter:blur(8px); transition:border-color 0.3s ease; user-select:none;';

            var cam1Html = showCam1 ? (
                '<div style="position:relative; width:240px; height:145px; background:#000; overflow:hidden;">' +
                    '<video id="netrago-hud-video" autoplay muted playsinline style="width:100%; height:100%; object-fit:cover; transform:scaleX(-1); display:block;"></video>' +
                    '<canvas id="netrago-hud-canvas" width="240" height="145" style="position:absolute; top:0; left:0; width:100%; height:100%; pointer-events:none;"></canvas>' +
                    '<div style="position:absolute; top:5px; right:6px; background:rgba(0,0,0,0.65); color:#e2e8f0; font-size:8.5px; font-weight:700; padding:1px 5px; border-radius:4px;">CAM 1</div>' +
                    '<div id="netrago-hud-warning-pill" style="position:absolute; bottom:6px; left:50%; transform:translateX(-50%); background:rgba(0,0,0,0.8); color:#22c55e; font-size:10px; font-weight:600; padding:2px 8px; border-radius:12px; white-space:nowrap; border:1px solid rgba(34, 197, 94, 0.4); pointer-events:none;">Face Verified</div>' +
                '</div>'
            ) : '';

            var secondaryStripHtml = '';
            if (showScreen || showCam2) {
                var cols = (showScreen && showCam2) ? '1fr 1fr' : '1fr';
                var screenTile = showScreen ? (
                    '<div style="position:relative; height:64px; background:#020617; border-radius:6px; overflow:hidden; border:1px solid rgba(255,255,255,0.12);">' +
                        '<video id="netrago-hud-screen-video" autoplay muted playsinline style="width:100%; height:100%; object-fit:cover; display:block;"></video>' +
                        '<span style="position:absolute; bottom:3px; left:4px; background:rgba(0,0,0,0.75); color:#4ade80; font-size:8px; font-weight:700; padding:1px 5px; border-radius:4px;">SCREEN</span>' +
                    '</div>'
                ) : '';
                var cam2Tile = showCam2 ? (
                    '<div style="position:relative; height:64px; background:#020617; border-radius:6px; overflow:hidden; border:1px solid rgba(255,255,255,0.12); display:flex; align-items:center; justify-content:center;">' +
                        '<img id="netrago-hud-sidecam-img" alt="Cam 2" style="width:100%; height:100%; object-fit:cover; display:none;" />' +
                        '<span id="netrago-hud-sidecam-placeholder" style="font-size:9px; color:#64748b; text-align:center; padding:4px;">Cam 2<br>Not Paired</span>' +
                        '<span id="netrago-hud-cam2-label" style="position:absolute; bottom:3px; left:4px; background:rgba(0,0,0,0.75); color:#94a3b8; font-size:8px; font-weight:700; padding:1px 5px; border-radius:4px;">CAM 2</span>' +
                    '</div>'
                ) : '';

                secondaryStripHtml =
                    '<div style="display:grid; grid-template-columns:' + cols + '; gap:6px; padding:6px; background:rgba(15, 23, 42, 0.9); border-top:1px solid rgba(255,255,255,0.08);">' +
                        screenTile + cam2Tile +
                    '</div>';
            }

            hud.innerHTML = 
                '<div id="netrago-hud-header" style="display:flex; align-items:center; justify-content:space-between; padding:8px 10px; background:rgba(30, 41, 59, 0.9); border-bottom:1px solid rgba(255, 255, 255, 0.1); cursor:move;">' +
                    '<div style="display:flex; align-items:center; gap:6px;">' +
                        '<span id="netrago-hud-dot" style="width:8px; height:8px; border-radius:50%; background:#22c55e; display:inline-block; box-shadow:0 0 8px #22c55e;"></span>' +
                        '<span id="netrago-hud-title" style="font-size:10px; font-weight:700; color:#f8fafc; letter-spacing:0.4px; text-transform:uppercase;">AI Proctor Active</span>' +
                    '</div>' +
                    '<div style="display:flex; align-items:center; gap:6px;">' +
                        '<span id="netrago-hud-strikes-badge" style="font-size:9.5px; font-weight:700; background:rgba(239, 68, 68, 0.2); color:#fca5a5; padding:2px 6px; border-radius:10px; border:1px solid rgba(239, 68, 68, 0.4);">Strikes: ' + self.strikes + (self.config.maxstrikes > 0 ? ('/' + self.config.maxstrikes) : '') + '</span>' +
                        '<button id="netrago-hud-toggle" type="button" title="Minimize/Expand" style="background:transparent; border:none; color:#cbd5e1; font-size:11px; cursor:pointer; padding:0 3px; line-height:1;">_</button>' +
                    '</div>' +
                '</div>' +
                '<div id="netrago-hud-feeds-body">' +
                    cam1Html +
                    secondaryStripHtml +
                '</div>' +
                '<div style="display:flex; align-items:center; justify-content:space-between; padding:6px 10px; background:rgba(15, 23, 42, 0.95); font-size:10px; color:#94a3b8; border-top:1px solid rgba(255, 255, 255, 0.08);">' +
                    '<div style="display:flex; align-items:center; gap:5px;">' +
                        '<i class="fa fa-microphone" style="font-size:10px; color:#64748b;"></i>' +
                        '<div style="width:45px; height:4px; background:#334155; border-radius:2px; overflow:hidden;">' +
                            '<div id="netrago-hud-vu-bar" style="width:15%; height:100%; background:#22c55e; transition:width 0.1s ease;"></div>' +
                        '</div>' +
                    '</div>' +
                    '<span id="netrago-hud-dualcam-badge" style="font-size:9px; color:' + (self.mobileSideCamConnected ? '#4ade80' : '#94a3b8') + '; font-weight:600;">' + (self.mobileSideCamConnected ? 'Side-Cam: LIVE' : (showCam2 ? 'Cam 2: Waiting' : 'Single Cam')) + '</span>' +
                '</div>' +
                '<div id="netrago-hud-sys-bar" style="display:flex; align-items:center; justify-content:space-between; padding:4px 10px 6px 10px; background:rgba(15, 23, 42, 0.98); font-size:9px; color:#94a3b8; border-top:1px solid rgba(255, 255, 255, 0.05);">' +
                    '<span id="netrago-hud-pc-health" style="color:#4ade80; font-weight:600;">PC: Healthy</span>' +
                    '<span id="netrago-hud-latency" style="font-family:monospace; color:#4ade80; font-weight:600;">Ping: --ms</span>' +
                '</div>';

            document.body.appendChild(hud);

            var hudVideo = document.getElementById('netrago-hud-video');
            if (hudVideo && self.stream) {
                hudVideo.srcObject = self.stream;
            }

            var hudScreenVideo = document.getElementById('netrago-hud-screen-video');
            if (hudScreenVideo && self.screenStream) {
                hudScreenVideo.srcObject = self.screenStream;
            }

            var toggleBtn = document.getElementById('netrago-hud-toggle');
            var feedsBody = document.getElementById('netrago-hud-feeds-body');
            if (toggleBtn && feedsBody) {
                toggleBtn.addEventListener('click', function(e) {
                    e.stopPropagation();
                    if (feedsBody.style.display === 'none') {
                        feedsBody.style.display = 'block';
                        toggleBtn.innerText = '_';
                    } else {
                        feedsBody.style.display = 'none';
                        toggleBtn.innerText = '+';
                    }
                });
            }

            self.makeDraggable(hud, document.getElementById('netrago-hud-header'));
        },

        initSystemHealthMonitor: function() {
            var self = this;
            var cores = navigator.hardwareConcurrency || 4;
            var ram = navigator.deviceMemory ? (navigator.deviceMemory + 'GB') : '';
            var specLabel = cores + 'C' + (ram ? ('/' + ram) : '');

            // 1. Lightweight Event-Loop Lag Check every 3s (zero 60FPS CPU overhead)
            var lastTick = performance.now();
            setInterval(function() {
                var now = performance.now();
                var drift = Math.max(0, Math.round(now - lastTick - 3000));
                lastTick = now;

                var healthLabel = 'Healthy (' + specLabel + ')';
                var hudHealthLabel = 'PC: Healthy';
                var healthColor = '#22c55e';
                var preflightTextColor = '#166534';

                if (drift > 600 || cores <= 2) {
                    healthLabel = 'Heavy Load (Lag ' + drift + 'ms)';
                    hudHealthLabel = 'PC: Lagging';
                    healthColor = '#ef4444';
                    preflightTextColor = '#991b1b';
                } else if (drift > 250) {
                    healthLabel = 'Moderate (' + specLabel + ')';
                    hudHealthLabel = 'PC: Moderate';
                    healthColor = '#f59e0b';
                    preflightTextColor = '#92400e';
                }

                var pfDot = document.getElementById('nf-health-dot');
                var pfText = document.getElementById('nf-health-text');
                if (pfDot) pfDot.style.background = healthColor;
                if (pfText) {
                    pfText.innerText = healthLabel;
                    pfText.style.color = preflightTextColor;
                }

                var hudPc = document.getElementById('netrago-hud-pc-health');
                if (hudPc) {
                    hudPc.innerText = hudHealthLabel;
                    hudPc.style.color = healthColor === '#22c55e' ? '#4ade80' : healthColor;
                }
            }, 3000);

            // 2. Measure Network Latency (Ping) to Moodle server every 5 seconds
            var pingUrl = (self.config && self.config.ajaxurl) ? self.config.ajaxurl : window.location.href;
            var measureLatency = function() {
                var t0 = performance.now();
                fetch(pingUrl, { method: 'HEAD', cache: 'no-store' })
                    .then(function() {
                        var ms = Math.round(performance.now() - t0);
                        var quality = ms < 120 ? 'Good' : (ms < 300 ? 'Fair' : 'High');
                        var color = ms < 120 ? '#166534' : (ms < 300 ? '#92400e' : '#991b1b');
                        var hudColor = ms < 120 ? '#4ade80' : (ms < 300 ? '#fbbf24' : '#ef4444');

                        var pfLat = document.getElementById('nf-latency-text');
                        if (pfLat) {
                            pfLat.innerText = ms + ' ms (' + quality + ')';
                            pfLat.style.color = color;
                        }
                        var hudLat = document.getElementById('netrago-hud-latency');
                        if (hudLat) {
                            hudLat.innerText = 'Ping: ' + ms + 'ms';
                            hudLat.style.color = hudColor;
                        }
                    })
                    .catch(function() {
                        var pfLat = document.getElementById('nf-latency-text');
                        if (pfLat) {
                            pfLat.innerText = 'Offline / Unreachable';
                            pfLat.style.color = '#991b1b';
                        }
                        var hudLat = document.getElementById('netrago-hud-latency');
                        if (hudLat) {
                            hudLat.innerText = 'Ping: Offline';
                            hudLat.style.color = '#ef4444';
                        }
                    });
            };

            measureLatency();
            setInterval(measureLatency, 5000);
        },

        makeDraggable: function(element, handle) {
            if (!element || !handle) return;
            var pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;
            handle.onmousedown = function(e) {
                e = e || window.event;
                e.preventDefault();
                pos3 = e.clientX;
                pos4 = e.clientY;
                document.onmouseup = function() {
                    document.onmouseup = null;
                    document.onmousemove = null;
                };
                document.onmousemove = function(ev) {
                    ev = ev || window.event;
                    ev.preventDefault();
                    pos1 = pos3 - ev.clientX;
                    pos2 = pos4 - ev.clientY;
                    pos3 = ev.clientX;
                    pos4 = ev.clientY;
                    element.style.top = (element.offsetTop - pos2) + "px";
                    element.style.left = (element.offsetLeft - pos1) + "px";
                    element.style.bottom = "auto";
                    element.style.right = "auto";
                };
            };
        },

        playAlertChime: function(isCritical) {
            try {
                var audioCtx = new (window.AudioContext || window.webkitAudioContext)();
                var osc = audioCtx.createOscillator();
                var gain = audioCtx.createGain();
                osc.type = isCritical ? 'sawtooth' : 'sine';
                var freq1 = isCritical ? 740 : 587.33;
                var freq2 = isCritical ? 440 : 880;
                osc.frequency.setValueAtTime(freq1, audioCtx.currentTime);
                osc.frequency.setValueAtTime(freq2, audioCtx.currentTime + 0.12);
                gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);
                osc.connect(gain);
                gain.connect(audioCtx.destination);
                osc.start();
                osc.stop(audioCtx.currentTime + 0.35);
            } catch (e) {}
        },

        initObjectDetector: function() {
            var self = this;
            if (self.objectWorker) return;

            try {
                var workerCode = [
                    'importScripts("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.17.0/dist/tf.min.js", "https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js");',
                    'var model = null;',
                    'cocoSsd.load({ base: "lite_mobilenet_v2" }).then(function(m) {',
                    '    model = m;',
                    '    self.postMessage({ type: "ready" });',
                    '}).catch(function(err) {',
                    '    self.postMessage({ type: "error", message: err && err.message ? err.message : "Model load failed" });',
                    '});',
                    'self.onmessage = function(e) {',
                    '    if (!model || !e.data || !e.data.imageData) return;',
                    '    model.detect(e.data.imageData).then(function(predictions) {',
                    '        var forbidden = predictions.filter(function(p) {',
                    '            return (p.class === "cell phone" || p.class === "book" || p.class === "laptop") && p.score >= 0.55;',
                    '        });',
                    '        self.postMessage({ type: "result", objects: forbidden });',
                    '    }).catch(function() {});',
                    '};'
                ].join('\n');

                var blob = new Blob([workerCode], { type: 'application/javascript' });
                var workerUrl = URL.createObjectURL(blob);
                self.objectWorker = new Worker(workerUrl);
                self.objectWorkerReady = false;

                self.objectWorker.onmessage = function(e) {
                    if (!e.data) return;
                    if (e.data.type === 'ready') {
                        self.objectWorkerReady = true;
                    } else if (e.data.type === 'result' && e.data.objects && e.data.objects.length > 0) {
                        var topObj = e.data.objects[0];
                        var objLabel = topObj.class.toUpperCase() + ' (' + Math.round(topObj.score * 100) + '%)';

                        if (self._trackState && topObj.bbox) {
                            self._trackState.objectBox = {
                                bbox: topObj.bbox,
                                label: objLabel,
                                expires: Date.now() + 3000
                            };
                        }

                        var hudPill = document.getElementById('netrago-hud-warning-pill');
                        var hudDot = document.getElementById('netrago-hud-dot');
                        var hudTitle = document.getElementById('netrago-hud-title');
                        if (hudPill) {
                            hudPill.innerText = objLabel;
                            hudPill.style.color = '#ef4444';
                            hudPill.style.borderColor = '#ef4444';
                        }
                        if (hudDot) {
                            hudDot.style.background = '#ef4444';
                            hudDot.style.boxShadow = '0 0 8px #ef4444';
                        }
                        if (hudTitle) {
                            hudTitle.innerText = 'ALERT: OBJECT';
                        }

                        self.playAlertChime(true);
                        self.handleViolation('Prohibited object detected in camera frame: ' + topObj.class + '.');
                    }
                };
            } catch (err) {
                console.warn("NetraGo Object Detection Worker failed to initialize:", err);
            }
        },

        detectObjectsLoop: function() {
            if (!this.proctoringStarted || !this.videoElement || !this.stream || !this.objectWorker || !this.objectWorkerReady) return;
            if (this.videoElement.videoWidth === 0) return;

            try {
                var offCanvas = document.createElement('canvas');
                offCanvas.width = 320;
                offCanvas.height = 240;
                var ctx = offCanvas.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(this.videoElement, 0, 0, 320, 240);
                var imgData = ctx.getImageData(0, 0, 320, 240);
                this.objectWorker.postMessage({ imageData: imgData }, [imgData.data.buffer]);
            } catch (e) {}
        },

        initMobileSideCamMonitor: function() {
            var self = this;
            if (!self.config || !self.config.mobile_status_url) return;

            self.mobileSideCamConnected = false;
            self.mobileSideCamWasPaired = false;
            self._isPollingSideCam = false;
            self._lastSideCamSrc = '';

            setInterval(function() {
                if (window.isSubmitting || self._isPollingSideCam) return;
                self._isPollingSideCam = true;
                fetch(self.config.mobile_status_url)
                    .then(function(res) { return res.json(); })
                    .then(function(data) {
                        var isConn = Boolean(data && data.connected);
                        self.mobileSideCamConnected = isConn;
                        if (isConn) {
                            self.mobileSideCamWasPaired = true;
                        }
                        self.updateStartAttemptButton();

                        var preflightBadge = document.getElementById('nf-dualcam-badge');
                        if (preflightBadge) {
                            if (isConn) {
                                preflightBadge.innerText = 'Connected (Live)';
                                preflightBadge.style.background = '#dcfce7';
                                preflightBadge.style.color = '#166534';
                                preflightBadge.style.borderColor = '#86efac';
                            } else {
                                preflightBadge.innerText = 'Not Paired';
                                preflightBadge.style.background = '#fef3c7';
                                preflightBadge.style.color = '#92400e';
                                preflightBadge.style.borderColor = '#fde68a';
                            }
                        }

                        var hudDualBadge = document.getElementById('netrago-hud-dualcam-badge');
                        if (hudDualBadge) {
                            if (isConn) {
                                hudDualBadge.innerText = 'Side-Cam: LIVE';
                                hudDualBadge.style.color = '#4ade80';
                            } else if (self.mobileSideCamWasPaired) {
                                hudDualBadge.innerText = 'Side-Cam: LOST';
                                hudDualBadge.style.color = '#ef4444';
                            } else {
                                hudDualBadge.innerText = 'Cam 2: Waiting';
                                hudDualBadge.style.color = '#94a3b8';
                            }
                        }

                        // Update live Camera 2 thumbnail preview inside Floating HUD
                        var sideImg = document.getElementById('netrago-hud-sidecam-img');
                        var sidePh = document.getElementById('netrago-hud-sidecam-placeholder');
                        var cam2Lbl = document.getElementById('netrago-hud-cam2-label');
                        if (isConn && data.latest_frame) {
                            self.latestSideCamFrame = data.latest_frame;
                        }
                        if (sideImg && sidePh) {
                            if (isConn && data.latest_frame) {
                                if (self._lastSideCamSrc !== data.latest_frame) {
                                    sideImg.src = data.latest_frame;
                                    self._lastSideCamSrc = data.latest_frame;
                                }
                                sideImg.style.display = 'block';
                                sidePh.style.display = 'none';
                                if (cam2Lbl) cam2Lbl.style.color = '#4ade80';
                            } else if (!isConn) {
                                sideImg.style.display = 'none';
                                sidePh.style.display = 'block';
                                sidePh.innerHTML = self.mobileSideCamWasPaired ? 'Cam 2<br>Disconnected' : 'Cam 2<br>Not Paired';
                                if (cam2Lbl) cam2Lbl.style.color = self.mobileSideCamWasPaired ? '#ef4444' : '#94a3b8';
                            }
                        }

                        // If phone was paired and disconnects during exam, trigger violation
                        if (self.proctoringStarted && self.mobileSideCamWasPaired && !isConn && data.age > 25) {
                            if (!self.sideCamLostLogged) {
                                self.sideCamLostLogged = true;
                                self.playAlertChime(true);
                                self.handleViolation('Mobile side-camera disconnected during exam.');
                                setTimeout(function() { self.sideCamLostLogged = false; }, 30000);
                            }
                        }
                    })
                    .catch(function() {})
                    .finally(function() {
                        self._isPollingSideCam = false;
                    });
            }, 1000);
        },

        blockKeyboardShortcuts: function() {
            var self = this;
            document.addEventListener('keydown', function(event) {
                if (!self.proctoringStarted) return;
                // Block F12
                if (event.keyCode === 123) {
                    event.preventDefault();
                    self.handleViolation('Developer tools shortcut (F12) detected.');
                }
                // Block Ctrl+Shift+I, Ctrl+Shift+J, Ctrl+Shift+C
                if (event.ctrlKey && event.shiftKey && (event.keyCode === 73 || event.keyCode === 74 || event.keyCode === 67)) {
                    event.preventDefault();
                    self.handleViolation('Developer tools shortcut detected.');
                }
                // Block Ctrl+P (Print)
                if (event.ctrlKey && event.keyCode === 80) {
                    event.preventDefault();
                    self.handleViolation('Printing shortcut detected.');
                }
            });
        },

        detectDevTools: function() {
            var self = this;
            setInterval(function() {
                if (!self.proctoringStarted) return;
                var threshold = 160;
                var widthDiff = window.outerWidth - window.innerWidth > threshold;
                var heightDiff = window.outerHeight - window.innerHeight > threshold;
                
                if (widthDiff || heightDiff) {
                    // Only log once per minute to avoid spamming if they keep it open
                    if (!self.devToolsLogged) {
                        self.devToolsLogged = true;
                        self.handleViolation('DevTools or Browser Console opened.');
                        setTimeout(() => { self.devToolsLogged = false; }, 60000);
                    }
                }
            }, 2000);
        },

        terminateMobileSideCam: function(reason) {
            if (!this.config || !this.config.mobile_status_url || this._mobileTerminated) return;
            this._mobileTerminated = true;
            var terminateUrl = this.config.mobile_status_url.replace('action=status', 'action=terminate') + '&reason=' + encodeURIComponent(reason || 'Exam ended');
            try {
                if (navigator.sendBeacon) {
                    navigator.sendBeacon(terminateUrl);
                } else {
                    fetch(terminateUrl, { method: 'POST', keepalive: true }).catch(function(){});
                }
            } catch (e) {}
        },

        bindSubmitListener: function() {
            var self = this;
            var frame = document.getElementById('netrago-quiz-frame');
            if (frame) {
                frame.addEventListener('load', function() {
                    try {
                        var frameUrl = frame.contentWindow ? frame.contentWindow.location.href : '';
                        // If quiz redirected to review.php or view.php, attempt is finished -> auto-logout Side-Cam
                        if (frameUrl.indexOf('review.php') !== -1 || (self.proctoringStarted && frameUrl.indexOf('mod/quiz/view.php') !== -1)) {
                            self.terminateMobileSideCam('exam_finished');
                            if (self.stream) self.stream.getTracks().forEach(function(t) { t.stop(); });
                            if (self.screenStream) self.screenStream.getTracks().forEach(function(t) { t.stop(); });
                            var hud = document.getElementById('netrago-proctor-hud');
                            if (hud) hud.style.display = 'none';
                            return;
                        }

                        var frameDoc = frame.contentDocument || frame.contentWindow.document;
                        var form = frameDoc.getElementById('responseform') || frameDoc.querySelector('form');
                        if (form) {
                            form.addEventListener('submit', function() {
                                window.isSubmitting = true;
                            });
                        }
                        self.applyIframeProtections(frameDoc);
                    } catch(e) {}
                });
            }

            window.addEventListener('beforeunload', function() {
                if (self.proctoringStarted) {
                    self.terminateMobileSideCam('exam_window_closed');
                }
            });
        },

        applyIframeProtections: function(frameDoc) {
            var self = this;
            if (!frameDoc || !frameDoc.body) return;
            
            if (self.config.disablecopypaste == 1) {
                frameDoc.addEventListener('contextmenu', e => e.preventDefault());
                frameDoc.addEventListener('copy', e => e.preventDefault());
                frameDoc.addEventListener('cut', e => e.preventDefault());
                frameDoc.addEventListener('paste', e => e.preventDefault());
                frameDoc.addEventListener('dragstart', e => e.preventDefault());
                frameDoc.addEventListener('selectstart', e => e.preventDefault());
                
                frameDoc.body.style.webkitUserSelect = 'none';
                frameDoc.body.style.mozUserSelect = 'none';
                frameDoc.body.style.msUserSelect = 'none';
                frameDoc.body.style.userSelect = 'none';
            }

            if (self.config.allow_devtools == 1) {
                frameDoc.addEventListener('keydown', function(event) {
                    if (!self.proctoringStarted) return;
                    if (event.keyCode === 123) {
                        event.preventDefault();
                        self.handleViolation('Developer tools shortcut (F12) detected inside quiz.');
                    }
                    if (event.ctrlKey && event.shiftKey && (event.keyCode === 73 || event.keyCode === 74 || event.keyCode === 67)) {
                        event.preventDefault();
                        self.handleViolation('Developer tools shortcut detected inside quiz.');
                    }
                    if (event.ctrlKey && event.keyCode === 80) {
                        event.preventDefault();
                        self.handleViolation('Printing shortcut detected inside quiz.');
                    }
                });
            }
            
            if (self.config.allow_focusloss == 1) {
                frameDoc.defaultView.addEventListener('blur', function() {
                    if (!self.proctoringStarted || window.isSubmitting) return;
                    setTimeout(function() {
                        if (!self.proctoringStarted || window.isSubmitting) return;
                        var hasModal = document.querySelector('.moodle-dialogue-base[aria-hidden="false"], .modal.show');
                        if (hasModal) return;
                        var fDocFocus = false;
                        try { fDocFocus = frameDoc && frameDoc.hasFocus && frameDoc.hasFocus(); } catch(e) {}
                        if (!document.hasFocus() && !fDocFocus && document.visibilityState === 'visible') {
                            self.handleViolation('Focus lost (clicked outside quiz).');
                        }
                    }, 900);
                });
            }
        },

        monitorVisibility: function() {
            var self = this;
            document.addEventListener('visibilitychange', function() {
                if (!self.proctoringStarted) return;
                if (document.hidden) {
                    self.handleViolation('Tab switching (quiz tab hidden).');
                }
            });
        },

        monitorFocusLoss: function() {
            var self = this;
            window.addEventListener('blur', function() {
                if (!self.proctoringStarted || window.isSubmitting) return;

                // Debounce to distinguish focus shift into child quiz iframe from true focus loss
                setTimeout(function() {
                    var frame = document.getElementById('netrago-quiz-frame');
                    var isFrameActive = false;
                    try {
                        if (frame && (document.activeElement === frame || (frame.contentDocument && frame.contentDocument.hasFocus()))) {
                            isFrameActive = true;
                        }
                    } catch(e) {}

                    if (isFrameActive || document.hasFocus()) {
                        return; // False alarm: focus moved into the quiz iframe
                    }

                    // Inside SEB, the entire desktop is locked; transient system alerts or selects are safe
                    if (self.isSEB) {
                        return;
                    }

                    // Ignore if a Moodle notification/alert modal is currently open
                    if (document.querySelector('.moodle-dialogue-base[aria-hidden="false"], .modal.show')) {
                        return;
                    }

                    self.playAlertChime(true);
                    self.handleViolation('Focus lost (clicked outside exam window).');
                    setTimeout(function() {
                        if (self.config.requirecamera == 1 && self.videoElement) {
                            self.takeSnapshot('focus_loss_snapshot');
                        }
                        if (self.config.requirescreencapture == 1 && self.screenVideoElement) {
                            self.takeScreenSnapshot('focus_loss_snapshot');
                        }
                    }, 800);
                }, 900);
            });

            // Cursor leaving browser viewport detection
            document.documentElement.addEventListener('mouseleave', function() {
                if (!self.proctoringStarted || window.isSubmitting) return;
                var hudPill = document.getElementById('netrago-hud-warning-pill');
                if (hudPill) {
                    hudPill.innerText = 'Cursor Outside Window';
                    hudPill.style.color = '#f59e0b';
                    hudPill.style.borderColor = '#f59e0b';
                }
            });

            document.documentElement.addEventListener('mouseenter', function() {
                if (!self.proctoringStarted) return;
                var hudPill = document.getElementById('netrago-hud-warning-pill');
                if (hudPill && hudPill.innerText === 'Cursor Outside Window') {
                    hudPill.innerText = 'Face Verified';
                    hudPill.style.color = '#22c55e';
                    hudPill.style.borderColor = '#22c55e';
                }
            });
        },

        disableCopyPaste: function() {
            document.addEventListener('contextmenu', event => event.preventDefault());
            document.addEventListener('copy', event => event.preventDefault());
            document.addEventListener('cut', event => event.preventDefault());
            document.addEventListener('paste', event => event.preventDefault());
            document.addEventListener('selectstart', event => event.preventDefault());

            $('body').css({
                '-webkit-user-select': 'none',
                '-moz-user-select': 'none',
                '-ms-user-select': 'none',
                'user-select': 'none'
            });
        },

        enforceFullscreen: function() {
            var self = this;
            
            // In Safe Exam Browser, kiosk fullscreen is already enforced at OS level
            if (self.isSEB) {
                return;
            }

            var createFSOVerlay = function() {
                if (!self.proctoringStarted) return;

                var curtain = document.getElementById('netrago-fullscreen-lockout');
                if (!curtain) {
                    curtain = document.createElement('div');
                    curtain.id = 'netrago-fullscreen-lockout';
                    curtain.style.cssText = 'position:fixed; inset:0; width:100vw; height:100vh; background:rgba(15, 23, 42, 0.96); z-index:2147483647; display:flex; flex-direction:column; align-items:center; justify-content:center; color:white; text-align:center; padding:24px; box-sizing:border-box; backdrop-filter:blur(10px); font-family:-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;';
                    curtain.innerHTML = 
                        '<div style="background:#1e293b; border:1px solid #334155; border-radius:16px; padding:36px; max-width:520px; width:100%; box-shadow:0 25px 50px -12px rgba(0, 0, 0, 0.5);">' +
                            '<div style="width:68px; height:68px; border-radius:50%; background:rgba(239, 68, 68, 0.15); display:inline-flex; align-items:center; justify-content:center; margin-bottom:18px; color:#ef4444; font-size:28px;">' +
                                '<i class="fa fa-expand"></i>' +
                            '</div>' +
                            '<h2 style="font-size:22px; font-weight:700; margin:0 0 10px 0; color:#f8fafc;">EXAM LOCKED: Fullscreen Mode Exited</h2>' +
                            '<p style="font-size:14px; color:#94a3b8; line-height:1.6; margin:0 0 20px 0;">' +
                                'You have exited fullscreen mode. Exiting fullscreen during this proctored examination is strictly prohibited and has been recorded as a violation.' +
                            '</p>' +
                            '<div style="background:rgba(239, 68, 68, 0.1); border:1px solid rgba(239, 68, 68, 0.3); border-radius:8px; padding:10px 14px; margin-bottom:24px; font-size:13px; color:#fca5a5; font-weight:600;">' +
                                '<i class="fa fa-exclamation-circle" style="margin-right:6px;"></i> Recorded Strikes: <span id="netrago-lockout-strikes">' + self.strikes + '</span>' + (self.config.maxstrikes > 0 ? (' / ' + self.config.maxstrikes) : '') +
                            '</div>' +
                            '<button id="netrago-btn-resume-fs" style="background:#2563eb; color:white; border:none; padding:14px 24px; font-size:15px; font-weight:600; border-radius:8px; cursor:pointer; width:100%; display:inline-flex; align-items:center; justify-content:center; gap:8px; box-shadow:0 4px 12px rgba(37, 99, 235, 0.4);">' +
                                '<i class="fa fa-expand"></i> Re-enter Fullscreen &amp; Resume Exam' +
                            '</button>' +
                        '</div>';
                    document.body.appendChild(curtain);

                    var resumeBtn = document.getElementById('netrago-btn-resume-fs');
                    if (resumeBtn) {
                        resumeBtn.onclick = function() {
                            self.requestFullscreenDirect();
                            removeFSOVerlay();
                        };
                    }
                } else {
                    curtain.style.display = 'flex';
                    var lockoutStrikes = document.getElementById('netrago-lockout-strikes');
                    if (lockoutStrikes) {
                        lockoutStrikes.innerText = self.strikes;
                    }
                }

                // Blur and disable pointer events on the quiz frame while locked out
                var frame = document.getElementById('netrago-quiz-frame');
                if (frame) {
                    frame.style.filter = 'blur(8px)';
                    frame.style.pointerEvents = 'none';
                }
            };

            var removeFSOVerlay = function() {
                var curtain = document.getElementById('netrago-fullscreen-lockout');
                if (curtain) {
                    curtain.style.display = 'none';
                }
                var frame = document.getElementById('netrago-quiz-frame');
                if (frame) {
                    frame.style.filter = 'none';
                    frame.style.pointerEvents = 'auto';
                    frame.focus();
                }
            };

            var checkFullscreen = function() {
                var isFS = document.fullscreenElement || document.mozFullScreenElement || document.webkitFullscreenElement || document.msFullscreenElement;
                if (!isFS) {
                    if (window.isSubmitting) return; // Allow exit during submit
                    if (self.proctoringStarted && self._wasFullscreen) {
                        self.playAlertChime(true);
                        self.handleViolation('Fullscreen exit detected.');
                        if (self.config.requirecamera == 1 && self.videoElement) {
                            self.takeSnapshot('fullscreen_exit_snapshot');
                        }
                        if (self.config.requirescreencapture == 1 && self.screenVideoElement) {
                            self.takeScreenSnapshot('fullscreen_exit_snapshot');
                        }
                        createFSOVerlay();
                    }
                } else {
                    self._wasFullscreen = true;
                    removeFSOVerlay();
                }
            };

            document.addEventListener('fullscreenchange', checkFullscreen);
            document.addEventListener('webkitfullscreenchange', checkFullscreen);
            document.addEventListener('mozfullscreenchange', checkFullscreen);
            document.addEventListener('MSFullscreenChange', checkFullscreen);
        },

        monitorTabSwitching: function() {
            var self = this;
            self._pendingTabSwitchWarning = null;
            document.addEventListener("visibilitychange", function() {
                if (!self.proctoringStarted) return;
                if (document.visibilityState === 'hidden') {
                    if (window.isSubmitting) return; // Allow exit during submit
                    var reason = 'Tab switching or application backgrounding detected.';
                    self._pendingTabSwitchWarning = reason;
                    self.playAlertChime(true);
                    self.handleViolation(reason);
                    
                    var hudPill = document.getElementById('netrago-hud-warning-pill');
                    if (hudPill) {
                        hudPill.innerText = 'Tab Switch Detected';
                        hudPill.style.color = '#ef4444';
                        hudPill.style.borderColor = '#ef4444';
                    }

                    // Delay screenshot by 1s to allow video stream to catch up to the new tab
                    setTimeout(function() {
                        if (self.config.requirecamera == 1 && self.videoElement) {
                            self.takeSnapshot('tab_switch_snapshot');
                        }
                        if (self.config.requirescreencapture == 1 && self.screenVideoElement) {
                            self.takeScreenSnapshot('tab_switch_snapshot');
                        }
                    }, 1000);
                } else if (document.visibilityState === 'visible') {
                    if (self._pendingTabSwitchWarning) {
                        var pendingReason = self._pendingTabSwitchWarning;
                        self._pendingTabSwitchWarning = null;
                        self.playAlertChime(true);
                        self.showViolationWarning(pendingReason, self.strikes, self.config.maxstrikes);
                    }
                }
            });
        },

        monitorMultipleDisplays: function() {
            var self = this;
            if (self.isSEB) return; // In SEB, multiple displays are prohibited by SEB kiosk natively

            var showMultiDisplayCurtain = function() {
                var curtain = document.getElementById('netrago-multidisplay-lockout');
                if (!curtain) {
                    curtain = document.createElement('div');
                    curtain.id = 'netrago-multidisplay-lockout';
                    curtain.style.cssText = 'position:fixed; inset:0; width:100vw; height:100vh; background:rgba(15, 23, 42, 0.96); z-index:2147483647; display:flex; flex-direction:column; align-items:center; justify-content:center; color:white; text-align:center; padding:24px; box-sizing:border-box; backdrop-filter:blur(10px); font-family:-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;';
                    curtain.innerHTML = 
                        '<div style="background:#1e293b; border:1px solid #ef4444; border-radius:16px; padding:36px; max-width:520px; width:100%; box-shadow:0 25px 50px -12px rgba(0, 0, 0, 0.5);">' +
                            '<div style="width:68px; height:68px; border-radius:50%; background:rgba(239, 68, 68, 0.15); display:inline-flex; align-items:center; justify-content:center; margin-bottom:18px; color:#ef4444; font-size:28px;">' +
                                '<i class="fa fa-desktop"></i>' +
                            '</div>' +
                            '<h2 style="font-size:22px; font-weight:700; margin:0 0 10px 0; color:#f8fafc;">EXAM LOCKED: External Monitor Detected</h2>' +
                            '<p style="font-size:14px; color:#94a3b8; line-height:1.6; margin:0 0 20px 0;">' +
                                'Dual-monitor or extended display setups are strictly prohibited during this proctored examination. Please disconnect all external monitors (HDMI / Type-C / AirPlay) to automatically resume.' +
                            '</p>' +
                            '<div style="background:rgba(239, 68, 68, 0.1); border:1px solid rgba(239, 68, 68, 0.3); border-radius:8px; padding:10px 14px; font-size:13px; color:#fca5a5; font-weight:600;">' +
                                '<i class="fa fa-spinner fa-spin" style="margin-right:6px;"></i> Waiting for external display disconnection...' +
                            '</div>' +
                        '</div>';
                    document.body.appendChild(curtain);
                } else {
                    curtain.style.display = 'flex';
                }

                var frame = document.getElementById('netrago-quiz-frame');
                if (frame) {
                    frame.style.filter = 'blur(8px)';
                    frame.style.pointerEvents = 'none';
                }
            };

            var hideMultiDisplayCurtain = function() {
                var curtain = document.getElementById('netrago-multidisplay-lockout');
                if (curtain && curtain.style.display !== 'none') {
                    curtain.style.display = 'none';
                    var fsCurtain = document.getElementById('netrago-fullscreen-lockout');
                    var isFsLocked = fsCurtain && fsCurtain.style.display !== 'none';
                    if (!isFsLocked) {
                        var frame = document.getElementById('netrago-quiz-frame');
                        if (frame) {
                            frame.style.filter = 'none';
                            frame.style.pointerEvents = 'auto';
                            frame.focus();
                        }
                    }
                }
            };

            setInterval(function() {
                if (!self.proctoringStarted || window.isSubmitting) return;
                if (window.screen && window.screen.isExtended) {
                    showMultiDisplayCurtain();
                    if (!self.multipleDisplayLogged) {
                        self.multipleDisplayLogged = true;
                        self.playAlertChime(true);
                        self.handleViolation('Multiple displays connected during exam. Please unplug external monitors.');
                        setTimeout(function() { self.multipleDisplayLogged = false; }, 60000);
                    }
                } else {
                    hideMultiDisplayCurtain();
                }
            }, 3000);
        },

        monitorRemoteDesktop: function() {
            var self = this;
            if (self.isSEB) return;

            var remoteKeywords = [
                'teamviewer', 'anydesk', 'ultraviewer', 'rustdesk',
                'parsec', 'splashtop', 'chrome remote', 'nomachine',
                'vb-audio', 'voicemeeter', 'rdp', 'virtual audio'
            ];

            // Sensor A: Scan audio/video devices for virtual remote-desktop drivers
            var checkVirtualDevices = function() {
                if (!self.proctoringStarted || window.isSubmitting) return;
                if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;

                navigator.mediaDevices.enumerateDevices().then(function(devices) {
                    for (var i = 0; i < devices.length; i++) {
                        var label = (devices[i].label || '').toLowerCase();
                        if (!label) continue;
                        for (var k = 0; k < remoteKeywords.length; k++) {
                            if (label.indexOf(remoteKeywords[k]) !== -1) {
                                if (!self.remoteDriverLogged) {
                                    self.remoteDriverLogged = true;
                                    self.playAlertChime(true);
                                    self.handleViolation('Remote desktop virtual driver detected (' + devices[i].label + ').');
                                    setTimeout(function() { self.remoteDriverLogged = false; }, 60000);
                                }
                                return;
                            }
                        }
                    }
                }).catch(function() {});
            };

            setInterval(checkVirtualDevices, 15000);

            // Sensor B: Mouse Teleport / Remote Cursor Jump Anomaly Detection
            var lastX = null;
            var lastY = null;
            var lastTime = 0;
            var lastEnterTime = 0;
            var teleportStreak = 0;
            var lastTeleportTime = 0;

            document.documentElement.addEventListener('mouseenter', function() {
                lastEnterTime = Date.now();
                lastX = null;
                lastY = null;
            });

            document.addEventListener('mousemove', function(e) {
                if (!self.proctoringStarted || window.isSubmitting) return;
                var now = Date.now();
                if (now - lastEnterTime < 250) {
                    lastX = e.clientX;
                    lastY = e.clientY;
                    lastTime = now;
                    return;
                }

                if (lastX !== null && lastY !== null) {
                    var dt = now - lastTime;
                    var dist = Math.hypot(e.clientX - lastX, e.clientY - lastY);

                    // Instant jump > 450px in < 30ms without leaving window indicates synthetic/remote cursor
                    if (dt > 0 && dt < 30 && dist > 450) {
                        if (now - lastTeleportTime < 30000) {
                            teleportStreak++;
                        } else {
                            teleportStreak = 1;
                        }
                        lastTeleportTime = now;

                        if (teleportStreak >= 3 && !self.remoteCursorLogged) {
                            self.remoteCursorLogged = true;
                            self.playAlertChime(true);
                            self.handleViolation('Remote cursor anomaly detected (synthetic mouse teleportation).');
                            teleportStreak = 0;
                            setTimeout(function() { self.remoteCursorLogged = false; }, 45000);
                        }
                    }
                }

                lastX = e.clientX;
                lastY = e.clientY;
                lastTime = now;
            });
        },

        monitorAudio: function() {
            if (!this.stream) return;
            var audioTracks = this.stream.getAudioTracks();
            if (audioTracks.length === 0) return;

            try {
                var audioContext = new (window.AudioContext || window.webkitAudioContext)();
                var analyser = audioContext.createAnalyser();
                var microphone = audioContext.createMediaStreamSource(this.stream);
                microphone.connect(analyser);
                
                analyser.smoothingTimeConstant = 0.8;
                analyser.fftSize = 256;
                
                var dataArray = new Uint8Array(analyser.frequencyBinCount);
                var self = this;
                var noiseFrames = 0;
                
                setInterval(function() {
                    if (!self.proctoringStarted) return;
                    analyser.getByteFrequencyData(dataArray);
                    var sum = 0;
                    for (var i = 0; i < dataArray.length; i++) {
                        sum += dataArray[i];
                    }
                    var average = sum / dataArray.length;
                    
                    // Update HUD VU-meter bar
                    var vuBar = document.getElementById('netrago-hud-vu-bar');
                    if (vuBar) {
                        var pct = Math.min(100, Math.round((average / 60) * 100));
                        vuBar.style.width = Math.max(10, pct) + '%';
                        vuBar.style.background = average > 40 ? '#ef4444' : '#22c55e';
                    }

                    // Decibel threshold heuristic (average > 40 is fairly loud talking/noise)
                    if (average > 40) {
                        noiseFrames++;
                    } else {
                        noiseFrames = 0;
                    }
                    
                    // 10 seconds of sustained noise (since setInterval runs every 1 sec, 10 frames = 10s)
                    if (noiseFrames >= 10) {
                        if (!self.audioViolationLogged) {
                            self.audioViolationLogged = true;
                            self.handleViolation('Suspicious Audio: Sustained speaking or loud noise detected.');
                            setTimeout(() => { self.audioViolationLogged = false; }, 30000);
                        }
                        noiseFrames = 0;
                    }
                }, 1000);
            } catch (e) {
                console.error("AudioContext not supported or failed to initialize", e);
            }
        },

        startRealtimeFaceTracker: function() {
            var self = this;
            if (self._trackerRunning) return;
            self._trackerRunning = true;

            // Tracking state for smooth 60FPS LERP rendering & temporal confidence buffering
            self._trackState = {
                targetBox: null,
                smoothBox: null,
                landmarks: null,
                boxColor: '#22c55e',
                boxLabel: 'TRACKING',
                yawDeg: 0,
                pitchRatio: 1.0,
                matchPct: self.baselineDescriptor ? 99 : null,
                noFaceStreak: 0,
                multiFaceStreak: 0,
                gazeAwayStreak: 0,
                mismatchStreak: 0,
                lastBioCheck: 0,
                lastCanvasW: 240,
                lastCanvasH: 180
            };

            var offCanvas = document.createElement('canvas');
            offCanvas.width = 320;
            offCanvas.height = 240;
            var offCtx = offCanvas.getContext('2d', { willReadFrequently: true });
            self._trackState.lastCanvasW = 320;
            self._trackState.lastCanvasH = 240;

            var setHudStatus = function(state, text, pillColor, dotColor) {
                var hudPill = document.getElementById('netrago-hud-warning-pill');
                var hudDot = document.getElementById('netrago-hud-dot');
                var hudTitle = document.getElementById('netrago-hud-title');
                if (hudPill) {
                    hudPill.innerText = text;
                    hudPill.style.color = pillColor;
                    hudPill.style.borderColor = pillColor;
                }
                if (hudDot) {
                    hudDot.style.background = dotColor;
                    hudDot.style.boxShadow = '0 0 8px ' + dotColor;
                }
                if (hudTitle) {
                    hudTitle.innerText = state;
                }
            };

            // 60 FPS Smooth Canvas Renderer (LERP box + 68-point facial mesh + telemetry)
            var renderHudLoop = function() {
                if (!self._trackerRunning) return;
                var hudCanvas = document.getElementById('netrago-hud-canvas');
                var st = self._trackState;

                if (hudCanvas && self.proctoringStarted) {
                    var ctx = hudCanvas.getContext('2d');
                    ctx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);

                    var scaleX = hudCanvas.width / st.lastCanvasW;
                    var scaleY = hudCanvas.height / st.lastCanvasH;

                    if (st.targetBox) {
                        if (!st.smoothBox) {
                            st.smoothBox = {
                                x: st.targetBox.x,
                                y: st.targetBox.y,
                                width: st.targetBox.width,
                                height: st.targetBox.height
                            };
                        } else {
                            // Smooth exponential interpolation (LERP)
                            var alpha = 0.42;
                            st.smoothBox.x += (st.targetBox.x - st.smoothBox.x) * alpha;
                            st.smoothBox.y += (st.targetBox.y - st.smoothBox.y) * alpha;
                            st.smoothBox.width += (st.targetBox.width - st.smoothBox.width) * alpha;
                            st.smoothBox.height += (st.targetBox.height - st.smoothBox.height) * alpha;
                        }

                        var b = st.smoothBox;
                        // Mirror X coordinate to match scaleX(-1) CSS video
                        var x = (st.lastCanvasW - (b.x + b.width)) * scaleX;
                        var y = b.y * scaleY;
                        var w = b.width * scaleX;
                        var h = b.height * scaleY;

                        // Draw subtle full box
                        ctx.strokeStyle = st.boxColor;
                        ctx.lineWidth = 1.2;
                        ctx.globalAlpha = 0.35;
                        ctx.strokeRect(x, y, w, h);
                        ctx.globalAlpha = 1.0;

                        // Draw precision FaceID-style corner brackets
                        var cornerLen = Math.max(8, Math.min(w, h) * 0.22);
                        ctx.strokeStyle = st.boxColor;
                        ctx.lineWidth = 2.5;
                        ctx.beginPath();
                        // Top-left
                        ctx.moveTo(x, y + cornerLen); ctx.lineTo(x, y); ctx.lineTo(x + cornerLen, y);
                        // Top-right
                        ctx.moveTo(x + w - cornerLen, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + cornerLen);
                        // Bottom-right
                        ctx.moveTo(x + w, y + h - cornerLen); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - cornerLen, y + h);
                        // Bottom-left
                        ctx.moveTo(x + cornerLen, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - cornerLen);
                        ctx.stroke();

                        // Label above box
                        if (st.boxLabel) {
                            ctx.fillStyle = st.boxColor;
                            ctx.font = 'bold 9px monospace';
                            ctx.fillText(st.boxLabel, x + 2, y > 14 ? y - 4 : y + 11);
                        }

                        // Draw 68-point facial landmark mesh & nose gaze vector
                        if (st.landmarks && st.landmarks.positions) {
                            var pts = st.landmarks.positions;
                            ctx.fillStyle = st.boxColor;
                            ctx.globalAlpha = 0.75;
                            for (var p = 0; p < pts.length; p++) {
                                // Key points: jawline (0-16), eyes (36-47), nose (27-35)
                                if (p <= 16 || (p >= 27 && p <= 47)) {
                                    var px = (st.lastCanvasW - pts[p].x) * scaleX;
                                    var py = pts[p].y * scaleY;
                                    ctx.beginPath();
                                    ctx.arc(px, py, (p >= 36 && p <= 47) ? 1.4 : 1.1, 0, 2 * Math.PI);
                                    ctx.fill();
                                }
                            }
                            // Nose gaze direction vector
                            if (pts[27] && pts[30]) {
                                var nx1 = (st.lastCanvasW - pts[27].x) * scaleX;
                                var ny1 = pts[27].y * scaleY;
                                var nx2 = (st.lastCanvasW - pts[30].x) * scaleX;
                                var ny2 = pts[30].y * scaleY;
                                ctx.strokeStyle = '#38bdf8';
                                ctx.lineWidth = 1.5;
                                ctx.beginPath();
                                ctx.moveTo(nx1, ny1);
                                ctx.lineTo(nx2 + (nx2 - nx1) * 0.6, ny2 + (ny2 - ny1) * 0.6);
                                ctx.stroke();
                            }
                            ctx.globalAlpha = 1.0;
                        }
                    } else {
                        st.smoothBox = null;
                    }

                    // Draw prohibited object detection bounding box if active
                    if (st.objectBox && Date.now() < st.objectBox.expires) {
                        var ob = st.objectBox.bbox;
                        var oscX = hudCanvas.width / 320;
                        var oscY = hudCanvas.height / 240;
                        var bx = (320 - (ob[0] + ob[2])) * oscX;
                        var by = ob[1] * oscY;
                        var bw = ob[2] * oscX;
                        var bh = ob[3] * oscY;
                        ctx.strokeStyle = '#ef4444';
                        ctx.lineWidth = 2.5;
                        ctx.strokeRect(bx, by, bw, bh);
                        ctx.fillStyle = '#ef4444';
                        ctx.font = 'bold 9px monospace';
                        ctx.fillText(st.objectBox.label, bx + 4, by > 14 ? by - 4 : by + 12);
                    }

                    // Top-left Telemetry Overlay
                    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
                    ctx.fillRect(4, 4, 118, 14);
                    ctx.fillStyle = '#e2e8f0';
                    ctx.font = 'bold 8.5px monospace';
                    var idText = st.matchPct !== null ? (' | ID:' + st.matchPct + '%') : '';
                    ctx.fillText('YAW:' + (st.yawDeg >= 0 ? '+' : '') + st.yawDeg + '°' + idText, 8, 13.5);
                }
            };
            setInterval(renderHudLoop, 120);

            // Lightweight AI Inference Tick (every 1200ms so main UI thread stays silky smooth)
            var trackTick = async function() {
                if (!self._trackerRunning) return;

                // Prefer visible HUD video so browser compositor is guaranteed to decode live frames
                var srcVideo = document.getElementById('netrago-hud-video');
                if (!srcVideo || srcVideo.readyState < 2 || srcVideo.videoWidth === 0) {
                    srcVideo = self.videoElement;
                }

                if (!self.proctoringStarted || !srcVideo || !self.stream || !self.modelsLoaded || srcVideo.readyState < 2 || srcVideo.videoWidth === 0) {
                    setTimeout(trackTick, 600);
                    return;
                }

                try {
                    offCtx.drawImage(srcVideo, 0, 0, offCanvas.width, offCanvas.height);
                    var options = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35 });
                    var now = Date.now();
                    var st = self._trackState;
                    var doBioCheck = (self.baselineDescriptor && (now - st.lastBioCheck > 6000));

                    var detections;
                    if (doBioCheck) {
                        detections = await faceapi.detectAllFaces(offCanvas, options).withFaceLandmarks().withFaceDescriptors();
                        st.lastBioCheck = now;
                    } else {
                        detections = await faceapi.detectAllFaces(offCanvas, options).withFaceLandmarks();
                    }

                    if (detections.length === 0) {
                        st.targetBox = null;
                        st.landmarks = null;
                        st.noFaceStreak++;
                        st.multiFaceStreak = 0;
                        st.gazeAwayStreak = 0;

                        var isLowLight = false;
                        try {
                            var lumaData = offCtx.getImageData(0, 0, offCanvas.width, offCanvas.height).data;
                            var lumaSum = 0;
                            var lumaCount = 0;
                            for (var li = 0; li < lumaData.length; li += 32) {
                                lumaSum += (0.299 * lumaData[li] + 0.587 * lumaData[li + 1] + 0.114 * lumaData[li + 2]);
                                lumaCount++;
                            }
                            if ((lumaSum / Math.max(1, lumaCount)) < 42) {
                                isLowLight = true;
                            }
                        } catch (le) {}

                        if (st.noFaceStreak >= 5) {
                            setHudStatus('ALERT: NO FACE', isLowLight ? 'Low Lighting — Turn on Light' : 'No Face Detected', '#ef4444', '#ef4444');
                            self.playAlertChime(true);
                            self.handleViolation(isLowLight ? 'Face not found in camera frame (low lighting).' : 'Face not found in camera frame.');
                            st.noFaceStreak = 2; // Keep alert active without instant double-spam
                        } else if (st.noFaceStreak >= 2) {
                            setHudStatus('WARNING: ABSENT', isLowLight ? 'Low Lighting — Add Light' : 'Position Face in Frame', '#f59e0b', '#f59e0b');
                        }
                    } else if (detections.length > 1) {
                        st.targetBox = detections[0].detection.box;
                        st.landmarks = detections[0].landmarks;
                        st.boxColor = '#ef4444';
                        st.boxLabel = 'MULTI-FACE (' + detections.length + ')';
                        st.multiFaceStreak++;
                        st.noFaceStreak = 0;

                        if (st.multiFaceStreak >= 2) {
                            setHudStatus('ALERT: MULTI FACE', 'Multiple Faces Detected', '#ef4444', '#ef4444');
                            self.playAlertChime(true);
                            self.handleViolation('Multiple faces detected in camera frame.');
                            st.multiFaceStreak = 0;
                        }
                    } else {
                        // Exactly 1 face locked!
                        var face = detections[0];
                        st.targetBox = face.detection.box;
                        st.landmarks = face.landmarks;
                        st.noFaceStreak = 0;
                        st.multiFaceStreak = 0;

                        // 1. Biometric KYC Descriptor Verification (every 6s)
                        if (doBioCheck && face.descriptor && self.baselineDescriptor) {
                            var dist = faceapi.euclideanDistance(face.descriptor, self.baselineDescriptor);
                            st.matchPct = Math.round(Math.max(0, Math.min(99, (1 - dist / 0.85) * 100)));
                            if (dist > 0.60) {
                                st.mismatchStreak++;
                                if (st.mismatchStreak >= 2) {
                                    st.boxColor = '#ef4444';
                                    st.boxLabel = 'ID MISMATCH';
                                    setHudStatus('ALERT: MISMATCH', 'Unrecognized Face', '#ef4444', '#ef4444');
                                    self.playAlertChime(true);
                                    self.handleViolation('Unrecognized face detected. Does not match KYC identity.');
                                    st.mismatchStreak = 0;
                                    setTimeout(trackTick, 150);
                                    return;
                                }
                            } else {
                                st.mismatchStreak = 0;
                            }
                        }

                        // 2. Precision 68-Landmark Head Pose & Gaze Heuristics
                        var lm = face.landmarks;
                        var gazeWarning = null;
                        if (lm) {
                            var jaw = lm.getJawOutline();
                            var nose = lm.getNose();
                            var leftEye = lm.getLeftEye();
                            var rightEye = lm.getRightEye();

                            var noseTip = nose[3];
                            var jawLeft = jaw[0];
                            var jawRight = jaw[16];
                            var jawBottom = jaw[8];

                            // Yaw (degrees estimation)
                            var distLeft = Math.hypot(noseTip.x - jawLeft.x, noseTip.y - jawLeft.y);
                            var distRight = Math.hypot(noseTip.x - jawRight.x, noseTip.y - jawRight.y);
                            st.yawDeg = Math.round(((distLeft - distRight) / (distLeft + distRight + 0.001)) * 90);

                            // Pitch (eye-line to nose vs nose to chin)
                            var eyeMidY = ((leftEye[0].y + leftEye[3].y) / 2 + (rightEye[0].y + rightEye[3].y) / 2) / 2;
                            var distEyeToNose = Math.max(1, noseTip.y - eyeMidY);
                            var distNoseToChin = Math.max(1, jawBottom.y - noseTip.y);
                            st.pitchRatio = distNoseToChin / distEyeToNose;

                            if (Math.abs(st.yawDeg) > 36) {
                                gazeWarning = 'Looking Away (Yaw ' + st.yawDeg + '°)';
                            } else if (st.pitchRatio < 0.72) {
                                gazeWarning = 'Looking Down (Phone Alert)';
                            }
                        }

                        if (gazeWarning) {
                            st.gazeAwayStreak++;
                            st.boxColor = '#f59e0b';
                            st.boxLabel = 'GAZE WARNING';
                            if (st.gazeAwayStreak >= 3) {
                                setHudStatus('WARNING: GAZE', gazeWarning, '#ef4444', '#ef4444');
                                self.playAlertChime(false);
                                var violationMsg = gazeWarning.indexOf('Down') !== -1
                                    ? 'Suspicious Gaze: Looking down (possibly at a phone).'
                                    : 'Suspicious Gaze: Looking far to the side.';
                                self.handleViolation(violationMsg);
                                st.gazeAwayStreak = 1;
                            } else {
                                setHudStatus('WARNING: GAZE', 'Look at Screen', '#f59e0b', '#f59e0b');
                            }
                        } else {
                            st.gazeAwayStreak = 0;
                            st.boxColor = '#22c55e';
                            st.boxLabel = 'FACE LOCKED';
                            setHudStatus('AI PROCTOR ACTIVE', 'Face Verified', '#22c55e', '#22c55e');
                        }
                    }
                } catch (err) {
                    // Graceful recovery on transient video frame error
                }

                setTimeout(trackTick, 1200);
            };

            setTimeout(trackTick, 500);
        },

        getViolationCategory: function(reason) {
            if (!reason) return 'other';
            if (reason.indexOf('Tab switching') !== -1 || reason.indexOf('quiz tab') !== -1) return 'tab_switch';
            if (reason.indexOf('Focus lost') !== -1) return 'focus_loss';
            if (reason.indexOf('Looking down') !== -1) return 'gaze_down';
            if (reason.indexOf('Looking far') !== -1) return 'gaze_side';
            if (reason.indexOf('Audio') !== -1) return 'audio_noise';
            if (reason.indexOf('Multiple displays') !== -1) return 'multi_display';
            if (reason.indexOf('DevTools') !== -1 || reason.indexOf('Developer tools') !== -1 || reason.indexOf('Printing shortcut') !== -1) return 'devtools';
            if (reason.indexOf('Face not found') !== -1) return 'face_not_found';
            if (reason.indexOf('Unrecognized face') !== -1) return 'unrecognized_face';
            if (reason.indexOf('Multiple faces') !== -1) return 'multiple_faces';
            if (reason.indexOf('Prohibited object') !== -1) return 'prohibited_object';
            if (reason.indexOf('side-camera') !== -1) return 'side_cam_disconnected';
            if (reason.indexOf('Remote desktop') !== -1) return 'remote_driver';
            if (reason.indexOf('Remote cursor') !== -1) return 'remote_cursor';
            return 'other';
        },

        getViolationGuidance: function(reason) {
            if (!reason) return 'Please follow all exam proctoring rules.';
            if (reason.indexOf('Tab switching') !== -1 || reason.indexOf('quiz tab') !== -1 || reason.indexOf('Focus lost') !== -1) {
                return 'Please stay on the exam tab and do not switch windows or applications.';
            }
            if (reason.indexOf('Multiple displays') !== -1) {
                return 'Please disconnect extra displays and keep the exam on a single screen.';
            }
            if (reason.indexOf('DevTools') !== -1 || reason.indexOf('Developer tools') !== -1 || reason.indexOf('Printing shortcut') !== -1) {
                return 'Developer tools, printing, and restricted shortcuts are not allowed during the exam.';
            }
            if (reason.indexOf('side-camera') !== -1) {
                return 'Please reconnect your mobile side-camera immediately.';
            }
            if (reason.indexOf('Audio') !== -1) {
                return 'Please maintain a quiet environment during the exam.';
            }
            return 'Please keep your face centered and look at the camera immediately.';
        },

        showViolationWarning: function(reason, strikeCount, maxStrikes) {
            var self = this;
            var toast = document.getElementById('netrago-warning-toast');
            if (!toast) {
                toast = document.createElement('div');
                toast.id = 'netrago-warning-toast';
                toast.style.cssText = 'position:fixed;top:24px;left:50%;transform:translateX(-50%);z-index:2147483645;min-width:340px;max-width:560px;width:90%;background:rgba(15,23,42,0.97);color:#f8fafc;border:2px solid #ef4444;border-radius:14px;padding:16px 20px;box-shadow:0 20px 50px rgba(239,68,68,0.35),0 8px 24px rgba(0,0,0,0.6);font-family:system-ui,-apple-system,sans-serif;backdrop-filter:blur(10px);';
                document.body.appendChild(toast);
            }

            var escapeHtml = function(str) {
                return String(str || '')
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;');
            };

            var badgeText = (maxStrikes > 0)
                ? ('Strike ' + (strikeCount || 0) + ' / ' + maxStrikes)
                : ('Logged (Monitoring Alert #' + (strikeCount || 1) + ')');
            var guidance = this.getViolationGuidance(reason);

            toast.innerHTML = ''
                + '<div style="display:flex;align-items:flex-start;gap:14px;">'
                + '  <div style="width:38px;height:38px;border-radius:10px;background:rgba(239,68,68,0.18);border:1px solid rgba(239,68,68,0.45);display:flex;align-items:center;justify-content:center;flex-shrink:0;color:#f87171;font-size:18px;font-weight:800;">!</div>'
                + '  <div style="flex:1;min-width:0;">'
                + '    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">'
                + '      <span style="font-size:13px;font-weight:800;letter-spacing:0.6px;color:#fca5a5;text-transform:uppercase;">NetraGo Proctoring Warning</span>'
                + '      <span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:rgba(239,68,68,0.22);color:#fecaca;border:1px solid rgba(239,68,68,0.4);">' + escapeHtml(badgeText) + '</span>'
                + '    </div>'
                + '    <div style="font-size:14px;font-weight:600;color:#ffffff;line-height:1.4;margin-bottom:4px;">' + escapeHtml(reason) + '</div>'
                + '    <div style="font-size:12px;color:#cbd5e1;line-height:1.4;margin-bottom:12px;">' + escapeHtml(guidance) + '</div>'
                + '    <div style="display:flex;justify-content:flex-end;">'
                + '      <button type="button" id="netrago-warning-dismiss-btn" style="background:#ef4444;color:#ffffff;border:none;border-radius:8px;padding:6px 14px;font-size:12px;font-weight:700;cursor:pointer;">I Understand</button>'
                + '    </div>'
                + '  </div>'
                + '</div>';

            toast.style.display = 'block';

            var dismissBtn = document.getElementById('netrago-warning-dismiss-btn');
            if (dismissBtn) {
                dismissBtn.onclick = function() {
                    toast.style.display = 'none';
                };
            }

            if (self._warningToastTimer) {
                clearTimeout(self._warningToastTimer);
            }
            self._warningToastTimer = setTimeout(function() {
                if (toast) {
                    toast.style.display = 'none';
                }
            }, 15000);

            var hud = document.getElementById('netrago-floating-hud');
            if (hud) {
                hud.style.borderColor = '#ef4444';
                setTimeout(function() {
                    if (hud) {
                        hud.style.borderColor = 'rgba(255,255,255,0.18)';
                    }
                }, 4000);
            }
        },

        handleViolation: function(reason) {
            var self = this;
            var category = this.getViolationCategory(reason);
            this.lastViolationByType = this.lastViolationByType || {};

            var now = Date.now();
            if (this.lastViolationByType[category] && (now - this.lastViolationByType[category] < 12000)) {
                // Still show visual warning even if strike/DB logging for this same category is debounced
                this.showViolationWarning(reason, this.strikes, this.config.maxstrikes);
                return;
            }
            this.lastViolationByType[category] = now;
            this.lastViolationTime = now;
            
            this.strikes++;

            // Update HUD & Lockout strike badges
            var strikesBadge = document.getElementById('netrago-hud-strikes-badge');
            if (strikesBadge) {
                strikesBadge.innerText = 'Strikes: ' + this.strikes + (this.config.maxstrikes > 0 ? ('/' + this.config.maxstrikes) : '');
                strikesBadge.style.background = 'rgba(239, 68, 68, 0.4)';
                strikesBadge.style.color = '#fff';
            }
            var lockoutStrikes = document.getElementById('netrago-lockout-strikes');
            if (lockoutStrikes) {
                lockoutStrikes.innerText = this.strikes;
            }
            
            var reasonCode = (category === 'other' ? 'violation_' : (category + '_violation_')) + this.strikes;
            if (category === 'side_cam_disconnected' || category === 'remote_cursor_anomaly') {
                reasonCode = category + '_' + this.strikes;
            }
            
            this.takeSnapshot(reasonCode);
            this.takeScreenSnapshot('screen_' + reasonCode);
            if (this.latestSideCamFrame) {
                this.logEvent('sidecam_' + reasonCode, this.latestSideCamFrame);
            }
            
            if (this.config.maxstrikes > 0 && this.strikes >= this.config.maxstrikes) {
                // INSTANTLY BLOCK UI to prevent any further interaction
                var blocker = document.createElement('div');
                blocker.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(0,0,0,0.95);z-index:999999999;color:red;display:flex;align-items:center;justify-content:center;font-size:2rem;text-align:center;font-weight:bold;flex-direction:column;';
                blocker.innerHTML = '<div><i class="fa fa-ban fa-3x mb-3"></i><br>FINAL WARNING EXCEEDED<br><span style="font-size:1.2rem;color:white;">' + reason + '</span><br><br><span style="font-size:1rem;color:#ccc;">Your attempt has been forcefully terminated.</span></div>';
                document.body.appendChild(blocker);
                
                // Kill all media streams & auto-logout Side-Cam before redirect
                self.terminateMobileSideCam('max_strikes_exceeded');
                if (self.stream) {
                    self.stream.getTracks().forEach(track => track.stop());
                }
                if (self.screenStream) {
                    self.screenStream.getTracks().forEach(track => track.stop());
                }

                var frame = document.getElementById('netrago-quiz-frame');
                var form = null;
                var frameDoc = null;
                try {
                    if (frame && frame.contentDocument) {
                        frameDoc = frame.contentDocument;
                        form = frameDoc.getElementById('responseform');
                    }
                } catch(e) {}

                if (form && frameDoc) {
                    var finishBtn = frameDoc.querySelector('input[name="finishattempt"], button[name="finishattempt"]');
                    window.onbeforeunload = null;
                    if (frame.contentWindow && frame.contentWindow.M && frame.contentWindow.M.core_formchangechecker) {
                        frame.contentWindow.M.core_formchangechecker.reset_form_dirty_state();
                    }
                    if (frame.contentWindow) {
                        frame.contentWindow.isSubmitting = true;
                    }
                    
                    sessionStorage.setItem('netrago_violation_termination', '1');
                    
                    var input1 = frameDoc.createElement('input');
                    input1.type = 'hidden';
                    input1.name = 'finishattempt';
                    input1.value = '1';
                    form.appendChild(input1);
                    
                    var input2 = frameDoc.createElement('input');
                    input2.type = 'hidden';
                    input2.name = 'timeup';
                    input2.value = '1';
                    form.appendChild(input2);
                    
                    form.submit();
                } else {
                    window.onbeforeunload = null;
                }
            } else {
                this.showViolationWarning(reason, this.strikes, this.config.maxstrikes);
                var guidanceText = this.getViolationGuidance(reason);
                var warningText = 'WARNING: ' + reason + '<br>' + guidanceText;
                if (this.config.maxstrikes > 0) {
                    warningText = 'WARNING ' + this.strikes + '/' + this.config.maxstrikes + ': ' + reason + '<br>' + guidanceText;
                }
                notification.alert('NetraGo Warning', warningText, 'I Understand');
            }
        },

        encodeSnapshot: function(canvas, quality) {
            try {
                var webp = canvas.toDataURL('image/webp', quality);
                if (webp && webp.indexOf('data:image/webp') === 0) {
                    return webp;
                }
            } catch (e) {}
            return canvas.toDataURL('image/jpeg', quality);
        },

        takeSnapshot: async function(eventType) {
            var srcVideo = document.getElementById('netrago-hud-video');
            if (!srcVideo || srcVideo.readyState < 2 || srcVideo.videoWidth === 0) {
                srcVideo = this.videoElement;
            }
            if (!srcVideo || !this.stream || srcVideo.readyState < 2 || srcVideo.videoWidth === 0) return;
            
            if (!this.canvasElement) {
                this.canvasElement = document.createElement('canvas');
                this.canvasElement.width = 320;
                this.canvasElement.height = 240;
                this.canvasElement.style.display = 'none';
                document.body.appendChild(this.canvasElement);
            }

            var ctx = this.canvasElement.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(srcVideo, 0, 0, this.canvasElement.width, this.canvasElement.height);
            
            var dataUrl = this.encodeSnapshot(this.canvasElement, 0.45);
            
            // Perform instant AI check on this spontaneous snapshot
            if (this.modelsLoaded && this.baselineDescriptor) {
                try {
                    var snapOpts = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35 });
                    var detections = await faceapi.detectAllFaces(this.canvasElement, snapOpts).withFaceLandmarks().withFaceDescriptors();
                    if (detections.length === 0) {
                        eventType += '_face_not_found';
                    } else if (detections.length > 1) {
                        eventType += '_multiple_faces';
                    } else {
                        var distance = faceapi.euclideanDistance(detections[0].descriptor, this.baselineDescriptor);
                        if (distance > 0.60) {
                            eventType += '_unrecognized_face';
                        }
                    }
                } catch(e) {}
            }
            
            this.logEvent(eventType, dataUrl);
        },

        takeScreenSnapshot: function(eventType) {
            var video = document.getElementById('netrago-hud-screen-video');
            if (!video || video.readyState < 2 || video.videoWidth === 0) {
                video = this.screenVideoElement;
            }
            if (!video || !this.screenStream || video.readyState < 2 || video.videoWidth === 0) return;
            
            if (!this.screenCanvasElement) {
                this.screenCanvasElement = document.createElement('canvas');
                this.screenCanvasElement.style.display = 'none';
                document.body.appendChild(this.screenCanvasElement);
            }
            
            var canvas = this.screenCanvasElement;
            // Scale down Retina/4K screen captures to max 1280px width so payload stays well under 2MB
            var scale = Math.min(1, 1280 / video.videoWidth);
            canvas.width = Math.round(video.videoWidth * scale);
            canvas.height = Math.round(video.videoHeight * scale);
            
            var ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            
            var dataUrl = this.encodeSnapshot(canvas, 0.38);
            this.logEvent(eventType + '_screen', dataUrl);
        },

        logEvent: function(eventType, imageData = '') {
            var self = this;
            var payload = {
                cmid: this.config.cmid,
                eventtype: eventType,
                imagedata: imageData,
                sesskey: M.cfg.sesskey
            };
            
            $.post(this.config.ajaxurl, payload).fail(function() {
                if (self.db) {
                    var tx = self.db.transaction('logs', 'readwrite');
                    var store = tx.objectStore('logs');
                    store.add({ payload: payload, timestamp: Date.now() });
                }
            });
        },
        
        initOfflineVault: function() {
            var self = this;
            var request = indexedDB.open("NetraGoVault", 1);
            request.onupgradeneeded = function(e) {
                var db = e.target.result;
                if (!db.objectStoreNames.contains('logs')) {
                    db.createObjectStore('logs', { keyPath: 'id', autoIncrement: true });
                }
            };
            request.onsuccess = function(e) {
                self.db = e.target.result;
            };
        },
        
        syncOfflineVault: function() {
            var self = this;
            setInterval(function() {
                if (!navigator.onLine || !self.db) return;
                
                var tx = self.db.transaction('logs', 'readonly');
                var store = tx.objectStore('logs');
                var request = store.getAll();
                
                request.onsuccess = function() {
                    var logs = request.result;
                    if (logs && logs.length > 0) {
                        logs.forEach(function(logItem) {
                            $.post(self.config.ajaxurl, logItem.payload).done(function() {
                                // If successfully synced, delete from vault
                                var delTx = self.db.transaction('logs', 'readwrite');
                                delTx.objectStore('logs').delete(logItem.id);
                            });
                        });
                    }
                };
            }, 10000);
        }
    };

    return NetraGoProctor;
});
