#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod datamosh;
mod depth;

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{BufReader, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, AtomicU32, Ordering},
    Arc, Mutex, OnceLock,
};
use std::thread;
use tauri::Manager;

#[derive(Debug, Clone, Serialize)]
struct DesktopCapabilities {
    is_desktop: bool,
    version: String,
    ffmpeg_available: bool,
    gpu_encoder: String,
    gpu_label: String,
}

#[derive(Debug, Clone, Serialize)]
struct UpdateInfo {
    has_update: bool,
    current_version: String,
    latest_version: String,
    download_url: Option<String>,
    release_url: Option<String>,
    notes: String,
}

#[derive(Debug, Clone, Serialize)]
struct LiveDatamoshSessionInfo {
    ws_url: String,
    width: u32,
    height: u32,
    codec: String,
    camera: String,
}

#[derive(Debug, Clone, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Debug, Clone, Deserialize)]
struct GithubRelease {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    assets: Vec<GithubAsset>,
}

static CACHED_CAPS: OnceLock<DesktopCapabilities> = OnceLock::new();

struct LiveMoshState {
    running: Arc<AtomicBool>,
    breaking: Arc<AtomicBool>,
    stretching: Arc<AtomicBool>,
    gliding: Arc<AtomicBool>,
    clean_requested: Arc<AtomicBool>,
    recording: Arc<AtomicBool>,
    stretch_factor: Arc<AtomicU32>,
    recorded_path: Arc<Mutex<Option<PathBuf>>>,
    children: Arc<Mutex<Vec<Child>>>,
}

impl LiveMoshState {
    fn new() -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
            breaking: Arc::new(AtomicBool::new(false)),
            stretching: Arc::new(AtomicBool::new(false)),
            gliding: Arc::new(AtomicBool::new(false)),
            clean_requested: Arc::new(AtomicBool::new(false)),
            recording: Arc::new(AtomicBool::new(false)),
            stretch_factor: Arc::new(AtomicU32::new(4)),
            recorded_path: Arc::new(Mutex::new(None)),
            children: Arc::new(Mutex::new(Vec::new())),
        }
    }

    fn stop(&self) {
        self.running.store(false, Ordering::SeqCst);
        self.recording.store(false, Ordering::SeqCst);
        if let Ok(mut guard) = self.children.lock() {
            for child in guard.iter_mut() {
                let _ = child.kill();
                let _ = child.wait();
            }
            guard.clear();
        }
    }
}

static LIVE_MOSH: OnceLock<LiveMoshState> = OnceLock::new();

fn live_mosh() -> &'static LiveMoshState {
    LIVE_MOSH.get_or_init(LiveMoshState::new)
}

fn spawn_hidden_cmd(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd
}

fn resolve_ffmpeg_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir
            .join("bin")
            .join(if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" });
        if bundled.is_file() {
            return Some(bundled);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let beside = dir
                .join("bin")
                .join(if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" });
            if beside.is_file() {
                return Some(beside);
            }
        }
    }
    let sys_name = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
    if Command::new(sys_name).arg("-version").output().is_ok() {
        return Some(PathBuf::from(sys_name));
    }
    None
}

fn probe_encoder(ffmpeg: &Path, encoder: &str) -> bool {
    let out = spawn_hidden_cmd(ffmpeg)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=black:s=128x128:d=0.1",
            "-c:v",
            encoder,
            "-frames:v",
            "1",
            "-f",
            "null",
            "-",
        ])
        .output();
    matches!(out, Ok(o) if o.status.success())
}

fn detect_capabilities(app: &tauri::AppHandle) -> DesktopCapabilities {
    if let Some(c) = CACHED_CAPS.get() {
        return c.clone();
    }
    let version = env!("CARGO_PKG_VERSION").to_string();
    let Some(ffmpeg) = resolve_ffmpeg_path(app) else {
        let caps = DesktopCapabilities {
            is_desktop: true,
            version,
            ffmpeg_available: false,
            gpu_encoder: "webcodecs".to_string(),
            gpu_label: "WebCodecs (FFmpeg no detectado)".to_string(),
        };
        let _ = CACHED_CAPS.set(caps.clone());
        return caps;
    };

    let candidates = [
        ("h264_nvenc", "NVIDIA NVENC (GPU)"),
        ("h264_amf", "AMD AMF (GPU)"),
        ("h264_qsv", "Intel QuickSync (GPU)"),
        ("libx264", "CPU x264 universal"),
    ];
    let mut chosen = ("libx264", "CPU x264 universal");
    for (enc, label) in candidates {
        if probe_encoder(&ffmpeg, enc) {
            chosen = (enc, label);
            break;
        }
    }

    let caps = DesktopCapabilities {
        is_desktop: true,
        version,
        ffmpeg_available: true,
        gpu_encoder: chosen.0.to_string(),
        gpu_label: chosen.1.to_string(),
    };
    let _ = CACHED_CAPS.set(caps.clone());
    caps
}

fn parse_semver(v: &str) -> (u32, u32, u32) {
    let clean = v.trim().trim_start_matches('v');
    let mut parts = clean.split('.').map(|s| s.parse::<u32>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

#[tauri::command]
fn get_desktop_capabilities(app: tauri::AppHandle) -> DesktopCapabilities {
    detect_capabilities(&app)
}

static SYSTEM_FONTS_CACHE: OnceLock<Vec<String>> = OnceLock::new();

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StagedFileResult {
    out_path: String,
    size_bytes: u64,
}

#[tauri::command]
async fn check_for_updates() -> Result<UpdateInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let current = env!("CARGO_PKG_VERSION").to_string();
        let resp = ureq::get("https://api.github.com/repos/monchi46/studio-hub/releases?per_page=50")
            .set("User-Agent", "Monchi-Editor-Updater")
            .set("Accept", "application/vnd.github+json")
            .call()
            .map_err(|e| match e {
                ureq::Error::Status(403, _) => {
                    "Límite horario de GitHub alcanzado. Inténtalo de nuevo en unos minutos.".to_string()
                }
                other => format!("No se pudo consultar GitHub Releases: {other}"),
            })?;

        let releases: Vec<GithubRelease> = resp
            .into_json()
            .map_err(|e| format!("Respuesta inválida de GitHub: {e}"))?;

        let latest = releases
            .into_iter()
            .filter(|r| r.tag_name.starts_with("monchi-editor-v"))
            .max_by_key(|r| parse_semver(r.tag_name.trim_start_matches("monchi-editor-v")));

        let Some(rel) = latest else {
            return Ok(UpdateInfo {
                has_update: false,
                current_version: current.clone(),
                latest_version: current,
                download_url: None,
                release_url: None,
                notes: String::new(),
            });
        };

        let latest_ver = rel
            .tag_name
            .trim_start_matches("monchi-editor-v")
            .trim_start_matches('v')
            .to_string();
        let has_update = parse_semver(&latest_ver) > parse_semver(&current);
        let download_url = rel
            .assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".exe"))
            .map(|a| a.browser_download_url.clone());

        Ok(UpdateInfo {
            has_update,
            current_version: current,
            latest_version: latest_ver,
            download_url,
            release_url: Some(rel.html_url),
            notes: rel.body.unwrap_or_default(),
        })
    })
    .await
    .map_err(|e| format!("Error comprobando actualizaciones: {e}"))?
}

