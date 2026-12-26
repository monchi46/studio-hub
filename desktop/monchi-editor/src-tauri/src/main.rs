#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::Engine as _;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use tauri::Manager;

#[derive(Debug, Clone, Serialize)]
struct DesktopCapabilities {
    is_desktop: bool,
    version: String,
    ffmpeg_available: bool,
    gpu_encoder: String,
    gpu_label: String,
}

static CACHED_CAPS: OnceLock<DesktopCapabilities> = OnceLock::new();

fn resolve_ffmpeg_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    // 1. Binario empaquetado junto al instalador (resources/bin/ffmpeg.exe)
    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("bin").join(if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" });
        if bundled.is_file() {
            return Some(bundled);
        }
    }
    // 2. Junto al ejecutable
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let beside = dir.join("bin").join(if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" });
            if beside.is_file() {
                return Some(beside);
            }
        }
    }
    // 3. FFmpeg del sistema en PATH
    let sys_name = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
    if Command::new(sys_name).arg("-version").output().is_ok() {
        return Some(PathBuf::from(sys_name));
    }
    None
}

fn probe_encoder(ffmpeg: &Path, encoder: &str) -> bool {
    let mut cmd = Command::new(ffmpeg);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let out = cmd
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

    // Detección universal: NVIDIA NVENC -> AMD AMF -> Intel QuickSync -> CPU libx264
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

#[tauri::command]
fn get_desktop_capabilities(app: tauri::AppHandle) -> DesktopCapabilities {
    detect_capabilities(&app)
}

#[tauri::command]
fn save_mp4_native(
    app: tauri::AppHandle,
    mp4_base64: String,
    suggested_name: String,
    reencode_gpu: bool,
) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(mp4_base64.trim())
        .map_err(|e| format!("Datos MP4 inválidos: {e}"))?;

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

    if !reencode_gpu {
        fs::write(&dest, &bytes).map_err(|e| format!("No se pudo escribir el MP4: {e}"))?;
        return Ok(dest.to_string_lossy().to_string());
    }

    if let Some(ffmpeg) = resolve_ffmpeg_path(&app) {
        let caps = detect_capabilities(&app);
        let tmp_in = std::env::temp_dir().join(format!("monchi_in_{}.mp4", std::process::id()));
        fs::write(&tmp_in, &bytes).map_err(|e| format!("No se pudo preparar temporal: {e}"))?;

        let mut cmd = Command::new(&ffmpeg);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let status = cmd
            .args([
                "-y",
                "-i",
                tmp_in.to_str().unwrap_or_default(),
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
        let _ = fs::remove_file(&tmp_in);

        if matches!(status, Ok(s) if s.success()) {
            return Ok(dest.to_string_lossy().to_string());
        }
    }

    // Si FFmpeg falló o no está presente, guardar el MP4 validado directamente
    fs::write(&dest, &bytes).map_err(|e| format!("No se pudo escribir el MP4: {e}"))?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
fn save_monchi_project(suggested_name: String, json_content: String) -> Result<String, String> {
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
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    {
        Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_desktop_capabilities,
            save_mp4_native,
            save_monchi_project,
            open_external_url,
        ])
        .run(tauri::generate_context!())
        .expect("Error arrancando Monchi Editor");
}
