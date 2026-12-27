import * as THREE from 'three';

export const C = {
  bg: 0x0a1018,
  accent: 0x2f9cff,
  cellBody: 0x16397f,
  cellTop: 0xd7e0ec,
  pole: 0xc9d3e0,
  bar: 0xc9762a,
  epoxy: 0xe8dc8a,
  cover: 0xcfd8c0,
  cablePlus: 0xd8453c,
  cableMinus: 0x22262d,
  foam: 0xd8dde3,
  shell: 0x5c6775,
  constraint: 0x2fd08a,
  bms: 0x2b3442,
  mica: 0xf2ede1,
  brass: 0xc9a56a,
  gridThin: 0x1b2a3d,
  gridBold: 0x24384f,
};

export interface Mats {
  clip: THREE.Plane[];
  cellBody: THREE.MeshStandardMaterial;
  cellTop: THREE.MeshStandardMaterial;
  pole: THREE.MeshStandardMaterial;
  bar: THREE.MeshStandardMaterial;
  epoxy: THREE.MeshStandardMaterial;
  cover: THREE.MeshStandardMaterial;
  cablePlus: THREE.MeshStandardMaterial;
  cableMinus: THREE.MeshStandardMaterial;
  foam: THREE.MeshStandardMaterial;
  shell: THREE.MeshStandardMaterial;
  constraint: THREE.MeshBasicMaterial;
  bms: THREE.MeshStandardMaterial;
  mica: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  edge: THREE.LineBasicMaterial;
  select: THREE.MeshBasicMaterial;
}

export function createMaterials(): Mats {
  const clip: THREE.Plane[] = [];
  const base = { metalness: 0.35, roughness: 0.4, clippingPlanes: clip, clipShadows: true } as const;
  return {
    clip,
    cellBody: new THREE.MeshStandardMaterial({ color: C.cellBody, ...base, metalness: 0.35, roughness: 0.38 }),
    cellTop: new THREE.MeshStandardMaterial({ color: C.cellTop, ...base, metalness: 0.12, roughness: 0.5 }),
    pole: new THREE.MeshStandardMaterial({ vertexColors: true, ...base, metalness: 1, roughness: 0.24 }),
    bar: new THREE.MeshStandardMaterial({ color: C.bar, ...base, metalness: 0.62, roughness: 0.34 }),
    epoxy: new THREE.MeshStandardMaterial({
      color: C.epoxy,
      ...base,
      metalness: 0.05,
      roughness: 0.85,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      // 环氧板底面和电芯底面共面（电芯就落在板上）。不写深度 + 深度偏移，
      // 让板稳定地压在共面处前面：否则看底部时谁赢谁输每帧都在变，整片板狂闪。
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    cover: new THREE.MeshStandardMaterial({
      color: C.cover,
      ...base,
      metalness: 0.05,
      roughness: 0.8,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    cablePlus: new THREE.MeshStandardMaterial({ color: C.cablePlus, ...base, metalness: 0.05, roughness: 0.75 }),
    cableMinus: new THREE.MeshStandardMaterial({ color: C.cableMinus, ...base, metalness: 0.05, roughness: 0.8 }),
    foam: new THREE.MeshStandardMaterial({ color: C.foam, ...base, metalness: 0.02, roughness: 0.98 }),
    shell: new THREE.MeshStandardMaterial({
      color: C.shell,
      ...base,
      metalness: 0.55,
      roughness: 0.36,
      transparent: true,
      opacity: 0.07,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    constraint: new THREE.MeshBasicMaterial({
      color: C.constraint,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
    bms: new THREE.MeshStandardMaterial({ color: C.bms, ...base, metalness: 0.4, roughness: 0.62 }),
    mica: new THREE.MeshStandardMaterial({ color: C.mica, ...base, metalness: 0.02, roughness: 0.95 }),
    brass: new THREE.MeshStandardMaterial({ color: C.brass, ...base, metalness: 0.85, roughness: 0.34 }),
    edge: new THREE.LineBasicMaterial({ color: 0x3a4a5e, transparent: true, opacity: 0.55 }),
    select: new THREE.MeshBasicMaterial({ color: C.accent, transparent: true, opacity: 0.22, depthWrite: false }),
  };
}