#[tauri::command]
async fn install_update(app: tauri::AppHandle, download_url: String) -> Result<String, String> {
    if !download_url.starts_with("https://") {
        return Err("URL de actualización inválida".into());
    }
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let resp = ureq::get(&download_url)
            .set("User-Agent", "Monchi-Editor-Updater")
            .call()
            .map_err(|e| format!("Error descargando actualización: {e}"))?;

        let tmp_dir = std::env::temp_dir();
        let installer_path = tmp_dir.join("MonchiEditor-Update-Setup.exe");
        let mut reader = resp.into_reader();
        let mut file = fs::File::create(&installer_path)
            .map_err(|e| format!("No se pudo crear archivo temporal: {e}"))?;
        std::io::copy(&mut reader, &mut file)
            .map_err(|e| format!("Error guardando instalador: {e}"))?;
        drop(file);

        #[cfg(windows)]
        {
            let pid = std::process::id();
            let current_exe = std::env::current_exe()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            let helper_bat = tmp_dir.join("monchi_editor_update.bat");
            // Espera activamente a que el PID actual termine antes de lanzar NSIS /S (evita archivos bloqueados)
            let script = format!(
                "@echo off\r\n\
set /a tries=0\r\n\
:waitloop\r\n\
tasklist /FI \"PID eq {pid}\" 2>nul | find \"{pid}\" >nul\r\n\
if not errorlevel 1 (\r\n\
  set /a tries+=1\r\n\
  if %tries% LSS 40 (\r\n\
    timeout /t 1 /nobreak >nul\r\n\
    goto waitloop\r\n\
  )\r\n\
)\r\n\
\"{installer}\" /S\r\n\
if %errorlevel%==0 (\r\n\
  timeout /t 1 /nobreak >nul\r\n\
  if exist \"{exe}\" start \"\" \"{exe}\"\r\n\
)\r\n\
del \"%~f0\"\r\n",
                pid = pid,
                installer = installer_path.to_string_lossy(),
                exe = current_exe,
            );
            fs::write(&helper_bat, script)
                .map_err(|e| format!("No se pudo preparar instalador: {e}"))?;
            use std::os::windows::process::CommandExt;
            Command::new("cmd")
                .args(["/C", &helper_bat.to_string_lossy()])
                .creation_flags(0x08000000)
                .spawn()
                .map_err(|e| format!("No se pudo iniciar la actualización: {e}"))?;
            app_clone.exit(0);
        }

        #[cfg(not(windows))]
        {
            let _ = app_clone;
        }

        Ok(installer_path.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Error interno instalando actualización: {e}"))?
}

/// Detecta duración en segundos y presencia de pista de audio leyendo el stderr de `ffmpeg -i`.
fn probe_video_info(ffmpeg: &Path, path: &Path) -> (f64, bool) {
    let Ok(out) = spawn_hidden_cmd(ffmpeg)
        .args(["-hide_banner", "-i", path.to_str().unwrap_or_default()])
        .output()
    else {
        return (0.0, false);
    };
    let stderr = String::from_utf8_lossy(&out.stderr);
    let mut dur = 0.0;
    let mut has_audio = false;
    for line in stderr.lines() {
        if dur <= 0.0 {
            if let Some(idx) = line.find("Duration:") {
                let rest = line[idx + 9..].trim();
                if let Some(token) = rest.split(',').next() {
                    let parts: Vec<&str> = token.trim().split(':').collect();
                    if parts.len() == 3 {
                        if let (Ok(h), Ok(m), Ok(s)) = (
                            parts[0].parse::<f64>(),
                            parts[1].parse::<f64>(),
                            parts[2].parse::<f64>(),
                        ) {
                            dur = h * 3600.0 + m * 60.0 + s;
                        }
                    }
                }
            }
        }
        if line.contains("Audio:") {
            has_audio = true;
        }
    }
    (dur, has_audio)
}

fn run_reverse_ffmpeg(
    ffmpeg: &Path,
    src: &Path,
    start_sec: Option<f64>,
    duration_sec: Option<f64>,
    encoder: &str,
    with_audio: bool,
    dst: &Path,
) -> bool {
    let mut args: Vec<String> = vec!["-y".into()];
    if let Some(ss) = start_sec {
        if ss > 0.001 {
            args.push("-ss".into());
            args.push(format!("{ss:.3}"));
        }
    }
    if let Some(dur) = duration_sec {
        if dur > 0.01 {
            // -t ANTES de -i limita la lectura del demuxer al tramo exacto del clip (sin leer hasta el final del vídeo)
            let read_dur = dur + 0.15;
            args.push("-t".into());
            args.push(format!("{read_dur:.3}"));
        }
    }
    args.push("-i".into());
    args.push(src.to_string_lossy().to_string());
    let vf = match duration_sec {
        Some(dur) if dur > 0.01 => format!("trim=duration={dur:.3},setpts=PTS-STARTPTS,reverse"),
        _ => "reverse".to_string(),
    };
    args.extend(["-vf".into(), vf]);
    if with_audio {
        let af = match duration_sec {
            Some(dur) if dur > 0.01 => format!("atrim=duration={dur:.3},asetpts=PTS-STARTPTS,areverse"),
            _ => "areverse".to_string(),
        };
        args.extend(["-af".into(), af]);
    }
    args.extend(["-c:v".into(), encoder.into()]);
    if encoder == "libx264" {
        args.extend(["-preset".into(), "ultrafast".into(), "-crf".into(), "20".into()]);
    }
    args.extend(["-pix_fmt".into(), "yuv420p".into()]);
    if with_audio {
        args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "192k".into()]);
    } else {
        args.push("-an".into());
    }
    args.extend([
        "-movflags".into(),
        "+faststart".into(),
        dst.to_string_lossy().to_string(),
    ]);

    let status = spawn_hidden_cmd(ffmpeg).args(&args).status();
    matches!(status, Ok(s) if s.success())
        && dst.is_file()
        && fs::metadata(dst).map(|m| m.len() > 256).unwrap_or(false)
}

fn reverse_single_segment(
    ffmpeg: &Path,
    gpu_encoder: &str,
    src: &Path,
    start_sec: Option<f64>,
    duration_sec: Option<f64>,
    has_audio: bool,
    dst: &Path,
) -> bool {
    if has_audio {
        if run_reverse_ffmpeg(ffmpeg, src, start_sec, duration_sec, gpu_encoder, true, dst) {
            return true;
        }
        if gpu_encoder != "libx264"
            && run_reverse_ffmpeg(ffmpeg, src, start_sec, duration_sec, "libx264", true, dst)
        {
            return true;
        }
    }
    if run_reverse_ffmpeg(ffmpeg, src, start_sec, duration_sec, gpu_encoder, false, dst) {
        return true;
    }
    if gpu_encoder != "libx264" {
        return run_reverse_ffmpeg(ffmpeg, src, start_sec, duration_sec, "libx264", false, dst);
    }
    false
}

