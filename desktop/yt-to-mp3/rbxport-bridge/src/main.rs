//! rbxport-bridge — CLI bridge sobre los crates `rbl-*` de chrisle/rbxport (GPL-2.0-or-later).
//! Fase 2: análisis offline de BPM, beatgrid, downbeat, key y confianza (electrónica vs normal)
//! más modo benchmark para validar baterías de 50-100 canciones reales antes de integrar UI y USB.

use std::env;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use rbl_analysis::{analyse_with, AnalysisPreset};
use rbl_anlz::encode::{author as author_anlz, pwv6, pwv7, BandColumn, Existing};
use rbl_anlz::Beat as AnlzBeat;
use rbl_audio::decode_mono;
use rbl_export::{
    export_with_options, CompatibilityFormat, ExportOptions, SourcePlaylist, SourceTrack,
};
use serde::{Deserialize, Serialize};

const AUDIO_EXTS: &[&str] = &["mp3", "flac", "wav", "aiff", "aif", "m4a"];

#[derive(Serialize)]
struct SegmentOut {
    from_secs: f64,
    to_secs: f64,
    bpm: f64,
    first_beat_secs: f64,
}

#[derive(Serialize)]
struct TrackAnalysisOut {
    path: String,
    filename: String,
    ok: bool,
    error: Option<String>,
    mode: String,
    duration_secs: f64,
    bpm: f64,
    confidence: f64,
    first_beat_secs: f64,
    first_downbeat_secs: Option<f64>,
    key_name: Option<String>,
    key_camelot: Option<String>,
    segment_count: usize,
    segments: Vec<SegmentOut>,
    beat_count: usize,
    beats: Vec<[u32; 2]>,
    waveform: Vec<u8>,
    waveform_low: Vec<u8>,
    waveform_mid: Vec<u8>,
    waveform_high: Vec<u8>,
    peak: f32,
    rms: f32,
    doubtful: bool,
    doubtful_reasons: Vec<String>,
    elapsed_ms: u128,
}

#[derive(Serialize)]
struct BatchSummaryOut {
    mode: String,
    total: usize,
    ok: usize,
    errors: usize,
    doubtful: usize,
    avg_elapsed_ms: u128,
    items: Vec<TrackAnalysisOut>,
}

fn downsample_waveform(
    cols: &[rbl_analysis::WaveformColumn],
    target: usize,
) -> (Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>) {
    if cols.is_empty() || target == 0 {
        return (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    }
    let n = cols.len();
    let out_len = target.min(n);
    let mut peaks = Vec::with_capacity(out_len);
    let mut lows = Vec::with_capacity(out_len);
    let mut mids = Vec::with_capacity(out_len);
    let mut highs = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let start = i * n / out_len;
        let end = ((i + 1) * n / out_len).max(start + 1).min(n);
        let mut p_max = 0u8;
        let mut l_max = 0u8;
        let mut m_max = 0u8;
        let mut h_max = 0u8;
        for c in &cols[start..end] {
            if c.peak > p_max {
                p_max = c.peak;
            }
            if c.low > l_max {
                l_max = c.low;
            }
            if c.mid > m_max {
                m_max = c.mid;
            }
            if c.high > h_max {
                h_max = c.high;
            }
        }
        peaks.push(p_max);
        lows.push(l_max);
        mids.push(m_max);
        highs.push(h_max);
    }
    (peaks, lows, mids, highs)
}

fn is_audio_file(p: &Path) -> bool {
    p.is_file()
        && p.extension()
            .and_then(|e| e.to_str())
            .map(|s| AUDIO_EXTS.contains(&s.to_ascii_lowercase().as_str()))
            .unwrap_or(false)
}

fn collect_inputs(paths: &[String]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for raw in paths {
        let p = PathBuf::from(raw);
        if p.is_file() {
            out.push(p);
        } else if p.is_dir() {
            collect_dir(&p, &mut out);
        }
    }
    out.sort();
    out
}

fn collect_dir(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            collect_dir(&p, out);
        } else if is_audio_file(&p) {
            out.push(p);
        }
    }
}

