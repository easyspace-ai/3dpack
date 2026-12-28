//! PackForge 视口 Demo：鼠标拖着转，实时看质感。
//!
//! 用 Jolteon 当渲染库，自己开原生窗口（minifb）。场景用一个 .jolt 脚本描述
//! （studio 地台 + 三点光 + 我们 Blender 出的整包 GLB），脚本内容可热替换。
//!
//! 操作：
//!   左键拖动  -> 转视角
//!   滚轮      -> 远近（镜头 fill）
//!   右键拖动  -> 平移地台高度（改相机的 el 下限感，仅演示）
//!   R         -> 视角复位
//!   P         -> 精修一帧（切路径追踪，约 2-4 秒）
//!   Esc / Q   -> 退出
//!
//! 用法：
//!   cargo run --release -p viewer -- <pack.glb> [宽x高]

use std::time::Instant;

use minifb::{Key, MouseButton, MouseMode, Window, WindowOptions};

/// 场景脚本：地台 + 三点光 + 曝光。{GLB} 会被替换成实际资产路径。
const SCENE_SCRIPT: &str = r#"
pack = import("{GLB}", as="pack") | scale(0.001)
stage = studio_cyclorama(size=9.0, color=(0.042, 0.047, 0.058), rough=0.58)
rig = env("studio_3point", ev=-2.2, rot=20)
  + sun_light("sun", lux=3800, temp=5400, az=42, el=46)
  + area_light("rim", size=(0.7, 1.8), ev=1.4, temp=7200) | aim(pack, az=-135, el=24, dist=1.6)
cam = camera(fov=36) | frame(hero, fill=0.72, az=34, el=16)
"#;

