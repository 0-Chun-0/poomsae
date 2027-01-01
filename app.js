import { creerDetecteur, dessiner, cadrage, poseA, ARTICULATIONS } from './pose.js';

const $ = id => document.getElementById(id);
const ECRANS = ['accueil', 'camera', 'analyse', 'lecteur'];
const IPS = 15;            // images analysées par seconde
const MAX_S = 240;         // durée maximale analysée
const TAILLE = 1280;       // côté le plus long de l'image analysée
const attendre = ms => new Promise(f => setTimeout(f, ms));

function montrer(nom, message = '') {
  ECRANS.forEach(e => { $(e).hidden = e !== nom; });
  $('message').textContent = message;
  scrollTo(0, 0);
}

let veille = null;
async function garderAllume(oui) {
  try {
    if (oui) veille = await navigator.wakeLock?.request('screen');
    else { await veille?.release(); veille = null; }
  } catch (e) {}
}

// ---------- Caméra ----------
let flux = null, face = 'environment', session = 0, enregistreur = null, finPrevue = 0, audio = null;

function bip(hz, s = 0.12) {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    audio.resume();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = hz; g.gain.value = 0.35;
    o.connect(g).connect(audio.destination);
    o.start(); o.stop(audio.currentTime + s);
  } catch (e) {}
}

function fermerCamera() {
  session++;
  enregistreur = null;
  flux?.getTracks().forEach(t => t.stop());
  flux = null;
  $('apercu').srcObject = null;
  $('compte').textContent = '';
  $('cadrage').textContent = '';
}

async function ouvrirCamera() {
  fermerCamera();
  const moi = session;
  montrer('camera');
  reposCamera();
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    return montrer('accueil', "Ce navigateur ne permet pas de filmer ici. Filme avec l'appareil photo, puis touche « Choisir une vidéo ».");
  }
  try {
    const f = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: face, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
    });
    if (moi !== session) return f.getTracks().forEach(t => t.stop());
    flux = f;
    $('apercu').srcObject = f;
    await $('apercu').play().catch(() => {});
    guider(moi);
  } catch (e) {
    fermerCamera();
    montrer('accueil', e.name === 'NotAllowedError'
      ? "L'accès à la caméra est refusé. Autorise-le dans les réglages du navigateur, ou choisis une vidéo."
      : "La caméra n'a pas pu s'ouvrir. Filme avec l'appareil photo, puis choisis la vidéo.");
  }
}

// Conseils de cadrage en direct, arrêtés pendant le tournage
async function guider(moi) {
  const c = $('cadrage');
  c.className = ''; c.textContent = 'Préparation du guide...';
  let det = null;
  try {
    det = await creerDetecteur(k => { if (moi === session && k < 1) c.textContent = `Préparation du guide ${Math.round(k * 100)} %`; });
    const v = $('apercu');
    while (moi === session && !enregistreur) {
      if (v.videoWidth) {
        const [texte, bon] = cadrage(det.lire(reduire(v, 640), performance.now()));
        if (moi !== session || enregistreur) break;
        c.textContent = texte; c.className = bon ? 'bon' : '';
      }
      await attendre(250);
    }
  } catch (e) { console.error(e); }
  det?.fermer();
  if (moi === session) c.textContent = '';
}

function reposCamera() {
  $('b-rec').textContent = 'Démarrer'; $('b-rec').disabled = false;
  $('b-tourner').disabled = $('delai').disabled = $('duree').disabled = false;
}

async function demarrer() {
  const moi = session;
  if (!flux) return;
  if (enregistreur) { if (enregistreur.state === 'recording') enregistreur.stop(); return; }
  $('b-rec').disabled = $('b-tourner').disabled = $('delai').disabled = $('duree').disabled = true;
  garderAllume(true);
  for (let s = Number($('delai').value); s > 0; s--) {
    $('compte').textContent = s;
    if (s <= 5) bip(700);
    await attendre(1000);
    if (moi !== session) return;
  }
  $('compte').textContent = '';
  const type = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
  const morceaux = [];
  const r = new MediaRecorder(flux, { ...(type && { mimeType: type }), videoBitsPerSecond: 8e6 });
  enregistreur = r;
  r.ondataavailable = e => { if (e.data.size) morceaux.push(e.data); };
  r.onstop = () => {
    if (moi !== session) return;
    bip(500, 0.5);
    const blob = new Blob(morceaux, { type: r.mimeType || type || 'video/mp4' });
    fermerCamera();
    analyser(blob, true);
  };
  r.start();
  bip(1100, 0.4);
  const debut = performance.now(), max = Number($('duree').value) || MAX_S;
  $('b-rec').disabled = false;
  while (moi === session && r.state === 'recording') {
    const s = (performance.now() - debut) / 1000;
    $('b-rec').textContent = `Arrêter · ${Math.floor(s)} s`;
    if (s >= max) r.stop();
    await attendre(200);
  }
}

