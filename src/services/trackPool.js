/*
  Pool de titres d'une partie — chargement + préchargement.
  ----------------------------------------------------------------------------
  Deezer met parfois plusieurs secondes à répondre. Pour que la partie se
  lance vite, ModeSelect appelle prefetchTrackPool() dès que les réglages
  sont complets : le pool se charge pendant que les joueurs finissent de
  choisir. Game appelle ensuite takeTrackPool(), qui réutilise ce chargement
  (déjà fini ou en cours) au lieu de tout recommencer.

  Un pool préchargé n'est utilisé qu'une fois (une nouvelle partie avec les
  mêmes réglages retire de nouveaux titres) et expire au bout de 5 minutes :
  les URL d'extraits Deezer sont temporaires.
*/

import {
  getArtistTopTracks,
  getMultiArtistsTracks,
  getRandomTracks,
  getTracksByGenre,
} from './deezerApi'
import { getAnimeOpenings } from './animeThemesApi'

const MAX_AGE_MS = 5 * 60 * 1000

// clé de config → { promise, at }
const prefetched = new Map()

function poolKey(config) {
  return JSON.stringify([
    config.mode,
    (config.artists || []).map((a) => a.id),
    config.genre,
    config.language,
    config.difficulty,
  ])
}

async function fetchTrackPool(config) {
  let tracks = []
  if (config.mode === 'artist') {
    tracks = await getArtistTopTracks(config.artists[0].id)
  } else if (config.mode === 'multi') {
    tracks = await getMultiArtistsTracks(config.artists.map((a) => a.id))
  } else if (config.mode === 'genre') {
    tracks = await getTracksByGenre(config.genre, config.language)
  } else if (config.mode === 'random') {
    tracks = await getRandomTracks()
  } else if (config.mode === 'otaku') {
    // Mode Otaku : openings d'anime (on devine l'anime). Les objets
    // renvoyés ont le même format qu'un titre Deezer (title = nom de
    // l'anime), donc tout le reste du flux fonctionne tel quel.
    tracks = await getAnimeOpenings(config.difficulty)
  }
  // Un même titre peut revenir plusieurs fois (multi-artistes, genres).
  return Array.from(new Map(tracks.map((t) => [t.id, t])).values())
}

/** Lance le chargement en arrière-plan (sans effet si déjà en cours). */
export function prefetchTrackPool(config) {
  const key = poolKey(config)
  const hit = prefetched.get(key)
  if (hit && Date.now() - hit.at < MAX_AGE_MS) return
  // Une erreur de préchargement est ignorée : takeTrackPool réessaiera.
  const promise = fetchTrackPool(config).catch(() => null)
  prefetched.set(key, { promise, at: Date.now() })
}

/** Renvoie le pool de la partie, préchargé si possible. */
export async function takeTrackPool(config) {
  const key = poolKey(config)
  const hit = prefetched.get(key)
  prefetched.delete(key)
  if (hit && Date.now() - hit.at < MAX_AGE_MS) {
    const tracks = await hit.promise
    if (tracks) return tracks
  }
  return fetchTrackPool(config)
}