fn analyze_one(
    path: &Path,
    preset: AnalysisPreset,
    mode_name: &str,
    pwv6_out: Option<&Path>,
    pwv7_out: Option<&Path>,
) -> TrackAnalysisOut {
    let t0 = Instant::now();
    let filename = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string();

    let audio = match decode_mono(path, Some(600.0)) {
        Ok(a) => a,
        Err(e) => {
            return TrackAnalysisOut {
                path: path.display().to_string(),
                filename,
                ok: false,
                error: Some(e.to_string()),
                mode: mode_name.to_string(),
                duration_secs: 0.0,
                bpm: 0.0,
                confidence: 0.0,
                first_beat_secs: 0.0,
                first_downbeat_secs: None,
                key_name: None,
                key_camelot: None,
                segment_count: 0,
                segments: Vec::new(),
                beat_count: 0,
                beats: Vec::new(),
                waveform: Vec::new(),
                waveform_low: Vec::new(),
                waveform_mid: Vec::new(),
                waveform_high: Vec::new(),
                peak: 0.0,
                rms: 0.0,
                doubtful: true,
                doubtful_reasons: vec![format!("Error decodificando audio: {e}")],
                elapsed_ms: t0.elapsed().as_millis(),
            };
        }
    };

    let duration_secs = audio.duration_secs();
    let res = analyse_with(&audio.samples, audio.sample_rate, preset.options());
    let bpm = (res.tempo.bpm * 100.0).round() / 100.0;
    let confidence = (res.tempo.confidence * 1000.0).round() / 1000.0;
    let first_downbeat_secs = res
        .tempo
        .beats
        .iter()
        .find(|b| b.beat_number == 1)
        .map(|b| f64::from(b.time_ms) / 1000.0);

    let mut reasons = Vec::new();
    if bpm <= 0.0 || res.tempo.beats.is_empty() {
        reasons.push("No se detectó beatgrid estable".to_string());
    }
    if confidence < 0.35 {
        reasons.push(format!("Confianza de tempo baja ({:.0}%)", confidence * 100.0));
    }
    if bpm > 0.0 && (bpm < 78.0 || bpm > 176.0) {
        reasons.push(format!("BPM en el extremo ({bpm:.2}): revisar posible half/double tempo"));
    }
    if res.tempo.segments.len() > 3 {
        reasons.push(format!(
            "{} cambios de tempo detectados: revisar grid",
            res.tempo.segments.len()
        ));
    }

    let segments = res
        .tempo
        .segments
        .iter()
        .map(|s| SegmentOut {
            from_secs: (s.from_secs * 1000.0).round() / 1000.0,
            to_secs: (s.to_secs * 1000.0).round() / 1000.0,
            bpm: (s.bpm() * 100.0).round() / 100.0,
            first_beat_secs: (s.start_secs() * 1000.0).round() / 1000.0,
        })
        .collect::<Vec<_>>();

    let beats = res
        .tempo
        .beats
        .iter()
        .map(|b| [b.time_ms, u32::from(b.beat_number)])
        .collect::<Vec<_>>();

    // Escribir bytes exactos de RBXport/Rekordbox: PWV6 (1200 cols overview) y PWV7 (150 cols/s detail)
    if pwv6_out.is_some() || pwv7_out.is_some() {
        let band_cols: Vec<BandColumn> = res
            .waveform
            .columns
            .iter()
            .map(|c| BandColumn {
                low: c.low,
                mid: c.mid,
                high: c.high,
                peak: c.peak,
            })
            .collect();
        if let Some(p6) = pwv6_out {
            let _ = fs::write(p6, pwv6(&band_cols));
        }
        if let Some(p7) = pwv7_out {
            let _ = fs::write(p7, pwv7(&band_cols));
        }
    }

    let (waveform, waveform_low, waveform_mid, waveform_high) =
        downsample_waveform(&res.waveform.columns, 1600);

    TrackAnalysisOut {
        path: path.display().to_string(),
        filename,
        ok: true,
        error: None,
        mode: mode_name.to_string(),
        duration_secs: (duration_secs * 10.0).round() / 10.0,
        bpm,
        confidence,
        first_beat_secs: (res.tempo.first_beat_secs * 1000.0).round() / 1000.0,
        first_downbeat_secs,
        key_name: res.key.as_ref().map(|k| k.name.clone()),
        key_camelot: res.key.as_ref().map(|k| k.camelot()),
        segment_count: segments.len(),
        segments,
        beat_count: beats.len(),
        beats,
        waveform,
        waveform_low,
        waveform_mid,
        waveform_high,
        peak: res.peak,
        rms: res.rms,
        doubtful: !reasons.is_empty(),
        doubtful_reasons: reasons,
        elapsed_ms: t0.elapsed().as_millis(),
    }
}

