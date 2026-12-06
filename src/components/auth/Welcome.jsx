import { motion } from 'framer-motion'
import LogoSymbol from '../ui/LogoSymbol'
import {
  EASE_OUT,
  fadeUpChild,
  pageTransition,
  staggerContainer,
} from '../../utils/motion'

/*
  Écran d'accueil pré-authentification.
  ---------------------------------------------------------------------------
  Affiché au premier lancement (ou si user déconnecté). Propose 3 voies :
   - Se connecter
   - Créer un compte
   - Jouer en invité (V1 — pas de sauvegarde, pas de leaderboard)
*/

export default function Welcome({ onLogin, onRegister, onGuest }) {
  return (
    <motion.main
      key="welcome"
      {...pageTransition}
      className="relative min-h-screen w-full overflow-hidden flex flex-col"
    >

      <motion.div
        variants={staggerContainer}
        initial="initial"
        animate="animate"
        className="relative z-10 flex-1 px-4 sm:px-10 pt-8 sm:pt-12 pb-12"
      >
        <motion.div
          variants={fadeUpChild}
          className="flex items-center gap-3"
        >
          <LogoSymbol />
          <span className="serif-italic text-sm text-text-secondary">le blind test</span>
        </motion.div>

        <motion.h1
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: EASE_OUT }}
          className="mt-10 sm:mt-14 font-display font-extrabold text-text-primary
                     leading-[0.9] tracking-[-0.03em]
                     text-[56px] sm:text-[104px] lg:text-[136px]"
        >
          <span className="block">Bienvenue</span>
          <span className="block serif-italic text-text-secondary text-[28px] sm:text-[48px] lg:text-[64px] leading-none mt-2 ml-[6%]">
            choisis ta voie.
          </span>
        </motion.h1>

        <motion.p
          variants={fadeUpChild}
          className="mt-8 sm:mt-10 max-w-[440px] text-text-secondary text-lg leading-relaxed"
        >
          Crée un compte pour sauvegarder ton historique et grimper dans le
          classement.{' '}
          <span className="serif-italic text-text-primary">
            Ou joue tout de suite sans inscription.
          </span>
        </motion.p>

        {/* Actions : jouer tout de suite (principal), ou compte */}
        <motion.div
          variants={fadeUpChild}
          className="mt-10 sm:mt-12 flex flex-col gap-3 max-w-sm"
        >
          <button onClick={onGuest} className="btn-primary bg-accent-green text-bg-primary w-full">
            Jouer sans compte
          </button>
          <div className="grid grid-cols-2 gap-3">
            <button onClick={onLogin} className="btn-secondary w-full px-4">
              Se connecter
            </button>
            <button onClick={onRegister} className="btn-secondary w-full px-4">
              Créer un compte
            </button>
          </div>
        </motion.div>
      </motion.div>
    </motion.main>
  )
}
