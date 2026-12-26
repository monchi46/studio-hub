// Digicam — definiciones de efectos (tanda 1) y shader WebGL único.
// Técnicas genéricas construidas desde cero; nombres propios en español.

export interface SliderDef { label: string; def: number }
export interface PresetDef { name: string; q: [number, number, number, number]; sliders?: [number, number, number] }
export interface EffectDef {
  id: string;
  name: string;
  mode: number;
  date?: "lima" | "ambar" | "blanco" | "naranja";
  sliders: [SliderDef, SliderDef, SliderDef];
  presets: PresetDef[];
}

const S = (label: string, def: number): SliderDef => ({ label, def });

export const EFFECTS: EffectDef[] = [
  { id: "original", name: "Original", mode: 0,
    sliders: [S("Intensidad", 0), S("Contraste", 50), S("Color", 50)],
    presets: [{ name: "Sin efecto", q: [0, 0, 0, 0] }] },
  { id: "laptop", name: "Laptop", mode: 1,
    sliders: [S("Exposición", 55), S("Ruido", 45), S("Suavidad", 55)],
    presets: [
      { name: "Portátil 2009", q: [1, 0, 0, 0] },
      { name: "Cámara mala", q: [1.6, 0, 0, 0], sliders: [60, 70, 75] },
      { name: "Noche", q: [0.8, 1, 0, 0], sliders: [40, 65, 60] },
    ] },
  { id: "dc403", name: "Con fecha", mode: 2, date: "ambar",
    sliders: [S("Flash", 60), S("Color", 60), S("Ruido", 30)],
    presets: [
      { name: "Día", q: [1, 0, 0, 0] },
      { name: "Interior", q: [1.25, 1, 0, 0], sliders: [75, 65, 40] },
      { name: "Cuarto oscuro", q: [1.5, 2, 0, 0], sliders: [90, 55, 55] },
      { name: "Noche", q: [1.7, 3, 0, 0], sliders: [100, 50, 65] },
      { name: "Sin luz", q: [1.9, 4, 0, 0], sliders: [100, 40, 80] },
    ] },
  { id: "ccd", name: "CCD", mode: 3,
    sliders: [S("Bloom", 55), S("Intensidad", 60), S("Gamma", 50)],
    presets: [
      { name: "Normal", q: [1, 0, 0, 0] },
      { name: "Con pegada", q: [1.4, 0, 0, 0], sliders: [70, 85, 45] },
      { name: "Blanco y negro", q: [1, 1, 0, 0] },
    ] },
  { id: "nokia", name: "Móvil viejo", mode: 4,
    sliders: [S("Ruido", 55), S("Viñeta", 55), S("Bloom", 35)],
    presets: [
      { name: "Clásico", q: [0, 0, 0, 0] },
      { name: "Ruido suma", q: [1, 0, 0, 0], sliders: [75, 60, 40] },
      { name: "Oscuro", q: [0, 1, 0, 0], sliders: [65, 80, 25] },
    ] },
  { id: "3gs", name: "Teléfono 2009", mode: 5,
    sliders: [S("Bloom", 45), S("Viñeta", 45), S("Suavidad", 60)],
    presets: [
      { name: "Normal", q: [1, 0, 0, 0] },
      { name: "Lavado", q: [0.8, 1, 0, 0], sliders: [55, 35, 75] },
    ] },
  { id: "vhs", name: "VHS", mode: 6,
    sliders: [S("Líneas", 55), S("Sangrado color", 55), S("Color", 55)],
    presets: [
      { name: "Normal", q: [1, 0, 0, 0] },
      { name: "NTSC", q: [1.3, 1, 0, 0], sliders: [70, 75, 65] },
      { name: "Cinta gastada", q: [1.7, 2, 0, 0], sliders: [85, 90, 45] },
    ] },
  { id: "slowsync", name: "Flash lento", mode: 7,
    sliders: [S("Estela", 60), S("Flash", 60), S("Tinte", 55)],
    presets: [
      { name: "Verde ácido", q: [0.4, 1.0, 0.35, 0] },
      { name: "Sodio", q: [1.0, 0.55, 0.15, 0] },
      { name: "Magenta", q: [1.0, 0.25, 0.8, 0] },
      { name: "Azul noche", q: [0.25, 0.45, 1.0, 0] },
    ] },
  { id: "roadkill", name: "Baja calidad", mode: 8,
    sliders: [S("Resolución", 40), S("Suavidad", 45), S("Contraste", 55)],
    presets: [
      { name: "240p", q: [240, 0, 0, 0], sliders: [25, 55, 60] },
      { name: "360p", q: [360, 0, 0, 0], sliders: [45, 40, 55] },
      { name: "144p", q: [144, 0, 0, 0], sliders: [12, 65, 65] },
    ] },
  { id: "night", name: "Noche flash", mode: 9,
    sliders: [S("Aislamiento", 60), S("Gamma", 50), S("Suavidad", 35)],
    presets: [
      { name: "Normal", q: [1, 0, 0, 0] },
      { name: "Fondo negro", q: [1.5, 0, 0, 0], sliders: [90, 45, 30] },
    ] },
  { id: "nightvision", name: "Visión nocturna", mode: 10,
    sliders: [S("Gamma", 55), S("Viñeta", 60), S("Ruido", 40)],
    presets: [
      { name: "Normal", q: [1, 0, 0, 0] },
      { name: "Oscuro", q: [0.75, 1, 0, 0], sliders: [40, 85, 55] },
      { name: "Intenso", q: [1.35, 0, 0, 0], sliders: [70, 50, 35] },
    ] },
  { id: "surveillance", name: "Vigilancia", mode: 11,
    sliders: [S("Ruido", 50), S("Contraste", 40), S("Viñeta", 50)],
    presets: [
      { name: "Normal", q: [0, 0, 0, 0] },
      { name: "Poco contraste", q: [1, 0, 0, 0], sliders: [60, 25, 60] },
      { name: "Verde", q: [2, 0, 0, 0], sliders: [55, 45, 55] },
    ] },
  { id: "wbshift", name: "Balance roto", mode: 12, date: "naranja",
    sliders: [S("Temperatura", 65), S("Intensidad", 60), S("Ruido", 25)],
    presets: [
      { name: "Cálido", q: [1, 0, 0, 0] },
      { name: "Frío", q: [-1, 0, 0, 0], sliders: [65, 60, 25] },
      { name: "Verde", q: [0.4, 1, 0, 0], sliders: [55, 70, 30] },
    ] },
  { id: "filters", name: "Filtros", mode: 13,
    sliders: [S("Intensidad", 70), S("Viñeta", 30), S("Grano", 25)],
    presets: [
      { name: "Bleach bypass", q: [0, 0, 0, 0], sliders: [75, 35, 35] },
      { name: "Cálido 2014", q: [1, 0, 0, 0] },
      { name: "Sepia", q: [2, 0, 0, 0] },
      { name: "Frío", q: [3, 0, 0, 0] },
      { name: "Blanco y negro", q: [4, 0, 0, 0] },
      { name: "Desvanecido", q: [5, 0, 0, 0] },
      { name: "Contraste duro", q: [6, 0, 0, 0] },
      { name: "Rosa", q: [7, 0, 0, 0] },
      { name: "Desechable", q: [8, 0, 0, 0], sliders: [70, 55, 40] },
      { name: "35 mm", q: [9, 0, 0, 0], sliders: [65, 25, 55] },
    ] },
  { id: "haunted", name: "Embrujado", mode: 14,
    sliders: [S("Suavidad", 55), S("Desaturación", 65), S("Oscuridad", 55)],
    presets: [
      { name: "Normal", q: [1, 0, 0, 0] },
      { name: "Muy oscuro", q: [1.4, 1, 0, 0], sliders: [70, 80, 80] },
    ] },
];

