import * as THREE from '../lib/three.module.min.js';

/* =========================================================================
   THE CORRIDOR · Hugo Hedquist
   Scroll-driven camera journey (Lenis + GSAP ScrollTrigger + Three.js).
   ========================================================================= */

const html = document.documentElement;
const gsap = window.gsap;
const ScrollTrigger = window.ScrollTrigger;

const THEMES = {
  night: { bg: 0x0a0909, ink: 0xf1ece4, red: 0xff2b1c, light: false },
  paper: { bg: 0xece8df, ink: 0x151413, red: 0xe3361f, light: true },
  navy: { bg: 0x0b1222, ink: 0xeef2f8, red: 0xff6b1a, light: false },
  cobalt: { bg: 0xf2f2ee, ink: 0x0f1114, red: 0x2a45ff, light: true },
};
const NO = html.lang === 'no';
const L = NO
  ? { intro: 'Intro', short: 'Kort fortalt', about: 'Om meg', overview: 'Oversikt', contact: 'Kontakt', gold: 'Gull 2025', paid: '2024 / Annonsering' }
  : { intro: 'Intro', short: 'Short version', about: 'About', overview: 'Overview', contact: 'Contact', gold: 'Gold 2025', paid: '2024 / Paid social' };
const TH = THEMES[html.getAttribute('data-theme')] || THEMES.night;
const rgb = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const css = (h) => '#' + h.toString(16).padStart(6, '0');
const INK = rgb(TH.ink).map((v) => +v.toFixed(4));
const RED = rgb(TH.red).map((v) => +v.toFixed(4));
const BG_HEX = TH.bg;
const BG = rgb(TH.bg);
const LIGHT = TH.light;
const BLEND = LIGHT ? THREE.NormalBlending : THREE.AdditiveBlending;
const FOV = 40;
const Z0 = 12; // hero camera distance to the name plane


function toStatic() {
  html.classList.remove('gl', 'loading');
  html.classList.add('static');
  initStatic();
}

function initStatic() {
  document.querySelectorAll('[data-goto]').forEach((a) => {
    a.addEventListener('click', (e) => {
      const t = document.querySelector(a.getAttribute('data-goto'));
      if (!t) return;
      e.preventDefault();
      t.scrollIntoView({ behavior: 'auto' });
    });
  });
}

/* ------------------------------------------------------------------------- */
/* helpers                                                                   */
/* ------------------------------------------------------------------------- */
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut3 = (t) => 1 - Math.pow(1 - t, 3);
const isMobile = () => window.innerWidth <= 760;

const GLSL_NOISE = /* glsl */`
float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  float a = hash(i), b = hash(i+vec2(1.,0.)), c = hash(i+vec2(0.,1.)), d = hash(i+vec2(1.,1.));
  vec2 u = f*f*(3.-2.*f);
  return mix(a,b,u.x) + (c-a)*u.y*(1.-u.x) + (d-b)*u.x*u.y;
}
float fbm(vec2 p){ float v=0., a=.5; for(int i=0;i<4;i++){ v+=a*vnoise(p); p*=2.03; a*=.5; } return v; }
`;
const GLSL_FOG = /* glsl */`
uniform vec3 uFogColor; uniform float uFogDensity; varying float vFogDepth;
float fogFactor(){ return 1.0 - exp(-uFogDensity*uFogDensity*vFogDepth*vFogDepth); }
`;

