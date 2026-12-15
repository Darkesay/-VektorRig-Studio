import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { studioAudio } from '../engine/audio';
import {
  applyCameraArmPose,
  applyJointRotation,
  findArmChainIds,
  solveCameraWristFromPalmBasis,
  solveChainIK,
  stepKinematicsFrame,
} from '../engine/kinematics';
import {
  applyFinishToPalette,
  createContactShadowTexture,
  createStudioFloorTexture,
} from '../engine/materials';
import { PART_CATALOG } from '../engine/partCatalog';
import {
  buildModularPart,
  BuiltPartInstance,
} from '../engine/proceduralParts';
import {
  CameraControlMode,
  CameraHandFrame,
  CameraPreset,
  ComponentKind,
  FinishId,
  GaitControlState,
  HandPoseState,
  JointAxis,
  PartNodeState,
  RotorControlState,
  ToolMode,
} from '../types/robotics';

export interface LiveJointTelemetry {
  id: string;
  kind: ComponentKind;
  name: string;
  axis: JointAxis;
  angleDeg: number;
  secondaryDeg: number;
}

export interface SnapPreviewInfo {
  targetParentId: string;
  targetPortId: string;
  targetLabel: string;
  distance: number;
}

export interface Viewport3DHandle {
  focusCamera: (preset: CameraPreset) => void;
  beginPaletteDrag: (kind: ComponentKind, clientX: number, clientY: number) => void;
  movePaletteDrag: (clientX: number, clientY: number) => void;
  endPaletteDrag: (clientX: number, clientY: number) => void;
  resetIKTargetToTip: () => void;
}

interface Viewport3DProps {
  nodes: PartNodeState[];
  selectedId: string | null;
  toolMode: ToolMode;
  simulating: boolean;
  showRigOverlay: boolean;
  handPose: HandPoseState;
  gait: GaitControlState;
  rotor: RotorControlState;
  finish: FinishId;
  cameraControlEnabled: boolean;
  cameraControlMode: CameraControlMode;
  cameraHandRef: React.MutableRefObject<CameraHandFrame>;
  onSelectPart: (id: string | null) => void;
  onCommitNodes: (nextNodes: PartNodeState[]) => void;
  onSpawnAndAttach: (
    kind: ComponentKind,
    position: [number, number, number],
    snapParentId: string | null,
    snapPortId: string | null,
  ) => void;
  onSnapHoverChange: (info: SnapPreviewInfo | null) => void;
  onLiveTelemetry?: (joints: LiveJointTelemetry[]) => void;
}

const _raycaster = new THREE.Raycaster();
const _pointer = new THREE.Vector2();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _dragPlane = new THREE.Plane();
const _hitPoint = new THREE.Vector3();

