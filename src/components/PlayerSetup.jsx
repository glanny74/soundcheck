import { AnimatePresence, motion } from 'framer-motion'
import { useState } from 'react'
import {
  EASE_OUT,
  fadeUpChild,
  pageTransition,
  staggerContainer,
} from '../utils/motion'
import { MAX_PLAYERS } from '../utils/gameRules'

/*
  Écran PlayerSetup V2 — editorial magazine.
  ===========================================================================
  - Layout asymétrique : à gauche un grand titre numéroté "01 / Les joueurs."
    avec "joueurs" en italique serif. À droite le formulaire compact.
  - Indicateur d'étape en haut : « Étape 1 sur 3 »
  - Les noms de la dernière partie sont pré-remplis (localStorage)
  - Sélecteur nombre de joueurs : pas 5 boutons en grille mais un stepper
    horizontal avec graduations cliquables et poignée violette qui glisse.
  - Inputs : apparaissent un par un en stagger, chacun préfixé "P.01", "P.02"
    en Instrument Serif italique.
  - CTA : lien minimaliste en bas à droite avec flèche animée.
*/

// Noms de la dernière partie, pour ne pas les retaper à chaque fois.
const LAST_PLAYERS_STORAGE_KEY = 'sc_last_players'

function loadLastPlayers() {
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_PLAYERS_STORAGE_KEY))
    if (Array.isArray(saved) && saved.length > 0) return saved.slice(0, MAX_PLAYERS)
  } catch {
    // Stockage indisponible ou illisible : on part de zéro.
  }
  return null
}

