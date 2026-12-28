use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Emitter;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatamoshStudioRequest {
    /// "cut" | "bloom" | "transfer" | "bpm" | "vectors"
    pub mode: String,
    /// Path to staged temp file A (preferred, low RAM) or base64 fallback
    pub clip_a_path: Option<String>,
    pub clip_a_base64: Option<String>,
    pub clip_a_is_image: Option<bool>,
    /// Path to staged temp file B (for "cut" and "transfer")
    pub clip_b_path: Option<String>,
    pub clip_b_base64: Option<String>,
    /// For "bloom": "glide" | "bloom" | "echo"
    pub bloom_subtype: Option<String>,
    /// Exact timestamp in seconds where the bloom/glide starts
    pub at_sec: Option<f64>,
    /// Duration of the mosh effect in seconds (for cut/glide)
    pub duration_sec: Option<f64>,
    /// Repetition multiplier (1..16)
    pub repeat_factor: Option<u32>,
    /// Global project BPM (for "bpm" mode)
    pub bpm: Option<f64>,
    /// Beat interval: 0.5, 1, 2, 4 beats
    pub beat_division: Option<f64>,
    /// For "vectors" (FFglitch): "gravity" | "amplify" | "vortex" | "invert"
    pub vector_style: Option<String>,
    /// Strength 10..100 for vector/melt intensity
    pub strength: Option<u32>,
    /// Optional target width/height (even)
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// Fast preview mode: trims to 3.5s, ultrafast encode, no audio
    pub preview_mode: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatamoshStudioResult {
    pub out_path: String,
    pub size_bytes: u64,
    pub engine: String,
}

#[derive(Debug, Clone, Serialize)]
struct DatamoshProgressPayload {
    pct: u32,
    stage: String,
}

fn emit_progress(app: &tauri::AppHandle, pct: u32, stage: &str) {
    let _ = app.emit(
        "datamosh-progress",
        DatamoshProgressPayload {
            pct,
            stage: stage.to_string(),
        },
    );
}

/// Busca un binario empaquetado en `bin/` junto al ejecutable o en recursos de Tauri.
fn resolve_bundled_bin(app: &tauri::AppHandle, bin_name: &str) -> Option<PathBuf> {
    use tauri::Manager;
    let exe_name = if cfg!(target_os = "windows") {
        format!("{}.exe", bin_name)
    } else {
        bin_name.to_string()
    };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("bin").join(&exe_name));
        candidates.push(res_dir.join(&exe_name));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("bin").join(&exe_name));
            candidates.push(dir.join(&exe_name));
        }
    }
    for c in candidates {
        if c.is_file() {
            return Some(c);
        }
    }
    None
}

/// Separa un bitstream elemental MPEG-4 Part 2 (`.m4v`) en cabecera VOL y lista de VOPs `(tipo, bytes)`.
/// Tipo VOP (2 bits altos del byte tras `00 00 01 B6`): 0 = I-VOP, 1 = P-VOP, 2 = B-VOP.
/// También limpia cualquier cabecera VOL/VOS (`00 00 01 B0`/`B5`/`00`/`20`) que quede pegada al final de un VOP.
pub fn split_mpeg4_vops_clean(data: &[u8]) -> (Vec<u8>, Vec<(u8, Vec<u8>)>) {
    let mut positions: Vec<usize> = Vec::new();
    let mut i = 0usize;
    while i + 4 < data.len() {
        if data[i] == 0x00 && data[i + 1] == 0x00 && data[i + 2] == 0x01 && data[i + 3] == 0xB6 {
            positions.push(i);
            i += 4;
        } else {
            i += 1;
        }
    }
    if positions.is_empty() {
        return (data.to_vec(), Vec::new());
    }
    let header = data[..positions[0]].to_vec();
    let mut vops = Vec::with_capacity(positions.len());
    for idx in 0..positions.len() {
        let start = positions[idx];
        let end = if idx + 1 < positions.len() {
            positions[idx + 1]
        } else {
            data.len()
        };
        let vop_type = if start + 4 < end {
            (data[start + 4] >> 6) & 0x03
        } else {
            1
        };
        vops.push((vop_type, data[start..end].to_vec()));
    }
    (header, vops)
}