function isDescendant(
  candidateId: string,
  ancestorId: string,
  byId: Map<string, PartNodeState>,
): boolean {
  let cur: PartNodeState | undefined = byId.get(candidateId);
  while (cur) {
    if (cur.id === ancestorId) return true;
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return false;
}

export const Viewport3D = React.forwardRef<Viewport3DHandle, Viewport3DProps>(
  function Viewport3D(
    {
      nodes,
      selectedId,
      toolMode,
      simulating,
      showRigOverlay,
      handPose,
      gait,
      rotor,
      finish,
      cameraControlEnabled,
      cameraControlMode,
      cameraHandRef,
      onSelectPart,
      onCommitNodes,
      onSpawnAndAttach,
      onSnapHoverChange,
      onLiveTelemetry,
    },
    ref,
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const [contextLost, setContextLost] = useState(false);

    // Keep latest props in refs so WebGL lifecycle never tears down
    const stateRef = useRef({
      nodes,
      selectedId,
      toolMode,
      simulating,
      showRigOverlay,
      handPose,
      gait,
      rotor,
      finish,
      cameraControlEnabled,
      cameraControlMode,
    });
    stateRef.current = {
      nodes,
      selectedId,
      toolMode,
      simulating,
      showRigOverlay,
      handPose,
      gait,
      rotor,
      finish,
      cameraControlEnabled,
      cameraControlMode,
    };

    const callbacksRef = useRef({
      onSelectPart,
      onCommitNodes,
      onSpawnAndAttach,
      onSnapHoverChange,
      onLiveTelemetry,
    });
    callbacksRef.current = {
      onSelectPart,
      onCommitNodes,
      onSpawnAndAttach,
      onSnapHoverChange,
      onLiveTelemetry,
    };

    // Scene runtime refs exposed to imperative handle & prop sync effects
    const runtimeRef = useRef<{
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer;
      orbit: OrbitControls;
      transform: TransformControls;
      builtMap: Map<string, BuiltPartInstance>;
      workingNodes: PartNodeState[];
      ikMesh: THREE.Mesh;
      ikRing: THREE.Mesh;
      ikTargetPos: THREE.Vector3;
      ikDragging: boolean;
      ikActive: boolean;
      snapLine: THREE.Line;
      maxAnisotropy: number;
      camGoalPos: THREE.Vector3 | null;
      camGoalTarget: THREE.Vector3 | null;
      paletteGhost: BuiltPartInstance | null;
      paletteDragKind: ComponentKind | null;
      lastSnap: SnapPreviewInfo | null;
      syncSceneGraph: (nextNodes: PartNodeState[]) => void;
    } | null>(null);

    useImperativeHandle(ref, () => ({
      focusCamera(preset: CameraPreset) {
        const rt = runtimeRef.current;
        if (!rt) return;
        const target = new THREE.Vector3(0, 1.4, 0);
        if (stateRef.current.selectedId) {
          const b = rt.builtMap.get(stateRef.current.selectedId);
          if (b) {
            b.jointPivot.getWorldPosition(target);
          }
        }
        rt.camGoalTarget = target;
        if (preset === 'perspective') {
          rt.camGoalPos = new THREE.Vector3(3.1, 2.15, 3.35);
          rt.camGoalTarget = new THREE.Vector3(0, 0.92, 0);
        } else if (preset === 'front') {
          rt.camGoalPos = new THREE.Vector3(0.25, 1.45, 4.4);
          rt.camGoalTarget = new THREE.Vector3(0, 0.92, 0.2);
        } else if (preset === 'side') {
          rt.camGoalPos = new THREE.Vector3(5.5, 1.9, 0);
        } else if (preset === 'top') {
          rt.camGoalPos = new THREE.Vector3(0.01, 6.8, 0.01);
        } else if (preset === 'focus') {
          rt.camGoalPos = target.clone().add(new THREE.Vector3(2.4, 1.6, 2.6));
        }
      },

      beginPaletteDrag(kind: ComponentKind, clientX: number, clientY: number) {
        const rt = runtimeRef.current;
        if (!rt) return;
        if (rt.paletteGhost) {
          rt.scene.remove(rt.paletteGhost.rootGroup);
          rt.paletteGhost.dispose();
          rt.paletteGhost = null;
        }
        const ghost = buildModularPart(
          '__palette_ghost__',
          kind,
          stateRef.current.finish,
          rt.maxAnisotropy,
        );
        ghost.rootGroup.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh && m.material && !Array.isArray(m.material)) {
            m.material = m.material.clone();
            m.material.transparent = true;
            m.material.opacity = 0.72;
          }
        });
        rt.scene.add(ghost.rootGroup);
        rt.paletteGhost = ghost;
        rt.paletteDragKind = kind;
        rt.orbit.enabled = false;
        this.movePaletteDrag(clientX, clientY);
      },

      movePaletteDrag(clientX: number, clientY: number) {
        const rt = runtimeRef.current;
        if (!rt || !rt.paletteGhost || !rt.paletteDragKind) return;
        const rect = rt.renderer.domElement.getBoundingClientRect();
        _pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        _pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;

        _raycaster.setFromCamera(_pointer, rt.camera);
        // Raycast onto horizontal plane at y=0.9 for intuitive floating height, or floor if root
        const catalog = PART_CATALOG[rt.paletteDragKind];
        const planeY = catalog.hasInputSocket ? 1.15 : 0;
        _dragPlane.set(new THREE.Vector3(0, 1, 0), -planeY);
        if (_raycaster.ray.intersectPlane(_dragPlane, _hitPoint)) {
          _hitPoint.x = THREE.MathUtils.clamp(_hitPoint.x, -6, 6);
          _hitPoint.z = THREE.MathUtils.clamp(_hitPoint.z, -6, 6);
          rt.paletteGhost.rootGroup.position.copy(_hitPoint);

          // Check nearest open compatible port
          const snap = findNearestOpenPort(
            '__palette_ghost__',
            rt.paletteDragKind,
            _hitPoint,
            rt.workingNodes,
            rt.builtMap,
          );
          rt.lastSnap = snap;
          callbacksRef.current.onSnapHoverChange(snap);
          updatePortVisuals(
            rt.workingNodes,
            rt.builtMap,
            '__palette_ghost__',
            rt.paletteDragKind,
            snap,
            _hitPoint,
            rt.snapLine,
          );
        }
      },

      endPaletteDrag(clientX: number, clientY: number) {
        const rt = runtimeRef.current;
        if (!rt || !rt.paletteGhost || !rt.paletteDragKind) return;
        const rect = rt.renderer.domElement.getBoundingClientRect();
        const inside =
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom;

        const kind = rt.paletteDragKind;
        const pos = rt.paletteGhost.rootGroup.position;
        const snap = rt.lastSnap;

        rt.scene.remove(rt.paletteGhost.rootGroup);
        rt.paletteGhost.dispose();
        rt.paletteGhost = null;
        rt.paletteDragKind = null;
        rt.orbit.enabled = true;
        rt.snapLine.visible = false;
        resetPortRingHighlights(rt.builtMap);
        callbacksRef.current.onSnapHoverChange(null);

        if (inside) {
          callbacksRef.current.onSpawnAndAttach(
            kind,
            [pos.x, Math.max(0, pos.y), pos.z],
            snap ? snap.targetParentId : null,
            snap ? snap.targetPortId : null,
          );
        }
      },

      resetIKTargetToTip() {
        const rt = runtimeRef.current;
        if (!rt) return;
        const chain = findArmChainIds(
          rt.workingNodes,
          stateRef.current.selectedId,
        );
        if (chain.length >= 2) {
          const tip = rt.builtMap.get(chain[chain.length - 1]);
          if (tip) {
            tip.rootGroup.updateMatrixWorld(true);
            if (tip.kind === 'bionic_hand' || tip.kind === 'gripper_claw') {
              _v1.set(0, 0.24, 0).applyMatrix4(tip.jointPivot.matrixWorld);
              rt.ikTargetPos.copy(_v1);
            } else {
              tip.jointPivot.getWorldPosition(rt.ikTargetPos);
            }
          }
        }
      },
    }));

    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      // 1. Software WebGL probe
      const isSoftwareGl = (() => {
        const probe = document.createElement('canvas');
        const gl = probe.getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      })();

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      renderer.setPixelRatio(
        isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2),
      );
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.setSize(container.clientWidth, container.clientHeight);
      container.appendChild(renderer.domElement);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const handleContextRestored = () => {
        setContextLost(false);
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.addEventListener(
        'webglcontextrestored',
        handleContextRestored,
      );

      const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

      // 2. Scene, Studio Env & Horizon Fog
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x14171e);
      scene.fog = new THREE.FogExp2(0x14171e, 0.032);

      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      const envRT = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envRT.texture;
      pmrem.dispose();

      // 3. Camera & OrbitControls
      const camera = new THREE.PerspectiveCamera(
        45,
        container.clientWidth / Math.max(container.clientHeight, 1),
        0.1,
        120,
      );
      camera.position.set(3.1, 2.15, 3.35);

      const orbit = new OrbitControls(camera, renderer.domElement);
      orbit.enableDamping = !isSoftwareGl;
      orbit.dampingFactor = 0.07;
      orbit.minDistance = 1.4;
      orbit.maxDistance = 18;
      orbit.maxPolarAngle = Math.PI * 0.49;
      orbit.target.set(0, 0.92, 0);
      orbit.update();

      // 4. Three-point Studio Lighting
      const hemi = new THREE.HemisphereLight(0x9dc2f0, 0x262932, 0.85);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.1);
      keyLight.position.set(5.5, 8.5, 5.2);
      keyLight.castShadow = !isSoftwareGl;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 24;
      const d = 5.5;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x88ccff, 1.25);
      rimLight.position.set(-5.0, 4.5, -5.5);
      scene.add(rimLight);

      // 5. Studio Ground Grid & Contact Shadow
      const floorTex = createStudioFloorTexture(maxAnisotropy);
      const floorGeo = new THREE.PlaneGeometry(48, 48);
      floorGeo.rotateX(-Math.PI * 0.5);
      const floorMat = new THREE.MeshStandardMaterial({
        map: floorTex,
        roughness: 0.86,
        metalness: 0.12,
      });
      const floor = new THREE.Mesh(floorGeo, floorMat);
      floor.receiveShadow = true;
      scene.add(floor);

      // Crisp Blender-style X (Red) and Z (Green/Blue) reference axes lines on floor
      const axisMatX = new THREE.LineBasicMaterial({
        color: 0xe11d48,
        transparent: true,
        opacity: 0.55,
      });
      const axisGeoX = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(-24, 0.008, 0),
        new THREE.Vector3(24, 0.008, 0),
      ]);
      scene.add(new THREE.Line(axisGeoX, axisMatX));

      const axisMatZ = new THREE.LineBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.55,
      });
      const axisGeoZ = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.008, -24),
        new THREE.Vector3(0, 0.008, 24),
      ]);
      scene.add(new THREE.Line(axisGeoZ, axisMatZ));

      const shadowTex = createContactShadowTexture();
      const contactShadowGeo = new THREE.PlaneGeometry(4.5, 4.5);
      contactShadowGeo.rotateX(-Math.PI * 0.5);
      const contactShadowMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.7,
      });
      const contactShadow = new THREE.Mesh(contactShadowGeo, contactShadowMat);
      contactShadow.position.y = 0.005;
      scene.add(contactShadow);

      // 6. 3D IK Target Handle (glowing octahedral target sphere + ring)
      const ikGeo = new THREE.OctahedronGeometry(0.14, 1);
      const ikMat = new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        wireframe: true,
      });
      const ikMesh = new THREE.Mesh(ikGeo, ikMat);
      ikMesh.position.set(1.2, 2.3, 0.4);
      ikMesh.renderOrder = 35;
      scene.add(ikMesh);

      const ikRingGeo = new THREE.RingGeometry(0.18, 0.21, 28);
      const ikRingMat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      });
      const ikRing = new THREE.Mesh(ikRingGeo, ikRingMat);
      ikMesh.add(ikRing);

      // Magnetic snap alignment line
      const snapLineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(0, 1, 0),
      ]);
      const snapLineMat = new THREE.LineDashedMaterial({
        color: 0xf59e0b,
        dashSize: 0.1,
        gapSize: 0.06,
      });
      const snapLine = new THREE.Line(snapLineGeo, snapLineMat);
      snapLine.visible = false;
      scene.add(snapLine);

      // 7. TransformControls for Move (G) / Rotate (R)
      const transform = new TransformControls(camera, renderer.domElement);
      transform.setSize(0.78);
      scene.add(transform.getHelper());

      const builtMap = new Map<string, BuiltPartInstance>();
      const workingNodes: PartNodeState[] = [];

      const rtObj = {
        scene,
        camera,
        renderer,
        orbit,
        transform,
        builtMap,
        workingNodes,
        ikMesh,
        ikRing,
        ikTargetPos: ikMesh.position.clone(),
        ikDragging: false,
        ikActive: false,
        snapLine,
        maxAnisotropy,
        camGoalPos: null as THREE.Vector3 | null,
        camGoalTarget: null as THREE.Vector3 | null,
        paletteGhost: null as BuiltPartInstance | null,
        paletteDragKind: null as ComponentKind | null,
        lastSnap: null as SnapPreviewInfo | null,
        syncSceneGraph: (nextNodes: PartNodeState[]) => {
          // Deep copy into workingNodes
          rtObj.workingNodes.length = 0;
          for (const n of nextNodes) {
            rtObj.workingNodes.push({
              ...n,
              position: [...n.position],
              rotation: [...n.rotation],
            });
          }

          const keepIds = new Set(nextNodes.map((n) => n.id));
          for (const [id, built] of rtObj.builtMap.entries()) {
            if (!keepIds.has(id)) {
              if (rtObj.transform.object === built.rootGroup || rtObj.transform.object === built.jointPivot) {
                rtObj.transform.detach();
              }
              built.rootGroup.parent?.remove(built.rootGroup);
              built.dispose();
              rtObj.builtMap.delete(id);
            }
          }

          // Build missing parts & update finishes
          for (const node of rtObj.workingNodes) {
            let built = rtObj.builtMap.get(node.id);
            if (!built) {
              built = buildModularPart(
                node.id,
                node.kind,
                node.finish,
                maxAnisotropy,
              );
              rtObj.builtMap.set(node.id, built);
            } else {
              applyFinishToPalette(built.palette, node.finish);
            }
          }

          // Wire parent-child kinematic attachments
          for (const node of rtObj.workingNodes) {
            const built = rtObj.builtMap.get(node.id)!;
            if (node.parentId && node.parentPortId) {
              const parentBuilt = rtObj.builtMap.get(node.parentId);
              const portGroup = parentBuilt?.portGroups.get(node.parentPortId);
              if (portGroup) {
                if (built.rootGroup.parent !== portGroup) {
                  portGroup.add(built.rootGroup);
                }
                built.rootGroup.position.set(0, 0, 0);
                built.rootGroup.rotation.set(0, 0, 0);
              } else {
                if (built.rootGroup.parent !== scene) {
                  scene.add(built.rootGroup);
                }
                built.rootGroup.position.set(...node.position);
                built.rootGroup.rotation.set(...node.rotation);
              }
            } else {
              if (built.rootGroup.parent !== scene) {
                scene.add(built.rootGroup);
              }
              built.rootGroup.position.set(...node.position);
              built.rootGroup.rotation.set(...node.rotation);
            }
            applyJointRotation(built, node);
          }

          // Reposition IK target near active chain tip if chain changed
          const chain = findArmChainIds(
            rtObj.workingNodes,
            stateRef.current.selectedId,
          );
          if (chain.length >= 2) {
            const tip = rtObj.builtMap.get(chain[chain.length - 1]);
            if (tip) {
              scene.updateMatrixWorld(true);
              if (tip.kind === 'bionic_hand' || tip.kind === 'gripper_claw') {
                _v1.set(0, 0.24, 0).applyMatrix4(tip.jointPivot.matrixWorld);
                rtObj.ikTargetPos.copy(_v1);
              } else {
                tip.jointPivot.getWorldPosition(rtObj.ikTargetPos);
              }
              rtObj.ikMesh.position.copy(rtObj.ikTargetPos);
            }
          }
        },
      };

      runtimeRef.current = rtObj;

      // Cancel scripted camera glide on manual orbit start
      orbit.addEventListener('start', () => {
        rtObj.camGoalPos = null;
        rtObj.camGoalTarget = null;
      });

      // TransformControls dragging handler
      transform.addEventListener('dragging-changed', (event) => {
        orbit.enabled = !event.value;
        if (!event.value) {
          // Commit transform changes back to React state
          const obj = transform.object;
          if (obj) {
            const pid = obj.userData.partId as string | undefined;
            const node = rtObj.workingNodes.find((n) => n.id === pid);
            if (node) {
              if (obj === rtObj.builtMap.get(node.id)?.rootGroup && !node.parentId) {
                node.position = [
                  obj.position.x,
                  Math.max(0, obj.position.y),
                  obj.position.z,
                ];
                obj.position.y = node.position[1];
                node.rotation = [obj.rotation.x, obj.rotation.y, obj.rotation.z];
              } else {
                // Joint rotation via gizmo
                const cat = PART_CATALOG[node.kind];
                const axis = node.jointAxisOverride || cat.jointAxis;
                const rawAngle =
                  axis === 'x'
                    ? obj.rotation.x
                    : axis === 'y'
                      ? obj.rotation.y
                      : obj.rotation.z;
                const clamped = THREE.MathUtils.clamp(
                  rawAngle,
                  cat.jointMin,
                  cat.jointMax,
                );
                node.targetAngle = clamped;
                node.jointAngle = clamped;
              }
              callbacksRef.current.onCommitNodes(
                rtObj.workingNodes.map((n) => ({ ...n })),
              );
            }
          }
        }
      });

      // Direct Mouse Drag & Snap + IK Dragging on Canvas
      let activeDragPartId: string | null = null;
      let dragMoved = false;
      let dragStartClient = { x: 0, y: 0 };

      const getPointer = (clientX: number, clientY: number) => {
        const rect = renderer.domElement.getBoundingClientRect();
        _pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        _pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      };

      const onPointerDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        if (transform.dragging) return;

        getPointer(e.clientX, e.clientY);
        _raycaster.layers.set(0);
        _raycaster.setFromCamera(_pointer, camera);

        // 1. Check IK Handle first if visible
        if (ikMesh.visible) {
          const ikHits = _raycaster.intersectObject(ikMesh, true);
          if (ikHits.length > 0) {
            rtObj.ikDragging = true;
            rtObj.ikActive = true;
            orbit.enabled = false;
            const camDir = new THREE.Vector3();
            camera.getWorldDirection(camDir);
            _dragPlane.setFromNormalAndCoplanarPoint(camDir, ikMesh.position);
            studioAudio.playSelect();
            return;
          }
        }

        // 2. Raycast modular parts on layer 1
        _raycaster.layers.set(1);
        const partMeshes: THREE.Object3D[] = [];
        for (const b of rtObj.builtMap.values()) {
          partMeshes.push(b.rootGroup);
        }
        const hits = _raycaster.intersectObjects(partMeshes, true);
        _raycaster.layers.set(0);

        if (hits.length > 0) {
          const hitObj = hits[0].object;
          const partId = hitObj.userData.partId as string | undefined;
          if (partId) {
            callbacksRef.current.onSelectPart(partId);
            studioAudio.playSelect();

            if (stateRef.current.toolMode === 'drag_snap') {
              const node = rtObj.workingNodes.find((n) => n.id === partId);
              if (node) {
                activeDragPartId = partId;
                dragMoved = false;
                dragStartClient = { x: e.clientX, y: e.clientY };
                orbit.enabled = false;
                const worldPos = new THREE.Vector3();
                rtObj.builtMap.get(partId)?.rootGroup.getWorldPosition(worldPos);
                const camDir = new THREE.Vector3();
                camera.getWorldDirection(camDir);
                _dragPlane.setFromNormalAndCoplanarPoint(camDir, worldPos);
              }
            }
          }
        } else {
          callbacksRef.current.onSelectPart(null);
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        if (rtObj.ikDragging) {
          getPointer(e.clientX, e.clientY);
          _raycaster.setFromCamera(_pointer, camera);
          if (_raycaster.ray.intersectPlane(_dragPlane, _hitPoint)) {
            _hitPoint.y = Math.max(0.15, _hitPoint.y);
            rtObj.ikTargetPos.copy(_hitPoint);
            ikMesh.position.copy(_hitPoint);
          }
          return;
        }

        if (!activeDragPartId) return;
        const distPx = Math.hypot(
          e.clientX - dragStartClient.x,
          e.clientY - dragStartClient.y,
        );
        if (!dragMoved && distPx < 6) return;

        const node = rtObj.workingNodes.find((n) => n.id === activeDragPartId);
        const built = rtObj.builtMap.get(activeDragPartId);
        if (!node || !built) return;

        // First move: detach from parent port into world space!
        if (!dragMoved) {
          dragMoved = true;
          if (node.parentId) {
            built.rootGroup.getWorldPosition(_v1);
            built.rootGroup.getWorldQuaternion(new THREE.Quaternion());
            scene.add(built.rootGroup);
            built.rootGroup.position.copy(_v1);
            built.rootGroup.rotation.set(0, 0, 0);
            node.parentId = null;
            node.parentPortId = null;
            node.position = [_v1.x, _v1.y, _v1.z];
            node.rotation = [0, 0, 0];
            studioAudio.playDetach();
          }
        }

        getPointer(e.clientX, e.clientY);
        _raycaster.setFromCamera(_pointer, camera);
        if (_raycaster.ray.intersectPlane(_dragPlane, _hitPoint)) {
          _hitPoint.y = Math.max(0, _hitPoint.y);
          _hitPoint.x = THREE.MathUtils.clamp(_hitPoint.x, -7, 7);
          _hitPoint.z = THREE.MathUtils.clamp(_hitPoint.z, -7, 7);
          built.rootGroup.position.copy(_hitPoint);
          node.position = [_hitPoint.x, _hitPoint.y, _hitPoint.z];

          const snap = findNearestOpenPort(
            node.id,
            node.kind,
            _hitPoint,
            rtObj.workingNodes,
            rtObj.builtMap,
          );
          rtObj.lastSnap = snap;
          callbacksRef.current.onSnapHoverChange(snap);
          updatePortVisuals(
            rtObj.workingNodes,
            rtObj.builtMap,
            node.id,
            node.kind,
            snap,
            _hitPoint,
            rtObj.snapLine,
          );
        }
      };

      const onPointerUp = () => {
        if (rtObj.ikDragging) {
          rtObj.ikDragging = false;
          orbit.enabled = true;
          callbacksRef.current.onCommitNodes(
            rtObj.workingNodes.map((n) => ({ ...n })),
          );
          return;
        }

        if (activeDragPartId) {
          const pid = activeDragPartId;
          activeDragPartId = null;
          orbit.enabled = true;
          rtObj.snapLine.visible = false;
          resetPortRingHighlights(rtObj.builtMap);
          callbacksRef.current.onSnapHoverChange(null);

          if (dragMoved) {
            const node = rtObj.workingNodes.find((n) => n.id === pid);
            const built = rtObj.builtMap.get(pid);
            if (node && built) {
              const snap = rtObj.lastSnap;
              if (snap) {
                const parentBuilt = rtObj.builtMap.get(snap.targetParentId);
                const portGrp = parentBuilt?.portGroups.get(snap.targetPortId);
                if (portGrp) {
                  portGrp.add(built.rootGroup);
                  built.rootGroup.position.set(0, 0, 0);
                  built.rootGroup.rotation.set(0, 0, 0);
                  node.parentId = snap.targetParentId;
                  node.parentPortId = snap.targetPortId;
                  node.position = [0, 0, 0];
                  node.rotation = [0, 0, 0];
                  studioAudio.playSnapAttach();
                }
              } else {
                // Ground unconnected roots cleanly if near floor
                if (node.position[1] < 0.28) {
                  node.position[1] = 0;
                  built.rootGroup.position.y = 0;
                }
              }
              rtObj.lastSnap = null;
              callbacksRef.current.onCommitNodes(
                rtObj.workingNodes.map((n) => ({ ...n })),
              );
            }
          }
        }
      };

      const domEl = renderer.domElement;
      domEl.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);

      // Resize observer
      const resizeObserver = new ResizeObserver(() => {
        const w = container.clientWidth;
        const h = Math.max(container.clientHeight, 1);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      });
      resizeObserver.observe(container);

      // Initial sync
      rtObj.syncSceneGraph(stateRef.current.nodes);
      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }

      // Animation loop with software WebGL pacing
      const clock = new THREE.Clock();
      let frameId = 0;
      let disposed = false;

      function afterDraw(cb: () => void) {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      }

      // Camera pinch-grab tracking state
      let pinchGrabPartId: string | null = null;
      let wasPinching = false;
      let lastTelemetryEmit = 0;

      function tick() {
        if (disposed) return;
        const dt = clock.getDelta();
        const elapsed = clock.getElapsedTime();
        const st = stateRef.current;
        const camFrame = cameraHandRef.current;
        const camActive = st.cameraControlEnabled && camFrame.detected;

        // Smooth scripted camera glides
        if (rtObj.camGoalPos && rtObj.camGoalTarget) {
          const factor = 1 - Math.exp(-6.5 * Math.min(dt, 0.05));
          camera.position.lerp(rtObj.camGoalPos, factor);
          orbit.target.lerp(rtObj.camGoalTarget, factor);
          if (camera.position.distanceTo(rtObj.camGoalPos) < 0.02) {
            rtObj.camGoalPos = null;
            rtObj.camGoalTarget = null;
          }
        }
        orbit.update();

        // Camera Pinch-to-Grab & Snap-Attach Mode
        if (camActive && st.cameraControlMode === 'pinch_grab') {
          _pointer.set(
            camFrame.screenNorm[0] * 2 - 1,
            -(camFrame.screenNorm[1] * 2 - 1),
          );
          _raycaster.setFromCamera(_pointer, camera);

          if (!wasPinching && camFrame.isPinching && !pinchGrabPartId) {
            _raycaster.layers.set(1);
            const partMeshes: THREE.Object3D[] = [];
            for (const b of rtObj.builtMap.values()) {
              partMeshes.push(b.rootGroup);
            }
            const hits = _raycaster.intersectObjects(partMeshes, true);
            _raycaster.layers.set(0);
            if (hits.length > 0) {
              const pid = hits[0].object.userData.partId as string | undefined;
              if (pid) {
                const node = rtObj.workingNodes.find((n) => n.id === pid);
                const built = rtObj.builtMap.get(pid);
                if (node && built) {
                  pinchGrabPartId = pid;
                  callbacksRef.current.onSelectPart(pid);
                  if (node.parentId) {
                    built.rootGroup.getWorldPosition(_v1);
                    scene.add(built.rootGroup);
                    built.rootGroup.position.copy(_v1);
                    built.rootGroup.rotation.set(0, 0, 0);
                    node.parentId = null;
                    node.parentPortId = null;
                    node.position = [_v1.x, _v1.y, _v1.z];
                    node.rotation = [0, 0, 0];
                  }
                  const camDir = new THREE.Vector3();
                  camera.getWorldDirection(camDir);
                  _dragPlane.setFromNormalAndCoplanarPoint(camDir, built.rootGroup.position);
                  studioAudio.playDetach();
                }
              }
            }
          } else if (pinchGrabPartId && camFrame.isPinching) {
            const node = rtObj.workingNodes.find((n) => n.id === pinchGrabPartId);
            const built = rtObj.builtMap.get(pinchGrabPartId);
            if (node && built && _raycaster.ray.intersectPlane(_dragPlane, _hitPoint)) {
              _hitPoint.y = Math.max(0, _hitPoint.y);
              _hitPoint.x = THREE.MathUtils.clamp(_hitPoint.x, -7, 7);
              _hitPoint.z = THREE.MathUtils.clamp(_hitPoint.z, -7, 7);
              built.rootGroup.position.lerp(_hitPoint, 0.45);
              node.position = [
                built.rootGroup.position.x,
                built.rootGroup.position.y,
                built.rootGroup.position.z,
              ];
              const snap = findNearestOpenPort(
                node.id,
                node.kind,
                built.rootGroup.position,
                rtObj.workingNodes,
                rtObj.builtMap,
              );
              rtObj.lastSnap = snap;
              callbacksRef.current.onSnapHoverChange(snap);
              updatePortVisuals(
                rtObj.workingNodes,
                rtObj.builtMap,
                node.id,
                node.kind,
                snap,
                built.rootGroup.position,
                rtObj.snapLine,
              );
            }
          } else if (pinchGrabPartId && !camFrame.isPinching) {
            const node = rtObj.workingNodes.find((n) => n.id === pinchGrabPartId);
            const built = rtObj.builtMap.get(pinchGrabPartId);
            rtObj.snapLine.visible = false;
            resetPortRingHighlights(rtObj.builtMap);
            callbacksRef.current.onSnapHoverChange(null);
            if (node && built) {
              const snap = rtObj.lastSnap;
              if (snap) {
                const parentBuilt = rtObj.builtMap.get(snap.targetParentId);
                const portGrp = parentBuilt?.portGroups.get(snap.targetPortId);
                if (portGrp) {
                  portGrp.add(built.rootGroup);
                  built.rootGroup.position.set(0, 0, 0);
                  built.rootGroup.rotation.set(0, 0, 0);
                  node.parentId = snap.targetParentId;
                  node.parentPortId = snap.targetPortId;
                  node.position = [0, 0, 0];
                  node.rotation = [0, 0, 0];
                  studioAudio.playSnapAttach();
                }
              } else if (node.position[1] < 0.28) {
                node.position[1] = 0;
                built.rootGroup.position.y = 0;
              }
              rtObj.lastSnap = null;
              callbacksRef.current.onCommitNodes(
                rtObj.workingNodes.map((n) => ({ ...n })),
              );
            }
            pinchGrabPartId = null;
          }
          wasPinching = camFrame.isPinching;
        } else if (pinchGrabPartId) {
          pinchGrabPartId = null;
          wasPinching = false;
          rtObj.snapLine.visible = false;
          resetPortRingHighlights(rtObj.builtMap);
        }

        // Update IK Handle visibility & live solve when dragging OR in Camera Shadow Arm mode
        const chain = findArmChainIds(rtObj.workingNodes, st.selectedId);
        const camShadowActive = camActive && st.cameraControlMode === 'shadow_arm';
        const showIK =
          chain.length >= 2 &&
          (st.toolMode === 'ik_target' || rtObj.ikDragging || camShadowActive);
        ikMesh.visible = showIK;
        if (showIK) {
          ikRing.lookAt(camera.position);
          ikMesh.rotation.y += dt * 1.4;
          if (camShadowActive) {
            const byId = new Map(rtObj.workingNodes.map((n) => [n.id, n]));
            if (camFrame.armDetected) {
              // Direct anatomical arm mirroring from PoseLandmarker (Shoulder -> Elbow -> Wrist)
              applyCameraArmPose(
                chain,
                camFrame.armAngles,
                camFrame.pinchStrength,
                byId,
              );
              // Refine 3D wrist roll, deviation & flexion directly from 3D palm basis if hand visible
              if (camFrame.handDetected && camFrame.palmUp && camFrame.palmDorsal) {
                solveCameraWristFromPalmBasis(
                  chain,
                  camFrame.palmUp,
                  camFrame.palmDorsal,
                  byId,
                  rtObj.builtMap,
                );
              }
              const tip = rtObj.builtMap.get(chain[chain.length - 1]);
              if (tip) {
                tip.rootGroup.updateMatrixWorld(true);
                if (tip.kind === 'bionic_hand' || tip.kind === 'gripper_claw') {
                  _v1.set(0, 0.24, 0).applyMatrix4(tip.jointPivot.matrixWorld);
                  rtObj.ikTargetPos.copy(_v1);
                } else {
                  tip.jointPivot.getWorldPosition(rtObj.ikTargetPos);
                }
                ikMesh.position.lerp(rtObj.ikTargetPos, 0.35);
              }
            } else {
              // Close-up hand-only tracking: aligned 2-link IK + exact 3D palm basis wrist orientation
              rtObj.ikTargetPos.set(...camFrame.worldTarget);
              const ikFactor = 1 - Math.exp(-16 * Math.min(dt, 0.05));
              ikMesh.position.lerp(rtObj.ikTargetPos, ikFactor);
              solveChainIK(chain, ikMesh.position, byId, rtObj.builtMap, 8);

              if (camFrame.palmUp && camFrame.palmDorsal) {
                solveCameraWristFromPalmBasis(
                  chain,
                  camFrame.palmUp,
                  camFrame.palmDorsal,
                  byId,
                  rtObj.builtMap,
                );
              } else {
                for (const id of chain) {
                  const node = byId.get(id);
                  if (!node) continue;
                  if (node.kind === 'forearm_cuff') {
                    node.targetAngle = camFrame.wristRoll;
                    node.secondaryTarget = camFrame.wristYaw;
                  } else if (node.kind === 'bionic_hand') {
                    node.targetAngle = camFrame.wristPitch;
                  }
                }
              }

              for (const id of chain) {
                const node = byId.get(id);
                if (node?.kind === 'gripper_claw') {
                  node.targetAngle = 1 - camFrame.pinchStrength;
                }
              }
            }
          } else if (rtObj.ikDragging) {
            const byId = new Map(rtObj.workingNodes.map((n) => [n.id, n]));
            solveChainIK(chain, rtObj.ikTargetPos, byId, rtObj.builtMap, 5);
          } else {
            const tip = rtObj.builtMap.get(chain[chain.length - 1]);
            if (tip) {
              tip.rootGroup.updateMatrixWorld(true);
              if (tip.kind === 'bionic_hand' || tip.kind === 'gripper_claw') {
                _v1.set(0, 0.24, 0).applyMatrix4(tip.jointPivot.matrixWorld);
                rtObj.ikTargetPos.copy(_v1);
              } else {
                tip.jointPivot.getWorldPosition(rtObj.ikTargetPos);
              }
              ikMesh.position.lerp(rtObj.ikTargetPos, 0.25);
            }
          }
        }

        const effectiveHandPose: HandPoseState =
          camShadowActive && camFrame.handDetected
            ? {
                thumb: camFrame.thumb,
                index: camFrame.index,
                middle: camFrame.middle,
                ring: camFrame.ring,
                pinky: camFrame.pinky,
                spread: camFrame.spread,
                wristFlex: 0,
                exactJoints: camFrame.exactJoints,
              }
            : st.handPose;

        // Step full kinematics & hydraulics
        stepKinematicsFrame(
          dt,
          elapsed,
          st.simulating,
          rtObj.workingNodes,
          rtObj.builtMap,
          effectiveHandPose,
          st.gait,
          st.rotor,
        );

        // Emit throttled DOF telemetry for live code readout & motion training
        if (
          callbacksRef.current.onLiveTelemetry &&
          elapsed - lastTelemetryEmit > 0.11
        ) {
          lastTelemetryEmit = elapsed;
          const snapshot: LiveJointTelemetry[] = rtObj.workingNodes.map((n) => ({
            id: n.id,
            kind: n.kind,
            name: n.name,
            axis: n.jointAxisOverride || PART_CATALOG[n.kind].jointAxis,
            angleDeg: Math.round((n.jointAngle * 180) / Math.PI),
            secondaryDeg: Math.round((n.secondaryAngle * 180) / Math.PI),
          }));
          callbacksRef.current.onLiveTelemetry(snapshot);
        }

        renderer.render(scene, camera);

        if (isSoftwareGl) {
          afterDraw(tick);
        } else {
          frameId = requestAnimationFrame(tick);
        }
      }

      tick();

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        resizeObserver.disconnect();
        domEl.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        domEl.removeEventListener('webglcontextlost', handleContextLost);
        domEl.removeEventListener('webglcontextrestored', handleContextRestored);

        for (const built of rtObj.builtMap.values()) {
          built.dispose();
        }
        rtObj.builtMap.clear();
        if (rtObj.paletteGhost) {
          rtObj.paletteGhost.dispose();
        }

        floorGeo.dispose();
        floorMat.dispose();
        floorTex.dispose();
        axisGeoX.dispose();
        axisMatX.dispose();
        axisGeoZ.dispose();
        axisMatZ.dispose();
        contactShadowGeo.dispose();
        contactShadowMat.dispose();
        shadowTex.dispose();
        ikGeo.dispose();
        ikMat.dispose();
        ikRingGeo.dispose();
        ikRingMat.dispose();
        snapLineGeo.dispose();
        snapLineMat.dispose();
        envRT.dispose();
        roomEnv.dispose();
        transform.dispose();
        orbit.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
        runtimeRef.current = null;
      };
    }, []);

    // Sync React nodes -> Three.js scene graph
    useEffect(() => {
      const rt = runtimeRef.current;
      if (!rt) return;
      rt.syncSceneGraph(nodes);
    }, [nodes]);

    // Sync selection box, rig overlay visibility & TransformControls attachment
    useEffect(() => {
      const rt = runtimeRef.current;
      if (!rt) return;

      for (const [id, built] of rt.builtMap.entries()) {
        built.selectionBox.visible = id === selectedId;
        built.rigOverlayGroup.visible = showRigOverlay;
      }

      if (
        (toolMode === 'move_gizmo' || toolMode === 'rotate_gizmo') &&
        selectedId
      ) {
        const node = rt.workingNodes.find((n) => n.id === selectedId);
        const built = rt.builtMap.get(selectedId);
        if (node && built) {
          if (toolMode === 'move_gizmo' && !node.parentId) {
            rt.transform.setMode('translate');
            rt.transform.attach(built.rootGroup);
          } else {
            rt.transform.setMode('rotate');
            rt.transform.attach(
              node.parentId ? built.jointPivot : built.rootGroup,
            );
          }
        } else {
          rt.transform.detach();
        }
      } else {
        rt.transform.detach();
      }
    }, [selectedId, toolMode, showRigOverlay, nodes]);

    return (
      <div className="relative w-full h-full overflow-hidden bg-[#14171e]">
        <div ref={mountRef} className="w-full h-full" />
        {contextLost && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#14171e]/95 text-slate-200 z-20">
            <div className="text-center space-y-2 px-6">
              <p className="font-display text-lg font-semibold">
                3D Viewport Recovering
              </p>
              <p className="text-sm text-slate-400">
                WebGL graphics context was interrupted. Restoring scene automatically.
              </p>
            </div>
          </div>
        )}
      </div>
    );
  },
);

