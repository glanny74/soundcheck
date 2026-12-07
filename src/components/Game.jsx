import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'
import { saveGame } from '../supabase/db'
import { useAuth } from '../hooks/useAuth'
import { takeTrackPool } from '../services/trackPool'
import { attachAnalyser, crossOriginFor } from '../utils/audioAnalyser'
import { buildQuestion } from '../utils/gameLogic'
import {
  PLAYER_COLORS,
  POINTS_PER_CORRECT,
  QUESTION_TIME_S,
  SAMPLE_DURATION_S,
} from '../utils/gameRules'
import { EASE_OUT, pageTransition } from '../utils/motion'
import { playCorrect, playTick, playWrong } from '../utils/sounds'
import Button from './ui/Button'
import LogoSymbol from './ui/LogoSymbol'
import SoundBars from './ui/SoundBars'
import GameOnboarding from './GameOnboarding'

// Clé localStorage utilisée pour ne montrer l'onboarding qu'au premier passage.
// Lu côté Game.jsx au montage, écrit quand l'utilisateur dismiss le modal.
const ONBOARDING_STORAGE_KEY = 'sc_game_onboarded'

/*
  Écran Game V3 — flux inversé "réponse d'abord, puis joueur".
  ===========================================================================
  Changement majeur par rapport à la V2 : on supprime la mécanique de buzz
  (clavier 1-5 pendant l'audio). Désormais :

    1) phase "playing"     : l'audio joue, les 4 propositions sont
                             cliquables. N'importe qui peut tap.
    2) phase "attributing" : on demande "qui a donné cette réponse ?"
                             en présentant des grosses cartes joueurs
                             cliquables (tactile-friendly).
    3) phase "reveal"      : on évalue (bonne/mauvaise), on attribue les
                             points, on affiche la pochette + titre.

  Pourquoi : c'est naturellement adapté au mobile (pas besoin de clavier
  physique) et évite la course au buzz qui est parfois injuste. On garde
  les touches clavier en bonus pour desktop :
    - phase "playing"     : 1-4 = choisir la proposition correspondante
    - phase "attributing" : 1-5 = sélectionner le joueur correspondant
*/

const SAMPLE_DURATION_MS = SAMPLE_DURATION_S * 1000

/*
  Précharge un fichier audio et résout la promesse quand il est prêt à jouer
  (événement canplaythrough), ou après un délai max (pour ne pas bloquer
  indéfiniment le lancement si le réseau est lent). Sert à charger le 1er
  extrait pendant l'écran "création de la playlist" : ainsi la 1re manche
  démarre aussi vite que les suivantes (qui, elles, sont préchargées pendant
  la manche précédente).
*/
function preloadAudio(src, maxWaitMs = 5000) {
  return new Promise((resolve) => {
    if (!src) return resolve()
    const audio = new Audio()
    audio.preload = 'auto'
    // Même mode que la balise de jeu, pour qu'elle puisse réutiliser le cache.
    const crossOrigin = crossOriginFor(src)
    if (crossOrigin) audio.crossOrigin = crossOrigin
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      audio.removeEventListener('canplaythrough', done)
      audio.removeEventListener('error', done)
      resolve()
    }
    const timer = setTimeout(done, maxWaitMs)
    audio.addEventListener('canplaythrough', done)
    audio.addEventListener('error', done)
    audio.src = src
    audio.load()
  })
}

