import { useEffect, useMemo, useRef, useState } from "react";
import { BANK, type Q } from "./bank";

type Mode = "diario" | "ilimitado" | "tematico" | "contrarreloj" | "fiesta";
const MODES: { id: Mode; name: string; desc: string }[] = [
  { id: "diario", name: "Diario", desc: "10 preguntas de hoy" },
  { id: "ilimitado", name: "Ilimitado", desc: "Sin fin, a tu ritmo" },
  { id: "tematico", name: "Temático", desc: "Elige categoría" },
  { id: "contrarreloj", name: "Contrarreloj", desc: "60 segundos" },
  { id: "fiesta", name: "Fiesta local", desc: "2-4 jugadores, mismo móvil" },
];
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/^(el|la|los|las|un|una)\s+/, "").replace(/[^a-z0-9ñ ]/g, "").trim();
function seeded(seed: number) { return () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; }; }
function pick(mode: Mode, cat: string): Q[] {
  let pool = mode === "tematico" ? BANK.filter((q) => q.category === cat) : [...BANK];
  if (mode === "diario") {
    const d = new Date(); const rnd = seeded(d.getFullYear() * 372 + (d.getMonth() + 1) * 31 + d.getDate());
    pool.sort(() => rnd() - 0.5); return pool.slice(0, 10);
  }
  pool.sort(() => Math.random() - 0.5);
  return mode === "ilimitado" ? pool : pool.slice(0, mode === "fiesta" ? 20 : 30);
}
export default function AbismoPage() {
  const cats = useMemo(() => [...new Set(BANK.map((q) => q.category))], []);
  const [mode, setMode] = useState<Mode | null>(null);
  const [cat, setCat] = useState(cats[0]);
  const [qs, setQs] = useState<Q[]>([]);
  const [i, setI] = useState(0); const [input, setInput] = useState("");
  const [depth, setDepth] = useState(0); const [best, setBest] = useState(() => Number(localStorage.getItem("abismo-best") || 0));
  const [msg, setMsg] = useState(""); const [time, setTime] = useState(60);
  const [players, setPlayers] = useState(2); const [scores, setScores] = useState<number[]>([]);
  const [done, setDone] = useState(false); const inputRef = useRef<HTMLInputElement>(null);
  const q = qs[i];
  useEffect(() => { if (mode !== "contrarreloj" || done || !qs.length) return; const t = setInterval(() => setTime((v) => { if (v <= 1) { clearInterval(t); setDone(true); return 0; } return v - 1; }), 1000); return () => clearInterval(t); }, [mode, done, qs.length]);
  useEffect(() => { inputRef.current?.focus(); }, [i, mode]);
  function start(m: Mode) { setMode(m); setQs(pick(m, cat)); setI(0); setDepth(0); setMsg(""); setTime(60); setDone(false); setScores(Array(players).fill(0)); }
  function next() { if (i + 1 >= qs.length) { if (mode === "ilimitado") { setQs(pick(mode, cat)); setI(0); } else setDone(true); } else setI(i + 1); setInput(""); }
  function answer() {
    if (!q || !input.trim()) return;
    const idx = q.answers.findIndex((a) => norm(a) === norm(input));
    if (idx < 0) { setMsg("Esa no está en el banco. Prueba otra o salta."); return; }
    const rarity = q.answers.length <= 1 ? 1 : idx / (q.answers.length - 1);
    const metres = Math.round(10 + rarity * rarity * 990);
    setDepth((d) => { const nd = d + metres; if (nd > best) { setBest(nd); localStorage.setItem("abismo-best", String(nd)); } return nd; });
    if (mode === "fiesta") setScores((s) => s.map((v, j) => j === i % players ? v + metres : v));
    setMsg(`«${q.answers[idx]}» · ${rarity < .33 ? "común" : rarity < .66 ? "poco común" : rarity < .9 ? "rara" : "abismal"} · +${metres} m`);
    setTimeout(next, 900);
  }
  if (!mode) return (
    <main className="mx-auto w-full max-w-2xl px-4 pb-28 pt-6 text-white">
      <p className="text-xs uppercase tracking-widest text-white/50">Trivia en español · {BANK.length} preguntas · {cats.length} categorías</p>
      <h1 className="mt-1 text-5xl font-black">Abismo</h1>
      <p className="mt-2 text-white/70">Responde lo que quieras. Cuanto más rara sea tu respuesta válida, más profundo bajas. Récord: {best} m</p>
      <div className="mt-6 grid gap-3">
        {MODES.map((m) => <button key={m.id} onClick={() => start(m.id)} className="rounded-2xl bg-[#1c1c1e] p-4 text-left active:scale-[.99]"><span className="text-xl font-bold">{m.name}</span><span className="block text-sm text-white/60">{m.desc}</span></button>)}
      </div>
      <label className="mt-6 block text-sm text-white/60">Categoría temática
        <select value={cat} onChange={(e) => setCat(e.target.value)} className="mt-1 w-full rounded-xl bg-[#262629] p-3 text-white">{cats.map((c) => <option key={c}>{c}</option>)}</select></label>
      <label className="mt-4 block text-sm text-white/60">Jugadores fiesta
        <select value={players} onChange={(e) => setPlayers(Number(e.target.value))} className="mt-1 w-full rounded-xl bg-[#262629] p-3 text-white">{[2,3,4].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
    </main>);
  if (done) return (
    <main className="mx-auto w-full max-w-2xl px-4 pb-28 pt-10 text-center text-white">
      <p className="text-white/60">Profundidad final</p><h1 className="text-6xl font-black">{depth} m</h1>
      {mode === "fiesta" && <div className="mt-6 grid gap-2">{scores.map((s, j) => <p key={j} className="rounded-xl bg-[#1c1c1e] p-3">Jugador {j + 1}: {s} m</p>)}</div>}
      <button onClick={() => setMode(null)} className="mt-8 w-full rounded-full bg-white p-4 font-bold text-black">Volver a modos</button>
      <button onClick={() => start(mode)} className="mt-3 w-full rounded-full bg-[#262629] p-4 font-bold">Otra partida</button>
    </main>);
  return (
    <main className="mx-auto flex min-h-[70dvh] w-full max-w-2xl flex-col px-4 pb-28 pt-6 text-white">
      <div className="flex items-center justify-between text-sm text-white/60"><button onClick={() => setMode(null)}>← Modos</button><span>{mode === "contrarreloj" ? `${time} s · ` : ""}{depth} m</span></div>
      <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full bg-white transition-all" style={{ width: `${Math.min(100, depth / 50)}%` }} /></div>
      {mode === "fiesta" && <p className="mt-4 text-center font-bold">Turno del jugador {(i % players) + 1}</p>}
      <p className="mt-10 text-center text-xs uppercase tracking-widest text-white/50">{q?.category} · {i + 1}{mode !== "ilimitado" ? `/${qs.length}` : ""}</p>
      <h1 className="mt-2 text-center text-3xl font-black leading-tight">{q?.prompt}</h1>
      <p className="mt-3 text-center text-sm text-white/50">Busca la respuesta válida más rara que se te ocurra.</p>
      <div className="mt-auto pt-10">
        {msg && <p className="mb-3 rounded-xl bg-[#1c1c1e] p-3 text-center">{msg}</p>}
        <input ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && answer()} placeholder="Tu respuesta…" autoComplete="off" className="w-full rounded-2xl bg-[#262629] p-4 text-lg outline-none placeholder:text-white/40" />
        <button onClick={answer} className="mt-3 w-full rounded-full bg-white p-4 text-lg font-bold text-black">Bajar</button>
        <button onClick={() => { setMsg(""); next(); }} className="mt-2 w-full p-3 text-white/60">Saltar</button>
      </div>
    </main>);
}