/// Invierte únicamente el rango del clip [start_sec, start_sec + duration_sec] de forma asíncrona
/// y segura en RAM (troceado en segmentos de 5s si el clip dura >7.5s).
#[tauri::command]
async fn reverse_video_native(
    app: tauri::AppHandle,
    video_path: Option<String>,
    video_base64: Option<String>,
    start_sec: Option<f64>,
    duration_sec: Option<f64>,
) -> Result<StagedFileResult, String> {
    let ffmpeg = resolve_ffmpeg_path(&app)
        .ok_or_else(|| "FFmpeg no está disponible en este equipo".to_string())?;
    let caps = detect_capabilities(&app);

    tauri::async_runtime::spawn_blocking(move || {
        let pid = std::process::id();
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let job_dir = std::env::temp_dir().join(format!("monchi_rev_{pid}_{ts}"));
        fs::create_dir_all(&job_dir).map_err(|e| format!("Error creando dir temporal: {e}"))?;

        let (tmp_in, cleanup_in) = if let Some(p) = video_path.filter(|s| !s.trim().is_empty()) {
            (PathBuf::from(p), false)
        } else if let Some(b64) = video_base64.filter(|s| !s.trim().is_empty()) {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(b64.trim())
                .map_err(|e| format!("Vídeo inválido: {e}"))?;
            let p = job_dir.join("in.mp4");
            fs::write(&p, &bytes).map_err(|e| format!("Error preparando temporal: {e}"))?;
            (p, true)
        } else {
            let _ = fs::remove_dir_all(&job_dir);
            return Err("No se recibió archivo de vídeo para invertir".into());
        };

        let staged_dir = std::env::temp_dir().join("monchi_editor_staged");
        let _ = fs::create_dir_all(&staged_dir);
        let final_out = staged_dir.join(format!("rev_{pid}_{ts}.mp4"));

        let (total_dur, has_audio) = probe_video_info(&ffmpeg, &tmp_in);
        let use_range = start_sec.is_some() || duration_sec.is_some();
        let raw_start = start_sec.unwrap_or(0.0).max(0.0);
        let range_start = if total_dur > 0.05 {
            raw_start.min((total_dur - 0.05).max(0.0))
        } else {
            raw_start
        };
        let max_avail = if total_dur > 0.05 {
            (total_dur - range_start).max(0.05)
        } else {
            duration_sec.unwrap_or(0.0).max(0.05)
        };
        let range_dur = match duration_sec {
            Some(d) if d > 0.01 => d.min(max_avail).max(0.05),
            _ => max_avail,
        };

        let mut ok = false;

        if range_dur > 7.5 {
            // Reversa por segmentos de 5s solo dentro del rango del clip (RAM < 450 MB)
            let range_end = range_start + range_dur;
            let mut rev_segs: Vec<PathBuf> = Vec::new();
            let mut all_ok = true;
            let mut cursor = range_start;
            let mut idx: usize = 0;

            while cursor < range_end - 0.02 {
                let seg_dur = (range_end - cursor).min(5.0);
                let dst = job_dir.join(format!("rseg_{:03}.mp4", idx));
                if !reverse_single_segment(
                    &ffmpeg,
                    &caps.gpu_encoder,
                    &tmp_in,
                    Some(cursor),
                    Some(seg_dur),
                    has_audio,
                    &dst,
                ) {
                    all_ok = false;
                    break;
                }
                rev_segs.push(dst);
                cursor += seg_dur;
                idx += 1;
            }

            if all_ok && !rev_segs.is_empty() {
                rev_segs.reverse();
                let list_path = job_dir.join("concat.txt");
                let list_body: String = rev_segs
                    .iter()
                    .map(|p| {
                        let escaped = p.to_string_lossy().replace('\'', "'\\''");
                        format!("file '{}'\n", escaped)
                    })
                    .collect();
                if fs::write(&list_path, list_body).is_ok() {
                    let concat_st = spawn_hidden_cmd(&ffmpeg)
                        .args([
                            "-y",
                            "-f",
                            "concat",
                            "-safe",
                            "0",
                            "-i",
                            list_path.to_str().unwrap_or_default(),
                            "-c",
                            "copy",
                            "-movflags",
                            "+faststart",
                            final_out.to_str().unwrap_or_default(),
                        ])
                        .status();
                    ok = matches!(concat_st, Ok(s) if s.success()) && final_out.is_file();
                }
            }
        }

        if !ok {
            ok = reverse_single_segment(
                &ffmpeg,
                &caps.gpu_encoder,
                &tmp_in,
                if use_range { Some(range_start) } else { None },
                if use_range { Some(range_dur) } else { None },
                has_audio,
                &final_out,
            );
        }

        if cleanup_in {
            let _ = fs::remove_file(&tmp_in);
        }
        let _ = fs::remove_dir_all(&job_dir);

        if !ok {
            let _ = fs::remove_file(&final_out);
            return Err("FFmpeg no pudo invertir el vídeo".to_string());
        }

        let size_bytes = fs::metadata(&final_out).map(|m| m.len()).unwrap_or(0);
        Ok(StagedFileResult {
            out_path: final_out.to_string_lossy().to_string(),
            size_bytes,
        })
    })
    .await
    .map_err(|e| format!("Error interno en reversa de vídeo: {e}"))?
}

#[tauri::command]
async fn list_cameras_native(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let ffmpeg = resolve_ffmpeg_path(&app)
        .ok_or_else(|| "FFmpeg no encontrado".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let out = spawn_hidden_cmd(&ffmpeg)
            .args(["-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"])
            .output()
            .map_err(|e| format!("Error consultando cámaras: {e}"))?;
        let stderr = String::from_utf8_lossy(&out.stderr);
        let mut cams = Vec::new();
        for line in stderr.lines() {
            if line.contains("(video)") {
                if let Some(start) = line.find('"') {
                    if let Some(end) = line[start + 1..].find('"') {
                        let name = line[start + 1..start + 1 + end].trim().to_string();
                        if !name.is_empty() && !cams.contains(&name) {
                            cams.push(name);
                        }
                    }
                }
            }
        }
        Ok(cams)
    })
    .await
    .map_err(|e| format!("Error consultando cámaras: {e}"))?
}

fn read_opentype_family_name(path: &Path) -> Option<String> {
    let data = fs::read(path).ok()?;
    let face = ttf_parser::Face::parse(&data, 0).ok()?;
    let mut fallback: Option<String> = None;
    for name in face.names() {
        let id = name.name_id;
        if id != ttf_parser::name_id::TYPOGRAPHIC_FAMILY && id != ttf_parser::name_id::FAMILY {
            continue;
        }
        if let Some(s) = name.to_string() {
            let trimmed = s.trim();
            if trimmed.is_empty() || trimmed.starts_with('.') || trimmed.len() >= 64 {
                continue;
            }
            if id == ttf_parser::name_id::TYPOGRAPHIC_FAMILY {
                return Some(trimmed.to_string());
            }
            if fallback.is_none() {
                fallback = Some(trimmed.to_string());
            }
        }
    }
    fallback
}

#[tauri::command]
async fn list_system_fonts() -> Vec<String> {
    if let Some(cached) = SYSTEM_FONTS_CACHE.get() {
        return cached.clone();
    }
    let result = tauri::async_runtime::spawn_blocking(|| {
        let mut fonts = std::collections::BTreeSet::new();
        let mut dirs_to_scan = Vec::new();
        #[cfg(windows)]
        {
            dirs_to_scan.push(PathBuf::from(r"C:\Windows\Fonts"));
            if let Ok(local) = std::env::var("LOCALAPPDATA") {
                dirs_to_scan.push(PathBuf::from(local).join("Microsoft").join("Windows").join("Fonts"));
            }
        }
        #[cfg(not(windows))]
        {
            dirs_to_scan.push(PathBuf::from("/usr/share/fonts"));
        }

        for dir in dirs_to_scan {
            if let Ok(entries) = fs::read_dir(dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                        let low = ext.to_lowercase();
                        if low == "ttf" || low == "otf" || low == "ttc" {
                            if let Some(family) = read_opentype_family_name(&p) {
                                fonts.insert(family);
                            } else if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                                let clean = stem.replace('_', " ").replace('-', " ").trim().to_string();
                                if !clean.is_empty() && clean.len() < 48 {
                                    fonts.insert(clean);
                                }
                            }
                        }
                    }
                }
            }
        }
        fonts.into_iter().take(240).collect::<Vec<String>>()
    })
    .await
    .unwrap_or_default();

    let _ = SYSTEM_FONTS_CACHE.set(result.clone());
    result
}

/// Encuentra la posición del siguiente start-code Annex-B (00 00 00 01) en `buf` a partir de `from`.
/// Busca el siguiente código de inicio (3 bytes `00 00 01` para MPEG-4, o 4/3 bytes para H.264).
/// Devuelve `(indice_inicio, longitud_codigo)` para leer el byte de tipo justo en `start + sc_len`.
fn find_start_code_any(buf: &[u8], from: usize, use_mpeg4: bool) -> Option<(usize, usize)> {
    if buf.len() < from + 4 {
        return None;
    }
    let last = buf.len() - 3;
    let mut i = from;
    while i <= last {
        if !use_mpeg4 && i + 3 < buf.len() && buf[i] == 0 && buf[i + 1] == 0 && buf[i + 2] == 0 && buf[i + 3] == 1 {
            return Some((i, 4));
        }
        if buf[i] == 0 && buf[i + 1] == 0 && buf[i + 2] == 1 {
            return Some((i, 3));
        }
        i += 1;
    }
    None
}

