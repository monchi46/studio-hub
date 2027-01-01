(() => {
  'use strict';
  if (window.__monchihubSpedup) return;
  window.__monchihubSpedup = true;

  const DEFAULTS = { enabled: true, applyAll: true, rate: 1.25, keepPitch: false };
  let settings = { ...DEFAULTS };
  let sessionRate = null; // cuando applyAll=false, solo vale para la canción actual
  let currentTrackKey = '';

  const storage = (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync)
    ? chrome.storage.sync
    : (typeof browser !== 'undefined' && browser.storage && browser.storage.sync)
      ? browser.storage.sync
      : null;

  function loadSettings(cb) {
    if (storage) {
      storage.get(DEFAULTS, (v) => { settings = { ...DEFAULTS, ...v }; cb && cb(); });
    } else {
      try { settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('monchihub-spedup') || '{}') }; } catch (e) {}
      cb && cb();
    }
  }
  function saveSettings() {
    if (storage) storage.set(settings);
    else { try { localStorage.setItem('monchihub-spedup', JSON.stringify(settings)); } catch (e) {} }
  }
  const onChanged=(typeof chrome!=='undefined'&&chrome.storage&&chrome.storage.onChanged)||(typeof browser!=='undefined'&&browser.storage&&browser.storage.onChanged);
  if (onChanged) {
    onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      for (const k of Object.keys(DEFAULTS)) if (changes[k]) settings[k] = changes[k].newValue;
      if (changes.applyAll) sessionRate = settings.applyAll ? null : settings.rate;
      if (changes.rate && !settings.applyAll) sessionRate = settings.rate;
      syncUI(); applyRate();
    });
  }

  function effectiveRate() {
    if (!settings.enabled) return 1;
    if (settings.applyAll) return settings.rate;
    return sessionRate == null ? 1 : sessionRate;
  }

  function applyToMedia(el) {
    const r = effectiveRate();
    try {
      el.preservesPitch = settings.keepPitch;
      el.mozPreservesPitch = settings.keepPitch;
      el.webkitPreservesPitch = settings.keepPitch;
    } catch (e) {}
    if (Math.abs(el.playbackRate - r) > 0.001) {
      try { el.playbackRate = r; } catch (e) {}
    }
  }
  function applyRate() {
    // El detail de CustomEvent no cruza mundos en Firefox/Zen: pasar los
    // ajustes por atributo data-* (DOM compartido) + evento sin detail,
    // y de respaldo postMessage con string.
    const payload = JSON.stringify({ rate: effectiveRate(), keepPitch: settings.keepPitch });
    try { document.documentElement.setAttribute('data-mh-spedup', payload); } catch (e) {}
    document.dispatchEvent(new Event('mh-spedup-set'));
    try { window.postMessage('mh-spedup:' + payload, '*'); } catch (e) {}
    document.querySelectorAll('audio, video').forEach(applyToMedia);
    updateButtonLabel();
  }

  // SoundCloud es SPA: la canción cambia sin recargar. Detectamos cambio de tema.
  function trackKey() {
    const t = document.querySelector('.playbackSoundBadge__titleLink, .playbackSoundBadge__title');
    const a = document.querySelector('audio');
    return (t ? t.getAttribute('href') || t.textContent : '') + '|' + (a ? a.currentSrc || a.src : '');
  }
  function checkTrackChange() {
    const k = trackKey();
    if (k && currentTrackKey && k !== currentTrackKey && !settings.applyAll) {
      sessionRate = null; // solo era para la anterior
    }
    if (k) currentTrackKey = k;
  }

  // ---------- UI ----------
  let btn = null, panel = null;

  function fmt(r) { return parseFloat(r.toFixed(2)) + 'x'; }

  function updateButtonLabel() {
    if (!btn) return;
    const r = effectiveRate();
    btn.querySelector('.mh-spedup-rate').textContent = settings.enabled && r !== 1 ? fmt(r) : '';
    btn.classList.toggle('mh-active', settings.enabled && r !== 1);
    btn.title = 'Spedup MonchiHub' + (settings.enabled && r !== 1 ? ' (' + fmt(r) + ')' : '');
  }

  function buildPanel() {
    panel = document.createElement('div');
    panel.className = 'mh-spedup-panel';
    panel.innerHTML = `
      <div class="mh-spedup-top"><span class="mh-spedup-bigrate-num">1.25x</span>
        <label class="mh-mini" title="Activado"><input type="checkbox" class="mh-spedup-enabled"><span class="mh-switch"></span></label></div>
      <input class="mh-spedup-slider" type="range" min="0.5" max="2" step="0.01" value="1.25" aria-label="Cantidad de spedup">
      <div class="mh-spedup-presets">
        ${[1, 1.25, 1.5, 2].map(r =>
          `<button class="mh-spedup-preset" data-rate="${r}">${fmt(r)}</button>`).join('')}
      </div>
      <label class="mh-spedup-row"><span>Todas</span><input type="checkbox" class="mh-spedup-all"><span class="mh-switch"></span></label>
      <label class="mh-spedup-row"><span>Tono original</span><input type="checkbox" class="mh-spedup-pitch"><span class="mh-switch"></span></label>`;
    document.body.appendChild(panel);

    const slider = panel.querySelector('.mh-spedup-slider');
    slider.addEventListener('input', () => setRate(parseFloat(slider.value)));
    panel.querySelectorAll('.mh-spedup-preset').forEach(p =>
      p.addEventListener('click', () => setRate(parseFloat(p.dataset.rate))));
    panel.querySelector('.mh-spedup-enabled').addEventListener('change', (e) => {
      settings.enabled = e.target.checked; saveSettings(); syncUI(); applyRate();
    });
    panel.querySelector('.mh-spedup-all').addEventListener('change', (e) => {
      settings.applyAll = e.target.checked;
      if (settings.applyAll) sessionRate = null;
      else sessionRate = settings.rate;
      saveSettings(); syncUI(); applyRate();
    });
    panel.querySelector('.mh-spedup-pitch').addEventListener('change', (e) => {
      settings.keepPitch = e.target.checked; saveSettings(); applyRate();
    });
    document.addEventListener('click', (e) => {
      if (panel.classList.contains('mh-open') && !panel.contains(e.target) && btn && !btn.contains(e.target)) togglePanel(false);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') togglePanel(false); });
  }

  function setRate(r) {
    settings.rate = Math.min(2, Math.max(0.5, r));
    settings.enabled = true;
    if (!settings.applyAll) sessionRate = settings.rate;
    saveSettings(); syncUI(); applyRate();
  }

  function syncUI() {
    if (!panel) return;
    panel.querySelector('.mh-spedup-slider').value = settings.rate;
    panel.querySelector('.mh-spedup-bigrate-num').textContent = fmt(settings.rate);
    panel.querySelector('.mh-spedup-enabled').checked = settings.enabled;
    panel.querySelector('.mh-spedup-all').checked = settings.applyAll;
    panel.querySelector('.mh-spedup-pitch').checked = settings.keepPitch;
    panel.querySelectorAll('.mh-spedup-preset').forEach(p =>
      p.classList.toggle('mh-sel', Math.abs(parseFloat(p.dataset.rate) - settings.rate) < 0.005));
    updateButtonLabel();
  }

  function togglePanel(open) {
    if (!panel) buildPanel();
    const willOpen = open != null ? open : !panel.classList.contains('mh-open');
    panel.classList.toggle('mh-open', willOpen);
    if (willOpen) {
      syncUI();
      // Pegado encima del reproductor, alineado con el botón si cabe
      const bar = document.querySelector('.playControls');
      const barH = bar ? bar.getBoundingClientRect().height : 48;
      panel.style.bottom = (barH + 12) + 'px';
      if (btn) {
        const r = btn.getBoundingClientRect();
        const left = Math.max(8, Math.min(r.left + r.width / 2 - 100, window.innerWidth - 208));
        panel.style.left = left + 'px';
        panel.style.right = 'auto';
      }
    }
  }

  function buildButton() {
    btn = document.createElement('button');
    btn.className = 'mh-spedup-btn';
    btn.innerHTML = '<span class="mh-spedup-icon">»</span><span class="mh-spedup-rate"></span>';
    btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); togglePanel(); });
    updateButtonLabel();
    return btn;
  }

  // Insertar junto al reproductor original: tras el botón de play / antes del volumen
  function ensureButton() {
    if (btn && document.body.contains(btn)) return;
    const bar = document.querySelector('.playControls__elements, .playControls');
    if (!bar) return;
    if (!btn) buildButton();
    const volume = bar.querySelector('.volume, .playControls__volume');
    const play = bar.querySelector('.playControl');
    if (volume && volume.parentNode) volume.parentNode.insertBefore(btn, volume);
    else if (play && play.parentNode) play.parentNode.insertBefore(btn, play.nextSibling);
    else bar.appendChild(btn);
  }

  function hookMedia() {
    document.querySelectorAll('audio, video').forEach(el => {
      if (el.__mhHooked) return;
      el.__mhHooked = true;
      ['play', 'playing', 'loadedmetadata', 'ratechange'].forEach(ev =>
        el.addEventListener(ev, () => { checkTrackChange(); applyToMedia(el); }));
    });
  }

  let tick = 0;
  function loop() {
    ensureButton();
    hookMedia();
    checkTrackChange();
    // SoundCloud a veces resetea el rate al cambiar de tema: reafirmar sin machacar
    if (++tick % 4 === 0) applyRate();
  }

  try{const sc=document.createElement('script');sc.src=(typeof chrome!=='undefined'&&chrome.runtime&&chrome.runtime.getURL)?chrome.runtime.getURL('page-main.js'):browser.runtime.getURL('page-main.js');(document.head||document.documentElement).appendChild(sc);sc.onload=()=>{sc.remove();applyRate();};}catch(e){}
  loadSettings(() => { loop(); applyRate(); });
  new MutationObserver(() => loop()).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(loop, 1000);
})();
