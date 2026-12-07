import { motion, AnimatePresence } from 'framer-motion'
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import {
  fetchPlayers,
  fetchRoom,
  leaveRoom,
  subscribeToRoom,
} from '../../realtime/roomService'
import {
  buildOnlineQuestions,
  startGame,
  getRound,
  submitAnswer,
  endRoundTimeout,
  getRoundResult,
  nextRound,
  replayGame,
  saveMyOnlineGame,
} from '../../realtime/onlineGameService'
import { playCorrect, playWrong, playTick } from '../../utils/sounds'
import { EASE_OUT, pageTransition } from '../../utils/motion'
import { QUESTION_TIME_S, SAMPLE_DURATION_S } from '../../utils/gameRules'
import SoundBars from '../ui/SoundBars'
import {
  canDecodeClip,
  ensureAudioRunning,
  getClipAnalyser,
  playClipAt,
  prefetchClipFile,
  preloadClip,
  unlockAudio,
} from '../../utils/syncedAudio'

/*
  OnlineGame — boucle de jeu EN LIGNE (chacun sur son écran).
  ---------------------------------------------------------------------------
  Tous les signaux live viennent de la table `rooms` (manche en cours, manche
  révélée, statut), lue en temps réel. Le scoring est tranché côté serveur.

  Lecture SYNCHRONISÉE : à chaque manche, le premier joueur qui appuie sur
  « Lancer l'extrait » programme un départ commun ; l'extrait démarre au même
  instant sur tous les appareils (voir schedulePlayback). Le chrono part de ce
  départ commun. La manche se termine dans
  trois cas, tous tranchés côté serveur : quelqu'un trouve (1er bon buzz), tous
  les joueurs ont répondu sans trouver (clôture anticipée, personne ne peut plus
  marquer), ou le temps est écoulé — auquel cas n'importe quel joueur peut la
  clore, pas seulement l'hôte.

  Phases (déduites de l'état serveur) :
   - preparing : l'HÔTE construit les questions (Deezer) puis lance la partie
   - playing   : « Lancer l'extrait » → audio + 4 propositions ; on buzz
   - reveal    : bonne réponse + gagnant + scores ; l'hôte enchaîne
   - finished  : podium
*/

const SAMPLE_MS = SAMPLE_DURATION_S * 1000
const QUESTION_S = QUESTION_TIME_S
// Délai entre l'appui et le départ commun : le temps que le signal arrive
// chez les autres. Il s'allonge avec la lenteur du réseau mesurée (voir
// computeLead), dans ces bornes.
const LEAD_MIN_MS = 600
const LEAD_MAX_MS = 2500
// Attente maximale que l'extrait soit prêt chez tous les joueurs avant le départ.
const READY_TIMEOUT_MS = 8000
// Au-delà de ce retard sur le départ commun, un appareil joue l'extrait en
// entier (décalé) plutôt que d'en perdre le début, voire tout.
const LATE_RESTART_MS = 1500
// Écart toléré entre la lecture d'un appareil et la position commune.
const DRIFT_TOLERANCE_S = 0.2
// Calage de l'horloge sur celle de l'hôte : rafale au début, puis une mesure
// régulière pendant toute la partie (un réseau mauvais au début ne fausse
// plus tout le reste de la partie).
const CLOCK_PINGS = 6
const CLOCK_PING_INTERVAL_MS = 5000
// Manches préparées à l'avance : la prochaine est décodée, les suivantes
// seulement téléchargées (léger en mémoire).
const PREFETCH_ROUNDS = 3

