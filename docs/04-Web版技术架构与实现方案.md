# Web 版技术架构与实现方案

> 目标：**浏览器里复刻视频里那套「拖一下就好」的 3D 手感**，并做到能出车间可用的 DXF。
> 前置：`03-功能全图（逐帧拆解）.md` 为功能权威清单，本文件为技术实现权威。
> 日期：2026-12-26

---

## 0. 验收定义（先定死"什么叫做到了"）

| 指标 | 目标 |
| --- | --- |
| 首屏可用 | ≤ 2s（含电芯库） |
| 2000 颗电芯场景 | 稳定 55~60fps，draw call ≤ 40 |
| 拖绿箭复制 | 从按下到出现第一个幽灵 ≤ 16ms；拖到 100 颗不掉帧 |
| 走线重算（24S3P 单层） | ≤ 300ms（Worker 内） |
| 干涉全量检查（2000 件） | ≤ 200ms（Worker 内） |
| 箱体改尺寸 → 内部件与开孔跟随 | ≤ 100ms，且孔位不漂 |
| 出图 | DXF 可被 AutoCAD / 激光切割软件直接打开，单位 mm，图层正确 |
| 包体 | gzip ≤ 2.5MB（不含电芯库 JSON） |

---

## 1. 技术栈定版

| 位置 | 选型 | 版本 | 备注 |
| --- | --- | --- | --- |
| 语言 | TypeScript strict | 5.x | `noUncheckedIndexedAccess: true`，几何索引越界必须报错 |
| 构建 | Vite | 6.x | |
| UI | React 18 | | 只做面板/弹窗，不碰 canvas |
| 状态 | zustand + immer | | Document 单一来源；immer 做结构共享，撤销栈才省内存 |
| 3D | three.js | r170+ | 裸用，不上 react-three-fiber（自定义 gizmo 用命令式更可控） |
| 相机控制 | `camera-controls`（three-stdlib 生态） | | 比 OrbitControls 平滑，支持阻尼与 fitToBox |
| 2D 三角化 | earcut | | 带孔板件 |
| 布尔（按需） | manifold-3d（WASM） | | 只在异形仓/复杂件，跑 Worker |
| 单测 | Vitest | | **domain/ 与 io/dxf 必须有测试** |
| E2E | Playwright | | 只做冒烟：新建→排布→走线→导出 |
| 包体分析 | rollup-plugin-visualizer | | 守住 2.5MB |

**不引入**：OSCT/opencascade、Babylon、任何 UI 组件库（参数面板自研，10 个控件就够）。

---

## 2. 分层架构

```
┌──────────────────────────────────────────────────────────────┐
│ app/  UI 外壳：菜单、左库、右面板、底提示、快捷键、命令总线      │
├──────────────────────────────────────────────────────────────┤
│ ui/   React 组件（纯展示 + 受控输入），只读 store，只发 command │
├──────────────────────────────────────────────────────────────┤
│ view/ three.js 层：视口、场景同步、Gizmo、拾取、标注、交互状态机 │
│       ⚠ 只读 Document + 派生结果，绝不写 Document               │
├──────────────────────────────────────────────────────────────┤
│ doc/  Document 模型 + store + 选择集 + 命令 + 撤销栈            │
├──────────────────────────────────────────────────────────────┤
│ domain/  纯函数，零依赖 three/React/DOM —— 100% 可单测           │
│          layout · routing · enclosure · unfold · collision ·   │
│          electrical · bom                                     │
├──────────────────────────────────────────────────────────────┤
│ geo/  领域描述 → BufferGeometry（原型缓存、实例化、孔板生成）    │
├──────────────────────────────────────────────────────────────┤
│ workers/  routing · collision · unfold · csg（全部可中断）      │
├──────────────────────────────────────────────────────────────┤
│ io/  Platform 抽象（fs/dialog/clipboard/print）+ DXF/CSV/工程   │
└──────────────────────────────────────────────────────────────┘
```

**三条铁律：**

1. `domain/` 不许 import three、React、DOM。它是纯数据进纯数据出。这样走线与展开才测得住。
2. `view/` 单向读，任何用户操作都必须变成 `Command`，绝不直接改 Document。撤销才有救。
3. `ui/` 不许持有几何数据。面板上显示的所有数字都来自 Document 或派生结果。

---

## 3. 目录结构

```
src/
├─ main.tsx
├─ app/
│  ├─ App.tsx
│  ├─ layout/{TopBar,LeftDock,RightPanel,BottomBar,ViewportHost}.tsx
│  ├─ commands/{bus.ts,stack.ts,types.ts,impl.ts}
│  ├─ shortcuts.ts
│  └─ modes.ts                    // 当前工具模式：select | placeCell | route | cutout
├─ doc/
│  ├─ schema.ts                   // 全部类型定义
│  ├─ defaults.ts
│  ├─ migrate.ts                  // version → version
│  ├─ selectors.ts                // 派生只读查询（isDirty、当前仓、选中件…）
│  └─ store.ts                    // zustand + immer + undo
├─ domain/
│  ├─ cell/{types,terminals,polarity}.ts
│  ├─ layout/{array,snap,pitch,align}.ts
│  ├─ routing/{topo,route,busbar,normalizeNo}.ts
│  ├─ enclosure/{parametric,anchors,cutouts,clearance}.ts
│  ├─ unfold/{bends,flat,relief,mapHoles}.ts
│  ├─ collision/{hash,sat,cylinder,report}.ts
│  ├─ electrical/{pack,current}.ts
│  └─ bom/{build}.ts
├─ geo/
│  ├─ primitives/{cellGeom,plateGeom,barGeom,boxGeom}.ts
│  ├─ plateWithHoles.ts           // 2D 布尔 + earcut + 侧壁
│  ├─ instancing.ts               // 合批与实例矩阵
│  └─ cache.ts                    // 原型几何缓存
├─ view/
│  ├─ Viewport.ts                 // renderer/scene/camera/loop
│  ├─ scene/{lights,grid,env,shadow}.ts
│  ├─ sync/{cellsSync,barsSync,enclosureSync,accessorySync}.ts
│  ├─ gizmo/{handle,gizmoSet,hitArea}.ts
│  ├─ overlay/{labels,viewCube,hintBar,axisIndicator}.ts
│  ├─ pick.ts
│  └─ interact/{stateMachine,dragTranslate,dragArray,dragResize,boxSelect}.ts
├─ workers/
│  ├─ routing.worker.ts
│  ├─ collision.worker.ts
│  └─ unfold.worker.ts
├─ io/
│  ├─ platform.ts                 // 接口
│  ├─ platform.web.ts             // 浏览器实现
│  ├─ project.ts                  // .packproj 读写
│  ├─ dxf/{writer,preview,layers}.ts
│  └─ csv.ts
├─ data/cells.json                // 内置电芯库（含品牌/型号/尺寸/容量/端子）
└─ ui/
   ├─ panel/{Section,NumberField,Slider,Toggle,Select,ColorTag}.tsx
   ├─ panels/{EnclosurePanel,CellPanel,PackPanel,RoutePanel,CutoutPanel,CladdingPanel,CheckPanel}.tsx
   ├─ dialogs/{CellPicker,PresetDialog,ExportDialog,NewProject}.tsx
   └─ common/{Button,Popover,Hint}.tsx
```

---

## 4. 数据模型

```ts
// ---------- 顶层 ----------
export interface Project {
  version: 1;
  units: 'mm';
  meta: { name: string; created: string; updated: string };
  cells: CellType[];              // 本项目引用的电芯型号（快照，离线可开）
  enclosure: Enclosure;           // 约束域（电池仓）
  packs: Pack[];                  // 一个仓里可放多个包（阶梯仓/异形仓）
  view: ViewState;                // 相机、剖切、标注开关（也序列化，方便复原现场）
}

// ---------- 约束域 ----------
export interface Enclosure {
  shape: 'box' | 'T' | 'L' | 'step';
  inner: { w: number; h: number; d: number };   // 内尺寸
  segments?: { w: number; h: number; d: number; offset: [number, number, number] }[]; // 异形拼块
  wall: number;                                  // 壁厚
  bendRadius: number;
  clearance: { xl: number; xr: number; yb: number; yt: number; zf: number; zb: number };
  visible: boolean;                              // 半透明盒显示开关
}

// ---------- 一个包 ----------
export interface Pack {
  id: string;
  name: string;
  origin: [number, number, number];   // 相对约束域原点
  layers: Layer[];                    // 上下层
  routing: RoutingConfig;
  accessories: Accessory[];           // 保护板/连接器/开关/熔断器
  cables: Cable[];
  cladding: Cladding;
  electrical: { series: number; parallel: number };
}

export interface Layer {
  id: string;
  index: number;                      // 0=底，1=上
  gapToPrev: number;                  // 与下一层的层间距（下往上量）
  groups: CellGroup[];
  separator?: { thickness: number; auto: boolean };  // 层间隔板
}

export interface CellGroup {
  id: string;
  typeId: string;
  cells: Cell[];
  origin: [number, number, number];   // 相对层
}

export interface Cell {
  id: string;
  no: number;                          // 电气编号，决定走线
  pos: [number, number, number];       // 组内局部坐标
  rotY: 0 | 90 | 180 | 270;            // 只允许 90° 倍数
  flipped: boolean;                    // 绕自身法线翻转（双并后串用）
}

// ---------- 电芯型号 ----------
export interface CellType {
  id: string;
  form: 'prism' | 'cylinder' | 'pouch' | 'blade';
  brand?: string; model?: string;
  l: number; w: number; t: number;     // 长、宽、厚（不用 cm，统一 mm）
  capacityAh?: number; voltage?: number; weightKg?: number;
  terminal: {
    shape: 'square' | 'round';
    size: [number, number];            // 方形长宽 / 圆形直径
    inset: [number, number];           // 极柱中心相对边缘的偏移
    layout: 'same-side' | 'opposite';  // 两柱是否同侧
  };
  color?: string;                      // 可选，不同型号区分色
  custom?: boolean;
}

// ---------- 走线 ----------
export interface RoutingConfig {
  mode: 'series-first' | 'parallel-first';
  startCorner: 'FL' | 'FR' | 'BL' | 'BR';
  rowDir: 'x' | 'y';
  layerLink: 'side-wrap' | 'slot' | 'cable';
  totalPositive: NodeRef;
  totalNegative: NodeRef;
  overrides: {
    removed: string[];                 // 被手工删掉的 edge id
    added: { from: NodeRef; to: NodeRef }[];
    widths: Record<string, number>;    // edge id → 宽度
    levels: Record<string, number>;    // edge id → 强制层
  };
}

export type NodeRef = { cellId: string; pole: '+' | '-' };

// ---------- 包覆 ----------
export interface Cladding {
  epoxy: { enabled: boolean; thickness: number };
  foam:  { enabled: boolean; thickness: number };
  shell: { enabled: boolean; thickness: number; opacity: number };
  cutouts: Cutout[];                   // 泄压阀/走线孔（属于包覆件，不是箱体）
}

// ---------- 开孔（面板特征） ----------
export interface Cutout {
  id: string;
  target: 'shell' | 'epoxy' | 'separator' | 'cover';
  panel: 'bottom'|'top'|'left'|'right'|'front'|'back';
  uv: [number, number];                // ← 面板局部坐标，不存世界坐标
  anchor: 'free'|'left'|'right'|'top'|'bottom'|'center-h'|'center-v';
  rot: 0|90|180|270;
  profile: Profile;                    // 归一化轮廓
  ownerId?: string;                    // 由哪个元器件产生
}

export type Profile =
  | { kind: 'circle'; r: number }
  | { kind: 'rect'; w: number; h: number; radius: number }
  | { kind: 'poly'; pts: [number, number][] };

// ---------- 派生（**不序列化**） ----------
interface Derived {
  rev: number;
  topology?: { nodes: NodeRef[]; edges: TopoEdge[] };
  busbars?: BusbarPath[];
  collision?: CollisionReport;
  flat?: { panels: FlatPanel[]; outline: Poly[]; bends: BendLine[] };
  bom?: BomRow[];
  electrical?: { voltage: number; capacityAh: number; energyKwh: number; weightKg: number };
}
```

**为什么 `Derived` 不进文件**：铜排几何、展开轮廓、干涉结果全是从 Document 算出来的。一旦序列化就会版本不一致、改一个参数要同步十个字段。**只存输入，永远只存输入。**

---

## 5. 重建管线（Reconciler）

所有变更走这条线，**没有第二条路**。

```
用户操作 → Command.execute(doc) → 新 doc (immer)
        → 标记 dirty 集
        → rAF 中 flushRebuild(budgetMs = 4)
```

```ts
type Dirty = {
  cells?: boolean;        // 位置/朝向/编号变了
  topology?: boolean;     // 串并配置/编号变了 → 走线要重算
  routing?: boolean;      // 只是宽度/层高变了
  enclosure?: boolean;    // 箱体尺寸/壁厚变了 → 特征重定位 + 展开
  cladding?: boolean;
  collision?: boolean;
  unfold?: boolean;
  bom?: boolean;
};
```

**执行顺序（有依赖，不能乱）：**

```
cells → enclosure(特征重定位) → cladding → topology → routing
      → collision → unfold → bom
```

**分片策略**：每帧只花 4ms 做重建，剩下的排队到下一帧。避免"拖一下卡 500ms"。

**Worker 边界**：

| 任务 | 位置 | 理由 |
| --- | --- | --- |
| 阵列生成、吸附、编号规范化 | 主线程 | 纯数学，微秒级 |
| 拓扑求解 + 路由 | **Worker** | 24S3P 可能 300ms |
| 干涉检测 | **Worker** | 2000 件 200ms |
| 展开 + DXF 生成 | **Worker** | 几十毫秒，且导出时不该阻塞 |
| 几何三角化（多电芯类型首次加载） | 主线程（缓存） | 只算一次 |
| 异形件 CSG | **Worker** | manifold 在 WASM 里 |

**Worker 协议必须带版本号**：

```ts
// 主 → Worker
{ type: 'route', rev: 42, input: RoutingInput }
// Worker → 主
{ type: 'route', rev: 42, result: BusbarPath[] }
// 主线程丢弃 rev < currentRev 的结果
```

没有这个 `rev`，快速拖动时会看到"旧结果覆盖新结果"的鬼影。

---

## 6. 交互引擎（这是"手感"的全部）

### 6.1 状态机（唯一入口）

```
                ┌──────────┐
     pointerdown│  Idle    │ pointerdown on empty
     on handle  └────┬─────┘──────────────► Orbit（交给 camera-controls）
                    ▼
              ┌──────────────┐   Esc / pointerup(cancel)
              │ Dragging     │──────────────────► Idle
              │  kind:       │
              │  translate   │   pointerup(commit)
              │  array       │──────────► Command → Idle
              │  rotate      │
              │  resize      │
              │  cutout      │
              └──────────────┘
```

- **只有 `InteractionController` 监听 canvas 的 pointer 事件**，其它模块一律不监听。这是避免"拖动时相机也在转"的唯一办法。
- 拖动期间 `camera-controls.enabled = false`。
- 用 `setPointerCapture`，鼠标移出窗口也能继续拖。

### 6.2 语义化 Gizmo

不是 `TransformControls`，是自研的三色手柄组：

| 颜色 | 形状 | 行为 | 出现在 |
| --- | --- | --- | --- |
| 绿 | 箭头（+轴） | **沿轴复制阵列** | 选中电芯时 |
| 红 | 箭头 | 移动 | 选中任何件 |
| 蓝 | 箭头 | 旋转 / 改高度 | 选中电芯时 |
| 粉 | 角点方块 | 拉伸箱体 / 缩放件 | 选中箱体时 |
| 白 | 面中心方块 | 单轴拉伸 | 选中箱体时 |

**实现要点：**

1. **独立 overlay 场景二次渲染**，保证不被几何遮挡：
   ```ts
   renderer.autoClear = false;
   renderer.clear();
   renderer.render(scene, camera);
   renderer.clearDepth();
   renderer.render(gizmoScene, gizmoCamera);
   ```
2. **屏幕空间恒定大小**：每帧
   ```ts
   const k = camera.position.distanceTo(gizmoPos) * Math.tan(fov/2) * 2 / viewportH;
   handle.scale.setScalar(k * BASE_SIZE);
   ```
3. **命中体比视觉大**：不可见圆柱，半径 = 视觉半径 × 1.8。小屏也好点。
4. **拾取优先级**：`gizmo → 实体 → 地面`。gizmo 命中就 return，不再往下。
5. **hover 反馈**：命中后 `material.color.offsetHSL(0,0,0.18)` + `cursor: grab`。

### 6.3 拖拽复制（最核心的一招）

```
pointerdown(绿箭头)
  ├ 记录 axis、起点世界坐标 P0、包围盒
  ├ 计算节距 pitch = cellSize[axis] + gap
  ▼
pointermove
  ├ 鼠标射线与"过 P0 垂直于相机的平面"求交 → P
  ├ Δ = dot(P - P0, axis)
  ├ steps = Math.round(Δ / pitch)            ← 整步吸附，手不抖
  ├ 更新幽灵：克隆 InstancedMesh 的 count = steps（材质 opacity 0.28）
  ├ 更新浮动标注：「×{steps}  总长 {steps*pitch}mm」
  ├ 更新底部提示：「松手生成 {steps} 颗」
  └ 若 P=2 且开启双并后串 → 幽灵的极性按 (i/P)%2 交替
  ▼
pointerup
  └ ArrayCreateCommand{ count, axis, start, polarityRule } → 一次性提交
```

**关键点：**

- 幽灵**不新建 geometry**，直接复用主 `InstancedMesh` 的 geometry，用第二个 `InstancedMesh` 实例、`count` 动态改。
- 整步吸附 + 幽灵，是「拖一下就好」的全部秘密。
- 提交**一条** Command（不是 N 条），否则撤销 100 次。

### 6.4 吸附

| 类型 | 触发 | 算法 |
| --- | --- | --- |
| 网格吸附 | 拖动中 | 位置按 `pitch` 取整 |
| 贴边吸附 | 靠近其它件 ≤ 2mm 或屏幕 8px | 比较 AABB 的 6 个面距离，取最小 |
| 面吸附 | 拖元器件/保护板 | 屏幕空间射线命中面 → 贴到面上 |
| 对齐吸附 | 多选移动 | 与已有件的中心线/边缘线对齐 |

统一成一个 `resolveSnap(candidate, context): Position`，返回吸附后的位置 + 命中的吸附类型（用于绘制吸附提示线）。

### 6.5 标注（CSS2D，但有预算）

- 用 `CSS2DRenderer`（DOM 层，清晰、可样式化、免费抗锯齿）。
- **硬上限 60 个**：只给「当前拖拽 + 选中件 + 用户开启的关键尺寸」建标注。2000 颗电芯每颗一个标注会直接卡死。
- 拖拽标注：一个固定 `div`，位置贴在鼠标旁边，内容由状态机写入，不走 CSS2D 排队。

### 6.6 ViewCube

- 用 `renderer.setScissorTest` 在视口右上角开 96×96 的第二视口，正交相机 + 一个立方体（6 面用 `CanvasTexture` 画「前/后/左/右/上/下」）。
- 命中：`raycaster` 拿到 `faceIndex` → 查表得目标四元数 → 相机 300ms tween（`camera-controls` 的 `rotateTo` 支持）。
- 棱角命中（可选 P1）：用 26 个方向查表。

---

## 7. 渲染方案（照着调参数）

### 7.1 renderer / 相机

```ts
const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance', stencil: true });
renderer.outputColorSpace = SRGBColorSpace;
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFSoftShadowMap;
renderer.localClippingEnabled = true;   // 剖切
```
相机：`PerspectiveCamera(38, aspect, 1, 20000)` —— 焦距偏长（38°）才像工程软件，广角会变形。
初始视角：轴测 `(1, -1, 1)` 归一化 × 距离，`fitToBox(enclosure)`。

### 7.2 光照（金属感 = 环境贴图）

```ts
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;  // 关键
const hemi = new HemisphereLight(0x9fc4ff, 0x0a1220, 0.55);
const key  = new DirectionalLight(0xffffff, 2.4);  key.position.set(600, 900, 500);
const fill = new DirectionalLight(0x9fb8d8, 0.45); fill.position.set(-500, 300, -400);
```
- 阴影只开 `key`，`shadow.mapSize = 2048`，`shadow.camera` 用包体 AABB **紧贴收缩**（不然 2000 颗电芯的阴影会糊成一片）。
- 地面只接收阴影：`ShadowMaterial({ opacity: 0.25 })`。

### 7.3 地面网格（不要用 GridHelper）

自绘 shader 平面：
- 两层频率：10mm 细线（`#1b2a3d`，opacity 0.5）、100mm 粗线（`#24384f`，opacity 0.9）
- 用 `fwidth()` 做抗锯齿
- 距相机 > 8m 时用 `smoothstep` 淡出到 `#0a1018`，避免摩尔纹

### 7.4 材质表

| 对象 | 材质 | 参数 |
| --- | --- | --- |
| 电芯侧壁 | MeshStandardMaterial | `#1c4bb0`，metalness 0.35，roughness 0.4 |
| 电芯顶面 | 同上 | `#e8eef7`，roughness 0.6 |
| 极柱 | 同上 | `#c9d3e0`，metalness 0.9，roughness 0.2 |
| 铜排 | 同上 | `#e0a066`，metalness 1.0，roughness 0.28 |
| 绝缘垫 | 同上 | `#f0dcc0`，roughness 0.7 |
| 环氧板 | 同上 | `#e8dc8a`，roughness 0.9 |
| 泡棉 | 同上 | `#d8dde3`，roughness 1.0 |
| 箱体 | 同上 | `#8e97a6`，metalness 0.6，roughness 0.5，`transparent` 可选 |
| 约束盒 | MeshBasicMaterial | `#2fd08a`，opacity 0.10，`depthWrite:false`，`side:DoubleSide` + 边线 |
| 幽灵 | 复用主材质 | opacity 0.28，`depthWrite:false` |
| 选中描边 | LineSegments(EdgesGeometry) | `#2f9cff` |

### 7.5 实例化（性能命门）

```ts
// 每种电芯型号一个 InstancedMesh
// 几何 = 合并的「壳 + 顶面 + 2 极柱」，用 2 个 material group（壳/极柱不同金属度）
// → 每种型号 2 个 draw call
```

**编号渲染**（视频里电芯侧面有巨大数字 12/13，顶面有 1..24）：
- 不做 2000 个 Sprite。做法：
  1. 预生成一张数字图集 `CanvasTexture`（0–999，每格 64×64，共 1024×1024）
  2. 建一个**专用的 InstancedMesh 平面**（贴在电芯指定面外 0.05mm）
  3. `InstancedBufferAttribute` 存每颗的 `uvOffset` + `面索引`
  4. `onBeforeCompile` 注入：按面索引旋转 UV，按 uvOffset 采样图集，透明背景
- 结果：**所有编号 1 个 draw call**，考 100 也不掉帧。

**铜排**：
- 直条：所有直条共用同一截面几何，靠 `instance.matrix` 的 scale 改长度 → 1 个 InstancedMesh
- 跨接（U/Z 型）：参数只有 3 个（腿长 A、腿长 B、抬升 H），按离散档位缓存几何（比如 20 种），每种 1 个 InstancedMesh
- 通常一个包 50–200 条，实际 draw call ≤ 20

### 7.6 剖切

```ts
const plane = new Plane(new Vector3(1,0,0), -offset);
material.clippingPlanes = [plane];
renderer.localClippingEnabled = true;
```
- 剖切时把材质 `side` 切到 `DoubleSide`，否则内壁是空的。
- 不做封口（stencil capping）——薄壁钣金封口意义不大，视频里也没做。

### 7.7 孔板几何（不需要 CSG）

这是"不用 B-Rep 也能开孔"的具体做法，**所有面板通用**：

```
plateWithHoles(w, h, t, holes[]):
  1. 外轮廓多边形 outer = roundedRect(w, h, cornerR)
  2. 每个孔转成多边形 hole
  3. 2D 布尔：用 polygon-clipping 或自己写「外轮廓 + 孔洞」的环 → earcut 直接支持 holes 参数
  4. 正面：earcut(outer, holes) → 三角化 → 顶点 z = +t/2
  5. 反面：同样三角化 → z = -t/2，绕序翻转
  6. 侧壁：沿 outer 和每个 hole 的边缘拉一圈四边形（每边 2 个三角）
  7. 合并 → BufferGeometry（含 normal）
```

- 一个 1.5mm 钢板带 12 个孔，三角数 < 2000，重建 < 5ms。
- **不需要 manifold**。只有"孔与孔重叠""异形轮廓自交"这种极端情况才降级到 manifold。

---

## 8. 四大核心算法

### 8.1 阵列与编号

```ts
// 阵列生成：给定起点、方向、数量、极性规则
function buildArray(start, axis, n, cell, pitch, polarityRule) {
  return Array.from({length: n}, (_, i) => ({
    pos: start + axis * (pitch * i),
    flipped: polarityRule(i),     // P=2 时 (i/P)%2===1
  }));
}

// 编号规范化（改排列后保持电气等价）
// 从 startCorner 起沿 rowDir 蛇形重排 1..N，不改变 cell.id
function normalizeNo(pack) { ... }
```

### 8.2 串并联走线（**最关键**）

**分两步：先在二维极柱图里解拓扑与路由，再映射成三维铜排。**

```ts
// ── 第一步：建图 ──
nodes = cells.flatMap(c => [
  { id: `${c.id}:+`, cellId: c.id, pole: '+', p2: plusPos2D(c) },   // 极柱在顶面的二维坐标
  { id: `${c.id}:-`, cellId: c.id, pole: '-', p2: minusPos2D(c) },
])

// ── 第二步：定序（蛇形）──
seq = sortByNo(cells)   // 编号已由 normalizeNo 保证是从 startCorner 起的蛇形

// ── 第三步：解拓扑 ──
if (mode === 'series-first') {
  for (i = 0; i < seq.length - 1; i++)
    edges.push(series(seq[i]['-'], seq[i+1]['+']))
} else {
  groups = chunk(seq, P)
  for (g of groups) {
    g.forEach(c => edges.push(parallel(c['+'], g[0]['+'])))
    g.forEach(c => edges.push(parallel(c['-'], g[0]['-'])))
  }
  for (i = 0; i < groups.length - 1; i++)
    edges.push(series(groups[i].at(-1)['-'], groups[i+1][0]['+']))
}
// 双并后串：flipped 已让相邻两颗极性相反，跨接自然形成「桥」

// ── 第四步：路由（二维）──
occupied = [[], [], []]          // 三层走线平面，记录已被占用的二维线段
for (e of edges) {
  a = e.from.p2; b = e.to.p2
  kind = decide(a, b)            // 'straight'(同一行相邻) | 'jump'(跨 N 位) | 'bridge'(跨电芯)
  level = pickLevel(a, b, kind, occupied)      // 与已有线段相交则升一层，最多 3 层
  path2 = buildPath2(a, b, kind, level)        // 直条 / 直线跨接 / U 型 / Z 型
  occupied[level].push(segment(a, b))
  e.level = level; e.path2 = path2
}

// ── 第五步：映射成三维 ──
busbar = edges.map(e => extrude(e.path2, {
  z: poleZ(e) + levelHeight[e.level],   // + 抬升高度
  width: widthOf(e),                    // 默认 20mm，可按载流改
  thickness: 0.3,                       // 镍片 0.3 / 铜排 1.0
}))
```

**边界情况必须处理（否则用户一用就崩）：**

| 情况 | 处理 |
| --- | --- |
| 行尾折返 | 蛇形自然处理；但要检查折返段是否与相邻行干涉 → 抬升 |
| 跨 2 行 | 走 Z 型，抬到 Level 1 |
| 跨层（上下层之间） | 走 `side-wrap`（从侧面绕下）或 `slot`（穿过隔板开孔） |
| 双并后串 | 相邻两颗 `flipped`，跨接件长度 = 2 × 节距，走 Z 型 |
| 用户删了某条 | 记进 `overrides.removed`，重算时跳过，**不重排其余** |
| 层数不够（3 层还撞） | 不出几何，返回 `error: 'routing-congested'` + 建议改布局；UI 用一个黄条提示，不弹红错 |

**回归测试集（必须先写测试再写实现）**：

```
4S1P 单层 / 8S1P / 12S1P / 13S1P / 16S1P / 20S1P / 24S1P
8S2P / 16S2P / 24S2P / 24S3P
双层：12S1P + 12S1P（侧绕 / 穿孔）
方形端子 / 圆形端子
极性：全部正常 / 双并后串
```

每组断言：① 每颗电芯的 + 与 - 都被恰好连到 1~2 条边 ② 串联链是单一通路（无环、无断） ③ 总正总负各只有 1 个出口 ④ 无同层线段相交。

> **这套测试是走线模块的存在前提。没有它，改一次代码就是一次赌博。**

### 8.3 箱体变形与开孔跟随

```ts
function resizeEnclosure(doc, newInner) {
  for (const panel of doc.enclosure.panels) {
    const oldW = panel.w, oldH = panel.h;
    panel.w = newInner[panel.axisW]; panel.h = newInner[panel.axisH];

    for (const f of cutoutsOf(panel)) {
      switch (f.anchor) {
        case 'left':     f.uv[0] = f.marginU; break;
        case 'right':    f.uv[0] = panel.w - f.marginU - f.w; break;
        case 'center-h': f.uv[0] = (panel.w - f.w) / 2; break;
        case 'free':     f.uv[0] *= panel.w / oldW; break;   // 比例缩放
        // v 方向同理
      }
      // profile 是归一化的，尺寸不随面板变 —— 这一点保证「孔不会被拉变形」
    }
  }
  // 内部包体按 clearance 重新定位；组内相对关系不变
  for (const pack of doc.packs) reposition(pack, doc.enclosure.clearance);
}
```

**"拖大拖小跟着变形、孔不乱"就这一件事：特征存 UV + 锚定，不存世界坐标。**

### 8.4 展开与 DXF

```ts
// 展开：以底板为基准，四边向外展开，盖板接在后板外侧
function unfold(enclosure): Flat {
  const { w, d, h } = enclosure.inner;
  const t = enclosure.wall, R = enclosure.bendRadius;
  const bd = (theta) => 2 * (R + t) - (Math.PI/180) * Math.abs(theta) * (R + K * t);  // 折弯扣除
  return {
    outline: [
      { panel: 'bottom', x: 0,         y: 0,      w: w,       h: d },
      { panel: 'front',  x: 0,         y: -h + bd, w: w,      h: h },
      { panel: 'back',   x: 0,         y: d,      w: w,       h: h },
      { panel: 'left',   x: -h + bd,   y: 0,      w: h,       h: d },
      { panel: 'right',  x: w,         y: 0,      w: h,       h: d },
      { panel: 'top',    x: 0,         y: d + h - bd, w: w,   h: d },   // 盖板
    ],
    bends: [ /* 每条折弯：起点、方向、角度90、R、K */ ],
  };
}

// 孔位映射：面板局部 UV → 展开图平面坐标，**跨折弯时加上对应补偿**
function mapHole(f, panelRect, bends) {
  const local = [f.uv[0], f.uv[1]];
  const p = [panelRect.x + local[0], panelRect.y + local[1]];
  return p;   // 若孔在折弯线上，报错并要求用户挪开
}
```

**DXF 输出（R12 ASCII，单位 mm）：**

```
LAYER  OUTLINE     → 外轮廓（激光切割）
LAYER  CUT         → 孔（激光切割）
LAYER  BEND        → 折弯线（**必须单独层，激光机设成不切**）
LAYER  ANNOTATION  → 尺寸文字（可选，导出给车间时可关）
```

**工艺槽（角部避让）**：方箱四角必须开圆角槽，否则折弯撕裂。参数化生成：`relief = r = t * 1.5`，位置在四个折弯交点。

> 文档里必须写一句给用户看的话：「首次使用请先试折一块，量出实际展开尺寸后回填 K 因子」。这不是免责，是工程上真实需要标定。

---

## 9. 性能预算与对策

| 场景 | 目标 | 做法 |
| --- | --- | --- |
| 首屏 | 2s | 电芯库 JSON 懒加载；视口先出网格再出模型 |
| 2000 电芯 | 60fps | InstancedMesh + 编号单 draw call |
| draw call | ≤ 40 | 按「几何原型 + 材质」合批 |
| 拖动 | 16ms/帧 | 幽灵复用 geometry；重建分片（4ms/帧） |
| 走线 | 300ms | Worker + rev 防乱序 |
| 干涉 | 200ms | 空间哈希，拖动时只查邻域 |
| 展开 | 50ms | Worker，只在导出时算 |
| 内存 | < 400MB | 原型几何缓存上限 200 个；释放被替换的 BufferGeometry（**必须手动 dispose，这是 three 最常见的泄漏点**） |

