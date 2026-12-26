/**
 * STEP 回归验证：用 occt-import-js 内核读 tests/steps/ 下的样例，断言都能出三角网格。
 * 运行：node scripts/verify-step.cjs
 *
 * 样例来源：
 *   cube.stp / rounded-cube.step / cube-in.step / cube-m.step  —— occt-import-js 自带的官方测试文件
 *   packforge-cube.step                                        —— 本项目程序生成（标准 AP203 MANIFOLD_SOLID_BREP）
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const occtDir = path.join(root, 'node_modules/occt-import-js');
const occtimportjs = require(path.join(occtDir, 'dist/occt-import-js.js'));

const cases = [
  { file: 'cube.stp', minTris: 12, box: [300, 300, 300], tol: 0.5 },
  { file: 'packforge-cube.step', minTris: 12, box: [300, 300, 300], tol: 0.5 },
  { file: 'rounded-cube.step', minTris: 60, box: [10, 10, 10], tol: 0.5 },
  { file: 'cube-in.step', minTris: 12, box: [1000, 1000, 1000], tol: 1 },
  { file: 'cube-m.step', minTris: 12, box: [1000, 1000, 1000], tol: 1 },
];

occtimportjs({ locateFile: (f) => path.join(occtDir, 'dist', f) }).then((occt) => {
  let bad = 0;
  for (const c of cases) {
    const p = path.join(root, 'tests/steps', c.file);
    const r = occt.ReadStepFile(fs.readFileSync(p), null);
    const meshes = r.meshes || [];
    const tris = meshes.reduce((s, m) => s + (m.index ? m.index.array.length / 3 : 0), 0);
    const mn = [Infinity, Infinity, Infinity];
    const mx = [-Infinity, -Infinity, -Infinity];
    for (const m of meshes) {
      const a = m.attributes.position.array;
      for (let i = 0; i < a.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          if (a[i + k] < mn[k]) mn[k] = a[i + k];
          if (a[i + k] > mx[k]) mx[k] = a[i + k];
        }
      }
    }
    const size = mx.map((v, i) => v - mn[i]);
    const sizeOk = c.box.every((v, i) => Math.abs(size[i] - v) <= c.tol);
    const ok = r.success === true && meshes.length > 0 && tris >= c.minTris && sizeOk;
    if (!ok) bad++;
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${c.file.padEnd(24)} meshes=${meshes.length} tris=${tris} ` +
        `size=${size.map((v) => (Number.isFinite(v) ? v.toFixed(1) : 'NaN')).join('×')} (期望 ${c.box.join('×')})`,
    );
  }
  console.log(bad === 0 ? '\nSTEP 回归全部通过' : `\n有 ${bad} 条未通过`);
  process.exit(bad === 0 ? 0 : 1);
});
