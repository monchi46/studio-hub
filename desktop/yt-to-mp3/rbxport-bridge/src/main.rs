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

use rbl_analysis::downbeat::{band_frames, beat_profiles_from};
use rbl_analysis::onset::{onset_envelope, onset_envelope_band, Band, OnsetEnvelope};
use rbl_analysis::tempo::tempo_candidates;
use rbl_analysis::{analyse_grid_with, analyse_with, AnalysisOptions, AnalysisPreset};
use rbl_anlz::encode::{
    author as author_anlz, author_with_rekordbox_waves_and_pvbr, pwv6, pwv7, BandColumn, Existing,
    RekordboxWaves,
};
use rbl_anlz::Beat as AnlzBeat;
use rbl_analysis::wave_creator::WaveCreator;
use rbl_audio::{decode_mono, MonoStream};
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
    drop_secs: Option<f64>,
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


/// Rango de BPM pedido por el usuario (restricción dura de búsqueda).
#[derive(Clone, Copy)]
struct BpmRange { min: f64, max: f64 }
impl Default for BpmRange { fn default() -> Self { Self { min: 70.0, max: 180.0 } } }
impl BpmRange {
    fn custom(self) -> bool { (self.min - 70.0).abs() > 0.01 || (self.max - 180.0).abs() > 0.01 }
    fn options(self, preset: AnalysisPreset) -> AnalysisOptions {
        let mut o = preset.options();
        o.tempo.min_bpm = self.min;
        o.tempo.max_bpm = self.max;
        if !self.custom() {
            // Prior mucho más plano y centrado más abajo: el de 132/0.5
            // empujaba un dembow de 85 a su doble (170) sin preset. Con
            // centro 112 y ancho 0.85 el doble solo gana ~7% de prior y
            // decide la plantilla rítmica de abajo.
            o.tempo.prior_centre = 112.0;
            o.tempo.prior_width = 0.85;
        }
        if self.custom() {
            // El prior por defecto (132) empuja un dembow de 85 a su doble
            // (170) y un 95 a 142. Con rango elegido, el prior se centra en
            // el rango: la octava la decide el rango, no el género house.
            o.tempo.prior_centre = (self.min * self.max).sqrt();
            o.tempo.prior_width = ((self.max / self.min).ln() / 2.0).max(0.18);
        }
        o
    }
}

/// Ratios que un patrón rítmico produce solo (tresillo/dembow): un
/// «cambio de tempo» de exactamente eso es el patrón, no un cambio.
/// 0.8/1.25 es el del dembow con la caja fuerte: las ventanas locales
/// miden 5 semicorcheas (1.25 beats) y el modo que sigue cambios
/// reetiquetaba todo el tema a 0.8x (95 -> 76, 100 -> 80).
fn alias_ratio(a: f64, b: f64) -> bool {
    if a <= 0.0 || b <= 0.0 { return false; }
    let r = a / b;
    [0.5, 2.0 / 3.0, 0.75, 0.8, 1.25, 4.0 / 3.0, 1.5, 2.0]
        .iter().any(|&x| (r - x).abs() < 0.015 * x)
}


// ---------------------------------------------------------------------------
// Re-puntuación de alias por plantilla rítmica por bandas.
//
// El candidato global (autocorrelación + Fourier) confunde el patrón con el
// tempo: dembow 85 -> 170 (doble, los hats a corcheas mandan), 95 -> 76
// (el hueco de 5 semicorcheas entre cajas). Aquí cada alias del candidato
// (x0.5, x0.75, x0.8, x1.25, x1.5, x2...) se puntúa contra plantillas de
// género sobre perfiles de 16 semicorcheas por banda (grave/medio/agudo):
// bombo en los beats, caja dembow 3+3+2 (semicorcheas 3,6,11,14), caja en
// 2 y 4, caja trap en el 3, hats a corcheas/contratiempo/semicorcheas.
// La fase se busca en 64 pasos por compás, así que tempo y posición del
// compás se deciden juntos. Sin preset: en el sintético dembow 85-105
// (20 temas) el verdadero gana a su doble por ~0.25 de plantilla.