**必须要做的三件事：**
1. 所有 `geometry`/`material`/`texture` 替换前 `dispose()`。写一个 `ResourceLedger` 统一管理。
2. `renderer.info` 在开发环境常驻显示（draw call、三角数、纹理数），超预算就在控制台红字警告。
3. 加一个 `?perf=1` 的压测入口：一键生成 2000 颗电芯，跑帧率统计。

---

## 10. 文件、存储、Platform 抽象

```ts
// io/platform.ts —— 壳可替换的唯一接口
export interface Platform {
  kind: 'web' | 'tauri';
  openProject(): Promise<{ name: string; json: string } | null>;
  saveProject(name: string, json: string, as?: boolean): Promise<string | null>;
  exportFile(name: string, blob: Blob): Promise<void>;
  pickDirectory?(): Promise<string | null>;
  copyText(t: string): Promise<void>;
  print?(): void;
}
```

| 能力 | Web 实现 | 将来 Tauri |
| --- | --- | --- |
| 打开 | `<input type=file>` | 原生对话框 |
| 保存到原文件 | File System Access API（Chrome/Edge） | 原生 fs |
| 保存（Safari/Firefox 回退） | Blob 下载 | — |
| 批量导出 DXF | 逐个下载 + 提示；或打包 zip（`fflate`） | 选目录写多个文件 |

**存储**：`localStorage` 只存 UI 偏好（面板折叠、标注开关）；工程存 IndexedDB（`idb-keyval`）+ 自动保存每 30s，保留最近 5 个快照。**不上传任何东西。**

**.packproj 格式**：纯 JSON（gzip 后通常 < 200KB），文件名带版本，例如 `72V60Ah-两轮.packproj`。选 JSON 不选二进制，是为了让用户敢备份、能 diff、坏了能手工修。

---

## 11. 实施计划（Web 版，按自然月）

### 2027-01 · M1｜把「拖一下」做出来

**这一段做完，就已经有可演示的东西了。**

| # | 任务 | 交付 |
| --- | --- | --- |
| 1 | Vite + TS + React + three + zustand + Vitest 脚手架 | 跑起来 |
| 2 | `Viewport`：renderer/相机/光照/环境贴图/网格/阴影 | 一个好看的深色空场景 |
| 3 | 箱体：长方体输入 + 半透明约束盒 + 六向余量 + 面手柄拖拽 | C1/C2/C3/C6 |
| 4 | 电芯库：30 型号 JSON + 选电芯弹窗（品牌/参数/关键词/自定义/端子） | B1–B9 |
| 5 | 电芯几何：壳+顶面+极柱合并 + InstancedMesh + 编号图集 | D1 可见 |
| 6 | **自研 Gizmo**：绿/红/蓝三色 + 屏幕恒定大小 + hover | 手感成立 |
| 7 | **拖绿箭复制**：整步吸附 + 幽灵 + 浮动标注 + 一次性提交 Command | D2 |
| 8 | 移动 / 旋转 / XYZ 阵列 / 双并后串翻转 | D3/D4/D7/D8 |
| 9 | Command + undo/redo（≥ 50 步） | A3 |
| 10 | 底部提示条 + 右侧参数面板骨架（可折叠分组） | 帧 1 的形态 |

**验收**：打开浏览器 → 输入 400×300×200 → 拖一颗电芯 → 拖绿箭拉出 24 颗 → 每颗编号正确 → 撤销 20 步不崩 → 帧率 ≥ 55。

### 2027-02 · M2｜连电与包覆

| # | 任务 | 交付 |
| --- | --- | --- |
| 1 | 拓扑求解（先并后串 / 先串后并）+ 40 组回归测试 | F1 正确 |
| 2 | 二维路由 + 三层抬升 + 三维挤出 | F6 |
| 3 | 总正/总负引出、单条删除、宽度/层高手改 | F2/F3 |
| 4 | 保护板：自动选面 + 吸附 + 垫环氧板 + 可旋转改尺寸 | G1/G2/G3 |
| 5 | 包板贴棉合箱 + 厚度独立设置 | I1/I2 |
| 6 | 剖切 + 透明度 + 标注总开关 | I3/J5/J3 |
| 7 | 干涉检查（Worker）+ 干涉高亮定位 | K1 |
| 8 | 电气自检：S/P、总压、容量、能量 | E2/K3 |

**验收**：24S3P 双层包，从零到走线正确 + 干涉无报错，≤ 5 分钟；改编号后走线自动重算且不交叉。

### 2027-03 · M3｜出图与工程化

| # | 任务 | 交付 |
| --- | --- | --- |
| 1 | 孔板几何（2D 布尔 + earcut + 侧壁）+ 元器件开孔 | H1 |
| 2 | **开孔图 2D 预览器**（Canvas 绘制轮廓 + 标注 + 标尺） | H2（视频里的关键一步） |
| 3 | 展开算法 + K 因子 + 工艺槽 + 跨折弯孔补偿 | L1 |
| 4 | DXF writer（R12，4 图层，mm）+ 单测（与手算比对） | L1/L2 |
| 5 | BOM / 连接片清单 CSV | L3 |
| 6 | 工程文件存/读 + 自动保存 + 5 个快照 | A1/A2 |
| 7 | 预设（**参数级勾选**保存，可导出分享） | L6 |
| 8 | 截图（带/不带标注，2× 超采样） | L5 |

**验收（硬指标）**：用导出的 DXF 实际切一块 1.5mm 冷轧板并折弯，装电芯能合盖，对角线误差 ≤ 0.5mm。

### 2027-04 · M4｜打磨

T 型/L 型仓、层间隔板自动、元器件库扩到 20 个、性能回归（5000 颗）、Playwright 冒烟、`?perf=1` 压测入口、Tauri 套壳探路（不做交付）。

---

## 12. 动手顺序（第一周就该看到画面）

不要按模块顺序写，按「一条竖切」写：

```
Day 1   脚手架 + 空场景（深色 + 网格 + 光照）
Day 2   一个盒子摆进去 + 相机控制 + ViewCube
Day 3   一颗电芯的几何（壳+极柱+编号）
Day 4   InstancedMesh 铺 24 颗 + 编号图集
Day 5   三色 Gizmo + hover
Day 6   拖绿箭复制（幽灵 + 吸附 + 标注）
Day 7   录像发给懂行的人看，问一句：「这样拖，对不对？」
```

第 7 天那个录像，比写文档更能决定后面三个月的方向。

---

## 13. 风险清单

| 风险 | 触发信号 | 预案 |
| --- | --- | --- |
| 走线在真实拓扑上崩 | 测试集里出现环/断链 | 立刻降级为「模板驱动」：内置 8/13/16/20/24 串的标准蛇形，选串数直接套 |
| 拖拽手感达不到视频 | 幽灵卡顿、吸附抖动 | 幽灵降级为「只显示数量，不显示实例」；吸附阈值调大 |
| 展开图车间不认 | 折弯后差 2mm 以上 | 提供 K 因子/折弯扣除手工输入 + 试折标定流程 |
| 电芯库数据不准 | 用户反馈尺寸对不上 | 每个型号标注数据来源；允许用户覆盖 |
| Safari 上体验差 | File System Access 缺失、WebGL 性能 | 明确支持 Chrome/Edge；Safari 只保证能看能算不能存回原文件 |
| 范围蔓延 | M3 还没闭环就想做动画 | 严守 P0 清单，M4 之前不碰装配动画、不做多包对比、不做账号 |

---

## 14. v0.2 落地纪要（多包改造后的真实架构）

v0.1 是「一个工程 = 一个电芯包」，v0.2 改成「一个工程 = 箱体 + 多个包」，以支持视频里的**阶梯仓**（一个电池仓内放多个不同尺寸的包）。以下是实际落地的差异，与上文冲突处以本节为准。

### 14.1 数据模型

```
Doc   { version:2, name, enclosure, library:CellType[], packs:Pack[], activeId:Id,
        view:{ clip, explode, showNumbers, showBars } }
Pack  { id, name, visible, origin:Vec3, typeId, gap, parallel, cells:Cell[],
        epoxy{enabled,t}, foam{enabled,t}, bms{enabled,auto,size,thickness,panel,uv},
        barW, barT, removedBars:string[], manualEdges:ManualEdge[] }
Enclosure { w,h,d, wall, clearance{six}, six, visible, shell{enabled,t,opacity}, cutouts:[] }
ManualEdge { id, from:{cellId,pole}, to:{cellId,pole} }
```

要点：

- `Cell.pos` 是**包局部坐标**（包中心为原点、底面 y=0）；`pack.origin` 是世界偏移。渲染时 `instance.matrix = translate(origin) * local`，拾取时反向减去 origin。这样移动包只改一个向量，不用碰几百颗电芯。
- 走线/端子/干涉全部在**仓坐标**里算（`PackDerived.bbox` 已带 origin），避免两套坐标系互相污染。
- 自动编号：`renumber` 行优先 + 蛇形，`flipped = floor(i/parallel) % 2 === 1`，极性由 flipped 决定（+ 在 +Z 还是 −Z）。
- 手动连线与自动拓扑合并：`buildTopology` 先按编号生成组内并联 + 组间串联，再叠加 `manualEdges`（同一对极柱去重），最后交给 `electrical` 判连通与串并一致性。

### 14.2 多包的空间策略

| 操作 | 行为 |
| --- | --- |
| 新增一层包 | `placeBeside()` 放到当前并集的最右（+X），形成阶梯仓；随后 `centerAll()` 把并集重新居中到箱心 |
| 层高/型号变化 | `refit()` → 若超界就 `growToFit()`（只涨不缩），不自动缩箱以免误伤用户设的尺寸 |
| 手动「箱体贴合电芯包」 | 按六向余量重新收边，允许缩小 |

### 14.3 交互层新增

- **阵列拖拽**：X / Z 两个箭头贴在包顶面上方 10mm，拖动时按节距吸附、显示幽灵 + 「×N mm」浮动标注，松手一次提交（一次 undo 撤销）。
- **接线模式（W）**：射线拾取优先级 **端子 > 铜排 > 空白**。点端子 A 记起点（数据放 `body.dataset.wire`，供调试与自动化验证），点端子 B 建边；点铜排删单条；点空白取消。
- **装配动画**：`setExplode(t)` 用正弦往返（约 2.4s 拆开再合箱），上盖单独抬起，各包按层错开。
- **截图**：`renderer.domElement.toDataURL` + 2 倍 pixelRatio，无 UI 叠加。

### 14.4 类型与单位

- 内部一律 **mm**；界面提供 mm ⇄ cm 显示开关（换算只发生在输入框边界）。
- `CellType.form` 四态驱动几何：`prism`（方壳带顶盖）/`cylinder`（圆柱带极柱帽）/`pouch`（软包带极耳边）/`blade`（刀片长条）。

### 14.5 验证现状

- `npx tsc --noEmit` 干净；`npx vitest run` 18 条全绿（编号极性、手动连线去重、电气汇总、展开尺寸、DXF 结构、干涉/容纳/并集包围盒、BOM、工程往返）。
- 浏览器实测通过：多包并排 + 自动扩箱 + 包数变化自动 fitView、单击选中、剖切、爆炸/播放装配动画、2D 展开预览、DXF 导出、预设保存、接线模式端子拾取与手连、自定义型号创建并应用。
- 遗留：`截图` 在自动化环境下会触发浏览器「多次下载」权限提示（人工点一次即可）；`包覆件单独开孔`、`T/L 型仓`、`元器件库`、`装配动画导出视频` 未做，见 `05-1比1对齐清单（v0.2）.md`。

---

## 15. v0.3 落地纪要

四块能力补齐，架构上没有新增分层，只在「数据模型 → 纯函数 → 渲染/表单」三层里各加一段。

### 15.1 元器件与联动开孔

- `Enclosure.parts: Part[]`，`Part{kind, panel, uv, size[宽,高], depth, cut}`；`PART_SPECS` 定义 6 类默认尺寸与开孔形状（矩形/圆）。
- **联动开孔不改 doc**：`effectiveCutouts(enc)` 在派生层把手绘孔和 `part.cut` 生成的孔合并，`Derived.cutouts` 是唯一真相 —— 外壳开孔、2D 预览、DXF、BOM 全部读它，因此不会出现「零件删了孔还在」的脏数据。
- 渲染：元器件用面板矩阵（`panelDefs(enc, 0)`）做局部坐标 → 世界变换，只往腔内偏 `-depth/2`，上盖件随 `explode` 一起抬。
- 校验：`partOverflow` 判越出面边界，`partHitsBox` 判与电芯包并集包围盒干涉。
- 新增件落位：同面板按 u 依次排开、排满换行，不叠件。

### 15.2 编号手改 + 走线方向

- `Cell.lockNo`：设了就固定该号，`renumber` 先收齐锁定号，再把自动号顺延跳过已占号 —— 改一颗不会把别人打乱，删掉一颗不会留空号。
- `Pack.route{start, axis}`：`orderCells` 按「起始角 → 行/列」排序，行内蛇形；编号顺序即走线顺序，所以改走向等于改走线。

### 15.3 折弯补偿

- `bendAllowance(enc) = (π/2)(r + K·t)`，默认 r=1mm、K=0.42、t=板厚。
- 展开图在相邻面板之间插入宽度 A 的补偿带：整体尺寸 `2H+W+2A × 2H+2D+3A`，折弯线画在补偿带中线，开孔坐标随面板原点一起平移。
- `A=0` 时退化回「净内腔展开」，老工程读进来结果不变。

### 15.4 装配动画导出

- `Viewport.recordAssembly(ms)`：`canvas.captureStream(30)` + `MediaRecorder`（优先 vp9），同时 `playAssembly()` 跑一轮正弦爆炸/合箱，2.8s 后收流，直接下载 webm。
- 实测环境（Chrome 内核）`MediaRecorder` / `captureStream` / `vp9` 均可用。

### 15.5 验证

`npx tsc --noEmit` 干净；`npx vitest run` 23 条全绿（新增：折弯补偿尺寸、元器件联动开孔数、列优先走向、锁定编号重排）；`npm run build` 通过。浏览器实测：默认工程带显示屏且前板开出对应孔、连续加接插件/泄压阀自动排开、展开图 809.8×1632.7mm（含 2.89mm 单折补偿）/ 4 孔 5 折弯、选中一颗改号为 1 后其余自动顺延且铜排跟着重连、走向切「列优先」编号重排。

## 16. v0.4 实现纪要（包覆件、框选、参考件）

### 16.1 上盖板与层间隔板
- 数据：`Pack.cover { enabled, t, vent { enabled, kind: 'circle'|'rect', d, w, h } }`、`Pack.divider { enabled, t }`，默认都开。
- 渲染：上盖用 `plateWithHoles(w, d, holes, t)` 在包顶挤出一块板，`rotateX(-π/2)` 放平；泄压阀孔直接用 earcut 三角化，圆孔用 40 段折线近似。层间隔板只有 `PackDerived.stacked`（上方还有可见包）为真时才画。
- 材质：新增 `Mats.cover`（0xcfd8c0，opacity 0.3、`depthWrite:false`），保证铜排与编号仍可见。
- BOM：多出「上盖板」「层间隔板」两行，备注区分「带泄压阀开孔 / 整板」。

### 16.2 视口框选
- `Mode` 增加 `'box'`：`onDown` 里先做 `pickCell()`，**未命中电芯且按住 Shift** 才进框选（避免抢走「Shift 点电芯加选」）。
- 拖拽期间用一个绝对定位 DOM（`.box-sel`）画矩形；`onUp` 把每颗电芯中心（含包偏移与爆炸抬升）`project` 到屏幕，落在矩形内的进选区。
- 与工具栏左侧的 `hooks.onSelect` 共用一条通路，所以框选后可继续翻转/删除/旋转。

### 16.3 参考件导入
- `Viewport.loadReference(file)` 按扩展名动态 import `GLTFLoader / STLLoader / OBJLoader`（Vite 自动分包，主包只多 ~50 kB，且仅在真的导入时才加载）。
- 统一换成半透明灰 `MeshStandardMaterial`（opacity 0.32、`depthWrite:false`），落地到原点并让底面贴 y=0；`setReferenceScale(k)` 调比例，`clearReference()` 释放几何。
- 参考件只存在于会话内，不进 doc（避免把二进制塞进 JSON 工程）。

### 16.4 阵列改为直接输列数/行数
- `store.resizeGrid(cols, rows)` 调 `relayout()`，等价于视频里的「拖角点缩放阵列」，但不做 3D 手柄。
- 注意：`relayout` 用未旋转的 `pitch()` 排布，若电芯存在 `rot=90`，正交方向节距会算错——当前 UI 不对单颗改旋转 90° 后重排，暂不影响。

### 16.5 导出视频优先 mp4
- `MediaRecorder.isTypeSupported('video/mp4;codecs=avc1…')` 命中就用 mp4，否则退回 vp9 webm；文件名后缀跟 `blob.type` 走。

### 16.6 验证（浏览器实测）
- 上盖板 + 圆孔泄压阀在顶视图可见孔洞；顶层包存在时下层包出现「已生成隔板」提示。
- Shift 在空白处拖满画布 → 状态栏「框选 12 颗电芯」、底部「已选 12」、电芯高亮。
- `ref-cube.stl` 上传后顶栏出现「ref-cube.stl × 1 移除」小条，模型以半透明灰渲染。
- 列数 4→5 后自动重排 15 颗、箱体自动扩到 376×219×534。
- 单测 25 条全绿，`npm run build` 通过。

## 17. v0.5 纪要（异形仓 / 线缆 / 拖壁手柄 / 电气小项 / GIF）

### 17.1 T/L 型异形仓（主箱 + 扩展仓拼焊）
- 数据：`Enclosure.ext { enabled, side: 'px'|'nx'|'pz'|'nz', w, d, align: 'corner'|'center' }`。**不引入多边形轮廓**，仍保持「主箱 = 单一 W×H×D」的简单模型，异形靠一个矩形扩展仓拼上去，几何与出图都可控。
- `enclosure.ts`：`bays(enc)` 返回 `{ main, ext, extCenter }`（矩形 XZ 范围）。`corner` 贴主箱边（x0 = W/2 − w 或 −W/2），`center` 主轴居中；`w` 会被夹到主箱对应边宽，避免伸出去。
- 容纳判定：`fitCheck` 在有扩展仓时改成「每个包的整体 AABB 必须整个落在 main 矩形或 ext 矩形内」+ 原 Y 向余量检查，不再要求落在主矩形内。
- 外壳：`buildShell` 先按 `bays` 建扩展仓 5 面板（靠主箱那面 skip），主箱对应面板若被开口则用 `openingStrips()` 把该面板拆成左右两条、中间整段掏空当通道，UV 按开口中心重映射。
- 出图：`unfoldParts(enc, cutouts)` 返回 `[主箱, 扩展仓?]`；主箱展开图追加备注「与扩展仓拼焊：某面开 w×H 通过孔 + L/T 型」，扩展仓用 `unfoldExt()` 出 T 形四面板（底 + 左右 + 外侧板，3 条折弯线）。`FlatPanel.label` 可覆盖默认面板名（扩展仓「外面」显示为「外侧板」）。
- DXF：`flatsToDxf(flats, title)` 把多件按 gap=60 并排拼到一张图，`notes` 逐行写 TEXT。

### 17.2 内部线缆（总正/总负 → 保护板）
- 数据：`Pack.cable { enabled, d }`（默认开、Ø12），派生 `PackDerived.cables: CablePath[]`。
- `buildCables()`：只在「开了 BMS + 存在 leadPlus/leadMinus + cable.enabled」时生成两条；路径 5 点 = `极柱顶 → 抬起 24mm → 顶面上方斜走 → BMS 板上缘收口 → BMS 面中心`，最后一段沿板面下探，避免从正上方直插电芯。
- 渲染：`CatmullRomCurve3(pts, false, 'catmullrom', 0.35)` + `TubeGeometry(28, d/2, 8)`，红 `0xd8453c` 总正 / 黑 `0x22262d` 总负。
- BOM：新增「保护板线缆 Ø{d}mm 硅胶线」行，数量 = 折线总长（mm），备注「估算，含弯曲余量需另加 10%」。

### 17.3 拖箱壁手柄
- 视觉：五个面中心的小立方（+X/−X/+Z/−Z/顶面），默认隐藏，顶栏「箱体」按钮开启；`depthTest:false` + `renderOrder:999` 保证不被外壳吞掉。
- 交互：`pickWallHandle()` 只对 handles 组做 raycast，且在 gizmo/电芯拾取**之前**判定；`Mode` 增加 `'wall'`，拖动时射线与该面法向平面求交，按 5mm 吸附换算成 `w = 2|x|`（X/Z）或 `h = y`（Y），内腔对称扩张。
- 撤销：`beginEncDrag()` 存箱体快照 → `previewEnc()` 过程中不入历史（只 `rev+1` 重渲染）→ `endEncDrag()` 用快照压一次 past，所以一次拖动只占一条撤销。

### 17.4 电气小项
- `Pack.poleSame`：打开后 `renumber()` 里 `c.flipped = false`，即所有电芯极性同向（不随并数翻转）；关掉回「每隔 P 颗一翻」。
- `Pack.lead { plusNo, minusNo }`：`buildBars()` 里总正/总负的落点电芯可指定编号（null → 首/末），填 0 视为自动。

### 17.5 GIF 导出
- `Viewport.recordGif(ms=2400, fps=20)`：`playAssembly()` 后按 50ms 节拍 `drawImage(canvas)` 到 720px 离屏画布、抓 `ImageData`，再 `await import('gifenc')` 逐帧 `quantize(128)` + `applyPalette` + `writeFrame`，首帧 `repeat: 0` 循环。
- 不做 `MediaRecorder` 转 GIF（无 ffmpeg.wasm），纯前端编码，产物一般 1–3 MB。

### 17.6 验证
- 单测 34 条全绿：新增线缆 2 条、极柱同侧、总正/总负落点、L/T 型坐标与展开双件、`flatsToDxf` 多件。
- 浏览器实测：L 型仓 3D 出现扩展仓凸起、展开图弹窗「主箱 / 扩展仓」双 tab、扩展仓显示「外侧板」；开「箱体」拖顶面手柄后状态栏「箱体尺寸已更新」且箱体高度随之变化；线缆在默认 Ø12 下从总正极柱抬起、沿顶面走到 BMS 板上缘收口。
- gifenc 的编码链路在 Node 侧用同参数跑通（输出合法 GIF89a），浏览器下载路径未实测（会触发多次下载确认）。

### 17.7 拖壁手感修正（踩坑记录）
- 第一版用「射线 × 该面法向平面」求交点，**平面法向就是被拖的轴**，交点的该轴坐标恒定，等于永远拖不动（读出来只有初始值）。
- 第二版改成屏幕空间标定：把该面「向外」方向 60mm 的段投影到屏幕取单位向量，再取鼠标位移在该方向上的投影 × 1mm/px，5mm 吸附。手感偏「1px ≈ 1mm」，配面板精确输入足够。
- **另一个坑**：`beginEncDrag` 最初写成 `set((s) => { s.wallStart = structuredClone(s.doc.enclosure) })`，immer draft 不能 `structuredClone` → 抛 `DataCloneError`，异常把 onDown 后半段（记录起始尺寸/起始点）整段跳过，表现为「怎么拖都跳到 493mm」。改为先 `clone(get().doc.enclosure)` 再 set 后正常。

### 17.8 剖切连续推进 + 装配分步
- 出图区新增「剖切位置」滑杆（0–1，`doc.view.clip`），100% 视为关闭，保留原来的一键「剖切一半 / 取消剖切」。
- `playAssembly()` 的爆炸曲线从 `sin(πt)` 改成三段：`t<0.225` 先抬上盖到 0.42 → `t<0.5` 再分层到 1 → 后半段两级 ease 回 0，实现「抬盖 → 分层 → 合箱」的分步观感；`recordAssembly` / `recordGif` 都走同一条曲线，所以导出的视频与 GIF 也是分步的。

### 17.9 尺寸标注与 STEP 参考件
- **尺寸标注**（`rebuildDims()`，顶栏「标注」开关）：在箱体外侧画三条尺寸线（W 沿 X 贴 −Z、D 沿 Z 贴 +X、H 沿 Y 在 +X/−Z 角），两端加短勾；文字用 canvas 生成纹理贴到 `Sprite`（`depthTest:false` + `renderOrder:998`，保证不被箱体吞掉）。偏移量取 `max(40, 最大边 × 12%)`，随箱体放大自动外移；`setDims(v)` 控制整体显隐，默认开。
- **STEP 参考件**：接 `occt-import-js`（OpenCascade 编译成 wasm，7.3MB）。`import('occt-import-js')` 与 `import('...wasm?url')` 一起动态加载，`locateFile` 指到 Vite 产出的 hashed wasm；`ReadStepFile` 返回的 `meshes[]` 逐条转 `BufferGeometry`（有 normal 用它，没有就 `computeVertexNormals`）。wasm 单独成文件，主包只多 ~1.6kB 的胶水代码。
- **已知不足**：手搓的两个最小 STEP 样例（简化 BREP / 完整 BREP 但 6 个面共用一个 PLANE）都读出 0 个 mesh，说明 occt 对不规范几何不给面；已加「`meshes.length === 0` 视为失败」的保护，提示语改成「支持 glb / gltf / stl / obj / step」。真实工业 STEP 需再验一轮。

## 18. v0.6 纪要（五向阵列拖拽）

### 18.1 从两向到五向
原实现只有两支箭头：`+X`（绿）和 `+Z`（蓝），且 `arraySteps` 用 `Math.max(0, steps)` 钳死，只能往正方向长。视频原版的观感是「上下左右都能拖一下就复制」，所以这轮改成五向：

| 箭头 | 颜色 | 语义 | 数据落点 |
| --- | --- | --- | --- |
| 左右两侧各一支 | 绿 `#37e08a` | `±X` 加列（X = 电芯厚度方向） | `duplicateAlong('x', n, ±1)` |
| 前后两侧各一支 | 蓝 `#35c8e8` | `±Z` 加行（Z = 电芯宽度方向） | `duplicateAlong('z', n, ±1)` |
| 顶面后角一支 | 红 `#e0574d` | `+Y` 向上叠层（同包内多层电芯） | `arrayUp(n)` |

`GizmoDir` 由 `'x' | 'z'` 改为 `'x+' | 'x-' | 'z+' | 'z-' | 'y+'`；箭头模型统一按「朝 +X」建模，再用 `rotation.set` 摆到目标方向（`−X` 转 π、`+Z` 转 −π/2、`−Z` 转 +π/2、`+Y` 转 +π/2 绕 Z），拾取时用「世界四元数 × (1,0,0)」反推指向，一套代码复用五个方向。

### 18.2 负方向怎么长
抽了个纯函数 `layout.buildArrayCells(pack, type, axis, n, sign)`：
- 正方向取 `max(pos[axis])` 那一层当种子，负方向取 `min(pos[axis])` 那一层，往对应方向按节距（`t+gap` / `w+gap`）铺 n 层；
- `axis=1`（Y）特殊：种子是**整包全部电芯**，节距是 `type.h + gap`，即「整层叠上去」；
- 返回新增电芯数组，`store.duplicateAlong` / `store.arrayUp` 只负责 push + `centerPack` + `renumber` + `refit`，**一次 `commit` 一条历史**，撤销是一步。

### 18.3 三个踩到的坑
1. **箭头被半透明箱壁盖住**：箭头原本用不透明材质 + `depthTest:false` + `renderOrder:950`，但箱壁是 `transparent`，透明队列永远画在不透明队列之后，所以壁还是压住了箭头。改成箭头材质也带 `transparent:true`（`opacity:1`）进入同一队列，靠 `renderOrder` 才真正压住。
2. **箭头位置在箱体内部**：原来按「包包围盒 + 10mm」放箭头，箱子比包大时箭头就落在箱内被壁包住。改成 `max(包包围盒, 箱体内腔半尺寸)`，再外推 26mm、抬高到 `max(包顶, 箱顶)+14`，箭头整体浮在箱体外廓之外；四个水平箭头再沿各自正交方向错开 0.9 个节距，避开尺寸标注文字牌。
3. **Y 向拖不动**：最初沿用「射线 × 水平面」+ 世界节距算层数，而层高 `h+gap ≈ 215mm`，在默认视角下屏幕只占 ~150px，鼠标拖满一屏也就 0.7 层，永远 `round` 到 0。改成**像素步距**：`onDown` 时把 `g.position` 与 `g.position+(0, 层高, 0)` 投到屏幕取像素差，`steps = round((downY - curY) / 该像素差)`，这样与缩放/视角解耦，拖多少像素就直观对应几层。

### 18.4 交互细节
- 拖动中继续用幽灵实例（`drawGhost`）预览，Y 向预览是整包复制一层；浮动标注显示「×N　mm」。
- 提示语按方向分化：`沿 +X 复制 2 列（128 mm）` / `沿 −Z 复制 1 行（156 mm）` / `向上叠 1 层`。
- Y 向提交后自动 `fitView()` 一次（内高剧变，避免箱体顶出画面）；水平方向不打断视角。
- 底部快捷键提示改成「拖绿/蓝/红箭头阵列复制（±X / ±Z / 向上叠层）」。

## 19. v0.6 续：角点拉伸 + DXF 参考线

### 19.1 角点拉伸（补上 D5）
- 包顶面四角各放一枚琥珀色小方块（`cornerHandles`，`depthTest:false` + `renderOrder:952`），尺寸随节距缩放（`max(14, min(px,pz)*0.2)`），抬到电芯顶面之上 16mm。
- **拾取不能用精确 raycast**：手柄在屏幕上只有十几像素，`intersectObjects` 十有八九打空，于是又被后面的 `pickCell()` 抓走，表现为「想拉角点却把电芯拖走了」。改成屏幕空间判定——把四个角点中心 `project()` 到屏幕，20px 内取最近的那个。
- 拖动时进 `mode='corner'`：用顶面水平面求交，`cols = round((2|x| + gap)/px)`、`rows = round((2|z| + gap)/pz)`（包是居中的，所以用绝对值×2），并画一个按节距算出的黄色矩形框预览占位，浮动标注显示「6 × 3」。
- 松手才 `resizeGrid(cols, rows)` 一次，**一次拖动 = 一条撤销记录**，不会每帧往历史里塞。

### 19.2 DXF 电芯参考线
- `Flat` 增加可选 `refs: Vec2[][]`，只作参考，**不进 `outline` / `holes`**，所以不影响切割路径与开孔数。
- `enclosure.cellRefs(flat, enc, cells)` 把每颗电芯的 `t × w` 投到底板面板局部坐标（`u = X + W/2`，`v = Z + D/2`，与展开时 back 在 v=0 侧、left 在 u=0 侧一致），生成闭合矩形。
- `derive()` 汇总所有可见包的电芯（含 `pack.origin` 偏移、按 `rot` 交换 t/w）后写入 `flat.refs`，所以阶梯仓/多包布局的参考线也是对的。
- DXF 侧新增 `REF` 图层（颜色 8 灰、线宽 9、线型 `DASHED`），并在 `LTYPE` 表里定义 `DASHED`（`73=2`、`40=15`、`49=8/-7`）。图面文字补一句「REF=电芯参考线（不切割）」。
- 2D 预览同样画灰虚线（`setLineDash([5,4])`），屏幕与图纸完全一致。
- 曾试过在 front/back 面板再画一条「电芯顶面高度线」，但箱体宽高比大（968×232）时这条线会贴着折弯线，视觉上与折弯线混在一起，删掉只留底板轮廓。

---

## 20. v0.7 G3：保护板在 3D 里自由拖、吸附最近仓壁

视频里保护板（BMS）是拖到箱子某个面上自动贴住的，我们之前只能在下拉里指定贴面。v0.7 补成「真拖」。

### 20.1 数据语义：uv = 面内偏移（mm）

`Pack.bms{enabled, auto, size, thickness, panel, uv}`，其中 `uv: [number, number]` 是**板中心在该贴面内相对包中心的偏移（毫米）**，按贴面解释：

| 贴面 | uv[0] 轴 | uv[1] 轴 |
| --- | --- | --- |
| front / back | X | Y |
| left / right | Z | Y |
| top / bottom | X | Z |

`auto=true` 时由 `derive()` 按「离哪个仓壁最近」自动选面、`uv` 归零；一旦手拖，置 `auto=false` 并写回实拖到的 `panel` 与 `uv`。这样「自动」与「手动」是同一个字段的两种状态，不需要两套逻辑。

### 20.2 交互：屏幕空间抓手柄 + 射线定面 + 最近壁吸附

