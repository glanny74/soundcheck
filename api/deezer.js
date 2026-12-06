/*
  Serverless function Vercel — proxy vers l'API Deezer.
  ---------------------------------------------------------------------------
  Pourquoi : l'API Deezer ne renvoie pas les bons en-têtes CORS pour un
  appel direct depuis un navigateur. On évite la dépendance à corsproxy.io
  (peu fiable, rate-limited) en hébergeant notre propre proxy directement
  sur Vercel.

  Cette fonction est appelée par le client via /api/deezer?path=/search/artist?q=Drake
  Elle fait l'appel serveur-à-serveur vers Deezer (où CORS n'existe pas)
  puis renvoie la réponse JSON avec les bons en-têtes.

  Caching : on autorise 60 secondes de cache CDN pour soulager Deezer en
  cas d'usage répété (mêmes recherches, mêmes top tracks).
*/

// Seuls les appels dont le jeu a besoin sont relayés : recherche (titres ou
// artistes) et top titres d'un artiste. Sans cette liste, n'importe quel site
// pourrait se servir du proxy pour interroger toute l'API Deezer.
const ALLOWED_PATH = /^\/(search(\/artist)?|artist\/\d+\/top)(\?[^#]*)?$/
const MAX_PATH_LENGTH = 300

export default async function handler(req, res) {
  const { path } = req.query

  if (!path || typeof path !== 'string') {
    return res.status(400).json({ error: 'Paramètre "path" manquant.' })
  }

  if (path.length > MAX_PATH_LENGTH || !ALLOWED_PATH.test(path)) {
    return res.status(400).json({ error: 'Chemin non autorisé.' })
  }

  try {
    const response = await fetch(`https://api.deezer.com${path}`, {
      headers: { Accept: 'application/json' },
    })

    if (!response.ok) {
      return res
        .status(response.status)
        .json({ error: `Deezer a répondu ${response.status}` })
    }

    const data = await response.json()

    // Cache CDN 60s + stale-while-revalidate pour réactivité
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300')

    return res.status(200).json(data)
  } catch (err) {
    console.error('Proxy Deezer error:', err)
    return res.status(500).json({ error: 'Deezer est injoignable.' })
  }
}