fn normalized_env(mut env: OnsetEnvelope) -> OnsetEnvelope {
    if env.values.is_empty() { return env; }
    let mut sorted = env.values.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p99 = sorted[((sorted.len() as f64 * 0.99) as usize).min(sorted.len() - 1)].max(1e-6);
    for v in &mut env.values { *v = (*v / p99).clamp(0.0, 1.2); }
    env
}

fn env_peak(env: &OnsetEnvelope, t: f64) -> f64 {
    if env.rate <= 0.0 || env.values.is_empty() { return 0.0; }
    let i = ((t - env.origin_secs) * env.rate).round() as i64;
    let mut best = 0.0f64;
    for j in (i - 2)..=(i + 2) {
        if j >= 0 {
            if let Some(v) = env.values.get(j as usize) { best = best.max(f64::from(*v)); }
        }
    }
    best
}

fn slot_profile(env: &OnsetEnvelope, bars: &[f64], period: f64) -> [f64; 16] {
    let mut prof = [0.0f64; 16];
    for (k, slot) in prof.iter_mut().enumerate() {
        let t_off = k as f64 * period / 4.0;
        *slot = bars.iter().map(|b| env_peak(env, b + t_off)).sum::<f64>() / bars.len().max(1) as f64;
    }
    let m = prof.iter().copied().fold(0.0f64, f64::max);
    if m > 0.0 { for v in &mut prof { *v /= m; } }
    prof
}

fn template_slots(prof: &[f64; 16], slots: &[usize], penalty: f64) -> f64 {
    let on: f64 = slots.iter().map(|&i| prof[i]).sum::<f64>() / slots.len().max(1) as f64;
    let off: Vec<f64> = (0..16).filter(|i| !slots.contains(i)).map(|i| prof[i]).collect();
    let off_mean = off.iter().sum::<f64>() / off.len().max(1) as f64;
    on - penalty * off_mean
}

/// Puntuación de género (la mejor plantilla) y fase del compás para un BPM.
fn genre_score(envs: &[OnsetEnvelope; 3], bpm: f64, duration: f64) -> (f64, f64) {
    let period = 60.0 / bpm;
    let bar = 4.0 * period;
    let mut best = (f64::NEG_INFINITY, 0.0f64);
    for ph in 0..64 {
        let phase = ph as f64 / 64.0 * bar;
        let mut bars = Vec::new();
        let mut t = phase;
        while t + bar <= duration { bars.push(t); t += bar; }
        if bars.len() < 4 { continue; }
        let lp = slot_profile(&envs[0], &bars, period);
        let mp = slot_profile(&envs[1], &bars, period);
        let hp = slot_profile(&envs[2], &bars, period);
        let kick4 = template_slots(&lp, &[0, 4, 8, 12], 0.45);
        let kick2 = template_slots(&lp, &[0, 8], 0.45);
        let kick = kick4.max(kick2 * 0.95);
        let dem_sn = template_slots(&mp, &[3, 6, 11, 14], 0.45);
        let back = template_slots(&mp, &[4, 12], 0.45);
        let trap_sn = template_slots(&mp, &[8], 0.45);
        let hat8 = template_slots(&hp, &[0, 2, 4, 6, 8, 10, 12, 14], 0.3);
        let offhat = template_slots(&hp, &[2, 6, 10, 14], 0.3);
        let hat16 = hp.iter().sum::<f64>() / 16.0;
        let trap_kick = template_slots(&lp, &[0, 3, 8, 10], 0.45);
        let dnb_kick = template_slots(&lp, &[0, 10], 0.45);
        let dembow = 0.40 * kick + 0.40 * dem_sn + 0.20 * hat8;
        let house = 0.45 * kick4 + 0.25 * back + 0.30 * offhat;
        let trap = 0.30 * trap_kick + 0.30 * trap_sn + 0.40 * hat16;
        let dnb = 0.35 * dnb_kick + 0.35 * back + 0.30 * hat8;
        let genre = dembow.max(house).max(trap).max(dnb);
        if genre > best.0 { best = (genre, phase); }
    }
    best
}

