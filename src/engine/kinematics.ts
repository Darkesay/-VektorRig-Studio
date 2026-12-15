import * as THREE from 'three';
import {
  GaitControlState,
  HandPoseState,
  PartNodeState,
  RotorControlState,
} from '../types/robotics';
import { PART_CATALOG } from './partCatalog';
import { BuiltPartInstance, updateHydraulics } from './proceduralParts';

const _tipPos = new THREE.Vector3();
const _jointPos = new THREE.Vector3();
const _toTip = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _axisWorld = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _cross = new THREE.Vector3();
const _localTip = new THREE.Vector3();
const _basePos = new THREE.Vector3();
const _shoulderPos = new THREE.Vector3();
const _elbowPos = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vDorsal = new THREE.Vector3();
const _vHx = new THREE.Vector3();
const _vHy = new THREE.Vector3();
const _vHz = new THREE.Vector3();
const _qForearm = new THREE.Quaternion();

function getTipWorldPosition(tipBuilt: BuiltPartInstance, out: THREE.Vector3) {
  tipBuilt.rootGroup.updateMatrixWorld(true);
  if (tipBuilt.kind === 'bionic_hand' || tipBuilt.kind === 'gripper_claw') {
    _localTip.set(0, 0.24, 0);
    out.copy(_localTip).applyMatrix4(tipBuilt.jointPivot.matrixWorld);
  } else {
    tipBuilt.jointPivot.getWorldPosition(out);
  }
}

/**
 * Finds the longest active kinematic chain starting at a root part or containing selectedId.
 */