#[derive(Deserialize)]
struct ExportTrackSpec {
    id: u64,
    source_path: String,
    title: String,
    artist: String,
    #[serde(default)]
    album: String,
    #[serde(default)]
    key: String,
    #[serde(default)]
    bpm: f64,
    #[serde(default)]
    duration_sec: f64,
    #[serde(default)]
    beats: Vec<[u32; 2]>,
    #[serde(default)]
    waveform: Vec<u8>,
    #[serde(default)]
    waveform_low: Vec<u8>,
    #[serde(default)]
    waveform_mid: Vec<u8>,
    #[serde(default)]
    waveform_high: Vec<u8>,
    #[serde(default)]
    pwv7_path: Option<String>,
}

#[derive(Deserialize)]
struct ExportPlaylistSpec {
    id: u64,
    name: String,
    track_indices: Vec<usize>,
}

#[derive(Deserialize)]
struct ExportUsbSpec {
    destination: String,
    #[serde(default = "default_true")]
    keep_unlisted: bool,
    #[serde(default)]
    compatibility: Option<String>,
    tracks: Vec<ExportTrackSpec>,
    playlists: Vec<ExportPlaylistSpec>,
}

fn default_true() -> bool {
    true
}

#[derive(Serialize)]
struct ExportUsbOut {
    ok: bool,
    error: Option<String>,
    verified: bool,
    one_library: bool,
    tracks: usize,
    playlists: usize,
    bytes_copied: u64,
    reused: usize,
    converted: usize,
    analysis_files: usize,
    pdb_bytes: usize,
    elapsed_ms: u64,
    skipped: Vec<String>,
    failed: Vec<String>,
    warnings: Vec<String>,
}

fn emit_progress(stage: &str, pct_x10: u32, done: usize, total: usize, title: &str) {
    let clean_title = title.replace(['|', '\r', '\n'], " ");
    let mut err = io::stderr().lock();
    let _ = writeln!(err, "PROGRESS|{stage}|{pct_x10}|{done}|{total}|{clean_title}");
    let _ = err.flush();
}

fn build_band_columns(t: &ExportTrackSpec) -> Vec<BandColumn> {
    if let Some(ref p7) = t.pwv7_path {
        if let Ok(bytes) = fs::read(p7) {
            let cols = bytes.len() / 3;
            if cols > 0 {
                let mut out = Vec::with_capacity(cols);
                for i in 0..cols {
                    let lo = bytes[i * 3].saturating_mul(2);
                    let mi = bytes[i * 3 + 1].saturating_mul(2);
                    let hi = bytes[i * 3 + 2].saturating_mul(2);
                    let pk = lo.max(mi).max(hi);
                    out.push(BandColumn { low: lo, mid: mi, high: hi, peak: pk });
                }
                return out;
            }
        }
    }
    let n = t.waveform.len();
    if n == 0 {
        return Vec::new();
    }
    let target = ((t.duration_sec.max(1.0) * 150.0).round() as usize).clamp(400, 90_000);
    let mut out = Vec::with_capacity(target);
    for i in 0..target {
        let src_idx = (i * n / target).min(n - 1);
        let peak = t.waveform[src_idx];
        let low = t.waveform_low.get(src_idx).copied().unwrap_or(peak / 2);
        let mid = t.waveform_mid.get(src_idx).copied().unwrap_or(peak / 2);
        let high = t.waveform_high.get(src_idx).copied().unwrap_or(peak / 3);
        out.push(BandColumn { low, mid, high, peak });
    }
    out
}

