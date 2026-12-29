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
    /// Optional trimmed range inside Clip A (seconds)
    pub clip_a_start_sec: Option<f64>,
    pub clip_a_duration_sec: Option<f64>,
    /// Path to staged temp file B (for "cut" and "transfer")
    pub clip_b_path: Option<String>,
    pub clip_b_base64: Option<String>,
    /// Optional trimmed range inside Clip B (seconds)
    pub clip_b_start_sec: Option<f64>,
    pub clip_b_duration_sec: Option<f64>,
    /// For "bloom": "glide" | "bloom" | "echo"
    pub bloom_subtype: Option<String>,
    /// Exact timestamp in seconds (relative to Clip A start) where cut/bloom/glide happens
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
    /// Fast preview mode: trims to ~3.5s window around at_sec, ultrafast encode, no audio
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
/// Recorta cualquier start-code no-VOP (`00 00 01 B0/B1/B2/B3/B5/00..2F`) pegado al final de un VOP
/// para evitar reinicios del decodificador y pantallas verdes al concatenar/repetir paquetes.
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
        let raw_end = if idx + 1 < positions.len() {
            positions[idx + 1]
        } else {
            data.len()
        };
        // Recortar en el primer start-code que NO sea un VOP (ej. 0xB1 fin de secuencia, 0xB3 GOV, 0xB0/0xB5/0x20 VOL)
        let mut end = raw_end;
        let mut j = start + 4;
        while j + 3 < raw_end {
            if data[j] == 0x00 && data[j + 1] == 0x00 && data[j + 2] == 0x01 {
                let code = data[j + 3];
                if code != 0xB6 {
                    end = j;
                    break;
                }
            }
            j += 1;
        }
        let vop_type = if start + 4 < end {
            (data[start + 4] >> 6) & 0x03
        } else {
            1
        };
        if end > start + 4 {
            vops.push((vop_type, data[start..end].to_vec()));
        }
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

/// Filtro rápido (~50× más rápido que geq) que neutraliza suavemente los macrobloques
/// colapsados a verde neón (U+V < 165) o magenta extremo (U+V > 355) en YUV420p sin tocar
/// los colores naturales del vídeo.
pub const ANTI_GREEN_LUT2_BODY: &str = "format=yuv420p,extractplanes=y+u+v[y][u][v];[u]split[ua][ub];[v]split[va][vb];[ua][va]lut2='if(lt(x+y,165),128+(x-128)*0.15,if(gt(x+y,355),128+(x-128)*0.35,x))'[u2];[vb][ub]lut2='if(lt(x+y,165),128+(x-128)*0.15,if(gt(x+y,355),128+(x-128)*0.35,x))'[v2];[y][u2][v2]mergeplanes=0x001020:yuv420p";

