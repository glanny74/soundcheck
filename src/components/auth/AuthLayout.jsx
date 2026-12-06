import { motion } from 'framer-motion'
import LogoSymbol from '../ui/LogoSymbol'
import {
  EASE_OUT,
  fadeUpChild,
  pageTransition,
  staggerContainer,
} from '../../utils/motion'

/*
  AuthLayout — wrapper editorial commun aux écrans Login / Register / Forgot.
  ---------------------------------------------------------------------------
  Split-screen :
    - Colonne gauche (desktop) : numéro d'étape + gros titre éditorial,
      slogan, accroche
    - Colonne droite : formulaire compact

  Sur mobile : layout stack vertical, titre puis form.
*/

export default function AuthLayout({
  step,
  title,
  italicWord,
  description,
  children,
  footer,
}) {
  return (
    <motion.main
      key={`auth-${step}`}
      {...pageTransition}
      className="relative min-h-screen w-full overflow-hidden px-4 sm:px-10 py-6 sm:py-10"
    >

      <motion.div
        variants={staggerContainer}
        initial="initial"
        animate="animate"
        className="relative z-10 grid grid-cols-12 gap-8 lg:gap-16 items-start"
      >
        {/* Colonne gauche : titre éditorial */}
        <div className="col-span-12 lg:col-span-6">
          <motion.div
            variants={fadeUpChild}
            className="flex items-center gap-3 mb-6"
          >
            <LogoSymbol />
            <span className="serif-italic text-sm text-text-secondary">{step}</span>
          </motion.div>

          <motion.h1
            variants={fadeUpChild}
            className="font-display font-extrabold leading-[0.85] tracking-[-0.04em]
                       text-[56px] sm:text-[96px] lg:text-[120px]"
          >
            <span className="block text-text-primary">{title}</span>
            <span className="block serif-italic text-accent-green ml-[6%] sm:ml-[8%]">
              {italicWord}
            </span>
          </motion.h1>

          {description && (
            <motion.p
              variants={fadeUpChild}
              className="mt-8 max-w-[400px] text-text-secondary text-base leading-relaxed"
            >
              {description}
            </motion.p>
          )}
        </div>

        {/* Colonne droite : formulaire */}
        <motion.div
          variants={fadeUpChild}
          transition={{ duration: 0.7, ease: EASE_OUT, delay: 0.2 }}
          className="col-span-12 lg:col-span-6"
        >
          {children}

          {footer && (
            <div className="mt-8 pt-6 border-t border-white/5 text-sm text-text-secondary">
              {footer}
            </div>
          )}
        </motion.div>
      </motion.div>
    </motion.main>
  )
}