export default function PlayerSetup({ onValidate, onBack }) {
  const [lastPlayers] = useState(loadLastPlayers)
  const [playerCount, setPlayerCount] = useState(lastPlayers?.length ?? 2)
  const [names, setNames] = useState(() =>
    Array.from({ length: MAX_PLAYERS }, (_, i) => lastPlayers?.[i] ?? '')
  )
  const [error, setError] = useState('')

  const handleNameChange = (index, value) => {
    setNames((prev) => {
      const next = [...prev]
      next[index] = value
      return next
    })
    if (error) setError('')
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    const activeNames = names.slice(0, playerCount).map((n) => n.trim())

    if (activeNames.some((n) => n.length === 0)) {
      setError('Merci de renseigner le nom de chaque joueur.')
      return
    }
    const unique = new Set(activeNames.map((n) => n.toLowerCase()))
    if (unique.size !== activeNames.length) {
      setError('Deux joueurs ne peuvent pas avoir le même nom.')
      return
    }

    try {
      localStorage.setItem(LAST_PLAYERS_STORAGE_KEY, JSON.stringify(activeNames))
    } catch {
      // Pas de mémorisation possible : les noms seront à retaper.
    }
    onValidate(activeNames)
  }

  return (
    <motion.main
      key="player_setup"
      {...pageTransition}
      className="relative min-h-screen w-full overflow-hidden px-4 sm:px-10 py-6 sm:py-8"
    >

      {/* === Bandeau du haut : retour + indicateur d'étape === */}
      <header className="relative z-10 flex items-center justify-between gap-6">
        <button onClick={onBack} className="btn-back">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
          Retour
        </button>

        <p className="label text-text-tertiary">Étape 1 sur 3</p>
      </header>

      {/* === Contenu central : grille asymétrique === */}
      <motion.div
        variants={staggerContainer}
        initial="initial"
        animate="animate"
        className="relative z-10 mt-8 sm:mt-16 grid grid-cols-12 gap-8 lg:gap-16 pb-10"
      >
        {/* Bloc gauche : titre énorme + description */}
        <div className="col-span-12 lg:col-span-6">
          <motion.h1
            variants={fadeUpChild}
            className="font-display font-extrabold leading-[0.9] tracking-[-0.03em]
                       text-[48px] sm:text-[88px] lg:text-[120px]"
          >
            <span className="block text-text-primary">Les</span>
            <span className="block serif-italic text-accent-green ml-[8%] sm:ml-[10%]">
              joueurs.
            </span>
          </motion.h1>

          <motion.p
            variants={fadeUpChild}
            className="mt-6 sm:mt-10 max-w-[400px] text-text-secondary text-lg leading-relaxed"
          >
            De 1 à {MAX_PLAYERS} joueurs sur le même téléphone. Après chaque
            réponse, on indique qui a trouvé.
          </motion.p>
        </div>

        {/* Bloc droit : formulaire compact */}
        <div className="col-span-12 lg:col-span-6">
          <motion.form
            variants={staggerContainer}
            onSubmit={handleSubmit}
            className="space-y-10"
          >
            {/* Stepper nombre de joueurs */}
            <motion.div variants={fadeUpChild}>
              <p className="label text-text-tertiary mb-5">
                Nombre de joueurs
              </p>
              <PlayerCountStepper
                value={playerCount}
                onChange={setPlayerCount}
                max={MAX_PLAYERS}
              />
            </motion.div>

            {/* Inputs joueurs — apparaissent en cascade */}
            <div>
              <p className="label text-text-tertiary mb-5">
                Noms des participants
              </p>

              <AnimatePresence mode="popLayout">
                {Array.from({ length: playerCount }).map((_, i) => (
                  <motion.div
                    key={i}
                    layout
                    initial={{ opacity: 0, y: 20 }}
                    animate={{
                      opacity: 1,
                      y: 0,
                      transition: { delay: i * 0.08, duration: 0.5, ease: EASE_OUT },
                    }}
                    exit={{ opacity: 0, y: -10, transition: { duration: 0.2 } }}
                    className="mb-3 flex items-baseline gap-4 border-b border-white/10 pb-3 focus-within:border-accent-green transition-colors"
                  >
                    <span className="serif-italic text-accent-green text-xl shrink-0 w-12">
                      P.{String(i + 1).padStart(2, '0')}
                    </span>
                    <input
                      type="text"
                      placeholder={`Joueur ${i + 1}`}
                      value={names[i]}
                      onChange={(e) => handleNameChange(i, e.target.value)}
                      maxLength={20}
                      className="flex-1 bg-transparent text-text-primary placeholder:text-text-tertiary
                                 text-xl py-2 focus:outline-none font-medium"
                    />
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>

            {/* Erreur */}
            {error && (
              <motion.p
                initial={{ opacity: 0, y: -5 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-danger text-base"
              >
                {error}
              </motion.p>
            )}

            {/* CTA en bas à droite, style lien primary (underline persistant) */}
            <motion.div variants={fadeUpChild} className="flex sm:justify-end pt-2">
              <button type="submit" className="btn-primary bg-accent-green text-bg-primary w-full sm:w-auto">
                Continuer
              </button>
            </motion.div>
          </motion.form>
        </div>
      </motion.div>
    </motion.main>
  )
}

/* ============================================================ */
/* SOUS-COMPOSANTS                                               */
/* ============================================================ */

/* ----- Stepper horizontal : 1 — 2 — 3 — 4 — 5 -----
   Refonte tactile : chaque point est un cercle de 48-56px avec le chiffre au
   centre (au lieu d'en-dessous). On gagne en lisibilité ET en zone de clic
   (norme tactile Apple/Material : >= 44x44px). La ligne de fond passe DERRIÈRE
   les cercles via un translateY au lieu d'être centrée sur eux. */
function PlayerCountStepper({ value, onChange, max }) {
  return (
    <div className="relative py-2">
      {/* Ligne horizontale de fond — positionnée au centre vertical des cercles.
          On laisse de la marge horizontale pour qu'elle ne dépasse pas
          des points extrêmes. */}
      <div className="absolute top-1/2 left-[24px] right-[24px] h-px bg-white/10 -translate-y-1/2" />

      {/* Ligne de progression jusqu'à la valeur actuelle */}
      <motion.div
        className="absolute top-1/2 left-[24px] h-px bg-accent-green -translate-y-1/2 origin-left"
        animate={{ scaleX: (value - 1) / (max - 1) }}
        transition={{ duration: 0.5, ease: EASE_OUT }}
        style={{ width: 'calc(100% - 48px)' }}
      />

      {/* Points cliquables — chiffre AU CENTRE, taille suffisante pour
          être touché confortablement au pouce. */}
      <div className="relative flex justify-between items-center">
        {Array.from({ length: max }).map((_, i) => {
          const n = i + 1
          const active = value === n
          const passed = n <= value
          return (
            <button
              key={n}
              type="button"
              onClick={() => onChange(n)}
              aria-label={`${n} joueur${n > 1 ? 's' : ''}`}
              className="relative flex items-center justify-center group cursor-pointer
                         w-12 h-12 sm:w-14 sm:h-14 rounded-full touch-manipulation"
            >
              {/* Cercle de fond animé */}
              <motion.span
                animate={{
                  scale: active ? 1 : 0.85,
                  backgroundColor: passed
                    ? 'var(--color-accent-green)'
                    : 'var(--color-bg-elevated)',
                  borderColor: passed
                    ? 'var(--color-accent-green)'
                    : 'rgba(255,255,255,0.2)',
                }}
                transition={{ duration: 0.4, ease: EASE_OUT }}
                className={`
                  absolute inset-0 rounded-full border-2
                  ${active ? 'ring-4 ring-accent-green/30' : ''}
                  group-hover:scale-105 transition-transform
                `}
                aria-hidden="true"
              />
              {/* Chiffre au centre */}
              <span
                className={`
                  relative font-display font-bold text-base sm:text-lg tabular-nums
                  transition-colors
                  ${passed ? 'text-bg-primary' : 'text-text-tertiary group-hover:text-text-secondary'}
                `}
              >
                {n}
              </span>
            </button>
          )
        })}
      </div>

      {/* Helper texte : récap du choix en cours */}
      <p className="mt-4 text-base text-text-tertiary">
        {value} joueur{value > 1 ? 's' : ''}
      </p>
    </div>
  )
}
