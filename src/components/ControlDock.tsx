import React from 'react';
import {
  Anchor,
  Bone,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Hand,
  Link2Off,
  Magnet,
  Move,
  Palette,
  Play,
  Pause,
  RotateCw,
  Save,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { CATALOG_ORDER, PART_CATALOG } from '../engine/partCatalog';
import { HAND_PRESET_POSES } from '../engine/presets';
import {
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
  ToolMode,
} from '../types/robotics';
import { TelemetryCodeTab } from './TelemetryCodeTab';
import { LiveJointTelemetry, SnapPreviewInfo } from './Viewport3D';

interface ControlDockProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  activeTab: DockTab;
  onTabChange: (tab: DockTab) => void;
  toolMode: ToolMode;
  onToolModeChange: (mode: ToolMode) => void;
  nodes: PartNodeState[];
  selectedNode: PartNodeState | null;
  snapPreview: SnapPreviewInfo | null;
  simulating: boolean;
  onToggleSimulating: () => void;
  showRigOverlay: boolean;
  onToggleRigOverlay: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  finish: FinishId;
  onFinishChange: (finish: FinishId) => void;
  handPose: HandPoseState;
  onHandPoseChange: (next: HandPoseState) => void;
  autoWaveHand: boolean;
  onToggleAutoWave: () => void;
  gait: GaitControlState;
  onGaitChange: (next: GaitControlState) => void;
  rotor: RotorControlState;
  onRotorChange: (next: RotorControlState) => void;
  hasHand: boolean;
  hasLegs: boolean;
  hasRotor: boolean;
  onStartPaletteDrag: (kind: ComponentKind, e: React.PointerEvent) => void;
  onQuickAddPart: (kind: ComponentKind) => void;
  onUpdateSelectedJoint: (primary: number, secondary?: number) => void;
  onChangeSelectedAxis: (axis: JointAxis) => void;
  onDetachSelected: () => void;
  onDeleteSelected: () => void;
  onSnapSelectedToNextPort: () => void;
  onCameraPreset: (preset: CameraPreset) => void;
  onSaveBuild: () => void;
  onLoadBuild: () => void;
  hasSavedBuild: boolean;
  saveStatusMessage: string | null;
  telemetry: LiveJointTelemetry[];
  recording: boolean;
  replaying: boolean;
  keyframes: MotionKeyframe[];
  onToggleRecord: () => void;
  onToggleReplay: () => void;
  onClearKeyframes: () => void;
}

const FINISH_SWATCHES: Array<{ id: FinishId; label: string; hex: string }> = [
  { id: 'titanium_silver', label: 'CAD Silver', hex: '#d0d7e2' },
  { id: 'bronze_mech', label: 'Bronze Mech', hex: '#b68d56' },
  { id: 'olive_tactical', label: 'Olive Alloy', hex: '#5f7356' },
  { id: 'cobalt_industrial', label: 'Cobalt Steel', hex: '#3b6ca8' },
];

