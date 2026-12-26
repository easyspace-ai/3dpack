import * as THREE from 'three';
import type { CellType } from '../doc/types';

export interface CellGeo {
  body: THREE.BufferGeometry;
  cap: THREE.BufferGeometry;
  poles: THREE.BufferGeometry;
  top: number; // 顶面 y
  numberAtlas: THREE.Texture;
}

const ATLAS_COLS = 32;
const ATLAS_ROWS = 32;
const TILE = 64;

let atlasCache: THREE.Texture | null = null;

/** 0..1023 数字图集，32×32 格，每格 64px */
export function numberAtlas(): THREE.Texture {
  if (atlasCache) return atlasCache;
  const size = ATLAS_COLS * TILE;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#0b1524';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 40px ui-monospace, SFMono-Regular, Menlo, monospace';
  for (let i = 0; i < ATLAS_COLS * ATLAS_ROWS; i += 1) {
    const col = i % ATLAS_COLS;
    const row = Math.floor(i / ATLAS_COLS);
    ctx.fillText(String(i + 1), col * TILE + TILE / 2, row * TILE + TILE / 2);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  atlasCache = tex;
  return tex;
}

function colored(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo;
  const count = (g.getAttribute('position') as THREE.BufferAttribute).count;
  const c = new THREE.Color(hex);
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function mergeColored(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  for (const g of list) {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const c = g.getAttribute('color') as THREE.BufferAttribute;
    const pa = p.array as ArrayLike<number>;
    const ca = c.array as ArrayLike<number>;
    for (let i = 0; i < pa.length; i += 1) pos.push(pa[i]!);
    for (let i = 0; i < ca.length; i += 1) col.push(ca[i]!);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

export function buildCellGeometry(type: CellType): CellGeo {
  const { t, w, h } = type;
  const atlas = numberAtlas();
  if (type.form === 'cylinder') {
    const r = w / 2;
    const bodyH = Math.max(2, h - 3);
    const body = new THREE.CylinderGeometry(r * 0.985, r * 0.985, bodyH, 24, 1);
    body.translate(0, bodyH / 2, 0);
    const cap = new THREE.CylinderGeometry(r, r, 3, 24, 1);
    cap.translate(0, h - 1.5, 0);
    const half = w * 0.3;
    const pr = Math.max(3, r * 0.28);
    const p1 = new THREE.CylinderGeometry(pr, pr, 3, 16);
    p1.translate(0, h + 1.2, half);
    const p2 = new THREE.CylinderGeometry(pr, pr, 3, 16);
    p2.translate(0, h + 1.2, -half);
    const poles = mergeColored([colored(p1, 0xd85a3c), colored(p2, 0x3f7ee0)]);
    return { body, cap, poles, top: h, numberAtlas: atlas };
  }
  const bodyH = Math.max(2, h - 3);
  const body = new THREE.BoxGeometry(t * 0.985, bodyH, w * 0.985);
  body.translate(0, bodyH / 2, 0);
  const cap = new THREE.BoxGeometry(t * 0.94, 3, w * 0.94);
  cap.translate(0, h - 1.5, 0);
  const half = Math.max(20, w * 0.25);
  const pw = Math.min(t * 0.42, 26);
  const ph = Math.min(w * 0.12, 20);
  const p1 = new THREE.BoxGeometry(pw, 4, ph);
  p1.translate(0, h + 2, half);
  const p2 = new THREE.BoxGeometry(pw, 4, ph);
  p2.translate(0, h + 2, -half);
  const poles = mergeColored([colored(p1, 0xd85a3c), colored(p2, 0x3f7ee0)]);
  return { body, cap, poles, top: h, numberAtlas: atlas };
}

const NUM_VERT = /* glsl */ `
  attribute vec2 aTile;
  varying vec2 vUv;
  varying float vLit;
  void main() {
    vUv = vec2(uv.x, 1.0 - uv.y) * (1.0 / ${ATLAS_COLS}.0) + aTile;
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vLit = clamp(1.0 - (-mv.z) / 4000.0, 0.35, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const NUM_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uAtlas;
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vLit;
  void main() {
    float a = texture2D(uAtlas, vUv).a;
    if (a < 0.05) discard;
    gl_FragColor = vec4(vec3(0.06, 0.09, 0.14) * vLit, a * uOpacity);
  }
`;

export interface NumberMesh {
  mesh: THREE.InstancedMesh | null;
  update: (offsets: THREE.Vector2[], matrices: THREE.Matrix4[], opacity: number) => void;
  dispose: () => void;
}

/** 电芯编号实例网格：每颗电芯一个朝上的数字贴片 */
export function createNumberMesh(max: number): NumberMesh {
  const atlas = numberAtlas();
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uAtlas: { value: atlas },
      uOpacity: { value: 1 },
    },
    vertexShader: NUM_VERT,
    fragmentShader: NUM_FRAG,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, max));
  mesh.frustumCulled = false;
  mesh.count = 0;
  const attr = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, max) * 2), 2);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aTile', attr);

  const update = (offsets: THREE.Vector2[], matrices: THREE.Matrix4[], opacity: number): void => {
    const n = Math.min(offsets.length, mesh.instanceMatrix.count);
    for (let i = 0; i < n; i += 1) {
      mesh.setMatrixAt(i, matrices[i]!);
      attr.setXY(i, offsets[i]!.x, offsets[i]!.y);
    }
    attr.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = n;
    mat.uniforms.uOpacity!.value = opacity;
    mesh.visible = n > 0 && opacity > 0.01;
  };

  return { mesh, update, dispose: () => { geo.dispose(); mat.dispose(); } };
}

export function tileOf(no: number): THREE.Vector2 {
  const i = Math.min(Math.max(0, no - 1), ATLAS_COLS * ATLAS_ROWS - 1);
  const col = i % ATLAS_COLS;
  const row = Math.floor(i / ATLAS_COLS);
  // flipY = false：v=0 对应画布首行
  return new THREE.Vector2(col / ATLAS_COLS, row / ATLAS_ROWS);
}