export default function Game({ players, config, onFinish }) {
  // user : utilisé en fin de partie pour décider si on sauvegarde (connecté).
  // Si non connecté (invité) → on bypass simplement la sauvegarde.
  const { user } = useAuth()

  // ---------------- état principal ----------------
  const [phase, setPhase] = useState('loading')
  // Étape du chargement affichée à l'écran : 0 = titres, 1 = 1er extrait
  const [loadStep, setLoadStep] = useState(0)
  const [errorMsg, setErrorMsg] = useState('')

  // Toutes les questions de la partie, pré-générées au chargement du pool.
  // Les pré-générer permet de connaître l'extrait de la manche SUIVANTE et
  // donc de le précharger pendant que la manche en cours se joue.
  const [questions, setQuestions] = useState([])

  const [roundIndex, setRoundIndex] = useState(0)
  const [question, setQuestion] = useState(null)

  const [scoreboard, setScoreboard] = useState(players)

  // Nouvelle logique : on stocke la réponse cliquée et le joueur attribué
  const [selectedAnswer, setSelectedAnswer] = useState(null) // track
  const [attributedPlayer, setAttributedPlayer] = useState(null) // player

  const [timeLeft, setTimeLeft] = useState(QUESTION_TIME_S)
  const [lastResult, setLastResult] = useState(null) // 'correct' | 'wrong' | 'timeout'

  // Onboarding : affiché au tout premier passage sur cet écran, dismiss
  // persistant via localStorage. Lazy init pour éviter une 2e render inutile.
  const [showOnboarding, setShowOnboarding] = useState(() => {
    if (typeof window === 'undefined') return false
    try {
      return window.localStorage.getItem(ONBOARDING_STORAGE_KEY) !== 'true'
    } catch {
      // Si localStorage est inaccessible (mode privé, quota...), on n'affiche
      // pas le modal pour ne pas spammer à chaque partie.
      return false
    }
  })

  function dismissOnboarding() {
    setShowOnboarding(false)
    try {
      window.localStorage.setItem(ONBOARDING_STORAGE_KEY, 'true')
    } catch {
      // Échec d'écriture silencieux — le modal réapparaîtra la session
      // suivante, ce n'est pas critique.
    }
  }

  // ---------------- refs ----------------
  const audioRef = useRef(null)
  const sampleTimerRef = useRef(null)
  const questionTimerRef = useRef(null)
  const tickTimerRef = useRef(null)
  // Filet de sécurité si l'audio ne démarre jamais (erreur/format non supporté)
  const bufferFallbackRef = useRef(null)
  // Intervalle du fondu d'entrée (masque le "pop" du décodeur au démarrage)
  const fadeRef = useRef(null)
  // Élément <audio> caché qui précharge l'extrait de la manche suivante.
  const prefetchRef = useRef(null)
  // Garde l'unicité du démarrage des chronos (entre l'événement "playing" et
  // le filet de sécurité, on ne veut démarrer qu'une seule fois).
  const timersStartedRef = useRef(false)
  // Analyseur du son en cours (barres réactives), null si indisponible.
  const [analyser, setAnalyser] = useState(null)

  // Timestamp de démarrage de la partie — utilisé pour calculer la durée
  // en fin de partie (pour les stats Firestore).
  const startTimeRef = useRef(Date.now())

  // -------------------------------------------------------------------------
  // 1) Chargement du pool de titres au montage
  // -------------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false

    async function loadPool() {
      try {
        // Pool préchargé depuis ModeSelect si possible (cf. trackPool.js).
        const uniqueById = await takeTrackPool(config)

        if (cancelled) return

        if (uniqueById.length < 4) {
          setErrorMsg(
            'Pas assez de titres trouvés pour générer une partie. Essaie un autre artiste ou genre.'
          )
          setPhase('error')
          return
        }

        // Pré-génération de TOUTES les questions de la partie. On accumule les
        // ids déjà utilisés pour ne pas tirer 2x le même extrait, et on s'arrête
        // si le pool est épuisé (partie alors plus courte que prévu).
        const built = []
        const used = []
        for (let i = 0; i < config.totalRounds; i++) {
          const q = buildQuestion(uniqueById, used)
          if (!q) break
          built.push(q)
          used.push(q.correct.id)
        }

        if (built.length === 0) {
          setErrorMsg('Impossible de générer des questions pour cette partie.')
          setPhase('error')
          return
        }

        setQuestions(built)
        setLoadStep(1)

        // On précharge le 1er extrait PENDANT l'écran de chargement, pour que
        // la 1re manche démarre sans attente (les manches suivantes, elles,
        // sont préchargées pendant la manche précédente).
        await preloadAudio(built[0]?.correct?.preview)
        if (cancelled) return

        setPhase('ready')
      } catch (err) {
        console.error(err)
        if (!cancelled) {
          setErrorMsg('Impossible de charger les titres. Vérifie ta connexion.')
          setPhase('error')
        }
      }
    }

    loadPool()
    return () => {
      cancelled = true
    }
  }, [config])

  // -------------------------------------------------------------------------
  // 2) Mise en place de la question de la manche courante (depuis la liste
  //    pré-générée) dès qu'on entre en phase "ready". Si on a épuisé les
  //    questions, la partie se termine.
  // -------------------------------------------------------------------------
  useEffect(() => {
    if (phase !== 'ready') return
    const q = questions[roundIndex]
    if (!q) {
      finishGame(scoreboard)
      return
    }
    setQuestion(q)
    setSelectedAnswer(null)
    setAttributedPlayer(null)
    setTimeLeft(QUESTION_TIME_S)
    setLastResult(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, roundIndex, questions])

  // -------------------------------------------------------------------------
  // 3) Gestion clavier — touches 1-4 (réponse) en playing, 1-5 (joueur) en
  //    attributing. Bonus pour desktop, pas nécessaire en mobile.
  // -------------------------------------------------------------------------
  useEffect(() => {
    if (phase !== 'playing' && phase !== 'attributing') return

    function handleKeyDown(e) {
      const num = parseInt(e.key, 10)
      if (Number.isNaN(num)) return

      if (phase === 'playing') {
        // 1-4 = choisir la proposition
        if (num < 1 || num > 4) return
        const choice = question?.choices?.[num - 1]
        if (choice) handleAnswerSelect(choice)
      } else if (phase === 'attributing') {
        // 1-N = sélectionner le joueur
        if (num < 1 || num > players.length) return
        const player = players[num - 1]
        if (player) handlePlayerAttribute(player)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, question, players])

  // -------------------------------------------------------------------------
  // 4) Tick du chrono UNIQUEMENT pendant la phase playing.
  //    Dès qu'on tap une réponse (passage en "attributing"), le tick s'arrête
  //    et l'utilisateur peut sélectionner le joueur tranquillement, sans pression.
  // -------------------------------------------------------------------------
  useEffect(() => {
    if (phase !== 'playing') return

    tickTimerRef.current = setInterval(() => {
      setTimeLeft((t) => {
        const next = Math.max(0, t - 1)
        if (next > 0) playTick(next <= 5)
        return next
      })
    }, 1000)

    return () => clearInterval(tickTimerRef.current)
  }, [phase])

  // -------------------------------------------------------------------------
  // 5) Cleanup au démontage
  // -------------------------------------------------------------------------
  useEffect(() => {
    return () => {
      clearTimeout(sampleTimerRef.current)
      clearTimeout(questionTimerRef.current)
      clearInterval(tickTimerRef.current)
      clearTimeout(bufferFallbackRef.current)
      clearInterval(fadeRef.current)
      if (audioRef.current) audioRef.current.pause()
    }
  }, [])

  // =========================================================================
  // ACTIONS
  // =========================================================================

  // Clic sur play : on entre en phase "buffering" pendant que l'audio se
  // charge. Les chronos (extrait 8s + question 15s) NE démarrent PAS ici :
  // ils ne se lancent qu'au moment où le son sort réellement (handleAudioStarted),
  // pour ne pas rogner l'extrait avec le temps de chargement réseau.
  function startSample() {
    const audio = audioRef.current
    if (!audio) return

    timersStartedRef.current = false
    // Lecture depuis le début : cette portion est déjà préchargée
    // (preload="auto"), donc le démarrage est rapide.
    audio.currentTime = 0
    // On démarre à volume 0 : les tout premiers échantillons (où se loge le
    // "pop" du décodeur) sont ainsi silencieux. On remontera le volume en
    // fondu dès que la lecture commence vraiment (beginPlayingTimers).
    clearInterval(fadeRef.current)
    audio.volume = 0
    setPhase('buffering')
    // Avant play() : l'analyseur doit démarrer pendant le geste du joueur.
    attachAnalyser(audio).then(setAnalyser)
    audio.play().catch((err) => console.warn('Lecture audio refusée :', err))

    // Filet de sécurité : si la lecture ne démarre jamais, on démarre quand même
    // pour ne pas bloquer la partie. Délai long : sur un réseau lent, mieux vaut
    // attendre la musique que lancer le chrono sans son. Un fichier en erreur,
    // lui, démarre tout de suite (onError).
    clearTimeout(bufferFallbackRef.current)
    bufferFallbackRef.current = setTimeout(() => beginPlayingTimers(), 15000)
  }

  // Démarre les chronos quand la lecture commence VRAIMENT. Idempotent :
  // appelé soit par l'événement "playing" de l'audio, soit par le filet de
  // sécurité — on ne démarre qu'une seule fois.
  function beginPlayingTimers() {
    if (timersStartedRef.current) return
    timersStartedRef.current = true

    clearTimeout(bufferFallbackRef.current)
    setPhase('playing')

    // Fondu d'entrée ~150 ms : volume 0 → 1 par paliers, pour masquer le
    // "pop"/craquement de démarrage du décodeur audio.
    const audio = audioRef.current
    if (audio) {
      let v = 0
      clearInterval(fadeRef.current)
      fadeRef.current = setInterval(() => {
        v = Math.min(1, v + 0.1)
        audio.volume = v
        if (v >= 1) clearInterval(fadeRef.current)
      }, 15)
    }

    sampleTimerRef.current = setTimeout(() => {
      if (audioRef.current) audioRef.current.pause()
    }, SAMPLE_DURATION_MS)

    questionTimerRef.current = setTimeout(() => {
      handleTimeout()
    }, QUESTION_TIME_S * 1000)
  }

  // Handler de l'événement "playing" de la balise <audio> : le son sort.
  function handleAudioStarted() {
    if (phase === 'buffering') beginPlayingTimers()
  }

  function clearAllTimers() {
    clearTimeout(sampleTimerRef.current)
    clearTimeout(questionTimerRef.current)
    clearInterval(tickTimerRef.current)
    clearTimeout(bufferFallbackRef.current)
    clearInterval(fadeRef.current)
  }

  // Phase 1 → 2 : on a cliqué sur une proposition. On stoppe l'audio,
  // on stoppe AUSSI le compte à rebours global (15s) pour ne plus mettre
  // de pression pendant la sélection du joueur.
  function handleAnswerSelect(track) {
    if (phase !== 'playing' || !track) return
    if (audioRef.current) audioRef.current.pause()
    clearTimeout(sampleTimerRef.current)
    clearTimeout(questionTimerRef.current)
    clearInterval(tickTimerRef.current)
    setSelectedAnswer(track)
    setPhase('attributing')
  }

  // Phase 2 → 3 : on a sélectionné le joueur. On évalue maintenant :
  //   - si selectedAnswer == bonne réponse, ce joueur gagne +10 pts
  //   - sinon, lastResult = 'wrong' (0 point)
  function handlePlayerAttribute(player) {
    if (phase !== 'attributing' || !selectedAnswer || !question) return

    const isCorrect = selectedAnswer.id === question.correct.id
    setAttributedPlayer(player)

    if (isCorrect) {
      setScoreboard((prev) =>
        prev.map((p) =>
          p.id === player.id
            ? { ...p, score: p.score + POINTS_PER_CORRECT }
            : p
        )
      )
      setLastResult('correct')
      playCorrect()
    } else {
      setLastResult('wrong')
      playWrong()
    }

    revealQuestion()
  }

  function handleTimeout() {
    if (phase === 'reveal') return // déjà passé en reveal
    setLastResult('timeout')
    playWrong()
    revealQuestion()
  }

  function revealQuestion() {
    clearAllTimers()
    if (audioRef.current) audioRef.current.pause()
    setPhase('reveal')
  }

  function advanceToNext() {
    const next = roundIndex + 1
    if (next >= config.totalRounds) {
      finishGame(undefined)
    } else {
      setRoundIndex(next)
      setPhase('ready')
    }
  }

  // Fin de partie : on calcule la durée, on détermine le gagnant, et si
  // l'utilisateur est connecté, on sauvegarde la partie en base (Supabase)
  // avant de remonter à App pour aller à Results. La sauvegarde est non
  // bloquante : si elle échoue (réseau, RLS...), on continue quand même.
  async function finishGame(maybeBoard) {
    setPhase('finished')

    const finalPlayers = maybeBoard ?? scoreboard
    const ranked = [...finalPlayers].sort((a, b) => b.score - a.score)
    const winner = ranked[0]?.name || ''
    const duration = Math.round((Date.now() - startTimeRef.current) / 1000)

    // Sauvegarde — uniquement si l'utilisateur est connecté (les invités ne
    // sauvegardent rien, conformément au brief). On ne dépend PAS de `profile`
    // ici : l'identité du joueur est déterminée côté serveur par la RPC
    // record_game (auth.uid()). Garder le profil dans la condition risquait de
    // sauter la sauvegarde si le profil n'était pas encore chargé.
    if (user) {
      try {
        await saveGame({
          mode: config.mode,
          modeParams: {
            // On stocke uniquement les noms (pas les objets complets)
            // pour rester léger et indépendant du format Deezer
            artists: config.artists?.map((a) => a.name) || null,
            genre: config.genre || null,
            language: config.language || null,
            difficulty: config.difficulty || null,
          },
          rounds: config.totalRounds,
          players: finalPlayers.map((p, i) => ({
            name: p.name,
            score: p.score,
            // Convention : le premier joueur saisi est considéré comme
            // l'hôte (= le user connecté). Ses stats grimpent dans son profil.
            isHost: i === 0,
          })),
          winner,
          duration,
        })
      } catch (err) {
        // On loggue mais on ne bloque pas le flow — le joueur va voir Results.
        // console.error (et pas warn) pour bien voir l'erreur en debug.
        console.error('Échec de la sauvegarde de la partie :', err)
      }
    }

    setTimeout(() => onFinish(finalPlayers), 50)
  }

  // =========================================================================
  // RENDU
  // =========================================================================

  if (phase === 'loading') {
    return <LoadingScreen step={loadStep} />
  }
  if (phase === 'error') {
    return (
      <CenteredMessage
        title="Oups."
        subtitle={errorMsg}
        action={
          <Button variant="secondary" onClick={() => onFinish(scoreboard)}>
            Retour
          </Button>
        }
      />
    )
  }

  if (!question) return null

  const isLastRound = roundIndex + 1 >= config.totalRounds
  const timerDanger = timeLeft <= 5
  // On masque l'artiste pendant les propositions / l'attribution :
  //  - Otaku : on devine l'anime, pas la chanson ;
  //  - Multi-artistes : sinon reconnaître la voix suffit (trop facile).
  // L'artiste est révélé au moment du reveal.
  const hideArtist = config.mode === 'otaku' || config.mode === 'multi'

  return (
    <motion.main
      key="game"
      {...pageTransition}
      className="relative min-h-screen w-full overflow-hidden"
    >
      {/* Onboarding au premier passage. AnimatePresence gère la sortie en fondu
          quand l'utilisateur clique "C'est compris". */}
      <AnimatePresence>
        {showOnboarding && <GameOnboarding onDismiss={dismissOnboarding} />}
      </AnimatePresence>

      {/* crossOrigin (extraits Deezer uniquement) : nécessaire pour que les
          barres analysent le son. Il doit précéder src. */}
      <audio
        ref={audioRef}
        crossOrigin={crossOriginFor(question.correct.preview)}
        src={question.correct.preview}
        preload="auto"
        onPlaying={handleAudioStarted}
        onError={() => {
          // Audio indisponible (404, format non supporté...) : inutile
          // d'attendre, on joue la manche sans son plutôt que de la bloquer.
          console.warn('Audio indisponible pour cette manche.')
          if (phase === 'buffering') beginPlayingTimers()
        }}
      />

      {/* Préchargement silencieux de l'extrait de la manche SUIVANTE : pendant
          que la manche en cours se joue, le navigateur télécharge déjà le
          prochain fichier (les OGG d'anime font ~3-4 Mo). Au passage à la
          manche d'après, l'audio est alors servi depuis le cache → démarrage
          instantané. On ne lit jamais cet élément, on s'en sert juste pour
          déclencher le téléchargement (preload). */}
      <audio
        ref={prefetchRef}
        crossOrigin={crossOriginFor(questions[roundIndex + 1]?.correct?.preview)}
        src={questions[roundIndex + 1]?.correct?.preview || undefined}
        preload="auto"
        muted
      />

      {/* === Header editorial === */}
      <header className="relative z-10 flex items-start justify-between gap-4 px-4 sm:px-10 pt-6 sm:pt-8">
        <div>
          <p className="label text-text-tertiary">
            Manche
          </p>
          <p className="font-display font-bold text-3xl sm:text-5xl leading-none mt-2 tabular-nums">
            <span className="text-text-primary">{String(roundIndex + 1).padStart(2, '0')}</span>
            <span className="serif-italic text-text-tertiary text-xl sm:text-3xl mx-2">/</span>
            <span className="text-text-tertiary">{String(config.totalRounds).padStart(2, '0')}</span>
          </p>
        </div>

        <LogoSymbol />
      </header>

      {/* === Zone principale : grille 12 cols asymétrique === */}
      <div className="relative z-10 px-4 sm:px-10 mt-6 sm:mt-8 grid grid-cols-12 gap-4 sm:gap-6 pb-12">
        {/* Colonne centrale (9 cols desktop, 12 mobile) */}
        <section className="col-span-12 lg:col-span-9 order-2 lg:order-1">
          {/* Timer circulaire SVG centré. On lui passe `frozen` quand on
              est en phase attributing : il bascule alors en gris et affiche
              "Temps figé" sous le cercle pour bien indiquer qu'il n'y a plus
              de pression — on a tout notre temps pour choisir le joueur. */}
          <div className="flex justify-center mb-6 sm:mb-8">
            <CircularTimer
              seconds={timeLeft}
              total={QUESTION_TIME_S}
              danger={timerDanger}
              showVisualizer={phase === 'playing'}
              analyser={analyser}
              frozen={phase === 'attributing'}
            />
          </div>

          {/* Zone centrale variable */}
          <div className="min-h-[180px] sm:min-h-[220px] flex items-center justify-center">
            <AnimatePresence mode="wait">
              {(phase === 'ready' || phase === 'buffering') && (
                <motion.div
                  key="ready"
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  transition={{ duration: 0.5, ease: EASE_OUT }}
                  className="flex flex-col items-center"
                >
                  <PlayButton
                    onClick={startSample}
                    loading={phase === 'buffering'}
                  />
                  <p className="mt-6 label text-text-tertiary">
                    {phase === 'buffering' ? 'Chargement…' : 'Appuie pour écouter'}
                  </p>
                </motion.div>
              )}

              {phase === 'playing' && (
                <motion.div
                  key="playing"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.4, ease: EASE_OUT }}
                  className="text-center"
                >
                  <p className="label text-text-tertiary mb-3">
                    À l'écoute
                  </p>
                  <p className="font-display font-bold text-2xl sm:text-4xl px-2">
                    Tape la bonne{' '}
                    <span className="serif-italic text-text-secondary">
                      proposition
                    </span>
                    .
                  </p>
                </motion.div>
              )}

              {phase === 'attributing' && selectedAnswer && (
                <motion.div
                  key="attributing"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.4, ease: EASE_OUT }}
                  className="text-center"
                >
                  <p className="label text-accent-green mb-3">
                    Réponse choisie
                  </p>
                  <p className="font-display font-bold text-xl sm:text-2xl px-2">
                    {selectedAnswer.title}
                    {!hideArtist && (
                      <span className="serif-italic text-text-tertiary">
                        {' '}
                        — {selectedAnswer.artist.name}
                      </span>
                    )}
                  </p>
                  <p className="mt-4 text-sm sm:text-base text-text-secondary">
                    Qui a{' '}
                    <span className="serif-italic text-text-primary">
                      donné
                    </span>{' '}
                    cette réponse ?
                  </p>
                </motion.div>
              )}

              {phase === 'reveal' && (
                <motion.div
                  key="reveal"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -20 }}
                  transition={{ duration: 0.6, ease: EASE_OUT }}
                  className="w-full"
                >
                  <RevealLayout
                    track={question.correct}
                    result={lastResult}
                    attributedPlayer={attributedPlayer}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* === Boutons QCM === (phase playing uniquement) */}
          {phase === 'playing' && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.2, ease: EASE_OUT }}
              className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 mt-8 sm:mt-10"
            >
              {question.choices.map((track, i) => (
                <ChoiceCard
                  key={track.id + '-' + i}
                  index={i + 1}
                  track={track}
                  // Masque l'artiste dans les propositions (Otaku + Multi-artistes).
                  hideSubtitle={hideArtist}
                  onClick={() => handleAnswerSelect(track)}
                />
              ))}
            </motion.div>
          )}

          {/* === Cartes joueurs === (phase attributing uniquement) */}
          {phase === 'attributing' && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: EASE_OUT }}
              className="mt-8 sm:mt-10"
            >
              <p className="label text-text-tertiary mb-4 text-center">
                Tape sur le{' '}
                <span className="serif-italic normal-case tracking-normal text-text-secondary">
                  joueur
                </span>
              </p>
              <div
                className={`
                  grid gap-3
                  ${players.length <= 2 ? 'grid-cols-2' : ''}
                  ${players.length === 3 ? 'grid-cols-3' : ''}
                  ${players.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : ''}
                  ${players.length === 5 ? 'grid-cols-2 sm:grid-cols-5' : ''}
                `}
              >
                {players.map((p, i) => (
                  <PlayerAttributeCard
                    key={p.id}
                    index={i + 1}
                    player={p}
                    onClick={() => handlePlayerAttribute(p)}
                  />
                ))}
              </div>
            </motion.div>
          )}

          {/* === Bouton manche suivante (phase reveal) === */}
          {phase === 'reveal' && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.4, duration: 0.4 }}
              className="mt-10 flex justify-center sm:justify-end"
            >
              <button onClick={advanceToNext} className="btn-primary bg-accent-green text-bg-primary">
                {isLastRound ? 'Voir les résultats' : 'Manche suivante'}
              </button>
            </motion.div>
          )}
        </section>

        {/* Colonne droite : scoreboard (en haut sur mobile, à droite desktop) */}
        <aside className="col-span-12 lg:col-span-3 order-1 lg:order-2">
          <Scoreboard players={scoreboard} attributedId={attributedPlayer?.id} />
        </aside>
      </div>
    </motion.main>
  )
}

