//! rbxport-bridge — CLI bridge sobre los crates `rbl-*` de chrisle/rbxport (GPL-2.0-or-later).
//! Fase 2: análisis offline de BPM, beatgrid, downbeat, key y confianza (electrónica vs normal)
//! más modo benchmark para validar baterías de 50-100 canciones reales antes de integrar UI y USB.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process;
use std::time::Instant;

use rbl_analysis::{analyse_with, AnalysisPreset};
use rbl_audio::decode_mono;
use serde::Serialize;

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

fn downsample_waveform(cols: &[rbl_analysis::WaveformColumn], target: usize) -> (Vec<u8>, Vec<u8>) {
    if cols.is_empty() || target == 0 {
        return (Vec::new(), Vec::new());
    }
    let n = cols.len();
    let out_len = target.min(n);
    let mut peaks = Vec::with_capacity(out_len);
    let mut lows = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let start = i * n / out_len;
        let end = ((i + 1) * n / out_len).max(start + 1).min(n);
        let mut p_max = 0u8;
        let mut l_max = 0u8;
        for c in &cols[start..end] {
            if c.peak > p_max {
                p_max = c.peak;
            }
            if c.low > l_max {
                l_max = c.low;
            }
        }
        peaks.push(p_max);
        lows.push(l_max);
    }
    (peaks, lows)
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

fn analyze_one(path: &Path, preset: AnalysisPreset, mode_name: &str) -> TrackAnalysisOut {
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
    let (waveform, waveform_low) = downsample_waveform(&res.waveform.columns, 600);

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
        peak: res.peak,
        rms: res.rms,
        doubtful: !reasons.is_empty(),
        doubtful_reasons: reasons,
        elapsed_ms: t0.elapsed().as_millis(),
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
            "Uso:\n  rbxport-bridge analyze [--mode electronic|normal] [--csv salida.csv] <archivo_o_carpeta...>"
        );
        process::exit(0);
    }

    let cmd = args[0].as_str();
    if cmd != "analyze" && cmd != "benchmark" {
        eprintln!("Subcomando no reconocido: {cmd}");
        process::exit(2);
    }

    let mut mode_name = "electronic".to_string();
    let mut csv_out: Option<PathBuf> = None;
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
        let r = analyze_one(p, preset, &mode_name);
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
