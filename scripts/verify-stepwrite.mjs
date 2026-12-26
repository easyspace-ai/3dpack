/**
 * STEP 写出回归：用项目自己写的 faceted writer 生成 STEP，再用 OCCT（occt-import-js）读回，
 * 断言零件数、三角形数与包围盒都对得上。
 * 运行：node --experimental-strip-types scripts/verify-stepwrite.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const occtDir = path.join(root, 'node_modules/occt-import-js');
const occtimportjs = require(path.join(occtDir, 'dist/occt-import-js.js'));

const { partsToStep, stepString } = await import(path.join(root, 'src/io/stepWrite.ts'));

/** 轴对齐盒子的 12 个三角（外向） */
function boxTris(x0, y0, z0, x1, y1, z1) {
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const f = [
    [0, 3, 2], [0, 2, 1], // -z
    [4, 5, 6], [4, 6, 7], // +z
    [0, 1, 5], [0, 5, 4], // -y
    [3, 7, 6], [3, 6, 2], // +y
    [0, 4, 7], [0, 7, 3], // -x
    [1, 2, 6], [1, 6, 5], // +x
  ];
  const pos = [];
  for (const t of f) for (const i of t) pos.push(...v[i]);
  return new Float32Array(pos);
}

const parts = [
  { name: '箱体外壳', position: boxTris(0, 0, 0, 340, 232, 580) },
  { name: '电池包 A-铜排', position: boxTris(20, 232, 20, 300, 236, 60) },
];

const text = partsToStep(parts, { title: '回归测试包', at: new Date('2026-12-26T00:00:00Z') });
const out = '/tmp/pf-stepwrite.step';
fs.writeFileSync(out, text);

let bad = 0;
const ok = (cond, msg) => {
  if (!cond) bad += 1;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
};

ok(text.startsWith('ISO-10303-21;'), '文件头合法');
ok(text.includes('END-ISO-10303-21;'), '文件尾合法');
ok(stepString('箱体外壳') === "'\\X2\\7BB14F53591658F3\\X0\\'", '中文按 \\X2\\ 转义');
ok(!/\bNaN\b|Infinity/.test(text), '没有 NaN / Infinity');
// 所有 #id 引用都必须指向已定义的实体，且不能撞号
const defined = new Set();
const refs = [];
for (const line of text.split('\n')) {
  const m = /^#(\d+)=/.exec(line);
  if (m) defined.add(Number(m[1]));
  for (const r of line.matchAll(/#(\d+)/g)) refs.push(Number(r[1]));
}
const missing = refs.filter((n) => !defined.has(n));
ok(missing.length === 0, `引用全部有定义（未解析 ${missing.length} 个）`);
ok(defined.size === Math.max(...defined), `编号连续无撞号（共 ${defined.size} 个实体）`);
ok((text.match(/SHELL_BASED_SURFACE_MODEL/g) || []).length === 2, '两个零件的曲面模型');
ok((text.match(/NEXT_ASSEMBLY_USAGE_OCCURRENCE/g) || []).length === 2, '装配里两个子件');
ok(text.includes('SI_UNIT(.MILLI.,.METRE.)'), '单位声明 mm');

const occt = await occtimportjs({ locateFile: (f) => path.join(occtDir, 'dist', f) });
const r = occt.ReadStepFile(fs.readFileSync(out), { linearDeflection: 0.2 });
const meshes = r.meshes || [];
let tris = 0;
const mn = [Infinity, Infinity, Infinity];
const mx = [-Infinity, -Infinity, -Infinity];
for (const m of meshes) {
  const a = m.attributes.position.array;
  tris += (m.index ? m.index.array.length : a.length / 3) / 3;
  for (let i = 0; i < a.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      if (a[i + k] < mn[k]) mn[k] = a[i + k];
      if (a[i + k] > mx[k]) mx[k] = a[i + k];
    }
  }
}
const size = mx.map((v, i) => v - mn[i]);
ok(r.success === true, 'OCCT 读回成功');
ok(meshes.length === 2, `OCCT 读到 ${meshes.length} 个零件（期望 2）`);
ok(tris === 24, `三角形 ${tris}（期望 24）`);
ok(
  Math.abs(size[0] - 340) < 0.01 && Math.abs(size[1] - 236) < 0.01 && Math.abs(size[2] - 580) < 0.01,
  `包围盒 ${size.map((v) => v.toFixed(2)).join(' × ')}（期望 340 × 236 × 580）`,
);
ok(meshes.every((m) => String(m.name || '').length > 0), '零件名保留');

console.log(`\nSTEP 写出体积：${(fs.statSync(out).size / 1024).toFixed(1)} KB（24 三角）`);
console.log(bad === 0 ? 'STEP 写出回归全部通过' : `有 ${bad} 条未通过`);
process.exit(bad === 0 ? 0 : 1);