fn spawn_dshow_encoder(
    ffmpeg: &Path,
    chosen_cam: &str,
    use_mpeg4: bool,
    attempt: u8,
) -> Result<Child, String> {
    let mut enc_cmd = spawn_hidden_cmd(ffmpeg);
    enc_cmd.args(["-hide_banner", "-loglevel", "error", "-f", "dshow", "-rtbufsize", "64M"]);
    match attempt {
        0 => {
            // Intento 1: 1080p MJPEG (la mayoría de webcams 1080p en Windows requieren MJPEG para 30fps)
            enc_cmd.args(["-vcodec", "mjpeg", "-video_size", "1920x1080", "-framerate", "30"]);
        }
        1 => {
            // Intento 2: 1080p directo sin forzar codec de entrada
            enc_cmd.args(["-video_size", "1920x1080", "-framerate", "30"]);
        }
        _ => {
            // Intento 3: resolución y fps nativos por defecto de la webcam
        }
    }
    enc_cmd.args(["-i", &format!("video={chosen_cam}"), "-pix_fmt", "yuv420p"]);

    if use_mpeg4 {
        // MPEG-4 Part 2 (.m4v) a 1080p alta calidad: 1 VOP completo por frame, sin bloqueo frame_num
        // al repetir P-frames en Deslizar/Estirar (cero verde) y -g 24 para que Limpiar restaure en <1s.
        enc_cmd.args([
            "-c:v", "mpeg4", "-q:v", "2", "-bf", "0", "-g", "24", "-f", "m4v", "pipe:1",
        ]);
    } else {
        // H.264 single-slice (sin sliced-threads para no partir frames en tiras) + -g 24 para Limpiar
        enc_cmd.args([
            "-c:v", "libx264", "-profile:v", "baseline", "-preset", "ultrafast",
            "-x264-params", "sliced-threads=0:slices=1:ref=1:bframes=0:scenecut=0:rc-lookahead=0:sync-lookahead=0",
            "-g", "24", "-keyint_min", "24", "-b:v", "12M", "-maxrate", "14M", "-bufsize", "4M",
            "-f", "h264", "pipe:1",
        ]);
    }
    enc_cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("No se pudo iniciar captura DirectShow: {e}"))
}

/// Motor nativo 1080p sin delay (Opción A) con verificación real de cámara:
#[tauri::command]
async fn start_live_datamosh_native(
    app: tauri::AppHandle,
    camera_name: Option<String>,
    codec: Option<String>,
) -> Result<LiveDatamoshSessionInfo, String> {
    let state = live_mosh();
    state.stop();

    let ffmpeg = resolve_ffmpeg_path(&app)
        .ok_or_else(|| "FFmpeg no disponible para Datamosh nativo".to_string())?;

    let chosen_cam = match camera_name.filter(|s| !s.trim().is_empty()) {
        Some(c) => c,
        None => {
            let cams = list_cameras_native(app.clone()).await?;
            cams.into_iter()
                .next()
                .ok_or_else(|| "No se detectó ninguna cámara DirectShow".to_string())?
        }
    };

    // Por defecto usar MPEG-4 Part 2 (.m4v): 1080p limpio y cero pantalla verde al repetir P-frames
    let use_mpeg4 = !matches!(codec.as_deref(), Some("h264"));
    let codec_label = if use_mpeg4 { "mpeg4" } else { "h264" }.to_string();

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("No se pudo abrir socket local: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Error de dirección local: {e}"))?
        .port();

    // Probar hasta 3 configuraciones de cámara DirectShow y verificar que el proceso siga vivo
    let mut chosen_enc: Option<Child> = None;
    for attempt in 0..3 {
        if let Ok(mut child) = spawn_dshow_encoder(&ffmpeg, &chosen_cam, use_mpeg4, attempt) {
            thread::sleep(std::time::Duration::from_millis(450));
            if matches!(child.try_wait(), Ok(None)) {
                chosen_enc = Some(child);
                break;
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    let mut enc_child = chosen_enc
        .ok_or_else(|| "La cámara no aceptó captura DirectShow (usando modo navegador)".to_string())?;

    // 2. Proceso decodificador software low_delay (nunca rechaza P-frames repetidos)
    // Salida MJPEG escalada a máx 1280px de ancho + filtro anti-verde lut2 ultrarrápido
    let live_fc = format!(
        "[0:v]scale='min(1280,iw)':-2,{}[vout]",
        datamosh::ANTI_GREEN_LUT2_BODY
    );
    let mut dec_cmd = spawn_hidden_cmd(&ffmpeg);
    dec_cmd.args([
        "-hide_banner",
        "-loglevel",
        "error",
        "-ec",
        "favor_inter",
        "-err_detect",
        "ignore_err",
        "-flags",
        "low_delay",
        "-fflags",
        "nobuffer",
        "-f",
        if use_mpeg4 { "m4v" } else { "h264" },
        "-i",
        "pipe:0",
        "-filter_complex",
        &live_fc,
        "-map",
        "[vout]",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-q:v",
        "5",
        "pipe:1",
    ]);
    let mut dec_child = dec_cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| {
            let _ = enc_child.kill();
            format!("No se pudo iniciar decodificador nativo: {e}")
        })?;

    let enc_stdout = enc_child.stdout.take().unwrap();
    let mut dec_stdin = dec_child.stdin.take().unwrap();
    let dec_stdout = dec_child.stdout.take().unwrap();

    state.running.store(true, Ordering::SeqCst);
    state.breaking.store(false, Ordering::SeqCst);
    state.stretching.store(false, Ordering::SeqCst);
    state.gliding.store(false, Ordering::SeqCst);
    state.clean_requested.store(true, Ordering::SeqCst);
    state.recording.store(false, Ordering::SeqCst);

    if let Ok(mut guard) = state.children.lock() {
        guard.push(enc_child);
        guard.push(dec_child);
    }

    // Hilo 1: Router de paquetes en Rust (Break / Glide / Stretch / Clean)
    let running_r = state.running.clone();
    let breaking_r = state.breaking.clone();
    let stretching_r = state.stretching.clone();
    let gliding_r = state.gliding.clone();
    let clean_r = state.clean_requested.clone();
    let stretch_r = state.stretch_factor.clone();

    thread::spawn(move || {
        let mut reader = BufReader::with_capacity(256 * 1024, enc_stdout);
        let mut buf: Vec<u8> = Vec::with_capacity(512 * 1024);
        let mut chunk = [0u8; 65536];
        let mut last_delta: Option<Vec<u8>> = None;
        let mut has_sent_key = false;
        let mut headers_sent = false;
        let mut stretch_tick: u32 = 0;

        while running_r.load(Ordering::Relaxed) {
            let n = match reader.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => n,
            };
            buf.extend_from_slice(&chunk[..n]);

            // Extraer unidades completas (3 bytes `00 00 01` en MPEG-4, 3/4 bytes en H.264)
            loop {
                let Some((start, sc_len)) = find_start_code_any(&buf, 0, use_mpeg4) else {
                    break;
                };
                let Some((next, _)) = find_start_code_any(&buf, start + sc_len, use_mpeg4) else {
                    break;
                };
                let unit: Vec<u8> = buf[start..next].to_vec();
                buf.drain(..next);

                if unit.len() <= sc_len + 1 {
                    continue;
                }

                let is_header;
                let is_key;
                let is_gov_or_userdata;
                if use_mpeg4 {
                    let code = unit[sc_len];
                    // 0xB3 = GOV timecode, 0xB2 = user_data: nunca reenviar en medio para evitar saltos de timestamp
                    is_gov_or_userdata = code == 0xB3 || code == 0xB2;
                    is_header = code != 0xB6 && !is_gov_or_userdata;
                    is_key = code == 0xB6 && ((unit[sc_len + 1] & 0xC0) == 0x00);
                } else {
                    let nal_type = unit[sc_len] & 0x1F;
                    is_gov_or_userdata = nal_type == 6;
                    is_header = nal_type == 7 || nal_type == 8;
                    is_key = nal_type == 5;
                }

                if is_gov_or_userdata {
                    continue;
                }

                if is_header {
                    // Enviar cabeceras VOS/VO/VOL (o SPS/PPS) SOLO una vez al arrancar para no resetear el decoder
                    if !headers_sent {
                        let _ = dec_stdin.write_all(&unit);
                    }
                    continue;
                }

                let mosh_active = breaking_r.load(Ordering::Relaxed)
                    || gliding_r.load(Ordering::Relaxed)
                    || stretching_r.load(Ordering::Relaxed);

                if is_key {
                    let allow = !has_sent_key || (!mosh_active && clean_r.swap(false, Ordering::SeqCst));
                    if allow {
                        has_sent_key = true;
                        headers_sent = true;
                        last_delta = None;
                        let _ = dec_stdin.write_all(&unit);
                        let _ = dec_stdin.flush();
                    }
                    continue;
                }

                if !has_sent_key {
                    continue;
                }

                // 1. Break (Cortar): descartar P-frames manteniendo el fotograma anterior en pantalla
                if breaking_r.load(Ordering::Relaxed) {
                    continue;
                }

                // 2. Glide (Deslizar): repetir el último P-VOP a ritmo estable (30 fps, cero atasco)
                if gliding_r.load(Ordering::Relaxed) {
                    if let Some(ref d) = last_delta {
                        let _ = dec_stdin.write_all(d);
                        let _ = dec_stdin.flush();
                    }
                    continue;
                }

                last_delta = Some(unit.clone());

                // 3. Stretch (Estirar): repetir el P-VOP sin saturar el pipe (2× en frames alternos = ~45 fps fluidos)
                if stretching_r.load(Ordering::Relaxed) {
                    stretch_tick = stretch_tick.wrapping_add(1);
                    let reps = stretch_r.load(Ordering::Relaxed).clamp(2, 3);
                    if stretch_tick % 2 == 0 {
                        for _ in 0..reps {
                            let _ = dec_stdin.write_all(&unit);
                        }
                        let _ = dec_stdin.flush();
                    }
                    continue;
                }

                let _ = dec_stdin.write_all(&unit);
                let _ = dec_stdin.flush();
            }
        }
    });

    // Hilo 2: Servidor WebSocket binario local -> envía frames JPEG al frontend
    let running_ws = state.running.clone();
    thread::spawn(move || {
        let Ok((stream, _)) = listener.accept() else {
            return;
        };
        let Ok(mut ws) = tungstenite::accept(stream) else {
            return;
        };

        let mut reader = BufReader::with_capacity(512 * 1024, dec_stdout);
        let mut buf: Vec<u8> = Vec::with_capacity(512 * 1024);
        let mut tmp = [0u8; 65536];

        while running_ws.load(Ordering::Relaxed) {
            let n = match reader.read(&mut tmp) {
                Ok(0) | Err(_) => break,
                Ok(n) => n,
            };
            buf.extend_from_slice(&tmp[..n]);

            // Extraer todos los frames JPEG completos y enviar solo el más reciente (evita acumulación de delay)
            let mut latest_frame: Option<Vec<u8>> = None;
            loop {
                let soi = buf.windows(2).position(|w| w == [0xFF, 0xD8]);
                let Some(start) = soi else {
                    if buf.len() > 2 * 1024 * 1024 {
                        buf.clear();
                    }
                    break;
                };
                if start > 0 {
                    buf.drain(..start);
                }
                let eoi = buf[2..].windows(2).position(|w| w == [0xFF, 0xD9]);
                let Some(end_rel) = eoi else {
                    break;
                };
                let end = 2 + end_rel + 2;
                latest_frame = Some(buf[..end].to_vec());
                buf.drain(..end);
            }

            if let Some(frame) = latest_frame {
                if ws.send(tungstenite::Message::Binary(frame)).is_err() {
                    running_ws.store(false, Ordering::SeqCst);
                    return;
                }
            }
        }
    });

    Ok(LiveDatamoshSessionInfo {
        ws_url: format!("ws://127.0.0.1:{port}"),
        width: 1920,
        height: 1080,
        codec: codec_label,
        camera: chosen_cam,
    })
}

