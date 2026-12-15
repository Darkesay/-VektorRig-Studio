export type ComponentKind =
  | 'base_turret'
  | 'shoulder_servo'
  | 'upper_boom'
  | 'elbow_clevis'
  | 'forearm_cuff'
  | 'bionic_hand'
  | 'gripper_claw'
  | 'mech_leg'
  | 'swashplate_rotor';

export type FinishId =
  | 'bronze_mech'
  | 'titanium_silver'
  | 'olive_tactical'
  | 'cobalt_industrial';

export type JointAxis = 'x' | 'y' | 'z';

export interface PortDef {
  id: string;
  label: string;
  localPosition: [number, number, number];
  /** Unit direction vector pointing outward along the mounting axis */
  localDirection: [number, number, number];
  /** Quaternion euler alignment [rx, ry, rz] applied to an attached child */
  childRotation: [number, number, number];
}

export interface CatalogItem {
  kind: ComponentKind;
  name: string;
  shortLabel: string;
  category: 'Base' | 'Actuator' | 'Linkage' | 'End-Effector' | 'Specialty';
  description: string;
  jointLabel: string;
  jointAxis: JointAxis;
  jointMin: number;
  jointMax: number;
  defaultAngle: number;
  secondaryLabel?: string;
  secondaryMin?: number;
  secondaryMax?: number;
  canBeRoot: boolean;
  hasInputSocket: boolean;
  outputPorts: PortDef[];
}

export interface PartNodeState {
  id: string;
  kind: ComponentKind;
  name: string;
  parentId: string | null;
  parentPortId: string | null;
  position: [number, number, number];
  rotation: [number, number, number];
  jointAngle: number;
  targetAngle: number;
  secondaryAngle: number;
  secondaryTarget: number;
  jointAxisOverride?: JointAxis;
  finish: FinishId;
}

export interface ExactFingerJoints {
  /** MCP flexion [rad, positive = curl into palm] */
  mcp: number;
  /** PIP flexion [rad, positive = curl into palm] */
  pip: number;
  /** DIP flexion [rad, positive = curl into palm] */
  dip: number;
  /** Individual lateral splay [rad, negative = toward thumb, positive = toward pinky] */
  splay: number;
}

export interface ExactHandJoints {
  /** Radial/ulnar wrist deviation [rad] */
  wristYaw: number;
  /** Thumb opposition rotation across palm [rad] */
  thumbAbduct: number;
  /** Thumb lateral spread away from index [rad] */
  thumbSweep: number;
  /** Thumb MCP flexion [rad] */
  thumbMcp: number;
  /** Thumb IP flexion [rad] */
  thumbIp: number;
  index: ExactFingerJoints;
  middle: ExactFingerJoints;
  ring: ExactFingerJoints;
  pinky: ExactFingerJoints;
}

export interface HandPoseState {
  thumb: number;
  index: number;
  middle: number;
  ring: number;
  pinky: number;
  spread: number;
  wristFlex: number;
  exactJoints?: ExactHandJoints;
}

export interface RotorControlState {
  rpm: number;
  collectivePitch: number;
  cyclicTiltX: number;
  cyclicTiltZ: number;
}

export interface GaitControlState {
  walking: boolean;
  speed: number;
  strideLength: number;
  liftHeight: number;
}

export type SimulationPresetId =
  | 'arm_hand'
  | 'mech_walker'
  | 'swashplate'
  | 'custom';

export type ToolMode =
  | 'drag_snap'
  | 'move_gizmo'
  | 'rotate_gizmo'
  | 'ik_target';

export type CameraPreset =
  | 'perspective'
  | 'front'
  | 'side'
  | 'top'
  | 'focus';

export type DockTab = 'build' | 'joint' | 'hand' | 'motion' | 'code' | 'view';

export type CameraControlMode = 'shadow_arm' | 'pinch_grab';

export interface CameraHandFrame {
  detected: boolean;
  armDetected: boolean;
  handDetected: boolean;
  /** Normalized 3D wrist target coordinates mapped to robot workspace */
  worldTarget: [number, number, number];
  /** Direct anatomical arm joint angles computed from 3D Pose landmarks (radians) */
  armAngles: {
    baseYaw: number;
    shoulderAbduct: number;
    shoulderPitch: number;
    shoulderRoll: number;
    elbowFlex: number;
    wristPitch: number;
    wristRoll: number;
    wristYaw: number;
  };
  /** World-space 3D palm basis vectors (mirrored robot coordinates) */
  palmUp?: [number, number, number];
  palmDorsal?: [number, number, number];
  /** Normalized screen coordinates [0..1, 0..1] for cursor/pinch picking */
  screenNorm: [number, number];
  /** Wrist orientation */
  wristPitch: number;
  wristRoll: number;
  wristYaw: number;
  /** Finger curl values [0..1] */
  thumb: number;
  index: number;
  middle: number;
  ring: number;
  pinky: number;
  spread: number;
  /** Exact per-joint 3D finger & thumb angles when camera hand is locked */
  exactJoints?: ExactHandJoints;
  /** Pinch gesture state */
  isPinching: boolean;
  pinchStrength: number;
}

export interface MotionKeyframe {
  id: string;
  timeSec: number;
  joints: Array<{
    id: string;
    name: string;
    axis: JointAxis;
    angleDeg: number;
    secondaryDeg: number;
  }>;
  hand: HandPoseState;
}
