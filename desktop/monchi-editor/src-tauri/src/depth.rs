use base64::Engine as _;
use ort::session::{builder::GraphOptimizationLevel, Session};
use ort::value::Tensor;
use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use tauri::Emitter;

const DEPTH_MODEL_URL: &str =
    "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model.onnx";
const DEPTH_MODEL_FILENAME: &str = "depth-anything-v2-small.onnx";
const INPUT_SIZE_IMAGE: usize = 518;
const INPUT_SIZE_VIDEO: usize = 392; // 28×14: ~2.3× más rápido en vídeo conservando nitidez real
const OUT_GRID_VIDEO: usize = 252;

static DEPTH_SESSION: Mutex<Option<(Session, String)>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize)]
pub struct NativeDepthResult {
    pub width: usize,
    pub height: usize,
    pub model_used: String,
    pub frame_count: usize,
    pub out_path: Option<String>,
    /// Legacy base64 list (empty when out_path binary file is written)
    pub frames_b64: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
struct DepthProgressPayload {
    pct: u32,
    stage: String,
}

fn emit_progress(app: &tauri::AppHandle, pct: u32, stage: &str) {
    let _ = app.emit(
        "depth-progress",
        DepthProgressPayload {
            pct,
            stage: stage.to_string(),
        },
    );
}

fn models_dir() -> PathBuf {
    let base = dirs::data_local_dir().unwrap_or_else(std::env::temp_dir);
    let dir = base.join("MonchiEditor").join("models");
    let _ = fs::create_dir_all(&dir);
    dir
}

/// Asegura que `bin/` (donde el instalador empaqueta DirectML.dll y onnxruntime.dll) esté en PATH/ORT_DYLIB_PATH.
fn register_bundled_dll_dir(app: &tauri::AppHandle) {
    use tauri::Manager;
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("bin"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("bin"));
            candidates.push(dir.to_path_buf());
        }
    }
    for dir in candidates {
        if dir.is_dir() {
            let ort_dll = dir.join("onnxruntime.dll");
            if ort_dll.exists() && std::env::var_os("ORT_DYLIB_PATH").is_none() {
                std::env::set_var("ORT_DYLIB_PATH", &ort_dll);
            }
            if let Some(existing_path) = std::env::var_os("PATH") {
                let mut paths: Vec<PathBuf> = std::env::split_paths(&existing_path).collect();
                if !paths.iter().any(|p| p == &dir) {
                    paths.insert(0, dir);
                    if let Ok(joined) = std::env::join_paths(paths) {
                        std::env::set_var("PATH", joined);
                    }
                }
            }
        }
    }
}

fn ensure_depth_model(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let model_path = models_dir().join(DEPTH_MODEL_FILENAME);
    if let Ok(meta) = fs::metadata(&model_path) {
        if meta.len() > 80_000_000 {
            return Ok(model_path);
        }
    }

    emit_progress(app, 2, "Descargando Depth Anything V2 (99 MB, solo la primera vez)…");
    let part_path = model_path.with_extension("onnx.part");

    let resp = ureq::get(DEPTH_MODEL_URL)
        .set("User-Agent", "MonchiEditor/1.4.3")
        .call()
        .map_err(|e| format!("No se pudo descargar el modelo Depth Anything V2: {}", e))?;

    let total_bytes: u64 = resp
        .header("content-length")
        .and_then(|s| s.parse().ok())
        .unwrap_or(99_060_839);

    let mut reader = resp.into_reader();
    let mut out = fs::File::create(&part_path)
        .map_err(|e| format!("No se pudo crear archivo de modelo: {}", e))?;

    let mut buf = vec![0u8; 256 * 1024];
    let mut downloaded: u64 = 0;
    let mut last_pct: u32 = 0;

    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("Error descargando modelo: {}", e))?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n])
            .map_err(|e| format!("Error guardando modelo: {}", e))?;
        downloaded += n as u64;
        let pct = ((downloaded.saturating_mul(30)) / total_bytes.max(1)).min(30) as u32;
        if pct > last_pct {
            last_pct = pct;
            let mb = downloaded as f64 / (1024.0 * 1024.0);
            let tot_mb = total_bytes as f64 / (1024.0 * 1024.0);
            emit_progress(
                app,
                2 + pct,
                &format!("Descargando Depth Anything V2 ({:.1}/{:.0} MB)…", mb, tot_mb),
            );
        }
    }
    out.flush().ok();
    drop(out);

    fs::rename(&part_path, &model_path)
        .map_err(|e| format!("No se pudo finalizar el modelo descargado: {}", e))?;
    Ok(model_path)
}