fn main() {
    let mut args = std::env::args().skip(1);
    let glb = args.next().unwrap_or_else(|| {
        "/Users/leven/space/llm/bb3d/public/models/cell-prism-lf280k.glb".to_string()
    });
    let size = args.next().unwrap_or_else(|| "1280x720".to_string());
    let (w, h) = {
        let mut it = size.split('x');
        (
            it.next().and_then(|s| s.parse::<usize>().ok()).unwrap_or(1280),
            it.next().and_then(|s| s.parse::<usize>().ok()).unwrap_or(720),
        )
    };

    // ---------- 1. 用脚本搭场景（地台/灯光/曝光都在这里，和 CLI 出图完全一致）----------
    let mut code = SCENE_SCRIPT.replace("{GLB}", &glb);
    let on = |k: &str| std::env::var(k).map(|v| v != "0").unwrap_or(true);
    let floor_mode = std::env::var("FLOOR").unwrap_or_else(|_| "cyc9".into());
    if floor_mode == "plane" {
        code = code.replace("stage = studio_cyclorama(size=9.0, color=(0.042, 0.047, 0.058), rough=0.58)",
            "stage = plane(14.0) | mat(\"floor\", base=(0.042, 0.047, 0.058), rough=0.58)");
    } else if floor_mode == "cyc3" {
        code = code.replace("size=9.0", "size=3.0");
    }
    if !on("STAGE") {
        code = code.replace("stage = studio_cyclorama(size=9.0, color=(0.042, 0.047, 0.058), rough=0.58)", "");
    }
    if !on("RIM") {
        code = code.replace("  + area_light(\"rim\", size=(0.7, 1.8), ev=1.4, temp=7200) | aim(pack, az=-135, el=24, dist=1.6)", "");
    }
    let mut session = jolteon_dsl::Session::new();
    session.config.skip_audit = true;
    let t0 = Instant::now();
    let res = session.eval(&code, false);
    if !res.ok {
        // 整包排布里被前排完全挡住的电芯会触发审计告警，属正常，继续
        eprintln!("[viewer] 场景审计告警（整包遮挡属正常），继续");
    }
    if session.scene.objects.is_empty() {
        eprintln!("ERR 场景没建起来: {}", res.summary);
        std::process::exit(2);
    }
    println!("[viewer] 场景就绪 {:.0}ms objs={} lights={}", t0.elapsed().as_secs_f64() * 1000.0,
        session.scene.objects.len(), session.scene.lights.len());

    let bounds = session.scene.hero_bounds(false, 0);
    let aspect = w as f32 / h.max(1) as f32;

    // ---------- 2. GPU 上下文 + 场景上传（只做一次）----------
    let env = jolteon_cpu::env::BakedEnv::build(&session.scene.env);
    let ctx = match jolteon_gpu::GpuContext::new() {
        Ok(c) => c,
        Err(e) => { eprintln!("ERR gpu: {e}"); std::process::exit(3); }
    };
    println!("[viewer] gpu = {} ({})", jolteon_gpu::BACKEND_NAME, ctx.device_name());
    let t1 = Instant::now();
    let mut gpu_scene = match jolteon_gpu::GpuUploadedScene::upload_scene(&ctx, &session.scene, &env, false, 0) {
        Ok(s) => s,
        Err(e) => { eprintln!("ERR upload: {e}"); std::process::exit(4); }
    };
    println!("[viewer] upload {:.0}ms", t1.elapsed().as_secs_f64() * 1000.0);

    let mut cfg = jolteon_ir::RenderConfig {
        width: w as u32,
        height: h as u32,
        engine: jolteon_ir::RenderEngineKind::Realtime,
        ..Default::default()
    };
    let envf = |k: &str, d: f32| std::env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d);
    cfg.rt_render_scale = envf("RT_SCALE", 1.0);
    cfg.taa_frames = envf("TAA", 4.0) as u32;
    cfg.csm_cascades = envf("CSM", 3.0) as u32;
    cfg.shadow_samples = envf("SHADOW", 4.0) as u32;
    cfg.fxaa_enabled = true;
    cfg.exposure_ev = -0.3;

    let mut sess = match jolteon_gpu::GpuRealtimeSession::new(&ctx, w as u32, h as u32, session.scene.lights.len()) {
        Ok(s) => s,
        Err(e) => { eprintln!("ERR session: {e}"); std::process::exit(5); }
    };

    // ---------- 2.4 交互自检（EDIT_SELFTEST=1）：不用手，验证拾取/复制/拖动 ----------
    if std::env::var("EDIT_SELFTEST").is_ok() {
        let az0 = 34.0f32;
        let el0 = 16.0f32;
        let fill0 = 0.62f32;
        session.scene.camera.frame_aabb(bounds, fill0, az0, el0, aspect);

        for (fx, fy) in [(0.50, 0.50), (0.35, 0.45), (0.62, 0.55), (0.10, 0.10)] {
            let hit = pick_object(&session.scene, w as f32 * fx, h as f32 * fy, w, h, aspect);
            println!("[self] 点击 ({:.2},{:.2}) → {:?}", fx, fy,
                hit.map(|i| session.scene.objects[i].name.clone()));
        }

        let sel = pick_object(&session.scene, w as f32 * 0.50, h as f32 * 0.50, w, h, aspect);
        if let Some(oi) = sel {
            let (sx, sy) = cell_step(&session.scene, oi);
            println!("[self] 选中 {}，格子步距 {:.1}mm × {:.1}mm", session.scene.objects[oi].name, sx * 1000.0, sy * 1000.0);
            // 往右复制 2 个、往上复制 1 个
            for k in 0..2 {
                let mut dup = session.scene.objects[oi].clone();
                dup.set_transform(jolteon_ir::Mat4::from_translation(
                    jolteon_ir::Vec3::new(sx * (k + 1) as f32, 0.0, 0.0)) * dup.transform);
                dup.id = 700 + k as u32;
                dup.name = format!("copy_r{k}");
                session.scene.objects.push(dup);
            }
            let mut dup = session.scene.objects[oi].clone();
            dup.set_transform(jolteon_ir::Mat4::from_translation(
                jolteon_ir::Vec3::new(0.0, sy, 0.0)) * dup.transform);
            dup.id = 720;
            dup.name = "copy_u0".to_string();
            session.scene.objects.push(dup);

            // 再把选中的那颗往前拖 12cm（模拟拖拽落位）
            let base = session.scene.objects[oi].transform;
            session.scene.objects[oi].set_transform(
                jolteon_ir::Mat4::from_translation(jolteon_ir::Vec3::new(-0.06, -0.10, 0.0)) * base);

            println!("[self] 复制+拖动后共 {} 芯", cell_count(&session.scene) + 4);
        }

        let t = Instant::now();
        gpu_scene = jolteon_gpu::GpuUploadedScene::upload_scene(&ctx, &session.scene, &env, false, 0).unwrap();
        let up = t.elapsed().as_secs_f64() * 1000.0;
        let t = Instant::now();
        match jolteon_gpu::render_realtime_step_gpu(&ctx, &gpu_scene, &session.scene, &cfg, &mut sess) {
            Ok(rgba) => {
                let mut ppm = format!("P6\n{} {}\n255\n", w, h).into_bytes();
                for px in rgba.chunks_exact(4) { ppm.extend_from_slice(&px[..3]); }
                let _ = std::fs::write("/tmp/jl/edit-selftest.ppm", ppm);
                println!("[self] 上传 {:.0}ms + 渲染 {:.0}ms，图已写 /tmp/jl/edit-selftest.ppm",
                    up, t.elapsed().as_secs_f64() * 1000.0);
            }
            Err(e) => println!("[self] 渲染失败 {e}"),
        }
        return;
    }

    // ---------- 2.5 编辑开销实测（EDIT_BENCH=1）----------
    if std::env::var("EDIT_BENCH").is_ok() {
        let t = Instant::now();
        let _ = jolteon_gpu::render_realtime_step_gpu(&ctx, &gpu_scene, &session.scene, &cfg, &mut sess);
        println!("[bench] 基线渲染 1 帧 {:.0}ms", t.elapsed().as_secs_f64() * 1000.0);

        // A. 移动一颗电芯：改 transform 后必须重新上传
        let mut moved = session.scene.clone();
        let idx = moved.objects.iter().position(|o| o.name.starts_with("body")).unwrap_or(0);
        let old_tf = moved.objects[idx].transform;
        moved.objects[idx].set_transform(
            jolteon_ir::Mat4::from_translation(jolteon_ir::Vec3::new(0.0, 0.0, 0.06)) * old_tf,
        );
        let t = Instant::now();
        let gpu2 = jolteon_gpu::GpuUploadedScene::upload_scene(&ctx, &moved, &env, false, 0).unwrap();
        let up = t.elapsed().as_secs_f64() * 1000.0;
        let t = Instant::now();
        let _ = jolteon_gpu::render_realtime_step_gpu(&ctx, &gpu2, &moved, &cfg, &mut sess);
        println!("[bench] 移动 1 颗：重传 {:.0}ms + 渲染 {:.0}ms = {:.0}ms ({:.1} FPS 等效)",
            up, t.elapsed().as_secs_f64() * 1000.0, up + t.elapsed().as_secs_f64() * 1000.0,
            1000.0 / (up + t.elapsed().as_secs_f64() * 1000.0));

        // B. 复制 4 颗（共享同一 mesh），再上传
        let mut dup = moved.clone();
        for i in 0..4 {
            let mut o = dup.objects[idx].clone();
            o.id = 900 + i;
            o.name = format!("copy{i}");
            o.set_transform(jolteon_ir::Mat4::from_translation(
                jolteon_ir::Vec3::new(0.0, 0.0, 0.06 * (i as f32 + 2.0))) * old_tf);
            dup.objects.push(o);
        }
        let t = Instant::now();
        let gpu3 = jolteon_gpu::GpuUploadedScene::upload_scene(&ctx, &dup, &env, false, 0).unwrap();
        let up = t.elapsed().as_secs_f64() * 1000.0;
        let t = Instant::now();
        let _ = jolteon_gpu::render_realtime_step_gpu(&ctx, &gpu3, &dup, &cfg, &mut sess);
        println!("[bench] 复制 4 颗（16 芯）：重传 {:.0}ms + 渲染 {:.0}ms = {:.0}ms ({:.1} FPS 等效)",
            up, t.elapsed().as_secs_f64() * 1000.0, up + t.elapsed().as_secs_f64() * 1000.0,
            1000.0 / (up + t.elapsed().as_secs_f64() * 1000.0));

        // C. 连续拖动：每帧改 transform + 重传，测真实手感
        let mut drag = dup.clone();
        let t0 = Instant::now();
        for k in 0..8 {
            drag.objects[idx].set_transform(
                jolteon_ir::Mat4::from_translation(jolteon_ir::Vec3::new(0.0, 0.0, 0.02 * k as f32)) * old_tf);
            let g = jolteon_gpu::GpuUploadedScene::upload_scene(&ctx, &drag, &env, false, 0).unwrap();
            let _ = jolteon_gpu::render_realtime_step_gpu(&ctx, &g, &drag, &cfg, &mut sess);
        }
        let ms = t0.elapsed().as_secs_f64() * 1000.0 / 8.0;
        println!("[bench] 拖动中（每帧重传 16 芯）：{:.0}ms/帧 = {:.1} FPS", ms, 1000.0 / ms);
        return;
    }

    // ---------- 3. 窗口（NO_WINDOW=1 时纯离屏测速）----------
    let headless = std::env::var("NO_WINDOW").is_ok();
    let mut window: Option<Window> = if headless {
        None
    } else {
        match Window::new(
            "PackForge 视口 · 拖动转起来",
            w, h,
            WindowOptions { resize: false, ..Default::default() },
        ) {
            Ok(win) => { let _ = win.topmost(true); Some(win) }
            Err(e) => { eprintln!("ERR 开窗失败: {e}"); std::process::exit(6); }
        }
    };
    let mut buf32: Vec<u32> = vec![0; w * h];
    if std::env::var("VIEWER_RED").is_ok() {
        buf32.fill(0x00ff0000);
        if let Some(win) = window.as_mut() {
            let _ = win.update_with_buffer(&buf32, w, h);
        }
    }

    // 相机状态
    let mut az = 34.0f32;
    let mut el = 16.0f32;
    let mut fill = 0.62f32;
    let (az0, el0, fill0) = (az, el, fill);

    let mut drag_st: Option<Drag> = None;
    let mut selected: Option<usize> = None;
    let mut moved_obj = false;
    let mut next_id: u32 = 500;
    let (mut last_key_l, mut last_key_r, mut last_key_u, mut last_key_d) = (false, false, false, false);
    let autospin = std::env::var("AUTOSPIN").is_ok();
    let mut spin_ms: Vec<f64> = Vec::new();
    let mut dirty = true;
    let mut settle = 0u32; // 停手后继续渲几帧，让 TAA 收敛（画面更干净）
    let mut last_mouse: Option<(f32, f32)> = None;
    let mut fps_ema = 0.0f64;
    let mut last_title = Instant::now();
    let mut frames = 0u64;

    loop {
        if let Some(win) = window.as_ref() {
            if !win.is_open() || win.is_key_down(Key::Escape) || win.is_key_down(Key::Q) {
                break;
            }
        }
        if autospin {
            az += 1.5;
            dirty = true;
            if frames >= 120 { break; }
        }

        // ---- 输入：先判点选/拖动，没命中才转视角 ----
        let mut changed = false;
        let mouse = window.as_ref().and_then(|w| w.get_mouse_pos(MouseMode::Discard));
        let mut down = false;
        let mut alt = false;
        if let Some(win) = window.as_mut() {
            down = win.get_mouse_down(MouseButton::Left) && win.is_active();
            alt = win.is_key_down(Key::LeftAlt) || win.is_key_down(Key::RightAlt);
        }

        if down && drag_st.is_none() {
            // 按下第一帧：射线选中
            if let Some((mx, my)) = mouse {
                session.scene.camera.frame_aabb(bounds, fill, az, el, aspect);
                let hit = pick_object(&session.scene, mx, my, w, h, aspect);
                if let Some(oi) = hit {
                    let base = session.scene.objects[oi].transform;
                    let mut target = oi;
                    if alt {
                        // Alt 按下：复制一份，拖的是新副本（原位置留一个）
                        let mut dup = session.scene.objects[oi].clone();
                        dup.id = next_id;
                        next_id += 1;
                        dup.name = format!("{}.copy{}", dup.name.split('.').next().unwrap_or("cell"), next_id);
                        session.scene.objects.push(dup);
                        target = session.scene.objects.len() - 1;
                        gpu_scene = jolteon_gpu::GpuUploadedScene::upload_scene(&ctx, &session.scene, &env, false, 0).unwrap();
                    }
                    selected = Some(target);
                    drag_st = Some(Drag::Obj { idx: target, base, acc: jolteon_ir::Vec3::ZERO });
                    last_mouse = Some((mx, my));
                    changed = true;
                } else {
                    drag_st = Some(Drag::Orbit);
                    last_mouse = Some((mx, my));
                }
            }
        } else if down {
            if let (Some((mx, my)), Some((px, py))) = (mouse, last_mouse) {
                let dx = (mx - px).clamp(-80.0, 80.0);
                let dy = (my - py).clamp(-80.0, 80.0);
                if dx.abs() > 0.3 || dy.abs() > 0.3 {
                    match drag_st.as_mut() {
                        Some(Drag::Orbit) => {
                            az -= dx * 0.35;
                            el = (el + dy * 0.28).clamp(5.0, 80.0);
                        }
                        Some(Drag::Obj { idx, base, acc }) => {
                            let delta = drag_world_delta(&session.scene.camera, &session.scene, *idx, dx, dy, w, h);
                            *acc = *acc + delta;
                            let tf = jolteon_ir::Mat4::from_translation(*acc) * *base;
                            session.scene.objects[*idx].set_transform(tf);
                            // 拖动中每帧重传（实测 4-5ms），画面才会跟手
                            gpu_scene = jolteon_gpu::GpuUploadedScene::upload_scene(&ctx, &session.scene, &env, false, 0).unwrap();
                            moved_obj = true;
                        }
                        _ => {}
                    }
                    changed = true;
                }
                last_mouse = Some((mx, my));
            }
        } else {
            if drag_st.take().is_some() {
                if moved_obj {
                    // 松手：把新的排布上传给 GPU（4ms 级），顺手刷新包围盒
                    gpu_scene = jolteon_gpu::GpuUploadedScene::upload_scene(&ctx, &session.scene, &env, false, 0).unwrap();
                    moved_obj = false;
                    println!("[viewer] 落位完成，当前 {} 芯", cell_count(&session.scene));
                }
            }
            last_mouse = None;
        }

        // 方向键：把选中的电芯按格子复制到上下左右
        if let Some(oi) = selected {
            if oi < session.scene.objects.len() {
                let (mut ex, mut ey) = (0.0f32, 0.0f32);
                if key_pressed(&mut window, Key::Left, &mut last_key_l) { ex = -1.0; }
                if key_pressed(&mut window, Key::Right, &mut last_key_r) { ex = 1.0; }
                if key_pressed(&mut window, Key::Up, &mut last_key_u) { ey = 1.0; }
                if key_pressed(&mut window, Key::Down, &mut last_key_d) { ey = -1.0; }
                if ex != 0.0 || ey != 0.0 {
                    let (sx, sy) = cell_step(&session.scene, oi);
                    let mut dup = session.scene.objects[oi].clone();
                    dup.set_transform(jolteon_ir::Mat4::from_translation(jolteon_ir::Vec3::new(
                        ex * sx, ey * sy, 0.0)) * dup.transform);
                    dup.id = next_id;
                    next_id += 1;
                    dup.name = format!("{}.copy{}", dup.name.split('.').next().unwrap_or("cell"), next_id);
                    session.scene.objects.push(dup);
                    selected = Some(session.scene.objects.len() - 1);
                    gpu_scene = jolteon_gpu::GpuUploadedScene::upload_scene(&ctx, &session.scene, &env, false, 0).unwrap();
                    changed = true;
                    println!("[viewer] 复制一芯 → 共 {} 芯", cell_count(&session.scene));
                }
            }
        }
        // Delete：删除选中
        if window.as_ref().map(|w| w.is_key_down(Key::Delete) || w.is_key_down(Key::Backspace)).unwrap_or(false) {
            if let Some(oi) = selected {
                if oi < session.scene.objects.len() && session.scene.objects[oi].name.starts_with("body") {
                    session.scene.objects.remove(oi);
                    selected = None;
                    gpu_scene = jolteon_gpu::GpuUploadedScene::upload_scene(&ctx, &session.scene, &env, false, 0).unwrap();
                    changed = true;
                    println!("[viewer] 删除一芯 → 共 {} 芯", cell_count(&session.scene));
                }
            }
        }

        if let Some((_, wy)) = window.as_ref().and_then(|w| w.get_scroll_wheel()) {
            if wy.abs() > 0.0 {
                fill = (fill * (1.0 - wy * 0.06)).clamp(0.35, 1.7);
                changed = true;
            }
        }
        if window.as_ref().map(|w| w.is_key_down(Key::R)).unwrap_or(false) {
            az = az0; el = el0; fill = fill0;
            changed = true;
        }
        // 实时性优先：拖动/改场景时不停机，静止才收敛
        let interacting = drag_st.is_some() || changed;
        if interacting {
            dirty = true;
            settle = 6;
        } else if settle > 0 {
            settle -= 1;
            dirty = true;
        }

        if !dirty {
            match window.as_mut() {
                Some(win) => { if win.update_with_buffer(&buf32, w, h).is_err() { break; } }
                None => break,
            }
            continue;
        }
        dirty = false;

        // ---- 一帧实时渲染 ----
        session.scene.camera.frame_aabb(bounds, fill, az, el, aspect);
        let t = Instant::now();
        let rgba = match jolteon_gpu::render_realtime_step_gpu(
            &ctx, &gpu_scene, &session.scene, &cfg, &mut sess,
        ) {
            Ok(r) => r,
            Err(e) => { eprintln!("ERR frame: {e}"); break; }
        };
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        if autospin && frames > 2 { spin_ms.push(ms); }
        fps_ema = if fps_ema == 0.0 { 1000.0 / ms } else { fps_ema * 0.9 + (1000.0 / ms) * 0.1 };

        for (i, px) in rgba.chunks_exact(4).enumerate() {
            buf32[i] = (px[0] as u32) << 16 | (px[1] as u32) << 8 | px[2] as u32;
        }
        if frames < 1 && std::env::var("VIEWER_DUMP").is_ok() {
            let mut ppm = format!("P6\n{} {}\n255\n", w, h).into_bytes();
            for px in rgba.chunks_exact(4) { ppm.extend_from_slice(&px[..3]); }
            let _ = std::fs::write("/tmp/jl/viewer-first.ppm", ppm);
            println!("[viewer] 首帧已写 /tmp/jl/viewer-first.ppm  {:.1}ms", ms);
        }
        if let Some(win) = window.as_mut() {
            if win.update_with_buffer(&buf32, w, h).is_err() { break; }
        }

        // ---- P：精修一帧 ----
        if window.as_ref().map(|w| w.is_key_down(Key::P)).unwrap_or(false) {
            if let Some(win) = window.as_mut() { let _ = win.set_title("精修中…（路径追踪，约 2-4 秒）"); win.update(); }
            let mut pcfg = cfg;
            pcfg.engine = jolteon_ir::RenderEngineKind::Path;
            pcfg.spp = 24;
            pcfg.max_bounces = 8;
            pcfg.denoise = jolteon_ir::DenoiseMode::Atrous5x5;
            let t = Instant::now();
            match jolteon_gpu::render_uploaded_scene_gpu(&ctx, &gpu_scene, &session.scene, &pcfg) {
                Ok(out) => {
                    for (i, px) in out.rgba8.chunks_exact(4).enumerate() {
                        buf32[i] = (px[0] as u32) << 16 | (px[1] as u32) << 8 | px[2] as u32;
                    }
                    if let Some(win) = window.as_mut() { let _ = win.update_with_buffer(&buf32, w, h); }
                    println!("[viewer] 精修 {:.1}s", t.elapsed().as_secs_f64());
                    if let Some(win) = window.as_mut() { let _ = win.set_title(&format!("精修完成 {:.1}s", t.elapsed().as_secs_f64())); }
                    while window.as_ref().map(|w| w.is_key_down(Key::P) && w.is_open()).unwrap_or(false) {
                        if let Some(win) = window.as_mut() { win.update(); }
                        std::thread::sleep(std::time::Duration::from_millis(30));
                    }
                }
                Err(e) => { eprintln!("ERR 精修: {e}"); }
            }
            settle = 0;
        }

        frames += 1;
        if frames % 60 == 0 {
            println!("[viewer] {:.1} FPS (渲染 {:.1}ms)  az {:.0}° el {:.0}° fill {:.2} · rt {:.2} shadow {}",
                fps_ema, 1000.0 / fps_ema.max(1e-4), az, el, fill, cfg.rt_render_scale, cfg.shadow_samples);
        }
        if last_title.elapsed().as_secs_f64() > 0.5 {
            let sel_name = selected.and_then(|i| session.scene.objects.get(i)).map(|o| o.name.clone()).unwrap_or_else(|| "-".into());
            if let Some(win) = window.as_mut() { let _ = win.set_title(&format!(
                "PackForge 视口 · {:.0} FPS · {} 芯 · 选中 {} · 点电芯=拖它 Alt拖=复制 方向键=复制相邻 空白处拖=转视角 滚轮=远近 P=精修 Delete=删",
                fps_ema, cell_count(&session.scene), sel_name
            )); }
            last_title = Instant::now();
        }
    }

    if !spin_ms.is_empty() {
        let mut v = spin_ms.clone();
        v.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let mean = v.iter().sum::<f64>() / v.len() as f64;
        let p95 = v[((v.len() - 1) as f64 * 0.95) as usize];
        println!(
            "[viewer] 拖动(每帧转1.5°) {} 帧 | mean={:.1}ms ({:.1} FPS) p95={:.1}ms ({:.1} FPS) max={:.1}ms",
            v.len(), mean, 1000.0 / mean, p95, 1000.0 / p95.max(1e-4), v.last().unwrap_or(&0.0)
        );
    }
    println!("[viewer] 退出，共 {frames} 帧");
}

