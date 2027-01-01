const DEFAULTS = { enabled: true, applyAll: true, rate: 1.25, keepPitch: false };
const store = (typeof browser!=='undefined'&&browser.storage)?browser.storage.sync:chrome.storage.sync;
const $ = id => document.getElementById(id);
const fmt = r => parseFloat(r.toFixed(2)) + 'x';
let s = { ...DEFAULTS };
function render() {
  $('big').textContent = fmt(s.rate);
  $('rate').value = s.rate;
  $('enabled').checked = s.enabled;
  $('all').checked = s.applyAll;
  $('pitch').checked = s.keepPitch;
  document.querySelectorAll('#presets button').forEach(b =>
    b.classList.toggle('sel', Math.abs(parseFloat(b.dataset.rate) - s.rate) < 0.005));
}
function save() { store.set(s); render(); }
[1, 1.25, 1.5, 2].forEach(r => {
  const b = document.createElement('button');
  b.textContent = fmt(r); b.dataset.rate = r;
  b.onclick = () => { s.rate = r; s.enabled = true; save(); };
  $('presets').appendChild(b);
});
$('rate').addEventListener('input', e => { s.rate = parseFloat(e.target.value); s.enabled = true; save(); });
$('enabled').addEventListener('change', e => { s.enabled = e.target.checked; save(); });
$('all').addEventListener('change', e => { s.applyAll = e.target.checked; save(); });
$('pitch').addEventListener('change', e => { s.keepPitch = e.target.checked; save(); });
const got=store.get(DEFAULTS, v => { if(v){s={...DEFAULTS,...v};render();} }); if(got&&got.then)got.then(v=>{s={...DEFAULTS,...v};render();});
