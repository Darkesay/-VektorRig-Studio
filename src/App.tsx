import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bone,
  Camera,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { CameraTrackerCard } from './components/CameraTrackerCard';
import { ControlDock } from './components/ControlDock';
import {
  LiveJointTelemetry,
  SnapPreviewInfo,
  Viewport3D,
  Viewport3DHandle,
} from './components/Viewport3D';
import { studioAudio } from './engine/audio';
import { HandTrackerStatus, WebcamHandTracker } from './engine/handTracker';
import { PART_CATALOG } from './engine/partCatalog';
import {
  buildPresetNodes,
  HAND_PRESET_POSES,
  loadAssemblyFromStorage,
  saveAssemblyToStorage,
} from './engine/presets';
import {
  CameraControlMode,
  CameraHandFrame,
  CameraPreset,
  ComponentKind,
  DockTab,
  FinishId,
  GaitControlState,
  HandPoseState,
  JointAxis,
  MotionKeyframe,
  PartNodeState,
  RotorControlState,
  SimulationPresetId,
  ToolMode,
} from './types/robotics';

let uidCounter = 100;
function nextPartId(kind: ComponentKind): string {
  uidCounter += 1;
  return `${kind}_${uidCounter}`;
}

export default function App() {
  const viewportRef = useRef<Viewport3DHandle | null>(null);

  const [preset, setPreset] = useState<SimulationPresetId>('arm_hand');
  const [finish, setFinish] = useState<FinishId>('titanium_silver');
  const [nodes, setNodes] = useState<PartNodeState[]>(() =>
    buildPresetNodes('arm_hand', 'titanium_silver'),
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [toolMode, setToolMode] = useState<ToolMode>('ik_target');
  const [activeTab, setActiveTab] = useState<DockTab>('build');
  const [dockCollapsed, setDockCollapsed] = useState(false);

  const [simulating, setSimulating] = useState(true);
  const [showRigOverlay, setShowRigOverlay] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [snapPreview, setSnapPreview] = useState<SnapPreviewInfo | null>(null);

  const [handPose, setHandPose] = useState<HandPoseState>({
    ...HAND_PRESET_POSES.open.pose,
  });
  const [autoWaveHand, setAutoWaveHand] = useState(false);

  const [gait, setGait] = useState<GaitControlState>({
    walking: true,
    speed: 1.0,
    strideLength: 1.0,
    liftHeight: 1.0,
  });

  const [rotor, setRotor] = useState<RotorControlState>({
    rpm: 45,
    collectivePitch: 0.2,
    cyclicTiltX: 0.14,
    cyclicTiltZ: -0.08,
  });

  const [hasSavedBuild, setHasSavedBuild] = useState<boolean>(
    () => loadAssemblyFromStorage() !== null,
  );
  const [saveStatusMessage, setSaveStatusMessage] = useState<string | null>(
    null,
  );

  // Camera Hand Tracking State
  const trackerRef = useRef<WebcamHandTracker | null>(null);
  if (!trackerRef.current) {
    trackerRef.current = new WebcamHandTracker();
  }
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [cameraMode, setCameraMode] = useState<CameraControlMode>('shadow_arm');
  const [cameraStatus, setCameraStatus] = useState<HandTrackerStatus>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraHud, setCameraHud] = useState<{
    detected: boolean;
    armDetected: boolean;
    handOnlyDetected: boolean;
    isPinching: boolean;
    screenNorm: [number, number];
  }>({
    detected: false,
    armDetected: false,
    handOnlyDetected: false,
    isPinching: false,
    screenNorm: [0.5, 0.5],
  });
  const cameraHandRef = useRef<CameraHandFrame>({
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
    isPinching: false,
    pinchStrength: 0,
  });
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const overlayElRef = useRef<HTMLCanvasElement | null>(null);
  const lastCamUiEmitRef = useRef(0);

  // Live DOF Telemetry & Motion Training Recorder
  const [telemetry, setTelemetry] = useState<LiveJointTelemetry[]>([]);
  const [recording, setRecording] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [keyframes, setKeyframes] = useState<MotionKeyframe[]>([]);
  const recordStartRef = useRef(0);
  const lastRecordTimeRef = useRef(0);

  // Palette external pointer drag state
  const paletteDragKindRef = useRef<ComponentKind | null>(null);
  const justDraggedPaletteRef = useRef(false);

  useEffect(() => {
    studioAudio.enabled = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    return () => {
      trackerRef.current?.dispose();
    };
  }, []);

  const startCameraTracking = useCallback(() => {
    const tracker = trackerRef.current;
    const vid = videoElRef.current;
    if (!tracker || !vid) return;
    setCameraError(null);
    tracker.start(
      vid,
      overlayElRef.current,
      (st, err) => {
        setCameraStatus(st);
        if (err) setCameraError(err);
      },
      (frame) => {
        cameraHandRef.current = frame;
        const now = performance.now();
        if (now - lastCamUiEmitRef.current > 60) {
          lastCamUiEmitRef.current = now;
          setCameraHud({
            detected: frame.detected,
            armDetected: frame.armDetected,
            handOnlyDetected: frame.handDetected,
            isPinching: frame.isPinching,
            screenNorm: frame.screenNorm,
          });
          if (frame.handDetected) {
            setHandPose({
              thumb: frame.thumb,
              index: frame.index,
              middle: frame.middle,
              ring: frame.ring,
              pinky: frame.pinky,
              spread: frame.spread,
              wristFlex: frame.wristPitch,
              exactJoints: frame.exactJoints,
            });
          }
        }
      },
    );
  }, []);

  const handleBindCameraElements = useCallback(
    (vid: HTMLVideoElement | null, cvs: HTMLCanvasElement | null) => {
      const prevVid = videoElRef.current;
      videoElRef.current = vid;
      overlayElRef.current = cvs;
      if (vid && vid !== prevVid) {
        startCameraTracking();
      } else if (!vid && prevVid) {
        trackerRef.current?.stop();
        setCameraStatus('idle');
      }
    },
    [startCameraTracking],
  );

  const handleToggleCamera = useCallback(() => {
    setCameraEnabled((prev) => {
      const next = !prev;
      if (next) {
        setAutoWaveHand(false);
        setSimulating(true);
        setToolMode('ik_target');
        viewportRef.current?.focusCamera('front');
      } else {
        trackerRef.current?.stop();
        cameraHandRef.current.detected = false;
        cameraHandRef.current.armDetected = false;
        cameraHandRef.current.handDetected = false;
        setCameraStatus('idle');
      }
      return next;
    });
  }, []);

  // Capture motion keyframes while training/recording
  const handleLiveTelemetry = useCallback(
    (snapshot: LiveJointTelemetry[]) => {
      setTelemetry(snapshot);
      if (recording) {
        const now = performance.now();
        if (now - lastRecordTimeRef.current >= 240) {
          lastRecordTimeRef.current = now;
          const tSec = (now - recordStartRef.current) / 1000;
          setKeyframes((prev) => [
            ...prev.slice(-119),
            {
              id: `kf_${now}`,
              timeSec: tSec,
              joints: snapshot,
              hand: { ...handPose },
            },
          ]);
        }
      }
    },
    [recording, handPose],
  );

  // Replay trained trajectory smoothly
  useEffect(() => {
    if (!replaying || keyframes.length === 0) return;
    let idx = 0;
    const timer = window.setInterval(() => {
      const kf = keyframes[idx];
      if (!kf) return;
      const degMap = new Map(kf.joints.map((j) => [j.id, j]));
      setNodes((prev) =>
        prev.map((n) => {
          const j = degMap.get(n.id);
          if (!j) return n;
          return {
            ...n,
            targetAngle: (j.angleDeg * Math.PI) / 180,
            secondaryTarget: (j.secondaryDeg * Math.PI) / 180,
          };
        }),
      );
      setHandPose({ ...kf.hand });
      idx = (idx + 1) % keyframes.length;
    }, 240);
    return () => clearInterval(timer);
  }, [replaying, keyframes]);

  // Smooth live finger wave animation when enabled
  useEffect(() => {
    if (!autoWaveHand || !simulating || cameraEnabled) return;
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = (now - start) / 1000;
      setHandPose((prev) => ({
        ...prev,
        exactJoints: undefined,
        thumb: 0.35 + 0.3 * Math.sin(t * 2.2),
        index: 0.45 + 0.42 * Math.sin(t * 2.6 + 0.2),
        middle: 0.45 + 0.42 * Math.sin(t * 2.6 + 0.7),
        ring: 0.45 + 0.42 * Math.sin(t * 2.6 + 1.2),
        pinky: 0.45 + 0.42 * Math.sin(t * 2.6 + 1.7),
        spread: 0.35 + 0.25 * Math.cos(t * 1.4),
      }));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [autoWaveHand, simulating, cameraEnabled]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const key = e.key.toLowerCase();
      if (key === 'h') {
        setDockCollapsed((c) => !c);
      } else if (key === 'd') {
        setToolMode('drag_snap');
      } else if (key === 'i') {
        setToolMode('ik_target');
      } else if (key === 'g') {
        setToolMode('move_gizmo');
      } else if (key === 'r') {
        setToolMode('rotate_gizmo');
      } else if (e.code === 'Space') {
        e.preventDefault();
        setSimulating((s) => !s);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedId) || null,
    [nodes, selectedId],
  );

  const hasHand = useMemo(
    () => nodes.some((n) => n.kind === 'bionic_hand'),
    [nodes],
  );
  const hasLegs = useMemo(
    () => nodes.some((n) => n.kind === 'mech_leg'),
    [nodes],
  );
  const hasRotor = useMemo(
    () => nodes.some((n) => n.kind === 'swashplate_rotor'),
    [nodes],
  );

  const switchPreset = useCallback(
    (nextPreset: SimulationPresetId) => {
      setPreset(nextPreset);
      setReplaying(false);
      setRecording(false);
      const nextNodes = buildPresetNodes(nextPreset, finish);
      setNodes(nextNodes);
      setSelectedId(
        nextPreset === 'arm_hand'
          ? null
          : nextNodes[nextNodes.length - 1]?.id ?? null,
      );
      if (nextPreset === 'arm_hand') {
        setToolMode('ik_target');
        setActiveTab('hand');
      } else if (nextPreset === 'mech_walker') {
        setToolMode('drag_snap');
        setActiveTab('motion');
      } else if (nextPreset === 'swashplate') {
        setToolMode('drag_snap');
        setActiveTab('motion');
      } else {
        setToolMode('drag_snap');
        setActiveTab('build');
      }
      setTimeout(() => {
        viewportRef.current?.focusCamera('perspective');
      }, 40);
    },
    [finish],
  );

  const handleFinishChange = useCallback((nextFinish: FinishId) => {
    setFinish(nextFinish);
    setNodes((prev) => prev.map((n) => ({ ...n, finish: nextFinish })));
  }, []);

  // Dragging from Build Tray onto 3D Canvas
  const handleStartPaletteDrag = useCallback(
    (kind: ComponentKind, e: React.PointerEvent) => {
      paletteDragKindRef.current = kind;
      let started = false;
      const startX = e.clientX;
      const startY = e.clientY;

      const onMove = (ev: PointerEvent) => {
        const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
        if (!started && dist > 8) {
          started = true;
          viewportRef.current?.beginPaletteDrag(kind, ev.clientX, ev.clientY);
        } else if (started) {
          viewportRef.current?.movePaletteDrag(ev.clientX, ev.clientY);
        }
      };

      const onUp = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (started) {
          justDraggedPaletteRef.current = true;
          setTimeout(() => {
            justDraggedPaletteRef.current = false;
          }, 120);
          viewportRef.current?.endPaletteDrag(ev.clientX, ev.clientY);
        }
        paletteDragKindRef.current = null;
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [],
  );

  const handleSpawnAndAttach = useCallback(
    (
      kind: ComponentKind,
      position: [number, number, number],
      snapParentId: string | null,
      snapPortId: string | null,
    ) => {
      const cat = PART_CATALOG[kind];
      const newId = nextPartId(kind);
      const newNode: PartNodeState = {
        id: newId,
        kind,
        name: cat.shortLabel,
        parentId: snapParentId,
        parentPortId: snapPortId,
        position: snapParentId ? [0, 0, 0] : position,
        rotation: [0, 0, 0],
        jointAngle: cat.defaultAngle,
        targetAngle: cat.defaultAngle,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish,
      };
      if (snapParentId) {
        studioAudio.playSnapAttach();
      } else {
        studioAudio.playSelect();
      }
      setNodes((prev) => [...prev, newNode]);
      setSelectedId(newId);
    },
    [finish],
  );

  const findOpenPort = useCallback(
    (preferredParentId?: string | null): { parentId: string; portId: string } | null => {
      const occupied = new Set<string>();
      for (const n of nodes) {
        if (n.parentId && n.parentPortId) {
          occupied.add(`${n.parentId}:${n.parentPortId}`);
        }
      }
      const candidates: PartNodeState[] = [];
      if (preferredParentId) {
        const pref = nodes.find((n) => n.id === preferredParentId);
        if (pref) candidates.push(pref);
      }
      for (let i = nodes.length - 1; i >= 0; i--) {
        if (nodes[i].id !== preferredParentId) {
          candidates.push(nodes[i]);
        }
      }
      for (const c of candidates) {
        const ports = PART_CATALOG[c.kind].outputPorts;
        for (const p of ports) {
          if (!occupied.has(`${c.id}:${p.id}`)) {
            return { parentId: c.id, portId: p.id };
          }
        }
      }
      return null;
    },
    [nodes],
  );

  const handleQuickAddPart = useCallback(
    (kind: ComponentKind) => {
      if (justDraggedPaletteRef.current) return;
      const cat = PART_CATALOG[kind];
      const newId = nextPartId(kind);
      let parentId: string | null = null;
      let parentPortId: string | null = null;
      let pos: [number, number, number] = [
        (Math.random() - 0.5) * 2.2,
        0,
        (Math.random() - 0.5) * 2.2,
      ];

      if (cat.hasInputSocket) {
        const open = findOpenPort(selectedId);
        if (open) {
          parentId = open.parentId;
          parentPortId = open.portId;
          pos = [0, 0, 0];
        } else {
          pos = [1.4, 0, 0.8];
        }
      }

      const newNode: PartNodeState = {
        id: newId,
        kind,
        name: cat.shortLabel,
        parentId,
        parentPortId,
        position: pos,
        rotation: [0, 0, 0],
        jointAngle: cat.defaultAngle,
        targetAngle: cat.defaultAngle,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish,
      };
      if (parentId) {
        studioAudio.playSnapAttach();
      } else {
        studioAudio.playSelect();
      }
      setNodes((prev) => [...prev, newNode]);
      setSelectedId(newId);
    },
    [findOpenPort, finish, selectedId],
  );

  const handleUpdateSelectedJoint = useCallback(
    (primary: number, secondary?: number) => {
      if (!selectedId) return;
      setNodes((prev) =>
        prev.map((n) =>
          n.id === selectedId
            ? {
                ...n,
                targetAngle: primary,
                secondaryTarget:
                  secondary !== undefined ? secondary : n.secondaryTarget,
              }
            : n,
        ),
      );
    },
    [selectedId],
  );

  const handleChangeSelectedAxis = useCallback(
    (axis: JointAxis) => {
      if (!selectedId) return;
      setNodes((prev) =>
        prev.map((n) =>
          n.id === selectedId ? { ...n, jointAxisOverride: axis } : n,
        ),
      );
    },
    [selectedId],
  );

  const handleDetachSelected = useCallback(() => {
    if (!selectedId) return;
    studioAudio.playDetach();
    setNodes((prev) =>
      prev.map((n) =>
        n.id === selectedId
          ? {
              ...n,
              parentId: null,
              parentPortId: null,
              position: [1.3, 0, 0.7],
              rotation: [0, 0, 0],
            }
          : n,
      ),
    );
  }, [selectedId]);

  const handleDeleteSelected = useCallback(() => {
    if (!selectedId) return;
    studioAudio.playDetach();
    setNodes((prev) => {
      const toDelete = new Set<string>([selectedId]);
      let added = true;
      while (added) {
        added = false;
        for (const n of prev) {
          if (n.parentId && toDelete.has(n.parentId) && !toDelete.has(n.id)) {
            toDelete.add(n.id);
            added = true;
          }
        }
      }
      return prev.filter((n) => !toDelete.has(n.id));
    });
    setSelectedId(null);
  }, [selectedId]);

  const handleSnapSelectedToNextPort = useCallback(() => {
    if (!selectedId) return;
    const node = nodes.find((n) => n.id === selectedId);
    if (!node || !PART_CATALOG[node.kind].hasInputSocket) return;
    const occupied = new Set<string>();
    for (const n of nodes) {
      if (n.parentId && n.parentPortId) {
        occupied.add(`${n.parentId}:${n.parentPortId}`);
      }
    }
    for (const candidate of nodes) {
      if (candidate.id === selectedId) continue;
      for (const p of PART_CATALOG[candidate.kind].outputPorts) {
        if (!occupied.has(`${candidate.id}:${p.id}`)) {
          studioAudio.playSnapAttach();
          setNodes((prev) =>
            prev.map((n) =>
              n.id === selectedId
                ? {
                    ...n,
                    parentId: candidate.id,
                    parentPortId: p.id,
                    position: [0, 0, 0],
                    rotation: [0, 0, 0],
                  }
                : n,
            ),
          );
          return;
        }
      }
    }
  }, [nodes, selectedId]);

  const handleSaveBuild = useCallback(() => {
    saveAssemblyToStorage(nodes);
    setHasSavedBuild(true);
    setSaveStatusMessage('Saved');
    setTimeout(() => setSaveStatusMessage(null), 2000);
  }, [nodes]);

  const handleLoadBuild = useCallback(() => {
    const loaded = loadAssemblyFromStorage();
    if (loaded) {
      setNodes(loaded);
      setSelectedId(loaded[loaded.length - 1]?.id ?? null);
      setPreset('custom');
      studioAudio.playSnapAttach();
    }
  }, []);

  const handleCameraPreset = useCallback((camPreset: CameraPreset) => {
    viewportRef.current?.focusCamera(camPreset);
  }, []);

  const handleToggleRecord = useCallback(() => {
    setReplaying(false);
    setRecording((prev) => {
      if (!prev) {
        recordStartRef.current = performance.now();
        lastRecordTimeRef.current = 0;
        setKeyframes([]);
      }
      return !prev;
    });
  }, []);

  const handleToggleReplay = useCallback(() => {
    setRecording(false);
    if (replaying) {
      setReplaying(false);
    } else if (keyframes.length > 0) {
      setCameraEnabled(false);
      trackerRef.current?.stop();
      cameraHandRef.current.detected = false;
      setSimulating(true);
      setReplaying(true);
    }
  }, [replaying, keyframes.length]);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#14171e] text-slate-100">
      {/* Unobstructed Full-Viewport 3D Canvas */}
      <Viewport3D
        ref={viewportRef}
        nodes={nodes}
        selectedId={selectedId}
        toolMode={toolMode}
        simulating={simulating}
        showRigOverlay={showRigOverlay}
        handPose={handPose}
        gait={gait}
        rotor={rotor}
        finish={finish}
        cameraControlEnabled={cameraEnabled}
        cameraControlMode={cameraMode}
        cameraHandRef={cameraHandRef}
        onSelectPart={setSelectedId}
        onCommitNodes={setNodes}
        onSpawnAndAttach={handleSpawnAndAttach}
        onSnapHoverChange={setSnapPreview}
        onLiveTelemetry={handleLiveTelemetry}
      />

      {/* Top-Left Compact Webcam Arm & Hand Skeleton Monitor */}
      <CameraTrackerCard
        enabled={cameraEnabled}
        mode={cameraMode}
        status={cameraStatus}
        errorMsg={cameraError}
        handDetected={cameraHud.detected}
        armDetected={cameraHud.armDetected}
        handOnlyDetected={cameraHud.handOnlyDetected}
        isPinching={cameraHud.isPinching}
        screenNorm={cameraHud.screenNorm}
        onModeChange={setCameraMode}
        onClose={handleToggleCamera}
        onBindElements={handleBindCameraElements}
        onRetry={startCameraTracking}
        trackerInstance={trackerRef.current}
      />

      {/* Minimal Top Bar Contract (3 zones, single line, solid backing over WebGL) */}
      <header className="fixed top-0 inset-x-0 z-20 flex items-center justify-between gap-8 px-6 py-3 bg-[#151922]/92 border-b border-slate-800/80">
        {/* Zone 1: Single Brand Wordmark */}
        <div className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
          VektorRig
        </div>

        {/* Zone 2: Assembly Presets */}
        <nav className="flex items-center gap-5 overflow-x-auto">
          {(
            [
              { id: 'arm_hand', label: 'Arm & Hand' },
              { id: 'mech_walker', label: 'Mech Walker' },
              { id: 'swashplate', label: 'Swashplate Rotor' },
              { id: 'custom', label: 'Custom Build' },
            ] as Array<{ id: SimulationPresetId; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => switchPreset(item.id)}
              className={`text-sm font-medium pb-0.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                preset === item.id
                  ? 'border-amber-400 text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Hand Camera + Simulation Action + Compact View Icons */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleToggleCamera}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              cameraEnabled
                ? 'bg-cyan-500 border-cyan-400 text-slate-950'
                : 'bg-[#1e2430] border-slate-700/70 text-slate-200 hover:text-white hover:border-cyan-500/60'
            }`}
            title="Use your system camera to track your full arm, shoulder, elbow, wrist, and fingers live"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>{cameraEnabled ? 'Camera On' : 'Arm Camera'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowRigOverlay((r) => !r)}
            className={`p-2 rounded-lg border transition-colors cursor-pointer ${
              showRigOverlay
                ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                : 'bg-[#1e2430] border-slate-700/70 text-slate-400 hover:text-slate-200'
            }`}
            title="Toggle Rig & Bone Overlay"
            aria-label="Toggle Rig & Bone Overlay"
          >
            <Bone className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setSoundEnabled((s) => !s)}
            className="p-2 rounded-lg bg-[#1e2430] border border-slate-700/70 text-slate-300 hover:text-white transition-colors cursor-pointer"
            title="Toggle Snap & Servo Audio"
            aria-label="Toggle Audio"
          >
            {soundEnabled ? (
              <Volume2 className="w-4 h-4 text-amber-400" />
            ) : (
              <VolumeX className="w-4 h-4 text-slate-500" />
            )}
          </button>
          <button
            type="button"
            onClick={() => switchPreset(preset)}
            className="p-2 rounded-lg bg-[#1e2430] border border-slate-700/70 text-slate-300 hover:text-white transition-colors cursor-pointer"
            title="Reset Assembly"
            aria-label="Reset Assembly"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setSimulating((s) => !s)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              simulating
                ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
            }`}
          >
            {simulating ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                <span>Simulate</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Collapsible Bottom Control Dock (Zero Center Occlusion) */}
      <ControlDock
        collapsed={dockCollapsed}
        onToggleCollapse={() => setDockCollapsed((c) => !c)}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        toolMode={toolMode}
        onToolModeChange={setToolMode}
        nodes={nodes}
        selectedNode={selectedNode}
        snapPreview={snapPreview}
        simulating={simulating}
        onToggleSimulating={() => setSimulating((s) => !s)}
        showRigOverlay={showRigOverlay}
        onToggleRigOverlay={() => setShowRigOverlay((r) => !r)}
        soundEnabled={soundEnabled}
        onToggleSound={() => setSoundEnabled((s) => !s)}
        finish={finish}
        onFinishChange={handleFinishChange}
        handPose={handPose}
        onHandPoseChange={(next) => {
          setAutoWaveHand(false);
          setHandPose(next);
        }}
        autoWaveHand={autoWaveHand}
        onToggleAutoWave={() => setAutoWaveHand((w) => !w)}
        gait={gait}
        onGaitChange={setGait}
        rotor={rotor}
        onRotorChange={setRotor}
        hasHand={hasHand}
        hasLegs={hasLegs}
        hasRotor={hasRotor}
        onStartPaletteDrag={handleStartPaletteDrag}
        onQuickAddPart={handleQuickAddPart}
        onUpdateSelectedJoint={handleUpdateSelectedJoint}
        onChangeSelectedAxis={handleChangeSelectedAxis}
        onDetachSelected={handleDetachSelected}
        onDeleteSelected={handleDeleteSelected}
        onSnapSelectedToNextPort={handleSnapSelectedToNextPort}
        onCameraPreset={handleCameraPreset}
        onSaveBuild={handleSaveBuild}
        onLoadBuild={handleLoadBuild}
        hasSavedBuild={hasSavedBuild}
        saveStatusMessage={saveStatusMessage}
        telemetry={telemetry}
        recording={recording}
        replaying={replaying}
        keyframes={keyframes}
        onToggleRecord={handleToggleRecord}
        onToggleReplay={handleToggleReplay}
        onClearKeyframes={() => {
          setReplaying(false);
          setKeyframes([]);
        }}
      />
    </div>
  );
}