/// Elige entre los alias de las semillas por plantilla. Devuelve
/// (bpm elegido, margen sobre el segundo, puntuación de plantilla,
/// si el elegido es la semilla global, bpm del segundo).
fn rescore_aliases(
    samples: &[f32],
    sample_rate: u32,
    seeds: &[f64],
    range: BpmRange,
    duration: f64,
) -> Option<(f64, f64, f64, bool, f64)> {
    if seeds.is_empty() || duration < 8.0 { return None; }
    let envs = [
        normalized_env(onset_envelope_band(samples, sample_rate, Band::LOW)),
        normalized_env(onset_envelope_band(samples, sample_rate, Band { low_hz: 1200.0, high_hz: 5000.0, frame: 1024 })),
        normalized_env(onset_envelope_band(samples, sample_rate, Band { low_hz: 6000.0, high_hz: f32::INFINITY, frame: 1024 })),
    ];
    if envs.iter().any(|e| e.values.is_empty()) { return None; }
    let mut cands: Vec<f64> = Vec::new();
    for &seed in seeds {
        for ratio in [1.0, 0.8, 1.25, 0.5, 2.0, 0.75, 1.5, 2.0 / 3.0, 4.0 / 3.0] {
            let c = seed * ratio;
            if c >= range.min && c <= range.max && !cands.iter().any(|b| (b - c).abs() < c * 0.01) {
                cands.push(c);
            }
        }
    }
    if cands.len() < 2 { return None; }
    let top_seed = seeds[0];
    let mut scored: Vec<(f64, f64, f64)> = cands.iter().map(|&c| {
        let (genre, _phase) = genre_score(&envs, c, duration);
        // Bonus a la semilla del candidato global: su evidencia acústica
        // (autocorrelación + Fourier) cuenta de verdad. Con 0.04 la
        // plantilla tumbaba la semilla por márgenes ridículos y el
        // criterio de dudoso marcaba media biblioteca (50/120 reales).
        // 0.10: un alias solo gana si explica el patrón claramente mejor
        // (el dembow doblado pierde por ~0.25 de plantilla, sigue
        // corrigiéndose); prior débil centrado en 112 sin preset.
        let seed_bonus = if (c - top_seed).abs() < c * 0.01 { 0.10 } else { 0.0 };
        let prior = if range.custom() { 0.0 } else {
            0.05 * (-0.5 * ((c / 112.0).ln() / 0.85).powi(2)).exp()
        };
        (genre + seed_bonus + prior, c, genre)
    }).collect();
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let margin = scored[0].0 - scored.get(1).map_or(0.0, |s| s.0);
    let is_seed = (scored[0].1 - top_seed).abs() < scored[0].1 * 0.01;
    let runner = scored.get(1).map_or(0.0, |s| s.1);
    Some((scored[0].1, margin, scored[0].2, is_seed, runner))
}

