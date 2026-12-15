import {
  FinishId,
  HandPoseState,
  PartNodeState,
  SimulationPresetId,
} from '../types/robotics';

export const HAND_PRESET_POSES: Record<
  string,
  { label: string; pose: HandPoseState }
> = {
  open: {
    label: 'Open Palm',
    pose: {
      thumb: 0.08,
      index: 0.06,
      middle: 0.06,
      ring: 0.08,
      pinky: 0.1,
      spread: 0.55,
      wristFlex: 0,
    },
  },
  grip: {
    label: 'Power Grip',
    pose: {
      thumb: 0.85,
      index: 0.92,
      middle: 0.94,
      ring: 0.95,
      pinky: 0.96,
      spread: 0.05,
      wristFlex: -0.1,
    },
  },
  pinch: {
    label: 'Precision Pinch',
    pose: {
      thumb: 0.72,
      index: 0.68,
      middle: 0.15,
      ring: 0.18,
      pinky: 0.22,
      spread: 0.2,
      wristFlex: 0.08,
    },
  },
  point: {
    label: 'Index Point',
    pose: {
      thumb: 0.75,
      index: 0.05,
      middle: 0.92,
      ring: 0.95,
      pinky: 0.96,
      spread: 0.15,
      wristFlex: 0,
    },
  },
  peace: {
    label: 'Two-Finger',
    pose: {
      thumb: 0.78,
      index: 0.06,
      middle: 0.06,
      ring: 0.92,
      pinky: 0.94,
      spread: 0.75,
      wristFlex: 0,
    },
  },
};

export function buildPresetNodes(
  preset: SimulationPresetId,
  finish: FinishId = 'titanium_silver',
): PartNodeState[] {
  if (preset === 'arm_hand') {
    return [
      {
        id: 'base_1',
        kind: 'base_turret',
        name: 'Turret Base',
        parentId: null,
        parentPortId: null,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        jointAngle: -Math.PI * 0.68,
        targetAngle: -Math.PI * 0.68,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish,
      },
      {
        id: 'shoulder_1',
        kind: 'shoulder_servo',
        name: 'Shoulder Gimbal',
        parentId: 'base_1',
        parentPortId: 'top_mount',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        jointAngle: 0,
        targetAngle: 0,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish,
      },
      {
        id: 'boom_1',
        kind: 'upper_boom',
        name: 'Upper Arm',
        parentId: 'shoulder_1',
        parentPortId: 'distal_mount',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        jointAngle: 0.42,
        targetAngle: 0.42,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish,
      },
      {
        id: 'elbow_1',
        kind: 'elbow_clevis',
        name: 'Elbow Hinge',
        parentId: 'boom_1',
        parentPortId: 'distal_mount',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        jointAngle: -2.06,
        targetAngle: -2.06,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish,
      },
      {
        id: 'forearm_1',
        kind: 'forearm_cuff',
        name: 'Dual-Rail Forearm',
        parentId: 'elbow_1',
        parentPortId: 'distal_mount',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        jointAngle: 0,
        targetAngle: 0,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish,
      },
      {
        id: 'hand_1',
        kind: 'bionic_hand',
        name: '5-Finger Hand',
        parentId: 'forearm_1',
        parentPortId: 'wrist_mount',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        jointAngle: -0.22,
        targetAngle: -0.22,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish,
      },
    ];
  }

  if (preset === 'mech_walker') {
    return [
      {
        id: 'chassis_1',
        kind: 'base_turret',
        name: 'Walker Chassis Hub',
        parentId: null,
        parentPortId: null,
        position: [0, 0.38, 0],
        rotation: [0, 0, 0],
        jointAngle: 0,
        targetAngle: 0,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish: 'bronze_mech',
      },
      {
        id: 'leg_fl',
        kind: 'mech_leg',
        name: 'Front-Left Leg',
        parentId: 'chassis_1',
        parentPortId: 'front_left_mount',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        jointAngle: 0,
        targetAngle: 0,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish: 'bronze_mech',
      },
      {
        id: 'leg_fr',
        kind: 'mech_leg',
        name: 'Front-Right Leg',
        parentId: 'chassis_1',
        parentPortId: 'front_right_mount',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        jointAngle: 0,
        targetAngle: 0,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish: 'bronze_mech',
      },
      {
        id: 'leg_rl',
        kind: 'mech_leg',
        name: 'Rear-Left Leg',
        parentId: 'chassis_1',
        parentPortId: 'rear_left_mount',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        jointAngle: 0,
        targetAngle: 0,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish: 'bronze_mech',
      },
      {
        id: 'leg_rr',
        kind: 'mech_leg',
        name: 'Rear-Right Leg',
        parentId: 'chassis_1',
        parentPortId: 'rear_right_mount',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        jointAngle: 0,
        targetAngle: 0,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish: 'bronze_mech',
      },
      // Top mini turret arm on walker
      {
        id: 'walker_shoulder',
        kind: 'shoulder_servo',
        name: 'Dorsal Mount Servo',
        parentId: 'chassis_1',
        parentPortId: 'top_mount',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        jointAngle: 0.35,
        targetAngle: 0.35,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish: 'bronze_mech',
      },
      {
        id: 'walker_claw',
        kind: 'gripper_claw',
        name: 'Dorsal Gripper',
        parentId: 'walker_shoulder',
        parentPortId: 'distal_mount',
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        jointAngle: 0.4,
        targetAngle: 0.4,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish: 'bronze_mech',
      },
    ];
  }

  if (preset === 'swashplate') {
    return [
      {
        id: 'rotor_1',
        kind: 'swashplate_rotor',
        name: 'Swashplate Rotor Hub',
        parentId: null,
        parentPortId: null,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        jointAngle: 0,
        targetAngle: 0,
        secondaryAngle: 0,
        secondaryTarget: 0,
        finish,
      },
    ];
  }

  // Custom blank workbench starts with a grounded Base Turret ready for snapping parts!
  return [
    {
      id: 'custom_base_1',
      kind: 'base_turret',
      name: 'Workbench Base',
      parentId: null,
      parentPortId: null,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      jointAngle: 0,
      targetAngle: 0,
      secondaryAngle: 0,
      secondaryTarget: 0,
      finish,
    },
  ];
}

const STORAGE_KEY = 'kineforge_saved_assembly_v1';

export function saveAssemblyToStorage(nodes: PartNodeState[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nodes));
  } catch {
    // ignore storage quota errors
  }
}

export function loadAssemblyFromStorage(): PartNodeState[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as PartNodeState[];
    }
    return null;
  } catch {
    return null;
  }
}
