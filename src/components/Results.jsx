import confetti from 'canvas-confetti'
import { motion } from 'framer-motion'
import { useEffect } from 'react'
import { rankPlayers } from '../utils/gameLogic'
import { POINTS_PER_CORRECT } from '../utils/gameRules'
import {
  EASE_OUT,
  fadeUpChild,
  heroTitle,
  pageTransition,
  staggerContainer,
} from '../utils/motion'

/*
  Écran Results — classement final.
  ===========================================================================
  - canvas-confetti au mount (3 vagues échelonnées dans le temps)
  - Titre : "{Gagnant} l'emporte." — taille adaptée à la longueur du nom
    pour qu'un pseudo long ne déborde pas
  - Podium : 1er au centre (seul élément en vert), 2e et 3e en neutre
  - Stats globales, classement complet si plus de 3 joueurs
  - « Rejouer » ramène au choix du mode avec les réglages de la partie
    déjà sélectionnés
*/

const CONFETTI_COLORS = ['#1DB954', '#FFFFFF']

// Taille du nom du gagnant selon sa longueur (20 caractères max à la saisie).
function winnerNameSize(name = '') {
  if (name.length <= 8) return 'text-[52px] sm:text-[120px] lg:text-[160px]'
  if (name.length <= 14) return 'text-[40px] sm:text-[88px] lg:text-[112px]'
  return 'text-[30px] sm:text-[64px] lg:text-[80px]'
}