// ---------- Analyse ----------
const toile = document.createElement('canvas');
function reduire(v, max) {
  const k = Math.min(1, max / Math.max(v.videoWidth, v.videoHeight));
  toile.width = Math.round(v.videoWidth * k);
  toile.height = Math.round(v.videoHeight * k);
  toile.getContext('2d', { willReadFrequently: true }).drawImage(v, 0, 0, toile.width, toile.height);
  return toile;
}

function evenement(el, nom, ms) {
  return new Promise((ok, non) => {
    const fin = (f, x) => { clearTimeout(t); el.removeEventListener(nom, a); el.removeEventListener('error', b); f(x); };
    const a = () => fin(ok), b = () => fin(non, new Error('Cette vidéo ne peut pas être lue'));
    const t = setTimeout(() => fin(non, new Error(`Délai dépassé (${nom})`)), ms);
    el.addEventListener(nom, a); el.addEventListener('error', b);
  });
}

async function aller(v, t) {
  if (Math.abs(v.currentTime - t) < 0.001 && v.readyState >= 2) return;
  const p = evenement(v, 'seeked', 8000);
  v.currentTime = t;
  await p;
}

const video = $('video');
let poses = [], travail = 0, adresse = null, source = null;

async function ouvrirVideo(blob) {
  video.pause();
  if (adresse) URL.revokeObjectURL(adresse);
  adresse = URL.createObjectURL(blob);
  const prete = evenement(video, 'loadeddata', 20000);
  video.preload = 'auto';
  video.src = adresse;
  video.load();
  video.play().then(() => video.pause()).catch(() => {}); // réveille le décodeur de l'iPhone
  await prete;
  video.pause();
  if (!Number.isFinite(video.duration)) { // vidéos filmées dans le navigateur : durée inconnue
    const p = evenement(video, 'durationchange', 8000).catch(() => {});
    video.currentTime = 1e7;
    await p;
    await attendre(150);
    await aller(video, 0);
  }
  if (!video.videoWidth) throw new Error("Cette vidéo n'a pas d'image lisible");
}

async function analyser(blob, filme = false) {
  const moi = ++travail;
  source = { blob, filme };
  poses = [];
  $('avance').value = 0;
  $('etape').textContent = 'Ouverture de la vidéo...';
  montrer('analyse');
  garderAllume(true);
  let det = null;
  try {
    await ouvrirVideo(blob);
    $('etape').textContent = 'Chargement de la détection...';
    det = await creerDetecteur(k => { if (moi === travail && k < 1) $('etape').textContent = `Chargement de la détection ${Math.round(k * 100)} %`; });
    const duree = Math.min(Number.isFinite(video.duration) ? video.duration : 0, MAX_S);
    if (!duree) throw new Error('Durée de la vidéo inconnue');
    const n = Math.max(1, Math.floor(duree * IPS));
    const vg = $('vignette'), ctx = vg.getContext('2d');
    const debut = performance.now();
    for (let i = 0; i < n; i++) {
      if (moi !== travail) return;
      const t = i / IPS;
      await aller(video, t);
      const im = reduire(video, TAILLE);
      const pose = det.lire(im, t * 1000);
      poses.push({ t, pose });
      if (i % 5 === 0 || i === n - 1) {
        const k = 480 / Math.max(im.width, im.height);
        vg.width = im.width * k; vg.height = im.height * k;
        ctx.drawImage(im, 0, 0, vg.width, vg.height);
        dessiner(ctx, pose, 0, 0, vg.width, vg.height);
        $('avance').value = (i + 1) / n;
        const reste = (performance.now() - debut) / (i + 1) * (n - i - 1) / 1000;
        $('etape').textContent = i < 10 ? 'Analyse...' : `Encore environ ${reste > 90 ? Math.round(reste / 60) + ' min' : Math.max(1, Math.round(reste)) + ' s'}`;
        await attendre(0);
      }
    }
    await aller(video, 0);
    if (moi === travail) ouvrirLecteur();
  } catch (e) {
    console.error(e);
    if (moi === travail) { liberer(); montrer('accueil', `L'analyse n'a pas abouti. ${e.message || ''}`); }
  } finally {
    det?.fermer();
    garderAllume(false);
  }
}

function liberer() {
  travail++;
  video.pause();
  video.removeAttribute('src'); video.load();
  if (adresse) URL.revokeObjectURL(adresse);
  adresse = null; source = null; poses = [];
}