/// Fase del compás (qué beat es el 1, el triángulo rojo) y drop principal.
///
/// La marca roja son los downbeats: si la fase va corrida 1-3 beats, el
/// drop no cae en rojo aunque el BPM esté bien. Se re-evalúan las 4
/// rotaciones con novedad estructural en los downbeats (la música cambia
/// en frases) + entrada de grave en el 1, y solo se rota con margen claro.
/// El drop se busca como salto sostenido de energía grave+percusión tras
/// intro/build, anclado a downbeat y con bonus de frase 4/8/16 compases;
/// no el primer pico. Devuelve el segundo del drop si lo hay.
fn fix_phase_and_drop(
    samples: &[f32],
    sample_rate: u32,
    beats: &mut [rbl_analysis::Beat],
) -> Option<f64> {
    if beats.len() < 32 { return None; }
    let beat_secs: Vec<f64> = beats.iter().map(|b| f64::from(b.time_ms) / 1000.0).collect();
    let frames = band_frames(samples, sample_rate);
    if frames.is_empty() { return None; }
    let profiles = beat_profiles_from(&frames, sample_rate, &beat_secs);
    if profiles.len() != beats.len() { return None; }
    let low_of = |p: &[f64; rbl_analysis::downbeat::BANDS]| p[0..4].iter().sum::<f64>() / 4.0;

    // --- rotación de fase ---
    let current = beats.iter().position(|b| b.beat_number == 1).map_or(0, |i| i % 4);
    let mut rot_scores = [0.0f64; 4];
    for (r, score) in rot_scores.iter_mut().enumerate() {
        // Novedad en downbeats: distancia de perfil 4 compases antes/después.
        let mut novelties: Vec<f64> = Vec::new();
        let mut i = r;
        while i + 16 <= profiles.len() {
            if i >= 16 {
                let mut d = 0.0;
                for b in 0..rbl_analysis::downbeat::BANDS {
                    let before: f64 = profiles[i - 16..i].iter().map(|p| p[b]).sum::<f64>() / 16.0;
                    let after: f64 = profiles[i..i + 16].iter().map(|p| p[b]).sum::<f64>() / 16.0;
                    d += (after - before).powi(2);
                }
                novelties.push(d.sqrt());
            }
            i += 4;
        }
        novelties.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));
        let novelty: f64 = novelties.iter().take(3).sum();
        // Grave en el 1 frente a los demás beats.
        let (mut on, mut on_n, mut off, mut off_n) = (0.0, 0usize, 0.0, 0usize);
        for (idx, p) in profiles.iter().enumerate() {
            if idx % 4 == r { on += low_of(p); on_n += 1; } else { off += low_of(p); off_n += 1; }
        }
        let low_entrance = on / on_n.max(1) as f64 - off / off_n.max(1) as f64;
        *score = novelty + 0.8 * low_entrance;
    }
    let best_r = (0..4).max_by(|&a, &b| rot_scores[a].partial_cmp(&rot_scores[b]).unwrap_or(std::cmp::Ordering::Equal)).unwrap_or(current);
    if best_r != current && rot_scores[best_r] > rot_scores[current] + 0.35 {
        for (idx, beat) in beats.iter_mut().enumerate() {
            beat.beat_number = (((idx + 4 - best_r) % 4) + 1) as u16;
        }
    }

    // --- drop principal ---
    let downbeats: Vec<usize> = beats.iter().enumerate()
        .filter(|(_, b)| b.beat_number == 1).map(|(i, _)| i).collect();
    if downbeats.len() < 8 { return None; }
    // Energía log por compás: grave / medio / agudo.
    let bar_energy: Vec<[f64; 3]> = downbeats.iter().map(|&i| {
        let end = (i + 4).min(profiles.len());
        let mut e = [0.0f64; 3];
        for p in &profiles[i..end] {
            e[0] += p[0..4].iter().sum::<f64>() / 4.0;
            e[1] += p[4..9].iter().sum::<f64>() / 5.0;
            e[2] += p[9..12].iter().sum::<f64>() / 3.0;
        }
        let n = (end - i).max(1) as f64;
        [e[0] / n, e[1] / n, e[2] / n]
    }).collect();
    let mean = |rows: &[[f64; 3]]| -> [f64; 3] {
        let mut m = [0.0f64; 3];
        for r in rows { for k in 0..3 { m[k] += r[k]; } }
        let n = rows.len().max(1) as f64;
        [m[0] / n, m[1] / n, m[2] / n]
    };
    // Si ya empieza a tope (grave de los 4 primeros compases cerca del
    // máximo), el primer drop es el compás 0, no el segundo drop.
    let max_low4 = (0..bar_energy.len().saturating_sub(3))
        .map(|j| mean(&bar_energy[j..j + 4])[0]).fold(f64::NEG_INFINITY, f64::max);
    if mean(&bar_energy[0..4.min(bar_energy.len())])[0] >= max_low4 - 0.35 {
        return Some(beat_secs[downbeats[0]]);
    }
    let mut best: Option<(f64, usize)> = None;
    for j in 2..bar_energy.len().saturating_sub(3) {
        let prev = mean(&bar_energy[j.saturating_sub(4)..j]);
        let next = mean(&bar_energy[j..j + 4]);
        let next8 = mean(&bar_energy[j..(j + 8).min(bar_energy.len())]);
        let mut s = 1.2 * (next[0] - prev[0]) + 0.7 * (next[1] - prev[1]) + 0.25 * (next[2] - prev[2]);
        s += 0.35 * (next8[0] - prev[0]);
        if j >= 6 {
            // Build antes: agudo subiendo sin grave.
            s += 0.2 * (mean(&bar_energy[j - 2..j])[2] - mean(&bar_energy[j - 6..j - 2])[2]).max(0.0);
        }
        if j % 16 == 0 { s += 0.35; } else if j % 8 == 0 { s += 0.28; } else if j % 4 == 0 { s += 0.18; }
        s -= 0.012 * j as f64;
        if best.is_none_or(|(bs, _)| s > bs) { best = Some((s, j)); }
    }
    let (score, j) = best?;
    if score < 0.6 { return None; }
    Some(beat_secs[downbeats[j]])
}