fn load_or_get_session(app: &tauri::AppHandle, model_path: &Path) -> Result<String, String> {
    let mut guard = DEPTH_SESSION
        .lock()
        .map_err(|_| "Bloqueo interno de sesión ONNX".to_string())?;
    if let Some((_, ref label)) = *guard {
        return Ok(label.clone());
    }

    register_bundled_dll_dir(app);

    let env = ort::init()
        .with_name("monchi-editor")
        .build()
        .map_err(|e| format!("Error inicializando entorno ONNX Runtime: {}", e))?;

    #[cfg(target_os = "windows")]
    {
        if let Ok(builder) = Session::builder(&env) {
            if let Ok(builder) = builder.with_optimization_level(GraphOptimizationLevel::Level3) {
                if let Ok(mut builder) =
                    builder.with_execution_providers([ort::ep::DirectML::default().build()])
                {
                    if let Ok(session) = builder.commit_from_file(model_path) {
                        let label = "Depth Anything V2 (GPU DirectML)".to_string();
                        *guard = Some((session, label.clone()));
                        return Ok(label);
                    }
                }
            }
        }
    }

    let session = Session::builder(&env)
        .map_err(|e| format!("Error inicializando ONNX Runtime: {}", e))?
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .map_err(|e| format!("Error configurando ONNX: {}", e))?
        .commit_from_file(model_path)
        .map_err(|e| format!("Error cargando modelo Depth Anything V2: {}", e))?;

    let label = "Depth Anything V2 (CPU nativo)".to_string();
    *guard = Some((session, label.clone()));
    Ok(label)
}

fn infer_depth_frame(rgb: &[u8], input_size: usize, target_grid: usize) -> Result<Vec<u8>, String> {
    let hw = input_size * input_size;
    if rgb.len() < hw * 3 {
        return Err("Frame RGB incompleto".into());
    }

    // Normalización ImageNet estándar de Depth Anything V2 en formato NCHW [1, 3, H, W]
    const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
    const STD: [f32; 3] = [0.229, 0.224, 0.225];
    let mut input = vec![0f32; 3 * hw];
    let (r_plane, rest) = input.split_at_mut(hw);
    let (g_plane, b_plane) = rest.split_at_mut(hw);

    for i in 0..hw {
        let j = i * 3;
        r_plane[i] = (rgb[j] as f32 / 255.0 - MEAN[0]) / STD[0];
        g_plane[i] = (rgb[j + 1] as f32 / 255.0 - MEAN[1]) / STD[1];
        b_plane[i] = (rgb[j + 2] as f32 / 255.0 - MEAN[2]) / STD[2];
    }

    let tensor = Tensor::from_array(([1usize, 3, input_size, input_size], input))
        .map_err(|e| format!("Error creando tensor ONNX: {}", e))?;

    let mut guard = DEPTH_SESSION
        .lock()
        .map_err(|_| "Bloqueo interno de sesión ONNX".to_string())?;
    let (session, _) = guard
        .as_mut()
        .ok_or_else(|| "Sesión ONNX no inicializada".to_string())?;

    let outputs = session
        .run(ort::inputs![tensor])
        .map_err(|e| format!("Error ejecutando inferencia Depth Anything V2: {}", e))?;

    let (shape, data) = outputs[0]
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("Error leyendo tensor de salida: {}", e))?;

    let dims: Vec<usize> = shape.iter().map(|&d| d.max(1) as usize).collect();
    let out_h = if dims.len() >= 2 { dims[dims.len() - 2] } else { input_size };
    let out_w = if dims.len() >= 1 { dims[dims.len() - 1] } else { input_size };

    // Normalizar rango float32 usando percentiles p1..p99.5 (evita outliers y conserva el detalle completo)
    let mut sample: Vec<f32> = data.iter().step_by(4).copied().filter(|v| v.is_finite()).collect();
    if sample.is_empty() {
        return Ok(vec![0u8; target_grid * target_grid]);
    }
    sample.sort_by(|a, b| a.total_cmp(b));
    let lo = sample[(sample.len() as f32 * 0.01) as usize];
    let hi = sample[((sample.len() as f32 * 0.995) as usize).min(sample.len() - 1)];
    let span = (hi - lo).max(1e-6);

    let mut out_u8 = vec![0u8; target_grid * target_grid];
    for ty in 0..target_grid {
        let sy = ((ty as f32 + 0.5) * (out_h as f32 / target_grid as f32) - 0.5)
            .clamp(0.0, (out_h - 1) as f32) as usize;
        let row_off = sy * out_w;
        for tx in 0..target_grid {
            let sx = ((tx as f32 + 0.5) * (out_w as f32 / target_grid as f32) - 0.5)
                .clamp(0.0, (out_w - 1) as f32) as usize;
            let raw = data[row_off + sx];
            let norm = ((raw - lo) / span).clamp(0.0, 1.0);
            out_u8[ty * target_grid + tx] = (norm * 255.0).round() as u8;
        }
    }
    Ok(out_u8)
}

