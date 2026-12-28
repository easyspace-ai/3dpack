# Bob 生成的电池电芯 → three.js 实测

`bob`（github.com/bndrwe/bob）是一个 1.25 MB 的纯 CPU 参数化建模引擎：写一段 Bob-Pipe 脚本，
它把零件建出来、报回每个零件是否闭合/体积/包围盒，然后导出 GLB / STL / STEP。
这个目录用来验证一件事：**用它建的资产丢进我们的 three.js 视口，观感能不能顶得住**。

## 怎么跑

```bash
# 1. 装 bob（一次性，装到 ~/.local/bin）
curl -fsSL https://raw.githubusercontent.com/bndrwe/bob/main/tools/install.sh | sh

# 2. 建电芯 + 导出 GLB（写进 public/models/，网页直接加载）
bob eval tools/bob/cell.pipe -q --out public/models/cell-bob-lf280k.glb --scene

# 3. 看 A/B 页
npx vite --port 5199            # 然后打开 http://127.0.0.1:5199/bob.html
```

页面：`bob.html` + `src/bob/main.ts`（左 Blender 资产、右 Bob 资产，同一套棚灯/相机/材质精调）。

## 实测数据（M1 / 8 核 / 16GB）

| 项目 | Blender 版 | Bob 版 |
|---|---|---|
| 建模耗时 | 脚本跑完约 3–5 秒（含贴图烘焙） | **0.003 秒**（脚本求值）／**0.012 秒**（含导出 GLB） |
| GLB 体积 | 293 KB | **62 KB** |
| 三角面 | 2710 | **2368** |
| 贴图 / UV | 自带 UV + 印刷图 + 顶盖打标图 | **不带 UV 和贴图**，要在浏览器侧补（见下） |
| 自带渲染器出图 | Cycles 1600×1000/32spp 约 38 秒 | 自带 path tracer 900×900/24spp 约 9.4 秒 |

## 实际观感对比

![A/B](docs/bob/web-ab-crop.png)

看得出来的差别只有三处：

1. **顶盖细节**：Blender 版有极柱的两级台阶、焊缝条、注液孔、防爆阀刻线；Bob 版是我用一个下午写的简化脚本（法兰 + 柱身 + 防爆阀凸台 + 注液孔），细节本来就少。这不是引擎的限制——脚本里再加几层 `box/cyl/fillet` 就行，每次改完 3 毫秒出结果。
2. **贴图**：Bob 不导出 UV，GLB 里只有 PBR 基色/金属度/粗糙度。我在 `src/bob/main.ts` 里用 17 行代码给两侧大面现算平面投影 UV，把同一张印刷图贴上——字的位置、大小和 Blender 版基本一致（注意要按"平面宽度 = 外形宽度 − 2×圆角"缩放，否则字样会大一圈；−X 面要镜像，否则字是反的）。
3. **掠射角的反射带**：Blender 版在左右边缘有一条亮银色的膜边/肩带几何，高光会沿着它拉出细亮线；Bob 版没有这层，边缘过渡平一些。

## 结论

- **几何能力够用**：圆角、法兰、垫圈、防爆阀这类"有明确尺寸的零件"，Bob 用几十行脚本就能建出来，且每次改动 3 毫秒见结果，比开 Blender 快两个数量级。
- **它不是做外观的工具**：没有雕刻、没有 UV 展开、没有程序化贴图节点，模型"好不好看"取决于你在脚本里写多少细节。
- **导入 three.js 没问题**：GLB 是标准 glTF，Y 向上、米制，缩放 1000 倍即对齐我们的 mm 场景；面数比 Blender 版还少，不用为性能担心。
- 真正省事的分工：**Bob 负责"按参数批量出结构件"**（不同尺寸的电芯、箱体、支架、铜排），**Blender 负责"要印刷、要贴图、要细看"的展示件**。

## 踩过的坑

- Bob 的 GLB **按米导出**（脚本里 `units("mm")` 只是让脚本里的数字是毫米），three.js 侧要 `scale.setScalar(1000)`。
- Bob 的 GLB **没有 UV**；`mat(..., texture="x.png")` 是"世界空间盒投影"，贴在长方体上会把整张图压到每个面上，正面还行、侧边就糊了，所以印刷面建议在浏览器侧投 UV。
- `fillet(vertical, R, segs=N)` 的 N 直接决定圆角有几段，掠射角高光是否连续就看它；N=10 在本例（半径 9mm）够用。
- 零件名就是脚本里的变量名（`body` / `cap` / `poles`），three.js 侧按名字挂材质、挂贴图最省事。
