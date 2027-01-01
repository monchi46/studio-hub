import { useState } from "react";
import { Download, FastForward } from "lucide-react";
import { Button } from "../core/ui";

const FILES = ["manifest.json","content.js","content.css","page-main.js","popup.html","popup.js","LEEME-INSTALACION.txt"];
const ICONS: Record<string,string> = {"16": "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAXklEQVR4nNWTQRLAIAgDk47//3J6rC1BrXqRWxizAwIEICzEtWLeAii1kJ5uSAbdraB+JCnoLmAGMvQHLYgFOEMGSSsYhaQANwGXKzDRMn/HGQB/d+HVwswiEccf0w1TkzsjGzHgOwAAAABJRU5ErkJggg==", "48": "iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAA1ElEQVR4nO3ZUQ6AMAgD0GK8/5XnCVwGY7RL6LdGXpwbRAMwcHEedgG7aQA7DWCnAew0gJ3rAe/qhWP8dxxmlnaPN8tvYPbAv0Ij93jjWkKKCPc3oIYIfcRKiPAupILY2kYVENvnABuRcpAxEWknMQuR2kowEOm9UDXiSDNXiTjWjVYhjgGqutcjgMrWOx1QPTekAhhDTxqANbEtj5SzZO4q3lFzC6AwJ4eXkELxQBCgUjwQACgVDzgBasUDDoBi8QBg6J983DSAnQaw0wB2GsDO9YAPpjWeY4KXOtUAAAAASUVORK5CYII=", "128": "iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAYAAADDPmHLAAADCElEQVR4nO2dSY6DQBAEk9H8/8ue00iW5QVD0xVdmfEBQkmI5YDYJN0UbPmpFgi1JABzEoA5CcCcBGBOAjAnAZiTAMxJAOYkAHMSgDkJwJwEYE4CMCcBmJMAzEkA5iQAcxKAOQnAnARgTgIwJwGYkwDMSQDmJABzEoA5CcCcBGDO7+wD3m7nP0betq2NRzXTrwCdTt4Ij2pKbgGU8SkelZQ9A1DGp3hUUfoQSBmf4lFB+VsAZXyKx2zKA5A441M8ZoIIQOKMT/GYBSYAiTM+xWMGqAAkzvgUj6vBBSBxxqd4XAkyAIkzPsXjKrABSJzxKR5XgA5A4oxP8RgNPgCJMz7FYyRLBCBxxqd4jGKZACTO+BSPESwVgMQZn+JxluUCkDjjUzzOsGQAEmd8isdRlg1A4oxP8TjC0gFInPEpHt+yfAASZ3yKxze0CEDijE/x2EubACTO+BSPPbQKQOKMT/H4RLsAJM74FI93tAxA4oxP8XhF2wAkzvgUj2e0DkDijE/xeKR9ABJnfIrHPRYBSJzxKR7/2AQgccaneEhmAUic8SkedgFInPEJHpYBdDl5IzzsAiCMTvKwCoAyOsVDMgqAMjrF4x+LACijUzzuaR8AZXSKxyOtA6CMTvF4RtsAKKNTPF7RMgDK6BSPd7QLgDI6xeMTrQKgjE7x2EObACijUzz20iIAyugUj29YPgDK6BSPb1k6AMroFI8jLBsAZXSKx1GWDIAyOsXjDMsFQBmd4nGWpQKgjE7xGMEyAVBGp3iMYokAKKNTPEaCD4AyOsVjNOgAKKNTPK4AGwBldIrHVSADoIxO8bgSXACU0SkeV4MKgDI6xWMGmAAoo1M8ZoEIgDI6xWMm5QFQRqd4zKY0AMroFI8KygKgjE7xqKIkAMroFI9KpgdAGZ3iUc0mqf7HNaGM8reAUEsCMCcBmJMAzEkA5iQAcxKAOQnAnARgTgIwJwGYkwDMSQDmJABzEoA5CcCcBGBOAjAnAZiTAMxJAOYkAHMSgDkJwJwEYE4CMCcBmJMAzPkD2yGhDhjv4UUAAAAASUVORK5CYII="};

