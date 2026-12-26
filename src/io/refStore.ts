/**
 * 参考件持久化：把导入的模型（已烘成 GLB）存进 IndexedDB，
 * 这样刷新 / 关页面再回来，参考件还在，不用重新等 80 秒解析 STEP。
 */

const DB_NAME = 'packforge';
const DB_VER = 2; // v2.8 起同一个库里有 projects 表，版本必须同步
const STORE = 'ref';
const KEY = 'current';

export type RefMeta = { name: string; scale: number };

type RefRecord = { glb: ArrayBuffer; meta: RefMeta };

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRef(glb: ArrayBuffer, meta: RefMeta): Promise<void> {
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({ glb, meta } satisfies RefRecord, KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function loadRef(): Promise<RefRecord | null> {
  const db = await openDB();
  try {
    const rec = await new Promise<RefRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(req.result as RefRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    return rec ?? null;
  } finally {
    db.close();
  }
}

export async function clearRef(): Promise<void> {
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
