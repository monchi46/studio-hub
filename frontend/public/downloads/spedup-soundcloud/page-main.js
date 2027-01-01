(() => {
  'use strict';
  if (window.__mhSpedupMain) return; window.__mhSpedupMain = true;
  let rate = 1, keepPitch = false;
  const sources = new Set(), media = new Set();
  const applySource = s => {
    try {
      const p = s.playbackRate, t = s.context ? s.context.currentTime : 0;
      // Si SoundCloud programó automatización en el AudioParam, .value no basta:
      // cancelar lo programado y fijar el valor ahora.
      if (p.cancelScheduledValues) p.cancelScheduledValues(t);
      if (p.setValueAtTime) p.setValueAtTime(rate, t); else p.value = rate;
    } catch(e){ try { s.playbackRate.value = rate; } catch(_){} }
  };
  const applyMedia = el => { try { el.preservesPitch = keepPitch; el.mozPreservesPitch = keepPitch; el.defaultPlaybackRate = rate; el.playbackRate = rate; } catch(e){} };
  const applyAll = () => { sources.forEach(applySource); media.forEach(applyMedia); document.querySelectorAll('audio,video').forEach(el=>{media.add(el);applyMedia(el);}); };

  // Canal content-script -> página: el detail de un CustomEvent NO cruza
  // mundos en Firefox/Zen (llega vacío), por eso el rate quedaba fijo.
  // El atributo data-* del DOM sí es compartido entre mundos.
  function readSettings() {
    try {
      const raw = document.documentElement.getAttribute('data-mh-spedup');
      if (!raw) return false;
      const v = JSON.parse(raw);
      if (typeof v.rate === 'number' && isFinite(v.rate)) rate = Math.min(2, Math.max(0.5, v.rate));
      keepPitch = !!v.keepPitch;
      return true;
    } catch(e){ return false; }
  }
  document.addEventListener('mh-spedup-set', e => {
    if (!readSettings() && e && e.detail && typeof e.detail.rate === 'number') {
      rate = e.detail.rate; keepPitch = !!e.detail.keepPitch;
    }
    applyAll();
  });
  window.addEventListener('message', e => {
    if (e.source !== window || typeof e.data !== 'string' || !e.data.startsWith('mh-spedup:')) return;
    try { const v = JSON.parse(e.data.slice(10)); rate = v.rate; keepPitch = !!v.keepPitch; applyAll(); } catch(_){}
  });
  readSettings();

  const AC = window.AudioContext || window.webkitAudioContext;
  if (AC && AC.prototype.createBufferSource) {
    const orig = AC.prototype.createBufferSource;
    AC.prototype.createBufferSource = function(...a){ const s = orig.apply(this,a); sources.add(s); applySource(s);
      const st = s.start.bind(s); s.start = (...x)=>{ applySource(s); return st(...x); };
      s.addEventListener && s.addEventListener('ended',()=>sources.delete(s)); return s; };
  }
  if (AC && AC.prototype.createMediaElementSource) {
    const orig = AC.prototype.createMediaElementSource;
    AC.prototype.createMediaElementSource = function(el){ media.add(el); applyMedia(el); return orig.call(this,el); };
  }
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function(...a){ media.add(this); applyMedia(this); return play.apply(this,a); };
  const OrigAudio = window.Audio;
  if (OrigAudio) window.Audio = function(...a){ const el = new OrigAudio(...a); media.add(el); applyMedia(el); return el; };
  // Reafirmar por si SoundCloud resetea, releyendo el atributo cada vez
  setInterval(() => { readSettings(); applyAll(); }, 500);
})();
