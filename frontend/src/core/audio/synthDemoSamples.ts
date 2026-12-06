import type { SampleItem } from "../../lib/types";

/**
 * Genera un archivo WAV PCM 16-bit real en memoria (ObjectURL) para poder auditar
 * wavesurfer.js, la navegación por teclado y el GlobalAudioDock incluso cuando el
 * backend de Hugging Face aún no tiene credenciales de Neon/B2 conectadas.
 */
function createSynthWavBlobUrl(
  durationSec: number,
  freqs: number[],
  bpm: number | null,
  punch: boolean
): string {
  const sr = 22050;
  const numSamples = Math.floor(sr * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, numSamples * 2, true);

  const beatSec = bpm ? 60 / bpm : durationSec;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sr;
    const localT = bpm ? t % beatSec : t;
    const env = punch
      ? Math.exp(-9.5 * localT)
      : Math.exp(-2.8 * (localT / beatSec)) * Math.min(1, t * 40);

    let sample = 0;
    for (const f of freqs) {
      const sweep = punch ? f * (1 + 2.4 * Math.exp(-28 * localT)) : f;
      sample += Math.sin(2 * Math.PI * sweep * t) / freqs.length;
    }
    const clamped = Math.max(-1, Math.min(1, sample * env * 0.75));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
}

let cachedDemoSamples: SampleItem[] | null = null;

export function getStudioDemoSamples(): SampleItem[] {
  if (cachedDemoSamples) return cachedDemoSamples;

  cachedDemoSamples = [
    {
      id: "demo-1",
      filename: "SH_808_Sub_Obsidian_Cm.wav",
      pack_name: "Obsidian Analog Kit Vol. 1",
      format: "wav",
      category: "one-shot",
      duration_ms: 1400,
      bpm: null,
      musical_key: "Cm",
      size_bytes: 284_120,
      sha256_hash: "a1f90c1",
      drive_file_id: null,
      b2_preview_url: createSynthWavBlobUrl(1.4, [65.41, 130.81], null, true),
      tags: ["808", "sub", "analog"],
      is_favorite: true,
      created_at: "2026-12-05T08:00:00Z",
    },
    {
      id: "demo-2",
      filename: "SH_Chord_Loop_Midnight_128bpm_Am.wav",
      pack_name: "Nocturne Synth Loops",
      format: "wav",
      category: "loop",
      duration_ms: 3750,
      bpm: 128,
      musical_key: "Am",
      size_bytes: 1_420_800,
      sha256_hash: "b2e81d2",
      drive_file_id: null,
      b2_preview_url: createSynthWavBlobUrl(3.75, [220, 261.63, 329.63], 128, false),
      tags: ["synth", "chords", "house"],
      is_favorite: true,
      created_at: "2026-12-05T07:45:00Z",
    },
    {
      id: "demo-3",
      filename: "SH_Kick_Punch_909_Clean.wav",
      pack_name: "Warehouse Club Drums",
      format: "wav",
      category: "one-shot",
      duration_ms: 650,
      bpm: null,
      musical_key: "G",
      size_bytes: 118_400,
      sha256_hash: "c3d72e3",
      drive_file_id: null,
      b2_preview_url: createSynthWavBlobUrl(0.65, [52, 98], null, true),
      tags: ["kick", "909", "techno"],
      is_favorite: false,
      created_at: "2026-12-05T07:30:00Z",
    },
    {
      id: "demo-4",
      filename: "SH_Acid_Arp_134bpm_Fm.flac",
      pack_name: "303 Hardware Sessions",
      format: "flac",
      category: "loop",
      duration_ms: 3580,
      bpm: 134,
      musical_key: "Fm",
      size_bytes: 980_200,
      sha256_hash: "d4c63f4",
      drive_file_id: null,
      b2_preview_url: createSynthWavBlobUrl(3.58, [174.61, 207.65, 261.63], 134, false),
      tags: ["acid", "303", "arp"],
      is_favorite: false,
      created_at: "2026-12-05T07:15:00Z",
    },
    {
      id: "demo-5",
      filename: "SH_Pad_Warm_Tape_122bpm_Dm.wav",
      pack_name: "Tape Textures Vol. 3",
      format: "wav",
      category: "loop",
      duration_ms: 3930,
      bpm: 122,
      musical_key: "Dm",
      size_bytes: 1_612_000,
      sha256_hash: "e5b54a5",
      drive_file_id: null,
      b2_preview_url: createSynthWavBlobUrl(3.93, [146.83, 174.61, 220], 122, false),
      tags: ["pad", "tape", "deep"],
      is_favorite: true,
      created_at: "2026-12-05T07:00:00Z",
    },
    {
      id: "demo-6",
      filename: "SH_Reese_Bass_Dark_Vital.vital",
      pack_name: "Neuro & UKG Presets",
      format: "vital",
      category: "preset",
      duration_ms: 0,
      bpm: 140,
      musical_key: "F#m",
      size_bytes: 64_512,
      sha256_hash: "f6a45b6",
      drive_file_id: null,
      b2_preview_url: null,
      tags: ["vital", "reese", "ukg"],
      is_favorite: false,
      created_at: "2026-12-05T06:45:00Z",
    },
  ];

  return cachedDemoSamples;
}
