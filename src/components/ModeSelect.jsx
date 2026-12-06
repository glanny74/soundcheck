import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'
import {
  AVAILABLE_GENRES,
  AVAILABLE_LANGUAGES,
  searchArtist,
} from '../services/deezerApi'
import { prefetchTrackPool } from '../services/trackPool'
import { PLAYABLE_MODES, ROUNDS_OPTIONS } from '../utils/gameRules'
import {
  EASE_OUT,
  fadeUpChild,
  pageTransition,
  staggerContainer,
} from '../utils/motion'

/*
  Écran ModeSelect — étape 2 sur 3.
  ===========================================================================
  - Liste des modes (utils/gameRules.js) : cartes compactes, la couleur du
    mode n'apparaît que sur sa pastille ; la sélection est en vert.
  - Bloc de réglages du mode sous la liste (artistes, genre, difficulté)
  - Nombre de manches
  - Bouton « Démarrer » collé en bas de l'écran sur téléphone
  - `initialConfig` : réglages de la partie précédente (bouton « Rejouer »),
    pré-sélectionnés pour relancer en un clic
  - Dès que les réglages sont complets, les titres se préchargent
    (services/trackPool.js) pour que la partie démarre sans attente
*/

// Niveaux de difficulté du mode Otaku (réservoir d'animes de plus en plus large).
const OTAKU_DIFFICULTIES = [
  { id: 'easy', label: 'Facile', hint: 'Les animes les plus connus de tous.' },
  {
    id: 'medium',
    label: 'Intermédiaire',
    hint: 'Élargi à beaucoup d\'animes populaires.',
  },
  {
    id: 'hard',
    label: 'Difficile',
    hint: 'Tout le catalogue — y compris des animes obscurs. Pour les vrais otakus.',
  },
]

// Message d'erreur si la config est incomplète, null si on peut lancer.
function configError({ mode, artists, genre }) {
  if (!mode) return 'Choisis un mode de jeu.'
  if (mode === 'artist' && artists.length !== 1) return 'Choisis un artiste pour ce mode.'
  if (mode === 'multi' && artists.length < 2) return 'Sélectionne au moins 2 artistes.'
  if (mode === 'genre' && !genre) return 'Choisis un genre.'
  return null
}

