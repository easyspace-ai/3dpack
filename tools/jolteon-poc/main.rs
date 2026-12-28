//! 最小“窗口里转着看”验证：Jolteon 当库用，自己起窗口。
//!
//! 目的不是做产品，是回答一个问题：把 Jolteon 当渲染库嵌进一个原生窗口，
//! 加载我们 Blender 出的电芯 GLB，能不能一边转视角一边实时出帧、帧率是多少。
//!
//! 用法：
//!   cargo run --release -p poc -- <asset.glb> [帧数] [宽x高]
//!   帧数 0 = 开窗口一直转；>0 = 不开窗口，纯离屏跑 N 帧并报时延。

use std::path::Path;
use std::time::Instant;

use jolteon_ir::{RenderConfig, RenderEngineKind, Scene};

fn main() {
    let mut args = std::env::args().skip(1);
    let glb = args
        .next()
        .unwrap_or_else(|| "/Users/leven/space/llm/bb3d/public/models/cell-prism-lf280k.glb".to_string());
    let frames: u32 = args.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let size = args.next().unwrap_or_else(|| "1280x720".to_string());
    let (w, h) = {
        let mut it = size.split('x');
        (
            it.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(1280),
            it.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(720),
        )
    };

    // 1. 载入几何（和 CLI 同一个 loader）
    let t0 = Instant::now();
    let mut scene = Scene::default();
    match jolteon_cpu::loaders::load_scene_path(&mut scene, Path::new(&glb), "asset") {
        Ok(_) => {}
        Err(e) => {
            eprintln!("ERR load: {e}");
            std::process::exit(2);
        }
    }
    println!(
        "[poc] load {:.0}ms objs={} lights={}",
        t0.elapsed().as_secs_f64() * 1000.0,
        scene.objects.len(),
        scene.lights.len()
    );

    // 2. 相机按包围盒自动取景
    let bounds = scene.hero_bounds(false, 0);
    let aspect = w as f32 / h.max(1) as f32;
    println!("[poc] bounds valid={}", bounds.is_valid());
    scene.camera.frame_aabb(bounds, 0.86, 32.0, 20.0, aspect);

    // 3. 环境贴图 + GPU 上下文 + 场景上传（只做一次，之后每帧复用）
    let env = jolteon_cpu::env::BakedEnv::build(&scene.env);
    let ctx = match jolteon_gpu::GpuContext::new() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("ERR gpu: {e}");
            std::process::exit(3);
        }
    };
    println!("[poc] gpu = {} ({})", jolteon_gpu::BACKEND_NAME, ctx.device_name());
    let t1 = Instant::now();
    let gpu_scene = match jolteon_gpu::GpuUploadedScene::upload_scene(&ctx, &scene, &env, false, 0) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("ERR upload: {e}");
            std::process::exit(4);
        }
    };
    println!("[poc] upload {:.0}ms", t1.elapsed().as_secs_f64() * 1000.0);

    let mut cfg = RenderConfig {
        width: w,
        height: h,
        engine: RenderEngineKind::Realtime,
        ..Default::default()
    };
    cfg.rt_render_scale = 1.0;
    cfg.taa_frames = 4;

    let mut sess = match jolteon_gpu::GpuRealtimeSession::new(&ctx, w, h, scene.lights.len()) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("ERR session: {e}");
            std::process::exit(5);
        }
    };

    // 4. 窗口（minifb：直接把 RGBA 帧贴上去；GPUI/wgpu 里等价于把同一份数据贴成纹理）
    let mut window = if frames == 0 {
        match minifb::Window::new(
            "PackForge x Jolteon (realtime)",
            w as usize,
            h as usize,
            minifb::WindowOptions {
                resize: false,
                ..Default::default()
            },
        ) {
            Ok(win) => Some(win),
            Err(e) => {
                eprintln!("[poc] 窗口打不开（{e}），退回离屏模式");
                None
            }
        }
    } else {
        None
    };

    let mut buf32: Vec<u32> = vec![0; (w * h) as usize];
    let mut az = 32.0f32;
    let mut n = 0u32;
    let mut render_ms: Vec<f64> = Vec::new();
    let mut last_rgba: Vec<u8> = Vec::new();

    loop {
        az += 0.9;
        scene.camera.frame_aabb(bounds, 0.86, az, 20.0, aspect);

        let t = Instant::now();
        let rgba = match jolteon_gpu::render_realtime_step_gpu(&ctx, &gpu_scene, &scene, &cfg, &mut sess) {
            Ok(r) => r,
            Err(e) => {
                eprintln!("ERR frame: {e}");
                break;
            }
        };
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        render_ms.push(ms);
        last_rgba = rgba;

        if let Some(win) = window.as_mut() {
            for (i, px) in last_rgba.chunks_exact(4).enumerate() {
                buf32[i] = (px[0] as u32) << 16 | (px[1] as u32) << 8 | px[2] as u32;
            }
            if win.update_with_buffer(&buf32, w as usize, h as usize).is_err() {
                break;
            }
            if win.is_key_down(minifb::Key::Escape) || !win.is_open() {
                break;
            }
        }

        n += 1;
        if frames > 0 && n >= frames {
            break;
        }
        if n % 30 == 0 {
            let mean: f64 = render_ms.iter().rev().take(30).sum::<f64>() / 30.0;
            println!("[poc] frame {n} | 渲染均值 {mean:.1}ms ({:.1} FPS)", 1000.0 / mean.max(1e-4));
        }
    }

    // 5. 汇总 + 落一帧 PPM（方便没有窗口/截图时看结果）
    render_ms.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    if !render_ms.is_empty() {
        let mean = render_ms.iter().sum::<f64>() / render_ms.len() as f64;
        let p95 = render_ms[((render_ms.len() - 1) as f64 * 0.95) as usize];
        println!(
            "[poc] {}x{} frames={} | 渲染 mean={:.1}ms ({:.1} FPS) p95={:.1}ms ({:.1} FPS)",
            w,
            h,
            render_ms.len(),
            mean,
            1000.0 / mean.max(1e-4),
            p95,
            1000.0 / p95.max(1e-4)
        );
    }
    if !last_rgba.is_empty() {
        let mut ppm = format!("P6\n{} {}\n255\n", w, h).into_bytes();
        for px in last_rgba.chunks_exact(4) {
            ppm.extend_from_slice(&px[..3]);
        }
        let out = "/tmp/jl/poc-last.ppm";
        if std::fs::write(out, ppm).is_ok() {
            println!("[poc] 末帧已写 {out}");
        }
    }
}
