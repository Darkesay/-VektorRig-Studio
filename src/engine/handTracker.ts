import {
  FilesetResolver,
  HandLandmarker,
  Landmark,
  NormalizedLandmark,
  PoseLandmarker,
} from '@mediapipe/tasks-vision';
import {
  CameraHandFrame,
  ExactFingerJoints,
  ExactHandJoints,
} from '../types/robotics';

export type HandTrackerStatus =
  | 'idle'
  | 'requesting_camera'
  | 'loading_model'
  | 'ready'
  | 'error';

const WASM_BASE_CANDIDATES = [
  '/mediapipe/wasm',
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm',
  'https://unpkg.com/@mediapipe/tasks-vision@1.3.0/wasm',
] as const;

type ResolvedVisionFileset = Awaited<
  ReturnType<typeof FilesetResolver.forVisionTasks>
>;

let cachedVisionFilesetPromise: Promise<ResolvedVisionFileset> | null = null;

async function resolveVisionFileset(): Promise<ResolvedVisionFileset> {
  if (cachedVisionFilesetPromise) {
    return cachedVisionFilesetPromise;
  }

  cachedVisionFilesetPromise = (async () => {
    for (const base of WASM_BASE_CANDIDATES) {
      try {
        const jsUrl = `${base}/vision_wasm_internal.js`;
        const wasmUrl = `${base}/vision_wasm_internal.wasm`;

        const [jsRes, wasmRes] = await Promise.all([
          fetch(jsUrl, { cache: 'force-cache' }),
          fetch(wasmUrl, { cache: 'force-cache' }),
        ]);

        if (!jsRes.ok || !wasmRes.ok) continue;

        const [jsText, wasmBuf] = await Promise.all([
          jsRes.text(),
          wasmRes.arrayBuffer(),
        ]);

        // Reject HTML proxy/error responses and verify real WASM "\0asm" magic header
        const trimmedJs = jsText.trimStart();
        const bytes = new Uint8Array(wasmBuf);
        const isWasmMagic =
          bytes.byteLength > 100_000 &&
          bytes[0] === 0x00 &&
          bytes[1] === 0x61 &&
          bytes[2] === 0x73 &&
          bytes[3] === 0x6d;

        if (!trimmedJs || trimmedJs.startsWith('<') || !isWasmMagic) {
          continue;
        }

        const jsBlobUrl = URL.createObjectURL(
          new Blob([jsText], { type: 'text/javascript' }),
        );
        const wasmBlobUrl = URL.createObjectURL(
          new Blob([wasmBuf], { type: 'application/wasm' }),
        );

        return {
          wasmLoaderPath: jsBlobUrl,
          wasmBinaryPath: wasmBlobUrl,
        };
      } catch {
        // Try next WASM base candidate
      }
    }

    // Final direct FilesetResolver fallback on CDN
    return FilesetResolver.forVisionTasks(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm',
    );
  })().catch((err) => {
    cachedVisionFilesetPromise = null;
    throw err;
  });

  return cachedVisionFilesetPromise;
}

const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],       // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8],       // Index
  [0, 9], [9, 10], [10, 11], [11, 12],  // Middle
  [0, 13], [13, 14], [14, 15], [15, 16],// Ring
  [0, 17], [17, 18], [18, 19], [19, 20],// Pinky
  [5, 9], [9, 13], [13, 17],            // Palm arch
];

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Velocity-adaptive One-Euro Filter with NaN immunity:
 * Smooths out micro-tremor at rest while staying snappy on real hand motion.
 */
class OneEuroFilter {
  private prevRaw: number | null = null;
  private prevFiltered: number | null = null;
  private prevDeriv = 0;

  constructor(
    private readonly minCutoff = 1.5,
    private readonly beta = 0.5,
    private readonly dCutoff = 1.0,
    private readonly deadzone = 0.0,
  ) {}

  private alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * Math.max(cutoff, 0.05));
    return 1 / (1 + tau / Math.max(dt, 1 / 120));
  }

  public reset(value?: number) {
    const valid = value !== undefined && Number.isFinite(value) ? value : null;
    this.prevRaw = valid;
    this.prevFiltered = valid;
    this.prevDeriv = 0;
  }

  public filter(value: number, dt: number): number {
    if (!Number.isFinite(value)) {
      return this.prevFiltered !== null && Number.isFinite(this.prevFiltered)
        ? this.prevFiltered
        : 0;
    }

    if (
      this.prevFiltered === null ||
      this.prevRaw === null ||
      !Number.isFinite(this.prevFiltered) ||
      !Number.isFinite(this.prevRaw)
    ) {
      this.prevRaw = value;
      this.prevFiltered = value;
      this.prevDeriv = 0;
      return value;
    }

    const diff = value - this.prevFiltered;
    if (this.deadzone > 0 && Math.abs(diff) < this.deadzone) {
      this.prevRaw = value;
      this.prevDeriv *= 0.85;
      return this.prevFiltered;
    }

    const safeDt = Math.max(dt, 1 / 120);
    const deriv = (value - this.prevRaw) / safeDt;
    const aD = this.alpha(this.dCutoff, safeDt);
    this.prevDeriv = this.prevDeriv + (deriv - this.prevDeriv) * aD;

    const cutoff = this.minCutoff + this.beta * Math.abs(this.prevDeriv);
    const a = this.alpha(cutoff, safeDt);
    const out = this.prevFiltered + (value - this.prevFiltered) * a;

    this.prevRaw = value;
    this.prevFiltered = out;
    return out;
  }
}

