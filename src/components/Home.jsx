import { AnimatePresence, motion } from 'framer-motion'
import { useState } from 'react'
import HowToPlay from './HowToPlay'
import LogoSymbol from './ui/LogoSymbol'
import UserMenu from './ui/UserMenu'
import {
  MAX_PLAYERS,
  modesCountLabel,
  roundsLabel,
  SAMPLE_DURATION_S,
} from '../utils/gameRules'
import {
  EASE_OUT,
  fadeUpChild,
  pageTransition,
  staggerContainer,
} from '../utils/motion'

/*
  Home — écran d'accueil.
  ---------------------------------------------------------------------------
  Logo vertical, une phrase d'accroche, les infos clés (lues dans
  utils/gameRules.js pour rester à jour) et les deux boutons de jeu, en
  pleine largeur sur téléphone.
*/

export default function Home({
  onStart,
  onOnline,
  onLogout,
  onProfile,
  onHistory,
  isGuest = false,
}) {
  // État local : ouverture du modal "Comment jouer ?". Pas de persistance,
  // c'est de l'aide à la demande, déclenchée par le lien sous le CTA OU par
  // l'entrée correspondante dans UserMenu.
  const [showHelp, setShowHelp] = useState(false)

  return (
    <motion.main
      key="home"
      {...pageTransition}
      className="relative min-h-screen w-full overflow-hidden flex flex-col"
    >

      {/* Bandeau du haut : version + édition à droite, signature à gauche
          z-20 (et non z-10) pour que le stacking context du top bar passe
          au-dessus du main content (lui aussi z-10) — sinon la dropdown du
          UserMenu, qui ouvre en absolu sous le trigger, est interceptée par
          des divs transparents du main content lors du hit-testing. */}
      <motion.div
        variants={staggerContainer}
        initial="initial"
        animate="animate"
        className="relative z-20 px-4 sm:px-10 pt-6 sm:pt-8 flex items-start justify-between gap-4"
      >
        <motion.div variants={fadeUpChild} className="flex items-center gap-3">
          <LogoSymbol />
          <span className="serif-italic text-sm text-text-secondary">le blind test</span>
        </motion.div>

        {/* Menu utilisateur (avatar + dropdown au clic). On lui passe aussi
            onHelp pour exposer "Comment jouer ?" depuis n'importe quelle
            session (en plus du lien visible sous le CTA). */}
        <motion.div variants={fadeUpChild}>
          <UserMenu
            isGuest={isGuest}
            onProfile={onProfile}
            onHistory={onHistory}
            onLogout={onLogout}
            onHelp={() => setShowHelp(true)}
          />
        </motion.div>
      </motion.div>

      {/* Contenu central */}
      <div className="relative z-10 px-4 sm:px-10 mt-10 sm:mt-16 pb-12 flex-1">
        {/* Centré sur téléphone, aligné à gauche à partir de sm */}
        <div className="max-w-xl mx-auto sm:mx-0 text-center sm:text-left">
          {/* Logo vertical (symbole au-dessus du texte), même entrée
              que l'ancien titre : montée + fondu */}
          <h1>
            <motion.img
              src="/logo/soundcheck-logo-vertical.svg"
              alt="SoundCheck"
              initial={{ opacity: 0, y: 40 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.8, ease: EASE_OUT }}
              className="w-56 sm:w-80 lg:w-[420px] h-auto mx-auto sm:mx-0"
            />
          </h1>

          {/* Description : courte, max-width restreint pour le rythme editorial */}
          <motion.p
            variants={fadeUpChild}
            initial="initial"
            animate="animate"
            transition={{ delay: 0.3, duration: 0.5, ease: EASE_OUT }}
            className="mt-8 sm:mt-10 max-w-[440px] mx-auto sm:mx-0 text-lg sm:text-xl text-text-secondary leading-relaxed"
          >
            Réunis tes amis, lance un extrait de {SAMPLE_DURATION_S} secondes
            et défiez-vous pour deviner le morceau en premier.
          </motion.p>

          {/* Infos clés, en une ligne */}
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.4, duration: 0.5, ease: EASE_OUT }}
            className="mt-4 text-sm sm:text-base text-text-tertiary"
          >
            1 à {MAX_PLAYERS} joueurs · {modesCountLabel().toLowerCase()} modes · {roundsLabel()} manches
          </motion.p>

          {/* CTA principal + lien secondaire d'aide */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.5, duration: 0.5, ease: EASE_OUT }}
            className="mt-10 flex flex-col gap-3 max-w-sm mx-auto sm:mx-0"
          >
            <button onClick={onStart} className="btn-primary bg-accent-green text-bg-primary w-full">
              Jouer en local
            </button>

            {/* Multijoueur en ligne : ouvert aux comptes et aux invités
                (l'invité choisit son nom de joueur sur l'écran suivant). */}
            {onOnline && (
              <button onClick={onOnline} className="btn-secondary w-full">
                Jouer en ligne
              </button>
            )}

            {/* Lien secondaire : ouvre le modal des règles. */}
            <button
              onClick={() => setShowHelp(true)}
              className="mt-2 self-center min-h-[44px] px-4 cursor-pointer text-base
                         text-text-secondary underline underline-offset-4 decoration-white/25
                         hover:text-text-primary transition-colors"
            >
              Comment ça se joue ?
            </button>
          </motion.div>
        </div>

      </div>

      {/* Modal "Comment jouer ?" — ouvert via le lien sous le CTA ou via
          l'entrée correspondante dans le UserMenu */}
      <AnimatePresence>
        {showHelp && <HowToPlay onClose={() => setShowHelp(false)} />}
      </AnimatePresence>

    </motion.main>
  )
}