export const ControlDock: React.FC<ControlDockProps> = ({
  collapsed,
  onToggleCollapse,
  activeTab,
  onTabChange,
  toolMode,
  onToolModeChange,
  nodes,
  selectedNode,
  snapPreview,
  simulating,
  onToggleSimulating,
  showRigOverlay,
  onToggleRigOverlay,
  soundEnabled,
  onToggleSound,
  finish,
  onFinishChange,
  handPose,
  onHandPoseChange,
  autoWaveHand,
  onToggleAutoWave,
  gait,
  onGaitChange,
  rotor,
  onRotorChange,
  hasHand,
  hasLegs,
  hasRotor,
  onStartPaletteDrag,
  onQuickAddPart,
  onUpdateSelectedJoint,
  onChangeSelectedAxis,
  onDetachSelected,
  onDeleteSelected,
  onSnapSelectedToNextPort,
  onCameraPreset,
  onSaveBuild,
  onLoadBuild,
  hasSavedBuild,
  saveStatusMessage,
  telemetry,
  recording,
  replaying,
  keyframes,
  onToggleRecord,
  onToggleReplay,
  onClearKeyframes,
}) => {
  const selectedCat = selectedNode ? PART_CATALOG[selectedNode.kind] : null;
  const radToDeg = (r: number) => Math.round((r * 180) / Math.PI);

  return (
    <div
      className="fixed bottom-4 left-1/2 z-20 w-[min(940px,94vw)] transition-transform duration-200 ease-out"
      style={{
        transform: collapsed
          ? 'translate(-50%, calc(100% - 34px))'
          : 'translate(-50%, 0)',
      }}
    >
      {/* Top Collapse Handle */}
      <div className="flex items-center justify-center gap-2 mb-1">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-t-lg bg-[#1c212c] border border-b-0 border-slate-700/70 text-xs font-medium text-slate-200 hover:text-white hover:bg-[#232937] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          title="Toggle Control Dock (H)"
        >
          {collapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5 text-amber-400" />
              <span>Show Controls</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5 text-amber-400" />
              <span>Hide Controls</span>
            </>
          )}
        </button>

        {snapPreview && (
          <div className="px-3 py-1 rounded-md bg-amber-500/95 text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0">
            Drop to Snap: {snapPreview.targetLabel}
          </div>
        )}
      </div>

      {/* Main Solid-Dark Studio Dock (Zero backdrop-blur over WebGL) */}
      <div className="rounded-xl bg-[#1a1f29]/95 border border-slate-700/70 shadow-2xl overflow-hidden">
        {/* Dock Header Bar: Tabs + Quick Tool Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-700/60 bg-[#151922]">
          {/* Section Tabs */}
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'build', label: 'Build & Attach' },
                { id: 'joint', label: 'Joints & Gizmo' },
                { id: 'hand', label: 'Hand & Fingers' },
                { id: 'motion', label: 'Gait & Rotor' },
                { id: 'code', label: 'DOF & Code' },
                { id: 'view', label: 'Camera & Rig' },
              ] as Array<{ id: DockTab; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onTabChange(t.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === t.id
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Direct Interaction Mode Controls */}
          <div className="flex items-center gap-1 bg-[#1e2430] p-0.5 rounded-lg border border-slate-700/60">
            <button
              type="button"
              onClick={() => onToolModeChange('drag_snap')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                toolMode === 'drag_snap'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
              title="Drag parts and magnetically snap to open sockets (D)"
            >
              <Magnet className="w-3.5 h-3.5" />
              <span>Drag &amp; Snap</span>
            </button>
            <button
              type="button"
              onClick={() => onToolModeChange('ik_target')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                toolMode === 'ik_target'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
              title="Grab 3D IK target sphere to pull the arm realistically (I)"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>IK Target</span>
            </button>
            <button
              type="button"
              onClick={() => onToolModeChange('move_gizmo')}
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                toolMode === 'move_gizmo'
                  ? 'bg-slate-200 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
              title="Move selected root gizmo (G)"
            >
              <Move className="w-3.5 h-3.5" />
              <span>Move</span>
            </button>
            <button
              type="button"
              onClick={() => onToolModeChange('rotate_gizmo')}
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                toolMode === 'rotate_gizmo'
                  ? 'bg-slate-200 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
              title="Rotate selected joint gizmo (R)"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Rotate</span>
            </button>
          </div>
        </div>

        {/* Tab Body */}
        <div className="p-3">
          {activeTab === 'build' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  Drag any component directly onto the 3D scene to snap into glowing ports, or click to attach automatically.
                </span>
                <span className="font-mono-tabular text-slate-300 whitespace-nowrap">
                  {nodes.length} {nodes.length === 1 ? 'part' : 'parts'} active
                </span>
              </div>

              <div className="flex items-stretch gap-2 overflow-x-auto pb-1 studio-scroll">
                {CATALOG_ORDER.map((kind) => {
                  const item = PART_CATALOG[kind];
                  return (
                    <div
                      key={kind}
                      onPointerDown={(e) => {
                        if (e.button === 0) {
                          onStartPaletteDrag(kind, e);
                        }
                      }}
                      onClick={() => onQuickAddPart(kind)}
                      className="group flex flex-col justify-between min-w-[126px] max-w-[136px] p-2.5 rounded-lg bg-[#222836] hover:bg-[#2a3142] border border-slate-700/70 hover:border-amber-400/70 cursor-grab active:cursor-grabbing transition-colors shrink-0"
                      title={item.description}
                    >
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <span className="text-[11px] font-medium text-amber-400/90">
                          {item.category}
                        </span>
                        <span className="text-[10px] font-mono-tabular text-slate-400">
                          {item.outputPorts.length > 0
                            ? `${item.outputPorts.length} port${item.outputPorts.length > 1 ? 's' : ''}`
                            : 'Tip'}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-slate-100 leading-tight mb-1 truncate">
                        {item.shortLabel}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {item.hasInputSocket ? 'Snaps to socket' : 'Floor anchor'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'joint' && (
            <div className="space-y-3">
              {selectedNode && selectedCat ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-white text-sm">
                        {selectedNode.name}
                      </span>
                      <span className="text-slate-500">·</span>
                      <span className="text-slate-400">
                        {selectedNode.parentId
                          ? 'Attached to parent port'
                          : 'Root assembly anchor'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {selectedCat.hasInputSocket && !selectedNode.parentId && (
                        <button
                          type="button"
                          onClick={onSnapSelectedToNextPort}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Anchor className="w-3.5 h-3.5" />
                          <span>Snap to Open Port</span>
                        </button>
                      )}
                      {selectedNode.parentId && (
                        <button
                          type="button"
                          onClick={onDetachSelected}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#252c3b] text-slate-200 hover:bg-[#313a4e] text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Link2Off className="w-3.5 h-3.5" />
                          <span>Detach</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onDeleteSelected}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-rose-950/70 text-rose-200 hover:bg-rose-900 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-300 font-medium">
                          {selectedCat.jointLabel}
                        </span>
                        <span className="font-mono-tabular text-amber-400">
                          {radToDeg(selectedNode.targetAngle)}°
                        </span>
                      </div>
                      <input
                        type="range"
                        className="w-full studio-slider"
                        min={selectedCat.jointMin}
                        max={selectedCat.jointMax}
                        step={0.01}
                        value={selectedNode.targetAngle}
                        onChange={(e) =>
                          onUpdateSelectedJoint(parseFloat(e.target.value))
                        }
                      />
                    </div>

                    {selectedCat.secondaryLabel &&
                      selectedCat.secondaryMin !== undefined &&
                      selectedCat.secondaryMax !== undefined && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-300 font-medium">
                              {selectedCat.secondaryLabel}
                            </span>
                            <span className="font-mono-tabular text-cyan-400">
                              {radToDeg(selectedNode.secondaryTarget)}°
                            </span>
                          </div>
                          <input
                            type="range"
                            className="w-full studio-slider"
                            min={selectedCat.secondaryMin}
                            max={selectedCat.secondaryMax}
                            step={0.01}
                            value={selectedNode.secondaryTarget}
                            onChange={(e) =>
                              onUpdateSelectedJoint(
                                selectedNode.targetAngle,
                                parseFloat(e.target.value),
                              )
                            }
                          />
                        </div>
                      )}
                  </div>

                  {/* Hinge Axis Choice */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800">
                    <span className="text-xs text-slate-400">Hinge Axis:</span>
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'x', label: 'Roll (X)' },
                          { id: 'y', label: 'Yaw (Y)' },
                          { id: 'z', label: 'Pitch (Z)' },
                        ] as Array<{ id: JointAxis; label: string }>
                      ).map((ax) => {
                        const activeAxis =
                          selectedNode.jointAxisOverride || selectedCat.jointAxis;
                        return (
                          <button
                            key={ax.id}
                            type="button"
                            onClick={() => onChangeSelectedAxis(ax.id)}
                            className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                              activeAxis === ax.id
                                ? 'bg-cyan-500 text-slate-950 font-semibold'
                                : 'bg-[#232938] text-slate-300 hover:text-white'
                            }`}
                          >
                            {ax.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between py-2 text-xs text-slate-400">
                  <span>
                    Click any component in the 3D viewport to inspect its joint limits, snap-attach, or rotate directly.
                  </span>
                  <button
                    type="button"
                    onClick={() => onToolModeChange('ik_target')}
                    className="px-3 py-1.5 rounded-md bg-amber-500 text-slate-950 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Pull IK Target
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'hand' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {Object.entries(HAND_PRESET_POSES).map(([key, preset]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onHandPoseChange({ ...preset.pose })}
                      className="px-2.5 py-1 rounded-md bg-[#232938] hover:bg-[#2d3548] text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={onToggleAutoWave}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      autoWaveHand
                        ? 'bg-cyan-500 text-slate-950 font-semibold'
                        : 'bg-[#232938] text-slate-300 hover:text-white'
                    }`}
                  >
                    Live Finger Wave
                  </button>
                </div>

                {!hasHand && (
                  <button
                    type="button"
                    onClick={() => onQuickAddPart('bionic_hand')}
                    className="flex items-center gap-1.5 px-3 py-1 rounded-md bg-amber-500 text-slate-950 text-xs font-semibold hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Hand className="w-3.5 h-3.5" />
                    <span>Attach 5-Finger Hand</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-3">
                {(
                  [
                    { key: 'thumb', label: 'Thumb', min: 0, max: 1 },
                    { key: 'index', label: 'Index', min: 0, max: 1 },
                    { key: 'middle', label: 'Middle', min: 0, max: 1 },
                    { key: 'ring', label: 'Ring', min: 0, max: 1 },
                    { key: 'pinky', label: 'Pinky', min: 0, max: 1 },
                    { key: 'spread', label: 'Spread', min: 0, max: 1 },
                    { key: 'wristFlex', label: 'Wrist', min: -0.9, max: 0.9 },
                  ] as Array<{
                    key: 'thumb' | 'index' | 'middle' | 'ring' | 'pinky' | 'spread' | 'wristFlex';
                    label: string;
                    min: number;
                    max: number;
                  }>
                ).map((item) => (
                  <div key={item.key} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300 font-medium">
                        {item.label}
                      </span>
                      <span className="font-mono-tabular text-amber-400">
                        {item.key === 'wristFlex'
                          ? `${radToDeg(handPose[item.key])}°`
                          : `${Math.round(handPose[item.key] * 100)}%`}
                      </span>
                    </div>
                    <input
                      type="range"
                      className="w-full studio-slider"
                      min={item.min}
                      max={item.max}
                      step={0.01}
                      value={handPose[item.key]}
                      onChange={(e) =>
                        onHandPoseChange({
                          ...handPose,
                          exactJoints: undefined,
                          [item.key]: parseFloat(e.target.value),
                        })
                      }
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'motion' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Mech Leg Gait Controls */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-200">
                    Quadruped Mech Gait
                  </span>
                  <div className="flex items-center gap-2">
                    {!hasLegs && (
                      <button
                        type="button"
                        onClick={() => onQuickAddPart('mech_leg')}
                        className="px-2 py-1 rounded bg-[#252c3b] hover:bg-[#313a4e] text-[11px] text-amber-300 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Add Mech Leg
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        onGaitChange({ ...gait, walking: !gait.walking })
                      }
                      className={`px-2.5 py-1 rounded text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                        gait.walking
                          ? 'bg-cyan-500 text-slate-950'
                          : 'bg-[#252c3b] text-slate-300'
                      }`}
                    >
                      {gait.walking ? 'Walking Active' : 'Enable Walk'}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>Speed</span>
                      <span className="font-mono-tabular text-slate-200">
                        {gait.speed.toFixed(1)}x
                      </span>
                    </div>
                    <input
                      type="range"
                      className="w-full studio-slider"
                      min={0.2}
                      max={2.4}
                      step={0.1}
                      value={gait.speed}
                      onChange={(e) =>
                        onGaitChange({
                          ...gait,
                          speed: parseFloat(e.target.value),
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>Stride</span>
                      <span className="font-mono-tabular text-slate-200">
                        {Math.round(gait.strideLength * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      className="w-full studio-slider"
                      min={0.3}
                      max={1.4}
                      step={0.05}
                      value={gait.strideLength}
                      onChange={(e) =>
                        onGaitChange({
                          ...gait,
                          strideLength: parseFloat(e.target.value),
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>Foot Lift</span>
                      <span className="font-mono-tabular text-slate-200">
                        {Math.round(gait.liftHeight * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      className="w-full studio-slider"
                      min={0.3}
                      max={1.5}
                      step={0.05}
                      value={gait.liftHeight}
                      onChange={(e) =>
                        onGaitChange({
                          ...gait,
                          liftHeight: parseFloat(e.target.value),
                        })
                      }
                    />
                  </div>
                </div>
              </div>

              {/* Swashplate Rotor Controls */}
              <div className="space-y-2 md:border-l md:border-slate-700/60 md:pl-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-200">
                    Swashplate Cyclic &amp; Collective
                  </span>
                  {!hasRotor && (
                    <button
                      type="button"
                      onClick={() => onQuickAddPart('swashplate_rotor')}
                      className="px-2 py-1 rounded bg-[#252c3b] hover:bg-[#313a4e] text-[11px] text-cyan-300 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Spawn Rotor
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>RPM</span>
                      <span className="font-mono-tabular text-slate-200">
                        {rotor.rpm}
                      </span>
                    </div>
                    <input
                      type="range"
                      className="w-full studio-slider"
                      min={0}
                      max={180}
                      step={5}
                      value={rotor.rpm}
                      onChange={(e) =>
                        onRotorChange({
                          ...rotor,
                          rpm: parseInt(e.target.value, 10),
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>Collective</span>
                      <span className="font-mono-tabular text-slate-200">
                        {Math.round(rotor.collectivePitch * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      className="w-full studio-slider"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={rotor.collectivePitch}
                      onChange={(e) =>
                        onRotorChange({
                          ...rotor,
                          collectivePitch: parseFloat(e.target.value),
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>Tilt X</span>
                      <span className="font-mono-tabular text-slate-200">
                        {radToDeg(rotor.cyclicTiltX)}°
                      </span>
                    </div>
                    <input
                      type="range"
                      className="w-full studio-slider"
                      min={-0.35}
                      max={0.35}
                      step={0.02}
                      value={rotor.cyclicTiltX}
                      onChange={(e) =>
                        onRotorChange({
                          ...rotor,
                          cyclicTiltX: parseFloat(e.target.value),
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>Tilt Z</span>
                      <span className="font-mono-tabular text-slate-200">
                        {radToDeg(rotor.cyclicTiltZ)}°
                      </span>
                    </div>
                    <input
                      type="range"
                      className="w-full studio-slider"
                      min={-0.35}
                      max={0.35}
                      step={0.02}
                      value={rotor.cyclicTiltZ}
                      onChange={(e) =>
                        onRotorChange({
                          ...rotor,
                          cyclicTiltZ: parseFloat(e.target.value),
                        })
                      }
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'code' && (
            <TelemetryCodeTab
              telemetry={telemetry}
              handPose={handPose}
              hasHand={hasHand}
              recording={recording}
              replaying={replaying}
              keyframes={keyframes}
              onToggleRecord={onToggleRecord}
              onToggleReplay={onToggleReplay}
              onClearKeyframes={onClearKeyframes}
            />
          )}

          {activeTab === 'view' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Camera Views */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-slate-400 mr-1">Camera:</span>
                {(
                  [
                    { id: 'perspective', label: '3D Orbit' },
                    { id: 'front', label: 'Front' },
                    { id: 'side', label: 'Side' },
                    { id: 'top', label: 'Top' },
                    { id: 'focus', label: 'Focus Part' },
                  ] as Array<{ id: CameraPreset; label: string }>
                ).map((cam) => (
                  <button
                    key={cam.id}
                    type="button"
                    onClick={() => onCameraPreset(cam.id)}
                    className="px-2.5 py-1 rounded-md bg-[#232938] hover:bg-[#2d3548] text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {cam.label}
                  </button>
                ))}
              </div>

              {/* Material Finishes */}
              <div className="flex items-center gap-2">
                <Palette className="w-3.5 h-3.5 text-slate-400" />
                {FINISH_SWATCHES.map((sw) => (
                  <button
                    key={sw.id}
                    type="button"
                    onClick={() => onFinishChange(sw.id)}
                    className={`w-6 h-6 rounded-md border-2 transition-transform cursor-pointer ${
                      finish === sw.id
                        ? 'border-white scale-110'
                        : 'border-slate-600 hover:scale-105'
                    }`}
                    style={{ backgroundColor: sw.hex }}
                    title={sw.label}
                    aria-label={sw.label}
                  />
                ))}
              </div>

              {/* Rig Overlay, Audio, Save & Load */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={onToggleSimulating}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#232938] hover:bg-[#2d3548] text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {simulating ? (
                    <>
                      <Pause className="w-3.5 h-3.5 text-amber-400" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Play</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onToggleRigOverlay}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                    showRigOverlay
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : 'bg-[#232938] text-slate-300'
                  }`}
                >
                  <Bone className="w-3.5 h-3.5" />
                  <span>Rig Bones</span>
                </button>
                <button
                  type="button"
                  onClick={onToggleSound}
                  className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#232938] hover:bg-[#2d3548] text-xs text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                  title="Toggle mechanical snap audio"
                >
                  {soundEnabled ? (
                    <Volume2 className="w-3.5 h-3.5 text-amber-400" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5 text-slate-500" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={onSaveBuild}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#232938] hover:bg-[#2d3548] text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5 text-amber-400" />
                  <span>Save</span>
                </button>
                {hasSavedBuild && (
                  <button
                    type="button"
                    onClick={onLoadBuild}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#232938] hover:bg-[#2d3548] text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Load</span>
                  </button>
                )}
                {saveStatusMessage && (
                  <span className="text-[11px] text-emerald-400 font-medium">
                    {saveStatusMessage}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
