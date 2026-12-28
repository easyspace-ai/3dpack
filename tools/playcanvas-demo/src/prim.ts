import * as pc from 'playcanvas';
import { device } from './materials';

/**
 * 圆柱 / 圆锥这类回转体，PlayCanvas 的 render 组件内置图元在 2.25 里不吃
 * `cylinder:{radius,...}` / `cone:{...}` 这些参数（控制台会警告 ignored unknown option），
 * 结果就是一根半径 0.5、高 1 的牙签。所以这里直接用几何类建网格再挂 MeshInstance。
 */

const cache = new Map<string, pc.Mesh>();

function meshOf(kind: 'cyl' | 'cone', radius: number, radius2: number, height: number, seg: number): pc.Mesh {
  const k = `${kind}:${radius}:${radius2}:${height}:${seg}`;
  let m = cache.get(k);
  if (m) return m;
  const geo =
    kind === 'cyl'
      ? new pc.CylinderGeometry({ radius, height, capSegments: seg, heightSegments: 1 })
      : new pc.ConeGeometry({ baseRadius: radius, peakRadius: radius2, height, capSegments: seg, heightSegments: 1 });
  m = pc.Mesh.fromGeometry(device(), geo);
  cache.set(k, m);
  return m;
}

export function cyl(
  parent: pc.Entity,
  name: string,
  radius: number,
  height: number,
  pos: [number, number, number],
  mat: pc.StandardMaterial,
  euler: [number, number, number] = [0, 0, 0],
  segments = 20,
  shadow = true,
): pc.Entity {
  const e = new pc.Entity(name);
  const mi = new pc.MeshInstance(meshOf('cyl', radius, radius, height, segments), mat);
  mi.castShadow = shadow;
  mi.receiveShadow = shadow;
  e.addComponent('render', { meshInstances: [mi] });
  e.setLocalPosition(pos[0], pos[1], pos[2]);
  e.setLocalEulerAngles(euler[0], euler[1], euler[2]);
  parent.addChild(e);
  return e;
}

export function cone(
  parent: pc.Entity,
  name: string,
  baseRadius: number,
  tipRadius: number,
  height: number,
  pos: [number, number, number],
  mat: pc.StandardMaterial,
  euler: [number, number, number] = [0, 0, 0],
  segments = 16,
): pc.Entity {
  const e = new pc.Entity(name);
  const mi = new pc.MeshInstance(meshOf('cone', baseRadius, tipRadius, height, segments), mat);
  mi.castShadow = false;
  mi.receiveShadow = false;
  e.addComponent('render', { meshInstances: [mi] });
  e.setLocalPosition(pos[0], pos[1], pos[2]);
  e.setLocalEulerAngles(euler[0], euler[1], euler[2]);
  parent.addChild(e);
  return e;
}