export default function ModeSelect({ onStart, onBack, initialConfig = null }) {
  const [mode, setMode] = useState(initialConfig?.mode ?? null)
  const [rounds, setRounds] = useState(initialConfig?.totalRounds ?? ROUNDS_OPTIONS[0])

  const [query, setQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [searching, setSearching] = useState(false)

  const [selectedArtists, setSelectedArtists] = useState(initialConfig?.artists ?? [])
  const [selectedGenre, setSelectedGenre] = useState(initialConfig?.genre ?? null)
  const [selectedLanguage, setSelectedLanguage] = useState(initialConfig?.language ?? 'all')
  // Difficulté du mode Otaku (taille/obscurité du réservoir d'animes).
  const [selectedDifficulty, setSelectedDifficulty] = useState(
    initialConfig?.difficulty ?? 'easy'
  )

  const [error, setError] = useState('')

  // Ref sur le bloc de config (sous la liste des modes). Sert à scroller
  // dessus quand l'utilisateur choisit un mode : sans ça, sur mobile le
  // bloc apparaît hors-écran et on a l'impression qu'il ne se passe rien.
  const configRef = useRef(null)
  // Pas de scroll automatique pour un mode pré-sélectionné (« Rejouer »).
  const userPickedRef = useRef(false)

  useEffect(() => {
    if (!mode || !configRef.current || !userPickedRef.current) return
    const timer = setTimeout(() => {
      configRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      })
    }, 200)
    return () => clearTimeout(timer)
  }, [mode])

  const config = {
    mode,
    totalRounds: rounds,
    artists: selectedArtists,
    genre: selectedGenre,
    language: selectedLanguage,
    difficulty: selectedDifficulty,
  }
  const incomplete = configError(config)

  // Préchargement des titres dès que les réglages sont complets. Petit délai
  // pour ne pas lancer de requêtes à chaque clic quand on hésite.
  const configKey = JSON.stringify([
    mode,
    selectedArtists.map((a) => a.id),
    selectedGenre,
    selectedLanguage,
    selectedDifficulty,
  ])
  useEffect(() => {
    if (incomplete) return
    const timer = setTimeout(() => prefetchTrackPool(config), 400)
    return () => clearTimeout(timer)
    // configKey résume les champs de config qui changent le pool
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configKey, incomplete])

  // Recherche d'artiste avec debounce 350ms
  useEffect(() => {
    if (mode !== 'artist' && mode !== 'multi') return
    if (!query.trim()) {
      setSearchResults([])
      return
    }

    setSearching(true)
    const timer = setTimeout(async () => {
      try {
        const results = await searchArtist(query)
        setSearchResults(results)
      } catch (err) {
        console.error('Erreur recherche artiste :', err)
        setSearchResults([])
      } finally {
        setSearching(false)
      }
    }, 350)

    return () => clearTimeout(timer)
  }, [query, mode])

  const handleModeChange = (newMode) => {
    if (newMode === mode) return
    userPickedRef.current = true
    setMode(newMode)
    setQuery('')
    setSearchResults([])
    setSelectedArtists([])
    setSelectedGenre(null)
    setSelectedLanguage('all')
    setSelectedDifficulty('easy')
    setError('')
  }

  const handleSelectArtist = (artist) => {
    if (mode === 'artist') {
      setSelectedArtists([artist])
      setQuery('')
      setSearchResults([])
    } else if (mode === 'multi') {
      if (selectedArtists.some((a) => a.id === artist.id)) return
      setSelectedArtists((prev) => [...prev, artist])
      setQuery('')
      setSearchResults([])
    }
  }

  const handleRemoveArtist = (id) => {
    setSelectedArtists((prev) => prev.filter((a) => a.id !== id))
  }

  const handleStart = () => {
    if (incomplete) {
      setError(incomplete)
      return
    }
    onStart(config)
  }

  return (
    <motion.main
      key="mode_select"
      {...pageTransition}
      className="relative min-h-screen w-full px-4 sm:px-10 pt-6 sm:pt-8"
    >
      {/* === Header === */}
      <header className="relative z-10 flex items-center justify-between gap-6">
        <button onClick={onBack} className="btn-back">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
          Retour
        </button>
        <p className="label text-text-tertiary">Étape 2 sur 3</p>
      </header>

      {/* === Titre === */}
      <motion.h1
        variants={fadeUpChild}
        initial="initial"
        animate="animate"
        className="relative z-10 mt-8 sm:mt-10 font-display font-extrabold leading-[0.9] tracking-[-0.03em]
                   text-[44px] sm:text-[72px] lg:text-[96px]"
      >
        <span className="serif-italic text-accent-green">Choisis</span>{' '}
        <span className="text-text-primary">un mode.</span>
      </motion.h1>

      {/* === Liste des modes === */}
      <motion.div
        variants={staggerContainer}
        initial="initial"
        animate="animate"
        className="relative z-10 mt-8 sm:mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
      >
        {PLAYABLE_MODES.map((m) => (
          <ModeCard
            key={m.id}
            variants={fadeUpChild}
            mode={m}
            selected={mode === m.id}
            onClick={() => handleModeChange(m.id)}
          />
        ))}
      </motion.div>

      {/* === Bloc réglages du mode === */}
      <AnimatePresence mode="wait">
        {mode && (
          <motion.div
            key={mode}
            ref={configRef}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.4, ease: EASE_OUT }}
            className="relative z-10 mt-8 overflow-hidden scroll-mt-6"
          >
            <div className="border-t border-white/10 pt-8">
              {(mode === 'artist' || mode === 'multi') && (
                <ArtistPicker
                  mode={mode}
                  query={query}
                  onQueryChange={setQuery}
                  results={searchResults}
                  searching={searching}
                  selected={selectedArtists}
                  onSelect={handleSelectArtist}
                  onRemove={handleRemoveArtist}
                />
              )}

              {mode === 'genre' && (
                <GenrePicker
                  selectedGenre={selectedGenre}
                  onSelectGenre={setSelectedGenre}
                  selectedLanguage={selectedLanguage}
                  onSelectLanguage={setSelectedLanguage}
                />
              )}

              {mode === 'random' && (
                <p className="text-text-secondary text-base">
                  Aucun réglage : on pioche dans un large éventail de titres populaires.
                </p>
              )}

              {mode === 'otaku' && (
                <div>
                  <h3 className="font-display font-bold text-2xl mb-2">
                    Ta <span className="serif-italic text-text-secondary">difficulté</span>.
                  </h3>
                  <p className="text-base text-text-secondary mb-5">
                    On te fait écouter un opening : à toi de retrouver la série.
                  </p>

                  <div className="flex flex-wrap gap-2">
                    {OTAKU_DIFFICULTIES.map((d) => (
                      <Pill
                        key={d.id}
                        active={selectedDifficulty === d.id}
                        onClick={() => setSelectedDifficulty(d.id)}
                      >
                        {d.label}
                      </Pill>
                    ))}
                  </div>
                  <p className="mt-3 text-sm text-text-tertiary">
                    {OTAKU_DIFFICULTIES.find((d) => d.id === selectedDifficulty)?.hint}
                  </p>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* === Nombre de manches === */}
      <div className="relative z-10 mt-10">
        <p className="label text-text-tertiary mb-4">Nombre de manches</p>
        <SegmentedControl
          layoutId="rounds-capsule"
          options={ROUNDS_OPTIONS}
          value={rounds}
          onChange={setRounds}
          renderOption={(n) => (
            <span className="font-display font-bold text-2xl tabular-nums">{n}</span>
          )}
        />
      </div>

      {/* === Erreur + CTA — collé en bas de l'écran sur téléphone === */}
      <div
        className="sticky bottom-0 z-20 -mx-4 sm:mx-0 mt-10 px-4 sm:px-0 py-4 sm:pb-10
                   bg-bg-primary/95 border-t border-white/10 sm:border-0 sm:bg-transparent
                   flex flex-col sm:flex-row sm:justify-end items-stretch sm:items-center gap-3"
      >
        {error && incomplete && (
          <p className="text-danger text-base sm:mr-auto">{incomplete}</p>
        )}
        <button
          onClick={handleStart}
          className="btn-primary bg-accent-green text-bg-primary w-full sm:w-auto"
        >
          Démarrer la partie
        </button>
      </div>
    </motion.main>
  )
}

