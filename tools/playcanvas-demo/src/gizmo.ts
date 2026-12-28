import * as pc from 'playcanvas';
import { CELL } from './config';
import { cyl, cone } from './prim';

export type Axis = 'x' | 'y' | 'z';

const AXIS_COLOR: Record<Axis, pc.Color> = {
  x: new pc.Color(0.32, 0.66, 1.0),
  y: new pc.Color(1.0, 0.42, 0.34),
  z: new pc.Color(0.45, 0.92, 0.68),
};

const AXIS_DIR: Record<Axis, pc.Vec3> = {
  x: new pc.Vec3(1, 0, 0),
  y: new pc.Vec3(0, 1, 0),
  z: new pc.Vec3(0, 0, 1),
};

/** 手柄长度（mm） */
const LEN = 140;
/** 射线命中判定的半径（mm） */
const HIT_R = 16;

/**
 * 三轴拖拽手柄
 *
 * 只做"看得见、抓得住"这一层：箭头几何 + 命中判定 + 把鼠标位移换算成沿轴的世界坐标。
 * 吸附、占用检查、落位回退都留给 main.ts —— 那里才知道格位规则。
 */
export class Gizmo {
  root: pc.Entity;
  private device: pc.GraphicsDevice;
  private parts: { axis: Axis; e: pc.Entity }[] = [];

  constructor(app: pc.Application) {
    this.device = app.graphicsDevice;
    this.root = new pc.Entity('gizmo');
    this.root.enabled = false;
    app.root.addChild(this.root);

    (['x', 'y', 'z'] as Axis[]).forEach((axis) => {
      const g = new pc.Entity(`axis-${axis}`);
      this.root.addChild(g);
      const mat = new pc.StandardMaterial();
      mat.diffuse = new pc.Color(0, 0, 0);
      mat.emissive = AXIS_COLOR[axis];
      mat.emissiveIntensity = 0.85;
      mat.useMetalness = false;
      mat.gloss = 0.2;
      mat.update();

      const rodLen = LEN - 28;
      // 圆柱/圆锥用真实几何（render 组件内置图元在 2.25 里不认半径/高度参数）
      if (axis === 'x') {
        cyl(g, `rod-${axis}`, 4.2, rodLen, [rodLen / 2, 0, 0], mat, [0, 0, -90], 12, false);
        cone(g, `head-${axis}`, 11, 0, 26, [rodLen + 13, 0, 0], mat, [0, 0, -90], 14);
      } else if (axis === 'y') {
        cyl(g, `rod-${axis}`, 4.2, rodLen, [0, rodLen / 2, 0], mat, [0, 0, 0], 12, false);
        cone(g, `head-${axis}`, 11, 0, 26, [0, rodLen + 13, 0], mat, [0, 0, 0], 14);
      } else {
        cyl(g, `rod-${axis}`, 4.2, rodLen, [0, 0, rodLen / 2], mat, [90, 0, 0], 12, false);
        cone(g, `head-${axis}`, 11, 0, 26, [0, 0, rodLen + 13], mat, [90, 0, 0], 14);
      }
      this.parts.push({ axis, e: g });
    });
  }

  /** 显示/跟随到某个世界坐标（传 null 隐藏） */
  show(pos: pc.Vec3 | null): void {
    if (!pos) {
      this.root.enabled = false;
      return;
    }
    this.root.enabled = true;
    this.root.setPosition(pos);
  }

  /** 电芯的推荐手柄位置：顶盖上方一点，箭头从电芯顶面伸出去 */
  static at(cellPos: pc.Vec3): pc.Vec3 {
    // 抬到铜排上面（铜排顶面在 CELL.h+9.5），三根轴才不会被电芯/铜排挡住
    return new pc.Vec3(cellPos.x, cellPos.y + CELL.h + 62, cellPos.z);
  }

  /** 射线命中了哪根轴（没命中返回 null） */
  hit(ray: { o: pc.Vec3; d: pc.Vec3 }): Axis | null {
    if (!this.root.enabled) return null;
    const o = this.root.getPosition();
    let best: Axis | null = null;
    let bestT = Infinity;
    for (const { axis } of this.parts) {
      const a = o;
      const b = o.clone().add(AXIS_DIR[axis].clone().mulScalar(LEN + 12));
      const dist = rayToSegment(ray, a, b);
      if (dist.d < HIT_R && dist.t < bestT) {
        bestT = dist.t;
        best = axis;
      }
    }
    return best;
  }

  /**
   * 把指针位置换算成"沿轴走了多远"（mm）
   * X/Z：射线打到轴所在高度的水平面，取投影；Y：用屏幕竖直位移换算（竖直方向的平面解不稳定）
   */
  axisDelta(axis: Axis, ray: { o: pc.Vec3; d: pc.Vec3 }, start: pc.Vec3, dyPix: number, camDist: number): number {
    if (axis === 'y') {
      return -dyPix * camDist * 0.0022;
    }
    const planeY = start.y;
    if (Math.abs(ray.d.y) < 1e-6) return 0;
    const t = (planeY - ray.o.y) / ray.d.y;
    if (t <= 0) return 0;
    const p = ray.o.clone().add(ray.d.clone().mulScalar(t));
    return axis === 'x' ? p.x - start.x : p.z - start.z;
  }
}

/** 射线到线段的最近距离，以及沿射线的参数 t（用来在多根轴里挑最近的那根） */
function rayToSegment(
  ray: { o: pc.Vec3; d: pc.Vec3 },
  a: pc.Vec3,
  b: pc.Vec3,
): { d: number; t: number } {
  const v = b.clone().sub(a);      // 线段方向
  const w = ray.o.clone().sub(a);  // 起点指向线段起点
  const vv = v.dot(v);
  const uu = ray.d.dot(ray.d) || 1; // 射线方向未归一化时也能用
  const uv = ray.d.dot(v);
  const uw = ray.d.dot(w);
  const vw = v.dot(w);
  const denom = uu * vv - uv * uv;

  let sc = 0; // 线段参数 0..1
  let tc = 0; // 射线参数（>=0）
  if (Math.abs(denom) < 1e-9) {
    sc = 0;
  } else {
    sc = (uu * vw - uv * uw) / denom;
    sc = Math.max(0, Math.min(1, sc));
  }
  tc = (uv * sc - uw) / uu;
  if (tc < 0) {
    tc = 0;
    const vvSafe = vv || 1;
    sc = Math.max(0, Math.min(1, vw / vvSafe));
  }

  const onSeg = a.clone().add(v.mulScalar(sc));
  const onRay = ray.o.clone().add(ray.d.clone().mulScalar(tc));
  return { d: onRay.sub(onSeg).length(), t: tc };
}