/* ============================================================ */
/* SOUS-COMPOSANTS                                               */
/* ============================================================ */

function CenteredMessage({ title, subtitle, action }) {
  return (
    <motion.main
      key="loading"
      {...pageTransition}
      className="min-h-screen flex flex-col items-center justify-center px-6 text-center"
    >
      <LogoSymbol className="h-8 w-8 mb-4" />
      <h2 className="font-display font-bold text-5xl mb-3 tracking-tight">
        {title}
        <span className="serif-italic text-accent-green">.</span>
      </h2>
      <p className="text-text-secondary max-w-md mb-6">{subtitle}</p>
      {action}
    </motion.main>
  )
}

/* ----- Écran de chargement : étapes + barre de progression -----
   Le chargement peut durer plusieurs secondes (Deezer lent) : on montre où
   on en est plutôt qu'un simple texte figé. */
const LOADING_STEPS = ['Recherche des titres', 'Préparation du premier extrait']

function LoadingScreen({ step }) {
  return (
    <motion.main
      key="loading"
      {...pageTransition}
      className="min-h-screen flex flex-col items-center justify-center px-6 text-center"
    >
      <LogoSymbol className="h-10 w-10 mb-6" />
      <h2 className="font-display font-bold text-4xl sm:text-5xl mb-8 tracking-tight">
        Chargement<span className="serif-italic text-accent-green">.</span>
      </h2>

      <div className="w-full max-w-xs h-1.5 rounded-full bg-bg-elevated overflow-hidden">
        <motion.div
          className="h-full rounded-full bg-accent-green"
          initial={{ width: '8%' }}
          animate={{ width: step === 0 ? '55%' : '90%' }}
          transition={{ duration: step === 0 ? 6 : 2, ease: 'easeOut' }}
        />
      </div>

      <ol className="mt-6 space-y-2 text-base">
        {LOADING_STEPS.map((label, i) => (
          <li
            key={label}
            className={`flex items-center justify-center gap-2 ${
              i < step ? 'text-text-tertiary' : i === step ? 'text-text-primary' : 'text-text-muted'
            }`}
          >
            <span className="w-4 text-accent-green">{i < step ? '✓' : ''}</span>
            {label}
            {i === step && <span className="animate-pulse">…</span>}
          </li>
        ))}
      </ol>
    </motion.main>
  )
}