export const VERT = `
attribute vec2 aPos; varying vec2 vUv;
void main(){ vUv = aPos*0.5+0.5; gl_Position = vec4(aPos,0.0,1.0); }`;

export const FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uTex; uniform sampler2D uPrev;
uniform float uMode; uniform vec3 uP; uniform vec4 uQ;
uniform float uTime; uniform vec2 uRes;
float lum(vec3 c){ return dot(c, vec3(0.299,0.587,0.114)); }
vec3 sat(vec3 c,float s){ return mix(vec3(lum(c)), c, s); }
vec3 con(vec3 c,float k){ return clamp((c-0.5)*k+0.5, 0.0, 1.0); }
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))+uTime*13.7)*43758.5453); }
vec3 blur(vec2 uv,float r){
  vec2 t = r/uRes; vec3 s = texture2D(uTex,uv).rgb*4.0;
  s += texture2D(uTex,uv+vec2(t.x,0.)).rgb*2.0; s += texture2D(uTex,uv-vec2(t.x,0.)).rgb*2.0;
  s += texture2D(uTex,uv+vec2(0.,t.y)).rgb*2.0; s += texture2D(uTex,uv-vec2(0.,t.y)).rgb*2.0;
  s += texture2D(uTex,uv+t).rgb; s += texture2D(uTex,uv-t).rgb;
  s += texture2D(uTex,uv+vec2(t.x,-t.y)).rgb; s += texture2D(uTex,uv+vec2(-t.x,t.y)).rgb;
  return s/16.0;
}
float vig(vec2 uv,float k){ float d = distance(uv, vec2(0.5)); return 1.0 - smoothstep(0.45,0.95,d)*k; }
vec2 pix(vec2 uv,float cells){ vec2 g = vec2(cells, cells*uRes.y/uRes.x); return (floor(uv*g)+0.5)/g; }