电芯把保护板完全包住时，直接射线打板体在很多视角下打不到，只靠 raycast 会「点不动」。所以：

1. **外挂手柄**：每个启用的保护板在板面上缘外侧生成一个浅青小方块（`bmsHandles` 组，尺寸 `max(16, min(sw,sh)*0.16)`，`depthTest:false` + `renderOrder:953`），保证任何视角都看得见、抓得到。
2. **拾取顺序**：`pickBms()` 先按**屏幕 18px 距离**判手柄（投影后算像素距离，不用精确 raycast），再退化成对板体的射线；调用点上它排在箱壁手柄之前（否则拖保护板会误改箱体尺寸——这个 bug 实测踩过）。
3. **拖动**：onDown 按当前贴面建拖拽平面（top/bottom → 水平面；left/right → 法向朝相机的竖直面；front/back → 法向 ±Z 平面），onMove 用 `hit + origin` 还原成仓坐标，**算到六个壁面的距离取最近的一个**，把落点 clamp 在壁面范围内后换算成 uv，同时底部提示「保护板 → 左壁（偏移 …）」、浮动标注显示壁名。
4. **提交**：onUp 一次 `commit`，标签「拖动保护板」，一次拖动 = 一条撤销。

### 20.3 可发现性：描边 + 手柄

保护板默认 12mm 厚、夹在电芯外缘十几毫米的缝里，深色材质在深色场景基本看不见。除了外挂手柄，还给板体加了一层 `EdgesGeometry(geo, 25)` 的浅青描边（透明 0.9、`renderOrder 6`），半遮挡状态也能看出「这儿有块板」。

### 20.4 实测

默认 12 颗、内腔 340×232×580（左右壁距 170 < 前后 290，自动贴左右壁）。抓青色手柄往左下拖，落点报「保护板 → 左壁」，提交后 `localStorage` 里 `bms = {panel:'left', auto:false, uv:[117.1, 38.5]}`，撤销一步可回退。

---

## 21. v0.7 L6：预设分组 + 勾选 + 批量

### 21.1 两种粒度

`Preset{id, name, group?, savedAt, scope:'pack'|'project', pack?, packs?, enclosure}`：

- `scope='pack'`：只存当前包 + 箱体（原来的行为）；
- `scope='project'`：存 `doc.packs` 全部包 + 箱体，多包/阶梯仓可以整套复用。

`loadPresets()` 给没有 `scope` 的旧数据补成 `'pack'`，老预设继续可用。

### 21.2 分组与批量

面板里预设按 `group` 归类（空分组归「未分组」并排最后），每行带勾选框，顶部有「已选 N / 全选 / 批量应用 / 批量删除」。

- **批量应用**：按选中顺序依次处理——整项目预设**覆盖**整个项目，单包预设**追加**为新包，最后一个成为当前包，整体一次 `commit`（一次撤销）。
- **批量删除**：一次过滤 + 一次写盘。

### 21.3 一个必修的坑：旧预设缺字段导致白屏

早期预设里没有 `bms`/`cable`，直接 `clone` 回 doc 后渲染层读 `bms.panel` 抛异常 → React 整页白屏。修法是新增 `defaults.normalizePack(input, type)`：以 `createPack(type)` 为底，逐个子对象（`bms/cover.vent/cable/divider/epoxy/foam/route`）做深浅合并、补 `removedBars/manualEdges`、重发 `id`，`applyPreset`/`applyPresets` 与 `fromProject` 统一走它。测试补 1 条（42 passed）。

---

## 22. v0.7 A4：STEP 参考件的工业样例回归

之前 STEP 通道（`occt-import-js` wasm）只用手搓的极简 STEP 试过，读不出实体（0 mesh），等于没验证。v0.7 补上了真正的回归。

### 22.1 样例来源

`occt-import-js` 包自带官方测试文件，正好覆盖了需要的几何复杂度：

| 样例 | 说明 | 期望 |
| --- | --- | --- |
| `cube.stp` | 官方基础立方体 | 1 mesh / 12 三角面 / 300×300×300 |
| `packforge-cube.step` | 本项目程序生成的标准 AP203 `MANIFOLD_SOLID_BREP`（6×ADVANCED_FACE + 12×EDGE_CURVE + CLOSED_SHELL + 产品结构） | 1 mesh / 12 三角面 / 300³ |
| `rounded-cube.step` | 带圆角的立方（曲面细分） | 1 mesh / 84 三角面 / 10³ |
| `cube-in.step` | 英寸单位 | 换算为 1000×1000×1000 mm |
| `cube-m.step` | 米单位 | 换算为 1000×1000×1000 mm |

### 22.2 验证方式

`scripts/verify-step.cjs`（`npm run verify:step`）在 Node 里直接拉起 wasm 内核，逐份断言 `success === true`、`meshes > 0`、三角面数下限、包围盒尺寸（带容差）。实测 5 份全 PASS，说明：

- 平面 + 圆角曲面都能细分成三角网格；
- 内核会按 STEP 内的长度单位自动换算到 mm（这一点很重要——客户发来的模型常是英寸/米）；
- 自造的 AP203 与官方文件的解析结果完全一致（同 12 面、同 24 顶点）。

界面侧再确认一次：把 `public/samples/cube.stp` 通过「参考件」导入，视口里出现 300³ 半透明灰 ghost，顶栏显示文件名与尺寸。

### 22.3 可复现的目录约定

- `tests/steps/`：回归样例（5 份，含自造件），供脚本断言；
- `public/samples/`：露出给用户的试用样例（`cube.stp`、`rounded-cube.step`），dev/build 都会带上，直接下载即可试导入。

---

## 23. v0.8 干涉诊断：从「一个数字」到「点一下就知道在哪」

对齐清单已经满了，这一版开始抠体验。最扎眼的一条：校验区原来只报「N 处干涉」，用户完全不知道是哪两颗、差多少、往哪儿让。

### 23.1 数据层：干涉要能定位到电芯

`CollisionPair` 增加可选 `ids?: string[]`（参与高亮的电芯 id）。两类来源：

- **电芯 ↔ 电芯**（含跨包）：`ids = [a 的 cellId, b 的 cellId]`；
- **电芯 ↔ 箱壁**：原来是拿整包 `unionBBox` 跟六个面比一次，报「电芯包 ↔ 箱体右壁」。改成**逐包逐芯**判六面：每个面单独累计「越界的电芯 id 列表 + 最大越界量」，报「#4 ↔ 箱体右壁（3 颗）32.75mm」。
  - 好处不只是能高亮：一个包越界而另一个包不越界时也能区分开，以前会被并集抹平。

### 23.2 视口：红框高亮 + 镜头推过去

- `showIssues(cellIds)`：在独立 `issueGroup` 里给每颗问题电芯画一个比本体大 2.5mm 的红框（`EdgesGeometry` + 半透明红块，`depthTest:false`、`renderOrder 940/941`），所以被箱壁或别的电芯挡住也看得见；传空数组即清除。
- `focusCells(cellIds)`：按这几颗电芯的世界包围盒算中心和尺寸（下限 160mm 防止怼太近），复用 `fitOffset()` 把 `controls.target` 和相机一起推过去。
- 点画布空白处会自动清高亮并取消选中（以前点空白只转相机，选中状态清不掉）。

### 23.3 面板：可点条目 + 一键消除

- 每条干涉变成按钮：左边「#1 ↔ 箱体左壁（3 颗）」，右边红字标毫米数，点一下 → 高亮 + 聚焦 + 选中；
- **一键消除干涉**：取电芯对里的最大穿透量，给每个包 `gap += ceil(maxPenetration) + 0.5`（上限 30）后按原行列重排，再 `refit()` 把超出箱壁的部分自动扩箱，一次 `commit`（一次撤销），完事清空选中；如果扩完仍有残余（比如包与包之间叠着），提示「已调整，仍有 N 处干涉，建议手动挪包」。

### 23.4 实测

默认 12 颗（4×3，阵列 295 宽）把内宽从 340 改到 270：

1. 校验区报「电芯包超出电池仓内腔 / 2 处干涉」，并列出「#1 ↔ 箱体左壁（3 颗）12.5mm」「#4 ↔ 箱体右壁（3 颗）12.5mm」；
2. 点第一条 → 三颗电芯套上红框、镜头推近、底栏「已选 3」；
3. 点「一键消除干涉」→ 提示「干涉已消除（间隙 / 箱体已自动调整）」，红框消失、干涉归零、内宽自动扩到能装下；
4. 再点画布空白 → 高亮与选中一起清掉。

单测补 1 条（43 passed）：内宽压到 200 时，六面里必出左右壁两条，且每条都带非空 `ids`、最大越界量 > 40mm。

---

## 24. v0.9 电芯极柱可配置（尺寸 / 方向）

来源：真实用户试用反馈「新建的圆柱单体不能设置极柱尺寸和方向」。

### 24.1 问题定位

极柱参数在数据模型里一直存在（`CellType.termShape / termSize / termGap`），但三处没接上：

1. **UI 缺输入**：型号弹窗只有「极柱形状」和「极柱间距」，没有极柱尺寸输入，`termSize` 只能由电芯库写死；
2. **渲染不看数据**：`cellMesh` 里方壳极柱写死 `min(t*0.42,26) × min(w*0.12,20)`、圆柱写死 `r*0.28`，间距也写死 `0.3w / 0.25w`，`termSize` 和 `termGap` 改了不生效；
3. **没有「方向」概念**：圆柱两极柱都画在顶面，无法表达工业上更常见的「一顶一底」（顶部正极凸台 + 底部/壳体负极）。

顺带暴露两个底层缺陷：`mergeColored` 合并极柱几何时只搬 `position` 丢了 `index`，圆柱顶盖三角形错序 → 极柱显示成空心环；`rebuildSets` 的缓存判断恒真（`old.typeId === id`），改型号参数后视口不重建。

### 24.2 改动

**数据层**

- `CellType` 增 `termLayout?: 'same-end' | 'both-ends'`（默认同端并列）；
- `layout.ts` 新增三个纯函数，渲染与走线共用同一套口径：
  - `termLayoutOf(type)` 取布置方式（缺省 same-end）；
  - `termSizeOf(type)` 返回**实际生效**尺寸并夹到可用范围——圆柱同端时直径 ≤ `w*0.48`（两极柱要并排塞进圆内）、一顶一底时 ≤ `w*0.85`；方壳按 `t/w` 分别夹；
  - `termHalf(type)` 极柱沿 Z 的偏心量：同端 = `termGap/2`（再夹到本体边缘），一顶一底 = 0；
  - `terminals()` 改用 `termHalf()`，与几何完全一致；一顶一底时负极的**走线引出点仍取顶面投影**（铜排是示意排布，避免穿透箱底）；
  - `numberLift(type)` / `numberShiftZ(type)`：一顶一底时编号贴片抬到极柱之上、并沿宽向偏 0.24w，避开正中间的正极。
- `defaults.normalizeType()`：向后兼容补齐 `termSize / termGap / termLayout`；老存档里圆柱 `termGap=0` 会被补成 `w*0.6`，否则两极柱会重合。`fromProject()` 对 `library` 全量过一遍，本地存档与导入两条路径都覆盖。

**几何层（`geo/cellMesh.ts`）**

- 极柱尺寸真正读 `termSizeOf`：圆形 `CylinderGeometry(pr, pr, 3)`、方形 `BoxGeometry(pw, 4, pd)`，不再写死；
- 圆柱同端：两极柱沿 Z 偏 `±termHalf`，且 `pz` 再夹一次 `r - pr - 0.8` 保证不越出本体；
- 一顶一底：正极在顶面中心（凸出 2.4mm），负极贴在底面外表面（厚 1.2、中心 y=0.3，从下方可见、几乎不外凸）；
- `cellSig(type)` 输出外观签名（形态 / 三向尺寸 / 颜色 / 极柱形状尺寸间距方向），`Viewport.rebuildSets` 用它判断是否重建网格——编辑型号后立刻刷新；
- `mergeColored` 对索引化几何先 `toNonIndexed()`，极柱恢复实体。

**UI 层**

- 型号弹窗：形态切「圆柱」时「宽（厚度 X）+ 长（宽度 Z）」合并成一个「直径（X = Z）」（`t = w`），极柱形状自动切圆形；新增「极柱」分组：形状 / 极柱长·宽（方形）或极柱直径（圆形）/ 方向（同端并列 · 一顶一底）/ 极柱间距（一顶一底时说明「居中相对，无需间距」）/ 「实际生效」只读提示（φ 或 长×宽 + 上限）；
- 右面板型号信息：`极柱` 行改成「圆 φ14 / 同端 间距 28」或「方 30×20 / 一顶一底」。

### 24.3 实测

- 新建型号 → 形态选圆柱 → 直径 46 / 高 80 / 极柱直径 14 / 方向一顶一底 → 提示「极柱 φ14.0 mm；间距上限 41 mm」→ 创建并应用：28 颗 4680 顶面每颗中心一个 φ14 红色正极圆台、底面蓝色负极片，编号让开中心；
- 切回同端并列 + 间距 28：每颗顶面出现红蓝两个 φ14 圆台，中心距 28mm；
- 把极柱直径填 24（同端）：实际生效被夹到 `46*0.48 = 22.1`，视口不破面。

单测补 2 条（45 passed）：`termSizeOf` 夹取规则、`terminals` 在两种布置下的坐标、`cellSig` 随参数变化、老存档 `termGap=0` 兜底。

截图：`docs/shots/term-same-end.png`（同端并列，红蓝两柱间距 28）、`docs/shots/term-both-ends.png`（一顶一底，中心 φ22 正极、编号让位）。

## 25. v1.0 界面布局改造（对标 CELLFORGE v8.0）

参照用户提供的 CELLFORGE「圆柱电芯布局工作台 v8.0」截图，把界面从「左面板 + 右面板 + 中间画布 + 底部提示条」重排成工作台式布局：**顶栏单行、右面板四分页、画布内浮卡、底部状态栏 KPI**，目标是紧凑、少跳转、交互灵活。

### 25.1 布局对照

| 区域 | CELLFORGE v8.0 | PackForge v1.0 |
| --- | --- | --- |
| 顶栏 | 单行：logo + 产品名 + 版本 + 工程名 + 图标按钮组 | 单行 44px：logo + PACKFORGE + 工程名输入 + 五段按钮组（撤销重做 / 视角 / 箱体·标注 / 截图·打开·保存·新建 / 接线·参考件·沉浸），全部带 `title` 提示；窗口 <1200px 时「新建 / 参考件」自动收进「⋯」菜单 |
| 右面板 | 四个 Tab + 分组折叠 | `.ptabs` 四个 Tab（参数 / 设计 / 显示 / 数据）+ 顶部 `.p-sum` 汇总条（`12S1P 38.4V 280Ah 10.75kWh 295×207×528 无干涉`）；11 个分组按 Tab 归属，`Section` 通过 `TabCtx` 只渲染当前页 |
| 型号选择 | 顶部型号下拉 | `.modbar` 单行型号条（色块 + 型号 + `Ah · t×w×h` + 「换型号」），点开 `.lib-pop` 3 列型号库（搜索 / 品牌筛选 / 形态 chips / 新建型号），保留拖进画布放单颗 |
| 序号浮卡 | 画布内「电芯序号」小卡 | `NumPanel`：编号开关、字号倍率（0.4–2×）、抬升（0–120mm）、按序号定位并选中，收起后剩一个 `①②` 小方块 |
| 视角切换 | 画布左侧圆形翻页箭头 | `.view-nav` 左侧 `‹ ›`，在 iso / front / top / right 间循环 |
| 快捷键 | 左下提示卡 | 左下 `?` 展开 `.keys` 九行 kbd 清单 |
| 底部 | 单行状态栏 | `.statusbar` 26px：状态点 + 当前提示 + `已选 N` / `无干涉｜N 处干涉` / `未保存｜已保存 HH:MM` / `N 节` / `W×H×D cm` / `kWh` |
| 尺寸标注 | 金色小标签 | `rebuildDims()` 的 label 改成金色圆角牌（底 `rgba(28,24,12,.92)`、边 `rgba(232,190,96,.75)`、字 `#ffd88a`），文案 `内宽 W 340 / 内高 H 232 / 内深 D 580` |

### 25.2 实现要点

- **`Section` 加 `tab` 属性**：`fields.tsx` 导出 `TabCtx`（默认 `'param'`），`Section` 在 hooks 之后判断 tab 是否匹配、不匹配返回 `null`。注意所有 `useState` 必须写在条件 return 之前，否则违反 hooks 顺序。
- **`NumPanel` 的两档视图**：展开态是完整卡，收起态是 `①②` 小方块；窄屏（compact）时卡定位 `right: 346px`（面板 330 + 双 8 边距）严格避让，面板收起时回落到 `right: 12px; top: 40px`，避免与「展开面板」按钮打架。
- **`cm(v)` 换算**：状态栏与 `p-sum` 统一把 mm 折成 cm（一位小数），和视频里 `22.4 cm` 的口径一致。
- **编号缩放/抬升实时化**：`numScale / numLift` 只落在 `ViewState`，但 `cellSig` 不含 view，所以不能在 set 重建里处理，必须在 `rebuildInstances()` 每帧把编号矩阵的 y 加 `numLift`、x/z 乘 `numScale`。
- **顶栏溢出策略**：`header` 允许 `overflow-x: auto`（隐藏滚动条）作为兜底，同时在 `max-width: 1200px` 下压 padding、隐藏版本副标题、把两个低频按钮收进 `⋯` 菜单。

### 25.3 实测

窗口 995×760（compact 态）：

- 顶栏 17 个控件单行放下不溢出，最右是「沉浸 + ⋯」；
- 右面板「参数」页首屏即汇总条 + 电池包 + 电池组，`尺寸 71.5×173.9×207.2 · 极柱 30×20 · 同端` 一行不折行；
- 型号条点开型号库：3 列 26 款、当前 LF280K 高亮；
- 序号浮卡与右面板左右并排不重叠，滑块调 0.85× / 5mm 后视口编号立即变化，输入 7 点跳转即选中第 7 颗并推镜头；
- 底部状态栏读数 `无干涉 · 未保存 · 12 节 · 29.5×20.7×52.8 cm · 10.75 kWh`，提示文案不再被省略号截断；
- 尺寸标注为金色牌，`内宽 W 340` / `内高 H 232` / `内深 D 580` 依次出现在箱体内腔三向。

截图：`docs/shots/ui-v1-panel.png`（面板展开）、`docs/shots/ui-v1-canvas.png`（面板收起 + 金色标注）。

### 25.4 顺带修的两处

- `main.tsx` 去掉 `React.StrictMode`：开发态 effect 双跑会重复创建 3D 视口（WebGL 上下文叠加），表现为画布偶发全黑；同时加了 `window.__errs` 收集 `error / unhandledrejection`，便于后续排查。
- `Viewport` 里暴露 `window.__pf`（视口实例），方便在浏览器控制台/自动化里读相机、场景与派生数据做回归。

## 26. v1.1 导入 / 导出：把「别人的 STEP」变成自己的箱体

真实用户把一份 11.9MB 的 `钜恒超容32S模组套料.step`（Shapr3D 导出、AP242）丢进项目目录，提出两件事：软件得能导入导出，并且这份文件要能导入成功。这一节记录口径与实现。

### 26.1 功能边界

| 方向 | 支持 | 实现 |
| --- | --- | --- |
| 导入模型 | STEP / STP、STL、GLB、GLTF、OBJ | STEP 走 Worker + occt-import-js；其余走 three 官方 loader，`collectMeshes` 烘死世界矩阵 |
| 导入工程 | `.json` | 直接走既有「打开工程」 |
| 导出 | 工程 `.json`、展开图 `.dxf`、BOM `.csv`、模型 `.stl`、模型 `.glb` | 模型导出先 `flattenForExport()` 把 InstancedMesh/组展开成单几何 |
| 不支持 | STEP 导出 | `occt-import-js` 只读，写 STEP 需要 OCCT 写模块，成本与体积都不划算，明确写进导出面板说明 |

导入结果落地有三种，按报告自动启用：

1. **按外廓生成箱体**（默认）——内腔直接取 `外廓 + (6, 12, 6) mm`，可选「同时清空现有电芯」，一键从空箱开始照别人的模组重建；
2. **仅叠加参考模型**——不动现有设计，只把模型作为半透明参考件；
3. **生成电芯阵列**——仅在识别到同尺寸阵列时可用（见 26.3）。

### 26.2 STEP 解析链路

- `src/workers/stepParse.worker.ts`：Worker 内 `import('occt-import-js')` + `?url` 载 wasm，`ReadStepFile(buf, {linearDeflection: 0.35, angularDeflection: 0.3})`，把每个 mesh 的 position/index 用 `transfer` 零拷贝回主线程（消息协议 `stage` / `done`）。
- **必须把 vite 的 `worker.format` 设成 `'es'`**：Worker 里有动态 import，默认 iife 格式不支持分包，build 会直接报 `Invalid value "iife" for option "worker.format"`。
- 解析在 Worker 里跑，主线程只负责假进度条 + 已用秒数，80 秒的大文件也不会卡死界面。

### 26.3 测量报告与阵列识别（`src/io/stepAnalyze.ts`）

`analyzeMeshes()` 输出四件事：零件数、三角面数、整体包围盒（mm）、电芯阵列猜测。

阵列猜测 `guessArray()` 的判据：同尺寸聚类（容差 1.5mm）后 `count ≥ 4`、单件尺寸 6–260mm、长宽比 ≥ 1.15、中心点在三个轴上形成的网格数落在 `[count, count×1.4]`（允许不满格）、截面两向差 < 16%、轴向 ≥ 截面 × 1.2、截面两向差 < 6% 时判圆柱。全中才认为「这是一排电芯」，否则 `cells = null`，第三种落地方式置灰。

**这份 32S 套料的实测结论**：50 个 mesh、155220 顶点、64k 三角（deflection 0.35）、外廓 **641×280×155 mm**；尺寸频次是 `7.8×3×7.9`×8（极柱/铜排座）、`50×12.8×16`×8、`50×10.2×16`×8（汇流排）、`258.6×130.6×19`×6+2（端板/隔板）、`596.2×276×13.5`（底板）、`598×279.6×113.5`（外壳）——**是结构件/钣金套料，没有可识别的电芯单体阵列**，所以 `cells = null` 是正确结论，不是识别失败。

### 26.4 朝向纠正

CAD 里长边通常沿 X，而本项目的约定是 **X = 厚度、Z = 宽**。所以 `bbox.x > bbox.z × 1.05` 时，导入对象绕 Y 轴转 90°，箱体的 `w/d` 同步互换（32S 套料 → `161×292×647`，长边落到 Z 上）。不做这一步的话箱体会被摆成「又宽又扁」，和参考件对不上。

### 26.5 实测（浏览器端到端）

- 顶栏「导入」→ 拖/选文件 → 进度 → 报告四宫格 `零件 50 / 三角 64k / 外廓 641×280×155 mm / 电芯 未识别` → 主要同尺寸零件 chips（`8 × 7.1×3.0×7.9`、`8 × 50.0×12.8×16.0`、`8 × 50.0×10.2×16.0`、`8 × 258.6×130.6×19.0`）→ 三种落地方式。
- 勾「同时清空现有电芯」+「按外廓生成箱体」：视口出现半透明参考件铺在箱内，箱体变 `161×292×647`，电芯归零，状态栏 `已导入模型外廓建箱：161×292×647 · 无干涉 · 0 节`，电芯为空时 KPI 改显示内腔尺寸而不是 `0×0×0`。
- 不勾清空：新箱体套住原 12 节电芯包，状态栏会立刻报 `2 处干涉`——这是尺寸不合的事实，不是 bug；此时该做的是删包或改选清空。
- 构建产物（`vite preview`）同样跑通 STEP 解析，说明 Worker 的 ES 分包在 build 后正常。

### 26.6 踩过的坑

- **dev 下页面内 `fetch` 11.9MB 单文件会 `Failed to fetch`（XHR `status 0`），8KB 的同目录文件正常**——浏览器注入测试改为 Range 分块（1.5MB × 8 段）拼 Blob，再 `DataTransfer` 赋给 `input[type=file]`，最后一个 `change` 事件即可。
- 假进度条不能真读 occt 的进度（它不回调），所以只显示阶段名 + 秒数，避免「卡在 87%」的假精确。
- `public/samples/` 里的大 STEP 属测试用临时文件，`.gitignore` 已挡 `*.step / *.stp`（`public/samples/` 下的两份小样例用 `!` 例外放行），避免仓库被 12MB 二进制撑大。

### 26.7 参考件持久化（刷新不丢）

导入的参考件原本只活在内存里，一刷新就没了，用户会觉得「白导一次」。现在导入成功后会立刻把参考件烘成 GLB 存进 **IndexedDB**（`packforge / ref`）：

- 烘焙时把每个 mesh 的**世界矩阵烘进几何**、节点位置归零（`exportReferenceGLB()`），这样恢复时 `loadReferenceObject()` 再算一次对齐是幂等的，不会双重偏移；
- 存的是 GLB 而不是原始 STEP：32S 套料 11.9MB / 解析 80 秒，烘成 GLB 后只有几 MB、加载不到 1 秒；
- 启动顺序：恢复工程 doc → `setDoc` 同步视口 → `loadRef()` → `importReferenceGLB()` → 挂成半透明参考件并回填缩放；
- 点顶栏参考件 chip 的「移除」会同时 `clearRef()` 清库，避免下次又冒出来。

实测：导入 `cube.stp`（仅叠加模式）→ 刷新 → chip 与半透明立方体都在，无需重新解析。

---

## 27. v1.2：深度 UI/UX 重新设计（「精密工作台」）

v1.0 解决的是「东西挪到哪」，v1.2 解决的是「看起来是不是一个能卖钱的产品」。业务逻辑、数据模型、交互语义一律不动，只重做视觉体系与信息架构。

### 27.1 设计语汇

| 维度 | 取值 |
| --- | --- |
| 底色 | 石墨四层 `#090b0f / #10141a / #151a22 / #1b222c`（页面 / 卡片 / 控件 / 浮层） |
| 分隔 | 发丝线 `#212936`、`#19202a`（软）、`#2d3746`（强），不用阴影堆叠表层级 |
| 文字 | 四级 `#e9eef7 / #b9c3d1 / #8794a5 / #47525f`，正文 12.5px |
| 主色 | 单主色电青蓝 `#4f8cff`（配 `--accent-weak` 20% 底、`--accent-line` 描边），**全站只有这一个彩色主色** |
| 语义 | 通过 `#3ad4a0` / 提醒 `#f2b455` / 危险 `#f2686f` / 尺寸牌金 `#e9c87d` |
| 圆角 | 5 / 7 / 10 / 14，随控件尺寸递增 |
| 数字 | `--num` 等宽栈，所有尺寸、读数、编号统一走它 |

原则：**层级靠线、不靠影**；主色只给「当前可做的那一件事」；所有读数等宽对齐，扫一眼能纵向比。

### 27.2 信息架构重排

- **首屏重心**：画布左上新增一块 **HUD 五格**（电芯颗数 / 串并 + 电压 / 容量 + 能量 / 包体尺寸 / 干涉），全部是真实派生值，电芯为 0 时显示 `—` 而不是 `0S0P`；窄窗口按 1240 → 1150 → 1000px 逐级收起后两格，信息不重叠顶栏按钮。
- **顶栏收敛为三段**：品牌 → 工程名 + 真实读数（`N 包 · N 芯 · S/P · 保存时间`）→ 操作组（视图分段 / 撤销重做 / 箱体·标注·接线 / 导入·保存·导出 / 参考件 chip / `⋯`）。低频项（新建、导入参考件、截图、沉浸）全部进 `⋯`，主按钮只留「导出」。
- **右面板四页签**（参数 / 设计 / 显示 / 数据）保持，但删掉顶部重复的汇总条（信息已在 HUD），并补上原先空着的「显示」页：**视口**（箱体线框 / 尺寸标注 / 接线模式三个开关 + 剖切位置 + 剖切一半 + 沉浸模式）与**装配动画**；剖切从「数据」页搬过来，数据页只留出图 / 导出，职责变清晰。
- **空状态按真实数据量设计**：画布 0 芯时中央给一张引导卡（三步说明 + 「生成 4 × 3」+「导入 STEP」），生成后自动 `fitView`；检查器的「电池组」分区同时给一张 `.empty-card`。所有空态只在真为空时出现，不塞假数据。

### 27.3 组件精修

- 型号库浮层：三列卡片，色条 + 型号 + Ah + 尺寸，选中态改成**主色底 + 右上角对勾**，自定义型号挂橙色「自定义」角标。
- 表单行统一 `label 86px + 控件`，开关右对齐到行尾，滑杆带数值气泡。
- 弹窗统一 `.modal-mask`（全屏居中 + 6px 模糊 + 66% 遮罩）包 `.modal-box`（560px）/ `.modal`（760px，展开图预览）/ `.modal-box.narrow`（460px，新建型号），三处历史结构不一致的问题一并修掉。
- 沉浸模式：隐掉顶栏、两侧面板、HUD、型号条与浮层，只留画布 + 状态栏，左上角常驻「退出沉浸 · Esc」；Esc 直接退出。
- 「电芯序号」浮卡默认收起成 `①②` 小方块（不再一进页面就压住画布右上角），展开才给字号 / 抬升 / 定位；编号显隐另在「显示 → 视口 → 电芯编号」有一份开关。
- 紧凑态（<1180px）面板改为覆盖式抽屉，关闭入口收进页签行右端的 `×`，避免浮钮压住页签；面板滑入动画只做透明度，不做位移（浏览器节流时不会停在半路）。

### 27.4 校验

- `npx tsc --noEmit` 干净、`npx vitest run` 45 passed、`npm run build` 通过、`npm run verify:step` 5/5 PASS。
- 视觉走查覆盖：空态、12S1P 密集态、型号库浮层、新建型号弹窗、导出面板、导入面板、展开图预览、显示页、沉浸模式、窄窗口（995px）紧凑态。
- 新截图：`docs/shots/ui-v2-overview.png`、`ui-v2-view.png`、`ui-v2-empty.png`、`ui-v2-immersive.png`。

---

## 28. v1.3：360° 观察 + 对齐 xiaofeng 电池 PACK 设计器

这一轮来自两条真实反馈：一是「3D 看不到底部，转不到 360°」，二是「参考站 `xiaofeng.dpdns.org/tools/battery-builder/` 有些功能我们没有，看看能不能对齐」。两条都已落地，逻辑层只加不改，旧存档照旧能开。

### 28.1 相机：从「只能俯看」到真正 360°

根因在 `Viewport` 的俯仰限制：`maxPolarAngle = Math.PI * 0.495` 把相机锁在水平面之上，所以永远看不到底面（场景里没有地面遮挡，纯粹是角度锁死）。

- 改为 `minPolarAngle = 0`、`maxPolarAngle = Math.PI * 0.99`（≈178°，近似正下方但不翻面），拖动即可绕一整圈到箱底。
- 顶栏视图组补 **「底」**：`等轴 / 前 / 顶 / 底 / 右`，`cycleView` 轮转列表同步加 `bottom`；`setView('bottom')` 复用已有轴支持，不需要新相机逻辑。
- 快捷键卡补一行「看底面包围 / 继续向下拖（360°）」；仍保留 `F` 适配、滚轮缩放、右键平移。

### 28.2 蜂窝错列排布（圆柱专用）

参考工具在圆柱电池下能切「蜂窝 / 正交网格」，蜂窝比正交密 ~13%，是我们原来缺的。

- 数据：`Pack.layout?: 'grid' | 'hex'`、`Pack.size?: [cols, rows]`（生成时记下的阵列尺寸，蜂窝错列没法从坐标反推行列）。
- 重排：`relayout()` 在 hex 时 `rowPitch = px·√3/2`、奇数行整体偏移 `px/2`，写完回填 `pack.size`；`setPackLayout()` 复用当前 size（没有就按坐标聚类）再重排 + `refit`。
- 干涉：`collision.ts` 给 `Box` 加 `circ: {x, z, r}`，圆柱电芯按**圆轮廓**判（圆心距 vs 半径和），否则错列必然被 AABB 判成相互穿透。方壳电芯仍走 AABB，行为不变。
- UI：电池组分区在圆柱型号下出现「排布方式：正交网格 / 蜂窝错列（更密）」；蜂窝态把「沿 X/Z 复制」两个按钮禁用并给原因（拖箭头会压到相邻行，请用「生成布局」重排）。
- 网格读数改为优先用 `pack.size`，蜂窝下「列数 / 行数」不再算错。

### 28.3 电气校核（载流 / 压降 / 损耗 / 温升）

口径与参考工具一致：`R = ρL/A`、损耗 `I²R`、温升按双面自然对流 `P/(h·A)`。

