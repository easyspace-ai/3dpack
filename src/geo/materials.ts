import * as THREE from 'three';

export const C = {
  bg: 0x0d131b,
  accent: 0x2f9cff,
  // 电芯本体：以前是偏近黑的藏青，反射环境光后整体发闷；抬亮到能看见蓝
  cellBody: 0x2263b8,
  cellTop: 0xa8b6c8,
  pole: 0xc9d3e0,
  bar: 0xc9762a,
  epoxy: 0xe8dc8a,
  cover: 0xcfd8c0,
  cablePlus: 0xd8453c,
  cableMinus: 0x22262d,
  foam: 0xc9d2dc,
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
  cellBody: THREE.MeshPhysicalMaterial;
  cellBodyMatte: THREE.MeshStandardMaterial;
  cellTop: THREE.MeshPhysicalMaterial;
  pole: THREE.MeshPhysicalMaterial;
  bar: THREE.MeshPhysicalMaterial;
  epoxy: THREE.MeshStandardMaterial;
  cover: THREE.MeshStandardMaterial;
  cablePlus: THREE.MeshPhysicalMaterial;
  cableMinus: THREE.MeshPhysicalMaterial;
  foam: THREE.MeshStandardMaterial;
  shell: THREE.MeshPhysicalMaterial;
  constraint: THREE.MeshBasicMaterial;
  bms: THREE.MeshStandardMaterial;
  mica: THREE.MeshStandardMaterial;
  brass: THREE.MeshPhysicalMaterial;
  edge: THREE.LineBasicMaterial;
  select: THREE.MeshBasicMaterial;
}

/** 拉丝金属的细纹理：等距细线 + 轻微噪声，让"银灰"不再是一块纯色 */
function brushedTexture(): THREE.Texture {
  const size = 256;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#c8c8c8';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 1) {
    const v = 190 + Math.round(Math.random() * 46);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(0, y, size, 1);
  }
  for (let i = 0; i < 900; i += 1) {
    const v = 150 + Math.round(Math.random() * 90);
    ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
    ctx.fillRect(Math.random() * size, Math.random() * size, Math.random() * 26 + 4, 1);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.anisotropy = 8;
  return tex;
}

export function createMaterials(): Mats {
  const clip: THREE.Plane[] = [];
  const base = { metalness: 0.35, roughness: 0.4, clippingPlanes: clip, clipShadows: true } as const;
  return {
    clip,
    // 电芯外皮：PET 热缩膜。真实膜是"塑料 + 一层清漆"，靠清漆把高光收紧，
    // 所以用 physical 的 clearcoat，而不是把 metalness 调高（那会让蓝色发灰）。
    cellBody: new THREE.MeshPhysicalMaterial({
      color: C.cellBody,
      ...base,
      metalness: 0.08,
      roughness: 0.38,
      clearcoat: 0.62,
      clearcoatRoughness: 0.22,
    }),
    cellBodyMatte: new THREE.MeshStandardMaterial({ color: C.cellBody, ...base, metalness: 0.08, roughness: 0.5 }),
    // 顶盖：拉丝铝
    cellTop: new THREE.MeshPhysicalMaterial({
      color: C.cellTop,
      ...base,
      map: brushedTexture(),
      metalness: 0.78,
      roughness: 0.34,
      clearcoat: 0.1,
      clearcoatRoughness: 0.35,
    }),
    // 极柱：镀镍，越"镜"越像金属
    pole: new THREE.MeshPhysicalMaterial({ vertexColors: true, ...base, metalness: 1, roughness: 0.17 }),
    // 铜排：铜的高光要软一点，太亮会像塑料镀铬
    bar: new THREE.MeshPhysicalMaterial({ color: C.bar, ...base, metalness: 0.92, roughness: 0.26 }),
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
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    // 线缆：硅胶线，柔光上有一层薄高光
    cablePlus: new THREE.MeshPhysicalMaterial({
      color: C.cablePlus,
      ...base,
      metalness: 0.05,
      roughness: 0.38,
      clearcoat: 0.45,
      clearcoatRoughness: 0.3,
    }),
    cableMinus: new THREE.MeshPhysicalMaterial({
      color: C.cableMinus,
      ...base,
      metalness: 0.05,
      roughness: 0.34,
      clearcoat: 0.55,
      clearcoatRoughness: 0.24,
    }),
    foam: new THREE.MeshStandardMaterial({ color: C.foam, ...base, metalness: 0.02, roughness: 0.98 }),
    shell: new THREE.MeshPhysicalMaterial({
      color: C.shell,
      ...base,
      metalness: 0.6,
      roughness: 0.3,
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
    brass: new THREE.MeshPhysicalMaterial({ color: C.brass, ...base, metalness: 0.9, roughness: 0.3 }),
    edge: new THREE.LineBasicMaterial({ color: 0x3a4a5e, transparent: true, opacity: 0.55 }),
    select: new THREE.MeshBasicMaterial({ color: C.accent, transparent: true, opacity: 0.22, depthWrite: false }),
  };
}
