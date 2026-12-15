import * as THREE from 'three';
import {
  ComponentKind,
  FinishId,
  JointAxis,
  PortDef,
} from '../types/robotics';
import {
  createMaterialPalette,
  MaterialPalette,
} from './materials';
import { PART_CATALOG } from './partCatalog';

export interface HydraulicPair {
  barrelPivot: THREE.Object3D;
  rodPivot: THREE.Object3D;
  barrelTarget: THREE.Object3D;
  rodTarget: THREE.Object3D;
}

export interface FingerBoneRefs {
  name: string;
  spreadPivot: THREE.Object3D;
  mcp: THREE.Object3D;
  pip: THREE.Object3D;
  dip: THREE.Object3D;
}

export interface HandRigRefs {
  wristFlexPivot: THREE.Object3D;
  thumbAbduct: THREE.Object3D;
  thumbMcp: THREE.Object3D;
  thumbIp: THREE.Object3D;
  fingers: FingerBoneRefs[];
}

export interface GripperRigRefs {
  leftJaw: THREE.Object3D;
  rightJaw: THREE.Object3D;
}

export interface MechLegRigRefs {
  hipYaw: THREE.Object3D;
  femurPitch: THREE.Object3D;
  kneePitch: THREE.Object3D;
  anklePitch: THREE.Object3D;
  footTip: THREE.Object3D;
  footRing: THREE.Mesh;
  bellows: THREE.Mesh;
  hydraulics: HydraulicPair[];
}

export interface SwashplateRigRefs {
  swashSlideY: THREE.Object3D;
  swashTiltX: THREE.Object3D;
  swashTiltZ: THREE.Object3D;
  rotorSpinPivot: THREE.Object3D;
  bladePivots: THREE.Object3D[];
  hydraulics: HydraulicPair[];
}

export interface BuiltPartInstance {
  id: string;
  kind: ComponentKind;
  rootGroup: THREE.Group;
  jointPivot: THREE.Object3D;
  secondaryPivot: THREE.Object3D | null;
  jointAxis: JointAxis;
  portGroups: Map<string, THREE.Group>;
  portRings: Map<string, THREE.Mesh>;
  inputRing: THREE.Mesh | null;
  rigOverlayGroup: THREE.Group;
  selectionBox: THREE.LineSegments;
  hydraulics: HydraulicPair[];
  handRig?: HandRigRefs;
  gripperRig?: GripperRigRefs;
  mechLegRig?: MechLegRigRefs;
  swashplateRig?: SwashplateRigRefs;
  palette: MaterialPalette;
  geometries: THREE.BufferGeometry[];
  dispose: () => void;
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();

function trackGeo<T extends THREE.BufferGeometry>(
  geos: THREE.BufferGeometry[],
  geo: T,
): T {
  geos.push(geo);
  return geo;
}

function createExtrudedBracket(
  geos: THREE.BufferGeometry[],
  width: number,
  height: number,
  depth: number,
  taperTop = 0.72,
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const tw = hw * taperTop;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(tw, height);
  shape.lineTo(-tw, height);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.018,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -depth * 0.5);
  return trackGeo(geos, geo);
}

function createBellowsGeometry(
  geos: THREE.BufferGeometry[],
  radius: number,
  height: number,
  ribs = 6,
): THREE.BufferGeometry {
  const points: THREE.Vector2[] = [];
  const steps = ribs * 4;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const wave = Math.sin(t * ribs * Math.PI * 2) * 0.22 + 0.88;
    points.push(new THREE.Vector2(radius * wave, t * height));
  }
  return trackGeo(geos, new THREE.LatheGeometry(points, 18));
}

function addBoltRing(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  material: THREE.Material,
  radius: number,
  y: number,
  count: number,
  boltRadius = 0.026,
  boltHeight = 0.032,
) {
  const boltGeo = trackGeo(
    geos,
    new THREE.CylinderGeometry(boltRadius, boltRadius, boltHeight, 6),
  );
  const inst = new THREE.InstancedMesh(boltGeo, material, count);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    dummy.position.set(Math.cos(a) * radius, y, Math.sin(a) * radius);
    dummy.rotation.set(0, a, 0);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  inst.castShadow = true;
  parent.add(inst);
}

function createHydraulicAssembly(
  parentA: THREE.Object3D,
  anchorAPos: [number, number, number],
  parentB: THREE.Object3D,
  anchorBPos: [number, number, number],
  lengthBarrel: number,
  lengthRod: number,
  radius: number,
  palette: MaterialPalette,
  geos: THREE.BufferGeometry[],
): HydraulicPair {
  const barrelPivot = new THREE.Object3D();
  barrelPivot.position.set(...anchorAPos);
  parentA.add(barrelPivot);

  const barrelTarget = new THREE.Object3D();
  barrelTarget.position.set(...anchorAPos);
  parentA.add(barrelTarget);

  const rodTarget = new THREE.Object3D();
  rodTarget.position.set(...anchorBPos);
  parentB.add(rodTarget);

  const rodPivot = new THREE.Object3D();
  rodPivot.position.set(...anchorBPos);
  parentB.add(rodPivot);

  // Cylinder barrel extends along +Z from barrelPivot
  const barrelGeo = trackGeo(
    geos,
    new THREE.CylinderGeometry(radius, radius, lengthBarrel, 14),
  );
  barrelGeo.rotateX(Math.PI * 0.5);
  barrelGeo.translate(0, 0, lengthBarrel * 0.5);
  const barrelMesh = new THREE.Mesh(barrelGeo, palette.gunmetal);
  barrelMesh.castShadow = true;
  barrelPivot.add(barrelMesh);

  // Brass end cap collar
  const collarGeo = trackGeo(
    geos,
    new THREE.CylinderGeometry(radius * 1.24, radius * 1.24, 0.05, 14),
  );
  collarGeo.rotateX(Math.PI * 0.5);
  collarGeo.translate(0, 0, lengthBarrel);
  const collarMesh = new THREE.Mesh(collarGeo, palette.copperAccent);
  barrelPivot.add(collarMesh);

  // Clevis pin joint sphere at anchor A
  const pinGeo = trackGeo(geos, new THREE.SphereGeometry(radius * 1.18, 12, 10));
  const pinA = new THREE.Mesh(pinGeo, palette.armor);
  barrelPivot.add(pinA);

  // Chrome rod extends along +Z from rodPivot toward barrelPivot
  const rodGeo = trackGeo(
    geos,
    new THREE.CylinderGeometry(radius * 0.54, radius * 0.54, lengthRod, 12),
  );
  rodGeo.rotateX(Math.PI * 0.5);
  rodGeo.translate(0, 0, lengthRod * 0.5);
  const rodMesh = new THREE.Mesh(rodGeo, palette.chrome);
  rodMesh.castShadow = true;
  rodPivot.add(rodMesh);

  const pinB = new THREE.Mesh(pinGeo, palette.armor);
  rodPivot.add(pinB);

  return {
    barrelPivot,
    rodPivot,
    barrelTarget,
    rodTarget,
  };
}