/* ----- Timer circulaire SVG + visualiseur centré -----
    Les barres (aux couleurs du logo) suivent le son quand un analyseur est
    disponible (extraits Deezer), sinon elles sont animées en CSS (mode Otaku).

    `frozen` : indique qu'on est en phase d'attribution. Le timer se grise et
    affiche un label "Temps figé" pour signifier qu'il n'y a plus de pression. */
function CircularTimer({ seconds, total, danger, showVisualizer, analyser, frozen = false }) {
  const R = 84
  const C = 2 * Math.PI * R
  const offset = C * (1 - seconds / total)
  // Couleur du cercle : gris si figé, rose si en danger, vert sinon
  const color = frozen
    ? 'var(--color-text-tertiary)'
    : danger
      ? 'var(--color-danger)'
      : 'var(--color-accent-green)'

  return (
    <div className="relative w-[160px] h-[160px] sm:w-[200px] sm:h-[200px]">
      <svg viewBox="0 0 200 200" className="w-full h-full -rotate-90">
        <circle
          cx="100"
          cy="100"
          r={R}
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="3"
          fill="none"
        />
        <circle
          cx="100"
          cy="100"
          r={R}
          stroke={color}
          strokeWidth="3"
          fill="none"
          strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 1s linear, stroke 0.3s ease' }}
        />
      </svg>

      <div className="absolute inset-0 flex items-center justify-center">
        {showVisualizer ? (
          <SoundBars analyser={analyser} />
        ) : frozen ? (
          // En phase d'attribution : on n'affiche pas le chiffre (qui resterait
          // figé à sa dernière valeur, ce qui est confusant), mais une indication
          // explicite "Temps figé" en label éditorial.
          <div className="flex flex-col items-center gap-1.5">
            <span className="serif-italic text-text-tertiary text-2xl sm:text-3xl leading-none">
              ∞
            </span>
            <span className="label text-text-tertiary">
              Temps{' '}
              <span className="serif-italic normal-case tracking-normal text-text-secondary">
                figé
              </span>
            </span>
          </div>
        ) : (
          <span
            className={`
              font-display font-bold text-5xl sm:text-6xl tabular-nums leading-none
              ${danger ? 'text-danger' : 'text-text-primary'}
            `}
          >
            {seconds}
          </span>
        )}
      </div>
    </div>
  )
}

