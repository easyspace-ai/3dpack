import * as THREE from 'three';

/**
 * 摄影棚环境贴图（自研）
 *
 * 一件金属或塑料看起来"有质感"，九成靠环境反射：面上得有一条亮带、边上有高光，
 * 暗部还得有冷调的轮廓光。默认的 RoomEnvironment 是四面均匀的白房间，反射出来一片
 * 平，东西全像糊了层塑料膜。
 *
 * 这里自己搭一个黑屋子 + 三块灯板：
 *  - 主光：右上前方的大柔光箱（冷白，最亮）
 *  - 补光：左后方的暖板（暖白，稍暗）
 *  - 轮廓：后方一条细长冷蓝灯管（让边缘有一条亮边）
 * 用 PMREM 烘成环境贴图，物体会自动"吃到"这些反射。
 */
export function buildStudioEnv(renderer: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene();

  // 天空：一张垂直渐变的球（天顶很亮、地平线转灰、地面压暗）。
  // 这一步是质感的关键：金属面上要有大片柔和的灰白高光，只有几块灯板的话，
  // 面会变成又暗又光的镜子，看起来像塑料。渐变球相当于一只不花钱的柔光箱。
  const cv = document.createElement('canvas');
  cv.width = 8;
  cv.height = 256;
  const g = cv.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, '#f2f7ff');
  grad.addColorStop(0.38, '#a6b2c2');
  grad.addColorStop(0.52, '#4b555f');
  grad.addColorStop(0.75, '#1a1f26');
  grad.addColorStop(1.0, '#080a0d');
  g.fillStyle = grad;
  g.fillRect(0, 0, 8, 256);
  const sky = new THREE.CanvasTexture(cv);
  sky.colorSpace = THREE.SRGBColorSpace;
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(34, 24, 16),
    new THREE.MeshBasicMaterial({ map: sky, side: THREE.BackSide }),
  );
  scene.add(dome);

  // 灯板：MeshBasic 不吃光，颜色可以大于 1，PMREM 的浮点目标能保住这份亮度
  const panel = (w: number, h: number, rgb: [number, number, number], pos: [number, number, number], look: [number, number, number]) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(rgb[0], rgb[1], rgb[2]), side: THREE.DoubleSide }),
    );
    m.position.set(pos[0], pos[1], pos[2]);
    m.lookAt(new THREE.Vector3(look[0], look[1], look[2]));
    scene.add(m);
  };

  // 主柔光箱（右上前方）：比原来更大更柔，金属面上是一条长长的亮带而不是一个亮点
  panel(13, 15, [1.75, 1.85, 2.05], [11, 8, 9], [0, 0, 0]);
  // 暖补光（左后方，略低）
  panel(10, 11, [0.95, 0.8, 0.66], [-11, 3, -7], [0, 0, 0]);
  // 顶部窄条：给顶面压一条干净的高光带
  panel(16, 2.6, [2.2, 2.3, 2.5], [0, 14, 0.5], [0, 0, 0]);
  // 后方冷蓝轮廓灯
  panel(2.4, 10, [0.32, 0.58, 1.15], [0, 5, -13], [0, 0, 0]);

  const pmrem = new THREE.PMREMGenerator(renderer);
  // sigma 调大：环境越模糊，金属上的反射越像磨过的，而不是镜子
  const env = pmrem.fromScene(scene, 0.05).texture;
  pmrem.dispose();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
  return env;
}
