// Fixed canvas dimensions for stable aspect-corrected coordinate tracking
const CANVAS_WIDTH = 800;
const CANVAS_HEIGHT = 600;
const ASPECT = CANVAS_WIDTH / CANVAS_HEIGHT;

// --- Temporal Logic & Memory Stack Variables ---
// Ensures a sign is held/performed steadily before locking into the sentence,
// while allowing brief micro-gaps (GRACE_MS) during authentic ASL double-taps
// (WATER chin tap, DOCTOR wrist tap) or brief two-hand overlap jitter (HELP).
let currentWord = "";
let sentence = [];
let holdStartTime = 0;
let lastSeenTime = 0;
const BUFFER_TIME = 1500; // 1.5s hold/motion window to register a semantic token
const GRACE_MS = 350;     // Tolerance for brief tap lift or two-hand occlusion

// --- Deterministic Vector & Geometric Helpers (Aspect-Corrected) ---

function toMetric(p) {
    return {
        x: p.x * ASPECT,
        y: p.y,
        z: (p.z || 0) * ASPECT
    };
}

function dist2D(a, b) {
    const dx = (a.x - b.x) * ASPECT;
    const dy = a.y - b.y;
    return Math.hypot(dx, dy);
}

function dist3D(a, b) {
    const ma = toMetric(a);
    const mb = toMetric(b);
    return Math.hypot(ma.x - mb.x, ma.y - mb.y, ma.z - mb.z);
}

// Cosine of the bend angle at joint b between segments (a->b) and (b->c).
// ~1.0 = straight finger, ~0.0 = 90 deg bend, < 0 = tightly curled.
function segmentCosine(a, b, c) {
    const ma = toMetric(a);
    const mb = toMetric(b);
    const mc = toMetric(c);

    const v1x = mb.x - ma.x;
    const v1y = mb.y - ma.y;
    const v1z = mb.z - ma.z;

    const v2x = mc.x - mb.x;
    const v2y = mc.y - mb.y;
    const v2z = mc.z - mb.z;

    const mag1 = Math.hypot(v1x, v1y, v1z);
    const mag2 = Math.hypot(v2x, v2y, v2z);
    if (mag1 < 1e-6 || mag2 < 1e-6) return 0;

    return (v1x * v2x + v1y * v2y + v1z * v2z) / (mag1 * mag2);
}

function averagePoint(landmarks, indices) {
    let x = 0, y = 0, z = 0;
    for (const idx of indices) {
        x += landmarks[idx].x;
        y += landmarks[idx].y;
        z += landmarks[idx].z || 0;
    }
    const n = indices.length;
    return { x: x / n, y: y / n, z: z / n };
}

function lerpPoint(a, b, t) {
    return {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: (a.z || 0) + ((b.z || 0) - (a.z || 0)) * t
    };
}

// --- Hand Kinematic Analysis (Orientation-Invariant) ---