class FingerFilterSet {
  public mcp = new OneEuroFilter(1.65, 0.55, 1.0, 0.01);
  public pip = new OneEuroFilter(1.65, 0.55, 1.0, 0.01);
  public dip = new OneEuroFilter(1.65, 0.55, 1.0, 0.01);
  public splay = new OneEuroFilter(1.2, 0.35, 1.0, 0.014);

  public reset() {
    this.mcp.reset();
    this.pip.reset();
    this.dip.reset();
    this.splay.reset();
  }

  public filter(next: ExactFingerJoints, dt: number): ExactFingerJoints {
    return {
      mcp: this.mcp.filter(next.mcp, dt),
      pip: this.pip.filter(next.pip, dt),
      dip: this.dip.filter(next.dip, dt),
      splay: this.splay.filter(next.splay, dt),
    };
  }
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function wrapSignedPi(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function dist3(a: Landmark | NormalizedLandmark, b: Landmark | NormalizedLandmark): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Converts MediaPipe raw camera coords into mirrored 3D robot world coords */
function toMirroredVec(p: Landmark | NormalizedLandmark): Vec3 {
  return { x: -p.x, y: -p.y, z: -(p.z ?? 0) };
}

function subVec(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function dotVec(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function crossVec(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function lenVec(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

function normVec(v: Vec3, fallback: Vec3 = { x: 0, y: 1, z: 0 }): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (!Number.isFinite(len) || len < 1e-6) {
    return { ...fallback };
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function angleBetween(a: Vec3, b: Vec3): number {
  return Math.acos(clamp(dotVec(normVec(a), normVec(b)), -1, 1));
}

function emptyFingerJoints(): ExactFingerJoints {
  return { mcp: 0.08, pip: 0.08, dip: 0.06, splay: 0 };
}

function emptyExactHand(): ExactHandJoints {
  return {
    wristYaw: 0,
    thumbAbduct: 0.25,
    thumbSweep: 0.68,
    thumbMcp: 0.08,
    thumbIp: 0.08,
    index: emptyFingerJoints(),
    middle: emptyFingerJoints(),
    ring: emptyFingerJoints(),
    pinky: emptyFingerJoints(),
  };
}

function computeExactFinger(
  pts: Vec3[],
  mcpIdx: number,
  pipIdx: number,
  dipIdx: number,
  tipIdx: number,
  palmUp: Vec3,
  splayRight: Vec3,
  palmDorsal: Vec3,
  restFanOffset: number,
): ExactFingerJoints {
  const v1 = normVec(subVec(pts[pipIdx], pts[mcpIdx]), palmUp);
  const v2 = normVec(subVec(pts[dipIdx], pts[pipIdx]), v1);
  const v3 = normVec(subVec(pts[tipIdx], pts[dipIdx]), v2);

  const alongUp = dotVec(v1, palmUp);
  const alongAcross = dotVec(v1, splayRight);
  const alongDorsal = dotVec(v1, palmDorsal);

  const signedMcp = Math.atan2(-alongDorsal, alongUp);
  const unsignedMcp = angleBetween(palmUp, v1);
  const mcp = clamp(
    alongDorsal > 0.28
      ? -unsignedMcp * 0.25
      : Math.max(signedMcp, unsignedMcp * 0.85 * (alongDorsal <= 0 ? 1 : -0.3)),
    -0.14,
    1.62,
  );

  const curlAtten = clamp(1 - Math.max(0, mcp) * 0.65, 0.14, 1);
  const rawSplay = Math.atan2(alongAcross, Math.max(0.42, alongUp)) - restFanOffset;
  const splay = clamp(rawSplay * curlAtten, -0.42, 0.42);

  const pipRaw = Math.acos(clamp(dotVec(v1, v2), -1, 1));
  const v2Back = dotVec(v2, palmDorsal);
  const pip = clamp(v2Back > 0.42 && mcp < 0.3 ? -pipRaw * 0.2 : pipRaw, 0, 1.85);

  const dip = clamp(Math.acos(clamp(dotVec(v2, v3), -1, 1)), 0, 1.42);

  return { mcp, pip, dip, splay };
}

function fingerCurlSummary(f: ExactFingerJoints): number {
  return clamp((f.mcp * 0.45 + f.pip * 0.38 + f.dip * 0.17) / 1.32, 0, 1);
}

export class WebcamHandTracker {
  private handLandmarker: HandLandmarker | null = null;
  private poseLandmarker: PoseLandmarker | null = null;
  private activeDelegate: 'GPU' | 'CPU' = 'GPU';
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private rafId = 0;
  private lastVideoTime = -1;
  private lastTimestamp = 0;
  private startSessionId = 0;
  private running = false;
  private activeArmSide: 'left' | 'right' = 'right';
  private consecutiveDetectErrors = 0;
  private switchingToCpu = false;

  // Continuity & hysteresis state for awkward angles / brief dropouts
  private handLostFrames = 0;
  private dorsalFlipStreak = 0;
  private rightHandScore = 2; // >0 = physical Right hand, <0 = physical Left hand
  private lastDorsal: Vec3 = { x: 0, y: 0, z: 1 };
  private hasLastDorsal = false;
  private lastHandCenter2D: { x: number; y: number } | null = null;

  // Responsive One-Euro Filters
  private fTarget = [
    new OneEuroFilter(1.45, 0.55, 1.0, 0.005),
    new OneEuroFilter(1.45, 0.55, 1.0, 0.005),
    new OneEuroFilter(1.45, 0.55, 1.0, 0.007),
  ];
  private fScreen = [
    new OneEuroFilter(1.6, 0.5, 1.0, 0.003),
    new OneEuroFilter(1.6, 0.5, 1.0, 0.003),
  ];
  private fArm = {
    baseYaw: new OneEuroFilter(1.35, 0.48, 1.0, 0.008),
    shoulderAbduct: new OneEuroFilter(1.35, 0.48, 1.0, 0.008),
    shoulderPitch: new OneEuroFilter(1.35, 0.48, 1.0, 0.008),
    elbowFlex: new OneEuroFilter(1.45, 0.5, 1.0, 0.008),
    wristPitch: new OneEuroFilter(1.45, 0.5, 1.0, 0.01),
    wristRoll: new OneEuroFilter(1.45, 0.5, 1.0, 0.012),
    wristYaw: new OneEuroFilter(1.45, 0.5, 1.0, 0.01),
  };
  private fPalmUp = [
    new OneEuroFilter(1.5, 0.52, 1.0, 0.006),
    new OneEuroFilter(1.5, 0.52, 1.0, 0.006),
    new OneEuroFilter(1.5, 0.52, 1.0, 0.006),
  ];
  private fPalmDorsal = [
    new OneEuroFilter(1.45, 0.5, 1.0, 0.007),
    new OneEuroFilter(1.45, 0.5, 1.0, 0.007),
    new OneEuroFilter(1.45, 0.5, 1.0, 0.007),
  ];
  private fThumb = {
    abduct: new OneEuroFilter(1.4, 0.42, 1.0, 0.012),
    sweep: new OneEuroFilter(1.4, 0.42, 1.0, 0.012),
    mcp: new OneEuroFilter(1.6, 0.52, 1.0, 0.012),
    ip: new OneEuroFilter(1.6, 0.52, 1.0, 0.012),
  };
  private fFingers = {
    index: new FingerFilterSet(),
    middle: new FingerFilterSet(),
    ring: new FingerFilterSet(),
    pinky: new FingerFilterSet(),
  };

  private smoothed: CameraHandFrame = {
    detected: false,
    armDetected: false,
    handDetected: false,
    worldTarget: [0.35, 1.35, 0.95],
    armAngles: {
      baseYaw: -Math.PI * 0.68,
      shoulderAbduct: 0,
      shoulderPitch: 0.42,
      shoulderRoll: 0,
      elbowFlex: -2.06,
      wristPitch: -0.22,
      wristRoll: 0,
      wristYaw: 0,
    },
    palmUp: [0, 1, 0],
    palmDorsal: [0, 0, 1],
    screenNorm: [0.5, 0.5],
    wristPitch: 0,
    wristRoll: 0,
    wristYaw: 0,
    thumb: 0.1,
    index: 0.1,
    middle: 0.1,
    ring: 0.1,
    pinky: 0.1,
    spread: 0.4,
    exactJoints: emptyExactHand(),
    isPinching: false,
    pinchStrength: 0,
  };

  private resetAllFilters() {
    this.fTarget.forEach((f) => f.reset());
    this.fScreen.forEach((f) => f.reset());
    this.fPalmUp.forEach((f) => f.reset());
    this.fPalmDorsal.forEach((f) => f.reset());
    this.fArm.baseYaw.reset();
    this.fArm.shoulderAbduct.reset();
    this.fArm.shoulderPitch.reset();
    this.fArm.elbowFlex.reset();
    this.fArm.wristPitch.reset();
    this.fArm.wristRoll.reset();
    this.fArm.wristYaw.reset();
    this.fThumb.abduct.reset();
    this.fThumb.sweep.reset();
    this.fThumb.mcp.reset();
    this.fThumb.ip.reset();
    this.fFingers.index.reset();
    this.fFingers.middle.reset();
    this.fFingers.ring.reset();
    this.fFingers.pinky.reset();
  }

  private async loadModels(
    delegate: 'GPU' | 'CPU',
  ): Promise<{ hand: HandLandmarker; pose: PoseLandmarker | null }> {
    let vision = await resolveVisionFileset();
    let hand: HandLandmarker;
    try {
      hand = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
          delegate,
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.36,
        minHandPresenceConfidence: 0.34,
        minTrackingConfidence: 0.34,
      });
    } catch {
      cachedVisionFilesetPromise = null;
      vision = await FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm',
      );
      hand = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
          delegate,
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.36,
        minHandPresenceConfidence: 0.34,
        minTrackingConfidence: 0.34,
      });
    }

    let pose: PoseLandmarker | null = null;
    try {
      pose = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
          delegate,
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.38,
        minPosePresenceConfidence: 0.36,
        minTrackingConfidence: 0.36,
      });
    } catch {
      pose = null;
    }

    this.activeDelegate = delegate;
    return { hand, pose };
  }