- 新增 `src/domain/eleccheck.ts`：材料表（紫铜 0.01724 / 镍 0.0693 / 镀镍钢 0.13 / 不锈钢 0.72 Ω·mm²/m）+ `checkLoad()`。
  - 电芯通路：`S·R_cell/P`（每组 P 并联、共 S 组）
  - 汇流排：总长（来自派生 `barLength`）× ρ / 截面（`barW × barT`）
  - 焊点：每个串间过渡 P 个焊点，并联分流后 `R_joint/P·(S−1)`
  - 输出：串并、空载电压、压降、端电压、回路效率、芯/排/焊三份损耗、总损耗、汇流排温升、回路电阻
- 结果面板补三项此前没有的读数：**过渡段数 / 每段接触点数（单侧）**、**B− 与 B+ 的落点编号与直线距离**、**汇流排总长与段数**（`PackStats` 在 `derive()` 里一次算好）。
- 「数据 → 电气校核」分区给输入（负载电流、材料、单芯内阻、焊点电阻、散热系数）+ 读数 + **材料 × 厚度（0.1/0.15/0.2/0.3mm）损耗对比表**，当前厚度那列绿底。

### 28.4 汇流排 1:1 图纸（SVG）

- 新增 `src/io/svg.ts`：把每根铜排按实际宽度描成粗折线（俯视投影），`width/height` 用 `mm` 单位、带 `viewBox`，浏览器打印按 100% 即实物大小。
- 颜色分工：红 = 总正引出、蓝 = 总负引出、金 = 串并联段；末端画圆并标段号，底部注一行打印说明。
- 入口在「数据 → 出图 / 导出 → 导出汇流排 SVG 1:1」。

### 28.5 3D 打印支架（STL + 按平台拆分 ZIP）

参考工具能出上下支架和按平台拆分的包，我们补上同一件事，但改成**直接跟随当前阵列**：

- `src/domain/holder.ts`：`holderPlate()` 按电芯中心算板尺寸与孔位（孔径 = 电芯外径 + 公差），`holderMesh()` 用 `ExtrudeGeometry` 开孔 + 可选一圈 `lipH` 挡边，`geomToStl()` 直出标准二进制 STL（84 + 50×三角数），`splitPlate()` 按平台切块（每块只留落在自己范围内的孔）。
- `src/io/zip.ts`：最小 store 方式 ZIP 打包器（CRC32 + 本地头 + 中央目录 + 结束记录），不引第三方库。
- UI：支架厚 / 孔径公差 / 板边余量 / 立边高 / 打印平台五个输入 + 实时读数（板尺寸、孔数与孔径、拆几块），三个按钮：**下支架 STL / 上支架 STL / 按平台拆分 ZIP**（ZIP 里是 `holder-{bottom,top}-bed{i}of{n}.stl`）。

### 28.6 测量尺

- 顶栏加「测量」（快捷键 `M`）：点两颗电芯 → 报**中心距**（mm），视口里落绿点 + 绿色虚线，底部状态栏给读数；再点重新开始，退出模式清除。
- 实现走 `pickCell()` 已有的实例拾取，不新增射线目标，蜂窝 / 方壳 / 多包都能用。

### 28.7 校验

- `npx tsc --noEmit` 干净；`npx vitest run` **53 passed**（新增 8 条：蜂窝行距与错列、圆轮廓干涉不误报、电气校核量纲与铜/镍对比、SVG 逐段描边、支架孔位、STL 头部字节、平台拆分块数、ZIP 三段结构）。
- `npm run build` 通过、`npm run verify:step` 5/5 PASS。
- 视觉走查：底视图、蜂窝 10×5（50 颗，干涉通过）、电气校核面板（对比表绿底）、测量尺读数。
- 新截图：`docs/shots/ui-v3-bottom.png`、`ui-v3-hex.png`、`ui-v3-elec.png`、`ui-v3-measure.png`。

### 28.8 与参考工具仍未对齐的部分（如实记录）

三角形 / 自定义轮廓、分组智能排布（smart / factory、允许分组断开）、BMS 板下绝缘 / 螺柱 / 旋转 / 极性侧栏、均衡线与余量、汇流排 PDF 1:1 模板、壳体 STL / STEP 分包、多语言、手机 Lite 版。这些属于「参考工具更细的工程参数」，不影响主线流程；需要时再逐项接。

## 29. v1.4：右侧白条 + 顶栏错位（真实根因与修法）

用户报「右边一块白条、上面一处变形、字体错位」。这两处都不是"审美问题"，是两条实打实的 CSS bug。

### 29.1 右侧白条：一个没写样式的按钮被拉成了竖条

- 根因：`src/ui/NumPanel.tsx` 收起态渲染 `<button className="numpan-mini">①②</button>`，但 `styles.css` 里**从来没有 `.numpan-mini` 这条规则**（只有一条没人用的 `.numpan.mini`）。于是它退回浏览器默认按钮样式：浅灰底 `#efefef`；又因为它是 `.stage`（`display:flex`）的**直接子项**，默认 `align-items: stretch` 把它拉成**满高**，宽度由内容撑到 ~20px —— 一条贴右边缘、从顶到底的白色竖条。
- 现场证据：`document.elementFromPoint(innerWidth-4, y)` 在 y=100…700 每一档都命中 `BUTTON.numpan-mini`，`backgroundColor` 全是 `rgb(239,239,239)`；同时 `documentElement.scrollWidth === innerWidth`（排除页面级滚动条、也排除面板滚动条）。
- 修法：补 `.numpan-mini` 样式 —— `position: absolute`（脱离 flex 布局）、`flex: none`、34×30 圆角小方块、深色玻璃底 + 发丝线；位置跟 `.numpan` 对齐（面板展开 `right:346px`，窄屏 `right:316px`，无面板 `right:14px; top:54px`）。

### 29.2 顶栏变形：flex 子项默认可压缩，`移除` 被挤成两行

- 根因一：`.top` 里 `.ref-chip`（参考件 chip：文件名 + 缩放输入 + `×` + `移除`）**没有 `flex-shrink: 0` / `white-space: nowrap`**。窗口一窄，顶栏按比例压缩每个 flex 子项，chip 被压到小于内容宽度 → 「移除」两个字竖排换行、缩放框与 `⋯` 相互压叠，这就是截图里那块"变形"。
- 根因二：`⋯` 弹层 `.more-pop` 用的是 `position: absolute; top: 50px`，而 `.top` 是 `overflow: hidden; height: 52px` —— 菜单其实一直被顶栏裁掉，只是平时没人往那儿点。
- 修法：
  1. 顶栏所有一级子项 `.brand / .proj / .seg / .tb-group` 一律 `flex: 0 0 auto`，`.spacer` 改成 `flex: 1 1 auto; min-width: 2px` —— 顶栏**只允许留白伸缩，永远不压缩实体控件**；
  2. `.ref-chip` 及内部 `input / i / button` 全部 `flex: none` + `white-space: nowrap`（`em` 保留 ellipsis 单独可缩）；
  3. `.more-pop` 改成 `position: fixed; top: 48px; right: 12px`，跳出顶栏的 `overflow: hidden`，菜单完整可见（改完在 700px 窄窗口实测 8 项全部可读）；
  4. 分级收起（只收整组，不挤压）：≤1100 隐「参考件」按钮与品牌副标题；≤1000 chip 收成「缩放值 ×」+ `✕` 图标（`移除` 文案换成图标，tooltip 保留）；≤900 收「箱体 / 标注」（面板 → 显示 → 视口 里仍有开关）、收「导入 / 保存 / 导出」组（`⋯` 菜单里补了「导入工程 / 模型…」「保存工程 JSON」）、收「撤销 / 重做」「适配」（`Ctrl+Z`、`F` 仍在），并在 `⋯` 里补「视图复位（等轴 + 适配）」；≤660 收工程名。

### 29.3 顺手补的两处颜色兜底

- `:root { color-scheme: dark }`：让原生滚动条 / 数字微调器 / 下拉弹层走暗色，不再在深色界面上冒出白块。
- 全局 `*::-webkit-scrollbar` + `scrollbar-width/-color` 兜底（轨道透明、滑块 `#2b3543`）：任何新加的可滚动容器都不会漏出浅色轨道。

### 29.4 校验

- `tsc --noEmit` 干净；`vitest run` **53 passed**；`npm run build` 通过；`npm run verify:step` **5/5 PASS**。
- 窄窗口用同源 iframe 对照页（700×700）实测：顶栏只剩「品牌 + 工程名 + 视图组 + 接线 + 测量 + chip + ⋯」，无换行、无重叠、`documentElement.scrollWidth === innerWidth`；995×772 实测右侧白条消失，`①②` 变成右上角小方块。
- 新截图：`docs/shots/ui-fix-narrow.png`（700 宽顶栏）、`ui-fix-wide.png`（995 宽，右侧干净）。
- v1.5 截图：`docs/shots/ui-v15-handle.png`（左侧板上蓝色开孔手柄）、`ui-v15-cutout.png`（开孔卡片：面板/名称/形状 + R/u/v/居中，以及修好的预设批量行）。

## 30. v1.5：开孔 / 元器件「在板面内可拖」（对齐视频里的"外壳哪里开槽可以移动"）

### 30.1 缺口在哪

`Cutout` / `Part` 数据模型里本来就有 `uv`（注释：面板局部坐标，相对面板中心，u 沿板宽、v 沿板高），`geo/shell.ts` 的 `holesFor()`、`unfoldParts()`、`io/dxf.ts`、2D 开孔预览全都读同一份 `uv` —— **打孔与出图的通路一直是通的，唯独没有改 uv 的入口**：`store.addCutout()` 永远把新孔放在 `uv: [0, 0]`（面板正中），右侧只有「面板 / 名称 / 形状 / 尺寸 / 删除」，用户没法把孔挪到角落、也没法避开电芯或结构件。这正是「外壳哪里开槽可以移动」那条交互没复刻到位的地方。

### 30.2 3D 里直接拖（主路径）

- `Viewport` 新增 `cutHandles`（overlay 层的一个 Group）：每个**手绘**开孔一枚手柄 = 轻填充拾取面（opacity 0.1，比孔外扩 6mm 好点中）+ **与真实孔边重合的蓝色描边**（圆孔用 `RingGeometry` 环形网格，方孔用 `EdgesGeometry` 线框）。描边用 `depthTest: false` + `renderOrder 995`，壳体半透明或藏在壁后也能看见孔在哪。
- 手柄挂在 `panelDefs(enc, t)` 的六面矩阵上（`position = (u, v, t/2 + 2)` 再乘矩阵），和真实孔用同一套局部坐标系，所以「看到的蓝框 = 出图打的孔」。
- 拾取 → 拖动：`onDown` 先 `pickCutHandle()` 再 `pickPart()`，命中就挂 `pendingPanel`；**拖动超过 4px 才真正起拖**（`beginPanelDrag`），避免"点一下就把元器件挪走"，普通单击仍走原来的选电芯逻辑。
- 拖动时把射线投到该面板所在平面，反算出局部坐标，扣掉按下时的抓取偏移 `grab`，再夹到板内（`±(w/2−半尺寸)`）；拖动过程只移动 3D 对象 + 浮动标注实时显示 `u, v mm`，**松手才提交**（`hooks.onPanelDrag('commit')` → `store.updateCutout/updatePart`，进撤销栈）。
- **Esc 取消**：`cancelPanelDrag()` 把对象退回拖动前的 `pos0`、不改文档 —— 补上了 docs/03 §三 #10「模态操作有取消」这条。
- 元器件也走同一条路（`partsGroup` 的 mesh 打 `userData.partId`，拖动平面取 t=0 的内表面），所以 BMS 之外的元器件同样能拖。
- 悬停在开孔 / 元器件上时画布换成 `cursor: move`，告诉用户"这里能拖"。

### 30.3 右侧面板给精确输入（辅路径）

「组件开孔」每条改成两行卡片：第一行 面板名 + 名称 + 形状（矩形 / 圆孔，切换时把尺寸搬过去，不会出现 0 尺寸孔）+ 删除；第二行 **宽/高（或 R）+ u + v + 「居中」**。改了 u/v 立刻重算打孔与展开图。元器件卡片原有的 u/v 输入保留，两处与 3D 拖动双向同步。

### 30.4 校验

- `domain/parts.ts` 新增 `cutoutOverflow(enc, c)`：按面板真实尺寸（front/back = W×H，left/right = D×H，top/bottom = W×D）+ 孔半尺寸算越界量，`derive` 里超界就报「开孔「XXX」超出所在面板边框」。
- 新增 2 条测试（共 **55 passed**）：①uv 决定孔心、越界可判定（含圆孔按半径）；②改 uv 会真的平移派生孔环（3D 打孔 / 展开图 / DXF 同源）。
- `tsc --noEmit` 干净、`npm run build` 通过、`npm run verify:step` **5/5 PASS**。
- 真机（内置浏览器，dev 5178）实测链路：蓝色环形手柄在左侧板上可见 → 从手柄处拖 39px → 落库 `uv: [0,30] → [-29.8, -0.5]`，提示条「开孔已移到 u=-29.8 v=-0.5 mm」；元器件拖动同样落库。
- 截图：`docs/shots/ui-v15-handle.png`（左侧板上的蓝色开孔手柄）、`docs/shots/ui-v15-cutout.png`（开孔卡片：面板 / 名称 / 形状 + R·u·v·居中，以及顺带修好的预设批量行）。

## 31. v1.6：开孔异形轮廓（矩形 / 圆角矩形 / 圆孔 / 多边形）

### 31.1 之前只有两种形状，视频里的「异形」复刻不出来
`Cutout.kind` 原本只有 `rect` / `circle`，接插件、法兰、L 形避让口这类真实开孔画不出来。更麻烦的是孔环在三处各写了一遍（3D 打孔 `geo/shell.ts`、展开图 `domain/enclosure.ts`、越界判定 `domain/parts.ts`），再加形状就得改三份，迟早不一致。

### 31.2 一个轮廓来源：`domain/cutshape.ts`
- `cutLoop(c)` → 以孔心为原点的闭合轮廓（局部坐标）：矩形 4 点、圆角矩形按四角圆弧各 6 段展开、圆孔 48 段（r > 60 用 64 段）、多边形直接用用户顶点。
- `cutHalf(c)` → 轮廓包围盒半尺寸，拖动夹取与越界判定共用。
- `retargetCut(c, kind)` → 切形状时搬尺寸：圆孔 ↔ 矩形换算宽高/半径，转多边形时圆孔取 12 边形、其余先给四点矩形（不再照抄几十个离散点）。
- `setPolyPoint / appendPolyPoint / removePolyPoint / polyPreset('box'|'L'|'trap')` → 顶点编辑纯函数，UI 直接调。
- 于是 `geo/shell.ts` 的 `holesFor()`、`enclosure.ts` 的展开孔环、`parts.ts` 的 `cutoutOverflow()` 全部改成读同一份 loop，**3D 打孔 / 展开图 / DXF / 2D 预览天生一致**。

### 31.3 3D 手柄改通用折线
`Viewport.rebuildCutHandles()` 里原来按形状分支（圆用 `RingGeometry`、方用 `EdgesGeometry`），现在统一 `THREE.LineLoop`（`LineBasicMaterial`，`depthTest:false`、`renderOrder 995`），拾取面按 `cutHalf()` 的包围盒外扩 6mm。多边形、圆角矩形的蓝框和真实孔边完全重合。

### 31.4 右侧面板
「组件开孔」形状下拉 4 项（矩形 / 圆角矩形 / 圆孔 / 多边形），第二行按形状给字段：矩形→宽/高，圆角矩形→宽/高/圆角，圆孔→R，多边形→顶点数；u / v / 居中始终在。选多边形时多一块顶点表：每行 `序号 + u + v + ×`，底部「+ 顶点 / L 形 / 梯形 / 矩形」——`+ 顶点`在最长的边中点插点，三个预设按当前宽高重排。

### 31.5 测试与验收
- 新增 3 条：①4 种形状的 loop 都落在自身包围盒内、圆角矩形点数 > 4、多边形 loop 等于用户顶点；②多边形顶点编辑 / 加删点（3 点是下限）/ 展开图孔环顶点数一致 / 越界按顶点包围盒；③形状互转不产生 0 尺寸。基线 **58 passed**。
- `tsc --noEmit` 干净、`npm run build` 通过、`npm run verify:step` **5/5 PASS**。
- 真机（内置浏览器，dev 5178）：前面板 120×70 / 圆角 18 的孔在展开图里是带圆角的矩形，切多边形套 L 形后展开图与 3D 蓝框都变成 L（缺口在右上），左侧板上航插孔（圆）+ L 形孔并排显示正常。
- 截图：`docs/shots/ui-v16-poly-3d.png`（左侧板 L 形蓝色手柄）、`docs/shots/ui-v16-poly-2d.png`（展开图里圆孔 + L 形孔）。

## 32. v1.7：预设「按参数组勾选」（对齐视频「预设 - 全部参数」）

### 32.1 起因：以前预设是「要么全存、要么全换」
视频里存预设时会让你勾「要保存哪些参数」，粒度到参数组，所以一条预设可以只是「换个排布方案」。我们原来的 `Preset` 只有 `pack | enclosure | project` 三档范围：单包预设 = 整套包一起换，箱体预设 = 整套箱体连开孔一起换。想只换排布、不动箱体和开孔，做不到。

### 32.2 参数组定义：`domain/preset.ts`
- `PresetField = 'enc' | 'cell' | 'group' | 'layout' | 'route' | 'parts' | 'cover'`，配中文 label 与 hint（箱体 / 电芯 / 电池组 / 排布 / 走线 / 开孔·元器件 / 包覆）。
- `presetFields(p)`：老预设（没有 `fields` 字段）视为「全部参数」，不会因为升级就只剩一半参数生效。
- `applyPackGroups(dst, src, fields)`：按组覆盖 —— cell→型号；group→并数 P / 极柱同侧 / 总正总负落点 / BMS 线缆；layout→间隙 / 整份电芯阵列与编号 / 排布方式 / 起始角 / 走向 / 箱体尺寸；route→铜排宽厚 / 已删铜排 / 手动连线；cover→环氧 / 泡棉 / BMS 板 / 上盖 + 泄压阀 / 层间隔板。
- `applyEnclosureGroups(dst, src, fields)`：enc→内宽高深 / 板厚 / 六向余量 / 外壳 / 异形仓 / 折弯 K；parts→手绘开孔 + 元器件（深拷贝）。
- `onlyShellFields(fields)`：整条预设只含箱体/开孔时，应用它是「叠到当前箱体上」，而不是新增一个包。
- `applyPresetToDoc(doc, preset, normPack, clone)`：项目预设换整套包；单包预设按组覆盖当前包并**保留原包 id**（引用它的选中态 / 图层都不丢）。

### 32.3 store 侧的坑：immer draft 不能 structuredClone
`applyPreset` 一开始走 `applyPresetToDoc(d, ...)`，其中 `clone(d.enclosure)` 抛 `DataCloneError: Failed to execute 'structuredClone': #<Object> could not be cloned` —— 因为 `commit()` 传进来的是 immer draft（Proxy），结构化克隆不认。改法：**不再整体克隆 doc**，直接在 draft 上就地改（`applyEnclosureGroups(d.enclosure, ...)` / `applyPackGroups(d.packs[i], ...)`），只有预设里的数据（普通对象）才 `clone`。批量应用里那条「只含箱体的预设叠到当前箱体」同样改成就地覆盖。

### 32.4 面板
预设区顶部多一行「存 / 应用的参数」芯片（全选/全不选 + 7 个组，未选任何组时两个保存按钮禁用），每条预设右侧显示它的参数标签（「全部参数」或「排布」这种组名）。批量应用按 fields 分流：只含箱体/开孔的预设叠到当前箱体，其余追加新包。

### 32.5 测试与验收
- 新增 4 条：①按组只覆盖 layout 时 `typeId / parallel` 不变、gap 与电芯数变；②老预设缺 `fields` = 全部参数、`onlyShellFields` 判定正确；③只含箱体的预设不新增包、不改包；④全参数单包预设能覆盖型号/并数/gap 且包 id 不变。基线 **62 passed**。
- `tsc --noEmit` 干净、`npm run build` 通过、`npm run verify:step` **5/5 PASS**。
- 真机（内置浏览器 627×772，dev）：只勾「排布」存了一条「只换排布」（列表标签 `单包 · 排布`），把间隙从 2 改成 6（电芯 50→55、198V），再点它的「应用」→ 电芯回落 50、间隙回落 2、箱体仍是 382×219×588、开孔仍 2 处，提示「应用预设「只换排布」」。

## 33. v1.8：拖动吸附 + 显式「取消 / 确定」条（对齐视频里的模态操作）

### 33.1 之前缺的两件事
视频里拖元器件 / 挪开孔时，一是**靠近中线或板边会自动吸住**（并给一条对齐线），二是操作结束会有一个**「取消 / 确定」的按钮条**，而不是松手就落库。我们原来只有「松手即提交 + Esc 取消」，且位置全靠手感。

### 33.2 吸附：`domain/snap.ts`
- `snapPanelUV(u, v, half, w, h, tol)`：只吸三类有物理意义的位置——中线（`u=0` / `v=0`）与贴边（`u=±(w/2-half[0])`、`v=±(h/2-half[1])`）；返回吸附后的 `uv` 和命中的线（`u-center / u-min / u-max / v-center / v-min / v-max`）。
- 阈值跟着面板尺寸走：`tol = clamp(w × 0.02, 4, 8)` mm（382mm 宽的箱体约 7.6mm），避免「差几个像素吸不上」，也不会在中小面板上把物体吸得乱跳。
- `snapLabel(hits)` 拼中文提示（「水平居中 + 贴下边」），拖动中的浮动标签和底部提示都用它。
- 吸附纯函数，UI 与 3D 共用同一份，测试只测这一处。

### 33.3 拖动三道状态：拖动 → 待确认 → 落库
`Viewport.panelDrag` 从「松手即 commit」改成三段：
1. **拖动中**：实时改屏幕上的位置（不动文档），命中吸附就亮辅助线（`paintGuides` 用 `LineSegments` 穿过物体中心，`depthTest:false` + `renderOrder 997`，跟开孔蓝框一个套路），浮动标签显示 `u, v · 吸附说明`。
2. **待确认**（松手）：`panelPending = true`，位置停在屏幕上，`hooks.onPanelDrag('pending', …)` 通知 UI 弹条；这期间 `pointermove` 直接 return，不会误拖。
3. **落库 / 复位**：`confirmPanelDrag()`（Enter 或点「确定」）才 `updateCutout / updatePart` 写进文档；`cancelPanelDrag()`（Esc 或点「取消」）把 `obj.position` 回到 `pos0`、文档一动不动。
   - 如果松手时几乎没位移（< 0.05mm），直接收尾，不弹条，避免「点一下也弹窗」。
   - 待确认状态下又按下鼠标/触摸：默认按「确定」收尾（`onDown` 里先 `confirmPanelDrag()`），不让用户卡在中间态。

### 33.4 操作条（`.dragbar`）
画布底部居中的浮动条：`元器件 / 开孔 + 名称 + u v mm + 取消(Esc) + 确定(Enter)`；`role="dialog"`，≤640px 隐藏数值只留按钮。键盘 Enter / Esc 在 `App` 的全局 keydown 里优先交给 `confirmPanelDrag / cancelPanelDrag`。

### 33.5 顺手修掉的两处实测挤压（同一轮）
- 预设区「全选 / 全不选」按钮被 `.mini` 的 20px 定宽压成竖排 → `.preset-fields-head .mini { width:auto; flex:0 0 auto; white-space:nowrap }`。
- 元器件卡「宽 / 高 / 厚 / u / v」五个数字框在 326px 面板里错位换行 → `.part-nums` 改 5 等分 grid，标签在上、输入在下。

### 33.6 测试与验收
- 新增 2 条吸附单测（中线 / 贴边命中、自由位置原样返回、物体比面板还宽时边界退化为 0）。基线 **64 passed**；`tsc` 干净、`build` 通过。
- 3D 交互用**本机无头 Chromium + CDP** 做真机级验收（内置浏览器本轮 WebGL 帧黑屏，线上旧包同样黑屏，判定为环境问题）：新增 `scripts/cdp-scenario.mjs`（零依赖 CDP 驱动：真指针按下/分步移动/抬起、键盘、截图）与 `scripts/scenarios/*.mjs`。
  - 拖动元器件 → `.dragbar` 出现「元器件 显示屏 2 u 99.3 · v -136.2 mm 取消 Esc 确定 Enter」；按 Enter → 提示「元器件已移到 …」且 localStorage 里该元器件 uv 被改写；再拖一次 → 按 Esc → 文档 uv 不变。
  - 吸附：把元器件拖到贴边 / 中线附近，bar 的 u/v 落在 115.0（= w/2 - half）这类整数值上，截图可见穿过物体的对齐线与「已吸附」提示。
- 截图：`docs/shots/ui-v18-dragbar.png`（待确认条）、`docs/shots/ui-v18-snap.png`（吸附对齐线）。

## 34. v1.9：电压采样线（均衡线）+ 六向余量

### 34.1 采样线为什么值得做
视频和参考站里，电芯极柱上都有一根细线排到保护板——这是**电压采样（均衡）线束**，1:1 复刻不能只有「总正 / 总负」两根粗线。它同时是 BOM 里不可忽略的一项物料（AWG24 线 + 端子），排真实包时必须算长度。

### 34.2 数据与派生
- `Pack` 新增 `balance: { enabled: boolean; gauge: number }`（默认 `true / 1.5mm`），`normalizePack` 与 `project.ts` 的 v1→v2 迁移都补齐，旧文档打开不炸。
- 新增 `src/domain/balance.ts` 的 `buildBalance(pack, type, enclosure)`：
  - 前置条件：`pack.balance.enabled && pack.bms.enabled && cells > 0`，否则返回空结果（不画线、不进 BOM）。
  - 每颗电芯一条 4 点折线：**极柱上方 0.4mm 起** → 抬高 12mm 让开汇流排 → 走到包前缘外侧的走线槽（`z = bbox.max[2] + 6`）→ 向包中线收 25% 汇入主线束。
  - 再加一条主干：「槽中点 → 保护板板面」。`length` 累加所有折线，`wires` = 电芯数。
- `PackDerived.balance` 在 `derive.ts` 的包循环里算好；`bom.ts` 新增「电压采样线」行（规格 `AWG24 / 1.5mm 线芯`，数量取整 mm，备注含线芯数与 +15% 余量提示）。
- 渲染：`Viewport` 把每条折线拆成线段塞进一个 `LineSegments`（`0xf5c451`、`opacity 0.92`、`renderOrder 996`），与电缆的管状几何分开，避免每根线都建 mesh。

### 34.3 六向余量
真实排包时最常问的一句是「这边还剩多少」。`PackDerived` 新增 `clearance: {left,right,front,back,top,bottom}`，由 `bbox` 与 `enclosure` 直接相减（负数=越界）。UI 放在「校验」段顶部，一排 6 个 chip：`< 1mm` 转黄、`< 0` 转红。

### 34.4 验收
- `vitest`：+3 条（12 芯 → 12 根 + 1 主干且长度随电芯数递增；关采样线 / 关保护板 → 0 条；折线第 2 点抬高、第 3 点已在前缘槽里），共 **67 passed**。
- CDP 截图：`docs/shots/ui-v19-balance.png`（顶面黄色采样线从前排极柱抬起、经前缘槽汇入）、`docs/shots/ui-v19-clearance.png`（校验段 `左22.5 右22.5 前26.1 后26.1 上24.8 下0`）。


## 35. v2.0：保护板附件（云母垫 + M3 铜柱）+ 板面旋转

### 35.1 参考站里那几件小东西
参考站的 BMS 面板不是一块光头板：板背面永远贴一片**云母绝缘垫**（比板四周各出 4mm），四角有 **M3 铜柱**把它垫高离开电芯端面；板上还能选「横放 / 竖放」（= 板面 90° 旋转）。这三样在车间是必配件，缺了 BOM 就不能下单。

### 35.2 数据
`Pack.bms` 扩展三项，`normalizePack` 与 `project.ts` 旧档迁移都补齐默认值：
- `rotate: 0 | 90 | 180 | 270`（90/270 时板面宽高互换）
- `insulator: { enabled, t }` 默认开、0.5mm
- `standoff: { enabled, d, h }` 默认开、Ø6×8mm

### 35.3 几何
在 `Viewport` 的 BMS 块里先算出「板中心 + 外法向 `nOut`」，之后三件都沿 `nOut` 往箱内摆：
- 云母垫：面内 `sw+8 × sh+8` 的薄盒，中心 = 板内表面 − `nOut·t/2`，材质新增 `mats.mica`（米白，粗糙 0.95）。
- 铜柱：四角（面内 ±(sw/2−10), ±(sh/2−10)）各一根 `CylinderGeometry`，轴向按 `nOut` 旋到 X/Y/Z；高度按 `min(设定值, 板内表面到包底 − 2mm)` 夹住，避免穿底。材质 `mats.brass`。
- 旋转只改 `sw/sh` 的取法，位置与拖拽逻辑（uv 是在未旋转的面内坐标）完全不动，代价极低。

### 35.4 BOM
新增两行：`保护板绝缘垫`（云母 t mm，+8mm 出边，按板开孔 / 螺柱位对齐）、`M3 铜柱`（Ød×h，数量 = 板数 × 4）。

### 35.5 UI 与验收
「包覆 / 绝缘」段 BMS 厚下面加：板面旋转下拉（0/90/180/270）+ 绝缘垫厚、两个 Toggle、柱径/柱高两格。
- `vitest` +3：默认 BOM 有云母 1 片 / 铜柱 4 个且规格串对；关掉后两行消失；旋转 90° 不改 `size` 与电芯派生（只影响渲染）。共 **70 passed**。
- 截图 `docs/shots/ui-v20-bms-attach.png`：顶板 BMS（旋转 90°）+ 剖面，能看到深灰板、四周出边的云母垫和角上的铜柱。


## 36. v2.1：分件 ZIP 导出（一件一个 STL）

### 36.1 为什么不是「一个大 STL」
之前导出的是把场景里所有 mesh 合并成一个 STL：能看，但不能用——钣金厂要单独的外壳、激光要单独的上盖、切片要单独的电芯支架。参考站卖的就是「分件交付」。

### 36.2 分件靠命名，不靠场景树结构
`Viewport` 在建模时给关键 mesh 打 `userData.partName`：铜排 / 环氧板 / 上盖板 / 层间隔板 / 泡棉包覆 / 线缆 / 保护板 / 云母垫 / 支撑铜柱 / 箱体外壳；电芯是全局 `InstancedMesh`，按电芯型号命名 `电芯-<model>`；端子拾取体（`hitP/hitN`）和编号贴图打 `skipExport`。
`collectParts()` 遍历 `packRoot` 与 `shellGroup`：
- 包内的件加前缀 → `电池包 A-铜排`；
- `InstancedMesh` 按实例矩阵逐个展开成世界坐标；
- 只保留 `position/normal` 两个属性再 `mergeGeometries` —— 不同零件的 uv/color 不一致时 three 的合并会直接返回 `null`，这是第一版漏掉整组电芯的原因；
- `packRoot` 直接子节点里跳过已归包的 group，否则包内件会重复一遍。

### 36.3 ZIP 结构与编码
`分件.zip` 内含 `stl/<件名>.stl`、`展开图.dxf`、`BOM.csv`（UTF-8 BOM）、`工程.packproj.json`、`说明.txt`（列出件数与本包说明）。
`makeZip()` 之前没写 general purpose bit 11，中文文件名在解压端会变乱码；现在本地头与中央目录都置 `0x0800`（UTF-8 文件名），Python / 7-zip / Windows 资源管理器都能正确显示。

### 36.4 入口
顶栏「导出」面板新增第 6 项「分件 .zip」；右侧「数据」页「导出 BOM」旁也加了「分件 ZIP」快捷按钮，不弹面板一键出包。

### 36.5 实测（headless Chromium 真机导出）
```
stl/电池包 A-保护板.stl      12×110×180   12 三角
stl/电池包 A-环氧板.stl      303×2×535.7  12 三角
stl/电池包 A-泡棉包覆.stl    297×211×530  32 三角
stl/电池包 A-上盖板.stl      301×2×533.7  176 三角
stl/电池包 A-铜排.stl        249×34×467   156 三角
stl/电池包 A-线缆.stl        …            896 三角
stl/电池包 A-云母垫.stl      0.5×118×188  12 三角
stl/电池包 A-支撑铜柱.stl    8×96×166     192 三角
stl/电芯-LF280K.stl          293.9×210.6×525.1  576 三角
stl/箱体外壳.stl             344×236×584  288 三角
```
外壳比箱内尺寸每边多 2mm（钣金厚），电芯阵列与 12 颗 × 48 三角对得上，说明世界坐标没算错。
- `vitest` +1：ZIP 本地头与中央目录都是 `0x0800`，共 **71 passed**。
- 截图 `docs/shots/ui-v21-parts.png`（导出面板第 6 项）；场景脚本 `scripts/scenarios/s-parts.mjs`（`Page.setDownloadBehavior` 落到 `/tmp/pf-dl` 再用 Python 校验）。