function analyzeHand(lm) {
    const wrist = lm[0];
    const palm2D = dist2D(wrist, lm[9]);
    const palmSize3D = Math.max(dist3D(wrist, lm[9]), 0.03);
    const knuckleWidth2D = dist2D(lm[5], lm[17]);
    // Foreshortening-safe hand scale (stays accurate even when a flat palm points toward the camera)
    const palmSize = Math.max(palm2D, palmSize3D * 0.85, knuckleWidth2D * 1.15, 0.03);

    const fingerDefs = [
        { name: 'index',  mcp: 5,  pip: 6,  dip: 7,  tip: 8  },
        { name: 'middle', mcp: 9,  pip: 10, dip: 11, tip: 12 },
        { name: 'ring',   mcp: 13, pip: 14, dip: 15, tip: 16 },
        { name: 'pinky',  mcp: 17, pip: 18, dip: 19, tip: 20 }
    ];

    const fingers = {};
    for (const f of fingerDefs) {
        const tipToWrist = dist3D(lm[f.tip], wrist);
        const pipToWrist = dist3D(lm[f.pip], wrist);
        const tipToMcp = dist3D(lm[f.tip], lm[f.mcp]);
        const cosPip = segmentCosine(lm[f.mcp], lm[f.pip], lm[f.tip]);
        const cosDip = segmentCosine(lm[f.pip], lm[f.dip], lm[f.tip]);

        // Extended: straight through PIP/DIP and tip reaches clearly beyond PIP
        const extended =
            tipToWrist > pipToWrist * 1.10 &&
            cosPip > 0.55 &&
            cosDip > 0.35;

        // Curled: tip folded back toward palm/wrist or sharply bent
        const curled =
            !extended && (
                tipToWrist < pipToWrist * 1.06 ||
                tipToMcp < palmSize3D * 0.72 ||
                cosPip < 0.25
            );

        // Pointing upward in screen space (MediaPipe Y decreases upward)
        const pointingUp =
            extended &&
            lm[f.tip].y < lm[f.pip].y &&
            lm[f.tip].y < lm[f.mcp].y - palmSize * 0.25;

        fingers[f.name] = { extended, curled, pointingUp, cosPip };
    }

    // Thumb analysis (CMC=1, MCP=2, IP=3, TIP=4)
    const thumbTip = lm[4];
    const thumbIp = lm[3];
    const thumbMcp = lm[2];
    const thumbCos = segmentCosine(lm[1], thumbMcp, thumbTip);
    const thumbTipToIndexMcp = dist2D(thumbTip, lm[5]);
    const thumbTipToPinkyMcp = dist2D(thumbTip, lm[17]);

    // Thumb pointing UP (as in ASL 'A' / thumbs-up handshape for HELP)
    const thumbUp =
        thumbTip.y < thumbIp.y &&
        thumbTip.y < thumbMcp.y - palmSize * 0.15 &&
        thumbTip.y < lm[5].y + palmSize * 0.10;

    // Thumb folded inward across palm toward pinky (as in ASL 'W' handshape for WATER)
    const thumbTouchingPinky =
        Math.min(
            dist2D(thumbTip, lm[20]),
            dist2D(thumbTip, lm[19]),
            dist2D(thumbTip, lm[18])
        ) < palmSize * 0.68 &&
        thumbTipToPinkyMcp < palmSize * 1.05;

    // Hand centers & reference zones
    const palmCenter = averagePoint(lm, [0, 5, 9, 13, 17]);
    const ulnarBase = averagePoint(lm, [0, 17, 18, 13]); // Bottom edge of fist resting on palm in HELP
    const pulsePoint = lerpPoint(lm[0], lm[9], 0.12);    // Inner wrist pulse point in DOCTOR

    const extendedCount = ['index', 'middle', 'ring', 'pinky']
        .filter((k) => fingers[k].extended).length;
    const curledCount = ['index', 'middle', 'ring', 'pinky']
        .filter((k) => fingers[k].curled).length;

    return {
        lm,
        palmSize,
        palmSize3D,
        fingers,
        thumb: {
            cos: thumbCos,
            up: thumbUp,
            touchingPinky: thumbTouchingPinky,
            tipToIndexMcp: thumbTipToIndexMcp
        },
        palmCenter,
        ulnarBase,
        pulsePoint,
        extendedCount,
        curledCount
    };
}

// --- Authentic ASL Sign Classifiers ---

/**
 * ASL "WATER" (1-Handed):
 * - Handshape: 'W' handshape — Index, Middle, and Ring fingers extended upright;
 *   Pinky curled down; Thumb folded across to touch/hold the pinky.
 * - Real-world performance: Tap index side of 'W' hand twice against the chin.
 */
function detectASLWater(hand) {
    const { lm, palmSize, fingers, thumb } = hand;

    const threeUp =
        fingers.index.pointingUp &&
        fingers.middle.pointingUp &&
        fingers.ring.pointingUp;

    const pinkyFolded =
        !fingers.pinky.extended &&
        lm[20].y > lm[16].y + palmSize * 0.28; // Pinky tip clearly lower than ring tip

    // Ensure fingers are not squeezed into a fist and thumb touches the curled pinky
    const isWHandshape = threeUp && pinkyFolded && thumb.touchingPinky;

    if (!isWHandshape) return null;

    return {
        word: "WATER",
        highlightPoints: [lm[8], lm[12], lm[16], lm[4]]
    };
}