export default function Results({ players, onReplay, onNewGame }) {
  const ranked = rankPlayers(players)
  const [first, second, third, ...rest] = ranked

  // Stats dérivées (on n'a pas besoin de tracker plus côté state)
  const totalPoints = players.reduce((sum, p) => sum + p.score, 0)
  const totalCorrect = totalPoints / POINTS_PER_CORRECT
  const gap = first && ranked.length > 1 ? first.score - ranked[ranked.length - 1].score : 0

  // Confettis au montage — trois vagues pour une explosion plus longue
  useEffect(() => {
    const fire = (origin, particleCount) =>
      confetti({
        particleCount,
        spread: 80,
        startVelocity: 45,
        origin,
        colors: CONFETTI_COLORS,
        scalar: 1.1,
        ticks: 250,
      })

    fire({ x: 0.5, y: 0.4 }, 120)
    const t1 = setTimeout(() => fire({ x: 0.2, y: 0.5 }, 80), 400)
    const t2 = setTimeout(() => fire({ x: 0.8, y: 0.5 }, 80), 800)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [])

  return (
    <motion.main
      key="results"
      {...pageTransition}
      className="relative min-h-screen w-full overflow-hidden px-4 sm:px-10 py-8 sm:py-12"
    >
      <motion.div
        variants={staggerContainer}
        initial="initial"
        animate="animate"
        className="relative z-10 max-w-6xl mx-auto"
      >
        <motion.p variants={fadeUpChild} className="text-center label text-text-tertiary">
          Fin de la partie
        </motion.p>

        {/* Titre : nom du gagnant + l'emporte en italique */}
        <motion.h1
          variants={heroTitle}
          className={`mt-6 text-center font-display font-extrabold leading-[0.9] tracking-[-0.03em]
                     break-words ${winnerNameSize(first?.name)}`}
        >
          <span className="block text-text-primary">{first ? first.name : '—'}</span>
          <span className="block serif-italic text-text-secondary text-[28px] sm:text-[64px] lg:text-[80px] leading-none mt-2">
            l'emporte.
          </span>
        </motion.h1>

        {/* Podium : 2e à gauche, 1er au centre, 3e à droite */}
        <motion.div
          variants={fadeUpChild}
          className="mt-14 grid grid-cols-3 gap-3 sm:gap-6 items-end"
        >
          <PodiumCard player={second} rank={2} />
          <PodiumCard player={first} rank={1} />
          <PodiumCard player={third} rank={3} />
        </motion.div>

        {/* Stats globales */}
        <motion.div
          variants={fadeUpChild}
          className="mt-14 grid grid-cols-3 gap-3 sm:gap-6"
        >
          <StatCard label="Bonnes réponses" value={totalCorrect} />
          <StatCard label="Points" value={totalPoints} />
          <StatCard label="Écart 1er — dernier" value={gap} />
        </motion.div>

        {/* Tableau complet (si plus de 3 joueurs) */}
        {rest.length > 0 && (
          <motion.div variants={fadeUpChild} className="mt-12 max-w-md mx-auto">
            <p className="label text-text-tertiary mb-4 border-b border-white/10 pb-3">
              Classement complet
            </p>
            <ul className="divide-y divide-white/5">
              {ranked.map((p, i) => (
                <li
                  key={p.id}
                  className="grid grid-cols-[auto_1fr_auto] items-baseline gap-4 py-3"
                >
                  <span className="serif-italic text-text-tertiary text-base">
                    {i + 1}
                  </span>
                  <span className="font-medium text-lg truncate">{p.name}</span>
                  <span className="font-display font-bold text-2xl tabular-nums">
                    {p.score}
                  </span>
                </li>
              ))}
            </ul>
          </motion.div>
        )}

        {/* Actions — pleine largeur sur téléphone */}
        <motion.div
          variants={fadeUpChild}
          className="mt-14 flex flex-col sm:flex-row gap-3 sm:gap-4 justify-center max-w-md sm:max-w-none mx-auto"
        >
          <button onClick={onReplay} className="btn-primary bg-accent-green text-bg-primary w-full sm:w-auto">
            Rejouer
          </button>
          <button onClick={onNewGame} className="btn-secondary w-full sm:w-auto">
            Nouvelle partie
          </button>
        </motion.div>
        <motion.p variants={fadeUpChild} className="mt-4 text-center text-sm text-text-tertiary">
          Rejouer garde les joueurs et les réglages. Nouvelle partie repart de l'accueil.
        </motion.p>
      </motion.div>
    </motion.main>
  )
}

/* ============================================================ */
/* SOUS-COMPOSANTS                                               */
/* ============================================================ */

/* ----- Carte de podium : cercle + nom + score ----- */
function PodiumCard({ player, rank }) {
  const isFirst = rank === 1
  const circle = isFirst
    ? 'w-24 h-24 sm:w-40 sm:h-40 bg-accent-green text-bg-primary'
    : 'w-16 h-16 sm:w-24 sm:h-24 bg-bg-elevated border border-white/15 text-text-secondary'

  if (!player) {
    return (
      <div className="flex flex-col items-center opacity-30">
        <div className={`${circle} rounded-full`} />
        <p className="mt-3 text-text-tertiary text-sm">—</p>
      </div>
    )
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.7, delay: 0.4 + rank * 0.15, ease: EASE_OUT }}
      className="flex flex-col items-center text-center min-w-0"
    >
      <div className={`${circle} rounded-full flex items-center justify-center`}>
        <span
          className={`serif-italic leading-none ${isFirst ? 'text-6xl sm:text-8xl' : 'text-3xl sm:text-5xl'}`}
        >
          {rank}
        </span>
      </div>

      <p
        className={`mt-3 font-display font-bold truncate max-w-full ${isFirst ? 'text-xl sm:text-3xl' : 'text-base sm:text-xl'}`}
        title={player.name}
      >
        {player.name}
      </p>

      <p
        className={`font-display font-extrabold tabular-nums mt-1 leading-none ${isFirst ? 'text-4xl sm:text-6xl' : 'text-2xl sm:text-4xl'}`}
      >
        {player.score}
        <span className="serif-italic text-text-tertiary text-base ml-1.5 align-middle">pts</span>
      </p>
    </motion.div>
  )
}

/* ----- Carte de stat : label + valeur ----- */
function StatCard({ label, value }) {
  return (
    <div className="bg-bg-card border border-white/5 rounded-2xl p-4 sm:p-6">
      <p className="label text-text-tertiary mb-2">{label}</p>
      <p className="font-display font-bold text-3xl sm:text-4xl tabular-nums">{value}</p>
    </div>
  )
}