fn anti_green_filter_complex() -> String {
    format!("[0:v]{ANTI_GREEN_LUT2_BODY}[vout]")
}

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

    let in_a_is_img = req.clip_a_is_image.unwrap_or(false);
    let in_a_ext = if in_a_is_img { "png" } else { "mp4" };
    let in_a = job_dir.join(format!("clip_a.{}", in_a_ext));
    load_input_to_path(&req.clip_a_path, &req.clip_a_base64, &in_a)?;

    let target_w = req.width.unwrap_or(1080).clamp(360, 1920) & !1;
    let target_h = req.height.unwrap_or(1920).clamp(360, 1920) & !1;
    let is_preview = req.preview_mode.unwrap_or(false);
    let fps_str = if is_preview { "24" } else { "30" };
    let fps_f = if is_preview { 24.0 } else { 30.0 };
    let enc_preset = if is_preview { "ultrafast" } else { "veryfast" };
    let enc_crf = if is_preview { "24" } else { "19" };

    // Normalización estricta (SAR 1:1 + yuv420p + CFR) para evitar desajustes de cabecera VOL
    let scale_vf = format!(
        "scale={}:{}:force_original_aspect_ratio=increase,crop={}:{},setsar=1,format=yuv420p,fps={}",
        target_w, target_h, target_w, target_h, fps_str
    );

    // Rango recortado del Clip A (si viene de un clip de la timeline)
    let clip_a_trim_start = req.clip_a_start_sec.unwrap_or(0.0).max(0.0);
    let clip_a_trim_dur = req.clip_a_duration_sec.filter(|&d| d > 0.1);
    let clip_b_trim_start = req.clip_b_start_sec.unwrap_or(0.0).max(0.0);
    let clip_b_trim_dur = req.clip_b_duration_sec.filter(|&d| d > 0.1);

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

            let vec_dur = if is_preview {
                clip_a_trim_dur.map(|d| d.min(3.5)).unwrap_or(3.5)
            } else {
                clip_a_trim_dur.unwrap_or(0.0)
            };

            let mut ffgac_args: Vec<String> = vec!["-y".into()];
            if !in_a_is_img && clip_a_trim_start > 0.01 {
                ffgac_args.extend(["-ss".into(), format!("{:.3}", clip_a_trim_start)]);
            }
            ffgac_args.extend(["-i".into(), in_a.to_string_lossy().to_string()]);
            if vec_dur > 0.05 {
                ffgac_args.extend(["-t".into(), format!("{:.3}", vec_dur)]);
            }
            ffgac_args.extend([
                "-an".into(),
                "-vf".into(),
                scale_vf.clone(),
                "-c:v".into(),
                "mpeg4".into(),
                "-pix_fmt".into(),
                "yuv420p".into(),
                "-mpv_flags".into(),
                "+nopimb+forcemv".into(),
                "-qscale:v".into(),
                "3".into(),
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
                if clip_a_trim_start > 0.01 {
                    remux_args.extend(["-ss".into(), format!("{:.3}", clip_a_trim_start)]);
                }
                remux_args.extend([
                    "-i".into(),
                    in_a.to_string_lossy().to_string(),
                    "-filter_complex".into(),
                    anti_green_filter_complex(),
                    "-map".into(),
                    "[vout]".into(),
                    "-map".into(),
                    "1:a:0?".into(),
                    "-c:a".into(),
                    "aac".into(),
                    "-b:a".into(),
                    "192k".into(),
                    "-shortest".into(),
                ]);
            } else {
                remux_args.extend([
                    "-filter_complex".into(),
                    anti_green_filter_complex(),
                    "-map".into(),
                    "[vout]".into(),
                    "-an".into(),
                ]);
            }
            remux_args.extend([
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
    let mode_str = req.mode.as_str();
    let repeat_factor = req.repeat_factor.unwrap_or(4).clamp(1, 20) as usize;

    let mut out_stream: Vec<u8> = Vec::new();
    let mut audio_seek_a = clip_a_trim_start;

    if mode_str == "cut" || mode_str == "transfer" {
        // Codificación en UN SOLO PASE concatenando [va][vb] para garantizar 1 sola cabecera VOL idéntica
        // (cero desajustes de vop_time_increment_bits / SAR entre Clip A y Clip B -> cero pantalla verde).
        emit_progress(app, 22, "Codificando Clip A + B con cabecera MPEG-4 unificada…");
        let in_b = job_dir.join("clip_b.mp4");
        load_input_to_path(&req.clip_b_path, &req.clip_b_base64, &in_b)?;
        let m4v_ab = job_dir.join("clip_ab.m4v");

        let (start_a_abs, dur_a) = if in_a_is_img {
            (0.0, 0.3)
        } else if mode_str == "transfer" {
            (clip_a_trim_start, 0.35)
        } else {
            // Modo cut: ventana previa al segundo de corte at_sec (relativo al clip A)
            let rel_at = req.at_sec.unwrap_or(1.2).max(0.25);
            let rel_start = (rel_at - 1.2).max(0.0);
            let d = (rel_at - rel_start).clamp(0.35, 3.0);
            (clip_a_trim_start + rel_start, d)
        };
        audio_seek_a = start_a_abs;

        let dur_b_want = if mode_str == "cut" {
            req.duration_sec.unwrap_or(2.0).clamp(0.4, 8.0)
        } else if is_preview {
            3.2
        } else {
            clip_b_trim_dur.unwrap_or(8.0).clamp(0.5, 12.0)
        };
        let dur_b = match clip_b_trim_dur {
            Some(avail) => dur_b_want.min(avail).max(0.4),
            None => dur_b_want,
        };

        let a_frames = ((dur_a * fps_f).round() as usize).max(2);
        let fc = format!(
            "[0:v]{scale_vf},trim=duration={dur_a:.3},setpts=PTS-STARTPTS[va];[1:v]{scale_vf},trim=duration={dur_b:.3},setpts=PTS-STARTPTS[vb];[va][vb]concat=n=2:v=1:a=0[v]"
        );

        let mut args_ab: Vec<String> = vec!["-y".into()];
        if in_a_is_img {
            args_ab.extend(["-loop".into(), "1".into(), "-t".into(), format!("{:.3}", dur_a)]);
        } else if start_a_abs > 0.01 {
            args_ab.extend(["-ss".into(), format!("{:.3}", start_a_abs)]);
        }
        args_ab.extend(["-i".into(), in_a.to_string_lossy().to_string()]);

        if clip_b_trim_start > 0.01 {
            args_ab.extend(["-ss".into(), format!("{:.3}", clip_b_trim_start)]);
        }
        args_ab.extend([
            "-i".into(),
            in_b.to_string_lossy().to_string(),
            "-filter_complex".into(),
            fc,
            "-map".into(),
            "[v]".into(),
            "-an".into(),
            "-c:v".into(),
            "mpeg4".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-bf".into(),
            "0".into(),
            "-force_key_frames".into(),
            format!("expr:eq(n,0)+eq(n,{a_frames})"),
        ]);
        if use_ffgac_flags {
            args_ab.extend([
                "-mpv_flags".into(),
                "+nopimb+forcemv".into(),
                "-g".into(),
                "max".into(),
                "-sc_threshold".into(),
                "max".into(),
            ]);
        } else {
            args_ab.extend([
                "-g".into(),
                "9999".into(),
                "-sc_threshold".into(),
                "1000000000".into(),
            ]);
        }
        args_ab.extend([
            "-q:v".into(),
            if is_preview { "4".into() } else { "3".into() },
            "-f".into(),
            "m4v".into(),
            m4v_ab.to_string_lossy().to_string(),
        ]);

        let status_ab = spawn_hidden(encoder_bin)
            .args(&args_ab)
            .output()
            .map_err(|e| format!("Error ejecutando codificador A+B: {}", e))?;
        if !status_ab.status.success() {
            let _ = fs::remove_dir_all(&job_dir);
            return Err(format!(
                "FFmpeg falló preparando Clips A+B: {}",
                String::from_utf8_lossy(&status_ab.stderr)
            ));
        }

        let raw_ab = fs::read(&m4v_ab).map_err(|e| format!("No se pudo leer m4v A+B: {}", e))?;
        let (header_ab, vops_ab) = split_mpeg4_vops_clean(&raw_ab);
        if vops_ab.len() < 3 {
            let _ = fs::remove_dir_all(&job_dir);
            return Err("No se encontraron suficientes paquetes VOP en Clips A+B.".to_string());
        }

        emit_progress(app, 64, "Aplicando cirugía de paquetes I/P…");
        out_stream.reserve(raw_ab.len() * 2);
        out_stream.extend_from_slice(&header_ab);

        // Localizar el I-VOP del inicio de B (el primer I-VOP con idx > 0, o fallback a_frames)
        let b_iframe_idx = vops_ab
            .iter()
            .enumerate()
            .skip(1)
            .find(|(_, (vt, _))| *vt == 0)
            .map(|(idx, _)| idx)
            .unwrap_or_else(|| a_frames.min(vops_ab.len().saturating_sub(1)));

        if mode_str == "transfer" {
            let keep_a = if in_a_is_img { 3 } else { b_iframe_idx.min(8) };
            for (idx, (vtype, bytes)) in vops_ab.iter().take(keep_a).enumerate() {
                if idx == 0 || *vtype != 0 {
                    out_stream.extend_from_slice(bytes);
                }
            }
            for (vtype, bytes) in vops_ab.iter().skip(b_iframe_idx + 1) {
                if *vtype != 0 {
                    for _ in 0..repeat_factor.min(4) {
                        out_stream.extend_from_slice(bytes);
                    }
                }
            }
        } else {
            // Corte A -> B: conservar A entero y entrar a los P-frames de B omitiendo su I-frame
            for (idx, (vtype, bytes)) in vops_ab.iter().take(b_iframe_idx).enumerate() {
                if idx == 0 || *vtype != 0 {
                    out_stream.extend_from_slice(bytes);
                }
            }
            let dur_frames = (dur_b * fps_f).round() as usize;
            let mut written_b = 0usize;
            for (b_i, (vtype, bytes)) in vops_ab.iter().skip(b_iframe_idx + 1).enumerate() {
                if *vtype == 0 {
                    continue;
                }
                let reps = if b_i <= 5 && repeat_factor > 1 {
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
    } else {
        // Modos de 1 solo clip: "bloom" (glide/bloom/echo), "bpm", o fallback de "vectors"
        emit_progress(app, 18, "Codificando clip a paquetes MPEG-4…");
        let m4v_a = job_dir.join("clip_a.m4v");

        // En vista previa de "bloom", centrar la ventana de 3.5s alrededor de at_sec para ver el punto real
        let rel_at = req.at_sec.unwrap_or(0.5).max(0.05);
        let preview_rel_offset = if is_preview && mode_str == "bloom" && rel_at > 1.2 {
            (rel_at - 0.8).max(0.0)
        } else {
            0.0
        };
        let start_a_abs = clip_a_trim_start + preview_rel_offset;
        audio_seek_a = start_a_abs;

        let max_dur_a = if is_preview {
            clip_a_trim_dur
                .map(|d| (d - preview_rel_offset).max(0.4).min(3.5))
                .unwrap_or(3.5)
        } else {
            clip_a_trim_dur.unwrap_or(0.0)
        };

        let mut args_a: Vec<String> = vec!["-y".into()];
        if in_a_is_img {
            args_a.extend(["-loop".into(), "1".into(), "-t".into(), "0.5".into()]);
        } else if start_a_abs > 0.01 {
            args_a.extend(["-ss".into(), format!("{:.3}", start_a_abs)]);
        }
        args_a.extend(["-i".into(), in_a.to_string_lossy().to_string()]);
        if !in_a_is_img && max_dur_a > 0.05 {
            args_a.extend(["-t".into(), format!("{:.3}", max_dur_a)]);
        }
        args_a.extend([
            "-an".into(),
            "-vf".into(),
            scale_vf.clone(),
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
        // q:v 4 reduce residuos DCT de croma para evitar deriva a verde/magenta al repetir P-frames
        args_a.extend([
            "-q:v".into(),
            "4".into(),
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

        out_stream.reserve(raw_a.len() * 2);
        out_stream.extend_from_slice(&header_a);

        if mode_str == "bpm" {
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
            emit_progress(app, 58, "Aplicando Bloom / Deslizar en paquetes P-frame…");
            let subtype = req.bloom_subtype.as_deref().unwrap_or("bloom");
            let max_at = vops_a.len().saturating_sub(4).max(1);
            let effective_at = (rel_at - preview_rel_offset).max(0.05);
            let at_frame = ((effective_at * fps_f).round() as usize).clamp(1, max_at);
            let stretch_frames =
                (req.duration_sec.unwrap_or(1.5).clamp(0.3, 6.0) * fps_f).round() as usize;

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
                    for _ in 0..stretch_frames.min(100) {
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
                } else if subtype != "glide"
                    && subtype != "echo"
                    && idx >= at_frame
                    && idx < at_frame + 3
                {
                    for _ in 0..repeat_factor.min(10) {
                        out_stream.extend_from_slice(bytes);
                    }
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
    if !is_preview && !in_a_is_img {
        if audio_seek_a > 0.01 {
            remux_args.extend(["-ss".into(), format!("{:.3}", audio_seek_a)]);
        }
        remux_args.extend([
            "-i".into(),
            in_a.to_string_lossy().to_string(),
            "-filter_complex".into(),
            anti_green_filter_complex(),
            "-map".into(),
            "[vout]".into(),
            "-map".into(),
            "1:a:0?".into(),
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            "192k".into(),
            "-shortest".into(),
        ]);
    } else {
        remux_args.extend([
            "-filter_complex".into(),
            anti_green_filter_complex(),
            "-map".into(),
            "[vout]".into(),
            "-an".into(),
        ]);
    }
    remux_args.extend([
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