## 37. v2.2：汇流排 1:1 打印纸样（A4 切块，不缩放）

### 37.1 之前的问题
原来只能导出 1:1 SVG：进 CAD 没问题，但车间最常用的是「打印出来贴在镍片上剪」。而一张 466×1068mm 的汇流排图直接打印必然被缩放，纸样就不是 1:1 了——所谓"1:1"只剩噱头。

### 37.2 切块，不缩放
`src/io/printSheet.ts` 的 `barsPrintSheet(svg, meta)`：
- `@page { size: A4 portrait; margin: 0 }`，每页固定 `210×297mm`，内边 5mm，**绘图区 200×271mm**（首页还要让 26mm 给表头 + 校验尺）。
- `cols = ceil(w / 200)`，`rows = ceil(h / 271)`；每页把**同一个 SVG 按原 mm 尺寸**放进去，只用负偏移 `left: -c*200mm / top: -r*271mm` 选块 —— 全程没有任何缩放因子，所以每一页都是真 1:1。
- 每页四角画对位十字，页脚写「第 i / n 页 · 行 r/行数 列 c/列数」，拼贴时按十字对齐。
- 首页表头含项目 / 包名 / 铜排宽 / 条数 / 总长 / 页数；下面紧跟一把 **100mm 校验尺**（每 5mm 一格、25mm 标数），打印缩放不对时一量就露。
- SVG 里的图内标题用 `barsToSvg(..., { labels: false })` 关掉，标题只出现在页头，不压在图纸上。

### 37.3 入口与产物
「走线 / 汇流排」段（设计页）→「1:1 打印纸样」，下载 `<工程名>-汇流排纸样.html`，浏览器打开 → Ctrl+P → 选「实际大小 / 100%」→ 可另存 PDF。屏幕上的件号表仅用于核对（`@media print` 里隐藏）。

### 37.4 实测
默认工程 13 条汇流排、图纸 466×1068mm → **4 页（2 行 × 2 列）**，每页 `width="466mm" height="1068mm"` 原值摆放，第二列页面偏移 `left:-200.00mm`。
- `vitest` +2：单页 1:1（SVG 宽高就是原值、含校验尺与件号表）；大图 8 页（4 行 × 2 列）且 `left:-200.00mm`。
- 截图 `docs/shots/ui-v22-print-sheet.png`（headless 打开纸样 HTML 的第一页）、`ui-v22-print-btn.png`（面板入口）。

## 38. v2.3：参考件对位（真实 STEP 进得来、对得上）

### 38.1 起因：真实项目一试就露馅
拿用户给的 **钜恒超容 32S 模组套料.step**（11.9MB）走一遍导入：解析成功、尺寸 `641×280×155 mm`，但参考件半透明灰模**大于**当前设计包（295×207×528），一眼看过去把电芯和外壳全埋在里头。原来顶栏 chip 只给了「缩放倍数」和「移除」，要对上只能靠心算倍数 —— 车间不会这么用。

### 38.2 显示模式三档
`Viewport.refViz.mode`：
- **实体**（`shade`）：原来的半透明灰模，`opacity 0.32 / depthWrite false / DoubleSide`，正常遮挡关系，用来看"我们做的东西在真件里的位置"。
- **线框**（`wire`）：改成 **X 光**——`wireframe + depthTest false + opacity 0.11`，穿透显示。参考件是 11.9MB 的高面数模，三角网很密，所以不透明度压到 0.11，既能看轮廓又不糊住电芯编号。
- **隐藏**（`hidden`）：`refBase.visible = false`，chip 状态与缩放置保留，随时切回来。

### 38.3 旋转与按尺寸对齐
- 旋转按 90° 步进（0/90/180/270），只动 `refBase.rotation.y`；90°/270° 时 X/Z 尺寸互换。
- 对齐三个按钮直接用当前**设计包外廓**当目标：`按宽 der.size.x` / `按高 der.size.y` / `按深 der.size.z`，一次点击把参考件等比缩到该轴同尺寸，缩放倍数回写到 chip 的数字框，可继续微调。
- 计算抽成纯函数 `src/domain/refAlign.ts`：
  - `rotatedSize(size, rot, scale)` — 归一化角度（含负数、>360）后交换 X/Z；
  - `alignScale(cur, axis, target)` — 当前尺寸 ≤0.01 或目标 ≤0 时返回 1，不除零。

### 38.4 实测（真实文件）
| 操作 | 结果 |
| --- | --- |
| 导入 11.9MB STEP | 16.0s 完成，`641×280×155 mm`，自动 X/Z 居中 + 底面贴 y=0 |
| 旋转 90° | 当前尺寸 `155×280×641 mm` |
| 按高对齐（目标 207） | `115×207×474 mm`，缩放 0.74 |

- `vitest` +3 → **76 passed**（旋转归一化 6 组、对齐系数、除零保护）。
- 截图：`docs/shots/ui-v23-step-import.png`（刚导入，参考件把设计包埋住）、`ui-v23-ref-pop.png`（对位弹层）、`ui-v23-ref-xray.png`（线框 + 90° + 按高对齐后的 X 光态）。

### 38.5 实现坑
- `.top` 是 `overflow: hidden`，弹层挂在 chip 内部会被裁 → `.ref-pop` 用 `position: fixed`（right 12 / top 46），和 `.more-pop` 一套交互习惯。
- `.ref-chip button:hover` 原规则会把所有按钮 hover 变红，弹层内按钮需单独覆盖（`.ref-pop button:hover` 才红，`.on` 状态保持蓝色）。

## 39. v2.4：工程报告（A4 单页，打印即 PDF）

### 39.1 为什么不是"再导一张图"
DXF 给钣金、纸样给裁剪、ZIP 给切片 —— 但对接客户 / 内部评审要的是**一张能发出去的纸**：这是什么包、多少串并、多大、余量够不够、干涉有没有、要买什么。以前这些数据散在 HUD、校验段、BOM 三处，只能截图拼。

### 39.2 结构
`src/io/report.ts` 的 `buildReport(meta)` 直接吐一份自包含 HTML（内联 CSS，无外链）：
- `@page { size: A4 portrait; margin: 10mm }`，屏幕预览与打印同一套排版；
- 页头：工程名 / 包名 / 生成时间；
- 上半区（左右分栏）：**装配视角截图**（`Viewport.capture()` 的 PNG dataURL，无截图时给占位文案，不留空 img）+ 12 格参数（电芯数、串并、电压、容量、能量、重量、外廓、内腔、钣金、折弯、保护板、干涉）；
- 「余量与走线」：六向余量（最差值 <0 红 / <1mm 黄）、汇流排条数与总长、内部线缆、电压采样线；
- 「物料清单」：直接复用 `der.bom`（与 BOM.csv 同源，不会两套口径）；
- 「校验」：拓扑自检、干涉、容纳、串并一致性、极柱号、焊点数、跨接数、自检问题 —— 全来自 `derive()` 的真实结果；
- 页脚注明单位与"单套用量"。

### 39.3 实测（默认 12S1P 工程）
1 页 A4 装得下：外廓 `295×207×527.7`、内腔 `340×232×580`、汇流排 13 条 1091.5mm 宽 26、内部线缆 2 根 771mm、采样线 12 芯 4206mm；BOM 16 行与 CSV 一致；校验 8 项全绿。
- `vitest` +3 → **79 passed**（关键字段齐全、余量告警色、空表占位）。
- 入口：导出面板第 7 项「工程报告 .html」+ 数据页「工程报告」按钮。
- 截图：`docs/shots/ui-v24-report.png`（794×1123 版面）、`ui-v24-export-panel.png`。
- 坑：`.kv` 两列网格里长数值会把「外廓」标签挤成两行 → 标签 11px + 数值 `white-space: nowrap`，标签缩成「外廓」。

## 40. v2.5：PWA（断网也能开，手机可加桌面）

### 40.1 为什么要
这工具的使用现场常常是车间 / 客户会议室：信号差、甚至没网。纯前端本来就不依赖后端，但**页面本身要能加载**——第一次打开靠网，之后就应该是"点了就开"。装到主屏后连地址栏都没有，体验接近原生 App。

### 40.2 组成
- `public/manifest.webmanifest`：`start_url/scope = ./`（跟着 base 走）、`display: standalone`、`theme_color #0e131a`、192/512 两档 PNG 图标 + maskable。
- `public/icon.svg` 手绘（深底圆角 + 渐变电池箱 + 三格电芯），再用 headless Chrome 渲染成 `icon-512.png`，`sips` 缩 `icon-192.png`——不引入图形依赖。
- `public/sw.js`：
  - `install` 预缓存 `./`、`index.html`、manifest、两个图标；
  - `fetch` 分两类：**导航请求 network-first**（拿新版本，失败回落缓存首页），**其它同源 GET cache-first + 后台更新**（stale-while-revalidate）；
  - `activate` 清理旧 cache（`packforge-v1` 之外全删）+ `clients.claim()`。
- `src/main.tsx`：只在 `import.meta.env.PROD` 注册（dev 下注册会把热更新挡住）；`scope` 用 `import.meta.env.BASE_URL`，所以 `/3dpack/` 子目录部署也正确。
- 在断网时顶栏不用报警，底部状态条只加一枚「离线可用」chip（`online` 事件驱动）——数据本来就全在本机，不需要"功能受限"的吓人提示。

### 40.3 实测（`python3 -m http.server` 跑 dist）
| 检查 | 结果 |
| --- | --- |
| SW 注册数 | 1 |
| 预缓存 | `packforge-v1`：首页 / index.html / manifest / 2 图标 / icon.svg |
| manifest | `PackForge · 电池包结构设计`，3 个图标，standalone |
| `Network.emulateNetworkConditions offline=true` 后 reload | 页面正常渲染，HUD `12S1P 38.4V 280Ah 10.75kWh`，`window.__errs` 为空 |
- 截图：`docs/shots/ui-v25-pwa-offline.png`（断网状态条显示「离线可用」）。
- 坑：manifest 里 maskable 图标一开始写成 `image/svg+xml` 却指向 png，改成 `image/png`；否则部分浏览器判定图标无效、不弹安装。

## 41. v2.6：按串并自动排布

### 41.1 缺口
以前想改配置只有两条路：改「并数 P」（只改电气，不动物理阵列，P=2 时电芯数还是那么多，串数自动减半）或改「阵列 N×M」（要自己算行列，还要盯着余量别越界）。车间真正的问法是"**我要 16S2P，你帮我排好**"，原来得试半天。

### 41.2 选阵列的判据
`src/domain/layoutFit.ts` 的 `bestGrid(count, pitchX, pitchZ, availX, availZ)` 枚举 `cols = 1..count`、`rows = ceil(count/cols)`，对每个组合打分：
- `over`：超出可用内腔的比例，×100 重罚（所以"装不下"只在无解时出现）；
- `holes = cols×rows − count`：空格数 ×1.5（优先恰好铺满）；
- `ratio = |ln((usedW/usedD) / (availX/availZ))|`：阵列长宽比偏离内腔比例的程度。
取分数最小者，返回 `{cols, rows, exact, usedW, usedD, fits}`。

### 41.3 store 动作 `arrangeTo(series, parallel)`
1. `count = S × P`，取当前节距 `pitch(type, gap)`、可用内腔（外壳启用时扣两侧壁厚）；
2. `bestGrid` 出最优 cols×rows → `relayout()` 重建满格阵列；
3. 若 `cols×rows > count`，按编号顺序裁掉尾部多余电芯（`centerPack` + `renumber`）；
4. 写 `p.parallel = P`（串数由 `count/P` 反推，进行自动翻转）；
5. `refit(d)`：装不下时按现有逻辑扩箱。toast 报「阵列 4×8（按需扩箱）」。

### 41.4 UI
「电池组」段「并数 P」下面一行 `串并 [S] S [P] P [排 N 芯]`（`0` 表示跟随当前实际值，不预填脏数据）。缩回原箱用既有的「箱体贴合电芯包」（`autoFit`）——`refit` 只扩不缩是有意的，避免把手工调过的腔体尺寸冲掉。

### 41.5 实测
| 操作 | 结果 |
| --- | --- |
| 12S1P → 16S2P | 电芯 32 颗、`16S2P 51.2V 560Ah 28.67kWh`，阵列 8×4，包体 `593×207×705`，干涉通过 |
| 再排回 12S1P | 回到 `12S1P 38.4V 280Ah 10.75kWh`，包体 `295×207×528`，电芯与铜排布局与初始一致（外壳需手动「箱体贴合」缩回） |
- `vitest` +4 → **83 passed**（12 芯恰好铺满、32 芯装不下不硬塞、100 芯不选长条、单芯/非法输入不崩）。
- 截图：`docs/shots/ui-v26-arrange.png`（16S2P 排布完成）。

## 42. v2.7：加载感知（骨架屏 + STEP 不再冻界面）

### 42.1 两个"卡住"的错觉
1. **首屏白屏**：`index-B6PTwNLt.js` 993KB（gzip 286KB），弱网下几秒钟什么都没有，用户以为打不开。
2. **STEP 参考件解析**：`Viewport.loadReference` 里原本直接在主线程 `occt.ReadStepFile(...)`，11.4MB 的 AP242 要 16s —— 这期间 CSS 动画都不动，圆形 spinner 也是死的，等于"假进度条"。

### 42.2 做法
- **骨架屏**：`index.html` 内联 `#splash`（品牌 + 流光进度条 + 「正在加载 3D 内核与本地工程…」），不走 JS 依赖，HTML 一到就画出来；`App` 首个 `useEffect` 里 `document.getElementById('splash')?.remove()`。生产环境实测 600ms 时已移除（本地），弱网才是它发挥的时候。
- **STEP 改走 Worker**：复用 `src/io/meshIO.ts` 的 `parseMeshFile`（`stepParse.worker.ts` 里跑 OCCT wasm，Transferable 回传 `Float32Array`），参考件分支从 30 行主线程代码缩成 3 行 `parseMeshFile → meshesToObject`。解析期间主线程空出来，`setInterval` 计时的「· 已 3s」能正常跳动，`onHint` 还能报「OCCT 正在生成三角网格…」。
- **进度条 `.busy-bar`**：画布底部居中（`bottom: 74px`）、转圈 + 文件名 + 体积 + 秒数；放在底部是因为顶部 HUD 已经有 5 格数据，压上去会盖住「干涉」那格（第一版 `top:12` 就是这么撞的）。失败与异常都在 `catch` 里收掉 `busy`，不留残影。

### 42.3 实测
| 项 | 结果 |
| --- | --- |
| 11.4MB STEP（worker） | **12.7s** 完成（主线程版 16.0s），期间界面可交互、计时每秒刷新 |
| 导入后 | chip 显示 `钜恒超容32S模组套料.step`，尺寸 `641×280×155`，可继续「对位」 |
| 骨架屏 | 首帧移除，无残留遮罩 |
- 截图：`docs/shots/ui-v27-busy.png`（解析中进度条）、`ui-v27-step-worker.png`（worker 解析完成）。

## 43. v2.8：本地工程库（多方案存档与切换）

### 43.1 为什么
此前只有一个「草稿」：文档自动写 `localStorage`（`packforge.doc.v3`）+ IndexedDB 里的参考件，刷新能回来，但**只能存一个方案**。实际做电池包要同时推进几个方案（客户 A 的 16S2P / 客户 B 的 12S1P），切来切去只能靠导 `.json` 再导回来，路径太长。

### 43.2 做法
- **新 store**：IndexedDB 库 `packforge` 版本 1→2，`onupgradeneeded` 里同时建 `ref`（参考件 blob，keyPath 无）与 `projects`（keyPath `id`）。`src/io/refStore.ts` 与 `src/io/projectStore.ts` 的 `DB_VER` 必须同为 2，否则谁先打开谁把版本定死，另一个 store 就建不出来。
- **记录格式**：`ProjectRecord = {id, name, updatedAt, packs, cells, series, parallel, json}`；`json` 与导出的 `.packproj.json` 完全同一份格式，所以存档和文件能互相搬。
- **摘要放在记录上**（包数 / 芯数 / 串并）而不是打开列表时现算：列表只需读 meta，不必解析 5 份文档。
- **命名去重**：`uniqueName(base, used)` 纯函数，另存为时同名自动加序号（`未命名项目` → `未命名项目 2` → `未命名项目 3`），避免出现两条同名方案分不清。
- **UI**：顶栏工程名右侧一个 `▤ 工程库` 按钮（≤1180px 只留图标，避免挤压「参考件 chip」）→ 居中弹窗 `.proj-box`：名称输入 + 「保存当前」（有 id 覆盖，无 id 新建）+「另存为」+ 列表（名称 / `12/26 20:52 · 1 包 · 12 芯 · 12S1P` / 当前标记 / 打开·改名·复制·删除）+ 空态文案 + 底部提示「方案存本机，清浏览器数据会一起清掉，重要方案请导出 .json 留底」。
- **打开 = 换文档**：`replaceDoc(doc)` + `setProjId(id)` + 120ms 后 `fitView()`（等 React 提交完 DOM 再套视野，否则相机按旧包围盒取景）。

### 43.3 实测
| 场景 | 结果 |
| --- | --- |
| 空库 | 占位文案「本机还没有存档方案。点上面「存为本机方案」…」 |
| 存当前 | 列表 1 行：`12/26 20:49 · 1 包 · 12 芯 · 12S1P · 当前` |
| 复制 | 生成「未命名项目 副本」，两条并列 |
| 另存（16S2P 状态下） | 自动命名「未命名项目 2」，HUD `16S2P 51.2V 560Ah 28.67kWh` |
| 打开 12S1P 那条 | HUD 回到 `12S1P 38.4V 280Ah 10.75kWh`，3D 与面板同步刷新 |
- `vitest` +1 → **84 passed**（`uniqueName` 五组用例）；`tsc` / `build` / `verify:step 5/5` 全绿。
- 截图：`docs/shots/ui-v28-projects.png`（弹窗两方案）、`ui-v28-switch.png`（切回 12S1P）。

## 44. v2.9：出车间包（一键全出）

### 44.1 为什么
到 v2.8 为止，「能发出去的东西」其实都齐了：工程报告、展开图 DXF、汇流排 1:1 纸样、分件 STL、BOM、工程 JSON。但**它们是六个独立按钮**，分布在导出面板和「走线 / 汇流排」段两处，用户要发一次包得点六次、在下载目录里凑齐再自己压。车间收件人也不知道这批件对应哪个工程、校验过没过。

### 44.2 做法（`src/io/deliveryKit.ts`）
固定目录结构，一次成包：

```
报告/工程报告.html          A4 单页，浏览器打印即 PDF
图纸/展开图.dxf             箱体折弯展开（R12 / mm）
图纸/汇流排纸样.html        A4 分页 1:1，首页 100mm 校验尺（无汇流排则不生成）
模型/stl/<零件>.stl         二进制 STL，mm，已按装配位置摆好
BOM.csv                    UTF-8 带 BOM，Excel 双击不乱码
工程.packproj.json         可重新导入继续改
说明.txt                   工程/时间/配置/外形/汇流排/校验 8 项 + 每个文件怎么用
```

- **复用而不是重写**：`kitEntries()` 只做「拼装 + 命名」，内容分别来自既有的 `buildReport()`、`flatsToDxf()`、`barsToSvg()+barsPrintSheet()`、`Viewport.collectParts()+geomToStl()`、`bomToCsv()`、`toProject()`。所以同一样东西在「单独导出」和「出车间包」里必然一致，不会两套代码走偏。
- **App 里抽了三个函数**：`reportChecks()` / `reportHtmlOf()` / `printHtmlOf()`，报告与出车间包共用同一份校验判断（原来这 8 项判断内联在 `onExportReport` 里，复制一份迟早走偏）。
- **文件名消毒**：`safeName()` 把 `\ / : * ? " < > |` 和控制字符换成 `_`，否则零件名里的 `上盖板/件:2` 会在解压后变成子目录或非法名；同名零件自动加 ` (2)`。
- **说明.txt 会点名未通过项**：`校验：7/8 项通过，未通过 —` 后面逐条列 `× 容纳检查：越界`，通过项打 `√`。车间看一眼就知道该不该下手。
- **UI**：导出面板第一项「出车间包 .zip」加主色描边 + 「推荐」徽标，其余六项保留（单项导出仍然有人要）。

### 44.3 实测
`未命名项目-出车间包.zip` — **897KB / 16 个文件**，Python `zipfile` 校验 `testzip()=None`（无坏块）、中文名正常：

| 条目 | 大小 |
| --- | --- |
| 报告/工程报告.html | 724.8 KB（内嵌装配截图） |
| 图纸/展开图.dxf | 9.7 KB |
| 图纸/汇流排纸样.html | 21.9 KB |
| 模型/stl/ × 10（铜排/上盖板/泡棉/环氧板/保护板/云母垫/铜柱/线缆/电芯/箱体外壳） | 684 B – 44.9 KB |
| BOM.csv / 工程.packproj.json / 说明.txt | 1.1 / 17.7 / 1.7 KB |

说明.txt 实测输出：`配置：1 个包 · 12 颗电芯 · 12S1P`、`外形：295 × 207 × 528 mm`、`汇流排：13 条 / 总长 1091 mm · 内部线缆 2 根`、`校验：8/8 项通过`。

- `vitest` +6 → **90 passed**（目录结构、无汇流排不出纸样、重名加序号、`safeName`、说明文本含未通过项、BOM 的 UTF-8 BOM 头）。
- `tsc` / `build` / `verify:step 5/5` 全绿。
- 截图：`docs/shots/ui-v29-kit.png`（导出面板，推荐项高亮）。

## 45. v3.0：体检中心（判断点收成一张清单）

### 45.1 为什么
到 v2.9 工具已经「什么都能算」，但判断点散在五个地方：拓扑自检在「走线」段、干涉只在状态条一格、元器件越界是「设计」段红字、电气温升在「数据」页、箱体偏大只有肉眼能看出。**没人能一眼确认"这个包现在能不能出"**——尤其换个人接手别人的方案时。

### 45.2 做法（`src/domain/inspect.ts`，纯函数）
`buildInspection(d, doc)` 返回扁平清单，每条 `{group, title, detail, level: error|warn|ok, fix?}`，按现场关心顺序分组：装配 → 结构 → 电气 → 走线 → 出图。

关键判断：
- **装配**：0 芯时只出「还没有电芯」一条（其余项自动不出现，不造无意义数据）；每包拓扑自检异常；干涉对数并点名前 3 对（`A ↔ B（3.2 mm）`，`CollisionPair` 有 label 与 overlap）；容纳检查给「四面+顶最小余量」；多包串数不一致。
- **结构**：元器件 / 开孔越界按件点名（数据来自 `der.problems` 前缀分流）；箱体比包大 > 20mm 提示可贴合。
- **电气**：`checkLoad` 的压降、总损耗、回路效率、汇流排温升；**压降 > 5% 空载电压就升 warn**（默认单芯内阻 15 mΩ 会直接把 12S1P 打出 29% 压降，这种默认值必须被点出来，而不是静默显示「压降 11.1 V」）。
- **走线**：无汇流排报错；采样线覆盖数 < 电芯数报 warn；开了 BMS 没接总正/总负引线报 warn。
- **出图**：展开图是否可出、出车间包是否可出。

底面余量不进「贴壁」判断——电芯本来就是落底（下垫环氧板），拿它报警只会制造噪音（第一版就是这么误报的，实测发现后改掉）。

### 45.3 UI
- 状态条原来的「无干涉」静态 chip 换成可点按钮：`无干涉 · 2 项待处理`（红/绿配色随状态变），点开体检弹窗。
- 弹窗 `.insp-box` 760px：头部三档汇总（需处理 / 建议看 / 全部通过）+ 「只看问题项」勾选 + 分组列表（圆点 + 标题 + 明细 + 级别 + 「贴合 / 开启采样线 / 接引线」按钮）。
- 可自动修的只给三个动作：`autofit`（按当前阵列贴合箱体）、`balance`（开采样线）、`cable`（开总正/总负引线）；其余写清「改哪个输入」，不假装一键能修。

### 45.4 实测
默认 12S1P：`无干涉 · 2 项待处理`，弹窗 `2 项建议看 · 9 项正常`——
- 「箱体比电芯包大不少：宽多 39 mm、深多 46.3 mm」→ 点「贴合」
- 「压降偏大：11.1 V（占空载 29%）：总内阻 185.4 mΩ · 总损耗 667.4 W · 回路效率 71% · 汇流排温升 8.8 K」

- `vitest` +4 → **94 passed**（默认方案关键项、空电芯不崩且只报一条、超仓给 autofit、汇总计数自洽）。
- `tsc` / `build` 通过。
- 截图：`docs/shots/ui-v30-inspect.png`。

## 46. v3.1：命令面板（Ctrl / ⌘ + K）

### 46.1 为什么
功能数到 v3.0 已经 60+ 个入口，分布在顶栏三段、右面板四个 tab、状态条、三个弹窗里。要「按串并排布」得先想起它在「参数」页、「出车间包」在「导出」弹窗、「底视图」在顶栏视图组。**查找成本已经高于操作成本**——这是产品化阶段最典型的效率瓶颈。

### 46.2 做法
- `src/ui/commands.ts`：只有两个纯函数——`matchCommands(cmds, q)`（空格分词、全部命中、匹配 `title + group + kw`）与 `moveIndex`（上下循环）。动作本身由 App 组装，面板不碰 store。
- `src/ui/CommandPalette.tsx`：输入框 + 列表 + 页脚；`Esc` 关、`↑↓` 移、`Enter` 执行；执行时**先关面板再 `setTimeout(0)` 跑动作**，避免动作里的 setState 撞上组件卸载。
- App 里 27 条动作，五组：视图（六向 + 适配 + 编号/汇流排开关 + 沉浸）、接线（接线模式 / 测量尺 / 恢复自动铜排）、编辑（贴合 / 开采样线 / 撤销 / 重做 / 删除 / 翻转 / 旋转）、文件（导入 / 导出 / 出车间包 / 工程报告 / 存 json / 工程库）、检查（体检）。
- 快捷键 `Ctrl+K` / `⌘K` 在 App 的全局 keydown 里最先判断（早于 `Ctrl+Z`，否则 `⌘K` 会被输入框外的分支吞掉）；`?` 帮助面板补了「测量尺 M」「命令面板 Ctrl/⌘+K」两行，底部提示条也换成以 `Ctrl+K 搜动作` 开头。

### 46.3 实测
| 操作 | 结果 |
| --- | --- |
| `⌘K` | 面板打开，列出 27 条动作 |
| 输入「贴合」 | 唯一命中「箱体贴合电芯包」 |
| Enter | 执行，体检从 `2 项待处理` 降到 `1 项需处理`（箱体偏大那条消失，证明动作真跑到了 store） |
| 再 `⌘K` →「体检」→ Enter | 体检弹窗打开，头部 `1 项需处理` |

- `vitest` +5 → **99 passed**（空查询保序、标题命中、kw/分组命中、多词与关系、索引循环与空列表）。
- `tsc` / `build` 通过。
- 截图：`docs/shots/ui-v31-cmd.png`。

## 47. v3.2：接线示意图（装配工位贴一张）

### 47.1 为什么
v2.2 的「汇流排 1:1 纸样」是**剪刀用的**：毫米原值、切块分页、量铜排长度。但车间插电芯、点焊、查极性时不看毫米，要看「第 7 颗的 + 在哪边、这条铜排从哪连到哪、总正在哪」。3D 里能看，可是车间没电脑、也不该让人抱着手机转模型。

### 47.2 做法（`src/io/wiringSheet.ts`）
俯视投影 + 三层绘制顺序，这是第一版踩坑的地方：

1. **电芯轮廓**（最底）：圆柱画圆、棱柱按 `rot` 画旋转矩形。XZ 口径必须用 `t`（厚度→X）与 `w`（宽度→Z）——第一版把 `t` 当成 Z 向尺寸，直接把 4 颗电芯画成横跨整包的大长条，编号还只剩 3 个可见。
2. **铜排**（中）：按 kind 上色（总正红 / 总负蓝 / 串并金），`opacity 0.55`。**必须压在电芯之上**——第一版把铜排画在电芯下面，结果整条铜排被电芯盖住，只剩间隙里几个黄点，等于没画。
3. **极性点与编号**（最上）：`terminals(type, cell)` 给真实极柱坐标，`+` 红点、`−` 蓝点；编号用 `min(w,t)*0.42` 的字号 + **白色描边**（`paint-order="stroke"`），压在铜排上也读得出。
4. 标题栏写工程 / 包名 / 串并电压容量 / 阵列 / 外廓 / 铜排宽 / 时间；页脚写线色含义与「总正 #1 · 总负 #12」；`B+` / `B−` 圈标在引出末端。
5. 画布用 `width="100%" viewBox="0 0 w h"`，浏览器打开自适应窗口、Ctrl+P 自动缩到一页——它**刻意不是 1:1**（页脚明写），1:1 请用纸样。

### 47.3 接线
- 导出面板新增「接线示意图 .svg」；命令面板新增同名动作（`kw: svg 工位 装配`）。
- **出车间包也带上它**：`图纸/接线示意图.svg`，说明.txt 同步加一行。实测包内 17 个文件（原 16 + 接线图）。

### 47.4 实测
12S1P / 4×3：编号 1–12 蛇形完整、每颗两个极性点（红 + / 蓝 −）、铜排走向与 3D 一致、`B+` 在 #1、`B−` 在 #12、页脚 `总正 #1 · 总负 #12`。拆包（`zipfile`）确认 `图纸/接线示意图.svg` 在包内、`testzip()` 无坏块。

- `vitest` +2 → **101 passed**（12 个编号齐全 / B+ B− 存在 / viewBox 自适应；0 芯抛错）。
- `tsc` / `build` 通过。
- 截图：`docs/shots/ui-v32-wiring.png`。

---

## 48 v3.3 手机底部抽屉（≤760px）

### 48.1 为什么改
原来 1180px 以下面板是「绝对定位覆盖在画布右侧」，手机竖屏下等于把 390 宽里的 300 宽全吃了，画布只剩一条缝；而且面板展开时没有明显的收入口（只有顶栏一个小胶囊）。改法是把手机面板做成**底部抽屉**：画布永远占满整屏，参数从下往上抽。

### 48.2 做法
- `App.tsx` 新增 `sheetFull` 状态，`<main className="stage compact … sheet-full">`；`RightPanel` 新增可选 `onToggleSheet`，仅紧凑态传入。
- 抽屉本体 `.stage.compact .panel.right`：`position: fixed; left/right: 0; bottom: 0; height: 58vh; max-height: 620px; border-radius: 14px 14px 0 0`，`transition: height .18s`，底部补 `env(safe-area-inset-bottom)`。
- 把手 `.sheet-grip`（面板内第一个元素，桌面 `display:none`）：96×14 的透明按钮，`::after` 画 38×4 的圆角条；点一下在 **58vh ↔ 90vh** 之间切换（近全屏看长表单）。高度靠 CSS 变量 `--sheet-h` 传递，浮动按钮跟着抬。
- 开合按钮 `.panel-tg` 变右下浮动胶囊：收起显示「面板」、展开显示「收起面板」；`bottom: calc(var(--sheet-h) + 10px)`；近全屏档隐藏它（此时有把手与 `×`，避免压住 HUD）。
- 手机端信息收敛：`.hud-cell:nth-child(n+3)` 隐藏（只留电芯数 / 串并电压）；状态条只留「无干涉 · N 项待处理」这个体检入口，提示条与右侧数字全部隐藏；`cmd-box / insp-box` 按 `100vw - 20px` 收边。
- 顺手修掉一个定位坑：`.panel-tg` 原规则写着 `top: 14px`，媒体查询里只写 `bottom` 会让元素被 `top` 拉回顶部——必须 `top: auto; left: auto` 一起重置。

### 48.3 实测（CDP，390×844 @2x）
| 状态 | 结果 |
| --- | --- |
| 收起 | 画布 390×764 占满、`scrollWidth=390` 无横向溢出、HUD 可见 2 格、浮动按钮「面板」在右下 |
| 展开 | 抽屉 `[0, 354, 390, 490]`（58vh）、按钮变「收起面板」并抬到抽屉上方 |
| 点把手 | 高度 490 → 760（90vh），浮动按钮 `display:none` |
| 再收起 | 按钮文案回到「面板」 |