function crc32(bytes: Uint8Array): number {
  let table = (crc32 as any)._t as number[] | undefined;
  if (!table) { table = []; for (let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[n]=c>>>0;} (crc32 as any)._t=table; }
  let crc = 0xffffffff;
  for (const b of bytes) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStored(entries: Array<{name:string;data:Uint8Array}>): Blob {
  const enc = new TextEncoder(); const chunks: Uint8Array[] = []; const central: Uint8Array[] = []; let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name); const crc = crc32(e.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0,0x04034b50,true); local.setUint16(4,20,true); local.setUint16(8,0,true);
    local.setUint32(14,crc,true); local.setUint32(18,e.data.length,true); local.setUint32(22,e.data.length,true);
    local.setUint16(26,name.length,true);
    chunks.push(new Uint8Array(local.buffer), name, e.data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0,0x02014b50,true); cen.setUint16(4,20,true); cen.setUint16(6,20,true);
    cen.setUint32(16,crc,true); cen.setUint32(20,e.data.length,true); cen.setUint32(24,e.data.length,true);
    cen.setUint16(28,name.length,true); cen.setUint32(42,offset,true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + e.data.length;
  }
  const cenSize = central.reduce((a,c)=>a+c.length,0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true); end.setUint16(8,entries.length,true); end.setUint16(10,entries.length,true);
  end.setUint32(12,cenSize,true); end.setUint32(16,offset,true);
  return new Blob([...chunks,...central,new Uint8Array(end.buffer)] as BlobPart[], {type:"application/zip"});
}

async function download(kind: "chrome"|"firefox") {
  const entries: Array<{name:string;data:Uint8Array}> = [];
  for (const f of FILES) {
    const r = await fetch(`/downloads/spedup-soundcloud/${f}`);
    if (!r.ok) throw new Error(f);
    entries.push({name:f, data:new Uint8Array(await r.arrayBuffer())});
  }
  for (const [size,b64] of Object.entries(ICONS)) {
    entries.push({name:`icons/icon${size}.png`, data:Uint8Array.from(atob(b64), c=>c.charCodeAt(0))});
  }
  const url = URL.createObjectURL(zipStored(entries));
  const a = document.createElement("a");
  a.href = url; a.download = kind==="chrome" ? "monchihub-spedup-chrome.zip" : "monchihub-spedup-firefox.zip";
  a.click(); setTimeout(()=>URL.revokeObjectURL(url), 4000);
}

export function SpedupExtensionCard() {
  const [busy,setBusy]=useState<string|null>(null);
  const go = async (kind:"chrome"|"firefox") => { setBusy(kind); try{await download(kind);}catch{alert("No se pudo descargar, recarga la pagina");} setBusy(null); };
  return (
    <section aria-label="Extension Spedup para SoundCloud" className="mx-auto mt-6 w-full max-w-[600px]">
      <div className="yt-module-card !cursor-default !gap-3 !p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <strong className="flex items-center gap-2 text-[17px] font-[700] tracking-[-0.02em] text-[var(--text)]">
              <FastForward className="h-5 w-5" /> Spedup para SoundCloud
            </strong>
            <p className="text-[13.5px] leading-[1.45] text-[var(--label-2)]">
              Boton junto al reproductor de SoundCloud para poner las canciones en spedup: cantidad a elegir, una cancion o todas. Extension v1.2.
            </p>
          </div>
          <span className="rounded-full bg-[#ffffff] px-2.5 py-0.5 text-[11px] font-semibold text-[#000000]">Extension</span>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="button" variant="primary" size="md" disabled={!!busy} onClick={()=>go("chrome")} rightIcon={<Download className="h-4 w-4" />} className="w-full sm:w-auto">
            {busy==="chrome"?"Descargando...":"Chrome / Edge"}
          </Button>
          <Button type="button" variant="primary" size="md" disabled={!!busy} onClick={()=>go("firefox")} rightIcon={<Download className="h-4 w-4" />} className="w-full sm:w-auto">
            {busy==="firefox"?"Descargando...":"Firefox / Zen"}
          </Button>
        </div>
        <details className="text-[13px] leading-[1.5] text-[var(--label-2)]">
          <summary className="cursor-pointer font-semibold text-[var(--text)]">Como se instala</summary>
          <p className="mt-2"><b>Chrome/Edge:</b> descomprime el zip, abre <code>chrome://extensions</code>, activa Modo de desarrollador y pulsa Cargar descomprimida eligiendo la carpeta.</p>
          <p className="mt-1"><b>Firefox/Zen:</b> abre <code>about:debugging</code>, Este Firefox, Cargar complemento temporal y elige <code>manifest.json</code>. Al cerrar el navegador hay que cargarla otra vez.</p>
          <p className="mt-1">La instalacion de un clic llegara cuando este publicada en Chrome Web Store y firmada en Mozilla (AMO); hasta entonces los navegadores exigen este paso.</p>
        </details>
      </div>
    </section>
  );
}