/**
 * ASL "HELP" (2-Handed):
 * - Non-dominant (base) hand: Flat open palm facing upward.
 * - Dominant (top) hand: 'A' / thumbs-up fist (fingers curled, thumb upright).
 * - Spatial relation: Dominant fist rests on top of the non-dominant open palm
 *   (and both hands lift upward together).
 */
function checkASLHelpPair(dom, base) {
    const avgPalm = (dom.palmSize + base.palmSize) / 2;

    // 1. Base hand: open/flat palm (at least 3 fingers extended, not vertical waving)
    const baseOpen = base.extendedCount >= 3;
    const baseNotStrictVertical = (base.lm[0].y - base.lm[12].y) < base.palmSize * 1.45;
    if (!baseOpen || !baseNotStrictVertical) return null;

    // 2. Dominant hand: 'A' / thumbs-up fist (4 fingers curled, thumb pointing upward)
    const domIsFist =
        dom.curledCount >= 3 &&
        dom.fingers.index.curled &&
        dom.fingers.middle.curled &&
        !dom.fingers.ring.extended &&
        !dom.fingers.pinky.extended;

    if (!domIsFist || !dom.thumb.up) return null;

    // 3. Spatial stacking: dominant fist sits directly on/above the base palm center
    const distBaseToPalm = dist2D(dom.ulnarBase, base.palmCenter);
    const distCenterToPalm = dist2D(dom.palmCenter, base.palmCenter);
    const closeToPalm = Math.min(distBaseToPalm, distCenterToPalm) < avgPalm * 1.35;

    const horizontalAligned =
        Math.abs(dom.palmCenter.x - base.palmCenter.x) * ASPECT < avgPalm * 1.35;

    // Dominant fist & thumb must be vertically above the supporting base palm
    const stackedAbove =
        dom.palmCenter.y < base.palmCenter.y + avgPalm * 0.25 &&
        dom.lm[4].y < base.palmCenter.y - avgPalm * 0.25;

    if (!closeToPalm || !horizontalAligned || !stackedAbove) return null;

    return {
        word: "HELP",
        highlightPoints: [base.palmCenter, dom.ulnarBase, dom.lm[4]]
    };
}

function detectASLHelp(handA, handB) {
    return checkASLHelpPair(handA, handB) || checkASLHelpPair(handB, handA);
}

/**
 * ASL "DOCTOR" (2-Handed):
 * - Non-dominant (base) hand: Forearm/wrist extended with palm facing up,
 *   exposing the inner pulse point of the wrist.
 * - Dominant hand:
 *     (Standard ASL) Curved/bent fingertips (index, middle, ring grouped together)
 *     OR (Initialized ASL 'D' variant) 'D' handshape (index up, middle/ring/pinky touching thumb)
 *     tapping twice on the inner wrist pulse point of the non-dominant hand.
 */
