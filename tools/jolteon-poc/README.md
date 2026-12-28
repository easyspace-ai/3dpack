# Jolteon 嵌入验证（PoC）

目的：验证「纯 Rust 桌面版把 Jolteon 当渲染库嵌进原生窗口」在 PackForge 场景下是否成立。
结论：成立。数据如下（Apple M1，8 核 GPU，Metal 3）。

## 实测

| 场景 | 分辨率 | 结果 |
|---|---|---|
| 单颗电芯，实时模式（TAA 4 帧） | 1280×720 | 渲染 44.3 FPS（mean 22.6 ms，p95 25.7 ms） |
| 12 芯整包，实时模式 | 1280×720 | 渲染 43.1 FPS（mean 23.2 ms，p95 29.9 ms） |
| 12 芯整包，窗口内转盘（含显示） | 1280×720 | 端到端约 27–45 FPS |
| 12 芯整包，路径追踪成品图 | 1920×1080 / 64 spp | **8.3 s**（渲染 7.0 s + 进程启动 1.3 s） |
| 加载 GLB / 上传 GPU 场景（12 芯 36 网格） | — | 75 ms / 125 ms |

对照：Blender Cycles 同一整包 1600×1000 / 48 spp 需 37.8 s。

## 怎么跑

```bash
# 取 jolteon 源码（MIT）
curl -sSL https://codeload.github.com/wrong-nebula/jolteon/tar.gz/refs/heads/main | tar xz
cd jolteon-main
# 把本目录的 main.rs 放进 crates/poc/src/，Cargo.toml 依赖 jolteon-ir / jolteon-cpu / jolteon-gpu + minifb
cargo run --release -p poc -- <asset.glb> [帧数] [宽x高]
# 帧数 0 = 开窗口一直转；>0 = 纯离屏跑 N 帧并报时延
```

## 关键 API（库级，不是 CLI）

```rust
let mut scene = Scene::default();
jolteon_cpu::loaders::load_scene_path(&mut scene, path, "asset")?;   // 直接吃 Blender 出的 GLB
let bounds = scene.hero_bounds(false, 0);
scene.camera.frame_aabb(bounds, 0.86, az, el, aspect);               // 每帧改 az 就是转视角
let env = jolteon_cpu::env::BakedEnv::build(&scene.env);
let ctx = jolteon_gpu::GpuContext::new()?;                           // Metal 设备只开一次
let gpu_scene = jolteon_gpu::GpuUploadedScene::upload_scene(&ctx, &scene, &env, false, 0)?;
let mut sess = jolteon_gpu::GpuRealtimeSession::new(&ctx, w, h, scene.lights.len())?;
let rgba: Vec<u8> = jolteon_gpu::render_realtime_step_gpu(&ctx, &gpu_scene, &scene, &cfg, &mut sess)?;
```

`render_realtime_step_gpu` 每帧返回 RGBA8，直接当纹理上传即可；换成 GPUI/wgpu 时把
minifb 那一步替换成纹理拷贝（省掉 CPU 的 RGBA→u32 转换，端到端帧率会更接近渲染帧率）。

## 已知限制

- 实时模式是「游戏级」画质：极柱高光偏白、缺接触阴影层次，适合交互，不适合交付图。
- 成品图走 `pt` 模式；默认取景与环境偏灰，需要自己配地板/环境/相机 fill 才有产品图观感。
- Jolteon 为 2026-12 新建项目（MIT、单作者），锁定版本、留自研后路。