- `tsc` / `vitest 101 passed` / `build` / `verify:step 5/5` 全绿。
- 截图：`docs/shots/ui-v33-mobile.png`（收起态）、`docs/shots/ui-v33-sheet-full.png`（近全屏）。
- 场景脚本：`scripts/scenarios/s-mobile.mjs`、`s-mobile2.mjs`。

---

## 49 v3.4 方案分享链接（把整套方案压进一条网址）

### 49.1 为什么
工程库（v2.8）存在本机 IndexedDB 里，换台电脑就没了；`.packproj.json` 要传文件，微信里还常被当成「未知文件」拦一下。车间沟通最常见的一句是「你把方案发我看看」——最省事的形态是一条网址。

所以：**整套工程 → 压进 URL 的 hash 片段**。发链接 = 发方案，对方点开就是同一套排布，不用注册、不过服务器、数据不出设备。

### 49.2 编码（`src/io/shareLink.ts`）
- `packShare(json)`：JSON → UTF-8 → `CompressionStream('deflate-raw')` → base64url（`+ / =` 换成 `- _` 去尾）。前缀 `L1.`。
- 浏览器不支持压缩（老 Safari）→ 退化成原文 base64url，前缀 `R1.`；解端两种前缀都认，因此不存在「我这儿能生成、他那儿打不开」。
- `unpackShare(payload)`：反解，前缀不认识直接抛「链接里的方案数据不完整」，不静默失败。
- `shareHref(current, payload)`：砍掉原 hash 拼 `#p=`；`readShareHash(hash)` 取回 `p=` 之后的部分。
- `copyText`：先 `navigator.clipboard.writeText`，被拦时退 `textarea + execCommand`；两条都失败由 UI 兜底成可选中输入框，**不用 `window.prompt`**（会阻塞页面、也不好看）。
- `shareTooLong(payload)`：超过 24 KB 就别发链接了，直接劝用 `.packproj.json` 或出车间包。

### 49.3 交互
- 导出面板新增「分享链接（复制即发）」；命令面板新增 `f-share`（kw `url 微信 飞书 发人`）。
- 复制成功：底部提示「分享链接已复制」；失败：顶部摊一条只读输入框（`.share-bar.out`），聚焦自动全选。
- 对方打开带 `#p=` 的链接：**先不覆盖**当前工程，顶部飘一条「⇢ 收到分享方案 · <方案名> · 打开 / 忽略」；点「打开」才 `replaceDoc` + `fitView`，并把 hash 从地址栏清掉（`history.replaceState`）；点「忽略」同样清 hash，什么都不动。
- 只跑一次的解码在挂载时的 `useEffect` 里，失败只提示「链接里的方案读不出来，可能要对方重发」，不影响正常打开。

### 49.4 实测（CDP）
改名成「分享测试 16S2P」后生成链接：
- 链接总长 **3110** 字符（其中方案片段约 3.1 KB，原 JSON 压缩后约为原文 1/3）；
- headless 里剪贴板被拦，走了兜底路径：顶部输入框 `outLen=3130`，链接头 `…L1.7Zxbj9…`；
- `Page.navigate` 到 `?peer=1#p=…`（换 query 逼一次完整加载，只改 hash 不会重跑脚本）→ 横幅「⇢ 收到分享方案 分享测试 16S2P 打开 忽略」；
- 点「打开」→ 横幅消失、`location.hash` 清空、顶栏工程名变回「分享测试 16S2P」、HUD `12S1P 38.4V 280Ah 10.75kWh` 正常，toast「已打开分享的『分享测试 16S2P』」。

- `vitest` +6 → **107 passed**（base64url 二进制往返 / 压缩后能解回原文且更短 / 前缀两种都认 / 链接拼装与 hash 读取 / 坏数据抛错 / 超长判定）。
- `tsc` / `build` / `verify:step 5/5` 全绿。
- 截图：`docs/shots/ui-v34-share-out.png`、`docs/shots/ui-v34-share-in.png`；场景 `scripts/scenarios/s-share.mjs`。

---

## 50 v3.5 本机电芯库（自定义型号跨工程复用）

### 50.1 为什么
`doc.library` 是跟着工程走的：自己按规格书建好的型号，换一个工程、或者打开同事分享的方案，就一条都不剩，只能重新量尺寸填一遍。而实际工作里常用电芯就那么几款。

### 50.2 做法（`src/io/libStore.ts`）
- 另存一份到 `localStorage` 的 `packforge.lib.v1`，与工程解耦。
- `typeSig(t)` = `形态|型号名|t|w|h`，用来判「同一款」；`mergeLibrary(cur, extra)` 同 id 或同签名跳过，**工程里已有的优先，不会被本机库覆盖**。
- `upsertType` 新的排前面、同款替换不重复；`LIB_MAX = 40` 条封顶，超了丢最旧。
- `sanitize` 把脏数据（缺 id / 型号名 / 尺寸非正数）逐条剔掉，坏 JSON 当空库——本机库坏了不能把应用带崩。
- `rememberType` / `forgetType` 分别对应新建（含编辑保存）与删除；`saveLibrary` 的 `setItem` 包 try/catch，配额满也不影响主流程。
- `Storage` 可注入，单测用内存 Map 跑全链路。

### 50.3 接线
- `TypeDialog` 保存时 `rememberType(type)`（新建和编辑都记）。
- `App` 挂载时、打开 JSON、打开工程库、打开分享链接后，都会 `mergeMyLibrary()`。
- store 新增 `mergeLibrary(types)`，**刻意不进撤销栈、不改底部提示**：这是自动维护，不是用户操作（第一版用了 `commit`，底部一直挂着「合并本机型号库」，还白占一步撤销）。
- `CellPicker` 型号卡片外层改成 `div.lib-cell` 包一层（button 里不能套 button），自定义型号右上角出 `×`：正被某个包用着 → 提示「先换掉再删」；库里只剩一个 → 提示「至少要留一个型号」；删除同时 `forgetType` 清本机记录。

### 50.4 实测（CDP）
清掉本机库后新建「测试电芯 T1」：
- `packforge.lib.v1` 立刻有 1 条，型号条与右下角都变 `测试电芯 T1 280Ah · 72×174×207`，面板「电芯型号」同步；
- `location.reload()` 后型号仍在网格里（共 27 款，最后一条是它），说明是从本机库并回去的；
- 直接点 `×` → toast「这个型号正被某个电池包用着，先换掉再删」，本机库仍是 1 条；
- 换回 LF280K 再点 `×` → toast「已删除型号 测试电芯 T1」，本机库 `n=0`。

- `vitest` +8 → **115 passed**（签名 / 并库不覆盖只补缺 / upsert 去重替换 / 40 条上限 / 按 id 删 / 脏数据过滤 / 记住-读回-忘掉 / 坏 JSON 兜底）。
- `tsc` / `build` / `verify:step 5/5` 全绿。
- 截图：`docs/shots/ui-v35-lib.png`；场景 `scripts/scenarios/s-lib.mjs`。

---

## 51 v3.6 新建工程（空白 / 示例两种起手式）

### 51.1 问题
「新建」原来藏在顶栏 `⋯` 里，而且点了是 `window.confirm` + `loadDemo()`——**它只会把当前编辑重置回那份 12 芯示例**，没有真正的「空白工程」。用户的实际反馈就是「这个项目好像不能新建工程」：既找不到入口，也建不出白纸。

### 51.2 做法
- `defaults.ts` 新增 `createBlankDoc()`：库照旧（全部内置型号），但包里 **0 颗电芯**，`origin` 归零，BMS / 采样线 / 上盖板默认关掉，箱体仍是默认 `340×232×580` + 常用开孔（航插孔、显示屏）——从零开始的人先看到的是一个干净的仓。
- store 新增 `loadBlank()`（与 `loadDemo()` 同一套快照 + 清选中 + `rev+1`），保留 `loadDemo()` 给「示例」用。
- 新组件 `src/ui/NewDocDialog.tsx`：两张起手式卡片（**空白工程**（默认推荐）/ **示例工程**）+ 工程名输入（回车即创建）+ 提示当前工程有多少颗电芯、要不要先去工程库存一份。**不再用 `window.confirm`**：它会挡事件，也装不下「两种起手式」。
- 顶栏 `导入` 左侧新增常驻「新建」按钮（`.tb.new-btn`）；`⋯` 里的「新建项目」改为打开同一个弹窗；命令面板新增 `f-new`（kw `new 清空 重来`）。
- 建好后：清掉工程库关联 `projId`、清 `location.hash`（避免把分享链接的 hash 带到新工程），再构图两次（260ms / 620ms）——新建后包体与箱体尺寸同时变，derive 落到视口有先后。

### 51.3 顺带修掉的两个真问题
1. **构图把箱体裁在画布外**：`Viewport.frameSize()` 只按电芯 bbox 与包体尺寸算范围，箱体比包大时（新建空工程尤其明显：包 0、箱体 340）右边和底边会被切掉。现在把内腔 `enc.w + 2×wall`、`enc.d + 2×wall` 也纳入；同时构图距离系数从 `×1.55 + 90` 调到 `×1.66 + 96`，四周留白更稳。
2. **0 芯时状态条仍写「无干涉」**：改成「空工程 · 拖一颗电芯进来」，与画布中间的空态引导一致。

### 51.4 实测（CDP，1280×720）
| 操作 | 结果 |
| --- | --- |
| 顶栏「新建」 | 弹窗出现，标题「新建工程」，两张卡片「空白工程 ✓推荐 / 示例工程」，工程名默认「未命名项目」，提示「当前工程有 12 颗电芯，新建会替换掉它」 |
| 选空白 + 改名「空白测试」+ 创建 | 工程名 `空白测试`、HUD `0 颗`、画布出现「这个包还没有电芯」引导、包列表计数 0、状态条 `空工程 · 拖一颗电芯进来`、箱体完整在画布内 |
| 再新建 → 示例 | 提示变「当前是空工程，新建不会丢东西」，创建后 `12 颗 / 12S1P 38.4V 280Ah 10.75kWh`、空态消失、箱体与三向标注都在画布内 |
| `⋯ → 新建项目` | 同样打开这个弹窗（不再是 confirm） |

- `vitest` +2 → **117 passed**（空白 0 芯 / 示例 12 芯 / 空白能跑 derive 且 bbox 不出 NaN）。
- `tsc` / `build` / `verify:step 5/5` 全绿；`s-cmd` / `s-projects` / `s-mobile` 回归无变化（`溢出 390`、体检 1 项、工程库列表一致）。
- 截图：`docs/shots/ui-v36-newdoc.png`、`docs/shots/ui-v36-blank.png`；场景 `scripts/scenarios/s-newdoc.mjs`。

---

## 52 v3.7 装配 STEP 导出（自研 faceted 写出）

### 52.1 问题
导出面板此前只有 STL / GLB。车间能拿 STL 看形状、切片，但**客户和正规工程团队要的是 STEP**：能进 SolidWorks / Fusion / CATIA 当参考件、能量尺寸、能装到整包总成里。STL 进 CAD 只是一堆三角面，改不了孔、量不准面。这一条卡住了整条对外协作链——也是这份调研里最硬的缺口。

### 52.2 为什么不用 OpenCascade 写模块
`occt-import-js` 只做读。完整 `opencascade.js` 的写模块要拖 30MB 级 WASM，且要把我们的三角网格重新拟合成 B-rep 曲面（拟合结果与原设计不一定一致）。**我们的几何本来就是网格**，所以写「面片曲面壳」才是诚实的表达：

```
SHELL_BASED_SURFACE_MODEL → OPEN_SHELL → FACE_SURFACE(PLANE) → FACE_OUTER_BOUND → POLY_LOOP → CARTESIAN_POINT
```

每个零件一套 `PRODUCT / PRODUCT_DEFINITION_FORMATION / PRODUCT_DEFINITION / PRODUCT_DEFINITION_SHAPE / SHAPE_REPRESENTATION`，再用 `NEXT_ASSEMBLY_USAGE_OCCURRENCE` + `CONTEXT_DEPENDENT_SHAPE_REPRESENTATION`（含单位 `ITEM_DEFINED_TRANSFORMATION`）挂到根 `ASSY` 下——**在 CAD 里就是一棵带中文零件名的装配树**，而不是一坨网格。

### 52.3 实现要点（`src/io/stepWrite.ts`，纯字符串，零依赖）
- **单位**：文件里声明 `SI_UNIT(.MILLI.,.METRE.)`，几何坐标直接写 mm，与图纸/展开图口径一致（不声明单位的话 CAD 会按 1m 或英寸猜）。
- **体积**：顶点按 0.001mm 量化去重（全局共用一张点表），方向向量按 5 位小数去重；12 芯示例 2352 三角 → 639KB，随三角形线性增长。
- **中文零件名**：STEP 只能放 ASCII，非 ASCII 走 `\X2\XXXX\X0\`（UTF-16 十六进制）转义，代理对也正确；单引号按 `''` 加倍。
- **退化三角**：三点共线 / 重合的三角形法向为零，直接跳过——写进去会让 CAD 报「无法构造平面」。
- **兜底**：`collectParts()` 返回空 → 空串，UI 提示「当前没有可导出的模型」。
- **出车间包**：STEP 也一起打进 `模型/装配.step`；超过 24MB 就跳过并写进 `说明.txt`，避免 ZIP 解压不动。

### 52.4 踩坑：编号游标差一位 → OCCT 报 Unresolved Reference
第一版生成的文件能被读回，但控制台一直有一行 `StepReaderData : Unresolved Reference : Fails Count : 1`。原因是上下文五条实体（`GEOMETRIC_REPRESENTATION_CONTEXT` / 三个单位 / `UNCERTAINTY_MEASURE`）是手动 push 的，游标只 `id += 4`，于是下一条实体与 `#unc` 撞号、覆盖了它，引用它的地方就悬空。
修法：`id += 5`，并把这件事写成两条**结构性单测**——「所有 `#N` 引用都必须指向已定义实体」「实体编号必须连续无撞号」。这类错误 CAD 界面里只表现为「导入后少一块」，很难肉眼发现，必须靠断言锁死。

### 52.5 实测（CDP，1280×720）
| 项 | 结果 |
| --- | --- |
| 导出面板 | 11 项，新增「装配 .step」 |
| 点「装配 .step」 | 下载 `未命名项目.step`，639KB，toast 报 `件数 / 三角数 / MB` |
| OCCT 回读（`scripts/verify-stepwrite.mjs` 同款内核） | `success=true`、80 个 mesh、2352 三角、bbox `340 × 288 × 584`（含箱体与电芯）、零件名如「电池包 A-保护板」「电池包 A-环氧板」都在 |
| 命令面板 | 新增 `f-step`（kw `step cad sw 客户 模型`） |

- `vitest` +5 → **122 passed**（`\X2\` 转义与引号加倍 / 空件与全退化三角返回空串 / 引用全定义 + 编号连续 + 两件两 NAUO / 退化三角跳过 / 索引与非索引一致）。
- 新增回归 `node --experimental-strip-types scripts/verify-stepwrite.mjs`：文件头尾、实体引用、单位、2 个零件、24 三角、bbox `340 × 236 × 580`、OCCT 读回全通过。
- `tsc` / `build` / `verify:step 5/5` 全绿。
- 截图：`docs/shots/ui-v37-step.png`；场景 `scripts/scenarios/s-step.mjs`。

## 53 v3.8 BOM 带价 + 报价单（把 3D 方案变成一张能发客户的 A4）

### 53.1 为什么价格不跟着工程走
工程文件（`.packproj.json` / 分享链接 / 出车间包）是会给出去的东西：发给客户、发给钣金厂、发到群里。**单价一旦写进工程文件，发一次就漏一次成本**。而同一款电芯、同一档钣金的价格又是全公司通用、跨工程复用的，跟着工程走等于每开一个新工程重填一遍。
所以价格单独存在 `localStorage['packforge.price.v1']`（`src/io/priceStore.ts`），上限 200 条，按最近使用倒序；工程文件里一条价格都不写。

### 53.2 价格键：不能拿整行当键
BOM 行的 `spec` 会随几何变化——钣金面积、铜排长度、（预留）包覆件尺寸。拿整行当键，改个箱体尺寸价格就全丢。
`priceKey(row)` 的规则：
- 电芯：`电芯|品牌 型号`（取 spec 前两段，`CATL LF280K 280Ah 3.2V …` → `电芯|CATL LF280K`），同型号不同容量后缀共用一档价；
- 其它：`物料名|单位`（`箱体钣金|套`、`铜排 / 镍片|条`、`环氧板|张`）。

### 53.3 报价算术（`src/io/quote.ts`）
```
材料 = Σ(单价 × 数量)                     ← 单套
损耗 = 材料 × 损耗率%                      （默认 3%，钣金下料留边）
成本 = 材料 + 损耗 + 工时
毛利 = 成本 × 毛利率%                     （默认 25%）
单套报价 = 成本 + 毛利
总价 = 单套报价 × 套数
含税总价 = 总价 × (1 + 税率%)             （税率 0 时单子写「未含税」）
```
**核心原则是不编数字**：没填单价的行 `pending = true`、`amount = 0`，单价列印「待询价」，小计印「—」，顶部黄条写「有 N 行未填单价，合计里按 0 计」。宁可让报价看起来不完整，也不给一个看起来专业的假总价——这类「看起来很合理」的错数字，真要拿去签合同是会出事的。

### 53.4 交互（`src/ui/QuoteDialog.tsx`）
- 入口：导出面板「报价单 .html」、命令面板 `f-quote`（kw `quote 报价 价格 成本 毛利 客户`）。
- 表头一行 8 个参数：公司 / 客户 / 套数 / 工时每套 / 损耗% / 毛利% / 税率% / 有效天，全部存 `packforge.quote.v1`，下次开还在。
- 单价输入**边打边算**：`eff(row)` 优先用正在打的草稿值，失焦/回车才落进价格本（`rememberPrice` 同键覆盖），所以不会因为打了一半的「1」就把价格本写成 1 元。
- 右侧合计实时跟着变（材料 / 损耗 / 工时 / 单套成本 / 单套报价 / 总价），底部提示还剩几行待填。
- 导出：`buildQuote()` 生成自包含 A4 HTML（@page A4、方案参数三列、物料表、右侧合计、备注、报价有效期），浏览器打开 → 打印 → 另存为 PDF 就能发。
- 出车间包也带一张 `报价/报价单.html`（用当前价格本算，缺价照标「待询价」）。

### 53.5 踩坑
- **弹窗被压在下面**：导出面板点条目后原先不自动关，报价单弹窗渲染在它之前，于是用户点到的是「看起来没反应」。修法：`onExport()` 进门先 `setExportOpen(false)` 再分派。
- **白底表格里的浅色字**：`.qt-row` 继承了面板的浅色文字，压在白底表格上几乎看不见。修法：`.quote-tbl` 显式给 `background:#fff; color:#2b333c`，`.qt-inp` 也改白底深字，未填行只降一档灰。

### 53.6 实测
| 项 | 结果 |
| --- | --- |
| 导出面板 | 12 项，新增「报价单 .html」 |
| 空态 | 16 行全「待填」、合计 0.00、底部「16 行待填价」，没有编造金额 |
| 填两行（电芯 100/颗 ×12、钣金 25/套 ×1） | 材料 1,225.00 → 损耗 36.75 → 成本 1,261.75 → 单套报价 1,577.19，边打边变 |
| 导出 | 落盘 `未命名项目-报价单.html`，含报价单号、14 行「待询价」、无 `NaN` |

- `vitest` +6 → **128 passed**（价格键规则 / 价格本清洗与覆盖 / 算术 8 项 / 缺价不计数且明写 / priceSheet 标记）。
- `tsc` / `build` / `verify:step` 全绿；场景 `scripts/scenarios/s-quote.mjs`，截图 `docs/shots/ui-v38-quote.png`。

## 54 v3.9 只读分享页（给客户看的那一版）

### 54.1 为什么不是"再做一个网页"
v3.4 的分享链接已经把整个方案压进 URL（`#p=L1.…`），对方打开就能看，但他是**进到编辑器里**看的：面板能点、电芯能拖、Del 能删——一不小心就把你发的方案改成了别的样子，而且退出后本机草稿也被覆盖。给客户/外协的方案需要的是"能转能看能导出，但改不动"。
所以只读页不是新页面，而是**同一个应用的一个模式**：链接多一个 `&v=1`，打开即进只读。

### 54.2 编码（`src/io/shareLink.ts`）
- `shareHref(current, payload, { view })` → `…#p=<片段>&v=1`；
- `readShare(hash)` → `{ payload, view }`，按 `&` 切分 flags（`readShareHash` 保留给旧调用）；
- 解析仍然纯字符串，不引入路由库：链接是发给微信/飞书的，越长越容易断行，多一个路由前缀都是负担。

### 54.3 只读模式做了什么（`src/ui/App.tsx` + `src/view/Viewport.ts`）
| 层 | 处理 |
| --- | --- |
| 打开方式 | `v=1` → 直接 `replaceDoc` 摆出来（不弹"收到分享方案"确认条），两次 `fitView` 覆盖动画尾巴 |
| 顶栏 | 新建 / 导入 / 保存 / 参考件全部收起，只留「导出」；工程名输入框 `readOnly` |
| 顶部条 | 琥珀色 `只读` 胶囊 + 方案名 + 「存到我的工程」+「×」退出（fixed 在 HUD 行，不占布局） |
| 右侧面板 | 输入/选择/按钮 `pointer-events:none` + 降透明度——看得见参数，改不动 |
| 视口 | `vp.setReadOnly(true)` 收掉拖壁手柄与阵列箭头（`updateGizmo` 短路）＋ App 侧对 `onMove / onArray / onArrayGrid / onBmsDrag / onPanelDrag / onPickPole / onWallDrag / onDeleteBar` 一律 `roRef` 短路 |
| 快捷键 | Delete/Backspace、Ctrl+Z/Y 短路；视图类（F 适配、W/M 切换）保留 |
| 草稿 | **只读时不写 `packforge.doc.v3`**，否则打开别人的方案会把你自己的草稿冲掉 |
| 状态条 | 提示换成「只读查看 · 拖动旋转 · 滚轮缩放 · 右键平移 · 导出照常可用」 |

出口两个：
- **存到我的工程**：`structuredClone(doc)` → 退出只读 → `replaceDoc`，从此是自己的工程，照常编辑；
- **×**：退出只读并回滚到本机草稿（`localStorage` 里那份），什么都没被污染。

### 54.4 实测（CDP）
| 项 | 结果 |
| --- | --- |
| 导出面板「只读链接（给客户看）」 | 复制出的链接 3146 字符，`#p=L1.…&v=1` |
| 打开 | 顶部出现「只读 未命名项目 …」，io 组按钮只剩「导出」 |
| 面板 | `.panel input` 计算样式 `pointer-events: none` |
| 视口横向拖 140px | 文档不变（尺寸仍 `40.7×20.7×60.2`，只多了一条测量提示），拖壁手柄与阵列箭头不出现 |
| 点「存到我的工程」 | 只读条消失，顶栏恢复 4 个按钮，可继续编辑 |

- `vitest` +2 → **130 passed**（`shareHref` 带/不带 `v=1`、`readShare` 六种 hash 形态）。
- `tsc` / `build` 绿；场景 `scripts/scenarios/s-readonly.mjs`，截图 `docs/shots/ui-v39-readonly.png`。

## 55 v4.0 反推布局（给仓算芯 / 给度数算箱）

### 55.1 两个真实场景
- 客户发来一个电池仓：`600 × 460 × 400`，问"能装多少、多少度"；
- 或者反过来："我要 100 度 51.2V，箱子做多大"。
这两种问题在群里一天能问三次，以前只能靠 Excel 试算。v4.0 做成弹窗里的两条通道。

### 55.2 算术（`src/domain/fitPlan.ts`，纯函数零依赖）
节距先算清：`px = 电芯厚 t + 间隙`、`pz = 电芯宽 w + 间隙`、`py = 电芯高 h + 间隙`（层高也留间隙，不然层间隔板没处放）。

```
单方向能放几颗 = floor((可用 + 间隙) / 节距)
占用尺寸     = n × 节距 − 间隙        ← 末颗后面不含间隙
串数 S       = 有电压目标 → round(V / 电芯电压)，否则 = 每层颗数
并数 P       = floor(最多颗数 / S)
实际颗数     = S × P
```
- **按空间算**：从 1 层到塞得下的最多层各给一个方案（层数越多越矮越宽，正好对应"扁仓 / 高仓"两种客户）。
- **按能量算**：`每颗电量 = 容量 × 电压`，`需求颗数向上取整到 S 的整数倍`，再按 1.4 : 1 的长宽比找 `cols × rows`，反出推荐内腔。
- **不给电压就明说**：`guessed = true`，方案卡与合计都写"按每层一串 × 层数并联推的，仅作参考"——不能让人以为这是唯一解。
- **浮点陷阱**：尺寸都是 0.1mm 四舍五入过的，`7 × 176.9` 会算成 `6.9999` 颗，`floor` 直接吃掉一层。`fitCount` 里补 `+1e-6`。这条被"反推出来的内腔一定装得下原方案"的单测抓到（当时 112 芯只剩 96 芯位置）。

### 55.3 交互（`src/ui/FitDialog.tsx`）
- 入口：顶栏「反推」、命令面板 `f-fit`（kw `fit 反推 空间 容量 能装多少 kwh 尺寸`）。
- 两个 tab 一句话说清目的：「有仓，算能装多少」/「要多少电，算箱子多大」。
- 电芯型号与目标电压同一行（弹窗 720 高下要一屏看完，不能让人滚）。
- 方案卡：`层数 · cols×rows`、`S/P · 颗数 · 电压 · 容量 · 电量`、`占用尺寸 · 空间利用率`。
- 合计区三列：电芯总数（含"最多可塞"）/ 串并 / 电压·容量 / 电量 / 阵列占用 / 提示语。
- 「套用到当前包」= `setTypeId`（若换型号）→ `arrangeTo(S, P)`（自动按 bestGrid 重排、按需扩箱）→ `setEnc(内腔)`；全程一个 `commit` 链，`Ctrl+Z` 能整体撤回。

### 55.4 踩坑
- **卡片被压成一行**：`.fit-list` 是 flex 容器，`.fit-card` 默认 `flex-shrink: 1`，两张卡一起被压扁到 82px。修法 `flex: none` + 列表 `flex: 1 1 auto; min-height`。
- **合计被切在弹窗外**：`.modal-box` 默认 `max-height: calc(100vh - 80px)`，反推弹窗内容多，最后一档挤出可视区。修法：`.fit-box` 放宽到 `100vh - 36px`，并把型号与电压合成一行省 40px。

### 55.5 实测（CDP，1280×720）
| 项 | 结果 |
| --- | --- |
| 打开（默认当前箱体 295×207×528） | 1 个方案：1 层 4×3、12S1P、12 芯 38.4V 10.75kWh、利用率 68% |
| 改成 600×460×400 | 两个方案：16 芯 16S1P 14.34kWh（37%）/ 32 芯 16S2P 28.67kWh（75%） |
| 选两层 → 套用 | 文档变 32 芯 16S2P、箱体 593×705×20.7 cm、干涉检查"无干涉"、toast 报方案 |

- `vitest` +5 → **135 passed**（列行层计算 / 无电压标 guessed / 多层升序 / 装不下返回空 / 反推内腔能被原方案装满）。
- `tsc` / `build` 绿；场景 `scripts/scenarios/s-fit.mjs`；截图 `docs/shots/ui-v40-fit.png`、`ui-v40-fit-applied.png`。

## 56. v4.1 产品族：一个平台、多档容量一次生成

**要解决的问题**：储能 PACK 厂商卖的不是单个型号，而是一条产品线——同一电压平台（如 51.2V）下 1P/2P/3P 三档容量。以前要把三档做出来，得建三份工程、各排一遍、各算一遍 BOM，重复劳动最多。

**做法**：不复制粘贴三份，而是"一个平台（固定串数）+ 按并数切档"，每档独立工程存进本机工程库（各自内腔、BOM、报价）。

- `src/domain/templates.ts`：`familySpecs(type, platform, series, parallels, gap) → FamilySpec[]`
  - `name` = `${platform}-${series×volt}V-${p}P`，平台名留空则用 `PACK`
  - `count = series × parallel`，`voltage = series × volt`，`capacityAh = parallel × capAh`，`energyKwh = voltage × capacityAh / 1000`
  - `space` 由 `plansForEnergy(...)[0]` 反推 —— 保证"推荐内腔一定装得下这一档"，不靠拍脑袋
- `src/ui/FamilyDialog.tsx`：型号 + 平台名 + 串数 + 并数 1P~4P 多选 + 预览表（规格/颗数/电压/容量/电量/推荐内腔）
- 每个并数可选，勾几个生成几份；生成流程 `loadBlank → setTypeId → arrangeTo → setEnc → rename → putProject`，`finally` 里 `replaceDoc(before)` 把画布恢复成用户原来那份

**"同一箱体平台"开关（默认开）**：各档内腔都取所有档里的最大值。理由——真实产线里 1P 和 3P 常共用一套钣金箱体，小档多出来的空间用垫块 / 假件填。关掉则每档用自己最紧凑的内腔。表里内腔一列随开关实时变化，用户能直接看出"三档共用 1189×207.2×704.6"。

**同名覆盖**：重复生成同一平台（改了串数再生成）不会攒出 `SET-51.2V-1P 2`、`-1P 3` 这种垃圾条目——命中同名就用原 id 覆盖，toast 里说明"其中 N 份覆盖了同名工程"。只有名字真的没被占用时才走 `uniqueName` 加序号。

**验证**

| 操作 | 结果 |
|---|---|
| 打开产品族（亿纬 LF280K、SET、16 串、勾 1P/2P/3P） | 三行：16 芯 51.2V 280Ah 14.34kWh / 32 芯 560Ah 28.67kWh / 48 芯 840Ah 43.01kWh |
| 同箱体开关开 | 三档内腔统一 1189 × 207.2 × 704.6 mm |
| 生成 3 份 | 工程库写入 `SET-51.2V-1P`(16,16S1P) / `-2P`(32,16S2P) / `-3P`(48,16S3P)，弹窗自动关闭，画布回到原文档 |
| 再生成一次 | 库里仍是 3 条，不新增副本（覆盖生效） |

- `vitest` +3 → **138 passed**（逐档翻倍 / 推荐内腔装得下 / 平台名留空与串数下限）。
- `tsc` / `build` 绿；场景 `scripts/scenarios/s-family.mjs`；截图 `docs/shots/ui-v41-family.png`。

## 57. v4.2 合规检查组：把「会不会出事」单独算一遍

**为什么要单独一组**：体检中心原有四组各管一件事——装配组管装不装得下、结构组管箱体松紧、电气组管热不热、走线组管接没接通。但工位上真正让人返工的是第三类问题：**装得下、也不烫，可就是不合规**——绝缘距离吃掉泡棉压紧量、采样线被盖板磨皮、汇流排截面积选细了。这类判断以前全靠老师傅眼力。

**做法**：`src/domain/safety.ts` 新增 `buildSafety(d, doc) → SafetyItem[]`，接进 `buildInspection`，在「电气」之后、「走线」之前多出一组「安全」。每条都带 `rule` 字段（判据原文），面板里显示成「（判据：…）」，客户问"凭什么是红的"能直接指着说。

七条规则，全部只用文档里已有的数字算，没有可算的就返回空数组（不编造）：

| id | 判什么 | 怎么算 | 阈值 |
|---|---|---|---|
| `saf-wall` | 钣金壁厚 | `enclosure.wall` | ≥1.2 mm 合格 / 1.0~1.2 提醒 / <1.0 报警 |
| `saf-insul` | 电芯到金属壁净距 | 左/右/前/后/顶 取最小（底面落环氧板不判） | ≥3 mm / 1.5~3 / <1.5 |
| `saf-headroom` | 箱盖下净空能不能走采样线 | `clearance.top` | ≥14 mm（采样线抬 12 + 余 2）/ 12~14 / <12 |
| `saf-density` | 汇流排电流密度 | `loadA / (barW × barT)` | 铜 5·8、镍 10·15、镀镍钢/不锈钢 8·12 A·mm⁻² |
| `saf-sample` | 采样线够不够每串一根 | `balance.wires` vs `elec.series` | ≥ 串数 |
| `saf-cable` | 内缆截面够不够（仅开了引线才判） | `loadA / (πd²/4)` | ≤6 A·mm⁻² / 6~10 / >10 |
| `saf-lead` | 总正总负引出点间距 | `stats.leadDist`（XZ 平面距离） | ≥30 mm |