#[tauri::command]
fn set_live_datamosh_controls_native(
    breaking: bool,
    stretching: bool,
    gliding: bool,
    stretch_factor: Option<u32>,
) {
    let st = live_mosh();
    st.breaking.store(breaking, Ordering::SeqCst);
    st.stretching.store(stretching, Ordering::SeqCst);
    st.gliding.store(gliding, Ordering::SeqCst);
    if let Some(f) = stretch_factor {
        st.stretch_factor.store(f.clamp(2, 8), Ordering::SeqCst);
    }
}

#[tauri::command]
fn clean_live_datamosh_native() {
    let st = live_mosh();
    st.breaking.store(false, Ordering::SeqCst);
    st.stretching.store(false, Ordering::SeqCst);
    st.gliding.store(false, Ordering::SeqCst);
    st.clean_requested.store(true, Ordering::SeqCst);
}

#[tauri::command]
fn stop_live_datamosh_native() {
    live_mosh().stop();
}

fn write_or_reencode_mp4(
    app: &tauri::AppHandle,
    src_path: &Path,
    dest: &Path,
    reencode_gpu: bool,
) -> Result<String, String> {
    if reencode_gpu {
        if let Some(ffmpeg) = resolve_ffmpeg_path(app) {
            let caps = detect_capabilities(app);
            let status = spawn_hidden_cmd(&ffmpeg)
                .args([
                    "-y",
                    "-i",
                    src_path.to_str().unwrap_or_default(),
                    "-c:v",
                    &caps.gpu_encoder,
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "192k",
                    "-ac",
                    "2",
                    "-ar",
                    "48000",
                    "-movflags",
                    "+faststart",
                    dest.to_str().unwrap_or_default(),
                ])
                .status();
            if matches!(status, Ok(s) if s.success()) && dest.is_file() {
                return Ok(dest.to_string_lossy().to_string());
            }
        }
    }
    fs::copy(src_path, dest).map_err(|e| format!("No se pudo escribir el MP4: {e}"))?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
async fn save_mp4_native(
    app: tauri::AppHandle,
    mp4_path: Option<String>,
    mp4_base64: Option<String>,
    suggested_name: String,
    reencode_gpu: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let default_dir = dirs::video_dir()
            .or_else(dirs::download_dir)
            .unwrap_or_else(|| PathBuf::from("."));
        let safe_name = if suggested_name.to_lowercase().ends_with(".mp4") {
            suggested_name
        } else {
            format!("{suggested_name}.mp4")
        };

        let dest = rfd::FileDialog::new()
            .set_title("Guardar vídeo MP4")
            .set_directory(&default_dir)
            .set_file_name(&safe_name)
            .add_filter("Vídeo MP4", &["mp4"])
            .save_file()
            .ok_or_else(|| "Guardado cancelado".to_string())?;

        let (src_path, cleanup_src) = if let Some(p) = mp4_path.filter(|s| !s.trim().is_empty()) {
            (PathBuf::from(p), false)
        } else if let Some(b64) = mp4_base64.filter(|s| !s.trim().is_empty()) {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(b64.trim())
                .map_err(|e| format!("Datos MP4 inválidos: {e}"))?;
            let tmp_in = std::env::temp_dir().join(format!("monchi_save_{}.mp4", std::process::id()));
            fs::write(&tmp_in, &bytes).map_err(|e| format!("No se pudo preparar temporal: {e}"))?;
            (tmp_in, true)
        } else {
            return Err("No se recibió archivo MP4 para guardar".into());
        };

        let res = write_or_reencode_mp4(&app, &src_path, &dest, reencode_gpu);
        if cleanup_src {
            let _ = fs::remove_file(&src_path);
        }
        res
    })
    .await
    .map_err(|e| format!("Error guardando MP4: {e}"))?
}