fn build_one_source_track(t: &ExportTrackSpec) -> SourceTrack {
    let tempo_x100 = (t.bpm.max(0.0) * 100.0).round().clamp(0.0, 65000.0) as u16;
    let anlz_beats: Vec<AnlzBeat> = t
        .beats
        .iter()
        .map(|b| AnlzBeat {
            beat_number: (b[1].clamp(1, 4)) as u16,
            tempo_x100: tempo_x100.max(1),
            time_ms: b[0],
        })
        .collect();
    let cols = build_band_columns(t);
    let analysis = if !cols.is_empty() || !anlz_beats.is_empty() {
        let af = author_anlz("", &anlz_beats, &cols, Existing::default());
        vec![
            ("DAT".to_string(), af.dat),
            ("EXT".to_string(), af.ext),
            ("2EX".to_string(), af.two_ex),
        ]
    } else {
        Vec::new()
    };
    let fsize = fs::metadata(&t.source_path).map(|m| m.len()).unwrap_or(0);
    SourceTrack {
        id: t.id,
        source_path: PathBuf::from(&t.source_path),
        title: t.title.clone(),
        artist: if t.artist.trim().is_empty() {
            "Unknown Artist".to_string()
        } else {
            t.artist.clone()
        },
        album: t.album.clone(),
        key: t.key.clone(),
        bpm_x100: u32::from(tempo_x100),
        duration_sec: t.duration_sec.round().clamp(0.0, 65535.0) as u16,
        file_size: fsize,
        analysis,
        ..SourceTrack::default()
    }
}