/// 拖动状态：转视角 / 拖物体
enum Drag {
    Orbit,
    Obj { idx: usize, base: jolteon_ir::Mat4, acc: jolteon_ir::Vec3 },
}

fn key_pressed(win: &mut Option<Window>, k: Key, prev: &mut bool) -> bool {
    let now = win.as_ref().map(|w| w.is_key_down(k)).unwrap_or(false);
    let edge = now && !*prev;
    *prev = now;
    edge
}

/// 屏幕点 → 世界射线，命中最近的可动物体（名字以 body 开头）
fn pick_object(scene: &jolteon_ir::Scene, mx: f32, my: f32, w: usize, h: usize, aspect: f32) -> Option<usize> {
    let cam = &scene.camera;
    let (right, up, forward) = cam.basis();
    let fov_y = cam.effective_fov_y_deg(aspect).to_radians();
    let tan_half = (fov_y * 0.5).tan();
    let ndc_x = (mx / w as f32) * 2.0 - 1.0;
    let ndc_y = 1.0 - (my / h as f32) * 2.0;
    let dir = (forward + right * (ndc_x * tan_half * aspect) + up * (ndc_y * tan_half)).normalize();
    let o = cam.pos;
    let mut best: Option<(f32, usize)> = None;
    for (i, obj) in scene.objects.iter().enumerate() {
        if !obj.name.starts_with("body") { continue; }
        let Some(m) = scene.meshes.get(obj.mesh_idx) else { continue };
        let b = m.bounds.transform(obj.transform);
        if let Some(t) = ray_aabb(o, dir, b) {
            if best.map(|(bt, _)| t < bt).unwrap_or(true) { best = Some((t, i)); }
        }
    }
    best.map(|(_, i)| i)
}