fn load_input_to_path(
    path_opt: &Option<String>,
    b64_opt: &Option<String>,
    dest: &Path,
) -> Result<(), String> {
    if let Some(p) = path_opt.as_ref().filter(|s| !s.trim().is_empty()) {
        let src = Path::new(p);
        if src.is_file() {
            fs::copy(src, dest).map_err(|e| format!("No se pudo copiar clip temporal: {}", e))?;
            return Ok(());
        }
    }
    if let Some(b64) = b64_opt.as_ref().filter(|s| !s.trim().is_empty()) {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|e| format!("Base64 inválido: {}", e))?;
        fs::write(dest, &bytes).map_err(|e| format!("No se pudo guardar clip: {}", e))?;
        return Ok(());
    }
    Err("Falta el clip de vídeo de entrada.".to_string())
}

fn build_ffglitch_script(style: &str, strength: u32) -> String {
    let mult = 1.0 + (strength.clamp(10, 100) as f64 / 35.0);
    match style {
        "amplify" => format!(
            r#"export function glitch_frame(frame) {{
  let mv = frame["mv"];
  if (!mv) return;
  let fwd = mv["forward"];
  if (!fwd) return;
  mv["overflow"] = "truncate";
  for (let i = 0; i < fwd.length; i++) {{
    let row = fwd[i];
    if (!row) continue;
    for (let j = 0; j < row.length; j++) {{
      let v = row[j];
      if (!v) continue;
      v[0] = Math.max(-60, Math.min(60, Math.round(v[0] * {mult:.2})));
      v[1] = Math.max(-60, Math.min(60, Math.round(v[1] * {mult:.2})));
    }}
  }}
}}
"#,
            mult = mult
        ),
        "vortex" => format!(
            r#"let frame_idx = 0;
export function glitch_frame(frame) {{
  frame_idx++;
  let mv = frame["mv"];
  if (!mv) return;
  let fwd = mv["forward"];
  if (!fwd) return;
  mv["overflow"] = "truncate";
  let rows = fwd.length;
  let s = {s:.2};
  for (let i = 0; i < rows; i++) {{
    let row = fwd[i];
    if (!row) continue;
    let cols = row.length;
    let dy = (i - rows * 0.5) / Math.max(1, rows);
    for (let j = 0; j < cols; j++) {{
      let v = row[j];
      if (!v) continue;
      let dx = (j - cols * 0.5) / Math.max(1, cols);
      v[0] = Math.max(-50, Math.min(50, Math.round(v[0] + (-dy * 18 * s))));
      v[1] = Math.max(-50, Math.min(50, Math.round(v[1] + (dx * 18 * s))));
    }}
  }}
}}
"#,
            s = strength.clamp(10, 100) as f64 / 50.0
        ),
        "invert" => format!(
            r#"export function glitch_frame(frame) {{
  let mv = frame["mv"];
  if (!mv) return;
  let fwd = mv["forward"];
  if (!fwd) return;
  mv["overflow"] = "truncate";
  for (let i = 0; i < fwd.length; i++) {{
    let row = fwd[i];
    if (!row) continue;
    for (let j = 0; j < row.length; j++) {{
      let v = row[j];
      if (!v) continue;
      v[0] = Math.max(-60, Math.min(60, Math.round(-v[0] * {mult:.2})));
      v[1] = Math.max(-60, Math.min(60, Math.round(-v[1] * {mult:.2})));
    }}
  }}
}}
"#,
            mult = mult
        ),
        // "gravity" (derretir hacia abajo por gravedad real de vectores)
        _ => format!(
            r#"let frame_idx = 0;
export function glitch_frame(frame) {{
  frame_idx++;
  let mv = frame["mv"];
  if (!mv) return;
  let fwd = mv["forward"];
  if (!fwd) return;
  mv["overflow"] = "truncate";
  let grav = {grav:.2};
  for (let i = 0; i < fwd.length; i++) {{
    let row = fwd[i];
    if (!row) continue;
    for (let j = 0; j < row.length; j++) {{
      let v = row[j];
      if (!v) continue;
      let wave = Math.sin(j * 0.35 + frame_idx * 0.14) * grav * 0.45;
      v[0] = Math.max(-50, Math.min(50, Math.round(v[0] + wave)));
      v[1] = Math.max(-50, Math.min(50, Math.round(v[1] - grav)));
    }}
  }}
}}
"#,
            grav = 2.0 + (strength.clamp(10, 100) as f64 / 100.0) * 10.0
        ),
    }
}