fn run_export_usb(spec_path: &Path) {
    let raw = match fs::read_to_string(spec_path) {
        Ok(s) => s,
        Err(e) => {
            let out = ExportUsbOut {
                ok: false,
                error: Some(format!("No se pudo leer el archivo de exportación: {e}")),
                verified: false,
                one_library: false,
                tracks: 0,
                playlists: 0,
                bytes_copied: 0,
                reused: 0,
                converted: 0,
                analysis_files: 0,
                pdb_bytes: 0,
                elapsed_ms: 0,
                skipped: Vec::new(),
                failed: Vec::new(),
                warnings: Vec::new(),
            };
            println!("{}", serde_json::to_string(&out).unwrap_or_default());
            process::exit(1);
        }
    };
    let spec: ExportUsbSpec = match serde_json::from_str(&raw) {
        Ok(s) => s,
        Err(e) => {
            let out = ExportUsbOut {
                ok: false,
                error: Some(format!("JSON de exportación inválido: {e}")),
                verified: false,
                one_library: false,
                tracks: 0,
                playlists: 0,
                bytes_copied: 0,
                reused: 0,
                converted: 0,
                analysis_files: 0,
                pdb_bytes: 0,
                elapsed_ms: 0,
                skipped: Vec::new(),
                failed: Vec::new(),
                warnings: Vec::new(),
            };
            println!("{}", serde_json::to_string(&out).unwrap_or_default());
            process::exit(1);
        }
    };

    let dest = PathBuf::from(&spec.destination);
    let total_tracks = spec.tracks.len().max(1);
    emit_progress("anlz", 20, 0, total_tracks, "Preparando waveforms y beatgrids…");

    // Paralelizar generación de archivos ANLZ en todos los núcleos de CPU
    let workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .min(total_tracks)
        .max(1);
    let chunk_size = total_tracks.div_ceil(workers);
    let done_counter = AtomicUsize::new(0);

    let mut src_tracks: Vec<SourceTrack> = Vec::with_capacity(spec.tracks.len());
    std::thread::scope(|s| {
        let mut handles = Vec::new();
        for chunk in spec.tracks.chunks(chunk_size) {
            let counter_ref = &done_counter;
            handles.push(s.spawn(move || {
                let mut local = Vec::with_capacity(chunk.len());
                for t in chunk {
                    let st = build_one_source_track(t);
                    let d = counter_ref.fetch_add(1, Ordering::Relaxed) + 1;
                    let pct = 20 + ((d * 100) / total_tracks) as u32; // 2% .. 12%
                    emit_progress("anlz", pct.min(120), d, total_tracks, &t.title);
                    local.push(st);
                }
                local
            }));
        }
        for h in handles {
            if let Ok(part) = h.join() {
                src_tracks.extend(part);
            }
        }
    });

    let src_playlists: Vec<SourcePlaylist> = spec
        .playlists
        .iter()
        .map(|p| SourcePlaylist {
            id: p.id,
            name: p.name.clone(),
            track_indices: p.track_indices.clone(),
            ..SourcePlaylist::default()
        })
        .collect();

    let compat = match spec.compatibility.as_deref() {
        Some("mp3") => Some(CompatibilityFormat::Mp3),
        Some("wav") => Some(CompatibilityFormat::Wav),
        Some("aiff") => Some(CompatibilityFormat::Aiff),
        _ => None,
    };
    let opts = ExportOptions {
        keep_unlisted: spec.keep_unlisted,
        compatibility: compat,
        ..ExportOptions::default()
    };

    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let mut last_stage = "";
    let mut last_title = String::new();
    let mut on_prog = |p: &rbl_export::ExportProgress| {
        let now = Instant::now();
        let stage_changed = p.stage != last_stage || p.title != last_title;
        if !stage_changed && now.duration_since(last_emit) < Duration::from_millis(90) {
            return;
        }
        last_emit = now;
        last_stage = p.stage;
        last_title = p.title.clone();

        let tr_tot = if p.tracks_total > 0 {
            p.tracks_total
        } else if p.total > 0 && p.unit == "tracks" {
            p.total
        } else {
            total_tracks
        };
        let tr_done = if p.tracks_total > 0 {
            p.tracks_done
        } else if p.unit == "tracks" {
            p.done
        } else {
            p.copied + p.reused
        };
        let sub_frac = if p.bytes_total > 0 {
            (p.bytes_done as f64 / p.bytes_total as f64).clamp(0.0, 1.0)
        } else if p.unit == "milliseconds" && p.total > 0 {
            (p.done as f64 / p.total as f64).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let track_frac = ((tr_done as f64 + sub_frac) / (tr_tot.max(1) as f64)).clamp(0.0, 1.0);

        let pct_x10: u32 = match p.stage {
            "recovering" | "planning" => 120 + (track_frac * 40.0) as u32,       // 12%..16%
            "checking" | "verifying-all" => 160 + (track_frac * 40.0) as u32,    // 16%..20%
            "copying" | "converting" => 200 + (track_frac * 680.0) as u32,       // 20%..88%
            "database" => 900,                                                    // 90%
            "verifying" => 940,                                                   // 94%
            "publishing" | "finalizing" => 980,                                   // 98%
            _ => 500,
        };
        emit_progress(p.stage, pct_x10.min(990), tr_done.min(tr_tot), tr_tot, &p.title);
    };

    match export_with_options(&dest, &src_tracks, &src_playlists, &[], &opts, &mut on_prog) {
        Ok(rep) => {
            let out = ExportUsbOut {
                ok: true,
                error: None,
                verified: rep.verified,
                one_library: rep.one_library,
                tracks: rep.tracks,
                playlists: rep.playlists,
                bytes_copied: rep.bytes_copied,
                reused: rep.reused,
                converted: rep.converted,
                analysis_files: rep.analysis_files,
                pdb_bytes: rep.pdb_bytes,
                elapsed_ms: rep.elapsed_ms,
                skipped: rep.skipped,
                failed: rep.failed,
                warnings: rep
                    .warnings
                    .into_iter()
                    .map(|w| format!("{}: {}", w.title, w.reason))
                    .collect(),
            };
            println!("{}", serde_json::to_string(&out).unwrap_or_default());
        }
        Err(e) => {
            let out = ExportUsbOut {
                ok: false,
                error: Some(e.to_string()),
                verified: false,
                one_library: false,
                tracks: 0,
                playlists: 0,
                bytes_copied: 0,
                reused: 0,
                converted: 0,
                analysis_files: 0,
                pdb_bytes: 0,
                elapsed_ms: 0,
                skipped: Vec::new(),
                failed: Vec::new(),
                warnings: Vec::new(),
            };
            println!("{}", serde_json::to_string(&out).unwrap_or_default());
            process::exit(1);
        }
    }
}

fn write_csv(path: &Path, items: &[TrackAnalysisOut]) -> std::io::Result<()> {
    let mut out = String::from(
        "filename,ok,bpm,confidence,first_downbeat_secs,key,camelot,segments,doubtful,reasons,elapsed_ms\n",
    );
    for it in items {
        let esc = |s: &str| format!("\"{}\"", s.replace('"', "\"\""));
        let line = format!(
            "{},{},{:.2},{:.3},{},{},{},{},{},{},{}\n",
            esc(&it.filename),
            it.ok,
            it.bpm,
            it.confidence,
            it.first_downbeat_secs
                .map(|v| format!("{v:.3}"))
                .unwrap_or_default(),
            esc(it.key_name.as_deref().unwrap_or("")),
            esc(it.key_camelot.as_deref().unwrap_or("")),
            it.segment_count,
            it.doubtful,
            esc(&it.doubtful_reasons.join("; ")),
            it.elapsed_ms,
        );
        out.push_str(&line);
    }
    fs::write(path, out)
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() || args[0] == "--help" || args[0] == "-h" {
        eprintln!(
            "Uso:\n  rbxport-bridge analyze [--mode electronic|normal] [--csv salida.csv] <archivo_o_carpeta...>\n  rbxport-bridge export-usb --spec <export.json>"
        );
        process::exit(0);
    }

    let cmd = args[0].as_str();
    if cmd == "export-usb" {
        let mut spec_path: Option<PathBuf> = None;
        let mut i = 1;
        while i < args.len() {
            if args[i] == "--spec" && i + 1 < args.len() {
                spec_path = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            } else {
                i += 1;
            }
        }
        match spec_path {
            Some(p) => run_export_usb(&p),
            None => {
                eprintln!("Falta --spec <export.json>");
                process::exit(2);
            }
        }
        return;
    }

    if cmd != "analyze" && cmd != "benchmark" {
        eprintln!("Subcomando no reconocido: {cmd}");
        process::exit(2);
    }

    let mut mode_name = "electronic".to_string();
    let mut csv_out: Option<PathBuf> = None;
    let mut pwv6_out: Option<PathBuf> = None;
    let mut pwv7_out: Option<PathBuf> = None;
    let mut raw_paths: Vec<String> = Vec::new();
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--mode" if i + 1 < args.len() => {
                mode_name = args[i + 1].to_ascii_lowercase();
                i += 2;
            }
            "--csv" if i + 1 < args.len() => {
                csv_out = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--pwv6" if i + 1 < args.len() => {
                pwv6_out = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            "--pwv7" if i + 1 < args.len() => {
                pwv7_out = Some(PathBuf::from(&args[i + 1]));
                i += 2;
            }
            other => {
                raw_paths.push(other.to_string());
                i += 1;
            }
        }
    }

    let preset = if mode_name == "normal" {
        AnalysisPreset::Rekordbox
    } else {
        mode_name = "electronic".to_string();
        AnalysisPreset::Rbxport
    };

    let files = collect_inputs(&raw_paths);
    if files.is_empty() {
        eprintln!("No se encontraron archivos de audio válidos.");
        process::exit(1);
    }

    let total = files.len();
    let mut items = Vec::with_capacity(total);
    let mut total_ms: u128 = 0;

    for (idx, p) in files.iter().enumerate() {
        if cmd == "benchmark" {
            eprintln!(
                "[{}/{}] Analizando {}...",
                idx + 1,
                total,
                p.file_name().and_then(|s| s.to_str()).unwrap_or("")
            );
        }
        let r = analyze_one(
            p,
            preset,
            &mode_name,
            if total == 1 { pwv6_out.as_deref() } else { None },
            if total == 1 { pwv7_out.as_deref() } else { None },
        );
        total_ms += r.elapsed_ms;
        items.push(r);
    }

    if let Some(csv_p) = csv_out {
        if let Err(e) = write_csv(&csv_p, &items) {
            eprintln!("Error escribiendo CSV {}: {e}", csv_p.display());
        }
    }

    let ok_cnt = items.iter().filter(|x| x.ok).count();
    let err_cnt = total - ok_cnt;
    let doubt_cnt = items.iter().filter(|x| x.doubtful).count();
    let summary = BatchSummaryOut {
        mode: mode_name,
        total,
        ok: ok_cnt,
        errors: err_cnt,
        doubtful: doubt_cnt,
        avg_elapsed_ms: total_ms / (total.max(1) as u128),
        items,
    };

    if let Ok(json) = serde_json::to_string_pretty(&summary) {
        println!("{json}");
    }
}