/* ----- Gros disque play central ----- */
function PlayButton({ onClick, loading = false }) {
  return (
    <button
      onClick={onClick}
      disabled={loading}
      className={`w-36 h-36 sm:w-44 sm:h-44 rounded-full bg-accent-green text-black
                 flex items-center justify-center
                 transition-all duration-300 shadow-2xl shadow-accent-green/40
                 ${
                   loading
                     ? 'cursor-wait opacity-90'
                     : 'cursor-pointer hover:scale-105 hover:bg-accent-green-hover animate-pulse-glow'
                 }`}
      aria-label={loading ? 'Chargement de l\'extrait' : 'Lancer l\'extrait'}
    >
      {loading ? (
        // Spinner : anneau noir qui tourne, le temps que l'audio se charge.
        <span
          className="block w-10 h-10 sm:w-12 sm:h-12 rounded-full border-4 border-black/25 border-t-black animate-spin"
          aria-hidden="true"
        />
      ) : (
        <span
          className="ml-2 sm:ml-3 block w-0 h-0
                     border-t-[22px] sm:border-t-[26px] border-t-transparent
                     border-b-[22px] sm:border-b-[26px] border-b-transparent
                     border-l-[34px] sm:border-l-[40px] border-l-black"
        />
      )}
    </button>
  )
}

