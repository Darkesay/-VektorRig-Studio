import * as THREE from 'three';
import { FinishId } from '../types/robotics';

export interface MaterialPalette {
  armor: THREE.MeshPhysicalMaterial;
  chassis: THREE.MeshStandardMaterial;
  gunmetal: THREE.MeshStandardMaterial;
  chrome: THREE.MeshPhysicalMaterial;
  rubber: THREE.MeshStandardMaterial;
  copperAccent: THREE.MeshStandardMaterial;
  rotorBase: THREE.MeshStandardMaterial;
  rotorSwash: THREE.MeshStandardMaterial;
  rotorHub: THREE.MeshStandardMaterial;
  rotorHorn: THREE.MeshStandardMaterial;
  gizmoCyan: THREE.MeshBasicMaterial;
  gizmoAmber: THREE.MeshBasicMaterial;
  gizmoBone: THREE.MeshBasicMaterial;
  disposables: Array<THREE.Material | THREE.Texture>;
}

const FINISH_COLORS: Record<FinishId, { armor: number; chassis: number; accent: number }> = {
  titanium_silver: { armor: 0xd0d7e2, chassis: 0x181c23, accent: 0x8c96a6 },
  bronze_mech: { armor: 0xb68d56, chassis: 0x3b5c47, accent: 0xd4a459 },
  olive_tactical: { armor: 0x5f7356, chassis: 0x2c332b, accent: 0xeab308 },
  cobalt_industrial: { armor: 0x3b6ca8, chassis: 0x1e293b, accent: 0xf97316 },
};

function createBrushedMetalTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);

  for (let y = 0; y < 256; y++) {
    const val = 115 + Math.floor(Math.random() * 30);
    ctx.fillStyle = `rgb(${val},${val},${val})`;
    ctx.fillRect(0, y, 256, 1);
  }

  for (let i = 0; i < 400; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const w = 24 + Math.random() * 80;
    const v = 90 + Math.floor(Math.random() * 80);
    ctx.fillStyle = `rgba(${v},${v},${v},0.16)`;
    ctx.fillRect(x, y, w, 1);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

export function createStudioFloorTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#181c24';
  ctx.fillRect(0, 0, 512, 512);

  // Fine sub-grid (8x8 subdivisions)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  const subStep = 512 / 8;
  for (let i = 0; i <= 8; i++) {
    const p = i * subStep;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(512, p);
    ctx.stroke();
  }

  // Major tile border
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, 512, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(24, 24);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 10, 128, 128, 124);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createMaterialPalette(
  finish: FinishId,
  maxAnisotropy: number,
): MaterialPalette {
  const colors = FINISH_COLORS[finish];
  const brushedTex = createBrushedMetalTexture();
  brushedTex.anisotropy = maxAnisotropy;

  const armor = new THREE.MeshPhysicalMaterial({
    color: colors.armor,
    metalness: 0.78,
    roughness: 0.24,
    roughnessMap: brushedTex,
    clearcoat: 0.25,
    clearcoatRoughness: 0.26,
    anisotropy: 0.65,
  });

  const chassis = new THREE.MeshStandardMaterial({
    color: colors.chassis,
    metalness: 0.28,
    roughness: 0.56,
  });

  const gunmetal = new THREE.MeshStandardMaterial({
    color: 0x262c36,
    metalness: 0.68,
    roughness: 0.38,
  });

  const chrome = new THREE.MeshPhysicalMaterial({
    color: 0xd9e1eb,
    metalness: 0.96,
    roughness: 0.12,
    clearcoat: 0.6,
  });

  const rubber = new THREE.MeshStandardMaterial({
    color: 0x1a1d24,
    metalness: 0.04,
    roughness: 0.88,
  });

  const copperAccent = new THREE.MeshStandardMaterial({
    color: colors.accent,
    metalness: 0.88,
    roughness: 0.22,
  });

  // Swashplate signature colors from reference image #3
  const rotorBase = new THREE.MeshStandardMaterial({
    color: 0x9b6b7c,
    metalness: 0.55,
    roughness: 0.38,
  });

  const rotorSwash = new THREE.MeshStandardMaterial({
    color: 0x2d95b0,
    metalness: 0.65,
    roughness: 0.28,
  });

  const rotorHub = new THREE.MeshStandardMaterial({
    color: 0x458e5a,
    metalness: 0.58,
    roughness: 0.34,
  });

  const rotorHorn = new THREE.MeshStandardMaterial({
    color: 0xae464a,
    metalness: 0.62,
    roughness: 0.32,
  });

  const gizmoCyan = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.88,
  });

  const gizmoAmber = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.95,
  });

  const gizmoBone = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.42,
    depthTest: false,
  });

  return {
    armor,
    chassis,
    gunmetal,
    chrome,
    rubber,
    copperAccent,
    rotorBase,
    rotorSwash,
    rotorHub,
    rotorHorn,
    gizmoCyan,
    gizmoAmber,
    gizmoBone,
    disposables: [
      brushedTex,
      armor,
      chassis,
      gunmetal,
      chrome,
      rubber,
      copperAccent,
      rotorBase,
      rotorSwash,
      rotorHub,
      rotorHorn,
      gizmoCyan,
      gizmoAmber,
      gizmoBone,
    ],
  };
}

export function applyFinishToPalette(palette: MaterialPalette, finish: FinishId) {
  const colors = FINISH_COLORS[finish];
  palette.armor.color.setHex(colors.armor);
  palette.chassis.color.setHex(colors.chassis);
  palette.copperAccent.color.setHex(colors.accent);
}
