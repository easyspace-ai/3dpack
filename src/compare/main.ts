import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { buildStudioEnv } from '../view/studioEnv';
import { enhanceMaterials } from '../geo/cellPbr';
import { buildCellGeometry } from '../geo/cellMesh';
import { createMaterials, capMaterials, C } from '../geo/materials';
import { cellBodyMaterials } from '../geo/cellWrap';
import { CELL_LIBRARY } from '../data/cells';

/**
 * 电芯外观 A/B 对比页（本地开发用）
 *
 * 左：src/geo/cellMesh.ts 的程序化几何 + 现有材质系统（＝工具当前的样子）
 * 右：tools/blender 导出的 GLB（真倒角、防爆阀、极柱法兰、铝壳肩带、膜边）
 *
 * 两边共用同一套棚灯环境、同一组方向光、同一个相机、同样的色调映射，
 * 唯一的变量就是"几何与材质来自哪里"，这样差异才可信。
 */

const THINKS = CELL_LIBRARY.find((c) => c.id === 'eve-280')!;
const SPACING = 186;  // 转 90° 后单颗占 174 宽，间距要按这个给，否则会穿模
const GLB_URL = '/models/cell-prism-lf280k.glb';
// ?glb=raw 看 Blender 导出的原始材质；默认看引擎侧精调后的材质
const RAW = new URLSearchParams(location.search).get('glb') === 'raw';

const stage = document.querySelector<HTMLDivElement>('#stage')!;

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.setSize(stage.clientWidth, stage.clientHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(C.bg);

const camera = new THREE.PerspectiveCamera(36, stage.clientWidth / stage.clientHeight, 2, 20000);
camera.position.set(0, 330, 1180);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 100, 0);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.52;

// ── 和 src/view/Viewport.ts 里完全一致的环境与灯 ──
scene.environment = buildStudioEnv(renderer);
scene.environmentIntensity = 0.82;
scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x0d1520, 0.18));

const key = new THREE.DirectionalLight(0xffffff, 1.32);
key.position.set(620, 1250, 300);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = -900;
key.shadow.camera.right = 900;
key.shadow.camera.top = 900;
key.shadow.camera.bottom = -900;
key.shadow.camera.near = 100;
key.shadow.camera.far = 3000;
key.shadow.bias = -0.0004;
key.shadow.normalBias = 2;
key.shadow.radius = 2;
scene.add(key);

const fill = new THREE.DirectionalLight(0x9fc6ff, 0.28);
fill.position.set(-600, 420, -700);
scene.add(fill);

const under = new THREE.DirectionalLight(0x8fb8ff, 0.5);
under.position.set(160, -900, 420);
scene.add(under);

// 底板：只显示阴影（ShadowMaterial），地平线不会在背景里露出一条灰带
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(6000, 6000),
  new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.5 }),
);
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.2;
floor.receiveShadow = true;
scene.add(floor);

// ── 左：程序化 ──
const mats = createMaterials();
const geo = buildCellGeometry(THINKS);

function proceduralCell(x: number): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(geo.body, cellBodyMaterials(THINKS, mats));
  const cap = new THREE.Mesh(geo.cap, capMaterials(THINKS, mats));
  const poles = new THREE.Mesh(geo.poles, mats.pole);
  for (const m of [body, cap, poles]) {
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  // 电芯的印刷面在 ±X，转 90° 让大面朝相机（不然只看到没印花的窄面）
  g.rotation.y = -Math.PI / 2;
  g.position.x = x;
  return g;
}

for (const x of [-1.5 * SPACING, -0.5 * SPACING]) scene.add(proceduralCell(x));

// ── 右：Blender GLB ──
const statA = document.querySelector('#statA')!;
const statB = document.querySelector('#statB')!;

const triCount = (root: THREE.Object3D): number => {
  let n = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.geometry) {
      const g = m.geometry as THREE.BufferGeometry;
      n += g.index ? g.index.count / 3 : (g.getAttribute('position')?.count ?? 0) / 3;
    }
  });
  return Math.round(n);
};

// 程序化面数（单颗）
const one = proceduralCell(0);
statA.textContent = `${triCount(one)} 三角面/颗 · 直角边 · 顶盖细节靠贴图`;

new GLTFLoader().load(
  GLB_URL,
  (gltf) => {
    const root = gltf.scene;
    if (!RAW) {
      const maxAniso = renderer.capabilities.getMaxAnisotropy();
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.material = enhanceMaterials(m.material, maxAniso);
      });
    }
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
    for (const x of [0.5 * SPACING, 1.5 * SPACING]) {
      const inst = root.clone(true);
      inst.rotation.y = -Math.PI / 2;
      inst.position.x = x;
      scene.add(inst);
    }
    statB.textContent = `${triCount(root)} 三角面/颗 · 倒角 · 防爆阀/极柱/膜边为实体 · 材质${
      RAW ? '：Blender 原始导出' : '：引擎精调（拉丝各向异性+清漆）'
    }`;
  },
  undefined,
  (err) => {
    statB.textContent = `GLB 加载失败：${String(err)}`;
  },
);

function resize(): void {
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

function loop(): void {
  requestAnimationFrame(loop);
  controls.update();
  renderer.render(scene, camera);
}
loop();
