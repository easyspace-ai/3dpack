import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { buildStudioEnv } from '../view/studioEnv';
import { enhanceMaterials } from '../geo/cellPbr';
import { C } from '../geo/materials';

/**
 * 电芯资产三方对比页 · Blender GLB vs Bob GLB
 *
 * 这个页面只回答一个问题：把 Bob（bndrwe/bob，一个 1.2MB 的纯 CPU 建模引擎）
 * 参数化建出来的电芯 GLB 丢进 three.js，观感能不能接近 Blender 建的同一颗电芯。
 *
 * 两边共用：同一套棚灯环境（buildStudioEnv）、同一组方向光、同一台相机、
 * 同一份引擎侧材质精调（enhanceMaterials）、同样的色调映射与阴影。
 * 唯一的变量是"几何和材质来自哪个建模工具"。
 *
 * 单位约定：Bob 的 GLB 按米导出（它在脚本里写了 units("mm")），
 * 我们是 1 单位 = 1mm，所以 Bob 那份要放大 1000 倍；Blender 那份本来就按 mm 导出。
 */

const SPACING = 420;
const BLENDER_URL = '/models/cell-prism-lf280k.glb';
const BOB_URL = '/models/cell-bob-lf280k.glb';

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

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(6000, 6000),
  new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.5 }),
);
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.2;
floor.receiveShadow = true;
scene.add(floor);

/**
 * Bob 的材质名是它自己那套（plastic / brushed_steel / nickel / rubber / hole_dark），
 * enhanceMaterials 的 SPEC 里只认识 nickel。这里补一层针对 Bob 材质的精调，
 * 保证"精调力度"和 Blender 那份是同一个量级，否则比出来的差异是材质配置的差异。
 */
function tuneBobMaterials(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      const p = mat as THREE.MeshPhysicalMaterial;
      switch (mat.name) {
        case 'plastic': // 蓝膜外皮
          p.roughness = 0.28;
          p.clearcoat = 0.6;
          p.clearcoatRoughness = 0.15;
          break;
        case 'brushed_steel': // 铝顶盖
          p.metalness = 0.96;
          p.roughness = 0.26;
          if ('anisotropy' in p) {
            p.anisotropy = 0.55;
            p.anisotropyRotation = Math.PI / 2;
          }
          break;
        case 'rubber': // 绝缘垫圈
          p.roughness = 0.5;
          p.clearcoat = 0.2;
          break;
        case 'hole_dark':
          p.metalness = 0.5;
          p.roughness = 0.55;
          break;
        default:
          break;
      }
      mat.needsUpdate = true;
    }
  });
}

/**
 * Bob 建模不带贴图，也不导出 UV。这里在浏览器侧给两侧大面（法线沿 ±X）
 * 现算一套平面投影 UV，把和 Blender 那份同一张印刷图贴上去——
 * 这样比出来的是"几何质量"的差异，而不是"有没有印刷"的差异。
 * 其他面（窄边、顶面）取贴图左下角的纯蓝底，看起来就是一块蓝膜。
 */
function projectLabelUV(geo: THREE.BufferGeometry): void {
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  // 平面部分（去掉两侧 R9 圆角）才是真正印标的地方，贴图只铺在这一段，
  // 否则字样会按"含圆角的外形宽度"缩放，比 Blender 那份大一圈。
  const R = 9;
  const spanZ = bb.max.z - bb.min.z - 2 * R;
  const spanY = bb.max.y - bb.min.y;
  const z0 = bb.min.z + R;
  const pos = geo.getAttribute('position');
  const nrm = geo.getAttribute('normal');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = nrm ? Math.abs(nrm.getX(i)) : 1;
    if (nx > 0.6) {
      // +X 面按 +Z 方向读；-X 面要镜像，否则字是反的
      const u = (z - z0) / spanZ;
      uv[i * 2] = x > 0 ? 1 - u : u;
      uv[i * 2 + 1] = (y - bb.min.y) / spanY;
    } else {
      uv[i * 2] = 0.02;
      uv[i * 2 + 1] = 0.02;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

const labelTex = new THREE.TextureLoader().load('/models/label_lf280k.png');
labelTex.colorSpace = THREE.SRGBColorSpace;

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

const statA = document.querySelector('#statA')!;
const statB = document.querySelector('#statB')!;

const loader = new GLTFLoader();
const maxAniso = renderer.capabilities.getMaxAnisotropy();

function place(root: THREE.Object3D, x: number): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
  // 电芯印刷面在 ±X，转 90° 让大面朝相机
  root.rotation.y = -Math.PI / 2;
  root.position.x = x;
  scene.add(root);
}

loader.load(
  BLENDER_URL,
  (gltf) => {
    const root = gltf.scene;
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.material = enhanceMaterials(m.material, maxAniso);
    });
    place(root, -SPACING / 2);
    statA.textContent = `${triCount(root)} 三角面 · 真倒角 · 防爆阀/极柱法兰/膜边为实体 · 带印刷贴图`;
  },
  undefined,
  (err) => (statA.textContent = `加载失败：${String(err)}`),
);

loader.load(
  BOB_URL,
  (gltf) => {
    const root = gltf.scene;
    root.scale.setScalar(1000); // 米 → 毫米
    tuneBobMaterials(root);
    // 蓝膜外皮补 UV + 印刷图
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.name !== 'body') return;
      projectLabelUV(m.geometry as THREE.BufferGeometry);
      const mat = m.material as THREE.MeshPhysicalMaterial;
      mat.map = labelTex;
      mat.color.set(0xffffff);
      mat.map.anisotropy = maxAniso;
      mat.needsUpdate = true;
    });
    place(root, SPACING / 2);
    statB.textContent = `${triCount(root)} 三角面 · 圆角/极柱/垫圈为实体 · 无贴图（几何只有材质）`;
  },
  undefined,
  (err) => (statB.textContent = `加载失败：${String(err)}`),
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