/* ----- Layout de révélation : split pochette + titre + joueur ----- */
function RevealLayout({ track, result, attributedPlayer }) {
  const headlines = {
    correct: {
      label: 'Bonne réponse',
      color: 'text-accent-green',
      italicEnding: 'bravo.',
    },
    wrong: {
      label: 'Mauvaise réponse',
      color: 'text-danger',
      italicEnding: 'dommage.',
    },
    timeout: {
      label: 'Temps écoulé',
      color: 'text-danger',
      italicEnding: 'trop tard.',
    },
  }
  const h = headlines[result] || headlines.timeout
  const cover = track.album?.cover_big || track.album?.cover_medium

  return (
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 sm:gap-6 items-center">
      <motion.img
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.7, ease: EASE_OUT }}
        src={cover}
        alt=""
        className="col-span-1 sm:col-span-5 w-40 sm:w-full max-w-[220px] aspect-square rounded-xl object-cover shadow-2xl mx-auto sm:mx-0"
      />
      <div className="col-span-1 sm:col-span-7 text-center sm:text-left">
        <p className={`label mb-3 ${h.color}`}>
          {h.label}{' '}
          <span className="serif-italic normal-case tracking-normal">
            {h.italicEnding}
          </span>
        </p>
        <p className="font-display font-bold text-3xl sm:text-5xl leading-[0.95] tracking-tight break-words">
          {track.title}
        </p>
        <p className="mt-2 sm:mt-3 text-base sm:text-lg text-text-secondary">
          <span className="serif-italic">par</span> {track.artist.name}
        </p>
        {attributedPlayer && result !== 'timeout' && (
          <p className="mt-4 text-sm text-text-tertiary">
            <span className="serif-italic">attribuée à</span>{' '}
            <span className="font-medium text-text-primary">
              {attributedPlayer.name}
            </span>
            {result === 'correct' && (
              <span className="ml-2 text-accent-green font-semibold">
                +{POINTS_PER_CORRECT}
              </span>
            )}
          </p>
        )}
      </div>
    </div>
  )
}