#[tauri::command]
async fn pick_export_folder_native() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let default_dir = dirs::video_dir()
            .or_else(dirs::download_dir)
            .unwrap_or_else(|| PathBuf::from("."));
        let dir = rfd::FileDialog::new()
            .set_title("Elegir carpeta para guardar los visuales")
            .set_directory(&default_dir)
            .pick_folder()
            .ok_or_else(|| "Selección de carpeta cancelada".to_string())?;
        Ok(dir.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Error abriendo selector de carpeta: {e}"))?
}

#[tauri::command]
async fn save_mp4_to_folder_native(
    app: tauri::AppHandle,
    mp4_path: String,
    folder_path: String,
    file_name: String,
    reencode_gpu: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let safe_base: String = file_name
            .chars()
            .map(|c| match c {
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
                _ => c,
            })
            .collect();
        let safe_name = if safe_base.to_lowercase().ends_with(".mp4") {
            safe_base
        } else {
            format!("{safe_base}.mp4")
        };
        let dest = PathBuf::from(&folder_path).join(safe_name);
        write_or_reencode_mp4(&app, Path::new(&mp4_path), &dest, reencode_gpu)
    })
    .await
    .map_err(|e| format!("Error guardando MP4 en carpeta: {e}"))?
}

#[tauri::command]
async fn save_monchi_project(suggested_name: String, json_content: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let default_dir = dirs::document_dir()
            .or_else(dirs::download_dir)
            .unwrap_or_else(|| PathBuf::from("."));
        let safe_name = if suggested_name.to_lowercase().ends_with(".monchi") {
            suggested_name
        } else {
            format!("{suggested_name}.monchi")
        };
        let dest = rfd::FileDialog::new()
            .set_title("Guardar proyecto .monchi")
            .set_directory(&default_dir)
            .set_file_name(&safe_name)
            .add_filter("Proyecto Monchi Editor", &["monchi", "json"])
            .save_file()
            .ok_or_else(|| "Guardado cancelado".to_string())?;
        fs::write(&dest, json_content.as_bytes()).map_err(|e| format!("No se pudo guardar: {e}"))?;
        Ok(dest.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Error guardando proyecto: {e}"))?
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let clean = url.trim();
    if !clean.starts_with("https://") && !clean.starts_with("http://") {
        return Err("Solo se permiten enlaces http:// o https://".into());
    }
    #[cfg(windows)]
    {
        // rundll32 evita interpretación de & y metacaracteres de cmd.exe
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", clean])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    {
        Command::new("xdg-open")
            .arg(clean)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn resolve_bundled_bin(app: &tauri::AppHandle, win_name: &str, unix_name: &str) -> Option<PathBuf> {
    let fname = if cfg!(windows) { win_name } else { unix_name };
    if let Ok(res_dir) = app.path().resource_dir() {
        let p = res_dir.join("bin").join(fname);
        if p.exists() {
            return Some(p);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let p = dir.join("bin").join(fname);
            if p.exists() {
                return Some(p);
            }
        }
    }
    Some(PathBuf::from(fname))
}

#[derive(Debug, Clone, Serialize)]
struct YoutubeDownloadResult {
    filename: String,
    out_path: Option<String>,
    mp4_base64: String,
    size_bytes: u64,
}

#[tauri::command]
async fn compute_depth_native(
    app: tauri::AppHandle,
    input_path: Option<String>,
    input_base64: Option<String>,
    kind: String,
    fps: Option<u32>,
    duration_sec: Option<f32>,
) -> Result<depth::NativeDepthResult, String> {
    let ffmpeg = resolve_ffmpeg_path(&app)
        .ok_or_else(|| "FFmpeg no disponible en el paquete de escritorio".to_string())?;
    let safe_fps = fps.unwrap_or(10);
    tauri::async_runtime::spawn_blocking(move || {
        depth::run_native_depth(
            &app,
            &ffmpeg,
            spawn_hidden_cmd,
            input_path.as_deref(),
            input_base64.as_deref(),
            &kind,
            safe_fps,
            duration_sec,
        )
    })
    .await
    .map_err(|e| format!("Error interno en hilo de profundidad: {}", e))?
}

#[tauri::command]
async fn download_youtube_mp4_native(
    app: tauri::AppHandle,
    url: String,
) -> Result<YoutubeDownloadResult, String> {
    let clean_url = url.trim().to_string();
    if !clean_url.starts_with("http://") && !clean_url.starts_with("https://") {
        return Err("Pega un enlace válido de YouTube (https://...)".into());
    }
    let ytdlp = resolve_bundled_bin(&app, "yt-dlp.exe", "yt-dlp")
        .ok_or_else(|| "yt-dlp no disponible en esta instalación".to_string())?;
    let deno = resolve_bundled_bin(&app, "deno.exe", "deno");
    let ffmpeg = resolve_ffmpeg_path(&app);

    tauri::async_runtime::spawn_blocking(move || {
        let tmp_dir = std::env::temp_dir().join("monchi_editor_yt");
        let _ = fs::create_dir_all(&tmp_dir);
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let job_dir = tmp_dir.join(format!("job_{}", ts));
        let _ = fs::create_dir_all(&job_dir);
        let out_tpl = job_dir.join("%(title).60s.%(ext)s");

        let mut cmd = spawn_hidden_cmd(&ytdlp);
        cmd.args([
            "--no-cookies",
            "--no-playlist",
            "--merge-output-format",
            "mp4",
            "-f",
            "bv[height<=1080][vcodec^=avc1]+ba[ext=m4a]/bv[height<=1080]+ba/b[height<=1080]/best",
            "-o",
            out_tpl.to_str().unwrap_or("video.%(ext)s"),
        ]);
        if let Some(ref deno_path) = deno {
            if deno_path.exists() {
                cmd.args([
                    "--js-runtimes",
                    &format!("deno:{}", deno_path.to_string_lossy()),
                ]);
            }
        }
        if let Some(ref ff_path) = ffmpeg {
            if let Some(ff_dir) = ff_path.parent() {
                cmd.args(["--ffmpeg-location", &ff_dir.to_string_lossy()]);
            }
        }
        cmd.arg(&clean_url);

        let output = cmd
            .output()
            .map_err(|e| format!("No se pudo ejecutar yt-dlp: {}", e))?;

        if !output.status.success() {
            let err_txt = String::from_utf8_lossy(&output.stderr);
            let _ = fs::remove_dir_all(&job_dir);
            let last_line = err_txt
                .lines()
                .rev()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("Error descargando vídeo de YouTube");
            return Err(format!("No se pudo descargar de YouTube: {}", last_line));
        }

        // Buscar el archivo MP4 resultante
        let mut found: Option<PathBuf> = None;
        if let Ok(entries) = fs::read_dir(&job_dir) {
            for ent in entries.flatten() {
                let p = ent.path();
                if p.is_file() {
                    if p.extension().and_then(|s| s.to_str()).map(|s| s.eq_ignore_ascii_case("mp4")).unwrap_or(false) {
                        found = Some(p);
                        break;
                    }
                    if found.is_none() {
                        found = Some(p);
                    }
                }
            }
        }

        let file_path = found.ok_or_else(|| {
            let _ = fs::remove_dir_all(&job_dir);
            "yt-dlp terminó pero no generó ningún MP4".to_string()
        })?;

        let filename = file_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("youtube_1080p.mp4")
            .to_string();

        // Mover a monchi_editor_staged para leer en chunks de 3MB sin picos de RAM Base64
        let staged_dir = std::env::temp_dir().join("monchi_editor_staged");
        let _ = fs::create_dir_all(&staged_dir);
        let staged_path = staged_dir.join(format!("yt_{}.mp4", ts));
        let size_bytes = fs::metadata(&file_path).map(|m| m.len()).unwrap_or(0);
        if fs::rename(&file_path, &staged_path).is_err() {
            fs::copy(&file_path, &staged_path)
                .map_err(|e| format!("No se pudo preparar MP4 descargado: {}", e))?;
        }
        let _ = fs::remove_dir_all(&job_dir);

        Ok(YoutubeDownloadResult {
            filename,
            out_path: Some(staged_path.to_string_lossy().to_string()),
            mp4_base64: String::new(),
            size_bytes,
        })
    })
    .await
    .map_err(|e| format!("Error interno descargando YouTube: {}", e))?
}

/// Divide un bitstream elemental MPEG-4 Part 2 (.m4v) en cabecera (VOL) y lista de VOPs (00 00 01 B6).
fn split_mpeg4_vops(data: &[u8]) -> (Vec<u8>, Vec<(u8, Vec<u8>)>) {
    let mut positions: Vec<usize> = Vec::new();
    let mut i = 0;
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
            (data[start + 4] >> 6) & 0x03 // 0 = I-VOP, 1 = P-VOP
        } else {
            1
        };
        vops.push((vop_type, data[start..end].to_vec()));
    }
    (header, vops)
}

#[derive(Serialize)]
struct DatamoshPacketsResult {
    mp4_base64: String,
    size_bytes: u64,
}

/// Datamosh real a nivel de paquetes (bitstream MPEG-4 I-VOP drop / P-VOP bloom / transferencia de movimiento entre dos clips).
#[tauri::command]
async fn datamosh_packets_native(
    app: tauri::AppHandle,
    clip_a_base64: String,
    clip_b_base64: Option<String>,
    mode: String,
    bloom_frames: Option<u32>,
) -> Result<DatamoshPacketsResult, String> {
    let ffmpeg = resolve_ffmpeg_path(&app)
        .ok_or_else(|| "FFmpeg no encontrado en la instalación de Monchi Editor.".to_string())?;

    tauri::async_runtime::spawn_blocking(move || {
        let bytes_a = base64::engine::general_purpose::STANDARD
            .decode(clip_a_base64.trim())
            .map_err(|e| format!("Base64 inválido en clip A: {}", e))?;

        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let job_dir = std::env::temp_dir().join(format!("monchi_mosh_pkt_{}", ts));
        fs::create_dir_all(&job_dir).map_err(|e| format!("No se pudo crear dir temporal: {}", e))?;

        let in_a = job_dir.join("clip_a.mp4");
        let m4v_a = job_dir.join("clip_a.m4v");
        let mosh_m4v = job_dir.join("moshed.m4v");
        let out_mp4 = job_dir.join("moshed.mp4");
        fs::write(&in_a, &bytes_a).map_err(|e| format!("Error guardando clip A: {}", e))?;

        // Codificar clip A a bitstream elemental MPEG-4 sin B-frames para manipulación real de VOPs
        let status_a = spawn_hidden_cmd(&ffmpeg)
            .args([
                "-y",
                "-i",
                &in_a.to_string_lossy(),
                "-an",
                "-vf",
                "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                "-r",
                "30",
                "-c:v",
                "mpeg4",
                "-bf",
                "0",
                "-g",
                "24",
                "-q:v",
                "4",
                "-f",
                "m4v",
                &m4v_a.to_string_lossy(),
            ])
            .output()
            .map_err(|e| format!("Error ejecutando FFmpeg en clip A: {}", e))?;

        if !status_a.status.success() {
            let _ = fs::remove_dir_all(&job_dir);
            return Err(format!(
                "FFmpeg falló al preparar clip A: {}",
                String::from_utf8_lossy(&status_a.stderr)
            ));
        }

        let raw_a = fs::read(&m4v_a).map_err(|e| format!("No se pudo leer m4v A: {}", e))?;
        let (header_a, vops_a) = datamosh::split_mpeg4_vops_clean(&raw_a);
        if vops_a.is_empty() {
            let _ = fs::remove_dir_all(&job_dir);
            return Err("No se encontraron paquetes VOP en el vídeo.".to_string());
        }

        let mut out_stream: Vec<u8> = Vec::with_capacity(raw_a.len() * 2);
        out_stream.extend_from_slice(&header_a);

        if let Some(b64_b) = clip_b_base64.filter(|s| !s.trim().is_empty()) {
            // Transferencia de movimiento entre Clip A (imagen) y Clip B (vectores P-frame)
            let bytes_b = base64::engine::general_purpose::STANDARD
                .decode(b64_b.trim())
                .map_err(|e| format!("Base64 inválido en clip B: {}", e))?;
            let in_b = job_dir.join("clip_b.mp4");
            let m4v_b = job_dir.join("clip_b.m4v");
            fs::write(&in_b, &bytes_b).map_err(|e| format!("Error guardando clip B: {}", e))?;

            // Igualar resolución de clip B a clip A usando rw/rh de scale2ref + setsar=1
            let status_b = spawn_hidden_cmd(&ffmpeg)
                .args([
                    "-y",
                    "-i",
                    &in_b.to_string_lossy(),
                    "-i",
                    &in_a.to_string_lossy(),
                    "-filter_complex",
                    "[0:v][1:v]scale2ref=trunc(rw/2)*2:trunc(rh/2)*2[b0][a];[b0]setsar=1,format=yuv420p[b]",
                    "-map",
                    "[b]",
                    "-an",
                    "-r",
                    "30",
                    "-c:v",
                    "mpeg4",
                    "-pix_fmt",
                    "yuv420p",
                    "-bf",
                    "0",
                    "-g",
                    "9999",
                    "-sc_threshold",
                    "1000000000",
                    "-q:v",
                    "4",
                    "-f",
                    "m4v",
                    &m4v_b.to_string_lossy(),
                ])
                .output()
                .map_err(|e| format!("Error ejecutando FFmpeg en clip B: {}", e))?;

            if !status_b.status.success() {
                let _ = fs::remove_dir_all(&job_dir);
                return Err(format!(
                    "FFmpeg falló al preparar clip B: {}",
                    String::from_utf8_lossy(&status_b.stderr)
                ));
            }

            let raw_b = fs::read(&m4v_b).map_err(|e| format!("No se pudo leer m4v B: {}", e))?;
            let (_header_b, vops_b) = datamosh::split_mpeg4_vops_clean(&raw_b);

            // Conservar inicio de clip A (hasta ~18 frames) y luego aplicar solo P-frames de clip B
            let keep_a = vops_a.len().min(18);
            for (idx, (vtype, bytes)) in vops_a.iter().take(keep_a).enumerate() {
                if idx == 0 || *vtype != 0 {
                    out_stream.extend_from_slice(bytes);
                }
            }
            for (vtype, bytes) in &vops_b {
                if *vtype != 0 {
                    out_stream.extend_from_slice(bytes);
                }
            }
        } else {
            // Datamosh real de paquetes en un solo clip (I-frame drop + bloom P-frames)
            let repeats = bloom_frames.unwrap_or(6).clamp(1, 20) as usize;
            let bloom_idx = (vops_a.len() / 3).max(2);
            for (idx, (vtype, bytes)) in vops_a.iter().enumerate() {
                if idx == 0 {
                    out_stream.extend_from_slice(bytes);
                    continue;
                }
                if *vtype == 0 {
                    // Descartar todos los I-frames posteriores al primero
                    continue;
                }
                out_stream.extend_from_slice(bytes);
                if mode == "bloom" && idx >= bloom_idx && idx < bloom_idx + 4 {
                    for _ in 0..repeats {
                        out_stream.extend_from_slice(bytes);
                    }
                }
            }
        }

        fs::write(&mosh_m4v, &out_stream)
            .map_err(|e| format!("No se pudo escribir bitstream moshed: {}", e))?;

        // Re-codificar el bitstream moshed a MP4 H.264 compatible con iPhone y timeline, con anti-verde
        let pkt_fc = format!("[0:v]{}[vout]", datamosh::ANTI_GREEN_LUT2_BODY);
        let remux = spawn_hidden_cmd(&ffmpeg)
            .args([
                "-y",
                "-ec",
                "favor_inter",
                "-err_detect",
                "ignore_err",
                "-r",
                "30",
                "-i",
                &mosh_m4v.to_string_lossy(),
                "-i",
                &in_a.to_string_lossy(),
                "-filter_complex",
                &pkt_fc,
                "-map",
                "[vout]",
                "-map",
                "1:a:0?",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "20",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-shortest",
                "-movflags",
                "+faststart",
                &out_mp4.to_string_lossy(),
            ])
            .output()
            .map_err(|e| format!("Error re-codificando MP4 moshed: {}", e))?;

        if !remux.status.success() {
            let _ = fs::remove_dir_all(&job_dir);
            return Err(format!(
                "FFmpeg falló al exportar MP4 moshed: {}",
                String::from_utf8_lossy(&remux.stderr)
            ));
        }

        let out_bytes = fs::read(&out_mp4)
            .map_err(|e| format!("No se pudo leer MP4 moshed: {}", e))?;
        let size_bytes = out_bytes.len() as u64;
        let _ = fs::remove_dir_all(&job_dir);

        Ok(DatamoshPacketsResult {
            mp4_base64: base64::engine::general_purpose::STANDARD.encode(&out_bytes),
            size_bytes,
        })
    })
    .await
    .map_err(|e| format!("Error interno en datamosh de paquetes: {}", e))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReadTempChunkResult {
    chunk_base64: String,
    bytes_read: usize,
    total_size: u64,
    eof: bool,
}

/// Escribe un archivo temporal en trozos de 3–4 MB para evitar picos de 1 GB de RAM al pasar vídeos grandes por IPC.
#[tauri::command]
fn write_temp_media_chunk(
    file_name: String,
    chunk_base64: String,
    reset: bool,
) -> Result<String, String> {
    let dir = std::env::temp_dir().join("monchi_editor_staged");
    fs::create_dir_all(&dir).map_err(|e| format!("No se pudo crear dir temporal: {}", e))?;
    let safe_name: String = file_name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' { c } else { '_' })
        .collect();
    let path = dir.join(if safe_name.is_empty() { "clip.bin".to_string() } else { safe_name });
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(chunk_base64.trim())
        .map_err(|e| format!("Chunk base64 inválido: {}", e))?;
    let mut file = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(reset)
        .append(!reset)
        .open(&path)
        .map_err(|e| format!("No se pudo abrir archivo temporal: {}", e))?;
    file.write_all(&bytes)
        .map_err(|e| format!("Error escribiendo chunk temporal: {}", e))?;
    Ok(path.to_string_lossy().to_string())
}

/// Lee un archivo temporal en trozos de 3–4 MB sin saturar la memoria del WebView.
#[tauri::command]
fn read_temp_media_chunk(
    path: String,
    offset: u64,
    length: usize,
) -> Result<ReadTempChunkResult, String> {
    use std::io::Seek;
    let p = Path::new(&path);
    let meta = fs::metadata(p).map_err(|e| format!("Archivo temporal no encontrado: {}", e))?;
    let total_size = meta.len();
    let mut file = fs::File::open(p).map_err(|e| format!("No se pudo abrir archivo: {}", e))?;
    file.seek(std::io::SeekFrom::Start(offset))
        .map_err(|e| format!("Error de seek: {}", e))?;
    let to_read = length.clamp(64 * 1024, 6 * 1024 * 1024);
    let mut buf = vec![0u8; to_read];
    let n = file
        .read(&mut buf)
        .map_err(|e| format!("Error leyendo archivo temporal: {}", e))?;
    buf.truncate(n);
    let eof = offset + (n as u64) >= total_size || n == 0;
    Ok(ReadTempChunkResult {
        chunk_base64: base64::engine::general_purpose::STANDARD.encode(&buf),
        bytes_read: n,
        total_size,
        eof,
    })
}

#[tauri::command]
fn delete_temp_media_file(path: String) {
    let p = Path::new(&path);
    if p.is_file() {
        let _ = fs::remove_file(p);
    }
}

/// Datamosh Studio nativo (Corte A->B, Bloom/Deslizar/Eco, Robar movimiento, Rítmico BPM y Vectores FFglitch).
#[tauri::command]
async fn datamosh_studio_native(
    app: tauri::AppHandle,
    req: datamosh::DatamoshStudioRequest,
) -> Result<datamosh::DatamoshStudioResult, String> {
    let ffmpeg = resolve_ffmpeg_path(&app)
        .ok_or_else(|| "FFmpeg no encontrado en la instalación de Monchi Editor.".to_string())?;
    let app_clone = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        datamosh::run_datamosh_studio(&app_clone, &ffmpeg, spawn_hidden_cmd, req)
    })
    .await
    .map_err(|e| format!("Error interno en Datamosh Studio: {}", e))?
}