function findNearestOpenPort(
  dragId: string,
  dragKind: ComponentKind,
  dragWorldPos: THREE.Vector3,
  nodes: PartNodeState[],
  builtMap: Map<string, BuiltPartInstance>,
): SnapPreviewInfo | null {
  const dragCatalog = PART_CATALOG[dragKind];
  if (!dragCatalog.hasInputSocket) return null;

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const occupied = new Set<string>();
  for (const n of nodes) {
    if (n.parentId && n.parentPortId) {
      occupied.add(`${n.parentId}:${n.parentPortId}`);
    }
  }

  let best: SnapPreviewInfo | null = null;
  const SNAP_RADIUS = 1.35;

  for (const candidate of nodes) {
    if (candidate.id === dragId) continue;
    // Prevent cyclic attachment
    if (dragId !== '__palette_ghost__' && isDescendant(candidate.id, dragId, byId)) {
      continue;
    }
    const candidateBuilt = builtMap.get(candidate.id);
    if (!candidateBuilt) continue;
    const cat = PART_CATALOG[candidate.kind];
    for (const port of cat.outputPorts) {
      if (occupied.has(`${candidate.id}:${port.id}`)) continue;
      const pg = candidateBuilt.portGroups.get(port.id);
      if (!pg) continue;
      pg.getWorldPosition(_v2);
      const dist = _v2.distanceTo(dragWorldPos);
      if (dist < SNAP_RADIUS && (!best || dist < best.distance)) {
        best = {
          targetParentId: candidate.id,
          targetPortId: port.id,
          targetLabel: `${candidate.name} · ${port.label}`,
          distance: dist,
        };
      }
    }
  }

  return best;
}