export function updateHydraulics(hydraulics: HydraulicPair[]) {
  for (let i = 0; i < hydraulics.length; i++) {
    const h = hydraulics[i];
    h.rodTarget.getWorldPosition(_vA);
    h.barrelPivot.lookAt(_vA);
    h.barrelTarget.getWorldPosition(_vB);
    h.rodPivot.lookAt(_vB);
  }
}

function addCableLoop(
  parent: THREE.Object3D,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  radius: number,
  material: THREE.Material,
  geos: THREE.BufferGeometry[],
) {
  const curve = new THREE.CatmullRomCurve3([p0, p1, p2]);
  const geo = trackGeo(geos, new THREE.TubeGeometry(curve, 18, radius, 8, false));
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  parent.add(mesh);
}

function addRigAxisIndicator(
  rigGroup: THREE.Group,
  axis: JointAxis,
  radius: number,
  geos: THREE.BufferGeometry[],
  palette: MaterialPalette,
) {
  const arcGeo = trackGeo(
    geos,
    new THREE.TorusGeometry(radius, 0.0055, 8, 28, Math.PI * 1.15),
  );
  const arc = new THREE.Mesh(arcGeo, palette.gizmoBone);
  if (axis === 'y') {
    arc.rotation.x = Math.PI * 0.5;
  } else if (axis === 'x') {
    arc.rotation.y = Math.PI * 0.5;
  }
  arc.renderOrder = 20;
  rigGroup.add(arc);

  const hubGeo = trackGeo(geos, new THREE.OctahedronGeometry(0.036, 0));
  const hub = new THREE.Mesh(hubGeo, palette.gizmoAmber);
  hub.renderOrder = 21;
  rigGroup.add(hub);
}

function attachPortAnchors(
  distalParent: THREE.Object3D,
  ports: PortDef[],
  palette: MaterialPalette,
  geos: THREE.BufferGeometry[],
  portGroups: Map<string, THREE.Group>,
  portRings: Map<string, THREE.Mesh>,
) {
  for (const port of ports) {
    const pg = new THREE.Group();
    pg.position.set(...port.localPosition);
    pg.rotation.set(...port.childRotation);
    pg.userData.portId = port.id;
    distalParent.add(pg);
    portGroups.set(port.id, pg);

    const isRadial =
      port.id !== 'top_mount' &&
      port.id !== 'distal_mount' &&
      port.id !== 'wrist_mount';

    // Only show mechanical flange collar on primary inline ports; keep radial walker sockets clean
    if (!isRadial) {
      const collarGeo = trackGeo(
        geos,
        new THREE.CylinderGeometry(0.105, 0.12, 0.03, 18),
      );
      const collar = new THREE.Mesh(collarGeo, palette.chassis);
      pg.add(collar);
    }

    // Snap target ring (highlighted only when dragging compatible components!)
    const ringGeo = trackGeo(geos, new THREE.TorusGeometry(0.19, 0.016, 10, 28));
    const ringMat = palette.gizmoCyan.clone();
    ringMat.opacity = 0.0;
    palette.disposables.push(ringMat);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI * 0.5;
    ring.position.y = 0.025;
    ring.renderOrder = 30;
    pg.add(ring);
    portRings.set(port.id, ring);
  }
}

