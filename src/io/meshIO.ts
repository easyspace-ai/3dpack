import * as THREE from 'three';
import type { ParsedMeshFile, RawMesh } from './meshTypes';

export type StageFn = (stage: string, extra?: number) => void;

interface WorkerDone {
  type: 'done';
  ok: boolean;
  ms: number;
  error?: string;
  meshes?: Array<{ position: Float32Array; index: Uint32Array | null; name?: string }>;
}

/** STEP：放 Worker 里解析（大文件 40–80s，不冻结界面） */
function parseStep(file: File, onStage?: StageFn, deflection = 0.35): Promise<ParsedMeshFile> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/stepParse.worker.ts', import.meta.url), { type: 'module' });
    const t0 = Date.now();
    let stage = 'loading';
    const timer = window.setInterval(() => {
      onStage?.(stage, Math.round((Date.now() - t0) / 100) / 10);
    }, 500);
    worker.onmessage = (ev: MessageEvent<WorkerDone | { type: 'stage'; stage: string }>) => {
      if (ev.data.type === 'stage') {
        stage = (ev.data as { stage: string }).stage;
        onStage?.(stage);
        return;
      }
      const d = ev.data as WorkerDone;
      window.clearInterval(timer);
      worker.terminate();
      if (!d.ok || !d.meshes) {
        reject(new Error(d.error ?? 'STEP 解析失败'));
        return;
      }
      resolve({
        meshes: d.meshes.map((m) => ({ position: m.position, index: m.index, name: m.name })),
        ms: d.ms,
        note: 'STEP',
      });
    };
    worker.onerror = (e) => {
      window.clearInterval(timer);
      worker.terminate();
      reject(new Error(`解析线程出错：${e.message || 'unknown'}`));
    };
    void file.arrayBuffer().then((buf) => {
      onStage?.('parsing');
      worker.postMessage({ buf, linearDeflection: deflection, angularDeflection: 0.45 }, [buf]);
    });
  });
}

function collectMeshes(root: THREE.Object3D): RawMesh[] {
  const out: RawMesh[] = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    const pos = g.getAttribute('position');
    if (!pos) return;
    const p = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      p[i * 3] = pos.getX(i);
      p[i * 3 + 1] = pos.getY(i);
      p[i * 3 + 2] = pos.getZ(i);
    }
    const idx = g.getIndex();
    out.push({
      position: p,
      index: idx ? new Uint32Array(idx.array as ArrayLike<number>) : null,
      name: m.name,
    });
  });
  return out;
}

async function parseGltf(file: File): Promise<ParsedMeshFile> {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const buf = await file.arrayBuffer();
  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(buf, '', (g) => resolve(g as unknown as { scene: THREE.Group }), reject);
  });
  return { meshes: collectMeshes(gltf.scene), ms: 0, note: 'GLB' };
}

const parseStl = async (file: File): Promise<ParsedMeshFile> => {
  const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
  const geo = new STLLoader().parse(await file.arrayBuffer());
  const mesh = new THREE.Mesh(geo);
  return { meshes: collectMeshes(mesh), ms: 0, note: 'STL' };
};

const parseObj = async (file: File): Promise<ParsedMeshFile> => {
  const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
  const obj = new OBJLoader().parse(await file.text());
  return { meshes: collectMeshes(obj), ms: 0, note: 'OBJ' };
};

export const MESH_EXT = ['.step', '.stp', '.stl', '.glb', '.gltf', '.obj'];

export function isMeshFile(name: string): boolean {
  const lower = name.toLowerCase();
  return MESH_EXT.some((e) => lower.endsWith(e));
}

export async function parseMeshFile(file: File, onStage?: StageFn): Promise<ParsedMeshFile> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.step') || lower.endsWith('.stp')) return parseStep(file, onStage);
  if (lower.endsWith('.stl')) return parseStl(file);
  if (lower.endsWith('.glb') || lower.endsWith('.gltf')) return parseGltf(file);
  if (lower.endsWith('.obj')) return parseObj(file);
  throw new Error('只支持 STEP / STP / STL / GLB / GLTF / OBJ');
}

/** 把解析出的网格拼成一个 Object3D（平均颜色，用于参考模型 / 导出） */
export function meshesToObject(meshes: RawMesh[]): THREE.Object3D {
  const group = new THREE.Group();
  for (const m of meshes) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
    if (m.index) g.setIndex(new THREE.BufferAttribute(m.index, 1));
    g.computeVertexNormals();
    group.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x9fb4cc, metalness: 0.1, roughness: 0.85 })));
  }
  return group;
}