/* ============================================================ */
/* SOUS-COMPOSANTS                                               */
/* ============================================================ */

/* ----- Carte de mode : pastille de couleur + nom + description ----- */
function ModeCard({ mode, selected, onClick, variants }) {
  return (
    <motion.button
      variants={variants}
      onClick={onClick}
      type="button"
      aria-pressed={selected}
      className={`
        flex items-center gap-4 text-left cursor-pointer
        rounded-2xl p-4 sm:p-5 min-h-[76px] border transition-colors
        ${
          selected
            ? 'bg-accent-green/10 border-accent-green'
            : 'bg-bg-card border-white/5 hover:border-white/20'
        }
      `}
      whileTap={{ scale: 0.98 }}
    >
      <span
        className={`shrink-0 w-11 h-11 rounded-full flex items-center justify-center
                    serif-italic text-lg text-bg-primary ${mode.dot}`}
        aria-hidden="true"
      >
        {Number(mode.number)}
      </span>
      <span className="min-w-0">
        <span className="block font-display font-bold text-xl text-text-primary leading-tight">
          {mode.label}
        </span>
        <span className="block mt-0.5 text-sm sm:text-base text-text-secondary leading-snug">
          {mode.description}
        </span>
      </span>
    </motion.button>
  )
}

/* ----- Pilule de choix (genre, difficulté) ----- */
function Pill({ active, onClick, children, className = '' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`
        min-h-[44px] px-5 rounded-full text-base font-medium transition-colors cursor-pointer
        ${
          active
            ? 'bg-accent-green text-bg-primary border border-accent-green'
            : 'bg-bg-elevated text-text-secondary hover:text-text-primary border border-white/10'
        }
        ${className}
      `}
    >
      {children}
    </button>
  )
}