/// Limpia en segundo plano carpetas y archivos temporales huérfanos con más de 24 h de antigüedad.
fn cleanup_stale_temp_files() {
    thread::spawn(|| {
        let tmp = std::env::temp_dir();
        let cutoff = std::time::Duration::from_secs(24 * 3600);
        let Ok(entries) = fs::read_dir(&tmp) else {
            return;
        };
        for ent in entries.flatten() {
            let p = ent.path();
            let Some(name) = p.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            let is_ours = name.starts_with("monchi_mosh_")
                || name.starts_with("monchi_rev_")
                || name.starts_with("monchi_editor_")
                || name.starts_with("monchi_save_");
            if !is_ours {
                continue;
            }
            if let Ok(meta) = fs::metadata(&p) {
                if let Ok(modified) = meta.modified() {
                    if let Ok(age) = modified.elapsed() {
                        if age > cutoff {
                            if p.is_dir() {
                                let _ = fs::remove_dir_all(&p);
                            } else {
                                let _ = fs::remove_file(&p);
                            }
                        }
                    }
                }
            }
        }
    });
}

fn main() {
    cleanup_stale_temp_files();
    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_desktop_capabilities,
            check_for_updates,
            install_update,
            reverse_video_native,
            compute_depth_native,
            download_youtube_mp4_native,
            datamosh_packets_native,
            datamosh_studio_native,
            write_temp_media_chunk,
            read_temp_media_chunk,
            delete_temp_media_file,
            list_cameras_native,
            list_system_fonts,
            start_live_datamosh_native,
            set_live_datamosh_controls_native,
            clean_live_datamosh_native,
            stop_live_datamosh_native,
            save_mp4_native,
            pick_export_folder_native,
            save_mp4_to_folder_native,
            save_monchi_project,
            open_external_url,
        ])
        .build(tauri::generate_context!())
        .expect("Error construyendo Monchi Editor");

    app.run(|_app_handle, event| {
        if matches!(
            event,
            tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }
        ) {
            live_mosh().stop();
        }
    });
}