阈值集中在 `SAFETY_LIMITS`，做车规要按 GB 38031 加码时改这一处就够。

**顺手修掉的一个默认值问题**：`defaults.ts` 里 `clearance.top` 原来是 10 mm，而采样线几何上要抬 12 mm —— 也就是说**默认工程自己就违反自己定的规则**，一打开体检就一条红的。改成 14 mm 后默认示例工程（12 芯 12S1P）安全组 7 条全绿。这条是这套规则第一次跑起来就抓出来的，正好说明它不是摆设。

**验证**

| 场景 | 结果 |
|---|---|
| 默认示例工程（顶空 14） | 壁厚 2mm 通过 / 绝缘 22.5mm 通过 / 盖下净空 24.8mm 通过 / 电流密度 1.6 A·mm⁻²（镍）通过 / 采样 12 根覆盖 12 串通过 / 内缆 ⌀12 0.5 A·mm⁻² 通过 / 引出间距 418mm 通过 |
| 一个顶空只剩 11.8 mm 的旧稿 | 「箱盖下净空 11.8 mm 不够走采样线 … 盖板压下来会磨破线皮 → 单体电压乱跳」判为需处理 |

- `vitest` +7 → **145 passed**（壁厚/绝缘/净空/密度/采样/内缆/引出间距各自的阈值边界）。
- `tsc` / `build` 绿；场景 `scripts/scenarios/s-safety.mjs`；截图 `docs/shots/ui-v42-safety.png`。

## 58. v4.3 工件投影开孔：把导入的门板/显示屏直接「按轮廓切」

**视频里缺的那一环**：CELLFORGE 的最后一段是「导入工件 → 贴在箱门前 → 单击工件本体开孔」，门板上的显示屏、空开、充电口的轮廓直接变成钣金上的洞，位置能挪、方向能换。之前我们这边 `Cutout` 早就支持任意多边形（`kind:'poly'`），3D 打孔、描边、2D 预览、展开图、DXF 全链路都通，但**只能手点顶点**——几十个点的工件轮廓手点没意义。差的是两件事：① 工件能平移；② 能按工件在壁面上的投影自动生成那个多边形。

**做法（不新建数据结构，只加一个标记）**

| 层 | 改动 |
|---|---|
| 数据 | `Cutout.src?: 'ref'` —— 标记这个孔是「工件投影生成」的，用来重开时替换而不是越攒越多 |
| 视口 | `refViz.pos` 平移；`setReferencePos/getReferencePos`；`sampleReferenceTriangles()` 取工件世界三角面（取 index 或顺序三角，最多 12 万片，超了按 stride 抽稀） |
| 算法 | `src/domain/silhouette.ts`：三角面 → 面板 uv（`trisToPanelUV`）→ 栅格化（格心重心同号判落入）→ 按 `grow` 膨胀 → 每条占用格逆时针出有向边 → 串成闭环 → 抽稀（保拐点、长边偏离补点）→ `ringToCutout` 出 `{w,h,uv,poly}` |
| 交互 | 对位浮层多了「定位」（X/Y/Z + 归零）和「开孔」（面选择 / 余量 / 贴面 / 按投影开孔 / 清除） |

**三个关键设计决定**

1. **必须三角填充，不能只投顶点**。STEP 立方体只有 8 个角点 12 个三角，只投顶点会得到一个空心环（孔中间留一块），所以按三角 bbox 扫描 + 重心同号判格心落入；退化三角（投影成一条线，薄板)按 bbox 占格，薄的门板也能出轮廓。
2. **「贴面」是一等操作**。工件默认放在箱体底面中心（y=0、XZ 居中），直接开孔等于在壁面最底下切一刀，还伸出箱底。所以给了「贴面」：按所选面把工件投影包围盒对齐到面中心，再沿法向外移到壁面外侧 0.6 mm（避免共面闪烁），并自动切到该面正视图——点两下就得到视频里「门板贴在箱门正中」的姿势。
3. **开完孔自动把工件切线框**。实体半透明件贴在壁外正好挡住刚开的孔，切成线框后能直接看见洞（面板里随时能切回实体）。工件本身也加了描边（`EdgesGeometry`），否则半透明灰面叠在箱壁上几乎分辨不出。

**越界要说实话**：孔比壁面还大时（比如拿 300 的立方体去切 295 宽的箱门）仍然照切，但 toast 会写「已开孔 306×306 mm，但超出壁面 6 mm（工件比这个面大，先缩放或换面）」，用的是已有的 `cutoutOverflow`。

**验证**

| 场景 | 结果 |
|---|---|
| 导入 `samples/door-panel.obj`（120×80×60 门板）→ 面=前面 → 贴面 → 按投影开孔 | 孔 `poly` / 12 顶点 / 126×86 mm / uv≈(1,1) 面中心 / 余量 1 mm；工件位置 `(0, 76, 320.6)`，贴在前壁外侧 |
| 再点一次「按投影开孔」 | 仍只 1 个 `src:'ref'` 孔（替换，不堆叠） |
| 点「清除」 | `src:'ref'` 孔归零，其余手开的孔不受影响 |
| 展开图 / DXF | 多边形孔按真实顶点进 `flat.holes`（DXF 读同一份数据），单测断言 L 形 6 点原样存在 |
| 导入 `samples/cube.stp`（300 立方）开孔 | 仍能切，但 toast 提示超出壁面 5 mm |

- `vitest` +9 → **154 passed**（投影出方孔 / L 形凹角贴合 / 余量外扩 / uv 往返 / 最近面判定 / 孔心 / 清除标记 / 多边形进展开图）。
- `tsc` / `build` / `verify:stepwrite` 绿；场景 `scripts/scenarios/s-refcut.mjs`、`s-refcut2.mjs`；截图 `docs/shots/ui-v43-refcut-front.png`；新增样例 `public/samples/door-panel.obj`。

## 59. v4.4 前门操控件：仪表屏、急停、空开、充电座不再是一块彩色方块

**视频里最"像产品"的一段**：CELLFORGE 那个箱子的前门上有绿色数码仪表屏（`LiFePO4 51.2V 200Ah`）、红色急停、黄黑警示贴、黑色充电座、空开。之前我们这边「元器件」功能是全的（贴面、u/v、尺寸、联动开孔、3D 里拖动都通），但渲染就是一块彩色 Box——颜色区分而已，看不出是屏还是插头。这次补的是**外观**，不是功能。

**做法：几何体 + 程序化贴图拼，不引入任何外部模型**

`src/view/partLook.ts` 的 `buildPartLook(part, ctx)` 返回一个局部坐标 Group（面板外表面 z=0，+z 朝箱外，x=u，y=v，单位 mm），8 种件各有造型：

| kind | 造型 |
|---|---|
| `display` 显示屏 | 银边外框 + 深色 bezel + 发光屏（CanvasTexture：绿色点阵网格、`12S1P`、`280Ah`、大字电压、`PACKFORGE · BMS`）+ 屏下三颗蓝色功能键 |
| `switch` 急停 | 黄色底盘 + 银环 + 红蘑菇头（压扁半球）+ 深红内环 |
| `breaker` 空开 | 白灰外壳 + 面板分缝 + 黑色拨杆（倾斜 12.6°）+ `C63` 铭牌（贴图）+ 两颗螺钉 |
| `charge` 充电座（新） | 黑圆座 + 内盘 + 银环 + 2 大 3 小插针 |
| `connector` 高压接插件 | 金属法兰 + 两个黑色插套 + 四角螺栓 |
| `valve` 泄压阀 | 银盘 + 凸台 + 四孔 + 密封环 |
| `fuse` 熔断器 | 黄色本体 + 两端金属接线柱 |
| `label` 警示贴（新） | 黄黑斜条 + 「高压危险」白底黑字贴片，**默认不联动开孔**（`cut=false`） |

**屏上的字取自真实数据**：`rebuildParts` 把 `der.elec` 的电压 / 容量 / 串并传进 `PartLookCtx`，所以屏上显示的是当前方案的数字，改了电芯型号或串并，屏上跟着变；空方案显示 `—`，不编数字。

**一键摆位**：右面板「元器件」多了一个「前门套件」按钮（`store.addFrontKit()`），按当前前门尺寸分两排摆好——上排急停 / 显示屏 / 空开，下排警示贴 / 充电座；已经有的件跳过，不会重复加。

**性能与清理**：材质按「颜色 + 金属度 + 粗糙度」缓存复用，贴图按内容 key 缓存（同一块屏不会重复建 canvas）；几何体每次重建（`rebuildParts` 会遍历 dispose 掉旧 geometry），材质不 dispose 以免打断共享。零件从单个 Mesh 变成 Group，`pickPart` 改为递归拾取、`userData.partId` 打到每个子 mesh 上，所以 3D 里拖元器件、Esc 取消都照旧。

**验证**

| 场景 | 结果 |
|---|---|
| 默认工程 → 设计页 → 点「前门套件」 | 新增 4 件（默认工程原本已有一件显示屏，跳过），屏上显示 `12S1P / 280Ah / 38.4V`，急停/空开/充电座/警示贴就位，不互相压字 |
| 再点一次 | 提示「前门套件已齐，没有重复加」 |
| 前视图 / 等轴视图 | 见 `docs/shots/ui-v44-front-kit.png`、`ui-v44-front-kit-iso.png` |
| 3D 拖元器件 / Esc 回退（`s-part-drag.mjs`） | 提交位置正常、Esc 回到原位，未因改成 Group 而失效 |
| 联动开孔 | 屏 110×58、空开 88×62 出矩形孔，急停 ⌀40、充电座 ⌀72 出圆孔，警示贴不开孔（`cut=false`） |

- `vitest` **154 passed**（零件几何不上单测，几何链路由 CDP 场景 `scripts/scenarios/s-frontkit.mjs` 覆盖）。
- `tsc` / `build` / `verify:stepwrite` 绿。

## 60. v4.5 工作站：把「一个包从空箱到出图」排成一条主线

对照第二个参考视频（「大单体电芯布局工作台」）补的不是算法，是**顺序**。详细拆解与逐条对照见 `docs/06-第二个参考视频拆解与整合（v4.5）.md`，这里只记实现要点。

- **右侧「工作站」页**（`src/ui/Workstation.tsx`）：七步手风琴——箱体约束 → 选电芯 → 排布与编号 → 走线与保护板 → 包板贴棉合箱 → 出图 → 预设；完成打勾、顶部 `n/7` 进度条、默认展开第一个没做完的。所有控件直调既有 store 动作，没有第二套状态。
- **左上快设卡**（`src/ui/QuickDock.tsx`）：箱体约束 / 整包阵列 / 显示三页签，`≤1180px` 自动隐藏，避免和手机抽屉打架。
- **保护板就近总正总负**（`src/domain/bmsPlace.ts`）：引出点优先取铜排末端，四个立面按「距离 + 板面偏移 + 被箱体夹掉的量」打分取最小；`derive`、`Viewport`、`bmsAutoToLead` 三处共用同一结果。
- **store 新动作**：`arrayXYZ(x,y,z)`、`renumberByCreate()`、`clearBars()`、`bmsAutoToLead()`、`growToGap(gap)`、`addCoverHole(w,h)`。
- **选型浮层**（`src/ui/CellPicker.tsx`）：品牌 / 参数 / 关键词 / 手动尺寸四个入口 chip，mm/cm 双单位，工作站可外部唤起并定位入口。

**验收数据**（`scripts/scenarios/s-v45.mjs`，本地与线上各跑一遍，结果一致）：七步齐全、快设卡三页签、`4×1×3` 阵列 12 芯、按复制顺序重排、走线 13 条 / 1590 mm、保护板→右侧面距引出点 170.0 mm、按间距扩箱内腔 340×232×580 → 311×224×544、上盖开孔 120×80 进 CUT 层。

## 61. v4.6 开孔冲突检查：孔画上去不算完，得在出图前拦一下

参考工具里会出现「取消 30 开孔与开关盒重合」这种提示：孔和孔、孔和元器件安装面撞在一起，切出来就是废件。之前我们只有「孔越出面板边框」一条判定，重叠不管。

**新增 `src/domain/holeCheck.ts`（纯函数，不碰 UI）**

四条判定，全部在**面板局部坐标 (u, v)** 里算，和 `cutLoopAt` / `partCutout` 同一口径，所以结果和 3D、展开图、DXF 天然一致：

| 判定 | 条件 | 级别 |
|---|---|---|
| `hole-hole` | 同面板两个手绘孔的轮廓相交，重叠面积 > 0.8 mm² | 冲突 |
| `hole-part` | 手绘孔与某个元器件的占地矩形相交（元器件自带的联动孔不算） | 冲突 |
| `hole-bend` | 孔到板边距离 < 折弯圆角 `bend.r` + 壁厚 `shell.t` | 告警 |
| `hole-edge` | 孔到板边距离 < `max(2, 2×壁厚)` | 告警 |

**几何怎么算**：轮廓统一取 `cutLoopAt(c)`（矩形 / 圆角矩形 / 圆孔 48 边形 / 任意多边形一套），重叠面积用**格子采样**——在两者 bbox 交集内按 2mm 格子数中心点同时落在两个轮廓内的数量，采样点超过 6 万自动放大格子；边界擦碰（采样为 0）再用「边相交 + 顶点互含」补一次。点内判定用射线法，凹多边形（L 形孔）也准，不会因为 bbox 相交就误报。

**UI 三个落点**

1. **顶部 HUD** 多一格「开孔 N 处冲突」（红/黄），点一下自动切到「设计」页并滚到开孔列表——冲突藏在面板下面时也找得到。
2. **右面板**：「组件开孔」标题右侧直接写冲突数；顶部一条红/黄汇总；每张冲突孔卡片红边 + 具体文案（含重叠面积）+ 「删掉这个孔」；元器件卡片也红边，写明被哪个孔压了多少面积。元器件自带的那张联动孔本身不参与判定，避免把手绘孔和配套孔判成冲突。
3. **3D**：冲突孔的描边和拾取面变红（`rebuildCutHandles` 里按 `byCut` 上色），拖开即恢复蓝色——红色是「现在就算出来会冲突」，不是「这个孔有问题」。

`derive()` 新增 `holes: HoleCheckResult`；冲突级逐条进 `problems`（体检/状态条读它），告警级汇总成一条。

**验证**（`scripts/scenarios/s-holes.mjs`）

| 场景 | 结果 |
|---|---|
| 前面连加两个默认孔（都落板中心 60×40） | HUD「开孔 3 处冲突」；两张卡红边；文案：两孔重叠 2400 mm² + 各自压到「显示屏」1440 mm² |
| 点「删掉这个孔」 | 冲突从 3 处降到 1 处，红卡 2 → 1 |
| 干净工程 + 前门套件 + 板中心开一个孔 | HUD「开孔 2 处冲突」；显示屏卡 + 充电座卡同时红边（1440 mm² / 240 mm²），3D 孔框变红 |

- 单测 `src/domain/__tests__/holeCheck.test.ts`：11 条（点内/面积精度/L 形不误报/跨面板不报/联动孔不算冲突/折弯边距/板边距/越界不重复报）。
- 全量 `vitest` **169 passed**；`tsc` / `build` / `verify:stepwrite` 绿。
- 截图：`docs/shots/ui-v46-hole-conflict.png`、`ui-v46-hole-part.png`。

## 62. v4.7 箱体外观三态 + 360° 看底部

**问题**：有人反馈"3D 看不到底部、不能 360° 转"。查下来相机其实早就放到 `maxPolarAngle = 0.99π`（≈178°，能转到正下方），转不过去不是限制；真正读不出信息的是**透视外壳**——底面壁只有 7% 不透明度、又不写深度，转到底下看到的是内部电芯的横条纹，箱体本身等于消失。

**三态切换**（快设卡「箱体约束」页 / 「显示」页各一个按钮，循环切换）：

| 状态 | 表现 | 用途 |
|---|---|---|
| 透视（默认） | 半透明壳，看得到电芯排布 | 编辑 |
| 实体 | 不透明钣金、写深度、单面渲染、提亮到 0x93a0ae、metalness 0.72 | 看外观：底面、折边、开孔都看得清 |
| 隐藏 | 只留电芯包 | 交出内部结构 |

`Enclosure.shell.solid?: boolean`（可选，旧工程没有 = 透视，导入导出与分享链接都跟着走）。

**实体模式必须同时改的四件事**（少一件就会穿模）：

1. `transparent = false` + `opacity = 1` + `depthWrite = true` + `side = FrontSide`——半透明外壳不写深度，内部电芯会直接穿过壳面画到前面来。
2. **收起编辑把手**：`overlay`（阵列箭头 / 开孔框 / 保护板手柄 / 走线标记）、`selGroup`、`issueGroup`、`guideGroup`、`measureGroup`、拖壁手柄全部隐藏。这些件 `depthTest` 关着，本来就是要浮在最上层方便拖，留着会把外观挡成一团。
3. **收起内腔标注**（`dimGroup`）：`内宽/内高/内深` 三个标签在外观模式下压在钣金上，反而看不清结构。`setDims` / `setWallHandles` 也带了 `!shellSolid` 条件，避免后续用户手动开标注又把它翻出来。
4. **补一盏底部光**（`DirectionalLight 0x8fb8ff @ (160, -900, 420)`）：场景原来只有顶光和侧面补光，纯顶光下钣金底面糊成一片黑，正好是"看不到底部"的观感来源。描边同时从 `0x3a4a5e / 0.55` 换成 `0x26323f / 0.95`——亮钣金上深色描边才看得出折边。

**验证**（`scripts/scenarios/s-shell.mjs`，本地与线上同一份）

| 步骤 | 结果 |
|---|---|
| 快设卡按钮初始文字 | `箱体 · 透视` |
| 切实体 → 点「底」视图 | 底面是完整钣金面（浅灰蓝），无内部条纹；把手与标注全收 |
| 切实体 → 「等轴」 | 真实箱体外观：前面板带显示屏开孔、顶面红黑提手、底边折线清楚 |
| 实体下给底面加一个 60×40 开孔 | 底视图上是透光的洞，能看到内部电芯与铜排 |
| 再点一次 | `箱体 · 隐藏`，只剩电芯包 |
| 相机压到 polar 177.3° | 正常渲染，不翻面、不黑屏 |

- 截图：`docs/shots/ui-v47-solid-bottom.png`、`ui-v47-solid-iso.png`、`ui-v47-solid-bottom-hole.png`。

**顺带核的一件事**：用户提过"外壳哪里开槽可以移动"没实现。实测（`scripts/scenarios/s-cutdrag.mjs`）其实早就能拖——光标悬停孔框变 `move`，按住拖会出现「开孔 2 u -65.7 · v -72.0 mm　取消 Esc / 确定 Enter」条，Enter 落库、Esc 复位。缺的是**可发现性**：面板里没写。所以在「组件开孔」区顶部加了一行 `.cut-hint`：「在 3D 里按住开孔的蓝色框就能拖到别处（Enter 落库 / Esc 复位）」，底部 tip 同步改口径。

## 63. v4.8 仪表盘重做 + 元器件装配间隙（治「一闪一闪」）

**现象**：用户反馈「箱体的组件，特别是仪表盘显示的时候不太稳定，一闪一闪的」。

**根因两处，都是共面（z-fighting）**

1. **旧的仪表盘是三层共面叠起来的**：屏面 `PlaneGeometry` 放在 `z=4.8`，黑色前框盒子前面在 `z=4.9`，三颗蓝色功能键 `disc(2.1, 1.4)` 的中心 `z=4.2` + 半高 0.7 = 顶面 `4.9` —— 键顶面和前框前表面**完全同一个平面**。三者的深度值每帧一致，GPU 按提交顺序随机胜出，画面就成了屏上闪白点、键边闪黑边。相机越靠近，像素越集中，闪得越明显（所以是「贴近看仪表盘才闪」）。

2. **元器件和它自己的孔零间隙**：孔是按元器件尺寸一比一挖的（`PART_SPECS` 的 `110×58` 既给孔也给件），件又按同尺寸造，侧壁和孔壁完全贴合。透视模式下壳体不写深度还看不出来，**一旦切实体外观（v4.7）壳体开始写深度，件侧壁和孔壁每帧抢同一撮像素**，件的边缘就一圈闪。

**改法**

- `src/view/partLook.ts` 里删掉旧的 `screenTex`，新增 `displayFaceTex(ctx, glow)`：用一张 512×270 的 canvas 画完整前脸——银边渐变、内凹黑面板、四角螺丝、点阵屏底（`12S1P / 280Ah / 大字电压 / PACKFORGE·BMS`）、三颗蓝功能键、底行 `LiFePO4 · 12S`。同一函数 `glow=true` 时只画屏内容，当 emissiveMap 用。
- `case 'display'` 的几何只剩两层，且**前后错开**：机身 `box(w×0.97, h×0.93, dBody)` 起于 `z=-1.2-dBody/2`（在壳里），前脸 `box(w, h, 3.2)` 中心 `z=0.4`（范围 −1.2 ~ 2.0，最前面就是这一层贴图面）。前面再没有任何与它共面的几何。
- 电压排版：等宽字体的句点在字格里偏下又占满一格，直接 `fillText('38.4')` 会看成「38 4」。改成整数用 78px 画、小数点单独画一个半径 7.5 的圆点、小数用 78px 接着画、`V` 缩到 30px 并加 7px 间距。`emissiveIntensity` 从 0.85 降到 0.62，近距离不刺眼。
- **装配间隙**：`buildPartLook` 里所有件统一 `w = size[0] - 0.8`、`h = size[1] - 0.8`（单边 0.4mm）。肉眼几乎看不出（110mm 的屏收 0.8mm），但两层深度彻底分开。顺带也是真实工程需要的：孔不比件大一点，件根本装不进去。

- **近景自动让开编辑辅助层**：屏面上方一直浮着的「浅黄小方块 + 青色小圆点」查到最后不是几何问题，是**阵列四角的角点手柄**（`cornerHandles`，`0xf5c04a`）和**手动走线/极柱标记**（`wireMark`，`0x2ff0b5`）——它们全部 `depthTest: false` + `renderOrder 950~999`，一律画在所有东西最上层。全景下它们压在箱体边缘没问题，可一旦相机贴近看仪表盘，投影就正好落到屏上。现在 `Viewport.updateDimFade()` 每帧算一次「相机到观察目标」的距离，进到 340mm 以内就把这批辅助层（阵列箭头、角点、走线标记、保护板手柄、拖壁手柄）和内腔标注一起收掉，拉远自动回来；**开孔框不收**——贴近看多半就是在调孔位。定位过程：`/tmp/probe-ab2.mjs` 把 `overlay` 场景整体关掉后黄块青点同时消失，再逐类缩小到 `cornerHandles` 与 `wireMark` 两组。

**验证**（`scripts/scenarios/s-screen.mjs`，本地与线上同一份）

| 检查 | 结果 |
|---|---|
| 近景正对连拍三帧 | md5 完全一致，屏面稳定 |
| 近景读数 | `12S1P / 280Ah / 38.4V / PACKFORGE·BMS / LiFePO4·12S` 全清晰，小数点不再断开 |
| 斜 30° 近景 | 仪表盘有厚度、银框有棱、贴图面与机身分得开 |
| 实体模式近景 | 银边与孔之间有一圈暗缝（装配间隙），边缘不再闪 |
| 近景 ≤340mm | 内腔标注与编辑辅助层自动让开，屏面全干净；全景拉回来自动恢复 |
| 改电芯 | 屏上的串并/容量/电压跟着变（取当前方案真实值），空方案显示「—」 |

- 截图：`docs/shots/ui-v48-display-front.png`、`ui-v48-display-tilt.png`、`ui-v48-display-solid.png`。

## 64. v4.9 控制台重排：先把「点得到」修好，再谈手感

**起点**：功能越加越多（15+ 个顶栏按钮、6 格 HUD、参数区几十行），用户反馈「功能多、参数多，要一个非常爽的体验」。但先做了一次实测审计，发现**最痛的不是好不好看，是点不到**。

**实测审计**（`/tmp/ui-measure.mjs`，1280×720 视口）

| 检查 | 改前 | 改后 |
|---|---|---|
| 顶栏末组右边界 | 1734（视口 1280） | 1268 |
| 「导出」是否可见 | **否**，被 `overflow:hidden` 裁掉 | 是，永远贴最右 |
| 顶栏按钮数 | 15 个等权重 | 4 组语义（项目 / 视图 / 编辑 / 提交）+ 尾部动作组 |
| 命令面板入口 | 无（只有 ⌘K 知道的人才会用） | `.cmd-btn`「⌕ 命令 ⌘K」常驻 |

1280 是主流笔记本宽度，「保存 / 导出」在这个宽度下整组被裁——这是硬伤，先修它。

**改法**

- **顶栏重构**（`src/ui/App.tsx`）：`新建 / 导入` 收进 `⋯`（菜单里本来就有），io-group 只留「保存」；`箱体 / 标注 / 接线 / 测量` 四个文字按钮改单字 `箱 / 注 / 线 / 测`（带 `title` 与 `aria-label`，不做哑谜）；独立的「参考件」按钮删掉，已加载时才出现 chip；`.tb-group.tail-group` 把 `⋯` 与主色「导出」钉在最右，任何宽度都不参与降级。
- **响应式降级链**（`src/styles.css`）：1440 收参考件细节 → 1330 隐参考件名（避免 `door-pa…` 这种半截字）→ 1300 隐工程元信息、收标题与分段按钮 → 1240 隐命令文字 → 1160 隐编辑模式组与参考件 chip → 1040 隐「工作站」。原则是**宁可少显示，不许挤压或切掉尾部动作**。
- **快捷键**：`⌘/Ctrl+S` 保存、`⌘/Ctrl+E` 打开导出（`onSaveRef` 承接，避免污染 effect 依赖数组）。
- **参数拖标签调值**（`src/ui/fields.tsx`）：按住参数名左右拖 = 微调数值，Shift 拖 = 1/10 步长，位移 <3px 不触发（点一下改字的老习惯不变）。这是 Blender / Figma / After Effects 的通用心智，专业工具里「只能一个字一个字敲」最劝退。
- **一次拖拽 = 一次撤销**（`src/doc/store.ts`）：`commit` 原本每次调用都 `clone` 整个 doc 压一条历史，拖动 40px 会产生几十条记录，`past` 上限 60 会被瞬间冲掉。新增 `beginScrub()` / `endScrub()`：拖动期间 `commit` 只改 doc、不压历史，松手时把**拖前快照**压一条（并比对 JSON，没变就不记）。实测拖动 40 → 10 只产生 1 条历史，撤销一次即回到 40。
- **HUD 状态点**：干涉 / 开孔格加 6px 圆点（绿 ok / 红 bad / 黄 warn）+ 外发光，空值仍是「—」。原来只靠数字颜色区分，扫一眼看不出「通过」。
- **右栏分区头吸顶**：`.sec-head` 改 `sticky` + 渐变底 + backdrop blur，滚到哪都知道自己在看哪一段。
- **手感层**：所有按钮 `:active` 统一 0.5px 下沉、`transform` 过渡、`:focus-visible` 双环；`.sec-body` 0.12s 入场。
- **空状态**（`.cv-empty`）补第三个入口「示例工程」——0 芯时原来只有「生成 4×3 / 导入 STEP」，不知道示例长什么样的人没有台阶。
- **串并输入行**：改成 `串并 [12] S × [1] P [重排]` 单行（数值框去 spinner、`appearance:textfield`），按钮文案从「排 12 芯」收成「重排」+ `title` 说明，1280 下不再被滚动条切掉半截；数值型输入统一右对齐（读数对比更顺眼）。`.scroll` 加 `padding-right: 9px` + `scrollbar-gutter: stable`，从根上避免内容压在滚动条底下。

**验证**

| 检查 | 结果 |
|---|---|
| `tsc --noEmit` | 通过 |
| `vitest run` | 169 passed（3 文件） |
| `npm run build` | 通过，`index-BdFazis1.js` |
| `verify-stepwrite.mjs` | 14 断言 / STEP 8.1 KB / 24 三角 |
| 1280 视口顶栏 | 5 个 `.tb-group` 全部 `cut:false`，末组右边界 1268 |
| 拖标签调值 | 40 → 10（拖 30px），`body.scrubbing` 生效 |
| 拖拽历史合并 | `past` 只 +1；`undo()` 回到 40，输入框同步回 40 |
| 串并行 | 按钮 `scrollWidth == clientWidth`，右侧不再压滚动条 |

- 截图：`docs/shots/ui-v49-param.png`（参数页）、`ui-v49-ws.png`（工作站）、`ui-v49-cmd.png`（命令面板）。

## 65. v4.9.1 叠加层终于能关了：编辑辅助 / 开孔框两个开关

**现象**：用户截图问「3D 视图里这个东西是什么？好像关不掉了」。那些东西是**叠加层的编辑辅助**——阵列箭头（绿/青/红）、阵列四角的黄色小方块、保护板边上的小青块拖动手柄、以及壳体上的**开孔定位框**（圆孔一个蓝圈、方孔一个蓝框，`depthTest:false` 所以永远浮在最前面）。

**根因**：`overlay` 只在「实体外观」模式下整体收起，透视外观下**没有任何开关**——`ViewState` 里只有 `clip / explode / showNumbers / showBars`，没有一项管这些框和手柄。想截一张干净图只能切实体外观，而实体外观又会把内部全遮住。

**改法**

- `ViewState` 新增两项（都可选，老工程缺省 = 显示，不做迁移）：`showAids`（编辑辅助总开关）、`showCuts`（只关孔框）。
- `Viewport`：`setShowAids(on)` 控制 `overlay.visible`（箭头 / 角点 / 拖壁手柄 / 保护板手柄 / 走线标记 / 孔框一起）；`setShowCutFrames(on)` 真正清掉并跳过重建 `cutHandles`（不是只隐藏，省得留在场景里继续被拾取）；`rebuildCutHandles()` 抽出 `clearCutHandles()` 复用。
- 入口三处：**显示页**两个开关（就地说明「蓝框/红框只是孔的定位框，关掉不影响真实开孔」）、**命令面板**两条动作、快捷键 **H** 一键收放编辑辅助。
- 实体外观仍然强制收起全部辅助层（`overlay.visible = !solid && this.showAids`），两个条件都要满足。

**验证**（`/tmp/aids-check.mjs`，CDP）

| 检查 | 结果 |
|---|---|
| 默认 | `overlay.visible=true`、孔框 1 个、保护板手柄 1 个、角点 4 个 |
| 关「编辑辅助」 | `overlay.visible=false`，画布只剩模型 |
| 只关「开孔框」 | `overlay.visible=true` 但 `cutHandles.children.length=0` |
| 再开回来 | 孔框重建为 1 |
| 显示页 | 两个开关就位（编辑辅助 / 开孔框） |
| `vitest` / `build` | 169 passed / `index-BD141eBp.js` |

## 66. v4.9.2 两个「死开关」：右栏的箱体线框 / 尺寸标注终于连上视口了

**现象**：用户在「显示」页把「编辑辅助」「开孔框」都关掉，3D 里仍留着编辑辅助类的东西；截图里「尺寸标注」开关是灰的，但画布上「内宽 W / 内高 H / 内深 D」三个金色牌还在。

**根因**：右栏的两个开关是**死开关**——`onToggleDims` 只做了 `setDims(v => !v)`，`onToggleBox` 只做了 `setWallBox(...)`，两者都没有调用视口：

```ts
// 改前：面板自己翻转状态，3D 完全不知道
onToggleDims={() => setDims((v) => !v)}
onToggleBox={() => setWallBox((v) => !v)}
```

顶栏「箱 / 注」两个按钮走的是另一条路（直接 `vp.setDims(v)` / `vp.setWallHandles(v)`），所以**同一件事有两个入口，只有一个真的生效**，而且点过面板开关之后，顶栏按钮的高亮与画布状态就对不上了。

**改法**

- 把「状态 → 视口」收敛成一个来源：新增两个 effect，`dims` / `wallBox` 一变就同步 `vpRef.current.setDims()` / `setWallHandles()`；顶栏按钮与右栏开关都只改状态，谁也不会再分叉。
- 顺带修 `applyEditAids()`：它每帧重设 `wallHandles.visible` 时没看 `showAids`，导致关掉「编辑辅助」后拖壁手柄下一帧又回来。现在条件是 `on && showAids && showWalls && !solid`。

**验证**（`/tmp/fix-check.mjs`，全程点真实开关，不直接改 store）

| 检查 | 结果 |
|---|---|
| 点「尺寸标注」 | `dimGroup.visible` true → false，画布三块金标消失 |
| 点「编辑辅助」 | `overlay.visible=false`、`wallHandles.visible=false` |
| 点「开孔框」 | `cutHandles.children.length` 1 → 0 |
| 三样全关 + 正交前视 | 画布只剩箱体与电芯，无任何浮层 |
| `vitest` / `build` | 169 passed / `index-D9wfBPy-.js` |