pub fn run_native_depth(
    app: &tauri::AppHandle,
    ffmpeg_path: &Path,
    spawn_hidden: fn(&Path) -> std::process::Command,
    input_path: Option<&str>,
    input_base64: Option<&str>,
    kind: &str,
    fps: u32,
    duration_sec: Option<f32>,
) -> Result<NativeDepthResult, String> {
    let model_path = ensure_depth_model(app)?;
    emit_progress(app, 35, "Cargando Depth Anything V2 en GPU DirectML…");
    let model_used = load_or_get_session(app, &model_path)?;

    let tmp_dir = std::env::temp_dir().join("monchi_editor_depth");
    let _ = fs::create_dir_all(&tmp_dir);
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let ext = if kind == "image" { "png" } else { "mp4" };

    let (in_path, cleanup_in) = if let Some(p) = input_path.filter(|s| !s.trim().is_empty()) {
        (PathBuf::from(p), false)
    } else if let Some(b64) = input_base64.filter(|s| !s.trim().is_empty()) {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|e| format!("Error decodificando archivo para profundidad: {}", e))?;
        let p = tmp_dir.join(format!("depth_in_{}.{}", ts, ext));
        fs::write(&p, &bytes)
            .map_err(|e| format!("No se pudo escribir archivo temporal: {}", e))?;
        (p, true)
    } else {
        return Err("Falta archivo de entrada para calcular profundidad".into());
    };

    let is_image = kind == "image";
    let input_size = if is_image { INPUT_SIZE_IMAGE } else { INPUT_SIZE_VIDEO };
    let target_grid = if is_image { INPUT_SIZE_IMAGE } else { OUT_GRID_VIDEO };
    // FPS adaptativo para cubrir el 100% de la duración del vídeo sin cortar nunca a los 16s
    let max_frames: usize = 240;
    let safe_fps = fps.clamp(4, 12) as f32;
    let eff_fps = match duration_sec {
        Some(dur) if dur > 1.0 => (max_frames as f32 / dur).clamp(2.0, safe_fps),
        _ => safe_fps,
    };

    let vf = if is_image {
        format!("scale={}:{}:flags=bicubic", input_size, input_size)
    } else {
        format!("fps={:.3},scale={}:{}:flags=bicubic", eff_fps, input_size, input_size)
    };

    emit_progress(app, 40, &format!("Extrayendo fotogramas ({})…", model_used));

    let mut cmd = spawn_hidden(ffmpeg_path);
    cmd.args(["-y", "-i"])
        .arg(&in_path)
        .args(["-vf", &vf, "-vframes", if is_image { "1" } else { "300" }])
        .args(["-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("No se pudo lanzar FFmpeg para profundidad: {}", e))?;

    let mut total_est = if is_image {
        1usize
    } else {
        match duration_sec {
            Some(dur) if dur > 0.2 => ((dur * eff_fps).ceil() as usize).clamp(1, max_frames),
            _ => max_frames,
        }
    };

    let staged_dir = std::env::temp_dir().join("monchi_editor_staged");
    let _ = fs::create_dir_all(&staged_dir);
    let out_bin_path = staged_dir.join(format!("depth_u8_{}.bin", ts));
    let mut out_file = fs::File::create(&out_bin_path)
        .map_err(|e| format!("No se pudo crear archivo de mapa de profundidad: {}", e))?;

    let frame_bytes = input_size * input_size * 3;
    let mut buf = vec![0u8; frame_bytes];
    let mut frame_count = 0usize;

    if let Some(mut stdout) = child.stdout.take() {
        loop {
            let mut read_total = 0usize;
            while read_total < frame_bytes {
                match stdout.read(&mut buf[read_total..]) {
                    Ok(0) => break,
                    Ok(n) => read_total += n,
                    Err(_) => break,
                }
            }
            if read_total < frame_bytes {
                break;
            }
            let depth_u8 = infer_depth_frame(&buf, input_size, target_grid)?;
            out_file
                .write_all(&depth_u8)
                .map_err(|e| format!("Error guardando mapa de profundidad: {}", e))?;
            frame_count += 1;
            if frame_count > total_est {
                total_est = frame_count;
            }
            let pct = 42 + ((frame_count * 56) / total_est.max(1)) as u32;
            emit_progress(
                app,
                pct.min(99),
                &format!("{} · fotograma {}/{}", model_used, frame_count, total_est),
            );
        }
    }
    drop(out_file);
    let _ = child.wait();
    if cleanup_in {
        let _ = fs::remove_file(&in_path);
    }

    // Liberar la sesión ONNX/DirectML al terminar para no retener 500MB–1.5GB de RAM/VRAM en reposo
    if let Ok(mut guard) = DEPTH_SESSION.lock() {
        *guard = None;
    }

    if frame_count == 0 {
        let _ = fs::remove_file(&out_bin_path);
        return Err("FFmpeg no pudo extraer fotogramas del clip".into());
    }

    emit_progress(app, 100, "Mapa de profundidad 3D listo");
    Ok(NativeDepthResult {
        width: target_grid,
        height: target_grid,
        model_used,
        frame_count,
        out_path: Some(out_bin_path.to_string_lossy().to_string()),
        frames_b64: Vec::new(),
    })
}