export function findArmChainIds(
  nodes: PartNodeState[],
  preferredTipId?: string | null,
): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const childrenMap = new Map<string, PartNodeState[]>();
  for (const n of nodes) {
    if (n.parentId) {
      const list = childrenMap.get(n.parentId) || [];
      list.push(n);
      childrenMap.set(n.parentId, list);
    }
  }

  // If preferredTipId exists and has ancestors, trace up to root
  if (preferredTipId && byId.has(preferredTipId)) {
    const upChain: string[] = [];
    let cur: PartNodeState | undefined = byId.get(preferredTipId);
    while (cur) {
      upChain.unshift(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    // Also descend down first child if preferred node isn't leaf
    let tail = byId.get(preferredTipId);
    while (tail) {
      const kids = childrenMap.get(tail.id);
      if (kids && kids.length > 0 && kids[0].kind !== 'mech_leg') {
        upChain.push(kids[0].id);
        tail = kids[0];
      } else {
        break;
      }
    }
    if (upChain.length >= 2) return upChain;
  }

  // Otherwise find deepest single chain (excluding mech_leg radial limbs)
  let bestChain: string[] = [];
  function dfs(node: PartNodeState, path: string[]) {
    const nextPath = [...path, node.id];
    const kids = (childrenMap.get(node.id) || []).filter(
      (k) => k.kind !== 'mech_leg',
    );
    if (kids.length === 0) {
      if (nextPath.length > bestChain.length) {
        bestChain = nextPath;
      }
      return;
    }
    for (const k of kids) {
      dfs(k, nextPath);
    }
  }

  for (const n of nodes) {
    if (!n.parentId && n.kind !== 'mech_leg' && n.kind !== 'swashplate_rotor') {
      dfs(n, []);
    }
  }
  return bestChain;
}

/**
 * Solves aligned collinear arm IK with natural anatomical elbow-down posture:
 * 1. Analytically aligns base Y-yaw directly toward target XZ plane.
 * 2. Keeps shoulder abduction/roll & forearm roll neutral during reach IK.
 * 3. Uses analytical 2-link Law-of-Cosines elbow-down posture for upper_boom + elbow_clevis,
 *    followed by damped plane-aligned refinement and ergonomic wrist leveling.
 */
export function solveChainIK(
  chainIds: string[],
  targetWorld: THREE.Vector3,
  nodesById: Map<string, PartNodeState>,
  builtById: Map<string, BuiltPartInstance>,
  iterations = 6,
) {
  if (chainIds.length < 2) return;
  const tipId = chainIds[chainIds.length - 1];
  const tipBuilt = builtById.get(tipId);
  if (!tipBuilt) return;

  // Step 1: Analytical base Y-yaw alignment toward target (x, z)
  const baseNode = nodesById.get(chainIds[0]);
  const baseBuilt = builtById.get(chainIds[0]);
  if (baseNode && baseBuilt) {
    const baseAxis =
      baseNode.jointAxisOverride || PART_CATALOG[baseNode.kind].jointAxis;
    if (baseAxis === 'y') {
      baseBuilt.rootGroup.updateMatrixWorld(true);
      baseBuilt.jointPivot.getWorldPosition(_basePos);
      const dx = targetWorld.x - _basePos.x;
      const dz = targetWorld.z - _basePos.z;
      const planarDist = Math.hypot(dx, dz);
      if (planarDist > 0.08) {
        let parentYaw = 0;
        if (baseBuilt.rootGroup.parent) {
          baseBuilt.rootGroup.parent.getWorldQuaternion(_quat);
          const e = new THREE.Euler().setFromQuaternion(_quat, 'YXZ');
          parentYaw = e.y;
        }
        const rootYaw = baseNode.rotation[1] || 0;
        let desiredYaw = Math.atan2(-dz, dx) - parentYaw - rootYaw;
        while (desiredYaw > Math.PI) desiredYaw -= Math.PI * 2;
        while (desiredYaw < -Math.PI) desiredYaw += Math.PI * 2;
        const cat = PART_CATALOG[baseNode.kind];
        desiredYaw = THREE.MathUtils.clamp(desiredYaw, cat.jointMin, cat.jointMax);
        baseNode.targetAngle = desiredYaw;
        baseNode.jointAngle = desiredYaw;
        applyJointRotation(baseBuilt, baseNode);
      }
    }
  }

  // Step 2: Locate standard anthropomorphic arm joints
  let shoulderNode: PartNodeState | undefined;
  let boomNode: PartNodeState | undefined;
  let elbowNode: PartNodeState | undefined;
  let forearmNode: PartNodeState | undefined;
  let handNode: PartNodeState | undefined;

  for (const id of chainIds) {
    const n = nodesById.get(id);
    if (!n) continue;
    const ax = n.jointAxisOverride || PART_CATALOG[n.kind].jointAxis;
    if (n.kind === 'shoulder_servo' && !shoulderNode) {
      shoulderNode = n;
    } else if (n.kind === 'upper_boom' && ax === 'z' && !boomNode) {
      boomNode = n;
    } else if (n.kind === 'elbow_clevis' && ax === 'z' && !elbowNode) {
      elbowNode = n;
    } else if (n.kind === 'forearm_cuff' && !forearmNode) {
      forearmNode = n;
    } else if (n.kind === 'bionic_hand' && !handNode) {
      handNode = n;
    }
  }

  // Keep shoulder abduction/roll & forearm roll neutral during planar 3D target drag
  if (shoulderNode && (shoulderNode.jointAxisOverride || PART_CATALOG[shoulderNode.kind].jointAxis) === 'x') {
    shoulderNode.jointAngle = 0;
    shoulderNode.targetAngle = 0;
    shoulderNode.secondaryAngle = 0;
    shoulderNode.secondaryTarget = 0;
    const sb = builtById.get(shoulderNode.id);
    if (sb) applyJointRotation(sb, shoulderNode);
  }
  if (forearmNode) {
    forearmNode.jointAngle = 0;
    forearmNode.targetAngle = 0;
    forearmNode.secondaryAngle = 0;
    forearmNode.secondaryTarget = 0;
    const fb = builtById.get(forearmNode.id);
    if (fb) applyJointRotation(fb, forearmNode);
  }

  const upperNode =
    boomNode ||
    (shoulderNode &&
    (shoulderNode.jointAxisOverride || PART_CATALOG[shoulderNode.kind].jointAxis) === 'z'
      ? shoulderNode
      : undefined);

  if (upperNode && elbowNode) {
    const upperBuilt = builtById.get(upperNode.id);
    const elbowBuilt = builtById.get(elbowNode.id);
    if (upperBuilt && elbowBuilt) {
      upperBuilt.rootGroup.updateMatrixWorld(true);
      upperBuilt.jointPivot.getWorldPosition(_shoulderPos);
      elbowBuilt.jointPivot.getWorldPosition(_elbowPos);
      getTipWorldPosition(tipBuilt, _tipPos);

      // Exact physical segment lengths from CAD-proportioned proceduralParts
      const L1 = upperNode.kind === 'upper_boom' ? 0.87 : 0.78;
      const L2 = forearmNode ? (handNode ? 1.14 : 0.85) : 0.47;

      const dx = targetWorld.x - _shoulderPos.x;
      const dz = targetWorld.z - _shoulderPos.z;
      const r = Math.hypot(dx, dz);
      const h = targetWorld.y - _shoulderPos.y;
      const D = THREE.MathUtils.clamp(
        Math.hypot(r, h),
        Math.max(0.38, Math.abs(L1 - L2) + 0.14),
        (L1 + L2) * 0.985,
      );

      const phiTarget = Math.atan2(r, h); // 0 = straight up, PI/2 = horizontal forward
      const cosA = THREE.MathUtils.clamp(
        (L1 * L1 + D * D - L2 * L2) / (2 * L1 * D),
        -1,
        1,
      );
      const alpha = Math.acos(cosA);
      const cosB = THREE.MathUtils.clamp(
        (L1 * L1 + L2 * L2 - D * D) / (2 * L1 * L2),
        -1,
        1,
      );
      const beta = Math.acos(cosB);

      // Elbow-Up industrial CAD posture (upper arm sweeping up/back, forearm reaching forward)
      // Fallback smoothly to elbow-down if joint limits would be exceeded
      const uCat = PART_CATALOG[upperNode.kind];
      const eCat = PART_CATALOG[elbowNode.kind];
      let upperRz = -(phiTarget - alpha);
      let elbowRz = -(Math.PI - beta);
      if (upperRz > uCat.jointMax || elbowRz < eCat.jointMin) {
        upperRz = -(phiTarget + alpha);
        elbowRz = Math.PI - beta;
      }

      upperNode.targetAngle = THREE.MathUtils.clamp(
        upperRz,
        uCat.jointMin,
        uCat.jointMax,
      );
      upperNode.jointAngle = upperNode.targetAngle;
      applyJointRotation(upperBuilt, upperNode);

      elbowNode.targetAngle = THREE.MathUtils.clamp(
        elbowRz,
        eCat.jointMin,
        eCat.jointMax,
      );
      elbowNode.jointAngle = elbowNode.targetAngle;
      applyJointRotation(elbowBuilt, elbowNode);

      if (handNode) {
        // Keep 5-finger hand naturally leveled slightly downward at end of forearm
        const forearmWorldPitch = upperNode.jointAngle + elbowNode.jointAngle;
        const levelTarget = THREE.MathUtils.clamp(
          (-Math.PI * 0.56 - forearmWorldPitch) * 0.55,
          -0.65,
          0.65,
        );
        handNode.targetAngle = levelTarget;
        handNode.jointAngle = levelTarget;
        const hb = builtById.get(handNode.id);
        if (hb) applyJointRotation(hb, handNode);
      }

      // 3-pass precision tip refinement using shoulder pitch & elbow flex along Z
      const refineIds = [upperNode.id, elbowNode.id];
      for (let pass = 0; pass < 3; pass++) {
        for (let idx = refineIds.length - 1; idx >= 0; idx--) {
          const rId = refineIds[idx];
          const rNode = nodesById.get(rId);
          const rBuilt = builtById.get(rId);
          if (!rNode || !rBuilt) continue;
          rBuilt.rootGroup.updateMatrixWorld(true);
          getTipWorldPosition(tipBuilt, _tipPos);
          rBuilt.jointPivot.getWorldPosition(_jointPos);
          _toTip.subVectors(_tipPos, _jointPos);
          _toTarget.subVectors(targetWorld, _jointPos);
          _axisWorld.set(0, 0, 1);
          rBuilt.jointPivot.getWorldQuaternion(_quat);
          _axisWorld.applyQuaternion(_quat).normalize();
          _toTip.addScaledVector(_axisWorld, -_toTip.dot(_axisWorld));
          _toTarget.addScaledVector(_axisWorld, -_toTarget.dot(_axisWorld));
          if (_toTip.lengthSq() < 1e-4 || _toTarget.lengthSq() < 1e-4) continue;
          _toTip.normalize();
          _toTarget.normalize();
          let delta = Math.acos(
            THREE.MathUtils.clamp(_toTip.dot(_toTarget), -1, 1),
          );
          _cross.crossVectors(_toTip, _toTarget);
          if (_cross.dot(_axisWorld) < 0) delta = -delta;
          const cat = PART_CATALOG[rNode.kind];
          rNode.targetAngle = THREE.MathUtils.clamp(
            rNode.targetAngle + delta * 0.55,
            cat.jointMin,
            cat.jointMax,
          );
          rNode.jointAngle = rNode.targetAngle;
          applyJointRotation(rBuilt, rNode);
        }
      }
      return;
    }
  }

  // Step 3: General Plane-Aligned CCD fallback for custom user-assembled chains
  for (let iter = 0; iter < iterations; iter++) {
    for (let i = chainIds.length - 2; i >= 0; i--) {
      const id = chainIds[i];
      const node = nodesById.get(id);
      const built = builtById.get(id);
      if (!node || !built) continue;
      if (node.kind === 'bionic_hand') continue;

      const catalog = PART_CATALOG[node.kind];
      built.rootGroup.updateMatrixWorld(true);

      getTipWorldPosition(tipBuilt, _tipPos);
      built.jointPivot.getWorldPosition(_jointPos);

      _toTip.subVectors(_tipPos, _jointPos);
      _toTarget.subVectors(targetWorld, _jointPos);

      if (_toTip.lengthSq() < 1e-5 || _toTarget.lengthSq() < 1e-5) continue;

      const activeAxis = node.jointAxisOverride || catalog.jointAxis;
      if (activeAxis === 'x') _axisWorld.set(1, 0, 0);
      else if (activeAxis === 'y') _axisWorld.set(0, 1, 0);
      else _axisWorld.set(0, 0, 1);

      built.jointPivot.getWorldQuaternion(_quat);
      _axisWorld.applyQuaternion(_quat).normalize();

      const dotTip = _toTip.dot(_axisWorld);
      const dotTgt = _toTarget.dot(_axisWorld);
      _toTip.addScaledVector(_axisWorld, -dotTip);
      _toTarget.addScaledVector(_axisWorld, -dotTgt);

      if (_toTip.lengthSq() < 1e-4 || _toTarget.lengthSq() < 1e-4) continue;
      _toTip.normalize();
      _toTarget.normalize();

      const cosAngle = THREE.MathUtils.clamp(_toTip.dot(_toTarget), -1, 1);
      let deltaAngle = Math.acos(cosAngle);
      _cross.crossVectors(_toTip, _toTarget);
      if (_cross.dot(_axisWorld) < 0) deltaAngle = -deltaAngle;

      const step = deltaAngle * 0.5;
      node.targetAngle = THREE.MathUtils.clamp(
        node.targetAngle + step,
        catalog.jointMin,
        catalog.jointMax,
      );
      node.jointAngle = node.targetAngle;
      applyJointRotation(built, node);
    }
  }
}

/**
 * Directly mirrors real human upper-body arm angles (Shoulder, Elbow, Forearm, Wrist)
 * detected by MediaPipe PoseLandmarker + HandLandmarker onto the 7-DOF robotic arm.
 */
export function applyCameraArmPose(
  chainIds: string[],
  armAngles: {
    baseYaw: number;
    shoulderAbduct: number;
    shoulderPitch: number;
    shoulderRoll: number;
    elbowFlex: number;
    wristPitch: number;
    wristRoll: number;
    wristYaw: number;
  },
  pinchStrength: number,
  nodesById: Map<string, PartNodeState>,
) {
  for (const id of chainIds) {
    const node = nodesById.get(id);
    if (!node) continue;
    const cat = PART_CATALOG[node.kind];

    if (node.kind === 'base_turret') {
      node.targetAngle = THREE.MathUtils.clamp(
        armAngles.baseYaw,
        cat.jointMin,
        cat.jointMax,
      );
    } else if (node.kind === 'shoulder_servo') {
      node.targetAngle = THREE.MathUtils.clamp(
        armAngles.shoulderAbduct,
        cat.jointMin,
        cat.jointMax,
      );
      node.secondaryTarget = THREE.MathUtils.clamp(
        armAngles.shoulderRoll,
        cat.secondaryMin ?? -1.57,
        cat.secondaryMax ?? 1.57,
      );
    } else if (node.kind === 'upper_boom') {
      node.targetAngle = THREE.MathUtils.clamp(
        armAngles.shoulderPitch,
        cat.jointMin,
        cat.jointMax,
      );
    } else if (node.kind === 'elbow_clevis') {
      node.targetAngle = THREE.MathUtils.clamp(
        armAngles.elbowFlex,
        cat.jointMin,
        cat.jointMax,
      );
    } else if (node.kind === 'forearm_cuff') {
      node.targetAngle = THREE.MathUtils.clamp(
        armAngles.wristRoll,
        cat.jointMin,
        cat.jointMax,
      );
      node.secondaryTarget = THREE.MathUtils.clamp(
        armAngles.wristYaw,
        cat.secondaryMin ?? -1.1,
        cat.secondaryMax ?? 1.1,
      );
    } else if (node.kind === 'bionic_hand') {
      node.targetAngle = THREE.MathUtils.clamp(
        armAngles.wristPitch,
        cat.jointMin,
        cat.jointMax,
      );
    } else if (node.kind === 'gripper_claw') {
      node.targetAngle = THREE.MathUtils.clamp(1 - pinchStrength, 0, 1);
    }
  }
}

/**
 * Computes exact 3-axis forearm roll, wrist deviation, and wrist flexion directly from
 * the user's 3D palm basis (palmUp, palmDorsal) relative to the robot forearm's current
 * world orientation so the robotic hand matches the user's real 3D hand orientation 1:1.
 */
export function solveCameraWristFromPalmBasis(
  chainIds: string[],
  palmUpArr: [number, number, number],
  palmDorsalArr: [number, number, number],
  nodesById: Map<string, PartNodeState>,
  builtById: Map<string, BuiltPartInstance>,
) {
  let rootBuilt: BuiltPartInstance | undefined;
  let forearmNode: PartNodeState | undefined;
  let forearmBuilt: BuiltPartInstance | undefined;
  let handNode: PartNodeState | undefined;

  for (const id of chainIds) {
    const n = nodesById.get(id);
    const b = builtById.get(id);
    if (!n || !b) continue;
    if (!rootBuilt && !n.parentId) rootBuilt = b;
    if (n.kind === 'forearm_cuff') {
      forearmNode = n;
      forearmBuilt = b;
    } else if (n.kind === 'bionic_hand') {
      handNode = n;
    }
  }

  if (!forearmNode || !forearmBuilt) return;
  (rootBuilt ?? forearmBuilt).rootGroup.updateMatrixWorld(true);
  forearmBuilt.rootGroup.getWorldQuaternion(_qForearm).invert();

  _vUp
    .set(palmUpArr[0], palmUpArr[1], palmUpArr[2])
    .applyQuaternion(_qForearm)
    .normalize();
  _vDorsal
    .set(palmDorsalArr[0], palmDorsalArr[1], palmDorsalArr[2])
    .applyQuaternion(_qForearm)
    .normalize();

  // Map forearmRoot coords -> Hand Zero frame (Hx0=(0,0,1), Hy0=(0,1,0), Hz0=(-1,0,0))
  _vHy.set(_vUp.z, _vUp.y, -_vUp.x).normalize();
  _vHz.set(_vDorsal.z, _vDorsal.y, -_vDorsal.x).normalize();
  _vHx.crossVectors(_vHy, _vHz);
  if (_vHx.lengthSq() < 1e-5) return;
  _vHx.normalize();
  _vHz.crossVectors(_vHx, _vHy).normalize();

  const fCat = PART_CATALOG.forearm_cuff;
  const hxPlanar = Math.hypot(_vHx.x, _vHx.z);
  let roll = forearmNode.targetAngle;
  if (hxPlanar > 0.28) {
    roll = Math.atan2(-_vHx.z, _vHx.x);
    while (roll - forearmNode.targetAngle > Math.PI) roll -= Math.PI * 2;
    while (roll - forearmNode.targetAngle < -Math.PI) roll += Math.PI * 2;
    roll = THREE.MathUtils.clamp(roll, fCat.jointMin, fCat.jointMax);
  }

  const dev = THREE.MathUtils.clamp(
    -Math.asin(THREE.MathUtils.clamp(_vHx.y, -0.78, 0.78)),
    fCat.secondaryMin ?? -1.1,
    fCat.secondaryMax ?? 1.1,
  );

  // Un-rotate Hy by Ry(-roll) and Rz(+dev) to extract exact wrist pitch around Hx
  const cr = Math.cos(-roll);
  const sr = Math.sin(-roll);
  const ux1 = _vHy.x * cr + _vHy.z * sr;
  const uy1 = _vHy.y;
  const uz1 = -_vHy.x * sr + _vHy.z * cr;

  const cd = Math.cos(dev);
  const sd = Math.sin(dev);
  const uy2 = ux1 * sd + uy1 * cd;
  const uz2 = uz1;
  const pitch = THREE.MathUtils.clamp(
    Math.atan2(uz2, uy2),
    PART_CATALOG.bionic_hand.jointMin,
    PART_CATALOG.bionic_hand.jointMax,
  );

  forearmNode.targetAngle = roll;
  forearmNode.secondaryTarget = dev;
  if (handNode) {
    handNode.targetAngle = pitch;
  }
}

export function applyJointRotation(
  built: BuiltPartInstance,
  node: PartNodeState,
) {
  const axis = node.jointAxisOverride || built.jointAxis;
  if (axis === 'x') {
    built.jointPivot.rotation.set(node.jointAngle, 0, 0);
  } else if (axis === 'y') {
    built.jointPivot.rotation.set(0, node.jointAngle, 0);
  } else {
    built.jointPivot.rotation.set(0, 0, node.jointAngle);
  }

  if (built.secondaryPivot) {
    if (built.kind === 'mech_leg') {
      built.secondaryPivot.rotation.z = node.secondaryAngle;
    } else if (built.kind === 'forearm_cuff') {
      built.secondaryPivot.rotation.x = node.secondaryAngle;
    } else {
      built.secondaryPivot.rotation.y = node.secondaryAngle;
    }
  }
}

export function stepKinematicsFrame(
  dt: number,
  elapsed: number,
  simulating: boolean,
  nodes: PartNodeState[],
  builtById: Map<string, BuiltPartInstance>,
  handPose: HandPoseState,
  gait: GaitControlState,
  rotor: RotorControlState,
) {
  const safeDt = Math.min(dt, 0.05);
  const lambda = 10.5;
  const fingerLambda = 13.5;

  // Determine mech leg indices for phase-offset walking gait
  const legIds = nodes.filter((n) => n.kind === 'mech_leg').map((n) => n.id);

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const built = builtById.get(node.id);
    if (!built) continue;

    // 1. Mech Leg Walking Gait Animation
    if (built.kind === 'mech_leg' && built.mechLegRig) {
      const legIdx = legIds.indexOf(node.id);
      const rig = built.mechLegRig;

      if (simulating && gait.walking) {
        // Diagonal trot phase: FL (0) & RR (3) in phase, FR (1) & RL (2) opposite
        const isLeft = node.parentPortId?.includes('left') ?? legIdx % 2 === 0;
        const isFront = node.parentPortId?.includes('front') ?? legIdx < 2;
        const diagPhase = (isLeft ? 0 : Math.PI) + (isFront ? 0 : Math.PI);
        const phase = elapsed * gait.speed * 3.2 + diagPhase;

        const swing = Math.sin(phase) * 0.36 * gait.strideLength;
        const lift = Math.max(0, Math.cos(phase)) * 0.42 * gait.liftHeight;

        const sideSign = isLeft ? -1 : 1;
        node.targetAngle = swing * sideSign;
        node.secondaryTarget = lift - 0.08;

        const kneeFlex = -0.15 - lift * 0.85;
        rig.kneePitch.rotation.z = THREE.MathUtils.damp(
          rig.kneePitch.rotation.z,
          kneeFlex,
          lambda,
          safeDt,
        );
        rig.anklePitch.rotation.z = THREE.MathUtils.damp(
          rig.anklePitch.rotation.z,
          -kneeFlex * 0.65,
          lambda,
          safeDt,
        );

        // Ground contact ring highlight when foot is planted
        const planted = Math.cos(phase) <= 0.1;
        const ringMat = rig.footRing.material as THREE.MeshBasicMaterial;
        ringMat.color.setHex(planted ? 0x22d3ee : 0xf59e0b);
        ringMat.opacity = planted ? 0.9 : 0.35;
      } else {
        rig.kneePitch.rotation.z = THREE.MathUtils.damp(
          rig.kneePitch.rotation.z,
          0,
          lambda,
          safeDt,
        );
        rig.anklePitch.rotation.z = THREE.MathUtils.damp(
          rig.anklePitch.rotation.z,
          0,
          lambda,
          safeDt,
        );
      }
    }

    // 2. Swashplate Rotor Live Spin & Cyclic/Collective Pitch
    if (built.kind === 'swashplate_rotor' && built.swashplateRig) {
      const sRig = built.swashplateRig;
      if (simulating) {
        node.targetAngle =
          ((node.targetAngle + safeDt * (rotor.rpm / 60) * Math.PI * 2) %
            (Math.PI * 2));
        node.jointAngle = node.targetAngle;
      }

      const targetY = 0.72 + rotor.collectivePitch * 0.18;
      sRig.swashSlideY.position.y = THREE.MathUtils.damp(
        sRig.swashSlideY.position.y,
        targetY,
        lambda,
        safeDt,
      );
      sRig.swashTiltX.rotation.x = THREE.MathUtils.damp(
        sRig.swashTiltX.rotation.x,
        rotor.cyclicTiltX,
        lambda,
        safeDt,
      );
      sRig.swashTiltZ.rotation.z = THREE.MathUtils.damp(
        sRig.swashTiltZ.rotation.z,
        rotor.cyclicTiltZ,
        lambda,
        safeDt,
      );

      // Update blade pitch horns realistically from collective + cyclic phase
      for (let b = 0; b < sRig.bladePivots.length; b++) {
        const bladeAngle = node.jointAngle + b * Math.PI;
        const cyclicTerm =
          rotor.cyclicTiltX * Math.cos(bladeAngle) +
          rotor.cyclicTiltZ * Math.sin(bladeAngle);
        const pitch = rotor.collectivePitch * 0.38 + cyclicTerm * 0.65;
        sRig.bladePivots[b].rotation.x = pitch;
      }
    }

    // 3. Smooth servo damping on primary & secondary joints
    node.jointAngle = THREE.MathUtils.damp(
      node.jointAngle,
      node.targetAngle,
      lambda,
      safeDt,
    );
    node.secondaryAngle = THREE.MathUtils.damp(
      node.secondaryAngle,
      node.secondaryTarget,
      lambda,
      safeDt,
    );
    applyJointRotation(built, node);

    // 4. Bionic 5-Finger Hand Articulation (1:1 exact joint angles when camera active)
    if (built.kind === 'bionic_hand' && built.handRig) {
      const hRig = built.handRig;
      const ex = handPose.exactJoints;

      hRig.wristFlexPivot.rotation.x = THREE.MathUtils.damp(
        hRig.wristFlexPivot.rotation.x,
        ex ? node.jointAngle : node.jointAngle + handPose.wristFlex,
        lambda,
        safeDt,
      );

      if (ex) {
        const exactFingers = [ex.index, ex.middle, ex.ring, ex.pinky];
        for (let f = 0; f < hRig.fingers.length; f++) {
          const fRig = hRig.fingers[f];
          const ef = exactFingers[f];
          if (!ef) continue;
          fRig.spreadPivot.rotation.z = THREE.MathUtils.damp(
            fRig.spreadPivot.rotation.z,
            -ef.splay,
            fingerLambda,
            safeDt,
          );
          fRig.mcp.rotation.x = THREE.MathUtils.damp(
            fRig.mcp.rotation.x,
            -ef.mcp,
            fingerLambda,
            safeDt,
          );
          fRig.pip.rotation.x = THREE.MathUtils.damp(
            fRig.pip.rotation.x,
            -ef.pip,
            fingerLambda,
            safeDt,
          );
          fRig.dip.rotation.x = THREE.MathUtils.damp(
            fRig.dip.rotation.x,
            -ef.dip,
            fingerLambda,
            safeDt,
          );
        }

        hRig.thumbAbduct.rotation.y = THREE.MathUtils.damp(
          hRig.thumbAbduct.rotation.y,
          -ex.thumbAbduct,
          fingerLambda,
          safeDt,
        );
        hRig.thumbAbduct.rotation.z = THREE.MathUtils.damp(
          hRig.thumbAbduct.rotation.z,
          ex.thumbSweep,
          fingerLambda,
          safeDt,
        );
        hRig.thumbMcp.rotation.x = THREE.MathUtils.damp(
          hRig.thumbMcp.rotation.x,
          -ex.thumbMcp,
          fingerLambda,
          safeDt,
        );
        hRig.thumbIp.rotation.x = THREE.MathUtils.damp(
          hRig.thumbIp.rotation.x,
          -ex.thumbIp,
          fingerLambda,
          safeDt,
        );
      } else {
        const curls = [
          handPose.index,
          handPose.middle,
          handPose.ring,
          handPose.pinky,
        ];
        for (let f = 0; f < hRig.fingers.length; f++) {
          const fRig = hRig.fingers[f];
          const curl = curls[f] ?? 0;
          const sSign = (fRig.spreadPivot.userData.spreadSign as number) || 0;
          fRig.spreadPivot.rotation.z = THREE.MathUtils.damp(
            fRig.spreadPivot.rotation.z,
            -sSign * handPose.spread * 0.16,
            fingerLambda,
            safeDt,
          );
          fRig.mcp.rotation.x = THREE.MathUtils.damp(
            fRig.mcp.rotation.x,
            -curl * 1.35,
            fingerLambda,
            safeDt,
          );
          fRig.pip.rotation.x = THREE.MathUtils.damp(
            fRig.pip.rotation.x,
            -curl * 1.55,
            fingerLambda,
            safeDt,
          );
          fRig.dip.rotation.x = THREE.MathUtils.damp(
            fRig.dip.rotation.x,
            -curl * 1.15,
            fingerLambda,
            safeDt,
          );
        }

        hRig.thumbAbduct.rotation.y = THREE.MathUtils.damp(
          hRig.thumbAbduct.rotation.y,
          -0.35 - handPose.thumb * 0.72,
          fingerLambda,
          safeDt,
        );
        hRig.thumbAbduct.rotation.z = THREE.MathUtils.damp(
          hRig.thumbAbduct.rotation.z,
          0.72 - handPose.thumb * 0.28,
          fingerLambda,
          safeDt,
        );
        hRig.thumbMcp.rotation.x = THREE.MathUtils.damp(
          hRig.thumbMcp.rotation.x,
          -handPose.thumb * 0.95,
          fingerLambda,
          safeDt,
        );
        hRig.thumbIp.rotation.x = THREE.MathUtils.damp(
          hRig.thumbIp.rotation.x,
          -handPose.thumb * 1.15,
          fingerLambda,
          safeDt,
        );
      }
    }

    // 5. Parallel Gripper Jaw Aperture
    if (built.kind === 'gripper_claw' && built.gripperRig) {
      const aperture = THREE.MathUtils.clamp(node.jointAngle, 0, 1);
      const xOff = 0.05 + aperture * 0.16;
      built.gripperRig.leftJaw.position.x = THREE.MathUtils.damp(
        built.gripperRig.leftJaw.position.x,
        -xOff,
        lambda,
        safeDt,
      );
      built.gripperRig.rightJaw.position.x = THREE.MathUtils.damp(
        built.gripperRig.rightJaw.position.x,
        xOff,
        lambda,
        safeDt,
      );
    }
  }

  // Update world matrices once, then aim all hydraulic pistons accurately
  for (const node of nodes) {
    if (!node.parentId) {
      builtById.get(node.id)?.rootGroup.updateMatrixWorld(true);
    }
  }
  for (const built of builtById.values()) {
    if (built.hydraulics.length > 0) {
      updateHydraulics(built.hydraulics);
    }
  }
}
