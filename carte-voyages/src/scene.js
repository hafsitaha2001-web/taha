// Scène : un globe en perspective, dessiné en vectoriel (net à tous les zooms).
import { geoProjection, geoPath, geoGraticule10, geoInterpolate, geoDistance, geoCentroid, geoBounds, geoRotation } from "d3-geo";
import { geoSatelliteRaw } from "d3-geo-projection";
import { feature, merge, mesh } from "topojson-client";

const W = 1080, H = 1920, FPS = 30, R_TERRE = 6371, RAD = Math.PI / 180;
export const C = {
  espace0: "#0B1038", espace1: "#1B2A8F", mer0: "#4C6BFF", mer1: "#1E2FB8", haut: "#8FA6FF",
  terre: "#F6EAD2", bord: "#D9C39A", visite: "#F0532D", route: "#FFD23F", texte: "#FFF8EA", encre: "#131A4F",
};
const MOIS = {
  ar: ["يناير","فبراير","مارس","أبريل","ماي","يونيو","يوليوز","غشت","شتنبر","أكتوبر","نونبر","دجنبر"],
  fr: ["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"],
};
const mots = (l, n, type) => l === "fr"
  ? { ville: n > 1 ? "villes" : "ville", pays: "pays", km: "km" }[type]
  : { ville: n >= 2 && n <= 10 ? "مدن" : "مدينة", pays: n >= 2 && n <= 10 ? "دول" : "دولة", km: "كم" }[type];

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const prog = (t, a, b) => clamp((t - a) / (b - a));
const inOut = (t) => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const outExpo = (t) => t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
const outBack = (t, s = 1.9) => t <= 0 ? 0 : t >= 1 ? 1 : 1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2);
const nombre = (n) => Math.round(n).toLocaleString("en-US");