/* ------------------------------------------------------------------------- */
function init() {
  const canvas = document.getElementById('gl');
  const mobile0 = isMobile();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile0, powerPreference: 'high-performance' });
  renderer.setClearColor(BG_HEX, 1);
  const DPR_MAX = mobile0 ? 1.5 : 2;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_MAX));

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(BG_HEX, 0.03);
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 700);
  camera.position.set(0, 0, Z0);
  scene.add(camera);

  // shared uniforms
  const U = {
    uTime: { value: 0 },
    uVel: { value: 0 },
    uFogColor: { value: new THREE.Vector3(...BG) },
    uFogDensity: { value: 0.03 },
    uPR: { value: renderer.getPixelRatio() },
  };

  const loader = new THREE.TextureLoader();
  const loaded = { n: 0, total: 0 };
  const loaderEl = document.querySelector('.loader');
  const setLoad = () => {
    const p = loaded.total ? loaded.n / loaded.total : 0;
    loaderEl.style.setProperty('--p', p.toFixed(3));
    loaderEl.querySelector('.loader-count').textContent = String(Math.round(p * 100)).padStart(3, '0');
  };
  function loadTex(src, critical) {
    if (critical) loaded.total++;
    return new Promise((res) => {
      loader.load(src, (t) => {
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
        if (critical) { loaded.n++; setLoad(); }
        res(t);
      }, undefined, () => { if (critical) { loaded.n++; setLoad(); } res(null); });
    });
  }

  /* ---------------------------------------------------------------------- */
  /* image plane material                                                   */
  /* ---------------------------------------------------------------------- */
  const IMG_VERT = /* glsl */`
    uniform float uTime, uVel, uHover, uReveal;
    uniform vec2 uMouse;
    varying vec2 vUv; varying float vFogDepth; varying float vBulge;
    void main(){
      vUv = uv;
      vec3 p = position;
      float bend = sin(uv.x*3.14159);
      p.z += bend * uVel * 0.22;                             // gentle paper curl with scroll speed
      
      float d = distance(uv, uMouse);
      float bulge = exp(-d*d*14.0) * uHover;
      p.z += bulge * 0.35;
      p.z += (1.0 - uReveal) * sin(uv.x*6.0 + uTime) * 0.4;  // liquid settle while revealing
      vBulge = bulge;
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      vFogDepth = -mv.z;
      gl_Position = projectionMatrix * mv;
    }`;
  const IMG_FRAG = /* glsl */`
    uniform sampler2D uTex;
    uniform float uTime, uVel, uHover, uReveal, uFocus, uOpacity, uSeed, uFogK, uPlain;
    uniform vec2 uMouse;
    varying vec2 vUv; varying float vBulge;
    ${GLSL_NOISE}
    ${GLSL_FOG}
    void main(){
      vec2 uv = vUv;
      float n = fbm(uv*3.2 + vec2(uSeed, uTime*0.06));
      // liquid reveal: a noisy front sweeps diagonally across the plane
      float front = uReveal*1.5 - 0.25;
      float v = (1.0-uv.y)*0.55 + uv.x*0.2 + n*0.45;
      float mask = 1.0 - smoothstep(front-0.035, front, v);
      float edge = smoothstep(front-0.14, front-0.02, v) * mask;
      // liquid warp near the front + pointer
      vec2 w = vec2(n-0.5, fbm(uv*3.0+7.1)-0.5);
      uv += w * (edge*0.12 + (1.0-uReveal)*0.06);
      uv += (uv - uMouse) * vBulge * -0.08;
      // rgb shift from scroll velocity + pointer
      float amt = (abs(uVel)*0.0025 + vBulge*0.006)*(1.0-uPlain) + edge*0.012;
      vec2 dir = vec2(1.0, 0.25);
      vec3 col;
      float bias = -0.7*uPlain;
      col.r = texture2D(uTex, uv + dir*amt, bias).r;
      vec4 tx = texture2D(uTex, uv, bias);
      col.g = tx.g;
      col.b = texture2D(uTex, uv - dir*amt, bias).b;
      // focus grade: far planes sit desaturated and dim, they light up as you arrive
      float g = dot(col, vec3(0.299,0.587,0.114));
      col = mix(vec3(g)*0.5, col, 0.3 + 0.7*uFocus);
      col *= 0.7 + 0.32*uFocus;
      // red-hot reveal edge
      col = mix(col, vec3(${RED.join(',')}), edge*0.9);
      col += vec3(1.0,0.5,0.4)*edge*edge*0.4;
      col = mix(col, uFogColor, fogFactor()*uFogK);
      gl_FragColor = vec4(col, mask*uOpacity*tx.a);
    }`;

  function makeImageMaterial(tex) {
    return new THREE.ShaderMaterial({
      uniforms: {
        ...U,
        uTex: { value: tex },
        uHover: { value: 0 }, uMouse: { value: new THREE.Vector2(0.5, 0.5) },
        uReveal: { value: 0 }, uFocus: { value: 0 }, uOpacity: { value: 1 }, uFogK: { value: 1 }, uPlain: { value: 0 },
        uSeed: { value: Math.random() * 10 },
      },
      vertexShader: IMG_VERT, fragmentShader: IMG_FRAG,
      transparent: true, side: THREE.DoubleSide,
    });
  }

  // placeholder dark texture until images arrive
  const blank = new THREE.DataTexture(new Uint8Array([22, 20, 20, 255]), 1, 1);
  blank.needsUpdate = true;

  const planes = []; // every image mesh: {mesh, mat, revealT, revealed}
  function makePlane(w, h, src, opts = {}) {
    const geo = new THREE.PlaneGeometry(w, h, 24, 16);
    const mat = makeImageMaterial(blank);
    const mesh = new THREE.Mesh(geo, mat);
    const rec = { mesh, mat, w, h, revealed: false, hover: 0, src, focus: 0 };
    planes.push(rec);
    if (src) loadTex(src, opts.critical).then((t) => { if (t) mat.uniforms.uTex.value = t; });
    // thin screen frame
    const fr = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(w * 1.018 + 0.06, h * 1.018 + 0.06)),
      new THREE.LineBasicMaterial({ color: TH.ink, transparent: true, opacity: 0.22 }),
    );
    fr.position.z = -0.02;
    mesh.add(fr);
    rec.frame = fr;
    return rec;
  }

  function makeLabel(num, text, sub) {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 96;
    const g = c.getContext('2d');
    g.font = '700 44px Archivo';
    g.textBaseline = 'middle';
    g.fillStyle = css(TH.red);
    g.fillText(num, 0, 50);
    g.fillStyle = css(TH.ink);
    try { g.letterSpacing = '6px'; } catch (e) { /* ok */ }
    g.font = '600 34px Archivo';
    g.fillText(text.toUpperCase(), 84, 50);
    if (sub) {
      const w = g.measureText(text.toUpperCase()).width;
      g.fillStyle = css(TH.ink); g.globalAlpha = 0.5;
      g.fillText(sub.toUpperCase(), 84 + w + 34, 50);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(4.8, 0.45),
      new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }),
    );
    m.geometry.translate(2.4, 0, 0);
    return m;
  }

  /* ---------------------------------------------------------------------- */
  /* world layout (viewport independent)                                    */
  /* ---------------------------------------------------------------------- */
  const STATIONS = [
    { key: 'ludens', side: 1, z: -40, num: '01', label: 'Ludens Aviation', sub: '2026 / AI + GTM',
      items: [{ src: 'a/ludens-caravan.webp', a: 1520 / 471 }],
      wall: [{ src: 'a/n8n.webp', a: 1600 / 752 }, { src: 'a/instantly.webp', a: 1600 / 749 }] },
    { key: 'onrigo', side: -1, z: -80, num: '02', label: 'Onrigo', sub: 'Live SaaS',
      items: [{ video: 'a/onrigo.mp4', src: 'a/onrigo-poster.webp', a: 2 }],
      wall: [{ src: 'a/onrigo-course.webp', a: 1280 / 720 }] },
    { key: 'coke', side: 1, z: -120, num: '03', label: 'Ocean Outdoor DCC', sub: L.gold,
      items: [{ src: 'a/dcc-stage.webp', a: 806 / 535 }],
      wall: [] },
    { key: 'fjordigital', side: -1, z: -160, num: '04', label: 'Fjordigital', sub: L.paid,
      items: [{ src: 'a/robust-ad.webp', a: 530 / 1024 }, { src: 'a/holen-ad.webp', a: 569 / 1024 }, { src: 'a/holen-report.webp', a: 700 / 985 }],
      wall: [{ src: 'a/fjordigital-team.webp', a: 1100 / 880 }] },
  ];
  const ABOUT_Z = -196;
  const compress = []; // objects that fold together in the finale

  let videoEl = null, videoTex = null, videoRec = null;

  STATIONS.forEach((st, i) => {
    const group = new THREE.Group();
    const single = st.items.length === 1;
    const H = single ? 7.2 / st.items[0].a : 4.3;
    const gap = 0.32;
    let x = 0;
    const recs = st.items.map((it) => {
      const w = H * it.a;
      const rec = makePlane(w, H, it.src, { critical: i === 0 });
      rec.mesh.position.x = x + w / 2;
      x += w + gap;
      group.add(rec.mesh);
      rec.station = st;
      if (it.video) videoRec = rec;
      return rec;
    });
    const W = x - gap;
    recs.forEach((r) => { r.mesh.position.x -= W / 2; });
    st.W = W; st.H = H;
    st.center = new THREE.Vector3(st.side * 3.5, 0.35, st.z);
    st.baseRot = new THREE.Euler(0.06, -st.side * 0.62, st.side * 0.05);
    group.position.copy(st.center);
    group.rotation.copy(st.baseRot);
    st.group = group; st.recs = recs;
    const lab = makeLabel(st.num, st.label, st.sub);
    lab.position.set(-W / 2, H / 2 + 0.55, 0);
    lab.scale.setScalar(single ? 1 : 0.9);
    group.add(lab);
    st.labelMesh = lab;
    scene.add(group);
    compress.push({ o: group, z: group.position.z });

    // wall planes along the approach, on the opposite wall
    st.wallRecs = st.wall.map((it, j) => {
      const w = j === 0 ? 5.6 : 4.8;
      const h = w / it.a;
      const rec = makePlane(w, h, it.src);
      rec.mesh.position.set(-st.side * (8.2 + j * 0.6), j === 0 ? 1.7 : -2.4, st.z + 17 - j * 8);
      rec.mesh.rotation.set(0, st.side * 0.95, 0);
      rec.wall = true;
      scene.add(rec.mesh);
      compress.push({ o: rec.mesh, z: rec.mesh.position.z });
      return rec;
    });
  });

  // Onrigo video, created lazily
  function ensureVideo() {
    if (videoEl || !videoRec) return;
    videoEl = document.createElement('video');
    videoEl.muted = true; videoEl.loop = true; videoEl.playsInline = true;
    videoEl.setAttribute('playsinline', ''); videoEl.setAttribute('muted', '');
    videoEl.preload = 'auto';
    videoEl.src = 'a/onrigo.mp4';
    videoEl.addEventListener('loadeddata', () => {
      videoTex = new THREE.VideoTexture(videoEl);
      videoTex.minFilter = THREE.LinearFilter;
      videoTex.generateMipmaps = false;
      videoRec.mat.uniforms.uTex.value = videoTex;
    }, { once: true });
  }

  /* hero portrait ---------------------------------------------------------- */
  const PORTRAIT_Z = -5.5;
  const photoKey = 'box';
  const PA = 1103 / 1600;
  const portrait = makePlane(1, PA, 'a/hugo-box.webp', { critical: true });
  portrait.mat.uniforms.uFogK.value = 0;
  portrait.mat.uniforms.uPlain.value = 1;
  portrait.mesh.renderOrder = 1000; // drawn after the grain/vignette overlay, so the photo stays crisp
  scene.add(portrait.mesh);
  portrait.frame.material.opacity = 0.0;

  /* about portal ----------------------------------------------------------- */
  const portal = new THREE.Group();
  {
    const m = new THREE.MeshBasicMaterial({ color: TH.red, fog: true });
    const t = 0.09, w = 13, h = 7.6;
    const bars = [[w, t, 0, h / 2], [w, t, 0, -h / 2], [t, h, -w / 2, 0], [t, h, w / 2, 0]];
    bars.forEach(([bw, bh, bx, by]) => {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), m);
      b.position.set(bx, by, 0); portal.add(b);
    });
    // inner echo frames
    for (let k = 1; k <= 5; k++) {
      const e = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.PlaneGeometry(w, h)),
        new THREE.LineBasicMaterial({ color: TH.red, transparent: true, opacity: 0.5 / k }),
      );
      e.position.z = -k * 3.2;
      portal.add(e);
    }
    portal.position.set(0, 0.2, ABOUT_Z - 6);
    scene.add(portal);
    compress.push({ o: portal, z: portal.position.z });
  }

  /* corridor: film-strip frames, floor dots, dust -------------------------- */
  {
    const v = [];
    const HW = 12.5, HH = 6.8;
    for (let z = 10; z > -250; z -= 10) {
      // frame rectangle
      v.push(-HW, -HH, z, HW, -HH, z, HW, -HH, z, HW, HH, z, HW, HH, z, -HW, HH, z, -HW, HH, z, -HW, -HH, z);
      // sprocket ticks along top and bottom
      for (let x = -HW + 0.6; x < HW; x += 0.9) {
        v.push(x, HH, z, x, HH - 0.28, z, x, -HH, z, x, -HH + 0.28, z);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    const frames = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: TH.ink, transparent: true, opacity: LIGHT ? 0.22 : 0.16 }));
    scene.add(frames);
    compress.push({ o: frames, scale: true });
  }

  const POINT_VERT = /* glsl */`
    attribute vec4 aRand;
    uniform float uTime, uPR, uSize;
    varying float vFogDepth; varying float vA; varying float vRed;
    void main(){
      vec3 p = position;
      p.y += sin(uTime*0.25 + aRand.x*6.28)*0.25*aRand.z;
      p.x += cos(uTime*0.2 + aRand.y*6.28)*0.25*aRand.z;
      vec4 mv = modelViewMatrix*vec4(p,1.);
      vFogDepth = -mv.z;
      gl_PointSize = uSize*uPR*(0.4+aRand.w)*(14.0/max(0.5,-mv.z));
      vA = 0.35 + 0.65*aRand.y;
      vRed = step(0.93, aRand.x);
      gl_Position = projectionMatrix*mv;
    }`;
  const POINT_FRAG = /* glsl */`
    uniform float uAlpha;
    varying float vA; varying float vRed;
    ${GLSL_FOG}
    void main(){
      float d = length(gl_PointCoord-0.5);
      float a = smoothstep(0.5, 0.1, d)*vA*uAlpha*(1.0-fogFactor());
      vec3 c = mix(vec3(${INK.join(',')}), vec3(${RED.join(',')}), vRed);
      gl_FragColor = vec4(c, a);
    }`;
  function pointsMaterial(size, alpha) {
    return new THREE.ShaderMaterial({
      uniforms: { ...U, uSize: { value: size }, uAlpha: { value: alpha } },
      vertexShader: POINT_VERT, fragmentShader: POINT_FRAG,
      transparent: true, depthWrite: false, blending: BLEND,
    });
  }
  {
    const n = mobile0 ? 900 : 2600;
    const pos = new Float32Array(n * 3), rnd = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 30;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 15;
      pos[i * 3 + 2] = 20 - Math.random() * 260;
      for (let k = 0; k < 4; k++) rnd[i * 4 + k] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aRand', new THREE.BufferAttribute(rnd, 4));
    const pts = new THREE.Points(g, pointsMaterial(2.2, 0.7));
    scene.add(pts); compress.push({ o: pts, scale: true });
  }
  {
    const step = mobile0 ? 1.4 : 1.0;
    const pts = [], rnd = [];
    for (let z = 14; z > -250; z -= step) for (let x = -12; x <= 12; x += step) {
      pts.push(x, -6.8, z); rnd.push(Math.random() * 0.9, 0.4, 0, 0.35);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute('aRand', new THREE.Float32BufferAttribute(rnd, 4));
    const fl = new THREE.Points(g, pointsMaterial(1.6, 0.55));
    scene.add(fl); compress.push({ o: fl, scale: true });
  }

  /* ---------------------------------------------------------------------- */
  /* red ribbon                                                             */
  /* ---------------------------------------------------------------------- */
  const ribbon = { draw: 0 };
  {
    const P = (x, y, z) => new THREE.Vector3(x, y, z);
    const cp = [P(-9, -3.4, 4), P(-4.5, -4.2, -2), P(1.5, -2.2, -10), P(-2.5, 2.2, -20)];
    STATIONS.forEach((st, i) => {
      const c = st.center, s = st.side, W = st.W, H = st.H;
      cp.push(P(c.x - s * (W / 2 + 1.6), c.y - H / 2 - 0.2, c.z + 6));
      cp.push(P(c.x - s * (W / 2 - 0.6), c.y - H / 2 - 0.7, c.z + 1.2));
      cp.push(P(c.x + s * (W / 2 - 0.4), c.y - H / 2 - 0.45, c.z + 0.6));
      cp.push(P(c.x + s * (W / 2 + 1.2), c.y + H * 0.15, c.z - 1.6));
      cp.push(P(c.x + s * 1.0, c.y + H / 2 + 1.4, c.z - 5));
      const nz = i < STATIONS.length - 1 ? STATIONS[i + 1].z : ABOUT_Z;
      cp.push(P(-s * 1.8, i % 2 ? -3.2 : 3.4, (c.z + nz) / 2 + 3));
    });
    cp.push(P(-2.5, -2.2, ABOUT_Z + 4), P(0, 0.2, ABOUT_Z - 6), P(2.8, 2.6, ABOUT_Z - 14), P(0, 5.5, ABOUT_Z - 22), P(-4, 7, ABOUT_Z - 16));
    const curve = new THREE.CatmullRomCurve3(cp, false, 'catmullrom', 0.5);
    const N = mobile0 ? 1100 : 2200;
    const frames = curve.computeFrenetFrames(N, false);
    const pos = [], off = [], u = [], idx = [];
    const zs = new Float32Array(N + 1);
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const p = curve.getPointAt(t);
      zs[i] = p.z;
      const nrm = frames.normals[i], bin = frames.binormals[i];
      const a = t * Math.PI * 22.0 + Math.sin(t * 40.0) * 0.8;
      const d = new THREE.Vector3().addScaledVector(nrm, Math.cos(a)).addScaledVector(bin, Math.sin(a));
      const wv = 0.75 + 0.25 * Math.sin(t * 90.0);
      for (const sgn of [-1, 1]) {
        pos.push(p.x, p.y, p.z);
        off.push(d.x * sgn * wv, d.y * sgn * wv, d.z * sgn * wv);
        u.push(t, sgn);
      }
      if (i < N) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aOff', new THREE.Float32BufferAttribute(off, 3));
    g.setAttribute('aU', new THREE.Float32BufferAttribute(u, 2));
    g.setIndex(idx);
    const vert = /* glsl */`
      attribute vec3 aOff; attribute vec2 aU;
      uniform float uWidth, uTime;
      varying vec2 vU; varying float vFogDepth; varying vec3 vN; varying vec3 vView;
      void main(){
        vU = aU;
        vec3 p = position + aOff*uWidth;
        p += vec3(sin(uTime*0.9 + aU.x*60.0), cos(uTime*0.7 + aU.x*48.0), 0.0)*0.05;
        vec4 mv = modelViewMatrix*vec4(p,1.0);
        vFogDepth = -mv.z; vView = normalize(-mv.xyz);
        vN = normalize(normalMatrix*cross(normalize(aOff+1e-5), vec3(0.,0.,1.)));
        gl_Position = projectionMatrix*mv;
      }`;
    const frag = (glow) => /* glsl */`
      uniform float uDraw, uTime;
      varying vec2 vU; varying vec3 vN; varying vec3 vView;
      ${GLSL_FOG}
      void main(){
        if (vU.x > uDraw) discard;
        float head = smoothstep(uDraw-0.012, uDraw, vU.x);
        float tail = smoothstep(0.0, 0.01, vU.x);
        float face = abs(dot(normalize(vN), vView));
        vec3 red = vec3(${RED.join(',')});
        float bands = smoothstep(0.92, 1.0, sin(vU.x*420.0 - uTime*5.0));
        ${glow ? `
        float edge = 1.0 - abs(vU.y);
        float a = edge*edge*0.16*(1.0 + head*3.0)*tail*smoothstep(3.0, 14.0, vFogDepth);
        gl_FragColor = vec4(red*(1.0+head), a*(1.0-fogFactor()));
        ` : `
        vec3 c = red*(0.5 + 0.55*face) + bands*0.18 + head*vec3(1.0,0.75,0.6)*0.9;
        c = mix(c, uFogColor, fogFactor()*0.92);
        gl_FragColor = vec4(c, tail*smoothstep(1.2, 5.0, vFogDepth));
        `}
      }`;
    const core = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { ...U, uDraw: { value: 0 }, uWidth: { value: mobile0 ? 0.11 : 0.085 } },
      vertexShader: vert, fragmentShader: frag(false), side: THREE.DoubleSide, transparent: true,
    }));
    const glow = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { ...U, uDraw: core.material.uniforms.uDraw, uWidth: { value: 0.4 } },
      vertexShader: vert, fragmentShader: frag(true), side: THREE.DoubleSide,
      transparent: true, depthWrite: false, blending: BLEND,
    }));
    core.frustumCulled = glow.frustumCulled = false;
    scene.add(core, glow);
    compress.push({ o: core, scale: true }, { o: glow, scale: true });
    ribbon.uDraw = core.material.uniforms.uDraw;
    ribbon.zs = zs; ribbon.N = N;
  }
  function ribbonTForZ(z) {
    // first sample whose z is beyond (more negative than) z
    const zs = ribbon.zs;
    let best = 0;
    for (let i = 0; i <= ribbon.N; i += 2) { if (zs[i] >= z) best = i; else if (zs[i] < z - 40) break; }
    return best / ribbon.N;
  }

  /* ---------------------------------------------------------------------- */
  /* hero name particles                                                    */
  /* ---------------------------------------------------------------------- */
  const NAME_VERT = /* glsl */`
    attribute vec4 aRand; attribute vec3 aFrom;
    uniform float uTime, uIntro, uDisperse, uPR, uSize, uPointerK;
    uniform vec3 uPointer;
    varying float vFogDepth; varying float vA; varying float vRed;
    void main(){
      float delay = aRand.x*0.55 + (position.x*0.02);
      float k = clamp((uIntro - delay)/0.45, 0.0, 1.0);
      k = 1.0 - pow(1.0-k, 3.0);
      vec3 p = mix(aFrom, position, k);
      p.xy += vec2(sin(uTime*0.9 + aRand.y*6.28), cos(uTime*0.8 + aRand.z*6.28))*0.01;
      vec2 d = p.xy - uPointer.xy;
      float dist = length(d);
      float f = smoothstep(1.3, 0.0, dist)*uPointerK;
      p.xy += normalize(d + 1e-4)*f*0.55;
      p.z += f*1.2*(aRand.w-0.3);
      vec3 dir = normalize(vec3(aRand.y-0.5, aRand.z-0.5, aRand.w*1.4 + 0.15));
      float dk = uDisperse*uDisperse;
      p += dir*dk*(5.0 + aRand.x*18.0);
      vec4 mv = modelViewMatrix*vec4(p,1.0);
      vFogDepth = -mv.z;
      gl_PointSize = uSize*uPR*(${Z0.toFixed(1)}/max(0.3,-mv.z))*(0.85 + aRand.w*0.4)*(1.0 + f*0.6);
      vA = k*(1.0 - smoothstep(0.55, 1.0, uDisperse));
      vRed = step(0.975, aRand.y) + f*0.6;
      gl_Position = projectionMatrix*mv;
    }`;
  const NAME_FRAG = /* glsl */`
    varying float vA; varying float vRed;
    ${GLSL_FOG}
    void main(){
      float d = length(gl_PointCoord-0.5);
      float a = smoothstep(0.5, 0.32, d)*vA;
      vec3 c = mix(vec3(${INK.join(',')}), vec3(${RED.join(',')}), clamp(vRed,0.,1.));
      c = mix(c, uFogColor, fogFactor());
      gl_FragColor = vec4(c, a);
    }`;
  const nameMat = new THREE.ShaderMaterial({
    uniforms: { ...U, uIntro: { value: 0 }, uDisperse: { value: 0 }, uSize: { value: 3 },
      uPointer: { value: new THREE.Vector3(99, 99, 0) }, uPointerK: { value: 0 } },
    vertexShader: NAME_VERT, fragmentShader: NAME_FRAG, transparent: true, depthWrite: false,
  });
  let namePoints = null;

  function buildName() {
    const W = canvas.clientWidth, Hh = canvas.clientHeight;
    const c = document.createElement('canvas');
    c.width = W; c.height = Hh;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff';
    const lines = document.querySelectorAll('.hero-name .ln');
    const sy = window.scrollY;
    lines.forEach((ln) => {
      const r = ln.getBoundingClientRect();
      const cs = getComputedStyle(ln);
      const fs = parseFloat(cs.fontSize);
      g.font = `${cs.fontWeight} ${fs}px Archivo`;
      try { g.letterSpacing = cs.letterSpacing; } catch (e) { /* older */ }
      const txt = ln.textContent.toUpperCase();
      const m = g.measureText(txt);
      const asc = m.fontBoundingBoxAscent ?? fs * 0.9, desc = m.fontBoundingBoxDescent ?? fs * 0.22;
      const lh = r.height;
      const base = r.top + sy + (lh - (asc + desc)) / 2 + asc;
      g.fillText(txt, r.left, base);
    });
    const data = g.getImageData(0, 0, W, Hh).data;
    const mobile = isMobile();
    const step = mobile ? 2 : (W > 1700 ? 4 : 3);
    const visH = 2 * Z0 * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const visW = visH * (W / Hh);
    const pos = [], from = [], rnd = [];
    for (let y = 0; y < Hh; y += step) {
      for (let x = 0; x < W; x += step) {
        const jit = mobile ? 0.25 : 0.6;
        const jx = x + (Math.random() - 0.5) * step * jit;
        const jy = y + (Math.random() - 0.5) * step * jit;
        if (data[(y * W + x) * 4 + 3] > 120) {
          const wx = (jx / W - 0.5) * visW, wy = (0.5 - jy / Hh) * visH;
          pos.push(wx, wy, (Math.random() - 0.5) * 0.08);
          const a = Math.random() * Math.PI * 2, rr = 6 + Math.random() * 14;
          from.push(wx * 0.3 + Math.cos(a) * rr, wy * 0.3 + Math.sin(a) * rr * 0.6, -8 - Math.random() * 30);
          rnd.push(Math.random(), Math.random(), Math.random(), Math.random());
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aFrom', new THREE.Float32BufferAttribute(from, 3));
    geo.setAttribute('aRand', new THREE.Float32BufferAttribute(rnd, 4));
    if (namePoints) { namePoints.geometry.dispose(); namePoints.geometry = geo; }
    else { namePoints = new THREE.Points(geo, nameMat); namePoints.frustumCulled = false; namePoints.renderOrder = 1001; scene.add(namePoints); }
    nameMat.uniforms.uSize.value = step * (mobile ? 1.25 : 1.05);
  }

  function placePortrait() {
    const W = canvas.clientWidth, Hh = canvas.clientHeight, aspect = W / Hh;
    const d = Z0 - PORTRAIT_Z;
    const visH = 2 * d * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const visW = visH * aspect;
    const mobile = isMobile();
    const box = photoKey === 'box';
    // fit inside a target area: never wider than ~46% of the screen on desktop
    let h = visH * (mobile ? 0.38 : (box ? 0.56 : 0.64));
    const maxW = visW * (mobile ? 0.9 : 0.46);
    if (h / PA > maxW) h = maxW * PA;
    portrait.mesh.scale.setScalar(h / PA);
    const wFrac = (h / PA) / visW;
    const sx = mobile ? 0.5 : Math.min(0.76, 0.97 - wFrac / 2), sy = mobile ? 0.4 : (box ? 0.53 : 0.48);
    portrait.mesh.position.set((sx - 0.5) * visW, (0.5 - sy) * visH, PORTRAIT_Z);
  }

  /* overlay: vignette + grain, glued to the camera ------------------------ */
  const overlay = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime, uVel: U.uVel, uAspect: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: /* glsl */`
        uniform float uTime, uVel, uAspect; varying vec2 vUv;
        float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
        void main(){
          vec2 q = vUv-0.5; q.x *= uAspect;
          float vig = smoothstep(0.35, 1.05, length(q)*1.25);
          float n = h(vUv*vec2(1731.,977.) + fract(uTime*7.13));
          ${LIGHT ? `float a = vig*0.28 + 0.04;
          vec3 c = mix(vec3(${BG.map((v) => v.toFixed(3)).join(',')})*0.86, vec3(n), 0.18);` : `float a = vig*0.72 + 0.055;
          vec3 c = vec3(n)*(0.055/a);`}
          c = mix(c, vec3(${RED.join(',')})*0.4, clamp(abs(uVel)*0.6,0.,1.)*vig*0.18);
          gl_FragColor = vec4(c, a);
        }`,
      transparent: true, depthTest: false, depthWrite: false,
    }),
  );
  overlay.renderOrder = 999;
  overlay.frustumCulled = false;
  camera.add(overlay);

  /* ---------------------------------------------------------------------- */
  /* keyframes: scroll position -> camera position/look                     */
  /* ---------------------------------------------------------------------- */
  const sections = {};
  document.querySelectorAll('[data-key]').forEach((el) => { sections[el.dataset.key] = el; });
  let keys = [], camCurve, lookCurve;
  const stationRanges = {};
  const docTop = (el) => el.getBoundingClientRect().top + window.scrollY;

  function stationCam(st, aspect) {
    const tanH = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const c = st.center;
    if (aspect > 1) {
      const f = aspect > 1.9 ? 0.46 : 0.5;
      let D = st.W / (f * 2 * tanH * aspect);
      D = Math.max(D, st.H / (0.7 * 2 * tanH));
      const visW = 2 * D * tanH * aspect;
      const cx = c.x - st.side * 0.205 * visW;
      return { pos: new THREE.Vector3(cx, c.y + 0.1, c.z + D), look: new THREE.Vector3(cx, c.y + 0.1, c.z), D };
    }
    let D = st.W / (0.88 * 2 * tanH * aspect);
    D = Math.max(D, st.H / (0.34 * 2 * tanH));
    const visH = 2 * D * tanH;
    const cy = c.y - 0.22 * visH;
    return { pos: new THREE.Vector3(c.x, cy, c.z + D), look: new THREE.Vector3(c.x, cy, c.z), D };
  }

  function buildKeys() {
    const vh = window.innerHeight;
    const aspect = canvas.clientWidth / canvas.clientHeight;
    const mobile = isMobile();
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const k = [];
    const add = (s, pos, look, fog, dwell = false) => k.push({ s, pos, look, fog, dwell });
    const st0 = docTop(sections.statement), st1 = st0 + sections.statement.offsetHeight;
    add(0, V(0, 0, Z0), V(0, 0, 0), 0.028, true);
    add(0.12 * vh, V(0, 0, Z0 - 0.4), V(0, 0, -1), 0.028);
    add(st0 + 0.15 * vh, V(0.2, 0.1, 2.5), V(0, 0, -30), 0.03);
    add(st1 - vh, V(-0.6, 0.35, -15), V(0.8, 0, -50), 0.032);

    const A = mobile ? 0.3 : 0.38, B = mobile ? 1.05 : 1.38;
    STATIONS.forEach((st, i) => {
      const el = sections[st.key];
      const top = docTop(el), bot = top + el.offsetHeight;
      const sc = stationCam(st, aspect);
      const arrive = top + A * vh, leave = bot - B * vh;
      const prev = k[k.length - 1];
      // corridor waypoint between stations
      if (i > 0) {
        const pz = STATIONS[i - 1].z;
        add((prev.s + arrive) / 2, V(-st.side * 0.6, 0.4, (pz + st.z) / 2 + 2), V(st.side * 1.5, 0, st.z - 6), 0.032);
      } else {
        add((prev.s + arrive) / 2, V(-0.5, 0.4, st.z + 22), V(st.side * 1.5, 0, st.z - 4), 0.032);
      }
      add(arrive, sc.pos.clone().add(V(0, 0, sc.D * 0.07)), sc.look.clone(), 0.026, true);
      add(leave, sc.pos.clone().add(V(0, 0, -sc.D * 0.05)), sc.look.clone(), 0.026);
      stationRanges[st.key] = { arrive, leave, top, bot };
    });
    // about
    {
      const el = sections.about, top = docTop(el), bot = top + el.offsetHeight;
      const prev = k[k.length - 1];
      const arrive = top + 0.3 * vh, leave = bot - 1.2 * vh;
      const ox = mobile ? 0 : 2.2;
      add((prev.s + arrive) / 2, V(1.2, 0.4, ABOUT_Z + 26), V(0, 0, ABOUT_Z - 10), 0.03);
      add(arrive, V(ox, mobile ? -0.8 : 0.1, ABOUT_Z + 9), V(ox * 0.4, mobile ? -0.4 : 0.1, ABOUT_Z - 10), 0.03, true);
      add(leave, V(ox, mobile ? -0.8 : 0.1, ABOUT_Z + 6.5), V(ox * 0.4, 0.1, ABOUT_Z - 10), 0.03);
      stationRanges.about = { arrive, leave, top, bot };
    }
    // finale: crane pull back to reveal the whole corridor
    {
      const el = sections.finale, top = docTop(el), bot = top + el.offsetHeight;
      const far = mobile ? V(9, 15, 40) : V(-18, 6.5, 30);
      const farLook = mobile ? V(1, -4.5, -38) : V(-10.5, 2.2, -36);
      add(top + 0.15 * vh, V(4, 6, ABOUT_Z + 34), V(0, 0, ABOUT_Z - 4), 0.022);
      add(top + 0.75 * vh, V(-6, 12, -70), V(-3, 0, -60), 0.014);
      add(bot - vh, far, farLook, 0.0058, true);
      stationRanges.finale = { top, bot, s0: top + 0.15 * vh, s1: bot - vh };
      const maxS = document.documentElement.scrollHeight - vh;
      add(Math.max(bot - vh + 10, maxS), far.clone().add(V(4, 3, 10)), farLook.clone().add(V(0, -2, 0)), 0.0055);
      stationRanges.contact = { top: docTop(sections.contact), maxS };
    }
    keys = k;
    camCurve = new THREE.CatmullRomCurve3(k.map((x) => x.pos), false, 'centripetal');
    lookCurve = new THREE.CatmullRomCurve3(k.map((x) => x.look), false, 'centripetal');
    // section ranges for HTML layers
    const t = (key) => { const el = sections[key]; const top = docTop(el); return { top, bot: top + el.offsetHeight }; };
    stationRanges.statement = t('statement');
    stationRanges.reel = { top: docTop(reel.el), h: reel.el.offsetHeight };
    stationRanges.deep = { top: docTop(deep.el), h: deep.el.offsetHeight };
  }

  const tmpPos = new THREE.Vector3(), tmpLook = new THREE.Vector3();
  function sample(s) {
    const n = keys.length;
    if (s <= keys[0].s) { tmpPos.copy(keys[0].pos); tmpLook.copy(keys[0].look); return keys[0].fog; }
    for (let i = 0; i < n - 1; i++) {
      const a = keys[i], b = keys[i + 1];
      if (s <= b.s) {
        let f = clamp((s - a.s) / Math.max(1, b.s - a.s));
        f = a.dwell ? f : easeInOut(f);
        const t = (i + f) / (n - 1);
        camCurve.getPoint(t, tmpPos);
        lookCurve.getPoint(t, tmpLook);
        return lerp(a.fog, b.fog, f);
      }
    }
    tmpPos.copy(keys[n - 1].pos); tmpLook.copy(keys[n - 1].look);
    return keys[n - 1].fog;
  }

  /* ---------------------------------------------------------------------- */
  /* HTML layer bits                                                        */
  /* ---------------------------------------------------------------------- */
  /* portal (zoom through the O) + reel (horizontal film strip) ------------ */
  const pz = {
    pin: document.querySelector('.pz-pin'), bg: null,
    stage: document.querySelector('.pz-stage'),
    o: document.querySelector('.pz-o'), fades: document.querySelectorAll('.pz-kicker, .pz-small, .pz-l1, .pz-l2'),
    cx: 0, cy: 0, rx: 10, ry: 10, k: 40,
  };
  pz.bg = document.createElement('div'); pz.bg.className = 'pz-bg'; pz.pin.prepend(pz.bg);
  const mctx = document.createElement('canvas').getContext('2d');
  function measurePortal() {
    // Layout offsets ignore CSS transforms, so this is safe to run while zoomed.
    const o = pz.o, cs = getComputedStyle(o);
    const fs = parseFloat(cs.fontSize);
    mctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontStretch === '125%' ? 'expanded ' : ''}${fs}px Archivo`;
    try { mctx.fontStretch = cs.fontStretch === '125%' ? 'expanded' : 'normal'; } catch (e) { /* older */ }
    const m = mctx.measureText('O');
    const fa = m.fontBoundingBoxAscent ?? fs * 0.9, fd = m.fontBoundingBoxDescent ?? fs * 0.22;
    const ga = m.actualBoundingBoxAscent ?? fs * 0.72, gd = m.actualBoundingBoxDescent ?? 0;
    const gl = m.actualBoundingBoxLeft ?? 0, gr = m.actualBoundingBoxRight ?? o.offsetWidth;
    let x = 0, y = 0, el = o;
    while (el && el !== pz.stage) { x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent; }
    const base = y + (o.offsetHeight - (fa + fd)) / 2 + fa;
    const gw = gl + gr, gh = ga + gd;
    pz.cx = x + (gr - gl) / 2;
    pz.cy = base - (ga - gd) / 2;
    // the counter of a heavy, wide O: keep the hole safely inside the stroke
    pz.rx = gw * 0.2; pz.ry = gh * 0.25;
    const W = window.innerWidth, H = window.innerHeight;
    const far = Math.hypot(Math.max(pz.cx, W - pz.cx), Math.max(pz.cy, H - pz.cy));
    pz.k = (far * 1.15) / Math.min(pz.rx, pz.ry);
    // the hole is a small ellipse whose huge box-shadow paints the background; only its transform animates
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => measurePortal());
  const reel = {
    el: document.getElementById('coke'), track: document.querySelector('.strip-track'),
    yv: document.querySelector('.year-val'), yn: document.querySelector('.year-n'), dist: 0, last: -1,
  };
  const deep = { el: document.getElementById('ludens-systems'), sys: [...document.querySelectorAll('.sys')], cur: document.querySelector('.sys-cur'), last: -1 };
  const nums = { el: document.querySelector('.nums'), vals: [...document.querySelectorAll('.nv')], done: false };
  function fmtNum(el, k) {
    const v = parseFloat(el.dataset.count) * k, d = parseInt(el.dataset.dec || '0', 10);
    el.textContent = (el.dataset.prefix || '') + (NO ? v.toFixed(d).replace('.', ',') : v.toFixed(d)) + (el.dataset.suffix || '');
  }
  function sizeReel() {
    const W = window.innerWidth, H = window.innerHeight;
    reel.dist = Math.max(0, reel.track.scrollWidth - W + 2 * parseFloat(getComputedStyle(reel.track.parentElement).paddingLeft || 0));
    reel.el.style.height = Math.round(H + reel.dist * 1.15 + H * 0.35) + 'px';
  }
  const hudIdx = document.querySelector('.hud-idx');
  const hudLabel = document.querySelector('.hud-label');
  const hudLine = document.querySelector('.hud-line');
  const hudScroll = document.querySelector('.hud-scroll');
  const heroTop = document.querySelector('.hero-top');
  const heroBottom = document.querySelector('.hero-bottom');
  let hudState = '';

  /* ---------------------------------------------------------------------- */
  /* scroll: Lenis + ScrollTrigger                                          */
  /* ---------------------------------------------------------------------- */
  gsap.registerPlugin(ScrollTrigger);
  const lenis = new window.Lenis({ lerp: 0.085, smoothWheel: true, wheelMultiplier: 0.9, touchMultiplier: 1.4 });
  lenis.on('scroll', ScrollTrigger.update);
  const state = { scroll: 0, vel: 0 };
  ScrollTrigger.create({
    trigger: document.querySelector('main'),
    start: 'top top', end: 'bottom bottom',
    onUpdate: (self) => { state.scroll = self.scroll(); },
    onRefresh: (self) => { state.scroll = self.scroll(); },
  });
  ScrollTrigger.addEventListener('refreshInit', () => {});
  ScrollTrigger.addEventListener('refresh', () => { buildKeys(); });

  document.querySelectorAll('[data-goto]').forEach((a) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      const id = a.getAttribute('data-goto');
      let target = 0;
      if (id === '#work') target = stationRanges.ludens.arrive + 2;
      else if (id === '#about') target = stationRanges.about.arrive + 2;
      else if (id === '#contact') target = document.documentElement.scrollHeight - window.innerHeight;
      lenis.scrollTo(target, { duration: 2.6, easing: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2) });
    });
  });
  // keyboard focus inside a section: make sure it is in view (Tab navigation)
  document.addEventListener('focusin', (e) => {
    const sec = e.target.closest && e.target.closest('.case');
    if (!sec) return;
    const r = stationRanges[sec.dataset.key];
    if (r && (state.scroll < r.arrive - 5 || state.scroll > r.leave + 5)) lenis.scrollTo(r.arrive + 2, { immediate: true });
  });

  /* pointer ---------------------------------------------------------------- */
  const pointer = new THREE.Vector2(0, 0), pointerS = new THREE.Vector2(0, 0);
  let pointerActive = 0;
  const ray = new THREE.Raycaster();
  window.addEventListener('pointermove', (e) => {
    pointer.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    pointerActive = 1;
  }, { passive: true });
  window.addEventListener('pointerdown', (e) => {
    pointer.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
    pointerActive = 1;
  }, { passive: true });
  document.addEventListener('pointerleave', () => { pointerActive = 0; });

  /* resize ----------------------------------------------------------------- */
  let lastW = 0, lastH = 0;
  function resize(force) {
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (!force && W === lastW && Math.abs(H - lastH) < 140) return;
    lastW = W; lastH = H;
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    const ph = 2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * 0.2;
    overlay.scale.set(ph * camera.aspect * 1.02, ph * 1.02, 1);
    overlay.position.z = -0.2;
    overlay.material.uniforms.uAspect.value = camera.aspect;
    buildName();
    placePortrait();
    sizeReel();
    measurePortal();
    ScrollTrigger.refresh();
  }
  window.addEventListener('resize', () => resize(false));

  /* ---------------------------------------------------------------------- */
  /* boot                                                                   */
  /* ---------------------------------------------------------------------- */
  const intro = { v: 0 };
  const portraitIn = { v: 0 };
  let started = false;
  function start() {
    if (started) return;
    started = true;
    resize(true);
    html.classList.remove('loading');
    gsap.to(intro, { v: 1, duration: 2.6, ease: 'power2.out', delay: 0.15 });
    gsap.to(portraitIn, { v: 1, duration: 2.6, ease: 'power2.inOut', delay: 0.6 });
    gsap.fromTo([heroTop, heroBottom], { autoAlpha: 0, y: 24 }, { autoAlpha: 1, y: 0, duration: 1.4, ease: 'power3.out', delay: 0.9, stagger: 0.12, clearProps: 'transform' });
  }
  setLoad();
  Promise.race([
    Promise.all([document.fonts.load('800 100px Archivo'), document.fonts.ready]),
    new Promise((r) => setTimeout(r, 2500)),
  ]).then(() => {
    const crit = new Promise((r) => {
      const check = () => (loaded.n >= loaded.total ? r() : setTimeout(check, 60));
      check();
    });
    Promise.race([crit, new Promise((r) => setTimeout(r, 2200))]).then(start);
  });
  resize(true);

  /* ---------------------------------------------------------------------- */
  /* frame loop                                                             */
  /* ---------------------------------------------------------------------- */
  const camPos = new THREE.Vector3(0, 0, Z0), camLook = new THREE.Vector3(0, 0, 0);
  let firstFrame = true;
  const qTmp = new THREE.Quaternion(), qBase = new THREE.Quaternion(), mTmp = new THREE.Matrix4(), eTmp = new THREE.Euler();
  const vTmp = new THREE.Vector3();
  let clockPrev = performance.now();
  const hoverMeshes = [];
  STATIONS.forEach((st) => st.recs.forEach((r) => hoverMeshes.push(r.mesh)));

  function tick(time) {
    lenis.raf(time * 1000);
    const now = performance.now();
    const dt = Math.min(0.05, (now - clockPrev) / 1000);
    clockPrev = now;
    const s = lenis.animatedScroll !== undefined ? lenis.animatedScroll : state.scroll;
    const vh = window.innerHeight;
    const mobile = isMobile();
    U.uTime.value += dt;

    // velocity
    const vRaw = clamp((lenis.velocity || 0) / 38, -1, 1);
    state.vel = lerp(state.vel, vRaw, 1 - Math.exp(-dt * 6));
    U.uVel.value = state.vel;

    // camera
    const fog = sample(s);
    const damp = firstFrame ? 1 : 1 - Math.exp(-dt * 7.5);
    firstFrame = false;
    camPos.lerp(tmpPos, damp);
    camLook.lerp(tmpLook, damp);
    pointerS.lerp(pointer, 1 - Math.exp(-dt * 3));
    const par = mobile ? 0.12 : 0.35;
    camera.position.copy(camPos).add(vTmp.set(pointerS.x * par, pointerS.y * par * 0.6, 0));
    camera.lookAt(camLook);
    camera.rotateZ(-state.vel * 0.008 - pointerS.x * 0.004);
    U.uFogDensity.value = fog;
    scene.fog.density = fog;

    // hero name
    const heroP = clamp(s / (vh * 1.1));
    nameMat.uniforms.uIntro.value = intro.v * 1.6;
    nameMat.uniforms.uDisperse.value = heroP;
    namePoints.visible = heroP < 0.999;
    // pointer on the name plane (z=0)
    ray.setFromCamera(pointer, camera);
    if (Math.abs(ray.ray.direction.z) > 1e-4) {
      const tt = -ray.ray.origin.z / ray.ray.direction.z;
      if (tt > 0) nameMat.uniforms.uPointer.value.copy(ray.ray.origin).addScaledVector(ray.ray.direction, tt);
    }
    nameMat.uniforms.uPointerK.value = lerp(nameMat.uniforms.uPointerK.value, pointerActive * (1 - heroP), 1 - Math.exp(-dt * 4));
    const ho = clamp(1 - s / (vh * 0.55));
    heroTop.style.opacity = started ? ho : 0;
    heroBottom.style.opacity = started ? ho : 0;
    heroBottom.style.transform = `translate3d(0, ${(-s * 0.25).toFixed(1)}px, 0)`;

    // portal: zoom through the O
    const sr = stationRanges.statement;
    if (sr) {
      const span = Math.max(1, sr.bot - sr.top - vh);
      const p = clamp((s - sr.top) / span);
      // simple version: dim the corridor, text drifts toward the camera and fades. No zoom through letters.
      pz.bg.style.opacity = (0.72 * smooth(sr.top - 0.95 * vh, sr.top - 0.05 * vh, s)).toFixed(3);
      const z = smooth(0.25, 0.95, p);
      pz.stage.style.transform = `translate3d(0, ${(-z * 0.12 * vh).toFixed(1)}px, 0) scale(${(1 + z * 0.08).toFixed(4)})`;
      pz.stage.style.opacity = (1 - z).toFixed(3);
      pz.pin.style.opacity = (1 - smooth(0.85, 1, p)).toFixed(3);
      pz.pin.style.visibility = p >= 1 ? 'hidden' : 'visible';
    }
    // ludens deep dive: four systems wipe in
    const dr = stationRanges.deep;
    if (dr) {
      const dq = clamp((s - dr.top) / Math.max(1, dr.h - vh)) * 4;
      let shown = 1;
      deep.sys.forEach((el, i) => {
        const r = i === 0 ? 1 : smooth(i - 0.42, i - 0.02, dq);
        if (r > 0.5) shown = i + 1;
        el.style.zIndex = String(i + 1);
        el.style.clipPath = r >= 1 ? 'none' : `inset(${((1 - r) * 100).toFixed(2)}% 0 0 0)`;
        el.style.visibility = r <= 0 ? 'hidden' : 'visible';
        el.style.setProperty('--z', clamp(dq - i, 0, 1).toFixed(3));
      });
      if (shown !== deep.last) { deep.last = shown; deep.cur.textContent = String(shown); }
      if (!nums.done) {
        const nr = nums.el.getBoundingClientRect();
        if (nr.top < vh * 0.75) {
          nums.done = true;
          const o = { k: 0 };
          gsap.to(o, { k: 1, duration: 1.6, ease: 'power3.out', onUpdate: () => nums.vals.forEach((el) => fmtNum(el, o.k)) });
        }
      }
    }
    // reel: horizontal film strip
    const rr = stationRanges.reel;
    if (rr) {
      const rp = clamp((s - rr.top) / Math.max(1, rr.h - vh));
      const q = clamp((rp - 0.08) / 0.84);
      reel.track.style.transform = `translate3d(${(-reel.dist * q).toFixed(1)}px,0,0)`;
      const n = Math.round(q * 100);
      if (n !== reel.last) { reel.last = n; reel.yv.textContent = String(1926 + n); reel.yn.textContent = String(n); }
    }

    // stations
    const fin = stationRanges.finale ? smooth(stationRanges.finale.s0, stationRanges.finale.s1, s) : 0;
    const kz = lerp(1, 0.4, easeInOut(fin));
    for (const c of compress) { if (c.scale) c.o.scale.z = kz; else c.o.position.z = c.z * kz; }
    STATIONS.forEach((st) => {
      const r = stationRanges[st.key];
      if (!r) return;
      const focus = smooth(r.arrive - 1.25 * vh, r.arrive - 0.05 * vh, s) * (1 - smooth(r.leave + 0.1 * vh, r.leave + 1.3 * vh, s));
      const fe = easeOut3(focus);
      // straighten toward the camera as we arrive
      eTmp.set(st.baseRot.x * (1 - fe), st.baseRot.y * (1 - fe), st.baseRot.z * (1 - fe));
      qBase.setFromEuler(eTmp);
      if (fin > 0) {
        mTmp.lookAt(camera.position, st.group.position, camera.up);
        qTmp.setFromRotationMatrix(mTmp);
        qBase.slerp(qTmp, fin * 0.8);
      }
      st.group.quaternion.copy(qBase);
      st.group.position.y = st.center.y + Math.sin(U.uTime.value * 0.6 + st.z) * 0.08 * (1 - fe);
      st.recs.forEach((rec) => { rec.focus = Math.max(focus, fin * 0.85); });
      st.wallRecs.forEach((rec) => { rec.focus = Math.max(focus * 0.55, fin * 0.7); });
      // HTML
      const el = sections[st.key];
      const v = mobile ? 1 : smooth(r.arrive - 0.5 * vh, r.arrive, s) * (1 - smooth(r.leave, r.leave + 0.42 * vh, s));
      if (el._v !== v) { el.style.setProperty('--v', v.toFixed(3)); el._v = v; }
      // video
      if (st === STATIONS[1]) {
        if (s > stationRanges.ludens.arrive) ensureVideo();
        if (videoEl) {
          const want = focus > 0.05 || fin > 0.3;
          if (want && videoEl.paused) { const p = videoEl.play(); if (p && p.catch) p.catch(() => {}); }
          else if (!want && !videoEl.paused) videoEl.pause();
        }
      }
    });
    portrait.focus = 0.35 + 0.65 * (1 - heroP);
    // about + finale HTML
    if (stationRanges.about) {
      const r = stationRanges.about;
      const v = smooth(r.top - 0.35 * vh, r.top + 0.25 * vh, s) * (1 - smooth(r.leave + 0.1 * vh, r.leave + 0.5 * vh, s));
      sections.about.style.setProperty('--v', v.toFixed(3));
      const f = stationRanges.finale;
      const fv = smooth(f.top + 0.55 * vh, f.top + 1.05 * vh, s);
      sections.finale.style.setProperty('--v', fv.toFixed(3));
    }
    portal.children.forEach((c, i) => { if (i >= 4) c.position.z = -(i - 3) * 3.2 + Math.sin(U.uTime.value * 0.8 + i) * 0.3; });

    // reveal planes as the camera gets close
    for (const p of planes) {
      p.mesh.getWorldPosition(vTmp);
      const dz = camera.position.z - vTmp.z;
      if (p === portrait) {
        p.mat.uniforms.uReveal.value = portraitIn.v * (1 - smooth(0.12, 0.7, heroP));
        p.mesh.visible = heroP < 0.72;
      } else if (!p.revealed && ((dz > -2 && dz < 34) || fin > 0.2)) {
        p.revealed = true;
        gsap.to(p.mat.uniforms.uReveal, { value: 1, duration: 1.8, ease: 'power2.inOut' });
      }
      const fu = p.mat.uniforms.uFocus;
      fu.value = lerp(fu.value, p.focus, 1 - Math.exp(-dt * 4));
    }

    // pointer hover distortion on planes
    let hit = null;
    if (pointerActive) {
      const hits = ray.intersectObjects(hoverMeshes, false);
      if (hits.length) hit = hits[0];
    }
    for (const m of hoverMeshes) {
      const u = m.material.uniforms;
      const on = hit && hit.object === m ? 1 : 0;
      if (on && hit.uv) u.uMouse.value.lerp(hit.uv, 0.25);
      u.uHover.value = lerp(u.uHover.value, on, 1 - Math.exp(-dt * 5));
    }

    // ribbon draws ahead of the camera
    const target = fin > 0.02 ? 1 : ribbonTForZ(camera.position.z - 22);
    ribbon.draw = lerp(ribbon.draw, Math.max(target, 0.02), 1 - Math.exp(-dt * (fin > 0 ? 1.6 : 3)));
    ribbon.uDraw.value = intro.v * ribbon.draw;

    // HUD
    const maxS = document.documentElement.scrollHeight - vh;
    hudLine.style.setProperty('--p', clamp(s / Math.max(1, maxS)).toFixed(4));
    hudScroll.style.opacity = s > vh * 0.3 ? 0 : 1;
    let lab = ['00', L.intro];
    if (stationRanges.statement && s > stationRanges.statement.top - vh * 0.5) lab = ['00', L.short];
    STATIONS.forEach((st) => { const r = stationRanges[st.key]; if (r && s > r.top - vh * 0.6) lab = [st.num, st.label]; });
    if (stationRanges.about && s > stationRanges.about.top - vh * 0.6) lab = ['05', L.about];
    if (stationRanges.finale && s > stationRanges.finale.top - vh * 0.3) lab = ['06', L.overview];
    if (stationRanges.contact && s > stationRanges.contact.top - vh * 0.5) lab = ['07', L.contact];
    if (lab[0] + lab[1] !== hudState) { hudState = lab[0] + lab[1]; hudIdx.textContent = lab[0]; hudLabel.textContent = lab[1]; }

    renderer.render(scene, camera);
  }
  gsap.ticker.add(tick);
  gsap.ticker.lagSmoothing(0);

  // expose for testing
  window.__corridor = { lenis, stationRanges, keys: () => keys, renderer };
}

if (html.classList.contains('gl')) {
  try { init(); } catch (err) { console.warn('WebGL journey disabled:', err); toStatic(); }
} else {
  initStatic();
}

/* colour theme switcher (reloads with ?theme=) */
document.querySelectorAll('.themes button').forEach((b) => {
  const t = b.dataset.t;
  b.setAttribute('aria-pressed', String(html.getAttribute('data-theme') === t));
  b.addEventListener('click', () => {
    try { localStorage.setItem('hh-theme', t); } catch (e) { /* storage blocked */ }
    const u = new URL(location.href); u.searchParams.set('theme', t); location.href = u.toString();
  });
});
