/*
  Analyse du son en direct pour le visualiseur (Web Audio API).
  ---------------------------------------------------------------------------
  On branche la balise <audio> de la partie sur un AnalyserNode, qui donne à
  chaque image le volume de chaque bande de fréquences : les barres suivent
  ainsi vraiment la musique.

  Deux conditions, sinon on garde les barres animées en CSS :
   - le fichier doit autoriser la lecture cross-origin. C'est le cas des
     extraits Deezer (Access-Control-Allow-Origin: *), pas des openings
     AnimeThemes : brancher ceux-là rendrait le son muet ;
   - l'AudioContext doit tourner. Il ne démarre que pendant un geste du
     joueur (obligatoire sur mobile), d'où l'appel au clic sur « écouter ».
     Une balise branchée sur un contexte à l'arrêt ne sort plus aucun son :
     on ne branche donc jamais tant que le contexte n'est pas lancé.
*/

let context = null
// Une balise ne peut être branchée qu'une seule fois : on garde son analyseur.
const analysers = new WeakMap()

export function isAnalysable(url) {
  return typeof url === 'string' && /^https:\/\/[^/]+\.dzcdn\.net\//.test(url)
}

// Valeur de l'attribut crossOrigin selon la source. Il doit être le même sur
// toutes les balises qui chargent un même fichier (préchargement compris),
// sinon le navigateur peut refuser la version mise en cache.
export function crossOriginFor(url) {
  return isAnalysable(url) ? 'anonymous' : undefined
}

/**
 * Branche l'analyseur sur la balise audio. À appeler dans le gestionnaire du
 * clic, avant audio.play() : la partie synchrone lance l'AudioContext pendant
 * le geste. Résout avec l'AnalyserNode, ou null si l'analyse est impossible.
 */
export async function attachAnalyser(audio) {
  if (!audio || !isAnalysable(audio.currentSrc || audio.src)) return null

  const AudioContextClass = window.AudioContext || window.webkitAudioContext
  if (!AudioContextClass) return null

  try {
    if (!context) context = new AudioContextClass()
    if (context.state !== 'running') await context.resume()
    if (context.state !== 'running') return null

    if (!analysers.has(audio)) {
      const source = context.createMediaElementSource(audio)
      const analyser = context.createAnalyser()
      analyser.fftSize = 64 // 32 bandes : largement assez pour 7 barres
      analyser.smoothingTimeConstant = 0.75
      source.connect(analyser)
      analyser.connect(context.destination)
      analysers.set(audio, analyser)
    }
    return analysers.get(audio)
  } catch (err) {
    console.warn('Visualiseur audio indisponible :', err)
    return null
  }
}