export function buildModularPart(
  id: string,
  kind: ComponentKind,
  finish: FinishId,
  maxAnisotropy: number,
): BuiltPartInstance {
  const catalog = PART_CATALOG[kind];
  const palette = createMaterialPalette(finish, maxAnisotropy);
  const geos: THREE.BufferGeometry[] = [];
  const hydraulics: HydraulicPair[] = [];
  const portGroups = new Map<string, THREE.Group>();
  const portRings = new Map<string, THREE.Mesh>();

  const rootGroup = new THREE.Group();
  rootGroup.name = `part_${id}`;
  rootGroup.userData.partId = id;
  rootGroup.userData.partKind = kind;

  const jointPivot = new THREE.Object3D();
  let secondaryPivot: THREE.Object3D | null = null;

  const rigOverlayGroup = new THREE.Group();
  rigOverlayGroup.visible = true;

  let inputRing: THREE.Mesh | null = null;
  if (catalog.hasInputSocket) {
    const inGeo = trackGeo(geos, new THREE.TorusGeometry(0.16, 0.014, 8, 24));
    const inMat = palette.gizmoAmber.clone();
    inMat.opacity = 0;
    palette.disposables.push(inMat);
    inputRing = new THREE.Mesh(inGeo, inMat);
    inputRing.rotation.x = Math.PI * 0.5;
    rootGroup.add(inputRing);
  }

  let handRig: HandRigRefs | undefined;
  let gripperRig: GripperRigRefs | undefined;
  let mechLegRig: MechLegRigRefs | undefined;
  let swashplateRig: SwashplateRigRefs | undefined;

  if (kind === 'base_turret') {
    // Fusion 360 CAD 4-outrigger flat spider base + cylindrical aluminum turret + black turntable
    const baseDiscGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.84, 0.87, 0.044, 40),
    );
    baseDiscGeo.translate(0, 0.022, 0);
    const baseDisc = new THREE.Mesh(baseDiscGeo, palette.armor);
    baseDisc.castShadow = true;
    baseDisc.receiveShadow = true;
    rootGroup.add(baseDisc);

    const rimStepGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.54, 0.58, 0.04, 36),
    );
    rimStepGeo.translate(0, 0.056, 0);
    const rimStep = new THREE.Mesh(rimStepGeo, palette.chassis);
    rootGroup.add(rimStep);

    // Four slim low-profile diagonal spider stabilizer legs (grounded flush at y = 0)
    const legDarkShape = new THREE.Shape();
    legDarkShape.moveTo(0.44, 0.0);
    legDarkShape.lineTo(1.58, 0.0);
    legDarkShape.quadraticCurveTo(1.65, 0.008, 1.62, 0.048);
    legDarkShape.lineTo(1.06, 0.095);
    legDarkShape.lineTo(0.50, 0.145);
    legDarkShape.lineTo(0.44, 0.145);
    legDarkShape.closePath();

    const legDarkGeo = trackGeo(
      geos,
      new THREE.ExtrudeGeometry(legDarkShape, {
        depth: 0.105,
        bevelEnabled: true,
        bevelThickness: 0.012,
        bevelSize: 0.011,
        bevelSegments: 2,
      }),
    );
    legDarkGeo.translate(0, 0, -0.0525);

    const legSilverShape = new THREE.Shape();
    legSilverShape.moveTo(0.46, 0.045);
    legSilverShape.lineTo(1.04, 0.045);
    legSilverShape.lineTo(1.02, 0.104);
    legSilverShape.lineTo(0.48, 0.158);
    legSilverShape.closePath();

    const legSilverGeo = trackGeo(
      geos,
      new THREE.ExtrudeGeometry(legSilverShape, {
        depth: 0.088,
        bevelEnabled: true,
        bevelThickness: 0.01,
        bevelSize: 0.01,
        bevelSegments: 2,
      }),
    );
    legSilverGeo.translate(0, 0, -0.044);

    for (let i = 0; i < 4; i++) {
      const legWrap = new THREE.Group();
      legWrap.rotation.y = Math.PI * 0.25 + i * Math.PI * 0.5;
      const darkBlade = new THREE.Mesh(legDarkGeo, palette.chassis);
      darkBlade.castShadow = true;
      darkBlade.receiveShadow = true;
      legWrap.add(darkBlade);

      const silverSpine = new THREE.Mesh(legSilverGeo, palette.armor);
      silverSpine.castShadow = true;
      legWrap.add(silverSpine);
      rootGroup.add(legWrap);
    }

    // Rotary turret yaw joint pivot
    jointPivot.position.set(0, 0.06, 0);
    rootGroup.add(jointPivot);
    jointPivot.add(rigOverlayGroup);
    addRigAxisIndicator(rigOverlayGroup, 'y', 0.58, geos, palette);

    // Main brushed-silver cylindrical housing (y = 0.06 .. 0.34 world)
    const drumGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.5, 0.51, 0.28, 36),
    );
    drumGeo.translate(0, 0.14, 0);
    const drum = new THREE.Mesh(drumGeo, palette.armor);
    drum.castShadow = true;
    jointPivot.add(drum);

    // Recessed circular side port detail (matching Fusion 360 cylinder)
    const portPodGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.075, 0.085, 0.05, 18),
    );
    portPodGeo.rotateZ(Math.PI * 0.5);
    const portPod = new THREE.Mesh(portPodGeo, palette.chassis);
    portPod.position.set(0.49, 0.13, 0);
    jointPivot.add(portPod);

    const portBezelGeo = trackGeo(geos, new THREE.TorusGeometry(0.082, 0.012, 8, 20));
    portBezelGeo.rotateY(Math.PI * 0.5);
    const portBezel = new THREE.Mesh(portBezelGeo, palette.chrome);
    portBezel.position.set(0.512, 0.13, 0);
    jointPivot.add(portBezel);

    // Matte black rotary turntable top cap (y = 0.34 .. 0.44 world)
    const topDiscGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.465, 0.495, 0.105, 36),
    );
    topDiscGeo.translate(0, 0.33, 0);
    const topDisc = new THREE.Mesh(topDiscGeo, palette.chassis);
    topDisc.castShadow = true;
    jointPivot.add(topDisc);

    // Attach ports
    const portContainer = new THREE.Object3D();
    portContainer.position.set(0, -0.06, 0);
    jointPivot.add(portContainer);
    attachPortAnchors(
      portContainer,
      catalog.outputPorts,
      palette,
      geos,
      portGroups,
      portRings,
    );
  } else if (kind === 'shoulder_servo') {
    // Ultra-low-profile turntable saddle (0.14m total) with zero vertical neck gap
    const baseRingGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.23, 0.26, 0.04, 24),
    );
    baseRingGeo.translate(0, 0.02, 0);
    const baseRing = new THREE.Mesh(baseRingGeo, palette.chassis);
    baseRing.castShadow = true;
    rootGroup.add(baseRing);

    jointPivot.position.set(0, 0.07, 0);
    rootGroup.add(jointPivot);
    jointPivot.add(rigOverlayGroup);
    addRigAxisIndicator(rigOverlayGroup, 'x', 0.24, geos, palette);

    const servoGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.115, 0.115, 0.36, 20),
    );
    servoGeo.rotateZ(Math.PI * 0.5);
    const servo = new THREE.Mesh(servoGeo, palette.chassis);
    servo.castShadow = true;
    jointPivot.add(servo);

    const capGeo = trackGeo(geos, new THREE.CylinderGeometry(0.09, 0.108, 0.032, 18));
    capGeo.rotateZ(Math.PI * 0.5);
    const capL = new THREE.Mesh(capGeo, palette.armor);
    capL.position.x = 0.19;
    jointPivot.add(capL);
    const capR = new THREE.Mesh(capGeo, palette.armor);
    capR.position.x = -0.19;
    jointPivot.add(capR);

    secondaryPivot = new THREE.Object3D();
    secondaryPivot.position.set(0, 0.04, 0);
    jointPivot.add(secondaryPivot);

    const rollCollarGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.16, 0.175, 0.036, 22),
    );
    rollCollarGeo.translate(0, 0.015, 0);
    const rollCollar = new THREE.Mesh(rollCollarGeo, palette.chassis);
    rollCollar.castShadow = true;
    secondaryPivot.add(rollCollar);

    const portOrigin = new THREE.Object3D();
    portOrigin.position.set(0, -0.11, 0);
    secondaryPivot.add(portOrigin);
    attachPortAnchors(
      portOrigin,
      catalog.outputPorts,
      palette,
      geos,
      portGroups,
      portRings,
    );
  } else if (kind === 'upper_boom') {
    // CAD Lower Shoulder Gearbox Cradle + Swept Curved Carbon Boom (0.86m total)
    const yokeGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.15, 0.17, 0.045, 20),
    );
    yokeGeo.translate(0, 0.0225, 0);
    const yoke = new THREE.Mesh(yokeGeo, palette.chassis);
    rootGroup.add(yoke);

    jointPivot.position.set(0, 0.06, 0);
    rootGroup.add(jointPivot);
    jointPivot.add(rigOverlayGroup);
    addRigAxisIndicator(rigOverlayGroup, 'z', 0.24, geos, palette);

    // Forward-extended horizontal dark gearbox housing sitting right atop the turntable
    const gearShape = new THREE.Shape();
    gearShape.moveTo(-0.14, -0.04);
    gearShape.lineTo(0.32, -0.04);
    gearShape.quadraticCurveTo(0.38, -0.02, 0.37, 0.08);
    gearShape.lineTo(0.28, 0.16);
    gearShape.lineTo(-0.12, 0.16);
    gearShape.closePath();

    const gearGeo = trackGeo(
      geos,
      new THREE.ExtrudeGeometry(gearShape, {
        depth: 0.22,
        bevelEnabled: true,
        bevelThickness: 0.016,
        bevelSize: 0.015,
        bevelSegments: 2,
      }),
    );
    gearGeo.translate(0, 0, -0.11);
    const gearBox = new THREE.Mesh(gearGeo, palette.chassis);
    gearBox.castShadow = true;
    jointPivot.add(gearBox);

    // Brushed silver side servo discs on the lower gearbox
    const pitchDrumGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.11, 0.11, 0.27, 20),
    );
    pitchDrumGeo.rotateX(Math.PI * 0.5);
    const pitchDrum = new THREE.Mesh(pitchDrumGeo, palette.armor);
    pitchDrum.position.set(0.02, 0.04, 0);
    pitchDrum.castShadow = true;
    jointPivot.add(pitchDrum);

    const fwdHubGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.075, 0.075, 0.265, 18),
    );
    fwdHubGeo.rotateX(Math.PI * 0.5);
    const fwdHub = new THREE.Mesh(fwdHubGeo, palette.armor);
    fwdHub.position.set(0.24, 0.05, 0);
    jointPivot.add(fwdHub);

    // Graceful curved carbon-black upper arm spar (0.04 .. 0.80 above jointPivot -> 0.86 total)
    const armCoreShape = new THREE.Shape();
    armCoreShape.moveTo(-0.11, 0.04);
    armCoreShape.bezierCurveTo(-0.22, 0.30, -0.20, 0.56, -0.085, 0.80);
    armCoreShape.lineTo(0.085, 0.80);
    armCoreShape.bezierCurveTo(-0.02, 0.54, -0.04, 0.30, 0.09, 0.08);
    armCoreShape.closePath();

    const armCoreGeo = trackGeo(
      geos,
      new THREE.ExtrudeGeometry(armCoreShape, {
        depth: 0.145,
        bevelEnabled: true,
        bevelThickness: 0.016,
        bevelSize: 0.014,
        bevelSegments: 2,
      }),
    );
    armCoreGeo.translate(0, 0, -0.0725);
    const armCore = new THREE.Mesh(armCoreGeo, palette.chassis);
    armCore.castShadow = true;
    jointPivot.add(armCore);

    // Subtle machined silver edge rib plates framing the curved black upper arm
    const cheekShape = new THREE.Shape();
    cheekShape.moveTo(-0.08, 0.14);
    cheekShape.bezierCurveTo(-0.16, 0.34, -0.15, 0.56, -0.06, 0.76);
    cheekShape.lineTo(0.01, 0.76);
    cheekShape.bezierCurveTo(-0.07, 0.55, -0.07, 0.34, 0.0, 0.16);
    cheekShape.closePath();

    const cheekGeo = trackGeo(
      geos,
      new THREE.ExtrudeGeometry(cheekShape, {
        depth: 0.022,
        bevelEnabled: true,
        bevelThickness: 0.008,
        bevelSize: 0.008,
        bevelSegments: 2,
      }),
    );
    cheekGeo.translate(0, 0, -0.011);
    const cheekL = new THREE.Mesh(cheekGeo, palette.armor);
    cheekL.position.z = 0.088;
    cheekL.castShadow = true;
    jointPivot.add(cheekL);

    const cheekR = new THREE.Mesh(cheekGeo, palette.armor);
    cheekR.position.z = -0.088;
    cheekR.castShadow = true;
    jointPivot.add(cheekR);

    const portOrigin = new THREE.Object3D();
    portOrigin.position.set(0, -0.06, 0);
    jointPivot.add(portOrigin);
    attachPortAnchors(
      portOrigin,
      catalog.outputPorts,
      palette,
      geos,
      portGroups,
      portRings,
    );
  } else if (kind === 'elbow_clevis') {
    // Sleek compact rotary elbow hinge tucked cleanly inside forearm rear housing (0.14m)
    const inFlangeGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.115, 0.13, 0.04, 18),
    );
    inFlangeGeo.translate(0, 0.02, 0);
    const inFlange = new THREE.Mesh(inFlangeGeo, palette.chassis);
    rootGroup.add(inFlange);

    jointPivot.position.set(0, 0.06, 0);
    rootGroup.add(jointPivot);
    jointPivot.add(rigOverlayGroup);
    addRigAxisIndicator(rigOverlayGroup, 'z', 0.21, geos, palette);

    const drumGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.125, 0.125, 0.26, 20),
    );
    drumGeo.rotateX(Math.PI * 0.5);
    const drum = new THREE.Mesh(drumGeo, palette.armor);
    drum.castShadow = true;
    jointPivot.add(drum);

    const pinGeo = trackGeo(geos, new THREE.CylinderGeometry(0.055, 0.055, 0.31, 16));
    pinGeo.rotateX(Math.PI * 0.5);
    const pin = new THREE.Mesh(pinGeo, palette.chassis);
    jointPivot.add(pin);

    const neckGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.115, 0.125, 0.06, 18),
    );
    neckGeo.translate(0, 0.05, 0);
    const neck = new THREE.Mesh(neckGeo, palette.chassis);
    jointPivot.add(neck);

    const portOrigin = new THREE.Object3D();
    portOrigin.position.set(0, -0.06, 0);
    jointPivot.add(portOrigin);
    attachPortAnchors(
      portOrigin,
      catalog.outputPorts,
      palette,
      geos,
      portGroups,
      portRings,
    );
  } else if (kind === 'forearm_cuff') {
    // CAD Forearm: Rear Black Motor Counterweight Block + Curved Brushed-Silver Side Plates + Wrist Turret (0.78m)
    const baseCollarGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.12, 0.13, 0.04, 20),
    );
    baseCollarGeo.translate(0, 0.02, 0);
    const baseCollar = new THREE.Mesh(baseCollarGeo, palette.chassis);
    rootGroup.add(baseCollar);

    jointPivot.position.set(0, 0.04, 0);
    rootGroup.add(jointPivot);
    jointPivot.add(rigOverlayGroup);
    addRigAxisIndicator(rigOverlayGroup, 'y', 0.19, geos, palette);

    // 1. Rear Black Elbow Servo / Counterweight Block (wraps around & behind elbow like Fusion 360 CAD)
    const rearBlockShape = new THREE.Shape();
    rearBlockShape.moveTo(-0.10, -0.14);
    rearBlockShape.lineTo(0.13, -0.14);
    rearBlockShape.lineTo(0.16, 0.04);
    rearBlockShape.lineTo(0.13, 0.24);
    rearBlockShape.lineTo(-0.11, 0.22);
    rearBlockShape.lineTo(-0.13, 0.04);
    rearBlockShape.closePath();

    const rearBlockGeo = trackGeo(
      geos,
      new THREE.ExtrudeGeometry(rearBlockShape, {
        depth: 0.20,
        bevelEnabled: true,
        bevelThickness: 0.015,
        bevelSize: 0.014,
        bevelSegments: 2,
      }),
    );
    rearBlockGeo.translate(0, 0, -0.10);
    const rearBlock = new THREE.Mesh(rearBlockGeo, palette.chassis);
    rearBlock.castShadow = true;
    jointPivot.add(rearBlock);

    // 2. Central tapered carbon carriage extending forward to wrist
    const carriageShape = new THREE.Shape();
    carriageShape.moveTo(-0.09, 0.08);
    carriageShape.lineTo(0.10, 0.08);
    carriageShape.lineTo(0.085, 0.64);
    carriageShape.lineTo(-0.085, 0.64);
    carriageShape.closePath();

    const carriageGeo = trackGeo(
      geos,
      new THREE.ExtrudeGeometry(carriageShape, {
        depth: 0.15,
        bevelEnabled: true,
        bevelThickness: 0.014,
        bevelSize: 0.012,
        bevelSegments: 2,
      }),
    );
    carriageGeo.translate(0, 0, -0.075);
    const carriage = new THREE.Mesh(carriageGeo, palette.chassis);
    carriage.castShadow = true;
    jointPivot.add(carriage);

    // 3. Twin Sculpted Brushed-Silver Curved Side Plates (matching Fusion 360 arched forearm silhouette!)
    const ribShape = new THREE.Shape();
    ribShape.moveTo(-0.09, 0.02);
    ribShape.lineTo(0.08, 0.02);
    ribShape.quadraticCurveTo(0.155, 0.22, 0.115, 0.48);
    ribShape.lineTo(0.075, 0.66);
    ribShape.lineTo(-0.065, 0.66);
    ribShape.quadraticCurveTo(-0.09, 0.36, -0.06, 0.16);
    ribShape.closePath();

    const ribGeo = trackGeo(
      geos,
      new THREE.ExtrudeGeometry(ribShape, {
        depth: 0.032,
        bevelEnabled: true,
        bevelThickness: 0.01,
        bevelSize: 0.01,
        bevelSegments: 2,
      }),
    );
    ribGeo.translate(0, 0, -0.016);

    const ribL = new THREE.Mesh(ribGeo, palette.armor);
    ribL.position.z = 0.098;
    ribL.castShadow = true;
    jointPivot.add(ribL);

    const ribR = new THREE.Mesh(ribGeo, palette.armor);
    ribR.position.z = -0.098;
    ribR.castShadow = true;
    jointPivot.add(ribR);

    // Recessed circular dark encoder pocket + chrome pivot ring on forearm sides
    const pocketGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.055, 0.055, 0.242, 18),
    );
    pocketGeo.rotateX(Math.PI * 0.5);
    const pocket = new THREE.Mesh(pocketGeo, palette.chassis);
    pocket.position.set(0.02, 0.24, 0);
    jointPivot.add(pocket);

    const pinGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.028, 0.028, 0.255, 14),
    );
    pinGeo.rotateX(Math.PI * 0.5);
    const frontPin = new THREE.Mesh(pinGeo, palette.chrome);
    frontPin.position.set(0.01, 0.52, 0);
    jointPivot.add(frontPin);

    // 4. Cylindrical Distal Wrist Gimbal (X deviation) at y = 0.66 above jointPivot (0.70 total)
    secondaryPivot = new THREE.Object3D();
    secondaryPivot.position.set(0, 0.66, 0);
    jointPivot.add(secondaryPivot);

    const wristDrumGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.098, 0.098, 0.20, 20),
    );
    wristDrumGeo.rotateZ(Math.PI * 0.5);
    const wristDrum = new THREE.Mesh(wristDrumGeo, palette.chassis);
    wristDrum.castShadow = true;
    secondaryPivot.add(wristDrum);

    const wristCapGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.07, 0.082, 0.028, 16),
    );
    wristCapGeo.rotateZ(Math.PI * 0.5);
    const wCapL = new THREE.Mesh(wristCapGeo, palette.armor);
    wCapL.position.x = 0.11;
    secondaryPivot.add(wCapL);
    const wCapR = new THREE.Mesh(wristCapGeo, palette.armor);
    wCapR.position.x = -0.11;
    secondaryPivot.add(wCapR);

    const wristRingGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.105, 0.115, 0.055, 22),
    );
    wristRingGeo.translate(0, 0.04, 0);
    const wristRing = new THREE.Mesh(wristRingGeo, palette.armor);
    wristRing.castShadow = true;
    secondaryPivot.add(wristRing);

    const portOrigin = new THREE.Object3D();
    portOrigin.position.set(0, -0.70, 0);
    secondaryPivot.add(portOrigin);
    attachPortAnchors(
      portOrigin,
      catalog.outputPorts,
      palette,
      geos,
      portGroups,
      portRings,
    );
  } else if (kind === 'bionic_hand') {
    // Sleek CAD-proportioned 5-finger articulated robotic hand with wrist flexion gimbal
    const cuffBaseGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.1, 0.11, 0.045, 20),
    );
    cuffBaseGeo.translate(0, 0.0225, 0);
    const cuffBase = new THREE.Mesh(cuffBaseGeo, palette.chassis);
    rootGroup.add(cuffBase);

    jointPivot.position.set(0, 0.045, 0);
    rootGroup.add(jointPivot);
    jointPivot.add(rigOverlayGroup);
    addRigAxisIndicator(rigOverlayGroup, 'x', 0.16, geos, palette);

    const wristFlexPivot = jointPivot;

    // Palm chassis (proportioned dark matte carbon frame)
    const palmGeo = createExtrudedBracket(geos, 0.25, 0.25, 0.08, 1.12);
    const palm = new THREE.Mesh(palmGeo, palette.chassis);
    palm.castShadow = true;
    wristFlexPivot.add(palm);

    // Dorsal brushed-silver metallic palm shield plate
    const dorsalGeo = createExtrudedBracket(geos, 0.22, 0.21, 0.032, 1.1);
    const dorsal = new THREE.Mesh(dorsalGeo, palette.armor);
    dorsal.position.set(0, 0.025, 0.048);
    dorsal.castShadow = true;
    wristFlexPivot.add(dorsal);

    // Palmar rubberized grip pad
    const padGeo = createExtrudedBracket(geos, 0.20, 0.18, 0.02, 1.06);
    const pad = new THREE.Mesh(padGeo, palette.rubber);
    pad.position.set(0, 0.035, -0.042);
    wristFlexPivot.add(pad);

    // Build 4 articulated fingers (Index, Middle, Ring, Pinky)
    const fingerSpecs = [
      { name: 'Index', x: -0.098, y: 0.26, len: [0.122, 0.09, 0.068], rad: 0.025, spreadSign: -1.2 },
      { name: 'Middle', x: -0.033, y: 0.272, len: [0.136, 0.102, 0.074], rad: 0.027, spreadSign: -0.35 },
      { name: 'Ring', x: 0.033, y: 0.264, len: [0.126, 0.094, 0.068], rad: 0.024, spreadSign: 0.45 },
      { name: 'Pinky', x: 0.098, y: 0.242, len: [0.104, 0.076, 0.06], rad: 0.021, spreadSign: 1.2 },
    ];

    const fingers: FingerBoneRefs[] = [];
    const knucklePinGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.019, 0.019, 0.052, 12),
    );
    knucklePinGeo.rotateZ(Math.PI * 0.5);

    for (const spec of fingerSpecs) {
      const spreadPivot = new THREE.Object3D();
      spreadPivot.position.set(spec.x, spec.y, 0);
      spreadPivot.userData.spreadSign = spec.spreadSign;
      wristFlexPivot.add(spreadPivot);

      const mcp = new THREE.Object3D();
      spreadPivot.add(mcp);

      const knkPin = new THREE.Mesh(knucklePinGeo, palette.chrome);
      mcp.add(knkPin);

      // Proximal phalanx
      const p1Geo = createExtrudedBracket(geos, spec.rad * 1.85, spec.len[0], spec.rad * 1.6, 0.86);
      const p1 = new THREE.Mesh(p1Geo, palette.armor);
      p1.castShadow = true;
      mcp.add(p1);

      const pip = new THREE.Object3D();
      pip.position.set(0, spec.len[0], 0);
      mcp.add(pip);

      const pipPin = new THREE.Mesh(knucklePinGeo, palette.gunmetal);
      pipPin.scale.setScalar(0.82);
      pip.add(pipPin);

      // Middle phalanx
      const p2Geo = createExtrudedBracket(geos, spec.rad * 1.6, spec.len[1], spec.rad * 1.4, 0.85);
      const p2 = new THREE.Mesh(p2Geo, palette.armor);
      p2.castShadow = true;
      pip.add(p2);

      const dip = new THREE.Object3D();
      dip.position.set(0, spec.len[1], 0);
      pip.add(dip);

      const dipPin = new THREE.Mesh(knucklePinGeo, palette.gunmetal);
      dipPin.scale.setScalar(0.68);
      dip.add(dipPin);

      // Distal tip phalanx + rubberized grip pad
      const p3Geo = createExtrudedBracket(geos, spec.rad * 1.38, spec.len[2], spec.rad * 1.2, 0.65);
      const p3 = new THREE.Mesh(p3Geo, palette.chassis);
      p3.castShadow = true;
      dip.add(p3);

      const tipPadGeo = trackGeo(geos, new THREE.SphereGeometry(spec.rad * 0.64, 10, 8));
      const tipPad = new THREE.Mesh(tipPadGeo, palette.rubber);
      tipPad.position.set(0, spec.len[2] * 0.72, -spec.rad * 0.34);
      dip.add(tipPad);

      fingers.push({
        name: spec.name,
        spreadPivot,
        mcp,
        pip,
        dip,
      });
    }

    // Articulated Opposable Thumb (palmar tilt + inward opposition axis)
    const thumbAbduct = new THREE.Object3D();
    thumbAbduct.position.set(-0.138, 0.1, -0.024);
    thumbAbduct.rotation.set(-0.22, -0.42, 0.68);
    wristFlexPivot.add(thumbAbduct);

    const thumbMcp = new THREE.Object3D();
    thumbAbduct.add(thumbMcp);

    const tPin = new THREE.Mesh(knucklePinGeo, palette.chrome);
    thumbMcp.add(tPin);

    const t1Geo = createExtrudedBracket(geos, 0.052, 0.112, 0.046, 0.85);
    const t1 = new THREE.Mesh(t1Geo, palette.armor);
    t1.castShadow = true;
    thumbMcp.add(t1);

    const thumbIp = new THREE.Object3D();
    thumbIp.position.set(0, 0.112, 0);
    thumbMcp.add(thumbIp);

    const t2Geo = createExtrudedBracket(geos, 0.044, 0.092, 0.04, 0.66);
    const t2 = new THREE.Mesh(t2Geo, palette.chassis);
    t2.castShadow = true;
    thumbIp.add(t2);

    const tPadGeo = trackGeo(geos, new THREE.SphereGeometry(0.022, 10, 8));
    const tPad = new THREE.Mesh(tPadGeo, palette.rubber);
    tPad.position.set(0, 0.07, -0.016);
    thumbIp.add(tPad);

    handRig = {
      wristFlexPivot,
      thumbAbduct,
      thumbMcp,
      thumbIp,
      fingers,
    };
  } else if (kind === 'gripper_claw') {
    const baseGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.14, 0.15, 0.1, 18),
    );
    baseGeo.translate(0, 0.05, 0);
    const base = new THREE.Mesh(baseGeo, palette.gunmetal);
    rootGroup.add(base);

    jointPivot.position.set(0, 0.1, 0);
    rootGroup.add(jointPivot);
    jointPivot.add(rigOverlayGroup);
    addRigAxisIndicator(rigOverlayGroup, 'y', 0.24, geos, palette);

    const railGeo = createExtrudedBracket(geos, 0.48, 0.14, 0.18, 0.94);
    const rail = new THREE.Mesh(railGeo, palette.chassis);
    rail.castShadow = true;
    jointPivot.add(rail);

    const leftJaw = new THREE.Object3D();
    leftJaw.position.set(-0.14, 0.14, 0);
    jointPivot.add(leftJaw);

    const jawGeo = createExtrudedBracket(geos, 0.08, 0.36, 0.14, 0.55);
    const jawLMesh = new THREE.Mesh(jawGeo, palette.armor);
    jawLMesh.castShadow = true;
    leftJaw.add(jawLMesh);

    const padGeo = trackGeo(geos, new THREE.BoxGeometry(0.02, 0.24, 0.12));
    const padL = new THREE.Mesh(padGeo, palette.rubber);
    padL.position.set(0.04, 0.2, 0);
    leftJaw.add(padL);

    const rightJaw = new THREE.Object3D();
    rightJaw.position.set(0.14, 0.14, 0);
    jointPivot.add(rightJaw);

    const jawRMesh = new THREE.Mesh(jawGeo, palette.armor);
    jawRMesh.castShadow = true;
    rightJaw.add(jawRMesh);

    const padR = new THREE.Mesh(padGeo, palette.rubber);
    padR.position.set(-0.04, 0.2, 0);
    rightJaw.add(padR);

    gripperRig = { leftJaw, rightJaw };
  } else if (kind === 'mech_leg') {
    // Inspired by Screenshots 1 & 2: Articulated Scorpion/Mech Hydraulic Leg!
    const hipMountGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.17, 0.19, 0.16, 16),
    );
    hipMountGeo.rotateZ(Math.PI * 0.5);
    const hipMount = new THREE.Mesh(hipMountGeo, palette.gunmetal);
    rootGroup.add(hipMount);

    // Hip Yaw Pivot
    jointPivot.position.set(0.1, 0, 0);
    rootGroup.add(jointPivot);
    jointPivot.add(rigOverlayGroup);
    addRigAxisIndicator(rigOverlayGroup, 'y', 0.28, geos, palette);

    const hipYaw = jointPivot;

    // Femur Pitch Pivot (secondaryPivot controls femur elevation)
    const femurPitch = new THREE.Object3D();
    femurPitch.position.set(0.14, 0.04, 0);
    hipYaw.add(femurPitch);
    secondaryPivot = femurPitch;

    // Coxa drum
    const coxaDrumGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.14, 0.14, 0.34, 18),
    );
    coxaDrumGeo.rotateX(Math.PI * 0.5);
    const coxaDrum = new THREE.Mesh(coxaDrumGeo, palette.copperAccent);
    coxaDrum.castShadow = true;
    femurPitch.add(coxaDrum);

    // Femur bronze armor housing (angled upward/outward)
    const femurGeo = createExtrudedBracket(geos, 0.24, 0.92, 0.16, 0.72);
    femurGeo.rotateZ(-Math.PI * 0.34);
    const femur = new THREE.Mesh(femurGeo, palette.armor);
    femur.castShadow = true;
    femurPitch.add(femur);

    // Olive inner femur truss
    const femurTrussGeo = createExtrudedBracket(geos, 0.14, 0.84, 0.22, 0.76);
    femurTrussGeo.rotateZ(-Math.PI * 0.34);
    const femurTruss = new THREE.Mesh(femurTrussGeo, palette.chassis);
    femurPitch.add(femurTruss);

    // Knee rotary bearing at femur tip
    const kneePitch = new THREE.Object3D();
    kneePitch.position.set(0.81, 0.44, 0);
    femurPitch.add(kneePitch);

    const kneeDrumGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.13, 0.13, 0.32, 18),
    );
    kneeDrumGeo.rotateX(Math.PI * 0.5);
    const kneeDrum = new THREE.Mesh(kneeDrumGeo, palette.armor);
    kneeDrum.castShadow = true;
    kneePitch.add(kneeDrum);

    // Tibia descending strut
    const tibiaGeo = createExtrudedBracket(geos, 0.2, 1.05, 0.14, 0.52);
    tibiaGeo.rotateZ(Math.PI * 0.92);
    const tibia = new THREE.Mesh(tibiaGeo, palette.armor);
    tibia.castShadow = true;
    kneePitch.add(tibia);

    // Corrugated rubber bellows shock boot on lower tibia (from Screenshot 1!)
    const bellowsGeo = createBellowsGeometry(geos, 0.115, 0.34, 6);
    const bellows = new THREE.Mesh(bellowsGeo, palette.rubber);
    bellows.position.set(0.18, -0.58, 0);
    bellows.rotation.z = -0.22;
    bellows.castShadow = true;
    kneePitch.add(bellows);

    // Live hydraulic piston spanning femur-to-tibia
    const legHyd = createHydraulicAssembly(
      femurPitch,
      [0.36, 0.08, 0.14],
      kneePitch,
      [0.16, -0.45, 0.14],
      0.34,
      0.4,
      0.036,
      palette,
      geos,
    );
    hydraulics.push(legHyd);

    // Ankle & Claw foot tip
    const anklePitch = new THREE.Object3D();
    anklePitch.position.set(0.26, -0.98, 0);
    kneePitch.add(anklePitch);

    const clawGeo = createExtrudedBracket(geos, 0.11, 0.28, 0.08, 0.25);
    clawGeo.rotateZ(Math.PI);
    const claw = new THREE.Mesh(clawGeo, palette.copperAccent);
    claw.castShadow = true;
    anklePitch.add(claw);

    const footTip = new THREE.Object3D();
    footTip.position.set(0, -0.28, 0);
    anklePitch.add(footTip);

    // Blender-style IK Ground Contact Ring (matching Screenshot 2!)
    const footRingGeo = trackGeo(geos, new THREE.RingGeometry(0.14, 0.18, 24));
    footRingGeo.rotateX(-Math.PI * 0.5);
    const footRingMat = palette.gizmoAmber.clone();
    footRingMat.side = THREE.DoubleSide;
    palette.disposables.push(footRingMat);
    const footRing = new THREE.Mesh(footRingGeo, footRingMat);
    footRing.position.set(0, -0.27, 0);
    rigOverlayGroup.add(footRing);

    mechLegRig = {
      hipYaw,
      femurPitch,
      kneePitch,
      anklePitch,
      footTip,
      footRing,
      bellows,
      hydraulics,
    };
  } else if (kind === 'swashplate_rotor') {
    // Inspired by Screenshot 3: Color-coded Helicopter Rotor Swashplate!
    // 1. Pink/Mauve bolted base pedestal
    const baseFlangeGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.86, 0.92, 0.12, 24),
    );
    baseFlangeGeo.translate(0, 0.06, 0);
    const baseFlange = new THREE.Mesh(baseFlangeGeo, palette.rotorBase);
    baseFlange.castShadow = true;
    baseFlange.receiveShadow = true;
    rootGroup.add(baseFlange);

    addBoltRing(rootGroup, geos, palette.gunmetal, 0.76, 0.125, 16, 0.028, 0.03);

    // Main central mast column
    const mastGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.22, 0.25, 1.55, 22),
    );
    mastGeo.translate(0, 0.88, 0);
    const mast = new THREE.Mesh(mastGeo, palette.rotorBase);
    mast.castShadow = true;
    rootGroup.add(mast);

    // 2. Collective Slide & Cyclic Tilt Swashplate (Cyan!)
    const swashSlideY = new THREE.Object3D();
    swashSlideY.position.set(0, 0.72, 0);
    rootGroup.add(swashSlideY);

    const swashTiltX = new THREE.Object3D();
    swashSlideY.add(swashTiltX);

    const swashTiltZ = new THREE.Object3D();
    swashTiltX.add(swashTiltZ);

    const swashRingGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.56, 0.56, 0.12, 28),
    );
    const swashRing = new THREE.Mesh(swashRingGeo, palette.rotorSwash);
    swashRing.castShadow = true;
    swashTiltZ.add(swashRing);

    const swashBevelGeo = trackGeo(geos, new THREE.TorusGeometry(0.56, 0.035, 10, 32));
    swashBevelGeo.rotateX(Math.PI * 0.5);
    const swashBevel = new THREE.Mesh(swashBevelGeo, palette.chrome);
    swashTiltZ.add(swashBevel);

    // 3 lower hydraulic collective/cyclic actuators connecting base flange to swashplate
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.3;
      const rB = 0.68;
      const rT = 0.54;
      const act = createHydraulicAssembly(
        rootGroup,
        [Math.cos(a) * rB, 0.14, Math.sin(a) * rB],
        swashTiltZ,
        [Math.cos(a) * rT, -0.05, Math.sin(a) * rT],
        0.38,
        0.44,
        0.034,
        palette,
        geos,
      );
      hydraulics.push(act);
    }

    // 3. Rotating Main Rotor Hub (Green!)
    jointPivot.position.set(0, 1.56, 0);
    rootGroup.add(jointPivot);
    jointPivot.add(rigOverlayGroup);
    addRigAxisIndicator(rigOverlayGroup, 'y', 0.7, geos, palette);

    const hubGeo = trackGeo(
      geos,
      new THREE.CylinderGeometry(0.32, 0.32, 0.22, 8),
    );
    const hub = new THREE.Mesh(hubGeo, palette.rotorHub);
    hub.castShadow = true;
    jointPivot.add(hub);

    const bladePivots: THREE.Object3D[] = [];
    for (let i = 0; i < 2; i++) {
      const angle = i * Math.PI;
      const armWrap = new THREE.Object3D();
      armWrap.rotation.y = angle;
      jointPivot.add(armWrap);

      // Green yoke arm
      const yokeGeo = createExtrudedBracket(geos, 0.24, 0.52, 0.16, 0.85);
      yokeGeo.rotateZ(-Math.PI * 0.5);
      const yoke = new THREE.Mesh(yokeGeo, palette.rotorHub);
      yoke.position.set(0.18, 0, 0);
      yoke.castShadow = true;
      armWrap.add(yoke);

      // Pitching blade grip (Red pitch horn + airfoil blade)
      const bladePitch = new THREE.Object3D();
      bladePitch.position.set(0.68, 0, 0);
      armWrap.add(bladePitch);
      bladePivots.push(bladePitch);

      const gripGeo = createExtrudedBracket(geos, 0.18, 0.28, 0.12, 0.8);
      gripGeo.rotateZ(-Math.PI * 0.5);
      const grip = new THREE.Mesh(gripGeo, palette.rotorHorn);
      grip.castShadow = true;
      bladePitch.add(grip);

      // Pitch horn lever protruding for pushrod link
      const hornGeo = trackGeo(geos, new THREE.BoxGeometry(0.08, 0.06, 0.24));
      hornGeo.translate(0.06, -0.04, 0.16);
      const horn = new THREE.Mesh(hornGeo, palette.rotorHorn);
      bladePitch.add(horn);

      // Sleek airfoil blade segment
      const bladeGeo = trackGeo(geos, new THREE.BoxGeometry(1.15, 0.032, 0.22));
      bladeGeo.translate(0.84, 0, 0);
      const blade = new THREE.Mesh(bladeGeo, palette.gunmetal);
      blade.castShadow = true;
      bladePitch.add(blade);

      const tipGeo = trackGeo(geos, new THREE.BoxGeometry(0.14, 0.034, 0.22));
      tipGeo.translate(1.46, 0, 0);
      const tip = new THREE.Mesh(tipGeo, palette.copperAccent);
      bladePitch.add(tip);

      // Dynamic pushrod connecting spinning upper swash collar to pitch horn!
      const pushrod = createHydraulicAssembly(
        swashTiltZ,
        [Math.cos(angle) * 0.44, 0.07, Math.sin(angle) * 0.44],
        bladePitch,
        [0.06, -0.05, 0.26],
        0.48,
        0.52,
        0.024,
        palette,
        geos,
      );
      hydraulics.push(pushrod);
    }

    // Glowing cyan/blue motion direction rings (like Screenshot 3!)
    const spinArrowGeo = trackGeo(
      geos,
      new THREE.TorusGeometry(0.95, 0.015, 8, 36, Math.PI * 0.75),
    );
    spinArrowGeo.rotateX(Math.PI * 0.5);
    const spinArrow = new THREE.Mesh(spinArrowGeo, palette.gizmoCyan);
    spinArrow.position.y = 0.18;
    rigOverlayGroup.add(spinArrow);

    swashplateRig = {
      swashSlideY,
      swashTiltX,
      swashTiltZ,
      rotorSpinPivot: jointPivot,
      bladePivots,
      hydraulics,
    };
  }

  // Selection wireframe outline (subtle amber bounding wireframe when selected)
  const box = new THREE.Box3().setFromObject(rootGroup);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const boxGeo = trackGeo(
    geos,
    new THREE.BoxGeometry(
      Math.max(size.x, 0.3) + 0.08,
      Math.max(size.y, 0.3) + 0.08,
      Math.max(size.z, 0.3) + 0.08,
    ),
  );
  const edgesGeo = trackGeo(geos, new THREE.EdgesGeometry(boxGeo));
  const selMat = new THREE.LineBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.9,
  });
  palette.disposables.push(selMat);
  const selectionBox = new THREE.LineSegments(edgesGeo, selMat);
  selectionBox.position.copy(center);
  selectionBox.visible = false;
  rootGroup.add(selectionBox);

  // Tag all child meshes with partId for fast raycast picking!
  rootGroup.traverse((obj) => {
    obj.userData.partId = id;
    if ((obj as THREE.Mesh).isMesh) {
      obj.layers.enable(1);
    }
  });

  return {
    id,
    kind,
    rootGroup,
    jointPivot,
    secondaryPivot,
    jointAxis: catalog.jointAxis,
    portGroups,
    portRings,
    inputRing,
    rigOverlayGroup,
    selectionBox,
    hydraulics,
    handRig,
    gripperRig,
    mechLegRig,
    swashplateRig,
    palette,
    geometries: geos,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      palette.disposables.forEach((m) => m.dispose());
    },
  };
}