/// Neutraliza únicamente los macrobloques colapsados a verde neón en YUV
/// (cuando tanto U como V caen por debajo de 50 simultáneamente -> neutro 128).
const ANTI_GREEN_YUV_VF: &str =
    "geq=lum='lum(X,Y)':cb='if(lt(cb(X,Y),50)*lt(cr(X,Y),50),128,cb(X,Y))':cr='if(lt(cb(X,Y),50)*lt(cr(X,Y),50),128,cr(X,Y))'";

pub fn run_datamosh_studio(
    app: &tauri::AppHandle,
    ffmpeg: &Path,
    spawn_hidden: fn(&Path) -> std::process::Command,
    req: DatamoshStudioRequest,
) -> Result<DatamoshStudioResult, String> {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let job_dir = std::env::temp_dir().join(format!("monchi_mosh_studio_{}", ts));
    fs::create_dir_all(&job_dir).map_err(|e| format!("No se pudo crear dir temporal: {}", e))?;

    let out_dir = std::env::temp_dir().join("monchi_editor_staged");
    let _ = fs::create_dir_all(&out_dir);
    let final_out_path = out_dir.join(format!("datamosh_{}_{}.mp4", req.mode, ts));

    let in_a_ext = if req.clip_a_is_image.unwrap_or(false) { "png" } else { "mp4" };
    let in_a = job_dir.join(format!("clip_a.{}", in_a_ext));
    load_input_to_path(&req.clip_a_path, &req.clip_a_base64, &in_a)?;

    let target_w = req.width.unwrap_or(1080).clamp(360, 1920) & !1;
    let target_h = req.height.unwrap_or(1920).clamp(360, 1920) & !1;
    let scale_vf = format!(
        "scale={}:{}:force_original_aspect_ratio=increase,crop={}:{}",
        target_w, target_h, target_w, target_h
    );

    let is_preview = req.preview_mode.unwrap_or(false);
    let fps_str = if is_preview { "24" } else { "30" };
    let fps_f = if is_preview { 24.0 } else { 30.0 };
    let enc_preset = if is_preview { "ultrafast" } else { "veryfast" };
    let enc_crf = if is_preview { "24" } else { "19" };

    // Usar ffgac si está empaquetado para bloquear macrobloques I internos en P-frames
    let ffgac_opt = resolve_bundled_bin(app, "ffgac");

    // MODO 5: Vectores reales con FFglitch (ffgac + ffedit) si están empaquetados
    if req.mode == "vectors" {
        if let (Some(ffgac), Some(ffedit)) = (
            ffgac_opt.as_ref(),
            resolve_bundled_bin(app, "ffedit"),
        ) {
            emit_progress(app, 18, "Preparando vectores de movimiento reales (FFglitch)…");
            let mpg_in = job_dir.join("vec_in.avi");
            let mpg_out = job_dir.join("vec_out.avi");
            let script_path = job_dir.join("glitch_mv.js");

            let mut ffgac_args: Vec<String> = vec!["-y".into()];
            if is_preview {
                ffgac_args.extend(["-t".into(), "3.5".into()]);
            }
            ffgac_args.extend([
                "-i".into(),
                in_a.to_string_lossy().to_string(),
                "-an".into(),
                "-vf".into(),
                scale_vf.clone(),
                "-r".into(),
                fps_str.into(),
                "-c:v".into(),
                "mpeg4".into(),
                "-pix_fmt".into(),
                "yuv420p".into(),
                "-mpv_flags".into(),
                "+nopimb+forcemv".into(),
                "-qscale:v".into(),
                "2".into(),
                "-g".into(),
                "max".into(),
                "-sc_threshold".into(),
                "max".into(),
                "-bf".into(),
                "0".into(),
                mpg_in.to_string_lossy().to_string(),
            ]);

            let st1 = spawn_hidden(ffgac)
                .args(&ffgac_args)
                .output()
                .map_err(|e| format!("Error lanzando ffgac: {}", e))?;

            if !st1.status.success() {
                let _ = fs::remove_dir_all(&job_dir);
                return Err(format!(
                    "ffgac falló preparando vectores: {}",
                    String::from_utf8_lossy(&st1.stderr)
                ));
            }

            let style = req.vector_style.as_deref().unwrap_or("gravity");
            let js = build_ffglitch_script(style, req.strength.unwrap_or(65));
            fs::write(&script_path, js)
                .map_err(|e| format!("Error escribiendo script FFglitch: {}", e))?;

            emit_progress(app, 55, "Editando vectores de movimiento en bitstream…");
            let st2 = spawn_hidden(&ffedit)
                .args([
                    "-i",
                    &mpg_in.to_string_lossy(),
                    "-f",
                    "mv",
                    "-s",
                    &script_path.to_string_lossy(),
                    "-o",
                    &mpg_out.to_string_lossy(),
                ])
                .output()
                .map_err(|e| format!("Error lanzando ffedit: {}", e))?;

            if !st2.status.success() || !mpg_out.is_file() {
                let _ = fs::remove_dir_all(&job_dir);
                return Err(format!(
                    "ffedit falló editando vectores: {}",
                    String::from_utf8_lossy(&st2.stderr)
                ));
            }

            emit_progress(app, 82, "Horneando MP4 H.264 limpio…");
            let mut remux_args: Vec<String> = vec![
                "-y".into(),
                "-ec".into(),
                "favor_inter".into(),
                "-err_detect".into(),
                "ignore_err".into(),
                "-i".into(),
                mpg_out.to_string_lossy().to_string(),
            ];
            if !is_preview {
                remux_args.extend([
                    "-i".into(),
                    in_a.to_string_lossy().to_string(),
                    "-map".into(),
                    "0:v:0".into(),
                    "-map".into(),
                    "1:a:0?".into(),
                    "-c:a".into(),
                    "aac".into(),
                    "-b:a".into(),
                    "192k".into(),
                    "-shortest".into(),
                ]);
            } else {
                remux_args.push("-an".into());
            }
            remux_args.extend([
                "-vf".into(),
                ANTI_GREEN_YUV_VF.into(),
                "-c:v".into(),
                "libx264".into(),
                "-preset".into(),
                enc_preset.into(),
                "-crf".into(),
                enc_crf.into(),
                "-pix_fmt".into(),
                "yuv420p".into(),
                "-movflags".into(),
                "+faststart".into(),
                final_out_path.to_string_lossy().to_string(),
            ]);
            let remux = spawn_hidden(ffmpeg)
                .args(&remux_args)
                .output()
                .map_err(|e| format!("Error horneando MP4 FFglitch: {}", e))?;

            if remux.status.success() && final_out_path.is_file() {
                let size_bytes = fs::metadata(&final_out_path).map(|m| m.len()).unwrap_or(0);
                let _ = fs::remove_dir_all(&job_dir);
                emit_progress(app, 100, "Datamosh de vectores listo");
                return Ok(DatamoshStudioResult {
                    out_path: final_out_path.to_string_lossy().to_string(),
                    size_bytes,
                    engine: "FFglitch (vectores reales)".to_string(),
                });
            }
            let _ = fs::remove_dir_all(&job_dir);
            return Err(format!(
                "FFmpeg falló al hornear MP4 FFglitch: {}",
                String::from_utf8_lossy(&remux.stderr)
            ));
        }
    }

    // MODOS 1..4 (y fallback de vectors): Cirugía real de paquetes MPEG-4 Part 2 (0 B-frames, 0 I-frames extra)
    let encoder_bin: &Path = ffgac_opt.as_deref().unwrap_or(ffmpeg);
    let use_ffgac_flags = ffgac_opt.is_some();

    emit_progress(app, 15, "Codificando Clip A a paquetes MPEG-4…");
    let m4v_a = job_dir.join("clip_a.m4v");
    let mode_str = req.mode.as_str();
    let cut_a_start = if mode_str == "cut" && !req.clip_a_is_image.unwrap_or(false) {
        (req.at_sec.unwrap_or(1.2) - 1.2).max(0.0)
    } else {
        0.0
    };
    let mut args_a: Vec<String> = vec!["-y".into()];
    if req.clip_a_is_image.unwrap_or(false) {
        args_a.extend(["-loop".into(), "1".into(), "-t".into(), "0.5".into()]);
    } else if mode_str == "cut" {
        if cut_a_start > 0.02 {
            args_a.extend(["-ss".into(), format!("{:.3}", cut_a_start)]);
        }
        let dur_a = req.at_sec.map(|t| (t - cut_a_start).clamp(0.4, 3.0)).unwrap_or(1.2);
        args_a.extend(["-t".into(), format!("{:.3}", dur_a)]);
    } else if is_preview {
        args_a.extend(["-t".into(), "3.5".into()]);
    }
    args_a.extend([
        "-i".into(),
        in_a.to_string_lossy().to_string(),
        "-an".into(),
        "-vf".into(),
        scale_vf.clone(),
        "-r".into(),
        fps_str.into(),
        "-c:v".into(),
        "mpeg4".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-bf".into(),
        "0".into(),
    ]);
    if use_ffgac_flags {
        args_a.extend([
            "-mpv_flags".into(),
            "+nopimb+forcemv".into(),
            "-g".into(),
            "max".into(),
            "-sc_threshold".into(),
            "max".into(),
        ]);
    } else {
        args_a.extend([
            "-g".into(),
            "9999".into(),
            "-sc_threshold".into(),
            "1000000000".into(),
        ]);
    }
    args_a.extend([
        "-q:v".into(),
        if is_preview { "4".into() } else { "2".into() },
        "-f".into(),
        "m4v".into(),
        m4v_a.to_string_lossy().to_string(),
    ]);

    let status_a = spawn_hidden(encoder_bin)
        .args(&args_a)
        .output()
        .map_err(|e| format!("Error ejecutando codificador en Clip A: {}", e))?;
    if !status_a.status.success() {
        let _ = fs::remove_dir_all(&job_dir);
        return Err(format!(
            "FFmpeg falló preparando Clip A: {}",
            String::from_utf8_lossy(&status_a.stderr)
        ));
    }

    let raw_a = fs::read(&m4v_a).map_err(|e| format!("No se pudo leer m4v A: {}", e))?;
    let (header_a, vops_a) = split_mpeg4_vops_clean(&raw_a);
    if vops_a.is_empty() {
        let _ = fs::remove_dir_all(&job_dir);
        return Err("No se encontraron paquetes VOP en Clip A.".to_string());
    }

    let mut out_stream: Vec<u8> = Vec::with_capacity(raw_a.len() * 2);
    out_stream.extend_from_slice(&header_a);

    let repeat_factor = req.repeat_factor.unwrap_or(4).clamp(1, 20) as usize;

    if mode_str == "cut" || mode_str == "transfer" {
        emit_progress(app, 42, "Codificando Clip B a paquetes P-frame…");
        let in_b = job_dir.join("clip_b.mp4");
        load_input_to_path(&req.clip_b_path, &req.clip_b_base64, &in_b)?;
        let m4v_b = job_dir.join("clip_b.m4v");

        let mut args_b: Vec<String> = vec!["-y".into()];
        if is_preview {
            args_b.extend(["-t".into(), "3.5".into()]);
        }
        args_b.extend([
            "-i".into(),
            in_b.to_string_lossy().to_string(),
            "-an".into(),
            "-vf".into(),
            scale_vf.clone(),
            "-r".into(),
            fps_str.into(),
            "-c:v".into(),
            "mpeg4".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-bf".into(),
            "0".into(),
        ]);
        if use_ffgac_flags {
            args_b.extend([
                "-mpv_flags".into(),
                "+nopimb+forcemv".into(),
                "-g".into(),
                "max".into(),
                "-sc_threshold".into(),
                "max".into(),
            ]);
        } else {
            args_b.extend([
                "-g".into(),
                "9999".into(),
                "-sc_threshold".into(),
                "1000000000".into(),
            ]);
        }
        args_b.extend([
            "-q:v".into(),
            if is_preview { "4".into() } else { "2".into() },
            "-f".into(),
            "m4v".into(),
            m4v_b.to_string_lossy().to_string(),
        ]);

        let status_b = spawn_hidden(encoder_bin)
            .args(&args_b)
            .output()
            .map_err(|e| format!("Error ejecutando codificador en Clip B: {}", e))?;
        if !status_b.status.success() {
            let _ = fs::remove_dir_all(&job_dir);
            return Err(format!(
                "FFmpeg falló preparando Clip B: {}",
                String::from_utf8_lossy(&status_b.stderr)
            ));
        }

        let raw_b = fs::read(&m4v_b).map_err(|e| format!("No se pudo leer m4v B: {}", e))?;
        let (_header_b, vops_b) = split_mpeg4_vops_clean(&raw_b);
        if vops_b.is_empty() {
            let _ = fs::remove_dir_all(&job_dir);
            return Err("No se encontraron paquetes VOP en Clip B.".to_string());
        }

        emit_progress(app, 64, "Aplicando cirugía de paquetes I/P…");
        if mode_str == "transfer" {
            let keep_a = if req.clip_a_is_image.unwrap_or(false) {
                3
            } else {
                vops_a.len().min(8)
            };
            for (idx, (vtype, bytes)) in vops_a.iter().take(keep_a).enumerate() {
                if idx == 0 || *vtype != 0 {
                    out_stream.extend_from_slice(bytes);
                }
            }
            for (vtype, bytes) in &vops_b {
                if *vtype != 0 {
                    for _ in 0..repeat_factor.min(4) {
                        out_stream.extend_from_slice(bytes);
                    }
                }
            }
        } else {
            // Corte A -> B en el punto at_sec elegido: conservar el tramo preparado de A y entrar a B SIN su I-frame
            for (idx, (vtype, bytes)) in vops_a.iter().enumerate() {
                if idx == 0 || *vtype != 0 {
                    out_stream.extend_from_slice(bytes);
                }
            }
            let dur_frames = (req.duration_sec.unwrap_or(2.0).clamp(0.4, 8.0) * fps_f).round() as usize;
            let mut written_b = 0usize;
            for (idx, (vtype, bytes)) in vops_b.iter().enumerate() {
                if *vtype == 0 {
                    continue;
                }
                let reps = if idx <= 6 && repeat_factor > 1 {
                    repeat_factor.min(4)
                } else {
                    1
                };
                for _ in 0..reps {
                    out_stream.extend_from_slice(bytes);
                    written_b += 1;
                    if written_b >= dur_frames {
                        break;
                    }
                }
                if written_b >= dur_frames {
                    break;
                }
            }
        }
    } else if mode_str == "bpm" {
        emit_progress(app, 58, "Sincronizando ráfagas P-frame al BPM…");
        let bpm = req.bpm.unwrap_or(140.0).clamp(50.0, 240.0);
        let div = req.beat_division.unwrap_or(1.0).clamp(0.25, 4.0);
        let frames_per_pulse = (((60.0 / bpm) * div) * fps_f).round().max(4.0) as usize;
        for (idx, (vtype, bytes)) in vops_a.iter().enumerate() {
            if idx == 0 {
                out_stream.extend_from_slice(bytes);
                continue;
            }
            if *vtype == 0 {
                continue;
            }
            out_stream.extend_from_slice(bytes);
            if idx % frames_per_pulse == 0 || (idx > 1 && idx % frames_per_pulse == 1) {
                for _ in 0..repeat_factor.min(6) {
                    out_stream.extend_from_slice(bytes);
                }
            }
        }
    } else {
        // "bloom" (glide / bloom / echo) o fallback de "vectors"
        emit_progress(app, 58, "Aplicando Bloom / Deslizar en paquetes P-frame…");
        let subtype = req.bloom_subtype.as_deref().unwrap_or("bloom");
        let max_at = vops_a.len().saturating_sub(4).max(1);
        let desired = (req.at_sec.unwrap_or(0.5) * fps_f).round() as usize;
        let at_frame = if is_preview && desired >= max_at {
            (vops_a.len() / 3).clamp(1, max_at)
        } else {
            desired.clamp(1, max_at)
        };
        let stretch_frames = (req.duration_sec.unwrap_or(1.5).clamp(0.3, 6.0) * fps_f).round() as usize;

        for (idx, (vtype, bytes)) in vops_a.iter().enumerate() {
            if idx == 0 {
                out_stream.extend_from_slice(bytes);
                continue;
            }
            if *vtype == 0 {
                continue;
            }
            out_stream.extend_from_slice(bytes);

            if subtype == "glide" && idx == at_frame {
                for _ in 0..stretch_frames.min(120) {
                    out_stream.extend_from_slice(bytes);
                }
            } else if subtype == "echo" && idx == at_frame {
                let win_end = (at_frame + 6).min(vops_a.len());
                for _ in 0..repeat_factor.min(8) {
                    for (wt, wb) in &vops_a[at_frame..win_end] {
                        if *wt != 0 {
                            out_stream.extend_from_slice(wb);
                        }
                    }
                }
            } else if subtype != "glide" && subtype != "echo" && idx >= at_frame && idx < at_frame + 3 {
                for _ in 0..repeat_factor.min(10) {
                    out_stream.extend_from_slice(bytes);
                }
            }
        }
    }

    let mosh_m4v = job_dir.join("moshed.m4v");
    fs::write(&mosh_m4v, &out_stream)
        .map_err(|e| format!("No se pudo escribir bitstream moshed: {}", e))?;

    emit_progress(app, 82, "Horneando MP4 H.264 compatible…");
    let mut remux_args: Vec<String> = vec![
        "-y".into(),
        "-ec".into(),
        "favor_inter".into(),
        "-err_detect".into(),
        "ignore_err".into(),
        "-r".into(),
        fps_str.into(),
        "-i".into(),
        mosh_m4v.to_string_lossy().to_string(),
    ];
    if !is_preview {
        if cut_a_start > 0.02 {
            remux_args.extend(["-ss".into(), format!("{:.3}", cut_a_start)]);
        }
        remux_args.extend([
            "-i".into(),
            in_a.to_string_lossy().to_string(),
            "-map".into(),
            "0:v:0".into(),
            "-map".into(),
            "1:a:0?".into(),
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            "192k".into(),
            "-shortest".into(),
        ]);
    } else {
        remux_args.push("-an".into());
    }
    remux_args.extend([
        "-vf".into(),
        ANTI_GREEN_YUV_VF.into(),
        "-c:v".into(),
        "libx264".into(),
        "-preset".into(),
        enc_preset.into(),
        "-crf".into(),
        enc_crf.into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-movflags".into(),
        "+faststart".into(),
        final_out_path.to_string_lossy().to_string(),
    ]);

    let remux = spawn_hidden(ffmpeg)
        .args(&remux_args)
        .output()
        .map_err(|e| format!("Error horneando MP4 moshed: {}", e))?;

    if !remux.status.success() || !final_out_path.is_file() {
        let _ = fs::remove_dir_all(&job_dir);
        return Err(format!(
            "FFmpeg falló al exportar MP4 moshed: {}",
            String::from_utf8_lossy(&remux.stderr)
        ));
    }

    let size_bytes = fs::metadata(&final_out_path).map(|m| m.len()).unwrap_or(0);
    let _ = fs::remove_dir_all(&job_dir);
    emit_progress(app, 100, "Datamosh real listo");

    Ok(DatamoshStudioResult {
        out_path: final_out_path.to_string_lossy().to_string(),
        size_bytes,
        engine: if use_ffgac_flags {
            "FFglitch / MPEG-4 (sin macrobloques I)".to_string()
        } else {
            "FFmpeg MPEG-4 (paquetes reales)".to_string()
        },
    })
}