export function creerScene(canvas, data, monde50, monde10) {
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d", { alpha: false });
  const calque = new OffscreenCanvas(W, H), g = calque.getContext("2d", { alpha: false });
  const L = data.langue || "ar", ar = L === "ar", F = "Alexandria";

  // --- Géographie -------------------------------------------------------
  // Le fond de carte sépare « 504 » et « 732 » ; ici ils forment un seul pays (convention des cartes marocaines).
  const preparer = (m) => {
    const geos = m.objects.countries.geometries, liste = [];
    const maroc = geos.filter((x) => x.id === "504" || x.id === "732");
    for (const x of geos) if (!maroc.includes(x)) liste.push({ id: x.id, f: feature(m, x) });
    liste.push({ id: "504", f: { type: "Feature", properties: {}, geometry: merge(m, maroc) } });
    for (const p of liste) {
      p.c = geoCentroid(p.f);
      p.r = 0;
      const pts = p.f.geometry.type === "Polygon" ? [p.f.geometry.coordinates] : p.f.geometry.coordinates;
      for (const poly of pts) for (let i = 0; i < poly[0].length; i += 5) p.r = Math.max(p.r, geoDistance(p.c, poly[0][i]));
    }
    return liste;
  };
  const pays50 = preparer(monde50), pays10 = preparer(monde10), grille = geoGraticule10();

  // --- Chronologie ------------------------------------------------------
  const V = data.villes, pt = (k) => [V[k].lon, V[k].lat];
  const INTRO = 2.5, PAUSE = .42, RECAP = 6;
  let t0 = INTRO, de = data.depart, total = 0;
  const etapes = data.trajets.map((x) => {
    const d = geoDistance(pt(de), pt(x.vers)), km = Math.round(x.km ?? d * R_TERRE);
    const duree = 1.0 + 1.15 * Math.sqrt(clamp(km / 7000));
    const e = { de, vers: x.vers, par: x.par || "avion", mois: x.mois, km, d, t0, t1: t0 + duree, avant: total,
      inter: geoInterpolate(pt(de), pt(x.vers)) };
    total += km; t0 = e.t1 + PAUSE; de = x.vers;
    return e;
  });
  const FIN = t0 + .1, DUREE = FIN + RECAP;
  const visites = new Map([[V[data.depart].pays, 1.6]]);
  const villesVues = new Map([[data.depart, 1.6]]);
  for (const e of etapes) {
    if (!visites.has(V[e.vers].pays)) visites.set(V[e.vers].pays, e.t1 - .08);
    if (!villesVues.has(e.vers)) villesVues.set(e.vers, e.t1 - .08);
  }
  const nVilles = villesVues.size - 1, nPays = [...visites.keys()].filter((p) => p !== V[data.depart].pays).length;

  // --- Caméra : on calcule tout le trajet, puis on le lisse ---------------
  const vec = ([lo, la]) => [Math.cos(la * RAD) * Math.cos(lo * RAD), Math.cos(la * RAD) * Math.sin(lo * RAD), Math.sin(la * RAD)];
  const inv = ([x, y, z]) => [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD];
  const TOUT = 2.05; // largeur de vue (radians) où le globe entier est visible
  const moy = [0, 0, 0];
  for (const k of villesVues.keys()) vec(pt(k)).forEach((v, i) => (moy[i] += v));
  const centre = inv(moy);
  const etendue = Math.max(...[...villesVues.keys()].map((k) => geoDistance(centre, pt(k))));
  const largeurRecap = clamp(etendue * 2.9, .35, TOUT);
  const largeurVol = (e) => clamp(e.d * 1.75, .16, 1.95);
  const largeurVille = (i) => {
    const a = etapes[i - 1], b = etapes[i];
    return clamp(Math.min(a ? largeurVol(a) : 9, b ? largeurVol(b) : 9) * .75, .13, .5);
  };
  const HZ = 60, N = Math.ceil(DUREE * HZ) + 1;
  const cam = Array.from({ length: N }, (_, i) => {
    const t = i / HZ;
    let p, w;
    if (t < INTRO) {
      const u = inOut(prog(t, .75, INTRO)), dep = pt(data.depart);
      p = [dep[0] + (75 - 26 * t) * (1 - u), lerp(14, dep[1], u)];
      w = Math.exp(lerp(Math.log(TOUT), Math.log(largeurVille(0)), u));
    } else if (t >= FIN) {
      const u = inOut(prog(t, FIN, FIN + 1.7)), der = pt(etapes.at(-1).vers);
      p = geoInterpolate(der, centre)(u); p = [p[0] + 5 * (t - FIN - .8) * u, p[1]];
      w = Math.exp(lerp(Math.log(largeurVille(etapes.length)), Math.log(largeurRecap), u));
    } else {
      const j = etapes.findIndex((e) => t < e.t1 + PAUSE), k = j < 0 ? etapes.length - 1 : j, e = etapes[k];
      const u = inOut(prog(t, e.t0, e.t1));
      p = e.inter(clamp(u + .06 * Math.sin(Math.PI * u)));
      const bas = lerp(Math.log(largeurVille(k)), Math.log(largeurVille(k + 1)), u);
      w = Math.exp(Math.max(bas, lerp(bas, Math.log(largeurVol(e)), Math.sin(Math.PI * u))));
    }
    return [...vec(p), Math.log(w)];
  });
  const noyau = []; for (let i = -14; i <= 14; i++) noyau.push(Math.exp(-(i * i) / (2 * 5.5 * 5.5)));
  const lisse = cam.map((_, i) => {
    const s = [0, 0, 0, 0]; let q = 0;
    noyau.forEach((n, j) => { const c = cam[clamp(i + j - 14, 0, N - 1)]; q += n; for (let a = 0; a < 4; a++) s[a] += c[a] * n; });
    return s.map((x) => x / q);
  });
  const camera = (t) => {
    const x = clamp(t * HZ, 0, N - 1.001), i = Math.floor(x), f = x - i, a = lisse[i], b = lisse[i + 1];
    const m = a.map((v, k) => lerp(v, b[k], f)), w = Math.exp(m[3]);
    const z = clamp((Math.log(w) - Math.log(.2)) / (Math.log(TOUT) - Math.log(.2)));
    const P = lerp(1.45, 4, z), tilt = lerp(34, 0, Math.pow(z, 1.5));
    const recap = inOut(prog(t, FIN, FIN + 1.7));
    return { c: inv(m), w, P, tilt, z, cy: lerp(lerp(lerp(900, 840, z), 1080, 1 - inOut(prog(t, .75, 2.3))), 735, recap), roll: 2.2 * Math.sin(t * .55) * (1 - recap) };
  };

  // --- Projection ---------------------------------------------------------
  const projeter = (c) => {
    const om = c.tilt * RAD, k = W / c.w, horizon = Math.acos(1 / c.P) / RAD;
    const proj = geoProjection(geoSatelliteRaw(c.P, om)).scale(k).translate([W / 2, c.cy]).rotate([-c.c[0], -c.c[1], c.roll])
      .clipAngle(horizon - .4).precision(.35).center([0, 0]);
    const rot = geoRotation([-c.c[0], -c.c[1], c.roll]), so = Math.sin(om), co = Math.cos(om);
    // point en altitude (h en rayons terrestres), même perspective que le sol
    const air = (p, h = 0) => {
      const [l, f] = rot(p).map((v) => v * RAD), r = 1 + h, prof = r * Math.cos(f) * Math.cos(l);
      const q = (c.P - 1) / (c.P - prof), x = q * r * Math.cos(f) * Math.sin(l), y = q * r * Math.sin(f);
      const A = y * so / (c.P - 1) + co;
      return { x: W / 2 + k * x * co / A, y: c.cy - k * y / A, vu: prof > 1 / c.P || Math.hypot(x, y) > Math.sqrt((c.P - 1) / (c.P + 1)) };
    };
    return { proj, air, k, horizon: horizon * RAD };
  };

  const altitude = (e, u) => e.par === "avion" ? Math.sin(Math.PI * u) * clamp(e.d * .2, .008, .16) : 0;
  const arc = (G, pr, e, a, b, trait) => {
    const n = Math.max(12, Math.ceil(70 * Math.min(1, e.d + .2)));
    G.beginPath(); let leve = true;
    for (let i = 0; i <= n; i++) {
      const u = lerp(a, b, i / n), q = pr.air(e.inter(u), trait === "ombre" ? 0 : altitude(e, u));
      if (!q.vu) { leve = true; continue; }
      leve ? G.moveTo(q.x, q.y) : G.lineTo(q.x, q.y); leve = false;
    }
    G.stroke();
  };

  const etoiles = Array.from({ length: 150 }, (_, i) => {
    const h = (n) => { const s = Math.sin((i + 1) * n) * 43758.5453; return s - Math.floor(s); };
    return [h(12.9898) * W, h(78.233) * H, .6 + h(37.719) * 1.9, .25 + h(9.151) * .6];
  });

  // --- Véhicules (vus du dessus, nez vers la droite) ----------------------
  const AVION = new Path2D("M52 0C52 -4 44 -7 34 -7L14 -7L-10 -46L-20 -46L-8 -7L-30 -6L-41 -19L-48 -19L-42 0L-48 19L-41 19L-30 6L-8 7L-20 46L-10 46L14 7L34 7C44 7 52 4 52 0Z");
  const vehicule = (G, q, ang, type, s) => {
    G.save(); G.translate(q.x, q.y); G.rotate(ang); G.scale(s, s);
    if (type === "avion") { G.fillStyle = "#FFFFFF"; G.strokeStyle = C.encre; G.lineWidth = 5; G.lineJoin = "round"; G.stroke(AVION); G.fill(AVION); }
    else {
      const l = type === "train" ? 3 : 1;
      for (let i = 0; i < l; i++) {
        const x = l === 1 ? -34 : 14 - i * 50, long = l === 1 ? 68 : 44;
        G.fillStyle = C.encre; G.beginPath(); G.roundRect(x - 4, -21, long + 8, 42, 14); G.fill();
        G.fillStyle = "#FFF"; G.beginPath(); G.roundRect(x, -17, long, 34, 11); G.fill();
        G.fillStyle = C.mer1; G.beginPath(); G.roundRect(l === 1 ? 2 : x + 8, -12, l === 1 ? 13 : long - 16, 24, 5); G.fill();
        if (l === 1) { G.beginPath(); G.roundRect(-25, -12, 9, 24, 4); G.fill(); }
      }
    }
    G.restore();
  };

  // --- Carte (rendue plusieurs fois par image pour le flou de mouvement) --
  function carte(G, t) {
    const c = camera(t), pr = projeter(c), path = geoPath(pr.proj, G);
    const fond = G.createLinearGradient(0, 0, 0, H);
    fond.addColorStop(0, C.espace0); fond.addColorStop(.62, C.espace1); fond.addColorStop(1, C.espace0);
    G.fillStyle = fond; G.fillRect(0, 0, W, H);
    G.fillStyle = "#fff";
    for (const [x, y, r, o] of etoiles) { G.globalAlpha = o; G.beginPath(); G.arc(x, y, r, 0, 7); G.fill(); }
    G.globalAlpha = 1;

    // atmosphère + océan
    if (c.w > .5) {
      const bord = new Path2D(); geoPath(pr.proj, bord)({ type: "Sphere" }); G.lineJoin = "round";
      for (let i = 9; i > 0; i--) { G.strokeStyle = `rgba(127,155,255,${.035 + .012 * (9 - i)})`; G.lineWidth = i * i * 2.6; G.stroke(bord); }
    }
    const rg = lerp(1500, pr.k * .8, c.z), oc = G.createRadialGradient(W * .4, c.cy - rg * .35, 0, W / 2, c.cy, rg * 1.05);
    oc.addColorStop(0, C.mer0); oc.addColorStop(1, C.mer1);
    G.fillStyle = oc; G.beginPath(); path({ type: "Sphere" }); G.fill();
    G.strokeStyle = "rgba(255,255,255,.10)"; G.lineWidth = 1.5; G.beginPath(); path(grille); G.stroke();

    // pays visibles seulement
    const src = c.w < .32 ? pays10 : pays50, portee = Math.min(pr.horizon, c.w * 1.9 + .25);
    const vus = src.filter((p) => geoDistance(p.c, c.c) - p.r < portee);
    const terre = new Path2D(), pt2 = geoPath(pr.proj, terre);
    for (const p of vus) pt2(p.f);
    G.lineJoin = "round";
    for (const [l, o] of [[34, .10], [20, .13], [9, .22]]) { G.strokeStyle = `rgba(170,195,255,${o})`; G.lineWidth = l; G.stroke(terre); }
    G.save(); G.translate(0, 9); G.fillStyle = "rgba(10,16,70,.45)"; G.fill(terre); G.restore();
    G.fillStyle = C.terre; G.fill(terre);
    for (const p of vus) {
      const tv = visites.get(p.id); if (tv === undefined || t < tv) continue;
      const u = outExpo(prog(t, tv, tv + .7));
      const f = new Path2D(); geoPath(pr.proj, f)(p.f);
      G.globalAlpha = u; G.fillStyle = C.visite; G.fill(f); G.globalAlpha = 1;
    }
    G.strokeStyle = C.bord; G.lineWidth = 2; G.stroke(terre);

    // routes déjà faites, puis la route en cours
    G.lineCap = "round";
    const recap = prog(t, FIN, FIN + 1.2);
    for (const e of etapes) {
      if (t < e.t0) break;
      const u = inOut(prog(t, e.t0, e.t1)), actif = t < e.t1 + PAUSE * .6;
      const o = actif ? 1 : lerp(.55, .95, recap);
      if (actif && e.par === "avion") { G.strokeStyle = "rgba(10,16,70,.28)"; G.lineWidth = 9; arc(G, pr, e, 0, u, "ombre"); }
      G.globalAlpha = o;
      G.strokeStyle = C.encre; G.lineWidth = actif ? 13 : lerp(8, 7, recap); arc(G, pr, e, 0, u);
      G.strokeStyle = C.route; G.lineWidth = actif ? 7.5 : lerp(4, 4, recap); arc(G, pr, e, 0, u);
      G.globalAlpha = 1;
    }
    // villes
    for (const [k, tv] of villesVues) {
      if (t < tv) continue;
      const q = pr.air(pt(k)); if (!q.vu) continue;
      const s = outBack(prog(t, tv, tv + .4));
      const onde = prog(t, tv, tv + .9);
      if (onde < 1) { G.strokeStyle = `rgba(255,255,255,${.9 * (1 - onde)})`; G.lineWidth = 7 * (1 - onde) + 1; G.beginPath(); G.arc(q.x, q.y, 16 + 120 * outExpo(onde), 0, 7); G.stroke(); }
      const r = lerp(15, 10, recap) * s;
      G.fillStyle = C.encre; G.beginPath(); G.arc(q.x, q.y, r + 5, 0, 7); G.fill();
      G.fillStyle = "#fff"; G.beginPath(); G.arc(q.x, q.y, r, 0, 7); G.fill();
    }
    // véhicule
    const e = etapes.find((x) => t >= x.t0 - .15 && t < x.t1 + .12);
    if (e) {
      const u = inOut(prog(t, e.t0, e.t1)), h = altitude(e, u), a = pr.air(e.inter(clamp(u - .004)), altitude(e, clamp(u - .004)));
      const b = pr.air(e.inter(clamp(u + .004)), altitude(e, clamp(u + .004))), q = pr.air(e.inter(u), h);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const s = outBack(prog(t, e.t0 - .15, e.t0 + .15)) * (1 - prog(t, e.t1 - .06, e.t1 + .12)) * (e.par === "avion" ? 1.25 + .5 * Math.sin(Math.PI * u) : 1.15);
      if (s > .01) {
        if (e.par === "avion") {
          const o = pr.air(e.inter(u), 0); G.save(); G.translate(o.x + 10, o.y + 26); G.rotate(ang); G.scale(s, s);
          G.fillStyle = "rgba(10,16,70,.32)"; G.fill(AVION); G.restore();
        }
        vehicule(G, q, ang, e.par, s);
      }
    }
    return { c, pr };
  }

  // --- Habillage texte ------------------------------------------------------
  const police = (px, w = 900) => `${w} ${px}px ${F}`;
  const texte = (s, x, y, px, { w = 900, col = C.texte, al = "center", rtl = ar, contour = 0 } = {}) => {
    ctx.font = police(px, w); ctx.textAlign = al; ctx.textBaseline = "alphabetic"; ctx.direction = rtl ? "rtl" : "ltr";
    if (contour) { ctx.strokeStyle = C.encre; ctx.lineWidth = contour; ctx.lineJoin = "round"; ctx.strokeText(s, x, y); }
    ctx.fillStyle = col; ctx.fillText(s, x, y);
  };
  const large = (s, px, w = 900) => { ctx.font = police(px, w); return ctx.measureText(s).width; };
  const autour = (x, y, s, rot, f) => { ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(s, s); f(); ctx.restore(); };
  // nombre + unité centrés ensemble ; l'unité est à gauche en arabe, à droite en français
  const mesure = (n, unite, y, px, col, prefixe = "") => {
    const s = prefixe + n, pu = px * .5, a = large(s, px), b = large(unite, pu, 700), e = px * .18, x0 = -(a + b + e) / 2;
    texte(s, ar ? x0 + b + e : x0, y, px, { al: "left", rtl: false, col, contour: px * .13 });
    texte(unite, ar ? x0 : x0 + a + e, y, pu, { al: "left", rtl: false, w: 700, col, contour: px * .1 });
  };

  function etiquette(q, v, s, alpha, dessous) {
    const nom = v[L] || v.fr, px = 62, l = large(nom, px) + 64;
    const x = clamp(q.x, l / 2 + 40, W - l / 2 - 40);
    ctx.globalAlpha = alpha;
    autour(x, q.y + (dessous ? 108 : -92), s, 0, () => {
      ctx.fillStyle = C.encre; ctx.beginPath(); ctx.roundRect(-l / 2, -58, l, 100, 30); ctx.fill();
      ctx.beginPath(); const px0 = clamp(q.x - x, -l / 2 + 40, l / 2 - 40); const [y0, y1] = dessous ? [-56, -80] : [40, 64]; ctx.moveTo(px0 - 18, y0); ctx.lineTo(px0 + 18, y0); ctx.lineTo(px0, y1); ctx.fill();
      texte(nom, 0, 14, px, { w: 800 });
    });
    ctx.globalAlpha = 1;
  }

  function habillage(t, pr) {
    // dégradés pour la lisibilité
    const bas = ctx.createLinearGradient(0, 1180, 0, H); bas.addColorStop(0, "rgba(11,16,56,0)"); bas.addColorStop(.45, "rgba(11,16,56,.82)"); bas.addColorStop(1, "rgba(11,16,56,.96)");
    ctx.globalAlpha = prog(t, 1.6, 2.4); ctx.fillStyle = bas; ctx.fillRect(0, 1180, W, H - 1180); ctx.globalAlpha = 1;
    const haut = ctx.createLinearGradient(0, 0, 0, 520); haut.addColorStop(0, "rgba(11,16,56,.85)"); haut.addColorStop(1, "rgba(11,16,56,0)");
    ctx.fillStyle = haut; ctx.fillRect(0, 0, W, 520);

    // accroche
    const sortie = inOut(prog(t, 1.75, 2.3));
    if (sortie < 1) data.titre.forEach((ligne, i) => {
      const a = outBack(prog(t, -.25 + i * .16, .25 + i * .16), 1.5);
      autour(W / 2, 400 + i * 185 - sortie * 260, lerp(.55, 1, a), 0, () => {
        ctx.globalAlpha = clamp(a * 1.6) * (1 - sortie);
        texte(ligne, 0, 0, i ? 176 : 150, { col: i ? C.route : C.texte, contour: 26 }); ctx.globalAlpha = 1;
      });
    });

    // étiquettes départ / arrivée
    const finEt = 1 - prog(t, FIN, FIN + .35);
    if (t > 1.9 && finEt > 0) {
      const i = etapes.findIndex((e) => t < e.t1 + PAUSE), k = i < 0 ? etapes.length - 1 : i, e = etapes[k];
      const u = inOut(prog(t, e.t0, e.t1));
      const o = 1 - prog(u, .12, .32), ta = lerp(e.t0, e.t1, .58), a = prog(t, ta, ta + .38);
      const cote = (x) => !!x && V[x.de].lat > V[x.vers].lat + .5 && Math.abs(V[x.de].lon - V[x.vers].lon) < 3 * Math.abs(V[x.de].lat - V[x.vers].lat);
      const qd = pr.air(pt(e.de)), qa = pr.air(pt(e.vers));
      if (o > 0 && qd.vu) etiquette(qd, V[e.de], k ? 1 : outBack(prog(t, 1.9, 2.3)), o, cote(etapes[k - 1]));
      if (a > 0 && qa.vu) etiquette(qa, V[e.vers], lerp(.4, 1, outBack(a)), clamp(a * 2) * finEt, cote(e));
    }

    // mois
    const hud = outExpo(prog(t, 2.2, 2.8)) * (1 - prog(t, FIN, FIN + .3));
    if (hud > 0) {
      const i = etapes.findIndex((e) => t < e.t1 + PAUSE), k = i < 0 ? etapes.length - 1 : i, e = etapes[k];
      if (e.mois) {
        const nouveau = !k || etapes[k - 1].mois !== e.mois, s = nouveau ? outBack(prog(t, e.t0 - .1, e.t0 + .28)) : 1;
        ctx.globalAlpha = hud;
        autour(W / 2, 330, lerp(.7, 1, s), 0, () => {
          const m = `${MOIS[L][e.mois - 1]} ${data.annee}`, l = large(m, 52, 700) + 72;
          ctx.fillStyle = C.route; ctx.beginPath(); ctx.roundRect(-l / 2, -54, l, 84, 42); ctx.fill();
          texte(m, 0, 6, 52, { w: 700, col: C.encre });
        });
        ctx.globalAlpha = 1;
      }
      // compteur total + distance du trajet
      const u = inOut(prog(t, e.t0, e.t1)), km = e.avant + e.km * u;
      const choc = 1 + .09 * Math.sin(Math.PI * prog(t, e.t1 - .05, e.t1 + .22));
      ctx.globalAlpha = hud;
      autour(W / 2, 1490, choc, 0, () => mesure(nombre(km), mots(L, km, "km"), 0, 150, C.texte));
      ctx.globalAlpha = 1;
      const p = prog(t, e.t0 + .1, e.t0 + .42), q = prog(t, e.t1 + .1, e.t1 + PAUSE);
      if (p > 0 && q < 1) {
        ctx.globalAlpha = clamp(p * 2) * (1 - q) * hud;
        autour(W / 2, 1340 + 50 * inOut(q), lerp(.5, 1, outBack(p)), 0, () => mesure(nombre(e.km), mots(L, e.km, "km"), 0, 78, C.route, "+"));
        ctx.globalAlpha = 1;
      }
    }

    // récap final
    if (t > FIN) {
      const r = t - FIN, a = outBack(prog(r, .45, .95), 1.3), c = outExpo(prog(r, .5, 2.1));
      ctx.globalAlpha = clamp(a * 1.5);
      autour(W / 2, 1325, lerp(.6, 1, a), 0, () => mesure(nombre(total * c), mots(L, total, "km"), 0, 176, C.route));
      [[nPays, "pays", -1], [nVilles, "ville", 1]].forEach(([n, type, cote], i) => {
        const b = outBack(prog(r, 1.25 + i * .18, 1.7 + i * .18), 1.6); if (b <= 0) return;
        ctx.globalAlpha = clamp(b * 1.5);
        autour(W / 2 + cote * 225, 1520, lerp(.5, 1, b), 0, () => {
          texte(String(n), 0, 0, 150, { contour: 18, rtl: false }); texte(mots(L, n, type), 0, 82, 62, { w: 700, contour: 12 });
        });
      });
      const tt = outExpo(prog(r, .1, .7));
      ctx.globalAlpha = tt;
      autour(W / 2, 285 - 40 * (1 - tt), 1, 0, () => texte(ar ? `حصيلة ${data.annee}` : `Bilan ${data.annee}`, 0, 0, 84, { w: 800, contour: 14 }));
      ctx.globalAlpha = 1;
    }
  }

  function image(t) {
    const a = camera(t - .008), b = camera(t + .008);
    const vitesse = geoDistance(a.c, b.c) / a.w * W + Math.abs(Math.log(a.w / b.w)) * 500; // px parcourus pendant l'obturation
    const n = clamp(Math.ceil(vitesse / 9), 1, 4);
    let r;
    for (let i = 0; i < n; i++) {
      const dt = n === 1 ? 0 : ((i + .5) / n - .5) / FPS / 2; // obturateur 180°
      carte(g, t + dt);
      ctx.globalAlpha = 1 / (i + 1); ctx.drawImage(calque, 0, 0);
    }
    ctx.globalAlpha = 1; r = projeter(camera(t)); habillage(t, r);
  }
  return { image, DUREE, FPS, FIN, total, nVilles, nPays,
    etapes: etapes.map(({ de, vers, par, km, t0, t1 }) => ({ de, vers, par, km, t0, t1 })) };
}