> 备注：用户截图里那圈**红色方框**不是软件画的——它的圆角与截图工具（PixPin）的标注框一致，是本机标注，不在渲染里。

## 67. v4.9.3 刷新就复活：视图开关没被存档，首屏也没回读

本地用 CDP 在 `127.0.0.1:5178` 上做完整回归时，发现 v4.9.1 的开关还有两个尾巴——**用户「明明关了、下次打开又是亮的」多半就来自这里**。

**现象回放**（干净 localStorage 起跑）

```
关编辑辅助 store.showAids=false  vp.showAids=false  ✔
关开孔框   store.showCuts=false  vp.showCutFrames=false ✔
刷新       store.showAids=true   vp.showAids=true   ✘ 又亮回来了
```

**两个根因**

1. **存档漏了 view**。自动保存 effect 的依赖是 `[doc, readOnly]`，而 `setView()` 是**原地改 `doc.view` 再 `rev+1`**，`doc` 引用不变 → effect 不重跑 → 600ms 防抖存盘从没被排上。于是 `showAids/showCuts/showNumbers` 这些开关状态根本没落盘，刷新读回的是旧档（默认全开）。
2. **首屏/恢复不读回**。`new Viewport()` 内部默认辅助全开；初始化与「恢复上次编辑」两处只 `setDoc / setExplode`，没有把 `doc.view.showAids/showCuts` 同步给视口。所以即使存档正确，刷新后仍是「面板开关灰着、画布亮着」——同一句抱怨的另一种形态。

**改法**

- 自动保存依赖加 `docRev`：视图开关一动也会落盘。
- 初始化与恢复两处，`setDoc` 之后紧跟 `syncViewFlags(doc)`（`setShowCutFrames` + `setShowAids`），让首屏与存档对齐。

**本地回归（dev 5178，真实点击，逐步取证）**

| 步骤 | store(aids,cuts) | 视口 flag | 面板开关 |
|---|---|---|---|
| 初始 | (T,T) | T / 1 | ON / ON |
| 关编辑辅助 | (F,T) | F / 1 | off / ON |
| 关开孔框 | (F,F) | F / 0 | off / off |
| **刷新** | (F,F) | F / 0 | off / off |
| 再全开 | (T,T) | T / 1 | ON / ON |
| **刷新** | (T,T) | T / 1 | ON / ON |

另测：改壁厚 → 撤销 → 剖切 → 沉浸上下，四项状态全程不漂移；顶栏「箱 / 注」与右栏开关双向一致（`box` 开时绿水手柄才出现）。`vitest` 169 passed，构建 `index-CHva1gab.js`。

> 说明：`箱体线框 / 尺寸标注` 是**当前会话的显示偏好**，不进工程档；刷新后回到默认（线框关、标注开）。需要每次打开都记住的话，下一步可以把它们也搬进 `doc.view`。

## 68. v4.9.4 显示偏好整体进工程档：刷新后开关与画布完全一致

v4.9.3 之后线上复测发现还剩一项会回弹：`编辑辅助`、`开孔框` 关掉刷新后保持，但**「尺寸标注」刷新又亮回来**（它当时还是 `useState` 的会话偏好），画布上三个金标重新出现——用户看到的仍是「我明明关了」。

**改法**：把 `箱体线框` / `尺寸标注` 也搬进 `doc.view`（`showDims?: boolean` / `wallBox?: boolean`，缺省 `true` / `false`），App 里删掉两个 `useState`，四类显示开关全部走 `setView()` → 随工程自动存档；`fromProject()` 对旧档补默认值，不迁移不报错。

**本地回归**（dev，真实点击，四项全关后刷新）

| 项 | 关闭后 | 刷新后 |
|---|---|---|
| 箱体线框 | ON（本次点开） | ON |
| 尺寸标注 | off | off |
| 编辑辅助 | off | off |
| 开孔框 | off | off |
| 视口 dims / walls / aids / cuts | F / — / F / 0 | F / — / F / 0 |

`view` 存档值与面板、画布三方一致。另在显示页补了一句提示：「箱体线框」的绿色拖拽手柄属于编辑辅助，编辑辅助关闭时只会亮外框（避免「点了线框没手柄」的误判）。`vitest` 169 passed，构建 `index-C5hUBwZ7.js`。

## 69. v4.9.5 「质感外壳」找不到 + 老工程白屏

用户看着归档截图问：这个有质感的外壳怎么看不到了？

**结论：那是「箱体外观 · 实体」**（不透明钣金，`enclosure.shell.solid = true`），默认是「透视」——半透明壳、能看到里面电芯。原来只有**左上快设卡 → 显示 → 透视/实体/隐藏** 一个入口，藏得深，翻不到就以为功能没了。

顺手在内置浏览器（干净 profile、但带着半年前的旧工程存档）里重现了**白屏**：`TypeError: Cannot read properties of undefined (reading 'enabled')`。两个独立原因：

1. **老存档缺后加字段**。`fromProject()` 对 `version === 2 && packs[]` 的文档是直接 `as Doc` 强转，完全跳过迁移；早期 v2 的包没有 `balance`、`cover.vent`、`route`、`bms.insulator/standoff`，外壳没有 `shell.solid`。渲染时读到 `undefined.enabled` 就整个 root 崩掉。修法：新增 `deepFillPack()` 按电芯型号补齐这些字段（**不动任何 id**，否则会打断 `manualEdges` 的引用），并在 `fromProject()` 里对每个包套一遍；`shell.solid` 缺省补 `false`。
2. **入口太深**。显示页「视口」第一行新增 `箱体外观 [透视 | 实体 | 隐藏]` 三态，和快设卡同一个数据源（`st.commit` / `st.setEnc`），一眼可点。

**验证**

| 检查 | 结果 |
|---|---|
| 缺字段旧档（删掉 balance/divider/cable/route/cover.vent/bms.*）注入 localStorage 后刷新 | `root` 7866 字符、canvas 正常、不白屏 |
| 显示页点「实体」 | `shell.solid = true`，画布变成不透明钣金外壳 |
| 点「透视」 | 回到半透明，能看到内部排布 |
| 按钮高亮 | 当前态为 primary，另两个 ghost |
| `vitest` / 构建 | 169 passed / `index-C3pOBnT7.js` |

## 70. v4.9.6 STEP 导入体验：慢在哪、名字被截、⋯ 被挤没

用户把三个真实 STEP 丢进项目根试用，反馈两条：**「导入有点慢，不知道是文件太大还是解析太慢」**、**「右上角显示名字不完整，那个下拉的『新建』也没有了」**。

### 70.1 先把「慢」量化，再决定怎么救

用 node + `occt-import-js` 直接跑这三个文件（`locateFile` 指 wasm），三个精度档位各测一遍：

| 文件 | 体积 | 网格 | 首次解析 | 粗网格（linearDeflection 1.5） |
|---|---|---|---|---|
| 钜恒超容32S模组套料.step | 11.4 MB | 50 meshes / 62k tris | 32.4s | — |
| 3并12串超容包装配体.STEP | 20.1 MB | 137 meshes / 135k tris | 79.1s | — |
| 7250（50a圆柱）-1.STEP | 45.9 MB | 327 meshes / 184k tris | 145.8s | 130.4s |

**结论：时间主要花在读 STEP 文本（字符串解析）和建 B-rep 上，网格精度只影响 15–20%。** 光靠「拉粗网格」救不了，只能四条一起上：

1. **自适应精度**：按体积分档（>40MB 2/1.1；>18MB 1.2/0.8；>6MB 0.6/0.55；否则 0.35/0.45）——省那 15%。
2. **内容哈希缓存**（真正的大头）：`SHA-256(前 12 字节)` 做 key，解析结果（position/index）烘进 IndexedDB `meshCache`；**同一个文件第二次导入 1 秒开**，刷新后重导也一样。库里最多留 4 份，按 `savedAt` 淘汰（46MB 的三角网也是 10MB 级，不设上限会一直长）。
3. **进度可见 + 预计时间**：busy 条改成 `正在解析 文件名（45.9 MB）· 已 86s · 预计 2–3 分钟`，按体积给区间，不再让人盯着转圈猜。
4. **可取消**：WASM 里没有中断点，取消就是 `worker.terminate()`（`cancelStepParse()`）。这里踩了一个坑——取消时只清 `busy` 不够，`onRefFile` 里每秒那个 `setInterval` 还在把文案写回来，看着像「取消没反应」；要把它存进 `refImportStop` ref 一起清掉。

### 70.2 名字截断 / ⋯ 被挤没：不是两个 bug，是一个

`.ref-chip` 是 `flex: 0 0 auto; max-width: 236px`——**不可收缩**，再加上内联的缩放输入框、`×`、`对位`、`移除` 四件套，1280 宽下顶栏总宽溢出 `.top { overflow: hidden }`，把最右边的 `⋯`（里面才是「新建项目」）和 `导出` 整个裁掉了。用户看到的是「新建没了」，实际是「被挤出去了」。

改法不是继续在顶栏里抠像素，而是**把参考件从顶栏挪到画布**：

- 顶栏彻底还清（`⋯` 和 `导出` 稳定在右侧，1280 实测 `⋯` x=1187、`导出` right=1268）；
- 画布左上新增 `参考件` 浮层（HUD 下方 `top: 104px`）：`参考件 | 文件名 | 对位 | ✕`，名字 `max-width 210px` + 省略号，完整名字和尺寸放在 `title`；
- 原来挤在胶囊里的**缩放搬进「对位」弹层第一行**（缩放 × / 显示模式 / 旋转 / 按箱体尺寸对齐），胶囊只留一个入口；
- 显示名去掉扩展名（`.step` 不占地方），对位弹层仍是 `position: fixed` 右上，不受浮层位置影响。

### 70.3 实测（dev，CDP + `DOM.setFileInputFiles` 真文件）

| 项 | 结果 |
|---|---|
| 11.4 MB 冷导入 | 28s（busy 条显示 MB + 已用秒 + 预计） |
| 11.4 MB 二次导入 | **1s**（缓存命中） |
| 45.9 MB 冷导入 | 88s，327 meshes 正常渲染 |
| 46MB 导入中点「取消」 | busy 立刻消失、无残留参考件、无报错 |
| 1280 宽顶栏 | `⋯` / `导出` 都在可视区（`expRight 1268 < 1280`） |
| 浮层文案 | `参考件 钜恒超容32S模组套料 对位 ✕`，名字完整（109px / 需要 111px） |
| 刷新后 | 浮层照旧在（`ref` store 回读 + GLB 缓存） |
| `vitest` / 构建 | 169 passed / `index-CDF9iu3M.js` |

### 70.4 线上复测暴露的一件事：解析期每秒两次全树重渲染

线上第一次复测出现「busy 文案卡在 已 119s 不动」——不是主线程死了，而是解析期 `parseStep` 里那个 500ms 的定时器**无条件**回调 `onStage`，每次都把状态栏 `hint` 写一遍，带着整个 App（含 3D 视口、右栏）每秒重渲染两遍，和 WASM 线程抢 CPU。本机同时挂着十几个调试用无头浏览器时，这个开销被放大成 84s / 200s 的离谱数字（同一文件干净环境 24–28s）。

改成「阶段字符串变了才回调」，重建后线上复测：11.4MB 冷导入 24s、二次导入 2s，浮层正常。

### 70.5 线上终验（`index-uqlE-0Dr.js`，干净 profile、1280 宽）

| 文件 | 冷导入 | 二次导入 | 结果 |
|---|---|---|---|
| 钜恒超容32S模组套料.step（11.4 MB） | **13s** | **2s** | 浮层 `参考件 钜恒超容32S模组套料 对位 ✕` |
| 7250（50a圆柱）-1.STEP（45.9 MB） | **56s** | **2s** | 浮层 `参考件 7250（50a圆柱）-1.STEP 对位 ✕`（名字 138px / 上限 210px，不截断） |

顶栏：`⋯` x=1187、`导出` right=1268（视口 1280），菜单展开 `新建项目 / 导入参考件 / 导出…` 全在屏内（`right 1268`）。

截图：`docs/shots/v496-refpill-1280.png`（改造前，名字被吃掉）、`v496-46mb-loaded.png`、`v497-busy.png`、`v497-loaded.png`、`v497-menu.png`、`v497-46mb-live.png`。

## 71. v4.9.8 空包引导卡能关了

用户导入 STEP 之后截了张图问：「这个弹窗好像关不掉，是不是必须得生成电芯？」——那是 `.cv-empty` 空包引导卡（`这个包还没有电芯` + 生成 4×3 / 导入 STEP / 示例工程），条件是 `cellCount === 0 && !importOpen`，正卡在画布中央，把刚导入的参考件挡了一半，而且**没有关闭按钮**。

**意图是对的，形态不对**：它不是「必须做」的流程节点，而是「不知道下一步干啥」时的提示。所以：

- 卡片右上角加 `✕`，关掉就不再自己弹回来（`emptyCardOpen` 状态，只在用户主动重开时恢复）；
- 关掉后底部状态栏出现 `＋ 快速开始`（`空工程` 旁边），随时可以调回来，不至于「永久失踪」；
- `生成 4 × 3` 等三个动作不变，用户想手动拖电芯就直接拖——左下角型号条一直在。

**验证**（dev，CDP 真实点击）

| 步骤 | 结果 |
|---|---|
| 新建空白工程 | 卡片出现，带 `✕` |
| 点 `✕` | 卡片消失，状态栏出现 `＋ 快速开始` |
| 等 2.5s（多次重渲染） | 仍然不回来 |
| 点 `＋ 快速开始` | 卡片重新出现 |
| 卡片内点「生成 4 × 3」 | 12 颗电芯落地，卡片自动消失 |
| `vitest` / 构建 | 169 passed / `index-DVESEZmF.js` |

## 72. v4.9.9 看底部时整片底板狂闪：共面三个面在打架

用户截了张斜看电池包底部的图问：「我翻转到底部的时候，底部在狂闪，这是为什么呢？」图上是灰色底板上密布深蓝横条纹，条纹位置随视角移动。

**根因（用 `window.__pf` dump 场景确认）**：底部附近有四个面**处在同一个 y=0 平面上**——

| 物件 | y 范围 | 材质 |
|---|---|---|
| `电芯-LF280K` | 0 … 204.2 | 不透明深蓝 `#16397f` |
| `环氧板` | 0 … 2（`BoxGeometry` 平移到 `t/2`） | `transparent` 0.5、金色、`depthWrite` 默认 **true** |
| `泡棉包覆` | 0 … 211.2 | 不透明浅灰 |
| `箱体外壳` | -2 … 234 | 0.09 透明、已 `depthWrite:false` |

电芯是"落在环氧板上"的，板底面和电芯底面、泡棉底面天生共面。共面时深度值相同，谁能画到前面取决于渲染顺序和浮点误差，而这个顺序每帧都在变 → 蓝色电芯底和金色板交替出现，看起来就是整片底板在闪。

**试过但不采用**：把板整体下移到 `-t … 0`。条纹确实消失，但板掉到壳体地板（y=0 内表面）以下、板底又和外壳底 `-2` 重合，物理关系错了，已回退。

**最终做法（只改渲染，不动几何，不影响导出和 BOM）**：

1. `epoxy` 材质加 `depthWrite:false` + `polygonOffset:true` + `polygonOffsetFactor:-1` + `polygonOffsetUnits:-1`——不写深度、并把深度往镜头方向偏一点，让板稳定压在共面处前面，谁后画都不会翻盘；
2. 顺手把相机 `PerspectiveCamera(38, w/h, 0.5, 30000)` 收到 `2 / 20000`：深度精度直接翻 4 倍，`near: 0.5` 对一台尺寸几百毫米的机器来说太激进。

**验证**（dev 5178，CDP 设机位、同机位连拍 4 张比字节）

| 机位 | 4 张静帧字节数 | 结论 |
|---|---|---|
| 正底视图（顶栏「底」） | 修复前满屏深蓝条纹 → 修复后干净金框灰底板 | 条纹消失 |
| 斜看底部 `(180,-520,320)` | 341684 × 4，完全一致 | 无逐帧翻转 |
| 斜看底部 `(260,-420,620)` | 366040 × 4，完全一致 | 无逐帧翻转 |
| 近看底部 `(40,-560,180)` | 284620 × 4，完全一致 | 无逐帧翻转 |

静帧字节完全相同是"画面没有逐帧变化"的硬证据——修复前同样机位连拍会得到不同的字节数。

`tsc` 通过 / `vitest` 169 passed / 构建 `index-*.js` 见提交记录。

**线上复验**（`index-D9ktRTH0.js`，CI success `512aade`）：点顶栏「底」后同机位连拍 4 张，字节数 `206716 × 4` 完全一致，画面为干净的金框灰底板（`docs/shots/v499-live-bottom.png`），无条纹。

## 73. v5.0 3D 质感升级：棚灯环境 + 电芯印刷 + 金属重新调参

用户拿 voltsmith.app 的 3D 截图来对比，希望把那套"产品渲染"的质感搬进来。看下来差距不在建模精度，而在**光照与材质**：

| 问题 | 以前 | 现在 |
|---|---|---|
| 环境反射 | `RoomEnvironment`（均匀白房间）强度 0.55，反射一片平 | 自研黑屋 + 三块灯板烘 PMREM，强度 0.82 |
| 电芯皮 | `metalness 0.35 / roughness 0.38`，塑料感、蓝色发灰 | `MeshPhysicalMaterial`：metalness 0.08 + clearcoat 0.62，读作"热缩膜" |
| 电芯表面 | 纯色 | Canvas 印刷：型号 / 容量电压 / 品牌 / 条码，按型号缓存 |
| 编号 | 深色数字直接浮在浅色顶盖上（像脏点） | 深蓝圆底 + 细白圈 + 白字的"贴纸"，并且修了着色器只取 alpha 把白字画黑的问题 |
| 顶盖 | 死白一片 | 拉丝铝：程序生成细纹贴图 + metalness 0.78 |
| 铜排 / 极柱 / 线缆 | 统一 `MeshStandardMaterial`，镜面感不足 | 铜 0.92/0.26、镀镍 1.0/0.17、硅胶线加 clearcoat |
| 落地 | 模型像悬在网格上 | 径向渐变软阴影压在脚下 |
| 背景 | `#0a1018` 近黑 | `#0d131b`，暗部不再死黑，阴影才有对比 |

**实现要点**

1. `src/view/studioEnv.ts`：黑屋 `BackSide` 箱 + 主柔光箱(右上前 `[2.35,2.45,2.7]`)、暖补光(左后 `[1.15,0.95,0.78]`)、顶部窄条、后方冷蓝轮廓灯，`PMREMGenerator.fromScene(scene, 0.02)` 烘成环境贴图；颜色分量可以大于 1，PMREM 的浮点目标能保住 HDR 亮度。
2. `src/geo/cellWrap.ts`：1024×512 画布，圆柱按轴向排字（`rotate(-90°)`）、方壳横排；`cellBodyMaterials(type, mats)` 按几何分组只给"大的那一对面"贴印刷——圆柱 `[侧面, 顶, 底]`，方盒 `[px,nx,py,ny,pz,nz]`。
3. `src/geo/materials.ts`：全部换成 `MeshPhysicalMaterial`（除泡棉/云母/环氧这类真哑光件），顶盖加程序生成的拉丝贴图。
4. `src/geo/cellMesh.ts`：编号图集改成"圆底 + 白字"，并把编号着色器从「只取 alpha 涂深蓝」改成「取贴图 RGB」——旧写法会把新图集的白字一起涂黑。
5. `src/view/Viewport.ts`：曝光 0.92→0.88、主光 1.7→1.32 并前移、半球光 0.3→0.18（原来三个光源叠着，白色件全糊）、接地软阴影跟箱体尺寸同步。

**授权说明**：参考站点 LICENSE 明确禁止复制/再利用其代码，所以这次只借鉴"做法"（棚灯环境、印刷贴图、金属参数分级），全部代码为本项目自行实现，未复制对方任何源码、贴图或文案。

**验证**：`tsc` 通过 / `vitest` 169 passed；底视图连拍 4 张字节完全一致（`534996 × 4`），说明新增材质没有引入新的共面闪烁；圆柱（4680）印刷沿轴向读得通（`docs/shots/v500-cyl-wrap.png`）。

## 74 顶部闪烁（v5.1）：顶面噪点纹理、半透明盖板、编号与铜排打架

用户第二轮反馈：「底部不闪了，但是顶部会一直在闪」，截图是顶视放大到 1..12 号电芯顶面。

### 归因过程（先说结论：不是一个原因，是三处叠加）
先排除"静止时逐帧变化"：用 CDP 在同一机位连拍，顶视正对 6 张（字节 `555660×6`）、掠视 6 张（`539908×6`）、关阴影 6 张、去高金属度材质的 map 6 张、隐上盖板 6 张，**每组的帧字节完全一致**。所以渲染不是随机抖动，闪的是"转动/缩放时逐帧变化的视觉差异"，候选只剩三类高频信息：贴图噪声、阴影痤疮、共面/穿插。

1. **顶面拉丝贴图是自造的噪点**。v5.0 的 `brushedTexture()` 用 1px 随机细线合成 512² 贴图、`repeat(3,3)` 铺在每颗电芯顶面（107×173mm 的面上铺 512px 细节）。旋转时贴图采样位置连续变化，1px 细节在屏幕上始终处于"接近奈奎斯特频率"的状态，就会出现典型的**纹理闪烁（texture shimmer）**：不动时完全稳定，一动就满屏沙沙闪。截图里顶面那层竖向白丝就是它。
2. **阴影痤疮（shadow acne）**。v5.0 把主光抬到 (620,1250,300)、半球光压到 0.18，等于把环境补光抽走、阴影对比拉满；顶面上浮着 1.4mm 厚的铜排、4mm 高的极柱，只有 `bias -0.0006` 时，深度采样误差会让平顶面出现一层**随视角游走的暗斑/黑点**，转起来就是"顶部在闪"。
3. **编号贴片和铜排顶面几乎共面**。方壳 `numberLift` 原为 0.9mm，编号贴片落在 y=h+0.9；而顶面铜排本体 y 从 h-0.3 到 h+1.1，顶面在 h+1.1 —— 编号贴片正好嵌在铜排体积里、离铜排顶面只有 0.2mm。0.2mm 在这个尺度下已经接近 24 位深度缓冲的量化边界（900mm 视距约 0.024mm/单位），转动时贴片和铜排的交界会来回跳。
4. 顺带一个"发虚"的观感问题：上盖板是**双面（DoubleSide）半透明实体板**，从上方看会同时混合"上面板的正面+背面"和"下面板的正面+背面"四层，盖板看起来忽明忽暗、像有一层脏膜。

### 改法
- `src/geo/materials.ts`：**删掉 `brushedTexture()`** 与 `cellTop.map`。顶面质感改由棚灯环境反射 + 参数给出：`cellTop` 由 `0xa8b6c8 / metalness .78 / roughness .34` 调到 `0xafbccc / .72 / .40 / clearcoat .1`。没有高频贴图就没有纹理闪烁，金属感依旧来自 env map。
- `src/view/Viewport.ts`：主光阴影加 `normalBias = 2`（mm，沿法线顶开采样点）、`bias` 收到 `-0.0004`、`radius = 2`。薄件（铜排/极柱）投在平顶面上的痤疮消失。
- `src/domain/layout.ts`：`numberLift` 一顶一底 3.9→5.2、单端 0.9→**2.6**，编号贴片整体抬到铜排顶面之上 1.5mm，彻底脱离铜排体积。
- `src/geo/materials.ts`：`cover` 改 `side: FrontSide`、`opacity .22→.16`。单面后只有一层参与混合，转动时不再出现四层混色的"忽明忽暗"。

### 验证
- 顶视放大（用户截图同机位，1440×900 @2x）5 连拍字节 `1267976×5` 完全一致；顶面白丝消失，编号成为干净的深色圆牌（截图 `docs/shots/v510-top-clean.png`）。
- 适配视图 `docs/shots/v510-fit.png`：顶面平滑、无暗斑游走，铜排/极柱/编号层次清楚。
- 校验链：`tsc --noEmit` 通过，`vitest` 169 passed，`npm run build` 产出 `index-CmOxvZhv.js`。

## 75 三条"产品渲染感"补齐：顶盖细节 / 缝隙遮蔽 / 点阵背景

按性价比排序做的三件事，都是"零高频噪声"路线——前两轮已经证明，凡是逐帧变化的高频信息（噪点贴图、屏幕空间噪声）在这个项目里都会变成"闪"。

### ① 电芯顶盖细节（性价比最高，先做）
原来顶面就是一块平板。现在按型号生成一张**等比**的顶盖贴图（`src/geo/capDetail.ts`），同一张图再当 `bumpMap`（bumpScale 2.4）用，靠光影出凹凸，不上几何——顶盖上要表达的板缝、焊环、刻线全是 1mm 级细节，建几何会让实例三角形翻十倍，薄片的锯齿在转动时还会闪。

方壳顶盖画了四样东西：外框板缝（压线 + 挑光边两条）、两只端子焊环（内外双圈 + 径向反光）、一端的**十字刻线防爆阀**（深坑 + 亮边 + 刻线 + 投影晕）、另一端的条码感短线 + 两颗螺钉沉孔。圆柱顶盖是滚压槽双圈 + 中心三角刻线 + 一圈 18 个点焊痕。

只贴"朝上的那一面"：`capMaterials(type, mats)` 返回材质数组，`BoxGeometry` 用 `[素板×2, 顶盖, 素板×3]`、`CylinderGeometry` 用 `[素板, 顶盖, 素板]`，其余面保持素金属，不会把图拉花。

版面还调了两处避免"贴图被几何遮住/位置冲突"：
- 编号圆牌从 `0.78×min(t,w)` 缩到 `0.6×min(t,w)`，并把 `numberLift` 从 2.6mm 抬到 **5.0mm**（泡棉沿 211.2 比电芯顶面高 4mm，编号低于它会从边缘被切掉）；
- 防爆阀放在**端子之外的那一端**（`pz + pd/2 + 6 + vh/2`），避开极柱和编号圆牌；顶面不再画型号文字——串并排布里电芯会 180° 翻转，翻过来的字是镜像的，看着像 bug。

### ② 缝隙遮蔽（替代 SSAO，稳定性优先）
没有上屏幕空间 SSAO，原因写在 `src/geo/ao.ts` 顶部：SSAO 靠抖动噪声图逐像素估遮蔽，画面一转噪声跟着动，缝里会"沙沙"闪，正是用户连着两轮投诉的东西。改成两件确定性的事：

1. `gapShadowPlate()`：电芯阵列底下垫一张径向渐隐的深色板（y = 阵列底面 + 0.4mm），从上方看下去，电芯之间的缝就是"深进去"的。
2. `bakeFloorAO()`：泡棉包覆的顶点按离地高度逐顶点压暗（`ramp 34mm`、`strength 0.58`），烘进顶点色，任何视角都不变；`mats.foam` 打开 `vertexColors`。

顺带把 `上盖板` 的透明度一路降到 **0.05**：它原本是一整块罩在电芯上的板，0.16~0.22 的透明度会把每一条缝都糊上一层灰白，缝隙遮蔽做了也白做。盖上之后顶面会"发白"，这一问题在对照实验里非常明确（隐藏盖板后缝隙立刻变黑）。

### ③ 背景网格 → 点阵
直接用逐像素 shader 算圆点试过一版，失败：平面在掠射角上被拉得很长，`fwidth` 暴涨，点会变成一片拖长的灰斑（截图里那圈大灰椭圆就是它）。改成**贴图点阵 + mipmap**：`dotLayer()` 生成 128² 的硬边圆点贴图、`RepeatWrapping`、`repeat = 12000/spacing`，两层（40mm 细点 / 400mm 粗点），远处靠 mipmap + 雾自动融进背景，近处清晰，零摩尔纹。

### 验证
- 顶视放大 5 连拍字节 `2237900×5` 完全一致；顶面看得见板缝、焊环、防爆阀刻线、条码（`docs/shots/v54-top-cap.png`）。
- 适配视图 `docs/shots/v54-fit.png`：电芯缝是暗的，顶面不再发白，背景是点阵。
- 校验链：`tsc --noEmit` 通过，`vitest` 169 passed，`npm run build` 产出 `index-Dvk-pXx3.js`。

## 76 v5.5 屏幕空间实时遮蔽：先在后处理链上把"画面"推到上限

### 为什么没直接换 WebGPU 渲染器
上一轮定的是"WebGPU 把画面推到上限 + 把领域层抽干净"。先落地的是**后处理链**，仍然跑在 `WebGLRenderer` 上（`src/view/post.ts`，`EffectComposer + GTAOPass + UnrealBloomPass + SMAAPass + OutputPass`）。理由三条，都是"先别把能用的东西弄坏"：

1. `WebGPURenderer` 不收 GLSL 材质，项目里大量自写 shader（顶盖印刷、条码、点阵、箔材、缝隙板）得整体改写成 TSL——这是**重写**，不是"换渲染器"。
2. `toDataURL` / `captureStream` 是 GIF、合箱动画视频、工程报告、车间包的底座；WebGPU canvas 上这两条要单独验证，验不过就是功能回退。
3. "不够游戏级"的主因是**没有接触遮蔽和调色**，换引擎不会自动变好看；而后处理链在 GL 上就能拿到，且导出路径零风险。

所以本轮把画面吃到现有管线的上限，WebGPU 迁移留给桌面版阶段再评估（那时不必背 GIF/视频这些浏览器导出包袱）。

### 链条
线性 HDR 缓冲 → GTAO（半分辨率，`radius 30mm / thickness 16mm / strength 0.9 / samples 8` + Poisson 降噪）→ 轻泛光（半分辨率 `0.2`）→ SMAA → 统一 ACES 调色输出。

- **不做时间抖动**：`GTAOPass` 的噪声图是**一次性生成、固定在屏幕空间**的静态纹理（源码里没有 `time`/`Math.random`），转动视角不会有"沙沙"感——这正是第 74 节踩过的坑（逐帧变化的高频信息 = 闪）。静止 4 连拍字节完全一致，可直接当验收证据。
- **辅助件不进遮蔽缓冲**：`GTAOPass.overrideVisibility()` 只跳 `Points`/`Line`，尺寸标注是 `Sprite`、箭头/手柄是 Mesh，会被当实体写进法线/深度缓冲，遮蔽图上出现硬黑块。做法是在 `post.ts` 里包装该方法，把 `userData.noAO === true` 的对象强制隐藏（`dimGroup / guideGroup / wallHandles / measureGroup / issueGroup / selGroup`）。
- **背景与雾色单独补偿**：three 的 `WebGLRenderer` 渲染到 render target 时强制 `NoToneMapping` 并把目标色彩空间锁成 `LinearSRGBColorSpace`，于是"逐片元 ACES"变成"整图 ACES"，清屏色被压到接近全黑（实测同机位平均亮度 31.18 → 26.03）。`applyPostGain()` 按实测反推**分通道**倍率（4.25 / 3.42 / 3.04，等倍放大会偏蓝），曝光从 0.88 校到 0.82；两点阵背景因 `toneMapped:false` 被压没，单独乘 2.6。
- **调参入口**：`?ao=0` 关实时遮蔽、`?ao=1` 强制常开、`?bloom=0`、`?post=0` 整链回退老路径、`?smaa=0`、`?msaa=4`。

### 性能（同一台机器 2880×1626）
最初 `samples 16 + 4×MSAA + 全分辨率` 只有 **13fps**。逐项拆：`?post=0` 60.3、关遮蔽 23、关泛光 13.2、关 SMAA 13.6；`?msaa=0` 23.7。据此三刀：**MSAA 默认关**（纯带宽开销，抗锯齿交给 SMAA）、**遮蔽与泛光都降到半分辨率**、**遮蔽采样 16→8**（配 Poisson 降噪肉眼无差）。最终 **42~45fps**，另加 `watchPerf()`：开机 2 秒内实测低于 26fps 就自动关掉实时遮蔽（画面略降，交互不卡）。

### 验证
- 静止 4 连拍字节完全一致；遮蔽开/关差分精确落在电芯缝、板缝、箱壁转角、线缆与标签边缘（mean 0.55，2.9% 像素变化）。
- 截图：`docs/shots/v55-fit.png`（后处理全开）、`docs/shots/v55-iso.png`、`docs/shots/v55-zoom.png`（放大近景，接触暗部明显）、`docs/shots/v55-off-old.png`（`?post=0` 老路径对照）。
- 校验链：`tsc --noEmit` 通过、`vitest` 169 passed、`npm run build` 产出 `index-qbCcl3iZ.js`。
