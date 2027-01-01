// Détection du corps (33 points) avec MediaPipe, entièrement dans le téléphone
import { PoseLandmarker } from './moteur.mjs';

const WASM = { wasmLoaderPath: new URL('./moteur-wasm.js', import.meta.url).href, wasmBinaryPath: new URL('./moteur-wasm.wasm', import.meta.url).href };
let modele = null;

async function chargerModele(progres) {
  if (modele) return modele;
  const rep = await fetch('./modele-pose.task');
  if (!rep.ok) throw new Error('Le modèle de détection est introuvable (modele-pose.task)');
  const total = Number(rep.headers.get('content-length')) || 9400000;
  const lecteur = rep.body.getReader();
  const morceaux = [];
  let recu = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    morceaux.push(value);
    recu += value.length;
    progres?.(Math.min(1, recu / total));
  }
  const tout = new Uint8Array(recu);
  let o = 0;
  for (const m of morceaux) { tout.set(m, o); o += m.length; }
  return (modele = tout);
}

// Un détecteur neuf par vidéo : il suit la personne d'une image à l'autre
export async function creerDetecteur(progres) {
  const buffer = await chargerModele(progres);
  const d = await PoseLandmarker.createFromOptions(WASM, {
    baseOptions: { modelAssetBuffer: buffer.slice(), delegate: 'CPU' },
    runningMode: 'VIDEO', numPoses: 1,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5
  });
  let dernier = -1;
  return {
    // Renvoie { p: Float32Array(33 * 3) x, y, visibilité ; a: angles } ou null
    lire(image, ms) {
      const t = Math.max(dernier + 1, Math.round(ms));
      dernier = t;
      const r = d.detectForVideo(image, t);
      const pts = r.landmarks?.[0];
      if (!pts) return null;
      const p = new Float32Array(99);
      pts.forEach((q, i) => { p[i * 3] = q.x; p[i * 3 + 1] = q.y; p[i * 3 + 2] = q.visibility ?? 1; });
      return { p, a: mesurer(r.worldLandmarks?.[0], p) };
    },
    fermer: () => d.close()
  };
}

// Points : côté gauche impair, côté droit pair (côtés de la personne filmée)
export const ARTICULATIONS = [
  { nom: 'Coude G', cote: 'g', pts: [11, 13, 15] },
  { nom: 'Coude D', cote: 'd', pts: [12, 14, 16] },
  { nom: 'Genou G', cote: 'g', pts: [23, 25, 27] },
  { nom: 'Genou D', cote: 'd', pts: [24, 26, 28] }
];

export function angle(a, b, c) {
  const u = [a.x - b.x, a.y - b.y, a.z - b.z], v = [c.x - b.x, c.y - b.y, c.z - b.z];
  const n = Math.hypot(...u) * Math.hypot(...v);
  if (!n) return null;
  return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / n))) * 180 / Math.PI;
}

function mesurer(monde, p) {
  return ARTICULATIONS.map(({ pts }) => {
    if (!monde || pts.some(i => p[i * 3 + 2] < 0.5)) return null; // articulation mal vue : pas de mesure
    return angle(monde[pts[0]], monde[pts[1]], monde[pts[2]]);
  });
}

export const OS = [
  [11, 13, 'g'], [13, 15, 'g'], [15, 19, 'g'], [23, 25, 'g'], [25, 27, 'g'], [27, 31, 'g'], [27, 29, 'g'], [29, 31, 'g'], [11, 23, 'g'],
  [12, 14, 'd'], [14, 16, 'd'], [16, 20, 'd'], [24, 26, 'd'], [26, 28, 'd'], [28, 32, 'd'], [28, 30, 'd'], [30, 32, 'd'], [12, 24, 'd'],
  [11, 12, 'c'], [23, 24, 'c']
];
const COULEURS = { g: '#38bdf8', d: '#fb923c', c: '#ffffff' };

export function dessiner(ctx, pose, x0, y0, w, h) {
  if (!pose) return;
  const p = pose.p ?? pose;
  const ep = Math.max(2.5, Math.min(w, h) / 130);
  const pt = i => [x0 + p[i * 3] * w, y0 + p[i * 3 + 1] * h];
  ctx.lineCap = 'round';
  for (const passe of [0, 1]) {
    for (const [a, b, c] of OS) {
      const vu = Math.min(p[a * 3 + 2], p[b * 3 + 2]);
      if (vu < 0.3) continue;
      ctx.globalAlpha = vu < 0.6 ? 0.45 : 1;
      ctx.strokeStyle = passe ? COULEURS[c] : 'rgba(0,0,0,.55)';
      ctx.lineWidth = passe ? ep : ep * 1.9;
      ctx.beginPath(); ctx.moveTo(...pt(a)); ctx.lineTo(...pt(b)); ctx.stroke();
    }
  }
  if (p[2] > 0.3) {
    ctx.globalAlpha = 1; ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(...pt(0), ep * 1.5, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// Conseil de cadrage avant de filmer
export function cadrage(pose) {
  if (!pose) return ['Personne dans l\'image', false];
  const { p } = pose;
  const y = i => p[i * 3 + 1], x = i => p[i * 3], v = i => p[i * 3 + 2];
  const tete = Math.min(y(0), y(7), y(8)), pieds = Math.max(y(27), y(28), y(31), y(32));
  if (pieds > 0.99 || Math.min(v(27), v(28)) < 0.5) return ['Pieds hors de l\'image', false];
  if (pieds - tete > 0.8 || tete < 0.05) return ['Trop près : recule', false];
  if (pieds - tete < 0.25) return ['Trop loin : avance', false];
  const milieu = (x(23) + x(24)) / 2;
  if (milieu < 0.25 || milieu > 0.75) return ['Place-toi au centre', false];
  return ['Cadrage bon', true];
}

// Pose à l'instant t (secondes), interpolée entre deux mesures proches
export function poseA(liste, t) {
  if (!liste.length) return null;
  let a = 0, b = liste.length - 1;
  while (a < b) { const m = (a + b + 1) >> 1; if (liste[m].t <= t) a = m; else b = m - 1; }
  const u = liste[a], s = liste[Math.min(a + 1, liste.length - 1)];
  const k = s.t > u.t ? Math.max(0, Math.min(1, (t - u.t) / (s.t - u.t))) : 0;
  if (!u.pose || !s.pose || s.t - u.t > 0.3) return (k < 0.5 ? u : s).pose;
  const p = new Float32Array(99);
  for (let i = 0; i < 99; i++) p[i] = u.pose.p[i] + (s.pose.p[i] - u.pose.p[i]) * k;
  const a2 = u.pose.a.map((q, i) => (q === null || s.pose.a[i] === null ? null : q + (s.pose.a[i] - q) * k));
  return { p, a: a2 };
}