void main(){
  vec2 uv = vUv; vec3 c = texture2D(uTex, uv).rgb;
  int m = int(uMode+0.5);
  if(m==0){ c = con(sat(c, 0.5+uP.z), 0.5+uP.y); }
  else if(m==1){ // Laptop
    c = blur(pix(uv, mix(900.0,320.0,uP.z)), 1.0+uP.z*3.0);
    c *= vec3(1.08,1.0,0.88); c = con(c,1.05)*(0.65+uP.x*0.8);
    c += (hash(uv*uRes)-0.5)*uP.y*0.22; c *= vig(uv,0.55);
  }
  else if(m==2){ // Digicam fecha
    c = con(sat(c, 0.8+uP.y*0.9), 1.0+uP.x*0.45);
    c = mix(c, pow(c, vec3(0.82)), uP.x*0.6);
    c += (hash(uv*uRes)-0.5)*uP.z*0.14; c *= vig(uv,0.35);
  }
  else if(m==3){ // CCD
    vec3 b = blur(uv, 6.0);
    float hi = smoothstep(0.55,1.0,lum(b));
    c = pow(c, vec3(mix(1.25,0.75,uP.z)));
    c = sat(c, 0.85+uP.y*0.7); c += b*hi*uP.x*0.85;
    if(uQ.y>0.5) c = vec3(lum(c));
    c = con(c, 1.0+uP.y*0.25);
  }
  else if(m==4){ // Móvil viejo
    c = blur(pix(uv, 420.0), 2.0);
    float n = hash(uv*uRes)-0.5;
    c = uQ.x>0.5 ? c+abs(n)*uP.x*0.3 : c+n*uP.x*0.28;
    c = sat(c,1.15); c *= vig(uv, uP.y*0.9);
    if(uQ.y>0.5) c *= 0.8;
    vec3 b = blur(uv,5.0); c += b*smoothstep(0.6,1.0,lum(b))*uP.z*0.5;
  }
  else if(m==5){ // Teléfono 2009
    c = blur(uv, 1.0+uP.z*4.0);
    c = mix(c, c*vec3(1.03,1.0,0.95)+0.04, uQ.y);
    vec3 b = blur(uv,6.0); c += b*smoothstep(0.55,1.0,lum(b))*uP.x*0.6;
    c *= vig(uv, uP.y*0.8);
  }
  else if(m==6){ // VHS
    float band = smoothstep(0.06,0.0,abs(fract(uv.y+uTime*0.07)-0.5)-0.42);
    vec2 duv = uv; duv.x += band*(hash(vec2(floor(uv.y*90.0),floor(uTime*8.0)))-0.5)*0.05*uQ.x;
    float sh = 0.004+uP.y*0.014;
    c.r = texture2D(uTex, duv+vec2(sh,0.)).r;
    c.g = texture2D(uTex, duv).g;
    c.b = texture2D(uTex, duv-vec2(sh,0.)).b;
    c = sat(c, 0.6+uP.z*1.1);
    c *= 1.0 - uP.x*0.35*(0.5+0.5*sin(uv.y*uRes.y*3.14159));
    c += (hash(uv*uRes)-0.5)*0.08*uQ.x; c *= vig(uv,0.4);
  }
  else if(m==7){ // Flash lento: estela teñida del fotograma anterior
    vec3 prev = texture2D(uPrev, uv+vec2(0.012,-0.006)).rgb;
    vec3 ghost = vec3(lum(prev))*uQ.xyz*1.6;
    c = con(sat(c,1.1), 1.0+uP.y*0.4);
    c = mix(c, max(c, ghost), uP.x*0.75*(0.4+uP.z));
  }
  else if(m==8){ // Baja calidad
    float cells = mix(120.0, 720.0, uP.x);
    c = blur(pix(uv,cells), 1.0+uP.y*3.0);
    c = con(sat(c,1.1), 0.8+uP.z*0.7);
  }
  else if(m==9){ // Noche flash
    c = blur(uv, 1.0+uP.z*3.0);
    float d = distance(uv, vec2(0.5,0.45));
    float fall = mix(1.0, smoothstep(0.95,0.15,d), uP.x);
    c = pow(c, vec3(mix(1.3,0.7,uP.y))) * (0.25+fall*1.15);
    c = con(sat(c,1.15),1.15);
  }
  else if(m==10){ // Visión nocturna
    float l = pow(lum(blur(uv,1.5)), mix(1.4,0.6,uP.x));
    c = vec3(l*0.35, l*1.25, l*0.45)*uQ.x;
    c += (hash(uv*uRes)-0.5)*uP.z*0.18; c *= vig(uv, uP.y);
  }
  else if(m==11){ // Vigilancia
    c = blur(pix(uv,520.0),1.5);
    c = sat(c, uQ.x>1.5?0.15:0.35);
    if(uQ.x>1.5) c *= vec3(0.7,1.15,0.8);
    c = con(c, 0.55+uP.y*0.8)+0.06;
    c *= 1.0-0.18*(0.5+0.5*sin(uv.y*uRes.y*3.14159));
    c += (hash(uv*uRes)-0.5)*uP.x*0.35; c *= vig(uv,uP.z*0.9);
  }
  else if(m==12){ // Balance roto
    float t = (uP.x-0.5)*2.0*uQ.x;
    c *= vec3(1.0+t*0.45, 1.0+uQ.y*0.18, 1.0-t*0.45);
    c = con(sat(c, 0.8+uP.y*0.6), 1.05);
    c += (hash(uv*uRes)-0.5)*uP.z*0.12;
  }
  else if(m==13){ // Filtros
    vec3 o = c; int look = int(uQ.x+0.5);
    if(look==0){ vec3 g=vec3(lum(c)); vec3 d=mix(c,g,0.55);
      vec3 ov = mix(2.0*d*g, 1.0-2.0*(1.0-d)*(1.0-g), step(0.5,d));
      o = con(ov,1.22); }
    else if(look==1){ o = con(sat(c*vec3(1.12,1.0,0.82),1.25),1.08)+vec3(0.05,0.02,0.0); }
    else if(look==2){ float l=lum(c); o = vec3(l*1.12,l*0.92,l*0.68); }
    else if(look==3){ o = con(sat(c*vec3(0.85,0.98,1.18),0.9),1.12); }
    else if(look==4){ o = con(vec3(lum(c)),1.25); }
    else if(look==5){ o = sat(c,0.72)*0.88+0.14; }
    else if(look==6){ o = con(sat(c,1.3),1.45); }
    else if(look==7){ o = con(c*vec3(1.15,0.88,1.05)+vec3(0.06,0.0,0.04),1.05); }
    else if(look==8){ o = con(sat(c*vec3(1.1,1.02,0.85),1.2),1.18); o=mix(o,o*0.9+0.08,0.4); }
    else { vec3 b=blur(uv,5.0); o = con(sat(c,1.08),1.18);
      o += vec3(1.0,0.55,0.3)*smoothstep(0.6,1.0,lum(b))*0.35; }
    c = mix(c, o, uP.x);
    c += (hash(uv*uRes)-0.5)*uP.z*0.16; c *= vig(uv,uP.y*0.85);
  }
  else if(m==14){ // Embrujado
    c = blur(uv, 2.0+uP.x*5.0);
    c = sat(c, 1.0-uP.y*0.9)*vec3(0.92,1.0,0.95);
    c *= 1.0-uP.z*0.55; c = con(c,1.1); c *= vig(uv,0.75);
  }
  gl_FragColor = vec4(clamp(c,0.0,1.0),1.0);
}`;