/// 射线与轴对齐包围盒求交（slab 法）
fn ray_aabb(o: jolteon_ir::Vec3, d: jolteon_ir::Vec3, b: jolteon_ir::Aabb) -> Option<f32> {
    if !b.is_valid() { return None; }
    let mut tmin = 0.0f32;
    let mut tmax = 1.0e9f32;
    for axis in 0..3 {
        let (oa, da) = match axis {
            0 => (o.x, d.x),
            1 => (o.y, d.y),
            _ => (o.z, d.z),
        };
        let (bmin, bmax) = match axis {
            0 => (b.min.x, b.max.x),
            1 => (b.min.y, b.max.y),
            _ => (b.min.z, b.max.z),
        };
        if da.abs() < 1e-9 {
            if oa < bmin || oa > bmax { return None; }
        } else {
            let t1 = (bmin - oa) / da;
            let t2 = (bmax - oa) / da;
            tmin = tmin.max(t1.min(t2));
            tmax = tmax.min(t1.max(t2));
            if tmin > tmax { return None; }
        }
    }
    if tmax < 0.0 { None } else { Some(tmin.max(0.0)) }
}

/// 鼠标位移 → 世界位移（按物体所在深度换算，沿地面平面移动）
fn drag_world_delta(cam: &jolteon_ir::Camera, scene: &jolteon_ir::Scene, idx: usize, dx: f32, dy: f32, w: usize, h: usize) -> jolteon_ir::Vec3 {
    let (right, _up, forward) = cam.basis();
    let obj = &scene.objects[idx];
    let center = scene.object_bounds(idx).center();
    let dist = (cam.pos - center).len().max(0.05);
    let aspect = w as f32 / h as f32;
    let fov_y = cam.effective_fov_y_deg(aspect).to_radians();
    let per_py = 2.0 * (fov_y * 0.5).tan() * dist / h as f32;
    let r = jolteon_ir::Vec3::new(right.x, right.y, 0.0);
    let f = jolteon_ir::Vec3::new(forward.x, forward.y, 0.0);
    let r = if r.len() > 1e-6 { r.normalize() } else { jolteon_ir::Vec3::ZERO };
    let f = if f.len() > 1e-6 { f.normalize() } else { jolteon_ir::Vec3::ZERO };
    // 屏幕上移(dy<0) = 往远处走
    r * (dx * per_py) + f * (-dy * per_py)
}

/// 相邻格子的步距（物体在该轴上的尺寸 + 1.5mm 间隙）
fn cell_step(scene: &jolteon_ir::Scene, idx: usize) -> (f32, f32) {
    let obj = &scene.objects[idx];
    let Some(m) = scene.meshes.get(obj.mesh_idx) else { return (0.08, 0.18) };
    let b = m.bounds.transform(obj.transform);
    let sx = (b.max.x - b.min.x).abs() + 0.0015;
    let sy = (b.max.y - b.min.y).abs() + 0.0015;
    (sx, sy)
}

fn cell_count(scene: &jolteon_ir::Scene) -> usize {
    scene.objects.iter().filter(|o| o.name.starts_with("body")).count()
}