/* ----- Carte QCM editorial : numéro Instrument Serif en fond + titre + artiste ----- */
function ChoiceCard({ index, track, onClick, hideSubtitle = false }) {
  return (
    <button
      onClick={onClick}
      className="
        group relative overflow-hidden text-left
        p-5 sm:p-6 rounded-2xl border transition-all duration-300
        bg-bg-card border-white/10 hover:border-accent-green hover:bg-bg-card/80
        cursor-pointer hover:scale-[1.02] active:scale-[0.98]
        min-h-[88px]
      "
    >
      {/* Hint clavier (desktop uniquement) — rappel discret de la touche
          numéro correspondante pour les joueurs qui jouent avec un clavier. */}
      <span
        className="hidden sm:inline-flex absolute top-3 right-3 items-center gap-1.5 label text-text-tertiary pointer-events-none"
        aria-hidden="true"
      >
        <span className="serif-italic normal-case tracking-normal">touche</span>
        <kbd className="px-1.5 py-0.5 border border-white/15 rounded text-text-secondary font-mono text-[10px] leading-none">
          {index}
        </kbd>
      </span>

      <p className="relative label text-text-tertiary mb-2">
        Proposition{' '}
        <span className="serif-italic normal-case tracking-normal">
          n°{index}
        </span>
      </p>
      <p className="relative font-display font-semibold text-base sm:text-lg text-text-primary leading-tight break-words">
        {track.title}
      </p>
      {!hideSubtitle && (
        <p className="relative text-sm text-text-secondary mt-1 truncate">
          {track.artist.name}
        </p>
      )}
    </button>
  )
}