  private async fallbackToCpuModels() {
    if (this.switchingToCpu || this.activeDelegate === 'CPU') return;
    this.switchingToCpu = true;
    try {
      this.handLandmarker?.close();
      this.poseLandmarker?.close();
      this.handLandmarker = null;
      this.poseLandmarker = null;
      const loaded = await this.loadModels('CPU');
      this.handLandmarker = loaded.hand;
      this.poseLandmarker = loaded.pose;
      this.consecutiveDetectErrors = 0;
    } catch {
      // Keep running loop; next frame will retry safely
    } finally {
      this.switchingToCpu = false;
    }
  }

  public async start(
    videoEl: HTMLVideoElement,
    overlayCanvas: HTMLCanvasElement | null,
    onStatus: (status: HandTrackerStatus, errorMsg?: string) => void,
    onFrame: (frame: CameraHandFrame) => void,
  ): Promise<void> {
    this.stop();
    const sessionId = ++this.startSessionId;
    this.video = videoEl;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      onStatus('error', 'Camera API is unavailable in this browser context.');
      return;
    }

    try {
      onStatus('requesting_camera');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: 'user',
        },
        audio: false,
      });

      if (sessionId !== this.startSessionId) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      this.stream = stream;
      videoEl.srcObject = stream;
      await videoEl.play();
      if (sessionId !== this.startSessionId) return;
    } catch (err) {
      if (sessionId !== this.startSessionId) return;
      const msg =
        err instanceof Error
          ? err.message
          : 'Camera permission was denied or no webcam was found.';
      onStatus('error', msg);
      this.stop();
      return;
    }

    try {
      onStatus('loading_model');
      if (!this.handLandmarker) {
        try {
          const loaded = await this.loadModels('GPU');
          if (sessionId !== this.startSessionId) {
            loaded.hand.close();
            loaded.pose?.close();
            return;
          }
          this.handLandmarker = loaded.hand;
          this.poseLandmarker = loaded.pose;
        } catch {
          const loaded = await this.loadModels('CPU');
          if (sessionId !== this.startSessionId) {
            loaded.hand.close();
            loaded.pose?.close();
            return;
          }
          this.handLandmarker = loaded.hand;
          this.poseLandmarker = loaded.pose;
        }
      }
    } catch (err2) {
      if (sessionId !== this.startSessionId) return;
      const msg =
        err2 instanceof Error
          ? err2.message
          : 'Unable to load arm and hand tracking models.';
      onStatus('error', msg);
      this.stop();
      return;
    }

    if (sessionId !== this.startSessionId) return;
    this.running = true;
    this.consecutiveDetectErrors = 0;
    onStatus('ready');

    let prevLoopTs = this.lastTimestamp;

    const loop = () => {
      if (!this.running || sessionId !== this.startSessionId || !this.video) {
        return;
      }

      try {
        if (
          this.video.readyState >= 2 &&
          this.video.videoWidth > 0 &&
          this.video.videoHeight > 0 &&
          this.video.currentTime !== this.lastVideoTime &&
          !this.switchingToCpu
        ) {
          this.lastVideoTime = this.video.currentTime;
          const now = performance.now();
          const ts = Math.max(this.lastTimestamp + 1, Math.round(now));
          const dt =
            prevLoopTs > 0 ? clamp((ts - prevLoopTs) / 1000, 0.008, 0.08) : 0.033;
          this.lastTimestamp = ts;
          prevLoopTs = ts;

          const poseResult = this.poseLandmarker
            ? this.poseLandmarker.detectForVideo(this.video, ts)
            : null;
          const handResult = this.handLandmarker
            ? this.handLandmarker.detectForVideo(this.video, ts)
            : null;

          this.consecutiveDetectErrors = 0;

          const pose2D = poseResult?.landmarks?.[0];
          const poseWorld = poseResult?.worldLandmarks?.[0];

          const armFound = Boolean(
            pose2D && pose2D.length >= 25 && this.processPoseArm(pose2D, poseWorld, dt),
          );

          const bestIdx = this.selectBestHandIndex(
            handResult?.landmarks,
            pose2D ?? null,
            armFound,
          );
          const handLm = bestIdx >= 0 ? handResult?.landmarks?.[bestIdx] : undefined;
          const handWorld =
            bestIdx >= 0 ? handResult?.worldLandmarks?.[bestIdx] : undefined;
          const handednessName =
            bestIdx >= 0
              ? handResult?.handedness?.[bestIdx]?.[0]?.categoryName
              : undefined;

          const handFound = Boolean(handLm && handLm.length >= 21);

          if (handFound && handLm) {
            this.handLostFrames = 0;
            this.processHandLandmarks(
              handLm,
              handWorld,
              handednessName,
              pose2D ?? null,
              dt,
            );
          } else {
            this.handLostFrames += 1;
            if (this.handLostFrames > 6) {
              this.smoothed.handDetected = false;
              this.smoothed.isPinching = false;
              this.smoothed.pinchStrength = 0;
              if (this.handLostFrames > 20) {
                this.hasLastDorsal = false;
                this.dorsalFlipStreak = 0;
                this.lastHandCenter2D = null;
              }
            }
          }

          this.smoothed.armDetected = armFound;
          this.smoothed.detected = armFound || this.smoothed.handDetected;

          if (armFound || handFound) {
            this.drawOverlay(
              overlayCanvas,
              armFound ? pose2D ?? null : null,
              handFound ? handLm ?? null : null,
              this.smoothed.isPinching,
            );
          } else if (this.handLostFrames > 6) {
            this.clearOverlay(overlayCanvas);
          }

          const ex = this.smoothed.exactJoints;
          onFrame({
            ...this.smoothed,
            worldTarget: [...this.smoothed.worldTarget],
            armAngles: { ...this.smoothed.armAngles },
            palmUp: this.smoothed.palmUp ? [...this.smoothed.palmUp] : undefined,
            palmDorsal: this.smoothed.palmDorsal
              ? [...this.smoothed.palmDorsal]
              : undefined,
            screenNorm: [...this.smoothed.screenNorm],
            exactJoints: ex
              ? {
                  ...ex,
                  index: { ...ex.index },
                  middle: { ...ex.middle },
                  ring: { ...ex.ring },
                  pinky: { ...ex.pinky },
                }
              : undefined,
          });
        }
      } catch (err) {
        this.consecutiveDetectErrors += 1;
        if (this.consecutiveDetectErrors >= 3 && this.activeDelegate === 'GPU') {
          void this.fallbackToCpuModels();
        } else if (this.consecutiveDetectErrors === 1) {
          console.warn('Hand tracker frame warning:', err);
        }
      }

      if (this.running && sessionId === this.startSessionId) {
        this.rafId = requestAnimationFrame(loop);
      }
    };

    this.rafId = requestAnimationFrame(loop);
  }

  /**
   * With numHands: 2, selects the real foreground hand and prevents low-confidence
   * background clutter from hijacking single-hand detection.
   */
  private selectBestHandIndex(
    hands: NormalizedLandmark[][] | undefined,
    pose2D: NormalizedLandmark[] | null,
    armFound: boolean,
  ): number {
    if (!hands || hands.length === 0) return -1;
    let bestIdx = -1;
    let bestScore = -Infinity;

    const activeWristIdx = this.activeArmSide === 'right' ? 16 : 15;
    const poseWrist =
      armFound && pose2D && pose2D.length > activeWristIdx
        ? pose2D[activeWristIdx]
        : null;

    for (let i = 0; i < hands.length; i++) {
      const lm = hands[i];
      if (!lm || lm.length < 21) continue;

      const palmLen = dist3(lm[0], lm[9]);
      if (palmLen < 0.032) continue; // Ignore tiny background noise

      const cx = (lm[0].x + lm[5].x + lm[17].x) / 3;
      const cy = (lm[0].y + lm[5].y + lm[17].y) / 3;

      let score = palmLen * 4.0;
      if (poseWrist) {
        const dWrist = Math.hypot(lm[0].x - poseWrist.x, lm[0].y - poseWrist.y);
        if (dWrist < 0.25) score += (0.25 - dWrist) * 6.0;
      }
      if (this.lastHandCenter2D) {
        const dPrev = Math.hypot(
          cx - this.lastHandCenter2D.x,
          cy - this.lastHandCenter2D.y,
        );
        if (dPrev < 0.28) score += (0.28 - dPrev) * 2.5;
      }

      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    return bestIdx;
  }

  private processPoseArm(
    lm2D: NormalizedLandmark[],
    lmWorld: Landmark[] | undefined,
    dt: number,
  ): boolean {
    const lVis = Math.min(
      lm2D[11].visibility ?? 1,
      lm2D[13].visibility ?? 1,
      lm2D[15].visibility ?? 1,
    );
    const rVis = Math.min(
      lm2D[12].visibility ?? 1,
      lm2D[14].visibility ?? 1,
      lm2D[16].visibility ?? 1,
    );

    const lInBounds =
      lm2D[11].x >= -0.04 &&
      lm2D[11].x <= 1.04 &&
      lm2D[13].y <= 0.99 &&
      lm2D[15].y <= 0.99;
    const rInBounds =
      lm2D[12].x >= -0.04 &&
      lm2D[12].x <= 1.04 &&
      lm2D[14].y <= 0.99 &&
      lm2D[16].y <= 0.99;

    const lValid = lVis > 0.38 && lInBounds;
    const rValid = rVis > 0.38 && rInBounds;
    if (!lValid && !rValid) return false;

    const lLift = lm2D[11].y - lm2D[15].y + (lValid ? 0 : -5);
    const rLift = lm2D[12].y - lm2D[16].y + (rValid ? 0 : -5);
    if (this.activeArmSide === 'right') {
      if (!rValid || (lValid && lLift > rLift + 0.08)) {
        this.activeArmSide = 'left';
      }
    } else {
      if (!lValid || (rValid && rLift > lLift + 0.08)) {
        this.activeArmSide = 'right';
      }
    }

    const sIdx = this.activeArmSide === 'right' ? 12 : 11;
    const eIdx = this.activeArmSide === 'right' ? 14 : 13;
    const wIdx = this.activeArmSide === 'right' ? 16 : 15;
    const iIdx = this.activeArmSide === 'right' ? 20 : 19;

    const src = lmWorld && lmWorld.length >= 25 ? lmWorld : lm2D;
    const S = src[sIdx];
    const E = src[eIdx];
    const W = src[wIdx];
    const I = src[iIdx];

    const u = normVec({
      x: -(E.x - S.x),
      y: -(E.y - S.y),
      z: -((E.z ?? 0) - (S.z ?? 0)),
    });
    const f = normVec({
      x: -(W.x - E.x),
      y: -(W.y - E.y),
      z: -((W.z ?? 0) - (E.z ?? 0)),
    });

    const rx = -(W.x - S.x);
    const rz = Math.max(0.18, -((W.z ?? 0) - (S.z ?? 0)) + 0.24);
    const baseYaw = clamp(Math.atan2(-rz, rx), -2.75, -0.35);

    const cosY = Math.cos(baseYaw);
    const sinY = Math.sin(baseYaw);

    const uFwd = u.x * cosY - u.z * sinY;
    const uUp = u.y;
    const uSide = u.x * sinY + u.z * cosY;

    const shoulderPitch = clamp(-Math.atan2(uFwd, uUp), -2.15, 1.55);
    const shoulderAbduct = clamp(
      -Math.asin(clamp(uSide, -0.72, 0.72)) * 0.9,
      -1.1,
      1.1,
    );

    const fFwd = f.x * cosY - f.z * sinY;
    const fUp = f.y;
    const forearmPitch = -Math.atan2(fFwd, fUp);
    const elbowFlex = clamp(
      wrapSignedPi(forearmPitch - shoulderPitch),
      -2.3,
      2.3,
    );

    const wx = -(I.x - W.x);
    const wy = -(I.y - W.y);
    const wz = -((I.z ?? 0) - (W.z ?? 0));
    const wFwd = wx * cosY - wz * sinY;
    const handPitchWorld = -Math.atan2(wFwd, wy);
    const coarseWristPitch = clamp(
      wrapSignedPi(handPitchWorld - forearmPitch) * 0.55,
      -0.95,
      0.95,
    );

    const targetX = clamp((0.5 - lm2D[wIdx].x) * 3.0, -1.55, 1.55);
    const targetY = clamp(0.45 + (0.9 - lm2D[wIdx].y) * 1.9, 0.35, 2.25);
    const targetZ = clamp(0.65 + Math.max(0, rz) * 0.9, 0.45, 1.55);

    this.smoothed.armAngles.baseYaw = this.fArm.baseYaw.filter(baseYaw, dt);
    this.smoothed.armAngles.shoulderAbduct = this.fArm.shoulderAbduct.filter(
      shoulderAbduct,
      dt,
    );
    this.smoothed.armAngles.shoulderPitch = this.fArm.shoulderPitch.filter(
      shoulderPitch,
      dt,
    );
    this.smoothed.armAngles.shoulderRoll = 0;
    this.smoothed.armAngles.elbowFlex = this.fArm.elbowFlex.filter(elbowFlex, dt);

    if (!this.smoothed.handDetected) {
      this.smoothed.armAngles.wristPitch = this.fArm.wristPitch.filter(
        coarseWristPitch,
        dt,
      );
      this.smoothed.worldTarget[0] = this.fTarget[0].filter(targetX, dt);
      this.smoothed.worldTarget[1] = this.fTarget[1].filter(targetY, dt);
      this.smoothed.worldTarget[2] = this.fTarget[2].filter(targetZ, dt);
      this.smoothed.screenNorm[0] = this.fScreen[0].filter(1 - lm2D[wIdx].x, dt);
      this.smoothed.screenNorm[1] = this.fScreen[1].filter(lm2D[wIdx].y, dt);
    }

    return true;
  }

  private processHandLandmarks(
    lm2D: NormalizedLandmark[],
    lmWorld: Landmark[] | undefined,
    handednessName: string | undefined,
    pose2D: NormalizedLandmark[] | null,
    dt: number,
  ) {
    // 1. Sticky hysteresis handedness vote (adapts cleanly between Left and Right)
    let vote = handednessName === 'Right' ? -1 : handednessName === 'Left' ? 1 : 0;
    if (pose2D && pose2D.length >= 17) {
      const dRight = Math.hypot(
        lm2D[0].x - pose2D[16].x,
        lm2D[0].y - pose2D[16].y,
      );
      const dLeft = Math.hypot(
        lm2D[0].x - pose2D[15].x,
        lm2D[0].y - pose2D[15].y,
      );
      if (Math.min(dRight, dLeft) < 0.24) {
        vote = dRight <= dLeft ? 2 : -2;
      }
    }
    this.rightHandScore = clamp(this.rightHandScore + vote, -5, 5);
    const isPhysicalRight = this.rightHandScore >= 0;

    // 2. True 3D metric landmarks in mirrored coordinates
    const src = lmWorld && lmWorld.length >= 21 ? lmWorld : lm2D;
    const pts: Vec3[] = src.map(toMirroredVec);

    // 3. Stabilized 3D Palm Coordinate Basis (palmUp, splayRight, palmDorsal)
    const palmUp = normVec(subVec(pts[9], pts[0]), { x: 0, y: 1, z: 0 });
    const knuckleSpan = subVec(pts[17], pts[5]);

    const rawDorsal = isPhysicalRight
      ? crossVec(palmUp, knuckleSpan)
      : crossVec(knuckleSpan, palmUp);
    const rawDorsalLen = lenVec(rawDorsal);

    let palmDorsal: Vec3;
    if (rawDorsalLen < 0.0008 && this.hasLastDorsal) {
      const proj = dotVec(this.lastDorsal, palmUp);
      palmDorsal = normVec(
        subVec(this.lastDorsal, {
          x: palmUp.x * proj,
          y: palmUp.y * proj,
          z: palmUp.z * proj,
        }),
        { x: 0, y: 0, z: 1 },
      );
    } else {
      palmDorsal = normVec(rawDorsal, { x: 0, y: 0, z: 1 });
      // Absorb single-frame depth spikes (1-2 frames) without ever blocking real hand flips
      if (this.hasLastDorsal && dotVec(palmDorsal, this.lastDorsal) < -0.65) {
        this.dorsalFlipStreak += 1;
        if (this.dorsalFlipStreak <= 2) {
          const proj = dotVec(this.lastDorsal, palmUp);
          palmDorsal = normVec(
            subVec(this.lastDorsal, {
              x: palmUp.x * proj,
              y: palmUp.y * proj,
              z: palmUp.z * proj,
            }),
            palmDorsal,
          );
        } else {
          this.dorsalFlipStreak = 0;
        }
      } else {
        this.dorsalFlipStreak = 0;
      }
    }
    this.lastDorsal = palmDorsal;
    this.hasLastDorsal = true;

    const kProj = dotVec(knuckleSpan, palmUp);
    const splayOrtho = subVec(knuckleSpan, {
      x: palmUp.x * kProj,
      y: palmUp.y * kProj,
      z: palmUp.z * kProj,
    });
    const dProj = dotVec(splayOrtho, palmDorsal);
    const splayRight = normVec(
      subVec(splayOrtho, {
        x: palmDorsal.x * dProj,
        y: palmDorsal.y * dProj,
        z: palmDorsal.z * dProj,
      }),
      { x: 1, y: 0, z: 0 },
    );

    // 4. Individual 3D Joint Angles for all 4 fingers (MCP, PIP, DIP, Splay)
    const indexJ = computeExactFinger(pts, 5, 6, 7, 8, palmUp, splayRight, palmDorsal, -0.05);
    const middleJ = computeExactFinger(pts, 9, 10, 11, 12, palmUp, splayRight, palmDorsal, 0.0);
    const ringJ = computeExactFinger(pts, 13, 14, 15, 16, palmUp, splayRight, palmDorsal, 0.04);
    const pinkyJ = computeExactFinger(pts, 17, 18, 19, 20, palmUp, splayRight, palmDorsal, 0.1);

    // 5. Calm, calibrated 3D Thumb Kinematics
    const t0 = normVec(subVec(pts[2], pts[1]), palmUp);
    const t1 = normVec(subVec(pts[3], pts[2]), t0);
    const t2 = normVec(subVec(pts[4], pts[3]), t1);
    const thumbTipToPinky = Math.hypot(
      pts[4].x - pts[17].x,
      pts[4].y - pts[17].y,
      pts[4].z - pts[17].z,
    );
    const palmScale = Math.max(
      Math.hypot(
        pts[5].x - pts[17].x,
        pts[5].y - pts[17].y,
        pts[5].z - pts[17].z,
      ),
      0.04,
    );
    const palmarLift = -dotVec(t0, palmDorsal);
    const acrossPalm = dotVec(t0, splayRight);
    const oppositionFromTip = clamp(1 - (thumbTipToPinky / palmScale - 0.52) / 1.15, 0, 1);

    const thumbAbduct = clamp(
      0.24 + Math.max(palmarLift * 0.75, oppositionFromTip * 0.8) + clamp(acrossPalm, 0, 0.75) * 0.35,
      0.18,
      1.15,
    );
    const thumbSweep = clamp(
      0.84 - Math.max(0, acrossPalm) * 0.48 - oppositionFromTip * 0.24,
      0.26,
      0.92,
    );
    const thumbMcp = clamp(angleBetween(t0, t1) - 0.16, 0, 1.25);
    const thumbIp = clamp(angleBetween(t1, t2) - 0.14, 0, 1.35);

    const smIndex = this.fFingers.index.filter(indexJ, dt);
    const smMiddle = this.fFingers.middle.filter(middleJ, dt);
    const smRing = this.fFingers.ring.filter(ringJ, dt);
    const smPinky = this.fFingers.pinky.filter(pinkyJ, dt);

    const smThumbAbduct = this.fThumb.abduct.filter(thumbAbduct, dt);
    const smThumbSweep = this.fThumb.sweep.filter(thumbSweep, dt);
    const smThumbMcp = this.fThumb.mcp.filter(thumbMcp, dt);
    const smThumbIp = this.fThumb.ip.filter(thumbIp, dt);

    const indexCurl = fingerCurlSummary(smIndex);
    const middleCurl = fingerCurlSummary(smMiddle);
    const ringCurl = fingerCurlSummary(smRing);
    const pinkyCurl = fingerCurlSummary(smPinky);
    const thumbCurl = clamp(
      (smThumbMcp * 0.42 + smThumbIp * 0.42 + oppositionFromTip * 0.3) / 1.05,
      0,
      1,
    );

    const tipSpread2D = dist3(lm2D[8], lm2D[20]) / Math.max(dist3(lm2D[0], lm2D[9]), 0.045);
    const spread = clamp((tipSpread2D - 0.55) / 0.85, 0, 1);

    const pinchDist = dist3(lm2D[4], lm2D[8]) / Math.max(dist3(lm2D[0], lm2D[9]), 0.045);
    const pinchStrength = clamp(1 - (pinchDist - 0.16) / 0.35, 0, 1);
    const isPinching = this.smoothed.isPinching
      ? pinchDist < 0.39
      : pinchDist < 0.31;

    // 6. Softly clamped workspace 3D IK target
    const rawPalmX = (lm2D[0].x + lm2D[5].x + lm2D[17].x) / 3;
    const rawPalmY = (lm2D[0].y + lm2D[5].y + lm2D[17].y) / 3;
    this.lastHandCenter2D = { x: rawPalmX, y: rawPalmY };
    const palmX = clamp(rawPalmX, 0.04, 0.96);
    const palmY = clamp(rawPalmY, 0.04, 0.96);
    const palmSize = clamp(dist3(lm2D[0], lm2D[9]), 0.055, 0.36);

    const targetX = clamp((0.5 - palmX) * 2.9, -1.42, 1.42);
    const targetY = clamp(0.42 + (0.86 - palmY) * 1.85, 0.38, 2.15);
    const targetZ = clamp(0.9 + (palmSize - 0.18) * 3.8, 0.48, 1.48);

    const smUp = normVec(
      {
        x: this.fPalmUp[0].filter(palmUp.x, dt),
        y: this.fPalmUp[1].filter(palmUp.y, dt),
        z: this.fPalmUp[2].filter(palmUp.z, dt),
      },
      palmUp,
    );
    const smDorsalRaw = {
      x: this.fPalmDorsal[0].filter(palmDorsal.x, dt),
      y: this.fPalmDorsal[1].filter(palmDorsal.y, dt),
      z: this.fPalmDorsal[2].filter(palmDorsal.z, dt),
    };
    const smUpProj = dotVec(smDorsalRaw, smUp);
    const smDorsal = normVec(
      subVec(smDorsalRaw, {
        x: smUp.x * smUpProj,
        y: smUp.y * smUpProj,
        z: smUp.z * smUpProj,
      }),
      palmDorsal,
    );

    const wristRoll = clamp(Math.atan2(smDorsal.x, smDorsal.z), -Math.PI, Math.PI);
    const wristPitch = clamp(Math.atan2(smUp.z, smUp.y), -1.15, 1.15);
    const wristYaw = clamp(Math.atan2(-smUp.x, smUp.y), -0.85, 0.85);

    this.smoothed.handDetected = true;
    this.smoothed.worldTarget[0] = this.fTarget[0].filter(targetX, dt);
    this.smoothed.worldTarget[1] = this.fTarget[1].filter(targetY, dt);
    this.smoothed.worldTarget[2] = this.fTarget[2].filter(targetZ, dt);

    this.smoothed.screenNorm[0] = this.fScreen[0].filter(1 - palmX, dt);
    this.smoothed.screenNorm[1] = this.fScreen[1].filter(palmY, dt);
    this.smoothed.palmUp = [smUp.x, smUp.y, smUp.z];
    this.smoothed.palmDorsal = [smDorsal.x, smDorsal.y, smDorsal.z];

    this.smoothed.wristRoll = this.fArm.wristRoll.filter(wristRoll, dt);
    this.smoothed.wristPitch = this.fArm.wristPitch.filter(wristPitch, dt);
    this.smoothed.wristYaw = this.fArm.wristYaw.filter(wristYaw, dt);
    this.smoothed.armAngles.wristRoll = this.smoothed.wristRoll;
    this.smoothed.armAngles.wristPitch = this.smoothed.wristPitch;
    this.smoothed.armAngles.wristYaw = this.smoothed.wristYaw;

    this.smoothed.thumb = thumbCurl;
    this.smoothed.index = indexCurl;
    this.smoothed.middle = middleCurl;
    this.smoothed.ring = ringCurl;
    this.smoothed.pinky = pinkyCurl;
    this.smoothed.spread = spread;

    this.smoothed.exactJoints = {
      wristYaw: this.smoothed.wristYaw,
      thumbAbduct: smThumbAbduct,
      thumbSweep: smThumbSweep,
      thumbMcp: smThumbMcp,
      thumbIp: smThumbIp,
      index: smIndex,
      middle: smMiddle,
      ring: smRing,
      pinky: smPinky,
    };

    this.smoothed.isPinching = isPinching;
    this.smoothed.pinchStrength = pinchStrength;
  }

  private clearOverlay(canvas: HTMLCanvasElement | null) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  private drawOverlay(
    canvas: HTMLCanvasElement | null,
    poseLm: NormalizedLandmark[] | null,
    handLm: NormalizedLandmark[] | null,
    isPinching: boolean,
  ) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (poseLm) {
      const sL = poseLm[11];
      const sR = poseLm[12];
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo((1 - sL.x) * w, sL.y * h);
      ctx.lineTo((1 - sR.x) * w, sR.y * h);
      ctx.stroke();

      const sIdx = this.activeArmSide === 'right' ? 12 : 11;
      const eIdx = this.activeArmSide === 'right' ? 14 : 13;
      const wIdx = this.activeArmSide === 'right' ? 16 : 15;
      const pts = [poseLm[sIdx], poseLm[eIdx], poseLm[wIdx]];

      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo((1 - pts[0].x) * w, pts[0].y * h);
      ctx.lineTo((1 - pts[1].x) * w, pts[1].y * h);
      ctx.lineTo((1 - pts[2].x) * w, pts[2].y * h);
      ctx.stroke();

      for (let i = 0; i < pts.length; i++) {
        ctx.fillStyle = i === 1 ? '#22d3ee' : '#fbbf24';
        ctx.beginPath();
        ctx.arc((1 - pts[i].x) * w, pts[i].y * h, 4.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (handLm) {
      ctx.strokeStyle = isPinching ? '#f59e0b' : '#22d3ee';
      ctx.lineWidth = 1.8;
      for (const [a, b] of HAND_CONNECTIONS) {
        const pA = handLm[a];
        const pB = handLm[b];
        ctx.beginPath();
        ctx.moveTo((1 - pA.x) * w, pA.y * h);
        ctx.lineTo((1 - pB.x) * w, pB.y * h);
        ctx.stroke();
      }

      for (let i = 0; i < handLm.length; i++) {
        const p = handLm[i];
        const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        ctx.fillStyle = isTip ? '#f59e0b' : '#f8fafc';
        ctx.beginPath();
        ctx.arc((1 - p.x) * w, p.y * h, isTip ? 3 : 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  public stop() {
    this.startSessionId += 1;
    this.running = false;
    cancelAnimationFrame(this.rafId);
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
    this.lastVideoTime = -1;
    this.handLostFrames = 0;
    this.dorsalFlipStreak = 0;
    this.hasLastDorsal = false;
    this.lastHandCenter2D = null;
    this.rightHandScore = 2;
    this.consecutiveDetectErrors = 0;
    this.resetAllFilters();
    this.smoothed.detected = false;
    this.smoothed.armDetected = false;
    this.smoothed.handDetected = false;
  }

  public dispose() {
    this.stop();
    if (this.handLandmarker) {
      this.handLandmarker.close();
      this.handLandmarker = null;
    }
    if (this.poseLandmarker) {
      this.poseLandmarker.close();
      this.poseLandmarker = null;
    }
  }
}