fn analyze_one(
    path: &Path,
    preset: AnalysisPreset,
    mode_name: &str,
    range: BpmRange,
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
                drop_secs: None,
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
    let options = range.options(preset);
    let mut res = analyse_with(&audio.samples, audio.sample_rate, options);
    let mut guard_reason: Option<String> = None;
    // Re-puntuación de alias por plantilla (sin preset también): si el
    // alias elegido por plantilla difiere del candidato global, se
    // re-analiza restringido a ese BPM para que grid/fase sean los suyos.
    let mut template_info: Option<(f64, f64, bool, f64)> = None;
    {
        let env = onset_envelope(&audio.samples, audio.sample_rate);
        let cands = tempo_candidates(&env, options.tempo);
        let mut seeds: Vec<f64> = Vec::new();
        if let Some(top) = cands.first() { seeds.push(top.bpm); }
        if res.tempo.bpm > 0.0 && !seeds.iter().any(|b| (b - res.tempo.bpm).abs() < 1.0) {
            seeds.push(res.tempo.bpm);
        }
        if let Some((chosen, margin, genre, is_seed, runner)) =
            rescore_aliases(&audio.samples, audio.sample_rate, &seeds, range, duration_secs)
        {
            template_info = Some((margin, genre, is_seed, runner));
            if res.tempo.bpm > 0.0 && (chosen / res.tempo.bpm - 1.0).abs() > 0.015 {
                let mut narrow = options;
                narrow.tempo.min_bpm = (chosen * 0.975).max(range.min);
                narrow.tempo.max_bpm = (chosen * 1.025).min(range.max);
                narrow.tempo.prior_centre = chosen;
                narrow.tempo.prior_width = 0.2;
                let re = analyse_with(&audio.samples, audio.sample_rate, narrow);
                if re.tempo.bpm > 0.0 && (re.tempo.bpm / chosen - 1.0).abs() < 0.03 {
                    guard_reason = Some(format!(
                        "Plantilla rítmica: {:.2} BPM explica el patrón mejor que {:.2} (alias); se usa {:.2}",
                        chosen, res.tempo.bpm, re.tempo.bpm
                    ));
                    res = re;
                }
            }
        }
    }
    if options.tempo.follow_changes && res.tempo.bpm > 0.0 {
        // Referencia a tempo constante: el candidato global sin seguir
        // cambios. Si el modo que sigue cambios arranca en un alias
        // rítmico de ese candidato (o fuera del rango pedido), ha
        // confundido el patrón con un cambio de tempo: se usa la
        // referencia, cuyo grid es el del candidato.
        let mut ref_options = options;
        ref_options.tempo.follow_changes = false;
        let reference = analyse_grid_with(&audio.samples, audio.sample_rate, ref_options);
        let out_of_range = res.tempo.segments.iter().any(|sg| {
            let b = sg.bpm();
            b > 0.0 && (b < range.min - 0.5 || b > range.max + 0.5)
        });
        if reference.bpm > 0.0
            && (out_of_range
                || ((res.tempo.bpm / reference.bpm - 1.0).abs() > 0.02
                    && alias_ratio(res.tempo.bpm, reference.bpm)))
        {
            guard_reason = Some(format!(
                "El seguimiento de cambios leía {:.2} BPM (alias rítmico del patrón); se usa el tempo constante {:.2}",
                res.tempo.bpm, reference.bpm
            ));
            res.tempo = reference;
        }
    }
    // Fase del compás (triángulo rojo) y drop principal.
    let drop_secs = fix_phase_and_drop(&audio.samples, audio.sample_rate, &mut res.tempo.beats);
    let bpm = (res.tempo.bpm * 100.0).round() / 100.0;
    let confidence = (res.tempo.confidence * 1000.0).round() / 1000.0;
    let first_downbeat_secs = drop_secs.or_else(|| res
        .tempo
        .beats
        .iter()
        .find(|b| b.beat_number == 1)
        .map(|b| f64::from(b.time_ms) / 1000.0));

    let mut reasons = Vec::new();
    if let Some(g) = guard_reason { reasons.push(g); }
    if bpm <= 0.0 || res.tempo.beats.is_empty() {
        reasons.push("No se detectó beatgrid estable".to_string());
    }
    if confidence < 0.35 {
        reasons.push(format!("Confianza de tempo baja ({:.0}%)", confidence * 100.0));
    }
    if bpm > 0.0 && !range.custom() && (bpm < 78.0 || bpm > 176.0) {
        reasons.push(format!("BPM en el extremo ({bpm:.2}): revisar posible half/double tempo"));
    }
    // La confianza ignora la octava (el rival relacionado se excluye), así
    // que un dembow doblado sale con confianza 100%. Si el candidato a la
    // mitad puntúa casi como el ganador, avisar aunque la confianza sea alta.
    if bpm >= 150.0 && bpm / 2.0 >= range.min {
        let env = onset_envelope(&audio.samples, audio.sample_rate);
        let cands = tempo_candidates(&env, options.tempo);
        if let Some(win) = cands.first() {
            if let Some(half) = cands.iter().find(|c| (c.bpm - bpm / 2.0).abs() < bpm * 0.02) {
                if win.score > 0.0 && half.score >= win.score * 0.85 {
                    reasons.push(format!(
                        "Posible double tempo: la mitad ({:.2} BPM) puntúa parecido; revisar",
                        half.bpm
                    ));
                }
            }
        }
    }
    // Dudoso por alias SOLO en empate realísimo con evidencia débil.
    // Antes: margen <0.03 a secas -> 50 de 120 temas reales dudosos,
    // porque en música real (voces, 808, swing) los márgenes de
    // plantilla son pequeños casi siempre. Si la semilla global y la
    // plantilla coinciden, hay dos evidencias de acuerdo: no es dudoso
    // aunque el margen sea corto. Solo se avisa cuando la plantilla
    // tumba a la semilla por menos de 0.01 (empate que decide el azar)
    // o cuando el empate es total (<0.004) con plantilla y confianza
    // flojas. Simulación variada (work/sim_margins.py): dudosos por
    // alias ~1% y acierto mejor que con el criterio anterior.
    if let Some((margin, genre, is_seed, runner)) = template_info {
        let overturn_tie = margin < 0.01 && !is_seed && confidence < 0.80;
        let dead_tie_weak = margin < 0.004 && genre < 0.30 && confidence < 0.65;
        if bpm > 0.0 && (overturn_tie || dead_tie_weak) {
            reasons.push(format!(
                "Alias de tempo ambiguo ({bpm:.2} frente a {runner:.2} BPM, empate de plantilla): revisar"
            ));
        }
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
        drop_secs,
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
        // El aviso de la guarda anti-alias es informativo: el grid ya es el bueno.
        doubtful: reasons.iter().any(|r| !r.starts_with("El seguimiento") && !r.starts_with("Plantilla rítmica")),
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

/// Waveforms tal como las escribe rekordbox 6/7 (azul, RGB y 3 bandas con su
/// ganancia PWVC), calculadas desde el audio con el WaveCreator de rbxport.
/// Sin esto el .2EX salía sin PWVC y rekordbox avisaba de análisis antiguo.
fn rekordbox_waves_from_audio(path: &Path) -> Option<RekordboxWaves> {
    let mut stream = MonoStream::open(path).ok()?;
    let mut creator = WaveCreator::new(stream.sample_rate());
    if let Some(frames) = stream.expected_frames() {
        creator.reserve(frames);
    }
    let mut any = false;
    while let Some((_mono, frames)) = stream.next_frames() {
        if !frames.is_empty() {
            any = true;
            creator.push(frames);
        }
    }
    if !any {
        return None;
    }
    let w = creator.finish();
    if w.pwv7.is_empty() || w.pwv6.is_empty() {
        return None;
    }
    Some(RekordboxWaves {
        pwav: w.pwav,
        pwv2: w.pwv2,
        pwvc: w.pwvc,
        pwv3: w.pwv3,
        pwv4: w.pwv4,
        pwv5: w.pwv5,
        pwv6: w.pwv6,
        pwv7: w.pwv7,
    })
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
    // Análisis completo estilo rekordbox (PWAV/PWV2/PWV3/PWV4/PWV5/PWV6/
    // PWV7/PWVC + PVBR real) desde el audio; si no se puede decodificar,
    // respaldo con las columnas guardadas (sin PWVC).
    let src = Path::new(&t.source_path);
    let analysis = match rekordbox_waves_from_audio(src) {
        Some(waves) => {
            let pvbr = rbl_anlz::pvbr::from_path(src);
            let af = author_with_rekordbox_waves_and_pvbr(
                "/pending",
                &anlz_beats,
                &waves,
                Existing::default(),
                pvbr.as_ref(),
            );
            vec![
                ("DAT".to_string(), af.dat),
                ("EXT".to_string(), af.ext),
                ("2EX".to_string(), af.two_ex),
            ]
        }
        None => {
            let cols = build_band_columns(t);
            if !cols.is_empty() || !anlz_beats.is_empty() {
                let af = author_anlz("", &anlz_beats, &cols, Existing::default());
                vec![
                    ("DAT".to_string(), af.dat),
                    ("EXT".to_string(), af.ext),
                    ("2EX".to_string(), af.two_ex),
                ]
            } else {
                Vec::new()
            }
        }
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
        // Sin esto analysedBits salía 0 y rekordbox marcaba los temas como
        // analizados con una versión antigua aunque llevaran PWV6/PWV7.
        // 105 es el valor de un análisis completo de rekordbox (ANALYSED_FULL
        // en rbxport); content_link local como en su exportación USB.
        metadata: rbl_core::ExportMetadata {
            analysed: 105,
            content_link: rbl_core::device_content_link(rbl_core::CONTENT_LINK_LOCAL),
            ..rbl_core::ExportMetadata::default()
        },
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
            "Uso:\n  rbxport-bridge analyze [--mode electronic|normal] [--min-bpm N] [--max-bpm N] [--csv salida.csv] <archivo_o_carpeta...>\n  rbxport-bridge export-usb --spec <export.json>"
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
    let mut range = BpmRange::default();
    let mut raw_paths: Vec<String> = Vec::new();
    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--mode" if i + 1 < args.len() => {
                mode_name = args[i + 1].to_ascii_lowercase();
                i += 2;
            }
            "--min-bpm" if i + 1 < args.len() => {
                range.min = args[i + 1].parse().unwrap_or(70.0);
                i += 2;
            }
            "--max-bpm" if i + 1 < args.len() => {
                range.max = args[i + 1].parse().unwrap_or(180.0);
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

    range.min = range.min.clamp(40.0, 260.0);
    range.max = range.max.clamp(40.0, 260.0);
    if range.max - range.min < 5.0 {
        eprintln!("Rango de BPM inválido: {:.0}-{:.0} (mínimo 5 BPM de ancho)", range.min, range.max);
        process::exit(2);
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
            range,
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