function checkASLDoctorPair(dom, base) {
    const avgPalm = (dom.palmSize + base.palmSize) / 2;

    // 1. Base hand presents open/relaxed palm so inner wrist is accessible
    if (base.extendedCount < 2 || base.curledCount >= 3) return null;

    // 2. Exclude dominant thumbs-up fist (belongs to ASL HELP, not DOCTOR)
    if (dom.curledCount >= 3 && dom.thumb.up) return null;

    const pulse = base.pulsePoint;
    const baseWrist = base.lm[0];
    const baseMidTip = base.lm[12];

    const dIndexToPulse = dist2D(dom.lm[8], pulse);
    const dMiddleToPulse = dist2D(dom.lm[12], pulse);
    const dRingToPulse = dist2D(dom.lm[16], pulse);
    const dThumbToPulse = dist2D(dom.lm[4], pulse);

    // Standard ASL DOCTOR: bent/flat fingertips grouped together touching the inner wrist
    const tipsGrouped = dist2D(dom.lm[8], dom.lm[12]) < dom.palmSize * 0.65;
    const standardPulseContact =
        tipsGrouped &&
        dIndexToPulse < avgPalm * 0.85 &&
        dMiddleToPulse < avgPalm * 0.85;

    // Initialized ASL 'D' variant: index up, thumb touching middle/ring tips on the wrist
    const isDHand =
        dom.fingers.index.pointingUp &&
        !dom.fingers.middle.extended &&
        !dom.fingers.ring.extended &&
        dist2D(dom.lm[4], dom.lm[12]) < dom.palmSize * 0.60;

    const dVariantPulseContact =
        isDHand &&
        Math.min(dMiddleToPulse, dRingToPulse, dThumbToPulse) < avgPalm * 0.85;

    if (!standardPulseContact && !dVariantPulseContact) return null;

    // 3. Disambiguate wrist pulse contact vs palm/finger overlap:
    // Dominant contact fingertips must be closer to the base WRIST than to base fingertips.
    const contactPoint = standardPulseContact
        ? averagePoint(dom.lm, [8, 12])
        : averagePoint(dom.lm, [4, 12]);

    const distToBaseWrist = dist2D(contactPoint, baseWrist);
    const distToBaseMidTip = dist2D(contactPoint, baseMidTip);
    const closerToWrist = distToBaseWrist < distToBaseMidTip * 0.95;

    // Dominant wrist should not be stacked on top of base wrist; fingers reach onto wrist
    const domWristApart = dist2D(dom.lm[0], baseWrist) > distToBaseWrist * 0.85;

    // Contact fingertips tap from above or side onto the upturned wrist
    const tappingFromAboveOrSide = contactPoint.y < baseWrist.y + avgPalm * 0.45;

    if (!closerToWrist || !domWristApart || !tappingFromAboveOrSide) return null;

    return {
        word: "DOCTOR",
        highlightPoints: [pulse, contactPoint]
    };
}

function detectASLDoctor(handA, handB) {
    return checkASLDoctorPair(handA, handB) || checkASLDoctorPair(handB, handA);
}

/**
 * Evaluates all detected hands and returns the matching authentic ASL sign.
 * Priority: Two-handed ASL signs (HELP, DOCTOR) -> One-handed ASL sign (WATER).
 */
function classifyASL(multiHandLandmarks) {
    if (!multiHandLandmarks || multiHandLandmarks.length === 0) {
        return null;
    }

    const analyzed = multiHandLandmarks.map(analyzeHand);

    // Evaluate two-handed ASL signs first when 2 hands are in frame
    if (analyzed.length >= 2) {
        const helpMatch = detectASLHelp(analyzed[0], analyzed[1]);
        if (helpMatch) return helpMatch;

        const doctorMatch = detectASLDoctor(analyzed[0], analyzed[1]);
        if (doctorMatch) return doctorMatch;
    }

    // Evaluate one-handed ASL WATER ('W' handshape)
    for (const hand of analyzed) {
        const waterMatch = detectASLWater(hand);
        if (waterMatch) return waterMatch;
    }

    return null;
}