function updatePortVisuals(
  nodes: PartNodeState[],
  builtMap: Map<string, BuiltPartInstance>,
  dragId: string,
  dragKind: ComponentKind,
  snap: SnapPreviewInfo | null,
  dragWorldPos: THREE.Vector3,
  snapLine: THREE.Line,
) {
  const occupied = new Set<string>();
  for (const n of nodes) {
    if (n.parentId && n.parentPortId) {
      occupied.add(`${n.parentId}:${n.parentPortId}`);
    }
  }
  const hasSocket = PART_CATALOG[dragKind].hasInputSocket;

  for (const [id, built] of builtMap.entries()) {
    if (id === dragId) continue;
    for (const [portId, ring] of built.portRings.entries()) {
      const mat = ring.material as THREE.MeshBasicMaterial;
      if (!hasSocket || occupied.has(`${id}:${portId}`)) {
        mat.opacity = 0;
        continue;
      }
      const isActive =
        snap?.targetParentId === id && snap?.targetPortId === portId;
      mat.color.setHex(isActive ? 0xf59e0b : 0x22d3ee);
      mat.opacity = isActive ? 0.96 : 0.65;
      ring.scale.setScalar(isActive ? 1.28 : 1.0);
    }
  }

  if (snap) {
    const parentBuilt = builtMap.get(snap.targetParentId);
    const pg = parentBuilt?.portGroups.get(snap.targetPortId);
    if (pg) {
      pg.getWorldPosition(_v3);
      const posAttr = snapLine.geometry.getAttribute(
        'position',
      ) as THREE.BufferAttribute;
      posAttr.setXYZ(0, dragWorldPos.x, dragWorldPos.y, dragWorldPos.z);
      posAttr.setXYZ(1, _v3.x, _v3.y, _v3.z);
      posAttr.needsUpdate = true;
      snapLine.computeLineDistances();
      snapLine.visible = true;
      return;
    }
  }
  snapLine.visible = false;
}

function resetPortRingHighlights(builtMap: Map<string, BuiltPartInstance>) {
  for (const built of builtMap.values()) {
    for (const ring of built.portRings.entries()) {
      const mat = ring[1].material as THREE.MeshBasicMaterial;
      mat.opacity = 0;
      ring[1].scale.setScalar(1);
    }
  }
}
