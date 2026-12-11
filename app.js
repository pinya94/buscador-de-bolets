/* Buscador de Bolets — mapa de zonas favorables para setas en Cataluña
 * Combina: bosques (Mapa de Cobertes del Sòl, ICGC) + relieve (AWS Terrain Tiles)
 *          + lluvia reciente (Open-Meteo). Todo se calcula en el navegador.
 */
(() => {
  'use strict';

  // ---------------------------------------------------------------
  // 1. Perfiles de setas (valores orientativos)
  // ---------------------------------------------------------------
  // arboles: afinidad con con=coníferas (pinos), bro=caducifolios (hayas, robles),
  //          esc=esclerófilos (encinas, alcornoques)
  // alt: [mínimo, óptimo desde, óptimo hasta, máximo] en metros
  // obaga: 0..1, cuánto le importa que la ladera mire al norte
  // meses: temporada principal (1 = enero)
  const SPECIES = [
    {
      id: 'rovello', nombre: 'Níscalo', alias: 'rovelló', latin: 'Lactarius deliciosus / sanguifluus',
      arboles: { con: 1, bro: 0.1, esc: 0.05 }, alt: [0, 250, 1300, 1800], obaga: 0.5,
      meses: [9, 10, 11, 12],
      nota: 'Bajo pinos, en claros y márgenes de pinar con hierba corta.'
    },
    {
      id: 'cep', nombre: 'Boleto', alias: 'cep', latin: 'Boletus edulis / pinophilus / aereus',
      arboles: { con: 0.85, bro: 1, esc: 0.6 }, alt: [300, 800, 1800, 2100], obaga: 0.45,
      meses: [8, 9, 10, 11],
      nota: 'Pinares de montaña, hayedos y robledales (el cep negro, también en encinares). Le gusta el calor húmedo tras tormentas.'
    },
    {
      id: 'camagroc', nombre: 'Angula de monte', alias: 'camagroc', latin: 'Craterellus lutescens',
      arboles: { con: 1, bro: 0.45, esc: 0.3 }, alt: [200, 500, 1300, 1600], obaga: 0.85,
      meses: [10, 11, 12, 1],
      nota: 'Obagas muy húmedas, entre musgo y cerca de regueros. Sale en grupos.'
    },
    {
      id: 'rossinyol', nombre: 'Rebozuelo', alias: 'rossinyol', latin: 'Cantharellus cibarius',
      arboles: { con: 0.7, bro: 1, esc: 0.6 }, alt: [200, 500, 1400, 1800], obaga: 0.6,
      meses: [6, 7, 8, 9, 10, 11],
      nota: 'Robledales, hayedos y encinares con musgo, en suelos ácidos.'
    },
    {
      id: 'llenega', nombre: 'Babosa negra', alias: 'llenega negra', latin: 'Hygrophorus latitatus',
      arboles: { con: 1, bro: 0.05, esc: 0 }, alt: [900, 1200, 1900, 2200], obaga: 0.6,
      meses: [10, 11, 12],
      nota: 'Pinares de pino rojo y pino negro, en zonas altas del Pirineo y Prepirineo.'
    },
    {
      id: 'fredolic', nombre: 'Negrilla', alias: 'fredolic', latin: 'Tricholoma terreum',
      arboles: { con: 1, bro: 0.1, esc: 0.1 }, alt: [0, 200, 1100, 1500], obaga: 0.3,
      meses: [11, 12, 1],
      nota: 'Pinares, a final de temporada, cuando ya hace frío.'
    }
  ];
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

  let current = SPECIES[0];

  // Zonas de setas de Cataluña: al tocarlas, el mapa va directo con zoom suficiente
  const ZONES = [
    { id: 'solsones', nombre: 'Solsonès', nota: 'Pinares míticos de níscalos', c: [42.06, 1.58] },
    { id: 'bergueda', nombre: 'Berguedà', nota: 'Pinar y robledal de montaña', c: [42.13, 1.78] },
    { id: 'ripolles', nombre: 'Ripollès', nota: 'Pinar albar y hayedos', c: [42.20, 2.30] },
    { id: 'cerdanya', nombre: 'Cerdanya', nota: 'Pinar de alta montaña', c: [42.31, 1.80] },
    { id: 'garrotxa', nombre: 'Garrotxa', nota: 'Hayedos y robledales', c: [42.16, 2.48] },
    { id: 'guilleries', nombre: 'Les Guilleries', nota: 'Castaños, robles y pinos', c: [41.90, 2.47] },
    { id: 'montseny', nombre: 'Montseny', nota: 'Hayedos, encinares y pinar', c: [41.77, 2.42] },
    { id: 'prades', nombre: 'Muntanyes de Prades', nota: 'Pinar y encinar del sur', c: [41.33, 1.03] }
  ];

  // ---------------------------------------------------------------
  // 2. Utilidades
  // ---------------------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  let statusTimer = null;
  function status(msg, ms) {
    const el = $('status');
    clearTimeout(statusTimer);
    if (!msg) { el.classList.add('hidden'); return; }
    el.textContent = msg;
    el.classList.remove('hidden');
    if (ms) statusTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }

  const store = {
    get(k, def) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } }
  };

  // Proyección Web Mercator (píxeles globales a zoom z, tiles de 256)
  function project(lat, lon, z) {
    const s = 256 * Math.pow(2, z);
    const x = (lon + 180) / 360 * s;
    const sin = Math.sin(lat * Math.PI / 180);
    const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s;
    return [x, y];
  }
  function unproject(x, y, z) {
    const s = 256 * Math.pow(2, z);
    const lon = x / s * 360 - 180;
    const n = Math.PI - 2 * Math.PI * y / s;
    const lat = 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    return [lat, lon];
  }
  const metersPerPixel = (lat, z) => 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, z);

  // ---------------------------------------------------------------
  // 3. Modelo de puntuación
  // ---------------------------------------------------------------
  function altFactor(h, a) {
    const [min, o1, o2, max] = a;
    if (h <= min || h >= max) return 0;
    if (h < o1) return (h - min) / (o1 - min);
    if (h > o2) return (max - h) / (max - o2);
    return 1;
  }
  function slopeFactor(deg) {
    if (deg <= 25) return 1;
    if (deg >= 45) return 0.15;
    return lerp(1, 0.15, (deg - 25) / 20);
  }
  // northness: 1 = mira al norte (obaga), 0 = mira al sur (solana)
  function aspectFactor(northness, slopeDeg, w) {
    const n = slopeDeg < 3 ? 0.6 : northness; // en llano la orientación casi no cuenta
    return (1 - w) + w * n;
  }
  function score(sp, cls, h, slopeDeg, northness, dens = 1) {
    if (!cls) return 0;
    const t = (sp.arboles[cls] || 0) * dens;
    if (t <= 0) return 0;
    return t * altFactor(h, sp.alt) * slopeFactor(slopeDeg) * aspectFactor(northness, slopeDeg, sp.obaga);
  }

  // ---------------------------------------------------------------
  // 4. Relieve: AWS Terrain Tiles (formato terrarium)
  // ---------------------------------------------------------------
  const DEM_MAX_Z = 14;
  const demCache = new Map();
  function loadDemTile(z, x, y) {
    const key = z + '/' + x + '/' + y;
    if (demCache.has(key)) return demCache.get(key);
    const p = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, 256, 256).data;
        const e = new Float32Array(256 * 256);
        for (let i = 0; i < e.length; i++) {
          e[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
        }
        resolve(e);
      };
      img.onerror = () => resolve(null);
      img.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
    });
    demCache.set(key, p);
    if (demCache.size > 400) demCache.delete(demCache.keys().next().value);
    return p;
  }

  // Devuelve una rejilla de elevaciones de (256+2*pad)^2 para el tile de mapa (z,x,y)
  async function elevationGrid(z, x, y, pad) {
    const dz = Math.min(z, DEM_MAX_Z);
    const f = Math.pow(2, z - dz);
    const N = 256 + 2 * pad;
    const out = new Float32Array(N * N);
    // Tiles DEM necesarios
    const gx0 = (x * 256 - pad) / f, gy0 = (y * 256 - pad) / f;
    const gx1 = (x * 256 + 256 + pad) / f, gy1 = (y * 256 + 256 + pad) / f;
    const tx0 = Math.floor(gx0 / 256), ty0 = Math.floor(gy0 / 256);
    const tx1 = Math.floor((gx1 - 1e-9) / 256), ty1 = Math.floor((gy1 - 1e-9) / 256);
    const tiles = {};
    const jobs = [];
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
      jobs.push(loadDemTile(dz, tx, ty).then((e) => { tiles[tx + ',' + ty] = e; }));
    }
    await Promise.all(jobs);
    const sample = (gx, gy) => {
      const tx = Math.floor(gx / 256), ty = Math.floor(gy / 256);
      const e = tiles[tx + ',' + ty];
      if (!e) return NaN;
      const px = clamp(Math.floor(gx - tx * 256), 0, 255), py = clamp(Math.floor(gy - ty * 256), 0, 255);
      return e[py * 256 + px];
    };
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        // bilineal en el espacio DEM
        const gx = (x * 256 - pad + i + 0.5) / f - 0.5;
        const gy = (y * 256 - pad + j + 0.5) / f - 0.5;
        if (f === 1) { out[j * N + i] = sample(gx + 0.5, gy + 0.5); continue; }
        const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
        const a = sample(x0, y0), b = sample(x0 + 1, y0), c = sample(x0, y0 + 1), d = sample(x0 + 1, y0 + 1);
        out[j * N + i] = lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
      }
    }
    return { grid: out, N };
  }

  // Pendiente (grados) y "northness" en un punto de la rejilla
  function terrainAt(grid, N, i, j, k, mpp) {
    const e = (a, b) => grid[clamp(b, 0, N - 1) * N + clamp(a, 0, N - 1)];
    const dzdx = (e(i + k, j) - e(i - k, j)) / (2 * k * mpp);   // hacia el este
    const dzdy = (e(i, j + k) - e(i, j - k)) / (2 * k * mpp);   // hacia el sur
    const g = Math.hypot(dzdx, dzdy);
    const slope = Math.atan(g) * 180 / Math.PI;
    // La ladera "mira" hacia donde baja. Si sube hacia el sur, baja hacia el norte -> obaga
    const north = g > 1e-6 ? dzdy / g : 0; // -1..1
    const aspect = (Math.atan2(-dzdx, dzdy) * 180 / Math.PI + 360) % 360; // 0 = N
    return { slope, northness: (north + 1) / 2, aspect };
  }

  // ---------------------------------------------------------------
  // 5. Bosques: Mapa de Cobertes del Sòl de Catalunya (ICGC, 2024)
  // ---------------------------------------------------------------
  // Se pide al WMS del ICGC una imagen exactamente alineada con cada tile
  // del mapa y se lee el color de cada píxel para saber el tipo de bosque.
  const COB_WMS = 'https://geoserveis.icgc.cat/servei/catalunya/cobertes-sol/wms';
  const COB_LAYER = 'cobertes_2024';
  // color de la leyenda -> [tipo, densidad]
  const COB_COLORS = {
    '51,204,51': ['con', 1],     // Boscos densos d'aciculifolis (pinos, abetos)
    '25,230,30': ['con', 0.85],  // Boscos clars d'aciculifolis
    '102,255,51': ['bro', 1],    // Boscos densos de caducifolis (hayas, robles, castaños)
    '180,255,155': ['bro', 0.85],// Boscos clars de caducifolis
    '104,144,24': ['esc', 1],    // Boscos densos d'esclerofil·les (encinas, alcornoques)
    '170,165,0': ['esc', 0.85],  // Boscos clars d'esclerofil·les
    '0,255,155': ['bro', 0.6]    // Bosc de ribera
  };
  const CLS_IDX = { con: 1, bro: 2, esc: 3 };
  const IDX_CLS = [null, 'con', 'bro', 'esc'];
  const CLS_TXT = { con: 'Coníferas (pinos, abetos)', bro: 'Caducifolios (hayas, robles…)', esc: 'Encinar / alcornocal' };

  const R = 6378137;
  const mercX = (lon) => R * lon * Math.PI / 180;
  const mercY = (lat) => R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));

  // Devuelve { cls: Uint8Array(N*N), dens: Float32Array(N*N) } o null
  const coverCache = new Map();
  function coverGrid(z, x, y, pad) {
    const key = z + '/' + x + '/' + y;
    if (coverCache.has(key)) return coverCache.get(key);
    const N = 256 + 2 * pad;
    const ox = x * 256 - pad, oy = y * 256 - pad;
    const [nLat, wLon] = unproject(ox, oy, z);
    const [sLat, eLon] = unproject(ox + N, oy + N, z);
    const bbox = [mercX(wLon), mercY(sLat), mercX(eLon), mercY(nLat)].join(',');
    const url = `${COB_WMS}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=${COB_LAYER}&STYLES=&SRS=EPSG:3857` +
      `&BBOX=${bbox}&WIDTH=${N}&HEIGHT=${N}&FORMAT=image/png&TRANSPARENT=true`;
    const p = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = c.height = N;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, N, N).data;
        const cls = new Uint8Array(N * N), dens = new Float32Array(N * N);
        let any = false;
        for (let i = 0; i < N * N; i++) {
          if (d[i * 4 + 3] < 128) continue;
          const hit = COB_COLORS[d[i * 4] + ',' + d[i * 4 + 1] + ',' + d[i * 4 + 2]];
          if (hit) { cls[i] = CLS_IDX[hit[0]]; dens[i] = hit[1]; any = true; }
        }
        resolve(any ? { cls, dens } : null);
      };
      img.onerror = () => { coverCache.delete(key); resolve(null); };
      img.src = url;
    });
    coverCache.set(key, p);
    if (coverCache.size > 300) coverCache.delete(coverCache.keys().next().value);
    return p;
  }

  // Tipo de cubierta en un punto (texto oficial del ICGC)
  async function coverAt(lat, lon) {
    const d = 0.0005;
    const bbox = [mercX(lon - d), mercY(lat - d), mercX(lon + d), mercY(lat + d)].join(',');
    const url = `${COB_WMS}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetFeatureInfo&LAYERS=${COB_LAYER}&QUERY_LAYERS=${COB_LAYER}` +
      `&STYLES=&SRS=EPSG:3857&BBOX=${bbox}&WIDTH=11&HEIGHT=11&X=5&Y=5&INFO_FORMAT=text/plain`;
    try {
      const t = await (await fetch(url)).text();
      const m = t.match(/class = '(.+?)'\s*red = '(\d+)'\s*green = '(\d+)'\s*blue = '(\d+)'/);
      if (!m) return null;
      const name = m[1].replace(/^[\d.]+\s*\(\d+\)\s*/, '');
      const hit = COB_COLORS[m[2] + ',' + m[3] + ',' + m[4]];
      return { name, cls: hit ? hit[0] : null, dens: hit ? hit[1] : 0 };
    } catch (e) { return null; }
  }


  // Color de la capa de calor (amarillo -> naranja -> rojo -> granate)
  const STOPS = [
    [0.0, [255, 230, 80, 0]],
    [0.4, [255, 230, 80, 0]],
    [0.55, [255, 215, 60, 110]],
    [0.7, [255, 145, 35, 170]],
    [0.85, [224, 45, 40, 210]],
    [1.0, [128, 10, 60, 235]]
  ];
  function heatColor(v) {
    for (let i = 1; i < STOPS.length; i++) {
      if (v <= STOPS[i][0]) {
        const [a, ca] = STOPS[i - 1], [b, cb] = STOPS[i];
        const t = (v - a) / (b - a);
        return [lerp(ca[0], cb[0], t), lerp(ca[1], cb[1], t), lerp(ca[2], cb[2], t), lerp(ca[3], cb[3], t)];
      }
    }
    return STOPS[STOPS.length - 1][1];
  }

  // ---------------------------------------------------------------
  // 6. Mapa y capas
  // ---------------------------------------------------------------
  const start = store.get('bolets_view', { c: ZONES[0].c, z: 13 });
  const map = L.map('map', { zoomControl: false, preferCanvas: true }).setView(start.c, start.z);
  L.control.zoom({ position: 'topright' }).addTo(map);
  L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);

  const icgcAttr = '© <a href="https://www.icgc.cat">ICGC</a>, © OpenStreetMap';
  const bases = {
    'Topográfico (ICGC)': L.tileLayer('https://geoserveis.icgc.cat/servei/catalunya/mapa-base/wmts/topografic/MON3857NW/{z}/{x}/{y}.png', { maxZoom: 19, attribution: icgcAttr }),
    'Ortofoto (ICGC)': L.tileLayer('https://geoserveis.icgc.cat/servei/catalunya/mapa-base/wmts/orto/MON3857NW/{z}/{x}/{y}.png', { maxZoom: 19, attribution: icgcAttr }),
    'OpenTopoMap': L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 17, attribution: '© OpenStreetMap, SRTM | © OpenTopoMap (CC-BY-SA)' })
  };
  bases['Topográfico (ICGC)'].addTo(map);
  L.control.layers(bases, null, { position: 'topright' }).addTo(map);

  // Capa de probabilidad
  const PAD = 4;
  const HeatLayer = L.GridLayer.extend({
    createTile(coords, done) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = 256;
      renderHeat(tile, coords).then(() => done(null, tile)).catch((e) => { console.warn(e); done(null, tile); });
      return tile;
    }
  });
  async function renderHeat(tile, { x, y, z }) {
    if (z < 11) return;
    const [fr, dem] = await Promise.all([coverGrid(z, x, y, PAD), elevationGrid(z, x, y, PAD)]);
    if (!fr) return;
    const { grid, N } = dem;
    const [lat] = unproject(x * 256 + 128, y * 256 + 128, z);
    const mpp = metersPerPixel(lat, z);
    const k = clamp(Math.round(20 / mpp), 1, PAD); // ~20 m de separación para la pendiente
    const ctx = tile.getContext('2d');
    const img = ctx.createImageData(256, 256);
    const o = img.data;
    const sp = current;
    for (let j = 0; j < 256; j++) {
      for (let i = 0; i < 256; i++) {
        const gi = (j + PAD) * N + (i + PAD);
        const cls = IDX_CLS[fr.cls[gi]];
        if (!cls) continue;
        const h = grid[gi];
        if (isNaN(h)) continue;
        const t = terrainAt(grid, N, i + PAD, j + PAD, k, mpp);
        const s = score(sp, cls, h, t.slope, t.northness, fr.dens[gi]);
        if (s < 0.4) continue;
        const c = heatColor(s);
        const p = (j * 256 + i) * 4;
        o[p] = c[0]; o[p + 1] = c[1]; o[p + 2] = c[2]; o[p + 3] = c[3];
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const heatLayer = new HeatLayer({ minZoom: 11, maxZoom: 19, zIndex: 400, updateWhenIdle: true, keepBuffer: 1 });
  heatLayer.addTo(map);

  // Capa de obagas / solanas
  const AspectLayer = L.GridLayer.extend({
    createTile(coords, done) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = 256;
      renderAspect(tile, coords).then(() => done(null, tile)).catch(() => done(null, tile));
      return tile;
    }
  });
  async function renderAspect(tile, { x, y, z }) {
    if (z < 11) return;
    const { grid, N } = await elevationGrid(z, x, y, PAD);
    const [lat] = unproject(x * 256 + 128, y * 256 + 128, z);
    const mpp = metersPerPixel(lat, z);
    const k = clamp(Math.round(20 / mpp), 1, PAD);
    const ctx = tile.getContext('2d');
    const img = ctx.createImageData(256, 256);
    const o = img.data;
    for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
      const t = terrainAt(grid, N, i + PAD, j + PAD, k, mpp);
      if (t.slope < 4) continue;
      const a = clamp(t.slope / 30, 0.15, 1);
      const p = (j * 256 + i) * 4;
      const n = t.northness * 2 - 1; // -1 solana .. 1 obaga
      if (n > 0.15) { o[p] = 40; o[p + 1] = 90; o[p + 2] = 200; o[p + 3] = 150 * a * n; }
      else if (n < -0.15) { o[p] = 240; o[p + 1] = 150; o[p + 2] = 40; o[p + 3] = 120 * a * -n; }
    }
    ctx.putImageData(img, 0, 0);
  }
  const aspectLayer = new AspectLayer({ minZoom: 11, maxZoom: 19, zIndex: 350, updateWhenIdle: true });

  // Mapa de bosques del ICGC (visual)
  const forestOutline = L.tileLayer.wms(COB_WMS, {
    layers: COB_LAYER, format: 'image/png', transparent: true, opacity: 0.45, zIndex: 300,
    attribution: 'Cobertes del sòl © ICGC'
  });

  $('lyrHeat').addEventListener('change', (e) => e.target.checked ? heatLayer.addTo(map) : map.removeLayer(heatLayer));
  $('lyrAspect').addEventListener('change', (e) => e.target.checked ? aspectLayer.addTo(map) : map.removeLayer(aspectLayer));
  $('lyrForest').addEventListener('change', (e) => {
    if (e.target.checked) forestOutline.addTo(map); else map.removeLayer(forestOutline);
  });

  // Zonas: botones en portada y panel, y etiquetas en el mapa a poco zoom
  function goZone(z) {
    $('intro').classList.add('hidden');
    store.set('bolets_intro_v2', true);
    map.invalidateSize();
    map.setView(z.c, 13);
    status('Zona: ' + z.nombre + '. Lo más oscuro es lo mejor.', 3000);
  }
  function zoneButtons(box, withNote) {
    box.innerHTML = '';
    for (const z of ZONES) {
      const b = document.createElement('button');
      b.className = withNote ? 'zone' : 'chip';
      b.innerHTML = withNote ? `<b>${z.nombre}</b><small>${z.nota}</small>` : z.nombre;
      b.onclick = () => goZone(z);
      box.appendChild(b);
    }
  }
  zoneButtons($('introZones'), true);
  zoneButtons($('panelZones'), false);
  const zoneLabels = L.layerGroup();
  for (const z of ZONES) {
    L.marker(z.c, { icon: L.divIcon({ className: 'zone-pin', html: `<span>${z.nombre}</span>`, iconSize: null }) })
      .on('click', () => goZone(z)).addTo(zoneLabels);
  }
  function updateZoneLabels() {
    if (map.getZoom() < 11) zoneLabels.addTo(map); else map.removeLayer(zoneLabels);
  }
  map.on('zoomend', updateZoneLabels);
  updateZoneLabels();

  // ---------------------------------------------------------------
  // 7. Selector de setas
  // ---------------------------------------------------------------
  function inSeason(sp, m) { return sp.meses.includes(m); }
  function renderSpecies() {
    const box = $('species');
    box.innerHTML = '';
    for (const sp of SPECIES) {
      const b = document.createElement('button');
      b.className = 'chip' + (sp === current ? ' active' : '');
      b.textContent = sp.nombre;
      b.onclick = () => { current = sp; store.set('bolets_species', sp.id); renderSpecies(); heatLayer.redraw(); };
      box.appendChild(b);
    }
    const m = new Date().getMonth() + 1;
    const on = inSeason(current, m);
    $('speciesInfo').innerHTML =
      `<b>${current.nombre}</b> (en catalán, ${current.alias}) · <i>${current.latin}</i><br>` +
      `${current.nota}<br>` +
      `Altitud ideal ${current.alt[1]}–${current.alt[2]} m · Temporada: ${current.meses.map((x) => MESES[x - 1]).join(', ')} ` +
      `<span class="season ${on ? 'on' : 'off'}">${on ? 'En temporada' : 'Fuera de temporada'}</span>`;
  }
  const saved = store.get('bolets_species', null);
  current = SPECIES.find((s) => s.id === saved) || SPECIES[0];
  renderSpecies();

  // ---------------------------------------------------------------
  // 8. Lluvia y temperatura reciente (Open-Meteo)
  // ---------------------------------------------------------------
  const wxCache = new Map();
  let wxTimer = null;
  function updateWeatherSoon() {
    clearTimeout(wxTimer);
    wxTimer = setTimeout(updateWeather, 700);
  }
  async function updateWeather() {
    if (map.getZoom() < 10) return;
    const c = map.getCenter();
    const la = Math.round(c.lat * 10) / 10, lo = Math.round(c.lng * 10) / 10;
    const key = la + ',' + lo;
    let data = wxCache.get(key);
    if (!data) {
      try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${la}&longitude=${lo}` +
          `&daily=precipitation_sum,temperature_2m_max,temperature_2m_min&past_days=21&forecast_days=4&timezone=Europe%2FMadrid`;
        const r = await fetch(url);
        data = await r.json();
        wxCache.set(key, data);
      } catch (e) {
        $('weather').innerHTML = '<p class="muted">No se ha podido consultar el tiempo.</p>';
        return;
      }
    }
    renderWeather(data);
  }
  function renderWeather(d) {
    const days = d.daily.time;
    const rain = d.daily.precipitation_sum.map((v) => v || 0);
    const tmax = d.daily.temperature_2m_max, tmin = d.daily.temperature_2m_min;
    const today = new Date().toISOString().slice(0, 10);
    let ti = days.indexOf(today);
    if (ti < 0) ti = days.length - 5;
    const sum = (a, b) => rain.slice(Math.max(0, a), b).reduce((s, v) => s + v, 0);
    const r7 = sum(ti - 7, ti), r15 = sum(ti - 15, ti), r21 = sum(ti - 21, ti);
    const avg = (arr) => { const v = arr.filter((x) => x != null); return v.reduce((s, x) => s + x, 0) / (v.length || 1); };
    const tmin7 = avg(tmin.slice(ti - 7, ti)), tmax7 = avg(tmax.slice(ti - 7, ti));
    let lastBig = -1;
    for (let i = ti - 1; i >= 0; i--) if (rain[i] >= 10) { lastBig = ti - i; break; }
    const rFuture = sum(ti, ti + 4);

    let verdict, color;
    if (r15 >= 35 && tmin7 > 1 && tmax7 < 27) { verdict = 'Buen momento: el bosque está húmedo'; color = 'var(--g)'; }
    else if (r15 >= 15 && tmin7 > -1) { verdict = 'Algo de humedad: mira en obagas y fondos de valle'; color = 'var(--y)'; }
    else if (tmin7 <= -1) { verdict = 'Hace demasiado frío: las heladas frenan las setas'; color = 'var(--b)'; }
    else { verdict = 'Seco: ahora mismo es difícil encontrar'; color = 'var(--p)'; }
    if (tmax7 >= 27 && r15 >= 15) { verdict = 'Hay agua pero hace calor: mejor en zonas altas'; color = 'var(--o)'; }

    const max = Math.max(5, ...rain.slice(ti - 21, ti + 4));
    const bars = rain.slice(Math.max(0, ti - 21), ti + 4).map((v, idx) => {
      const fut = Math.max(0, ti - 21) + idx >= ti;
      return `<div class="${fut ? 'future' : ''}" style="height:${Math.max(2, v / max * 100)}%" title="${v.toFixed(1)} mm"></div>`;
    }).join('');

    $('weather').innerHTML =
      `<div class="verdict" style="background:${color}">${verdict}</div><div>` +
      `Lluvia: <b>${r7.toFixed(0)} mm</b> en 7 días · <b>${r15.toFixed(0)} mm</b> en 15 · ${r21.toFixed(0)} mm en 21<br>` +
      `Temperaturas última semana: ${tmin7.toFixed(0)}° / ${tmax7.toFixed(0)}°` +
      (lastBig > 0 ? `<br>Última lluvia fuerte (≥10 mm): hace <b>${lastBig} día${lastBig > 1 ? 's' : ''}</b>` +
        (lastBig >= 5 && lastBig <= 15 ? ' → ¡ventana ideal!' : lastBig < 5 ? ' → espera unos días' : '') : '') +
      (rFuture >= 5 ? `<br>Previsión próximos días: ${rFuture.toFixed(0)} mm` : '') + '</div>' +
      `<div class="bars">${bars}</div><div class="axis"><span>hace 21 días</span><span>hoy</span><span>+3</span></div>` +
      `<p class="muted">Las setas suelen salir entre 7 y 15 días después de una buena lluvia.</p>`;
  }

  // ---------------------------------------------------------------
  // 9. Tocar el mapa: detalle de un punto
  // ---------------------------------------------------------------
  const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];

  async function pointInfo(lat, lon) {
    const z = 15;
    const [gx, gy] = project(lat, lon, z);
    const x = Math.floor(gx / 256), y = Math.floor(gy / 256);
    const { grid, N } = await elevationGrid(z, x, y, PAD);
    const i = Math.floor(gx - x * 256) + PAD, j = Math.floor(gy - y * 256) + PAD;
    const mpp = metersPerPixel(lat, z);
    const k = clamp(Math.round(20 / mpp), 1, PAD);
    const t = terrainAt(grid, N, i, j, k, mpp);
    return { h: grid[j * N + i], ...t };
  }

  map.on('click', async (e) => {
    const { lat, lng } = e.latlng;
    const pop = L.popup({ maxWidth: 280 }).setLatLng(e.latlng).setContent('<div class="pop">Calculando…</div>').openOn(map);
    let info, cov;
    try { [info, cov] = await Promise.all([pointInfo(lat, lng), coverAt(lat, lng)]); }
    catch (err) { pop.setContent('<div class="pop">No hay datos de relieve aquí.</div>'); return; }
    const cls = cov ? cov.cls : null;
    const dens = cov ? cov.dens : 0;
    const dir = DIRS[Math.round(info.aspect / 45) % 8];
    const ori = info.slope < 3 ? 'Llano' : `${dir} ${info.northness > 0.7 ? '(obaga)' : info.northness < 0.3 ? '(solana)' : ''}`;
    const ranking = SPECIES.map((sp) => ({ sp, s: score(sp, cls, info.h, info.slope, info.northness, dens) }))
      .sort((a, b) => b.s - a.s);
    const mine = Math.round(score(current, cls, info.h, info.slope, info.northness, dens) * 100);
    const rows = ranking.map(({ sp, s }) =>
      `<tr><td>${sp.nombre}</td><td style="width:45%"><div class="bar"><div style="width:${Math.round(s * 100)}%"></div></div></td></tr>`).join('');
    const bosque = !cov ? '<i>Sin datos: fuera de Cataluña</i>' : cls ? CLS_TXT[cls] + `<br><span class="muted">${cov.name}</span>` : cov.name;
    pop.setContent(
      `<div class="pop">
        <h3>${current.nombre}: <span class="score">${mine}%</span></h3>
        <table>
          <tr><td>Altitud</td><td>${Math.round(info.h)} m</td></tr>
          <tr><td>Pendiente</td><td>${Math.round(info.slope)}°</td></tr>
          <tr><td>Orientación</td><td>${ori}</td></tr>
          <tr><td>Bosque</td><td>${bosque}</td></tr>
        </table>
        ${cls ? `<div class="muted" style="margin:4px 0 2px">Todas las setas aquí:</div><table>${rows}</table>` : ''}
        <button class="btn pbtn" id="btnSave">Guardar rincón</button>
        <a class="btn pbtn alt" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lng.toFixed(6)}">Cómo llegar →</a>
      </div>`
    );
    setTimeout(() => {
      const b = document.getElementById('btnSave');
      if (b) b.onclick = () => {
        const name = prompt('Nombre del rincón:', `${current.nombre} ${new Date().toLocaleDateString('es-ES')}`);
        if (name === null) return;
        spots.push({ id: Date.now(), name: name || 'Rincón', lat, lon: lng, sp: current.id, date: new Date().toISOString().slice(0, 10) });
        store.set('bolets_spots', spots);
        renderSpots();
        map.closePopup();
      };
    }, 0);
  });

  // ---------------------------------------------------------------
  // 10. Mis rincones
  // ---------------------------------------------------------------
  let spots = store.get('bolets_spots', []);
  const spotLayer = L.layerGroup().addTo(map);
  const spotIcon = L.divIcon({ className: 'spot-icon', html: '🍄', iconSize: [26, 26], iconAnchor: [13, 13] });
  function renderSpots() {
    spotLayer.clearLayers();
    const box = $('spots');
    if (!spots.length) { box.innerHTML = '<p class="muted">Toca el mapa y pulsa «Guardar rincón».</p>'; return; }
    box.innerHTML = '';
    for (const s of spots) {
      L.marker([s.lat, s.lon], { icon: spotIcon }).bindTooltip(s.name).addTo(spotLayer);
      const row = document.createElement('div');
      row.className = 'spot';
      const go = document.createElement('button');
      go.className = 'go';
      go.textContent = s.name;
      go.onclick = () => map.setView([s.lat, s.lon], 15);
      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '✕';
      del.title = 'Borrar';
      del.onclick = () => {
        if (!confirm(`¿Borrar «${s.name}»?`)) return;
        spots = spots.filter((x) => x.id !== s.id);
        store.set('bolets_spots', spots);
        renderSpots();
      };
      row.append(go, del);
      box.appendChild(row);
    }
  }
  renderSpots();

  // ---------------------------------------------------------------
  // 11. Eventos generales
  // ---------------------------------------------------------------
  let moveTimer = null;
  map.on('moveend', () => {
    const c = map.getCenter();
    store.set('bolets_view', { c: [c.lat, c.lng], z: map.getZoom() });
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      checkOutside();
      if (!isOutside && map.getZoom() < 11 && map.getZoom() >= 8) status('Toca una zona o haz zoom para ver dónde hay setas', 2500);
    }, 600);
    updateWeatherSoon();
  });

  $('btnLocate').onclick = () => {
    if (!navigator.geolocation) return status('Tu navegador no permite ubicación', 3000);
    status('Buscando tu ubicación…');
    navigator.geolocation.getCurrentPosition(
      (p) => {
        status(null);
        const ll = [p.coords.latitude, p.coords.longitude];
        map.setView(ll, 14);
        L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#2a7de1', fillOpacity: 1 }).addTo(map);
      },
      () => status('No se ha podido obtener tu ubicación', 3000),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  // ---------------------------------------------------------------
  // 12. Portada, «pide tu zona» y aviso fuera de Cataluña
  // ---------------------------------------------------------------
  // Email donde llegan las peticiones de zona (FormSubmit: la primera vez llega
  // un correo para activarlo). Pon aquí el mismo que en la web Consigue tu algo gratis.
  const ZONE_EMAIL = 'PON_AQUI_TU_EMAIL';

  const openIntro = () => $('intro').classList.remove('hidden');
  const closeIntro = () => { $('intro').classList.add('hidden'); store.set('bolets_intro_v2', true); map.invalidateSize(); };
  $('btnInfo').onclick = openIntro;
  $('logoHome').onclick = (e) => { e.preventDefault(); openIntro(); };
  $('btnStart').onclick = closeIntro;
  $('btnCloseIntro').onclick = closeIntro;
  if (!store.get('bolets_intro_v2', false)) openIntro();

  // Cataluña aproximada (lat sur, lon oeste, lat norte, lon este)
  const CAT = [40.5, 0.15, 42.9, 3.35];
  let isOutside = false;
  function checkOutside() {
    const c = map.getCenter();
    isOutside = map.getZoom() >= 8 && !(c.lat > CAT[0] && c.lat < CAT[2] && c.lng > CAT[1] && c.lng < CAT[3]);
    $('outside').classList.toggle('hidden', !isOutside);
  }

  // Intenta poner nombre a la zona del mapa (pueblo, comarca…)
  async function placeName(lat, lon) {
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=es&lat=${lat}&lon=${lon}`);
      const d = await r.json();
      const a = d.address || {};
      return [a.village || a.town || a.city || a.municipality, a.county || a.state_district, a.state].filter(Boolean).join(', ');
    } catch (e) { return ''; }
  }

  async function openZone(fromMap) {
    $('intro').classList.add('hidden');
    $('zoneModal').classList.remove('hidden');
    $('zoneMsg').textContent = ''; $('zoneMsg').className = 'msg';
    const c = map.getCenter();
    $('zoneCoords').value = `${c.lat.toFixed(4)}, ${c.lng.toFixed(4)} (zoom ${map.getZoom()})`;
    if (fromMap && !$('zoneInput').value) {
      $('zoneInput').placeholder = 'Buscando el nombre de la zona…';
      const n = await placeName(c.lat, c.lng);
      if (n && !$('zoneInput').value) $('zoneInput').value = n;
      $('zoneInput').placeholder = 'Ej.: Sierra de Gredos, Ávila';
    }
    $('zoneInput').focus();
  }
  const closeZone = () => $('zoneModal').classList.add('hidden');
  $('btnZone').onclick = () => openZone(isOutside);
  $('btnIntroZone').onclick = () => openZone(false);
  $('btnOutsideAsk').onclick = () => openZone(true);
  $('btnCloseZone').onclick = closeZone;
  $('zoneModal').addEventListener('click', (e) => { if (e.target === $('zoneModal')) closeZone(); });

  $('zoneForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, msg = $('zoneMsg');
    const d = Object.fromEntries(new FormData(f).entries());
    if (d._honey) return;
    if (!d.zona.trim()) { msg.className = 'msg err'; msg.textContent = 'Dime qué zona quieres.'; return; }
    if (!/^\S+@\S+\.\S+$/.test(d.email)) { msg.className = 'msg err'; msg.textContent = 'Pon un email válido para poder avisarte.'; return; }
    if (ZONE_EMAIL.startsWith('PON_AQUI')) { msg.className = 'msg err'; msg.textContent = 'El formulario aún no está activado. Pídelo en los comentarios del canal.'; return; }
    msg.className = 'msg'; msg.textContent = 'Enviando…';
    try {
      const r = await fetch('https://formsubmit.co/ajax/' + ZONE_EMAIL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ _subject: 'Buscador de setas: piden la zona ' + d.zona, _template: 'table', ...d })
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      msg.className = 'msg ok'; msg.textContent = '¡Recibido! Te aviso por email cuando la zona esté en el mapa.';
      f.reset();
    } catch (err) {
      msg.className = 'msg err'; msg.textContent = 'No se ha podido enviar. Prueba otra vez en un rato.';
    }
  });
  checkOutside();

  $('panelHandle').onclick = () => $('panel').classList.toggle('collapsed');

  // Arranque
  updateWeather();
  if (map.getZoom() < 11) status('Toca una zona o haz zoom para ver dónde hay setas', 4000);

  // Exponer para pruebas
  window.__bolets = { score, terrainAt, coverGrid, coverAt, pointInfo, SPECIES, map, heatLayer };
})();