// --- Browser UI & MediaPipe Integration ---
if (typeof document !== 'undefined') {
    const videoElement = document.getElementById('video');
    const canvasElement = document.getElementById('canvas');
    const canvasCtx = canvasElement.getContext('2d');
    const currentWordDisplay = document.getElementById('currentWord');
    const handStatusDisplay = document.getElementById('handStatus');
    const holdProgressBar = document.getElementById('holdProgressBar');
    const sentenceOutput = document.getElementById('sentenceOutput');
    const loadingBox = document.getElementById('loading');
    const clearBtn = document.getElementById('clearBtn');
    const undoBtn = document.getElementById('undoBtn');

    const guideCards = {
        WATER: document.getElementById('card-WATER'),
        HELP: document.getElementById('card-HELP'),
        DOCTOR: document.getElementById('card-DOCTOR')
    };

    canvasElement.width = CANVAS_WIDTH;
    canvasElement.height = CANVAS_HEIGHT;

    function updateGuideHighlight(activeWord) {
        for (const [word, el] of Object.entries(guideCards)) {
            if (!el) continue;
            if (word === activeWord) {
                el.classList.add('active');
            } else {
                el.classList.remove('active');
            }
        }
    }

    function renderSentence() {
        sentenceOutput.innerText = sentence.length > 0 ? sentence.join(" ") : "...";
    }

    function drawHighlightPoints(points) {
        if (!points || points.length === 0) return;
        canvasCtx.save();
        for (const pt of points) {
            canvasCtx.beginPath();
            canvasCtx.arc(pt.x * CANVAS_WIDTH, pt.y * CANVAS_HEIGHT, 14, 0, Math.PI * 2);
            canvasCtx.strokeStyle = '#00e5ff';
            canvasCtx.lineWidth = 3;
            canvasCtx.stroke();
        }
        canvasCtx.restore();
    }

    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            sentence = [];
            currentWord = "";
            holdProgressBar.style.width = '0%';
            renderSentence();
        });
    }

    if (undoBtn) {
        undoBtn.addEventListener('click', () => {
            sentence.pop();
            renderSentence();
        });
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace') {
            sentence.pop();
            renderSentence();
        } else if (e.key === 'Escape') {
            sentence = [];
            currentWord = "";
            holdProgressBar.style.width = '0%';
            renderSentence();
        }
    });

    if (typeof Hands !== 'undefined' && typeof Camera !== 'undefined') {
        const hands = new Hands({
            locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
        });

        // Upgraded to 2-hand tracking to support authentic two-handed ASL (HELP, DOCTOR)
        hands.setOptions({
            maxNumHands: 2,
            modelComplexity: 1,
            minDetectionConfidence: 0.7,
            minTrackingConfidence: 0.65
        });

        hands.onResults((results) => {
            loadingBox.style.display = 'none';

            canvasCtx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
            canvasCtx.drawImage(results.image, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

            const detectedHands = results.multiHandLandmarks || [];
            handStatusDisplay.innerText = `Hands: ${detectedHands.length}/2`;

            // Draw skeletons for all tracked hands
            const connectorColors = ['#00FF88', '#00BFFF'];
            detectedHands.forEach((landmarks, idx) => {
                drawConnectors(canvasCtx, landmarks, HAND_CONNECTIONS, {
                    color: connectorColors[idx % connectorColors.length],
                    lineWidth: 3
                });
                drawLandmarks(canvasCtx, landmarks, {
                    color: '#FF3B3B',
                    lineWidth: 1,
                    radius: 3
                });
            });

            const match = classifyASL(detectedHands);
            const now = Date.now();

            if (match) {
                const detectedWord = match.word;
                drawHighlightPoints(match.highlightPoints);

                currentWordDisplay.innerText = detectedWord;
                currentWordDisplay.style.color = '#00ff88';
                updateGuideHighlight(detectedWord);

                if (detectedWord !== currentWord) {
                    currentWord = detectedWord;
                    holdStartTime = now;
                }
                lastSeenTime = now;

                const elapsed = now - holdStartTime;
                const progress = Math.min(100, (elapsed / BUFFER_TIME) * 100);
                holdProgressBar.style.width = `${progress}%`;

                if (elapsed >= BUFFER_TIME) {
                    if (sentence.length === 0 || sentence[sentence.length - 1] !== detectedWord) {
                        sentence.push(detectedWord);
                        renderSentence();
                    }
                    holdStartTime = now; // Reset hold timer after registering
                    holdProgressBar.style.width = '0%';
                }
            } else if (currentWord !== "" && (now - lastSeenTime) <= GRACE_MS) {
                // Brief grace window so natural ASL double-taps don't prematurely reset progress
                const elapsed = now - holdStartTime;
                const progress = Math.min(100, (elapsed / BUFFER_TIME) * 100);
                holdProgressBar.style.width = `${progress}%`;
            } else {
                currentWordDisplay.innerText = "None";
                currentWordDisplay.style.color = '#ff5252';
                currentWord = "";
                holdProgressBar.style.width = '0%';
                updateGuideHighlight(null);
            }

            renderSentence();
        });

        const camera = new Camera(videoElement, {
            onFrame: async () => {
                await hands.send({ image: videoElement });
            },
            width: CANVAS_WIDTH,
            height: CANVAS_HEIGHT
        });

        camera.start();
    }
}

// Export pure geometry/ASL functions for automated testing in Node.js (ignored in browser)
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        analyzeHand,
        detectASLWater,
        detectASLHelp,
        detectASLDoctor,
        classifyASL
    };
}