/* ----- Carte joueur (phase attribution) — grande, tactile-friendly ----- */
function PlayerAttributeCard({ index, player, onClick }) {
  // Couleur assignée selon l'index pour différencier visuellement les joueurs
  const accent = PLAYER_COLORS[index - 1]

  return (
    <motion.button
      whileHover={{ scale: 1.04 }}
      whileTap={{ scale: 0.96 }}
      onClick={onClick}
      className="
        group relative overflow-hidden text-center
        p-4 sm:p-6 rounded-2xl border border-white/10
        bg-bg-card hover:bg-bg-elevated
        transition-colors duration-200 cursor-pointer
        min-h-[100px] sm:min-h-[140px]
        flex flex-col items-center justify-center gap-2
      "
    >
      {/* Hint clavier (desktop uniquement) — rappel de la touche pour
          attribuer la réponse à ce joueur (1-5). */}
      <span
        className="hidden sm:inline-flex absolute top-2 right-2 items-center gap-1 label text-text-tertiary pointer-events-none"
        aria-hidden="true"
      >
        <kbd className="px-1.5 py-0.5 border border-white/15 rounded text-text-secondary font-mono text-[10px] leading-none">
          {index}
        </kbd>
      </span>

      <span className={`serif-italic ${accent} text-sm`}>
        P.{String(index).padStart(2, '0')}
      </span>
      <span className="relative font-display font-bold text-lg sm:text-2xl text-text-primary leading-tight break-words px-1">
        {player.name}
      </span>
    </motion.button>
  )
}

/* ----- Scoreboard editorial (lecture seule maintenant — plus de buzz) ----- */
function Scoreboard({ players, attributedId }) {
  return (
    <div className="lg:sticky lg:top-8">
      <p className="label text-text-tertiary mb-3 sm:mb-4 border-b border-white/10 pb-3">
        Tableau{' '}
        <span className="serif-italic normal-case tracking-normal text-text-secondary">
          des scores
        </span>
      </p>

      <ul className="space-y-1">
        {players.map((p, i) => {
          const highlighted = p.id === attributedId
          return (
            <li
              key={p.id}
              className={`
                grid grid-cols-[auto_1fr_auto] items-baseline gap-3 px-3 py-2.5 rounded-lg
                transition-all duration-300
                ${
                  highlighted
                    ? 'bg-accent-green/15 border border-accent-green/50'
                    : 'hover:bg-white/[0.03]'
                }
              `}
            >
              <span className="serif-italic text-accent-green text-sm">
                P.{String(i + 1).padStart(2, '0')}
              </span>
              <span className="font-medium truncate">{p.name}</span>
              <span className="font-display font-bold text-lg sm:text-xl tabular-nums">
                <AnimatedNumber value={p.score} />
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/* ----- Nombre qui s'anime en count-up ----- */
function AnimatedNumber({ value }) {
  const [display, setDisplay] = useState(value)

  useEffect(() => {
    if (display === value) return
    const start = display
    const diff = value - start
    const duration = 700
    const t0 = performance.now()
    let rafId

    function frame(now) {
      const elapsed = now - t0
      const t = Math.min(1, elapsed / duration)
      const eased = 1 - Math.pow(1 - t, 3)
      setDisplay(Math.round(start + diff * eased))
      if (t < 1) rafId = requestAnimationFrame(frame)
    }
    rafId = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(rafId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  return <>{display}</>
}