/* ----- Segmented control style iOS avec capsule glissante ----- */
function SegmentedControl({ options, value, onChange, renderOption, layoutId }) {
  return (
    <div className="inline-flex bg-bg-elevated/60 backdrop-blur-sm border border-white/10 rounded-full p-1.5 gap-1">
      {options.map((opt) => {
        const active = value === opt
        return (
          <button
            key={opt}
            type="button"
            onClick={() => onChange(opt)}
            aria-pressed={active}
            className="relative min-h-[44px] px-5 sm:px-6 py-2 cursor-pointer"
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 bg-accent-green rounded-full"
                transition={{ type: 'spring', stiffness: 350, damping: 30 }}
                aria-hidden="true"
              />
            )}
            <span
              className={`relative flex items-baseline transition-colors ${
                active ? 'text-bg-primary' : 'text-text-secondary'
              }`}
            >
              {renderOption ? renderOption(opt) : opt}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/* ----- Sélecteur d'artistes (mode artist + multi) ----- */
function ArtistPicker({
  mode,
  query,
  onQueryChange,
  results,
  searching,
  selected,
  onSelect,
  onRemove,
}) {
  const multi = mode === 'multi'
  return (
    <div>
      <h3 className="font-display font-bold text-2xl mb-2">
        {multi ? (
          <>
            Choisis tes{' '}
            <span className="serif-italic text-text-secondary">artistes</span>.
          </>
        ) : (
          <>
            Un{' '}
            <span className="serif-italic text-text-secondary">artiste</span>{' '}
            unique.
          </>
        )}
      </h3>
      <p className="text-base text-text-secondary mb-6">
        {multi
          ? 'Sélectionne au moins 2 artistes pour mélanger leurs catalogues.'
          : 'Tous les morceaux de la partie viendront de cet artiste.'}
      </p>

      {/* Input style ligne tracée (pas une boîte) */}
      <div className="flex items-baseline gap-4 border-b border-white/10 pb-3 focus-within:border-accent-green transition-colors">
        <span className="serif-italic text-text-tertiary text-xl shrink-0">
          recherche
        </span>
        <input
          type="text"
          placeholder="Tape un nom d'artiste…"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          className="flex-1 bg-transparent text-text-primary placeholder:text-text-tertiary
                     text-xl py-2 focus:outline-none font-medium"
        />
      </div>

      {/* Résultats */}
      {searching && (
        <p className="mt-4 text-sm text-text-tertiary">
          <span className="serif-italic">Recherche…</span>
        </p>
      )}
      {!searching && results.length > 0 && (
        <ul className="mt-4 space-y-1 max-h-64 overflow-y-auto">
          {results.map((a) => (
            <li
              key={a.id}
              onClick={() => onSelect(a)}
              className="flex items-center gap-4 p-2 rounded-lg hover:bg-white/[0.04] cursor-pointer transition-colors"
            >
              <img
                src={a.picture_medium || a.picture}
                alt=""
                className="w-12 h-12 rounded-full object-cover"
              />
              <span className="font-medium text-lg">{a.name}</span>
            </li>
          ))}
        </ul>
      )}

      {/* Sélection */}
      {selected.length > 0 && (
        <div className="mt-8">
          <p className="label text-text-tertiary mb-3">
            Sélectionnés{' '}
            <span className="serif-italic normal-case tracking-normal">
              ({selected.length})
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            {selected.map((a) => (
              <button
                key={a.id}
                onClick={() => onRemove(a.id)}
                className="flex items-center gap-2 pl-1 pr-3 py-1 min-h-[44px]
                           bg-bg-elevated border border-white/10 rounded-full
                           hover:border-danger transition-colors cursor-pointer"
                title="Cliquer pour retirer"
              >
                <img
                  src={a.picture_small || a.picture}
                  alt=""
                  className="w-9 h-9 rounded-full object-cover"
                />
                <span className="text-base font-medium">{a.name}</span>
                <span className="text-text-tertiary text-base">×</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

/* ----- Sélecteur genre + langue ----- */
function GenrePicker({
  selectedGenre,
  onSelectGenre,
  selectedLanguage,
  onSelectLanguage,
}) {
  return (
    <div className="space-y-8">
      <div>
        <h3 className="font-display font-bold text-2xl mb-2">
          Langue des{' '}
          <span className="serif-italic text-text-secondary">morceaux</span>.
        </h3>
        <p className="text-base text-text-secondary mb-5">
          Filtre les titres selon la langue principale.
        </p>
        <SegmentedControl
          layoutId="language-capsule"
          options={AVAILABLE_LANGUAGES.map((l) => l.id)}
          value={selectedLanguage}
          onChange={onSelectLanguage}
          renderOption={(id) => {
            const lang = AVAILABLE_LANGUAGES.find((l) => l.id === id)
            return <span className="font-semibold">{lang.label}</span>
          }}
        />
      </div>

      <div>
        <h3 className="font-display font-bold text-2xl mb-2">
          Un{' '}
          <span className="serif-italic text-text-secondary">genre</span>.
        </h3>
        <p className="text-base text-text-secondary mb-5">
          Les titres seront piochés dans ce style musical.
        </p>
        <div className="flex flex-wrap gap-2">
          {AVAILABLE_GENRES.map((g) => (
            <Pill
              key={g}
              active={selectedGenre === g}
              onClick={() => onSelectGenre(g)}
              className="capitalize"
            >
              {g}
            </Pill>
          ))}
        </div>
      </div>
    </div>
  )
}
