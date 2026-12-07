/*
  Lecture des extraits du jeu en ligne par la Web Audio API.
  ---------------------------------------------------------------------------
  Pourquoi pas la balise <audio> : sur téléphone (iPhone surtout), une balise
  lancée sans geste du joueur — le signal vient d'un autre appareil — est
  souvent bloquée ou mise en pause, et son démarrage prend un temps variable.

  Ici, chaque extrait est téléchargé et décodé dès que la manche arrive, puis
  démarré à l'instant exact sur l'horloge audio. Une fois l'audio débloqué par
  un geste (« Activer le son » ou « Lancer l'extrait »), les lectures suivantes
  ne demandent plus rien au joueur.

  Seuls les fichiers qui autorisent la lecture cross-origin peuvent être
  décodés (extraits Deezer). Les autres (openings AnimeThemes) restent sur la
  balise <audio>.
*/

import { isAnalysable } from './audioAnalyser'

let context = null
let analyser = null // tous les extraits passent par lui (barres du visualiseur)
const clips = new Map() // url -> Promise<AudioBuffer>
const MAX_CLIPS = 3 // ~10 Mo par extrait décodé : on ne garde que les derniers
// Fichiers téléchargés mais pas encore décodés (manches à venir) : ~300-500 Ko chacun.
const clipFiles = new Map() // url -> Promise<ArrayBuffer>
const MAX_CLIP_FILES = 6

export const canDecodeClip = isAnalysable

function getContext() {
  if (!context) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext
    if (!AudioContextClass) return null
    context = new AudioContextClass()
  }
  return context
}

/** Analyseur du son joué, pour les barres du visualiseur (null si indisponible). */
export function getClipAnalyser() {
  const ctx = getContext()
  if (!ctx) return null
  if (!analyser) {
    analyser = ctx.createAnalyser()
    analyser.fftSize = 64 // 32 bandes : largement assez pour 6 barres
    analyser.smoothingTimeConstant = 0.75
    analyser.connect(ctx.destination)
  }
  return analyser
}

export function isAudioUnlocked() {
  return !!context && context.state === 'running'
}

/**
 * Débloque l'audio. À appeler PENDANT un geste du joueur : la partie
 * synchrone (son vide + resume) doit s'exécuter dans le gestionnaire du clic.
 * Résout true si le son est actif.
 */
export async function unlockAudio() {
  const ctx = getContext()
  if (!ctx) return false
  try {
    // iPhone : sans ça, le bouton « silencieux » coupe le son Web Audio
    // (pris en charge depuis iOS 16.4, ignoré ailleurs).
    if (navigator.audioSession) navigator.audioSession.type = 'playback'
  } catch {
    // Pas grave : seul le mode silencieux de l'iPhone est concerné.
  }
  // Un son vide joué pendant le geste finit de débloquer l'audio sur iOS.
  const source = ctx.createBufferSource()
  source.buffer = ctx.createBuffer(1, 1, 22050)
  source.connect(ctx.destination)
  source.start(0)
  if (ctx.state !== 'running') {
    try {
      await ctx.resume()
    } catch {
      return false
    }
  }
  return ctx.state === 'running'
}

/**
 * Tente de relancer l'audio sans geste (après une mise en veille, par
 * exemple). Ne bloque pas plus de 400 ms : sur iPhone, resume() peut rester
 * en attente jusqu'au prochain toucher.
 */
export async function ensureAudioRunning() {
  if (isAudioUnlocked()) return true
  if (!context) return false
  const timeout = new Promise((resolve) => setTimeout(resolve, 400))
  await Promise.race([context.resume().catch(() => {}), timeout])
  return isAudioUnlocked()
}

/**
 * Télécharge un extrait sans le décoder (une seule fois par URL). Sert à
 * préparer les manches à venir sans occuper la mémoire d'un extrait décodé.
 */
export function prefetchClipFile(url) {
  if (!clipFiles.has(url)) {
    const promise = fetch(url).then((response) => {
      if (!response.ok) throw new Error(`Extrait indisponible (${response.status})`)
      return response.arrayBuffer()
    })
    promise.catch(() => clipFiles.delete(url))
    clipFiles.set(url, promise)

    while (clipFiles.size > MAX_CLIP_FILES) clipFiles.delete(clipFiles.keys().next().value)
  }
  return clipFiles.get(url)
}

/** Télécharge (si besoin) et décode un extrait (une seule fois par URL). */
export function preloadClip(url) {
  if (!clips.has(url)) {
    const ctx = getContext()
    const promise = prefetchClipFile(url)
      // Copie : le décodage « consomme » le tableau d'octets, qui reste en cache.
      // Forme à callbacks : les anciens Safari ne renvoient pas de promesse.
      .then((data) => new Promise((resolve, reject) => ctx.decodeAudioData(data.slice(0), resolve, reject)))
    promise.catch(() => clips.delete(url))
    clips.set(url, promise)

    while (clips.size > MAX_CLIPS) clips.delete(clips.keys().next().value)
  }
  return clips.get(url)
}

/**
 * Joue l'extrait décodé à partir de l'instant `startAt` (heure locale, en ms)
 * pendant `duration` secondes. Si l'instant est déjà passé, la lecture part
 * tout de suite, à la position où en sont les autres joueurs.
 * @returns {() => void} arrête la lecture
 */
export function playClipAt(buffer, startAt, duration) {
  const ctx = getContext()
  if (!ctx) return () => {}
  // Le son met un peu de temps à sortir des haut-parleurs (beaucoup plus en
  // Bluetooth) : on démarre d'autant plus tôt pour qu'il SORTE au top commun.
  const outputLatency = ctx.outputLatency || ctx.baseLatency || 0
  const delay = (startAt - Date.now()) / 1000 - outputLatency
  const offset = Math.max(0, -delay)
  if (offset >= duration) return () => {}

  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.connect(getClipAnalyser())
  source.start(ctx.currentTime + Math.max(0, delay), offset, duration - offset)
  return () => {
    try {
      source.stop()
    } catch {
      // Déjà terminé.
    }
  }
}