export default function OnlineGame({ room: initialRoom, hostConfig, onExit, onBackToLobby }) {
  const { user, playerId } = useAuth()

  const [room, setRoom] = useState(initialRoom)
  const [players, setPlayers] = useState([])
  const [round, setRound] = useState(null) // { round_number, total, choices, audio }
  const [result, setResult] = useState(null) // reveal
  const [myAnswer, setMyAnswer] = useState(null) // null | 'pending' | 'correct' | 'wrong'
  const [hasPlayed, setHasPlayed] = useState(false) // ce joueur a lancé l'extrait
  const [armed, setArmed] = useState(false) // le son a été « activé » sur cet appareil
  const [sampleLive, setSampleLive] = useState(false) // l'extrait est en train de jouer
  const [waitingOthers, setWaitingOthers] = useState(false) // départ en attente des autres
  // Son de la manche sur cet appareil : 'idle' | 'loading' (extrait en chargement)
  // | 'ready' (départ imminent) | 'live' (le son sort, le chrono tourne)
  const [soundStatus, setSoundStatus] = useState('idle')
  const [timeLeft, setTimeLeft] = useState(QUESTION_S)
  const [prepError, setPrepError] = useState('')

  const isHost = playerId && room.host_id === playerId

  const audioRef = useRef(null)
  const sampleTimerRef = useRef(null)
  const countdownRef = useRef(null)
  const preparedRef = useRef(false)
  const savedRef = useRef(false)
  const gameStartedRef = useRef(false) // a-t-on déjà vu la partie démarrer ?
  const sendPlayRef = useRef(null) // pour diffuser le signal « play » aux autres
  const onPlayRef = useRef(() => {}) // toujours pointé sur le handler le plus récent
  const deadlineRef = useRef(0) // fin du chrono de la manche (timestamp), 0 = pas lancé
  const lastTickRef = useRef(QUESTION_S) // dernière seconde jouée (évite les tics en double)
  const answeredRef = useRef(false) // ce joueur a déjà répondu à la manche
  const roundRef = useRef(null) // manche chargée (miroir de `round` pour les timers)
  const loadRoundRef = useRef(() => {}) // loadRound le plus récent (pour le poll)
  const playbackRef = useRef(null) // départ programmé : { round, startAt (heure hôte) }
  const pendingPlayRef = useRef(null) // dernier départ annoncé par un autre joueur
  const startTimerRef = useRef(null)
  const elementTimerRef = useRef(null) // départ de la balise <audio> (secours)
  const liveRef = useRef(false) // balise <audio> : l'extrait est en cours
  const stopClipRef = useRef(() => {}) // arrête l'extrait Web Audio en cours
  const elementUrlRef = useRef(null) // fichier chargé dans la balise <audio>
  const sendClockRef = useRef(null)
  const onClockRef = useRef(() => {})
  const onReadyRef = useRef(() => {})
  const sendAudioPlanRef = useRef(() => {})
  // Écart entre l'horloge de l'hôte et la nôtre (ms), et trajet de la mesure retenue.
  const clockOffsetRef = useRef(0)
  const clockRoundTripRef = useRef(Infinity)
  const roundTripsRef = useRef([]) // derniers allers-retours mesurés (ms)
  // Joueurs dont l'extrait est prêt, par manche : Map(round → Map(userId → aller-retour))
  const readyRef = useRef(new Map())
  const playersRef = useRef([]) // miroir de `players` pour les attentes asynchrones
  const waitingRef = useRef(false)
  // Liens audio de toutes les manches (index 0 = manche 1), envoyés par l'hôte :
  // uniquement les fichiers, jamais les titres, propositions ou réponses.
  const audioPlanRef = useRef(null)
  const soundStartRef = useRef(0) // instant local où l'extrait démarre sur cet appareil

  const hostNow = () => Date.now() + clockOffsetRef.current
  const toLocalTime = (hostTime) => hostTime - clockOffsetRef.current
  playersRef.current = players

  // Aller-retour typique de cet appareil vers l'hôte (médiane des dernières mesures).
  function myRoundTrip() {
    const samples = [...roundTripsRef.current].sort((a, b) => a - b)
    return samples.length ? samples[samples.length >> 1] : null
  }

  function clearTimers() {
    clearTimeout(sampleTimerRef.current)
    clearTimeout(startTimerRef.current)
    clearTimeout(elementTimerRef.current)
    clearInterval(countdownRef.current)
  }

  // --- Abonnement live (room + joueurs) + sync initiale + préparation hôte ---
  useEffect(() => {
    fetchRoom(initialRoom.id).then((r) => r && setRoom(r)).catch(() => {})
    fetchPlayers(initialRoom.id).then(setPlayers).catch(() => {})

    const { unsubscribe, sendPlay, sendClock } = subscribeToRoom(initialRoom.id, {
      onRoom: setRoom,
      onPlayers: setPlayers,
      // Un joueur a lancé l'extrait → on programme le même départ ici.
      onPlay: (payload) => onPlayRef.current(payload),
      onClock: (payload) => onClockRef.current(payload),
      onReady: () => onReadyRef.current(),
    })
    sendPlayRef.current = sendPlay
    sendClockRef.current = sendClock

    // Filet de sécurité : si un événement Realtime est manqué (mise en veille de
    // l'écran, réseau mobile instable…), on resynchronise l'état du salon. Comme
    // les effets ne se déclenchent que si les valeurs changent vraiment, ce poll
    // est sans effet quand tout est déjà à jour.
    const pollId = setInterval(() => {
      fetchRoom(initialRoom.id)
        .then((r) => {
          if (!r) return
          setRoom(r)
          // Manche en cours pas (ou mal) chargée ici : on retente.
          if (
            r.status === 'playing' &&
            !r.round_revealed &&
            roundRef.current?.round_number !== r.current_round
          ) {
            loadRoundRef.current(r.current_round)
          }
          // Second filet : si le chrono est écoulé mais que la manche est
          // toujours ouverte (appel précédent perdu, timer étranglé par le
          // navigateur), on redemande la clôture. Le serveur refuse tant que
          // le temps n'est pas réellement écoulé, et ne fait rien si la manche
          // est déjà révélée.
          if (
            r.status === 'playing' &&
            !r.round_revealed &&
            deadlineRef.current &&
            Date.now() > deadlineRef.current
          ) {
            endRoundTimeout(initialRoom.id).catch(() => {})
          }
        })
        .catch(() => {})
      fetchPlayers(initialRoom.id).then(setPlayers).catch(() => {})
    }, 4000)

    // Calage d'horloge continu (les joueurs, pas l'hôte : il est la référence).
    const clockId = setInterval(() => onReadyRef.current(1), CLOCK_PING_INTERVAL_MS)

    // L'hôte qui arrive avec une config construit les questions et lance.
    if (hostConfig && !preparedRef.current) {
      preparedRef.current = true
      ;(async () => {
        try {
          const questions = await buildOnlineQuestions(hostConfig)
          await startGame(initialRoom.id, hostConfig, questions)
          // Les autres joueurs peuvent télécharger les extraits à l'avance.
          audioPlanRef.current = questions.map((q) => q.audio)
          sendAudioPlanRef.current()
          prefetchUpcoming(1)
        } catch (err) {
          setPrepError(err.message || 'Impossible de lancer la partie.')
        }
      })()
    }

    return () => {
      unsubscribe()
      clearInterval(pollId)
      clearInterval(clockId)
      clearTimers()
      stopClipRef.current()
      if (audioRef.current) audioRef.current.pause()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // --- Réagit aux changements d'état du salon ---
  useEffect(() => {
    if (room.status === 'finished') {
      clearTimers()
      stopSample()
      if (!savedRef.current) {
        savedRef.current = true
        // Seuls les comptes ont un historique : un invité ne sauvegarde rien.
        if (user) saveMyOnlineGame({ room, players, userId: user.id })
      }
      return
    }

    // Retour en lobby APRÈS une partie = l'hôte a relancé (« Rejouer ») → on
    // ramène tout le monde dans le lobby (sans sortir du salon).
    if (room.status === 'lobby') {
      if (gameStartedRef.current) {
        clearTimers()
        stopSample()
        onBackToLobby && onBackToLobby()
      }
      return
    }

    if (room.status !== 'playing') return
    gameStartedRef.current = true

    if (room.round_revealed) {
      // Reveal : stop audio/chrono + on récupère bonne réponse + gagnant + scores.
      clearTimers()
      deadlineRef.current = 0
      stopSample()
      getRoundResult(room.id)
        .then((res) => {
          if (!res) return
          setResult(res)
          if (res.winner_user_id === playerId) playCorrect()
          else if (!res.winner_user_id) playWrong()
        })
        .catch(() => {})
    } else {
      // Nouvelle manche : on oublie l'ancienne (extrait compris) AVANT de
      // charger la nouvelle. Le bouton « Lancer l'extrait » n'apparaît qu'une
      // fois la bonne manche reçue : sinon on lançait l'ancien son, coupé net
      // à l'arrivée du nouveau fichier.
      clearTimers()
      stopSample()
      deadlineRef.current = 0
      playbackRef.current = null
      answeredRef.current = false
      lastTickRef.current = QUESTION_S
      roundRef.current = null
      setRound(null)
      setResult(null)
      setMyAnswer(null)
      setHasPlayed(false)
      setSoundStatus('idle')
      setTimeLeft(QUESTION_S)
      loadRound(room.current_round)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.status, room.current_round, room.round_revealed])

  // Charge la manche demandée (choix + audio). En cas d'échec, le poll de 4 s
  // retente : un appareil ne reste plus bloqué sur l'ancienne manche.
  function loadRound(roundNumber) {
    getRound(room.id)
      .then((r) => {
        if (!r || r.round_number !== roundNumber) return
        if (roundRef.current?.round_number === roundNumber) return
        roundRef.current = r
        setRound(r)
        // Téléchargé et décodé tout de suite : prêt bien avant le départ.
        // Une fois prêt (ou en échec : inutile de faire attendre les autres),
        // on le signale à tous.
        if (r.audio && canDecodeClip(r.audio)) {
          preloadClip(r.audio)
            .catch(() => {})
            .finally(() => announceReady(roundNumber))
        } else {
          if (r.audio && audioRef.current) {
            elementUrlRef.current = r.audio
            audioRef.current.src = r.audio
            audioRef.current.load()
          }
          announceReady(roundNumber)
        }
        prefetchUpcoming(roundNumber)
        // Un joueur a lancé l'extrait pendant qu'on chargeait : on le rejoint.
        const pending = pendingPlayRef.current
        if (pending && pending.round === roundNumber && armed) {
          schedulePlayback(pending.startAt)
        }
      })
      .catch(() => {})
  }
  loadRoundRef.current = loadRound

  // Prépare les manches suivantes pendant qu'on joue la manche `roundNumber`.
  function prefetchUpcoming(roundNumber) {
    const plan = audioPlanRef.current
    if (!plan || !roundNumber) return
    for (let i = 1; i <= PREFETCH_ROUNDS; i++) {
      const url = plan[roundNumber - 1 + i]
      if (!url || !canDecodeClip(url)) continue
      if (i === 1) preloadClip(url).catch(() => {})
      else prefetchClipFile(url).catch(() => {})
    }
  }

  // L'hôte diffuse la liste des fichiers audio de la partie.
  sendAudioPlanRef.current = () => {
    if (!isHost || !audioPlanRef.current || !sendClockRef.current) return
    sendClockRef.current({ type: 'plan', audios: audioPlanRef.current })
  }

  // Chrono local (pression + clôture de la manche quand le temps est écoulé).
  //
  // Le temps restant est recalculé depuis une ÉCHÉANCE absolue (la même pour
  // tous : départ commun + 15 s) plutôt que décrémenté d'une unité par tick :
  // quand le navigateur ralentit les timers (onglet en arrière-plan, écran en
  // veille sur mobile), un compteur décrémenté prendrait du retard.
  function beginCountdown(deadline) {
    clearInterval(countdownRef.current)
    deadlineRef.current = deadline
    lastTickRef.current = QUESTION_S
    countdownRef.current = setInterval(() => {
      const left = Math.min(
        QUESTION_S,
        Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000))
      )
      // Le tic-tac s'arrête dès qu'on a répondu : on ne peut plus rien faire.
      if (left > 0 && left !== lastTickRef.current && !answeredRef.current) {
        playTick(left <= 5)
      }
      lastTickRef.current = left
      setTimeLeft(left)
      if (left === 0) {
        clearInterval(countdownRef.current)
        // N'importe quel joueur peut clore la manche (le serveur vérifie que le
        // temps est bien écoulé). Avant, seul l'hôte le pouvait : s'il ne lançait
        // pas l'extrait ou mettait son écran en veille, la partie restait figée.
        endRoundTimeout(room.id).catch(() => {})
      }
    }, 250)
  }

  /*
    Lecture synchronisée
    -------------------------------------------------------------------------
    Celui qui appuie sur « Lancer l'extrait » ne démarre pas tout de suite : il
    attend que l'extrait soit prêt chez tous, puis annonce un départ commun un
    peu plus tard (délai adapté au réseau), en heure de l'hôte. Chacun
    démarre l'extrait à cet instant :
     - extraits Deezer : décodés à l'avance (dès l'arrivée de la manche) et
       démarrés à l'instant exact sur l'horloge audio (utils/syncedAudio) ;
     - autres (Otaku) : balise <audio>, lancée au top puis recalée si besoin.
    Un appareil en retard rattrape la position commune au lieu de repartir
    du début.
  */
  function schedulePlayback(startAt) {
    const r = roundRef.current
    if (!r || room.round_revealed) return

    // Deux joueurs ont appuyé presque en même temps : le départ le plus tôt gagne.
    const current = playbackRef.current
    if (current && current.round === r.round_number && current.startAt <= startAt) return
    playbackRef.current = { round: r.round_number, startAt }
    setHasPlayed(true)
    setSoundStatus('loading')
    playCurrent()
  }

  // Instant (local) où l'extrait doit démarrer sur cet appareil : le départ
  // commun, ou tout de suite s'il est déjà trop loin (extrait arrivé en retard)
  // pour que le joueur l'entende en entier.
  function soundStartFor(playback) {
    const commonStart = toLocalTime(playback.startAt)
    return Date.now() - commonStart > LATE_RESTART_MS ? Date.now() + 100 : commonStart
  }

  // Le chrono et la fin de l'extrait partent du moment où le son SORT sur cet
  // appareil, pas de l'appui : un extrait encore en chargement ne fait plus
  // perdre de temps de réponse.
  function startRoundClock(soundStart, playback) {
    soundStartRef.current = soundStart
    setSoundStatus('ready')
    clearTimeout(startTimerRef.current)
    startTimerRef.current = setTimeout(() => {
      if (playbackRef.current !== playback) return
      setSoundStatus('live')
      setSampleLive(true)
      beginCountdown(soundStart + QUESTION_S * 1000)
    }, Math.max(0, soundStart - Date.now()))
    clearTimeout(sampleTimerRef.current)
    sampleTimerRef.current = setTimeout(stopSample, Math.max(0, soundStart + SAMPLE_MS - Date.now()))
  }

  // (Re)lance le son du départ programmé.
  function playCurrent() {
    const r = roundRef.current
    const playback = playbackRef.current
    if (!r || !playback || playback.round !== r.round_number) return
    if (!r.audio) {
      startRoundClock(toLocalTime(playback.startAt), playback) // pas d'extrait : on joue quand même
      return
    }

    if (canDecodeClip(r.audio)) {
      preloadClip(r.audio)
        // Réseau instable : une seconde tentative avant le plan B.
        .catch(() => preloadClip(r.audio))
        .then(async (buffer) => {
          if (playbackRef.current !== playback) return // départ remplacé entre-temps
          if (!(await ensureAudioRunning())) {
            setArmed(false) // le téléphone a coupé l'audio : il faut un toucher
            return
          }
          if (playbackRef.current !== playback) return
          stopClipRef.current()
          const soundStart = soundStartFor(playback)
          stopClipRef.current = playClipAt(buffer, soundStart, SAMPLE_DURATION_S)
          startRoundClock(soundStart, playback)
        })
        .catch(() => playWithElement(r.audio, playback))
    } else {
      playWithElement(r.audio, playback)
    }
  }

  // Secours : balise <audio> (Otaku, ou extrait impossible à décoder).
  function playWithElement(url, playback) {
    const audio = audioRef.current
    if (!audio) return
    if (elementUrlRef.current !== url) {
      elementUrlRef.current = url
      audio.src = url
      audio.load()
    }
    const soundStart = soundStartFor(playback)
    startRoundClock(soundStart, playback)
    clearTimeout(elementTimerRef.current)
    elementTimerRef.current = setTimeout(() => {
      if (playbackRef.current !== playback) return
      liveRef.current = true
      audio.currentTime = Math.max(0, (Date.now() - soundStart) / 1000)
      Promise.resolve(audio.play()).catch(() => setArmed(false))
    }, Math.max(0, soundStart - Date.now()))
  }

  // Balise <audio> : recale la lecture si elle s'écarte de la position commune
  // (coupure réseau, téléphone plus lent).
  function alignElement() {
    const audio = audioRef.current
    const playback = playbackRef.current
    if (!audio || !playback || !liveRef.current || audio.seeking) return
    const expected = (Date.now() - soundStartRef.current) / 1000
    if (expected >= SAMPLE_DURATION_S) return stopSample()
    if (Math.abs(audio.currentTime - expected) > DRIFT_TOLERANCE_S) {
      audio.currentTime = Math.max(0, expected)
    }
  }

  function stopSample() {
    liveRef.current = false
    setSampleLive(false)
    clearTimeout(startTimerRef.current)
    clearTimeout(elementTimerRef.current)
    stopClipRef.current()
    stopClipRef.current = () => {}
    if (audioRef.current) audioRef.current.pause()
  }

  // « Activer le son » : un geste du joueur débloque l'audio sur cet appareil
  // (requis sur mobile), pour que les départs lancés par les autres jouent.
  function armAudio() {
    unlockAudio()
    // Balise <audio> (mode Otaku) : une lecture pendant le geste la débloque.
    const audio = audioRef.current
    if (audio && elementUrlRef.current && audio.paused) {
      audio.muted = true
      Promise.resolve(audio.play())
        .then(() => {
          if (!liveRef.current) audio.pause()
          audio.muted = false
        })
        .catch(() => {
          audio.muted = false
        })
    }
    setArmed(true)

    const r = roundRef.current
    if (!r) return
    // Son coupé en pleine manche : on reprend à la position commune.
    if (playbackRef.current?.round === r.round_number) {
      playCurrent()
      return
    }
    // Un extrait est déjà lancé par un autre joueur : on le rejoint.
    const pending = pendingPlayRef.current
    if (pending && pending.round === r.round_number) schedulePlayback(pending.startAt)
  }

  // Tap local sur « Lancer l'extrait » → départ commun annoncé à tous.
  async function handlePlayClick() {
    const r = roundRef.current
    if (!r || playbackRef.current || waitingRef.current) return
    unlockAudio() // geste du joueur : on en profite pour (re)débloquer l'audio
    // Quelqu'un a déjà lancé cette manche : on rejoint son départ.
    const pending = pendingPlayRef.current
    if (pending && pending.round === r.round_number) {
      schedulePlayback(pending.startAt)
      return
    }

    // On attend que l'extrait soit prêt chez tout le monde (réseau lent)…
    waitingRef.current = true
    setWaitingOthers(true)
    await waitForPlayersReady(r.round_number)
    waitingRef.current = false
    setWaitingOthers(false)
    // … pendant ce temps, un autre joueur a pu lancer, ou la manche changer.
    if (playbackRef.current || roundRef.current !== r) return

    const startAt = hostNow() + computeLead(r.round_number)
    schedulePlayback(startAt)
    if (sendPlayRef.current) sendPlayRef.current({ round: r.round_number, startAt })
  }

  // Signale aux autres que l'extrait de la manche est prêt sur cet appareil,
  // avec l'aller-retour réseau mesuré (pour adapter le délai de départ).
  function announceReady(roundNumber) {
    markReady(roundNumber, playerId, myRoundTrip())
    if (sendClockRef.current && playerId) {
      sendClockRef.current({ type: 'ready', round: roundNumber, from: playerId, rtt: myRoundTrip() })
    }
  }

  function markReady(roundNumber, userId, roundTrip) {
    if (!userId) return
    if (!readyRef.current.has(roundNumber)) readyRef.current.set(roundNumber, new Map())
    readyRef.current.get(roundNumber).set(userId, roundTrip ?? null)
    // On ne garde que les manches récentes.
    for (const key of readyRef.current.keys()) {
      if (key < roundNumber - 1) readyRef.current.delete(key)
    }
  }

  // Résout quand tous les joueurs du salon ont l'extrait prêt, ou au bout de
  // READY_TIMEOUT_MS (un appareil muet ne bloque pas la partie).
  function waitForPlayersReady(roundNumber) {
    // Les messages « prêt » ont pu être manqués : on redemande.
    if (sendClockRef.current) sendClockRef.current({ type: 'ready?', round: roundNumber })
    const allReady = () => {
      const ready = readyRef.current.get(roundNumber)
      return playersRef.current.every((p) => ready?.has(p.user_id))
    }
    return new Promise((resolve) => {
      const deadline = Date.now() + READY_TIMEOUT_MS
      const check = () => {
        if (allReady() || Date.now() > deadline) resolve()
        else setTimeout(check, 100)
      }
      check()
    })
  }

  // Délai avant le départ commun, selon le joueur le plus lent du salon : son
  // aller-retour vers l'hôte couvre largement le trajet du signal de départ.
  function computeLead(roundNumber) {
    const reported = [...(readyRef.current.get(roundNumber)?.values() ?? [])]
    const roundTrips = [...reported, myRoundTrip()].filter((v) => typeof v === 'number')
    const slowest = roundTrips.length ? Math.max(...roundTrips) : 0
    return Math.min(LEAD_MAX_MS, Math.max(LEAD_MIN_MS, Math.round(slowest * 1.2 + 300)))
  }

  // Handler du signal distant (réassigné à chaque rendu → toujours à jour).
  onPlayRef.current = (payload) => {
    if (!payload || typeof payload.startAt !== 'number') return
    const known = pendingPlayRef.current
    if (!known || known.round !== payload.round || payload.startAt < known.startAt) {
      pendingPlayRef.current = { round: payload.round, startAt: payload.startAt }
    }
    // Manche pas encore chargée ici : loadRound la rejoindra à l'arrivée.
    if (!roundRef.current || roundRef.current.round_number !== payload.round) return
    if (!armed || room.round_revealed) return
    schedulePlayback(payload.startAt)
  }

  // Calage d'horloge : l'hôte répond aux « ping » des joueurs avec son heure.
  // Chaque joueur garde la mesure au trajet le plus court (la plus fiable).
  onClockRef.current = (payload) => {
    if (!payload) return
    if (payload.type === 'ping' && isHost && sendClockRef.current) {
      sendClockRef.current({ type: 'pong', to: payload.from, t0: payload.t0, hostTime: Date.now() })
    } else if (payload.type === 'pong' && payload.to === playerId) {
      const t1 = Date.now()
      const roundTrip = t1 - payload.t0
      roundTripsRef.current = [...roundTripsRef.current.slice(-9), roundTrip]
      if (roundTrip < clockRoundTripRef.current) {
        clockRoundTripRef.current = roundTrip
        clockOffsetRef.current = payload.hostTime - (payload.t0 + t1) / 2
      }
    } else if (payload.type === 'ready') {
      markReady(payload.round, payload.from, payload.rtt)
    } else if (payload.type === 'ready?') {
      // Un joueur va lancer : on lui redit si notre extrait est prêt.
      if (readyRef.current.get(payload.round)?.has(playerId)) announceReady(payload.round)
    } else if (payload.type === 'plan' && !isHost && Array.isArray(payload.audios)) {
      audioPlanRef.current = payload.audios
      prefetchUpcoming(roundRef.current?.round_number ?? room.current_round ?? 1)
    } else if (payload.type === 'plan?') {
      // Un joueur arrivé en cours de route (ou qui a raté la liste) la redemande.
      sendAudioPlanRef.current()
    }
  }

  // Mesures d'horloge : une rafale à la connexion, puis une par intervalle.
  onReadyRef.current = (count = CLOCK_PINGS) => {
    if (isHost || !playerId || !sendClockRef.current) return
    // Connexion (ou liste toujours manquante) : on demande les fichiers à l'hôte.
    if (!audioPlanRef.current) sendClockRef.current({ type: 'plan?' })
    for (let i = 0; i < count; i++) {
      setTimeout(() => {
        sendClockRef.current?.({ type: 'ping', from: playerId, t0: Date.now() })
      }, i * 300)
    }
  }

  async function handleBuzz(choice) {
    if (myAnswer || room.round_revealed) return
    setMyAnswer('pending')
    answeredRef.current = true
    try {
      const res = await submitAnswer(room.id, choice.id)
      setMyAnswer(res.is_correct ? 'correct' : 'wrong')
      if (!res.is_correct) playWrong()
    } catch {
      setMyAnswer(null) // ex : "déjà répondu" / "trop tard" — on relâche
      answeredRef.current = false
    }
  }

  async function handleNext() {
    try {
      await nextRound(room.id)
    } catch {}
  }

  async function handleExit() {
    try {
      await leaveRoom(room.id)
    } catch {}
    onExit()
  }

  // Masque l'artiste pendant les propositions (Otaku + Multi-artistes) ; il est
  // révélé au reveal. En multi, sinon reconnaître la voix rendrait la manche triviale.
  const hideSubtitle = room.mode === 'otaku' || room.mode === 'multi'
  const ranked = [...players].sort((a, b) => b.score - a.score)
  const answerLocked = !!myAnswer || room.round_revealed

  return (
    <motion.main
      key="online_game"
      {...pageTransition}
      className="relative min-h-screen w-full overflow-hidden px-4 sm:px-10 py-6 sm:py-8"
    >
      <audio
        ref={audioRef}
        preload="auto"
        onPlaying={alignElement}
        onTimeUpdate={alignElement}
      />

      {/* En-tête : manche + quitter */}
      <header className="relative z-10 flex items-start justify-between gap-4">
        <div>
          <p className="label text-text-tertiary">Manche</p>
          <p className="font-display font-bold text-2xl sm:text-4xl leading-none mt-1 tabular-nums">
            <span className="text-text-primary">
              {String(round?.round_number || room.current_round || 1).padStart(2, '0')}
            </span>
            <span className="serif-italic text-text-tertiary text-lg sm:text-2xl mx-2">/</span>
            <span className="text-text-tertiary">{String(round?.total || room.rounds || 0).padStart(2, '0')}</span>
          </p>
        </div>
        <button onClick={handleExit} className="btn-back">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
          Quitter
        </button>
      </header>

      <div className="relative z-10 mt-8 grid grid-cols-12 gap-6">
        {/* Colonne principale */}
        <section className="col-span-12 lg:col-span-8">
          {/* Préparation (hôte) / chargement de la 1re manche */}
          {room.status !== 'finished' && !round && !result && (
            <CenteredBlock
              title={prepError ? 'Oups' : 'Préparation'}
              subtitle={
                prepError ||
                (room.status === 'playing' ? 'Chargement de la manche…' : 'On construit la partie…')
              }
            />
          )}

          <AnimatePresence mode="wait">
            {/* PHASE PLAYING */}
            {room.status === 'playing' && !room.round_revealed && round && (
              <motion.div
                key="playing"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.4, ease: EASE_OUT }}
              >
                {!armed && !hasPlayed ? (
                  /* Activation du son (une fois par appareil) : débloque l'audio
                     pour que la lecture déclenchée à distance fonctionne sur mobile. */
                  <div className="flex flex-col items-center py-10">
                    <button
                      onClick={armAudio}
                      className="px-8 py-4 rounded-full bg-accent-green text-bg-primary font-display font-medium text-lg
                                 cursor-pointer hover:scale-105 transition-transform shadow-2xl shadow-accent-green/30"
                    >
                      Activer le son
                    </button>
                    <p className="mt-6 max-w-[300px] text-center label text-text-tertiary">
                      Une fois, pour entendre les extraits
                    </p>
                  </div>
                ) : !hasPlayed ? (
                  /* Lancer l'extrait : joue ici ET chez les autres joueurs */
                  <div className="flex flex-col items-center py-10">
                    <button
                      onClick={handlePlayClick}
                      disabled={waitingOthers}
                      className="w-36 h-36 sm:w-40 sm:h-40 rounded-full bg-accent-green text-black
                                 flex items-center justify-center cursor-pointer disabled:cursor-wait
                                 hover:scale-105 transition-transform shadow-2xl shadow-accent-green/40"
                      aria-label="Lancer l'extrait"
                    >
                      {waitingOthers ? (
                        <span
                          className="block w-10 h-10 rounded-full border-4 border-black/25 border-t-black animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <span className="ml-2 block w-0 h-0 border-t-[22px] border-t-transparent
                                         border-b-[22px] border-b-transparent border-l-[34px] border-l-black" />
                      )}
                    </button>
                    <p className="mt-6 label text-text-tertiary">
                      {waitingOthers ? 'Synchronisation des joueurs…' : "Lancer l'extrait"}
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Le téléphone a coupé l'audio (écran verrouillé…) : un
                        toucher le relance à la position commune. */}
                    {!armed && (
                      <div className="flex justify-center mb-6">
                        <button onClick={armAudio} className="btn-primary bg-accent-green text-bg-primary w-full sm:w-auto">
                          Activer le son
                        </button>
                      </div>
                    )}

                    {/* Barres aux couleurs du logo (suivent l'extrait) + chrono */}
                    <div className="flex items-center justify-center gap-5 sm:gap-6 mb-8">
                      <SoundBars
                        analyser={round.audio && canDecodeClip(round.audio) ? getClipAnalyser() : null}
                        active={sampleLive}
                        className="h-12 sm:h-14"
                      />
                      {/* Le chrono n'apparaît qu'une fois le son lancé ici. */}
                      {soundStatus === 'live' ? (
                        <span
                          className={`font-display font-bold text-6xl sm:text-7xl tabular-nums ${
                            timeLeft <= 5 ? 'text-danger' : 'text-text-primary'
                          }`}
                        >
                          {timeLeft}
                        </span>
                      ) : (
                        <span className="label text-text-secondary w-32">
                          {soundStatus === 'ready' ? 'Ça commence…' : "Chargement de l'extrait…"}
                        </span>
                      )}
                    </div>

                    <p className="text-center label text-text-tertiary mb-6">
                      {myAnswer === 'wrong'
                        ? 'Raté — attends la révélation'
                        : myAnswer === 'correct'
                          ? 'Bonne réponse !'
                          : 'Tape la bonne proposition'}
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                      {round.choices.map((choice, i) => (
                        <button
                          key={`${choice.id}-${i}`}
                          onClick={() => handleBuzz(choice)}
                          disabled={answerLocked}
                          className="group relative overflow-hidden text-left p-5 rounded-2xl border transition-all duration-300
                                     bg-bg-card border-white/10 enabled:hover:border-accent-green enabled:hover:bg-bg-card/80
                                     enabled:cursor-pointer enabled:hover:scale-[1.02] disabled:opacity-50 min-h-[84px]"
                        >
                          <p className="relative font-display font-semibold text-base sm:text-lg text-text-primary leading-tight">
                            {choice.title}
                          </p>
                          {!hideSubtitle && (
                            <p className="relative text-sm text-text-secondary mt-1 truncate">
                              {choice.artist?.name}
                            </p>
                          )}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </motion.div>
            )}

            {/* PHASE REVEAL */}
            {room.status === 'playing' && room.round_revealed && result && (
              <motion.div
                key="reveal"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                transition={{ duration: 0.5, ease: EASE_OUT }}
              >
                <RevealBlock result={result} />
                <div className="mt-10">
                  {isHost ? (
                    <button onClick={handleNext} className="btn-primary bg-accent-green text-bg-primary">
                      {result.is_last ? 'Voir le classement' : 'Manche suivante'}
                    </button>
                  ) : (
                    <p className="text-text-tertiary text-sm">
                      <span className="serif-italic">en attente —</span> l'hôte continue…
                    </p>
                  )}
                </div>
              </motion.div>
            )}

            {/* PHASE FINISHED — podium */}
            {room.status === 'finished' && (
              <motion.div
                key="finished"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, ease: EASE_OUT }}
              >
                <p className="label text-accent-green mb-3">
                  Partie terminée
                </p>
                <h1 className="font-display font-extrabold text-[44px] sm:text-[72px] leading-none tracking-[-0.03em] mb-8">
                  Le <span className="serif-italic text-accent-green">podium.</span>
                </h1>
                <ul className="space-y-2 max-w-lg">
                  {ranked.map((p, i) => (
                    <li
                      key={p.id}
                      className={`flex items-baseline gap-4 border-b border-white/10 pb-3 ${
                        i === 0 ? 'text-accent-green' : 'text-text-primary'
                      }`}
                    >
                      <span className="serif-italic text-2xl w-10">{i + 1}</span>
                      <span className="flex-1 font-display font-bold text-xl truncate">{p.username}</span>
                      <span className="font-display font-bold text-xl tabular-nums">{p.score}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-10 flex flex-col sm:flex-row gap-6 sm:items-center">
                  {isHost ? (
                    <button
                      onClick={() => replayGame(room.id).catch(() => {})}
                      className="btn-primary bg-accent-green text-bg-primary"
                    >
                      Rejouer
                    </button>
                  ) : (
                    <p className="text-text-tertiary text-sm">
                      <span className="serif-italic">en attente —</span> l'hôte peut relancer une partie…
                    </p>
                  )}
                  <button
                    onClick={handleExit}
                    className="cursor-pointer text-text-secondary hover:text-text-primary text-sm underline underline-offset-4 decoration-white/20"
                  >
                    Quitter le salon
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {/* Scoreboard live */}
        <aside className="col-span-12 lg:col-span-4">
          <p className="label text-text-tertiary mb-4 border-b border-white/10 pb-3">
            Scores{' '}
            <span className="serif-italic normal-case tracking-normal text-text-secondary">en direct</span>
          </p>
          <ul className="space-y-1">
            {ranked.map((p, i) => (
              <li
                key={p.id}
                className={`flex items-baseline gap-3 px-3 py-2 rounded-lg ${
                  playerId && p.user_id === playerId ? 'bg-white/[0.04]' : ''
                }`}
              >
                <span className="serif-italic text-accent-green text-sm w-5">{i + 1}</span>
                <span className="flex-1 font-medium truncate">{p.username}</span>
                <span className="font-display font-bold tabular-nums">{p.score}</span>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </motion.main>
  )
}

/* ----- Blocs réutilisés ----- */
function CenteredBlock({ title, subtitle }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-20">
      <h2 className="font-display font-bold text-4xl mb-3 tracking-tight">
        {title}
        <span className="serif-italic text-accent-green">.</span>
      </h2>
      <p className="text-text-secondary max-w-md">{subtitle}</p>
    </div>
  )
}

function RevealBlock({ result }) {
  const track = result.correct || {}
  const cover = track.album?.cover_big || track.album?.cover_medium
  return (
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-6 items-center">
      {cover && (
        <img
          src={cover}
          alt=""
          className="col-span-1 sm:col-span-5 w-40 sm:w-full max-w-[220px] aspect-square rounded-xl object-cover shadow-2xl mx-auto sm:mx-0"
        />
      )}
      <div className="col-span-1 sm:col-span-7 text-center sm:text-left">
        <p
          className={`label mb-3 ${
            result.winner_username ? 'text-accent-green' : 'text-danger'
          }`}
        >
          {result.winner_username ? `Trouvé par ${result.winner_username}` : 'Personne n\'a trouvé'}
        </p>
        <p className="font-display font-bold text-3xl sm:text-4xl leading-[0.95] tracking-tight break-words">
          {track.title}
        </p>
        <p className="mt-2 text-base text-text-secondary">
          <span className="serif-italic">par</span> {track.artist?.name}
        </p>
      </div>
    </div>
  )
}