// ---------- Lecteur ----------
let squelette = true;
const mmss = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0').replace('.', ',')}`;

function ouvrirLecteur() {
  const vus = poses.filter(p => p.pose).length, taux = Math.round(vus / poses.length * 100);
  $('bilan').textContent = `Corps détecté sur ${taux} % des images.` +
    (taux < 80 ? ' Filme de plus près ou avec plus de lumière.' : '') +
    (video.duration > MAX_S ? ` Seules les ${MAX_S / 60} premières minutes sont analysées.` : '') +
    ' Angles : 180° = membre tendu, valeur approchée.';
  $('b-garder').hidden = !source?.filme;
  video.playbackRate = Number($('vitesse').value);
  squelette = true;
  $('b-squelette').classList.add('actif');
  montrer('lecteur');
  peindre();
}

function peindre(instant = video.currentTime) {
  if ($('lecteur').hidden) return;
  const c = $('trace'), r = c.getBoundingClientRect(), d = Math.min(3, devicePixelRatio || 1);
  const W = Math.round(r.width * d), H = Math.round(r.height * d);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  const pose = poseA(poses, instant);
  if (squelette) {
    const k = Math.min(W / video.videoWidth, H / video.videoHeight), w = video.videoWidth * k, h = video.videoHeight * k;
    dessiner(ctx, pose, (W - w) / 2, (H - h) / 2, w, h);
  }
  ARTICULATIONS.forEach((_, i) => {
    const a = pose?.a[i];
    $('angles').children[i].querySelector('b').textContent = a == null ? '–' : `${Math.round(a)}°`;
  });
  const fin = video.duration || 1;
  $('position').value = instant / fin;
  $('temps').textContent = `${mmss(instant)} / ${mmss(fin)}`;
  $('b-lire').textContent = video.paused ? 'Lecture' : 'Pause';
}

$('angles').innerHTML = ARTICULATIONS.map(a => `<div style="--c:var(--${a.cote === 'g' ? 'gauche' : 'droite'})">${a.nom}<b>–</b></div>`).join('');

function boucle(_, meta) {
  peindre(meta?.mediaTime ?? video.currentTime);
  if (!video.paused && !$('lecteur').hidden) suivant();
}
const suivant = () => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(boucle) : requestAnimationFrame(() => boucle()));
video.addEventListener('play', suivant);
['pause', 'seeked', 'ended'].forEach(n => video.addEventListener(n, () => peindre()));
addEventListener('resize', () => peindre());

function pas(sens) {
  video.pause();
  video.currentTime = Math.max(0, Math.min((video.duration || 0) - 0.01, video.currentTime + sens / 30));
}

// ---------- Boutons ----------
$('b-filmer').onclick = ouvrirCamera;
$('b-choisir').onclick = () => $('fichier').click();
$('fichier').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) analyser(f); };
$('b-retour-camera').onclick = () => { fermerCamera(); garderAllume(false); montrer('accueil'); };
$('b-tourner').onclick = () => { face = face === 'environment' ? 'user' : 'environment'; ouvrirCamera(); };
$('b-rec').onclick = demarrer;
$('b-annuler').onclick = () => { liberer(); montrer('accueil'); };
$('b-lire').onclick = () => {
  if (!video.paused) return video.pause();
  if (video.ended || video.currentTime > video.duration - 0.05) video.currentTime = 0;
  video.playbackRate = Number($('vitesse').value);
  video.play();
};
$('b-avant').onclick = () => pas(-1);
$('b-apres').onclick = () => pas(1);
$('vitesse').onchange = e => { video.playbackRate = Number(e.target.value); };
$('position').oninput = e => { video.pause(); video.currentTime = e.target.value * (video.duration || 0); };
$('b-squelette').onclick = e => { squelette = !squelette; e.target.classList.toggle('actif', squelette); peindre(); };
$('b-garder').onclick = async () => {
  const ext = source.blob.type.includes('mp4') ? 'mp4' : 'webm';
  const f = new File([source.blob], `poomse-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.${ext}`, { type: source.blob.type.split(';')[0] });
  if (navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = adresse; a.download = f.name; a.click();
};
$('b-fin').onclick = () => {
  if (source?.filme && !confirm('Quitter ? La vidéo filmée ici sera perdue si tu ne l\'as pas enregistrée.')) return;
  liberer(); montrer('accueil');
};

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data === 'pret') $('hors-ligne').textContent = "La vidéo reste dans ton téléphone, elle n'est envoyée nulle part. ✓ Utilisable sans réseau.";
  });
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(r => r.active.postMessage('garder')).catch(() => {});
}
