/*
  Règles du jeu et liste des modes — source unique.
  ----------------------------------------------------------------------------
  L'accueil, les règles (HowToPlay), le choix du mode et l'historique lisent
  tous ces valeurs : changer une règle ici met à jour tous les textes.

  Couleurs : l'app n'a qu'un accent (vert). Chaque mode garde sa propre
  couleur uniquement en « petite touche » (numéro, pastille).
*/

export const SAMPLE_DURATION_S = 8
export const QUESTION_TIME_S = 15
export const POINTS_PER_CORRECT = 10
export const ROUNDS_OPTIONS = [10, 20, 30]
export const MAX_PLAYERS = 5

export const GAME_MODES = [
  {
    id: 'artist',
    number: '01',
    label: 'Artiste solo',
    description: 'Tous les titres viennent d\'un seul artiste.',
    dot: 'bg-accent-purple',
    text: 'text-accent-purple',
  },
  {
    id: 'multi',
    number: '02',
    label: 'Multi-artistes',
    description: 'Plusieurs artistes, leurs catalogues mélangés.',
    dot: 'bg-accent-blue',
    text: 'text-accent-blue',
  },
  {
    id: 'genre',
    number: '03',
    label: 'Par genre',
    description: 'Un style musical, une langue.',
    dot: 'bg-accent-pink',
    text: 'text-accent-pink',
  },
  {
    id: 'random',
    number: '04',
    label: 'Aléatoire',
    description: 'Surprise totale parmi des titres populaires.',
    dot: 'bg-accent-green',
    text: 'text-accent-green',
  },
  {
    id: 'otaku',
    number: '05',
    label: 'Otaku',
    description: 'Des openings d\'anime : retrouve la série.',
    dot: 'bg-accent-otaku',
    text: 'text-accent-otaku',
    // Masqué pour les joueurs : l'audio AnimeThemes ne se lit pas sur
    // téléphone. Le code du mode reste en place pour le réactiver plus tard.
    hidden: true,
  },
]

// Modes proposés aux joueurs (choix du mode, règles, textes qui les comptent).
// getMode garde tous les modes : l'historique peut contenir d'anciennes parties Otaku.
export const PLAYABLE_MODES = GAME_MODES.filter((m) => !m.hidden)

export const getMode = (id) => GAME_MODES.find((m) => m.id === id)

const NUMBER_WORDS = ['Zéro', 'Un', 'Deux', 'Trois', 'Quatre', 'Cinq', 'Six', 'Sept', 'Huit', 'Neuf', 'Dix']

/** « Quatre », « Cinq »… — pour les textes qui comptent les modes. */
export const modesCountLabel = () =>
  NUMBER_WORDS[PLAYABLE_MODES.length] ?? String(PLAYABLE_MODES.length)

/** « 10 · 20 · 30 » */
export const roundsLabel = () => ROUNDS_OPTIONS.join(' · ')

/*
  Couleurs des joueurs (phase « qui a trouvé ? », tableau des scores) : elles
  servent à les distinguer, pas à décorer, donc elles restent multiples.
*/
export const PLAYER_COLORS = [
  'text-accent-green',
  'text-accent-purple',
  'text-accent-pink',
  'text-accent-blue',
  'text-accent-otaku',
]
