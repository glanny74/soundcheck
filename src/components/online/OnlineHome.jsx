import { motion } from 'framer-motion'
import { useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { ensureGuestSession } from '../../supabase/auth'
import { createRoom, joinRoom } from '../../realtime/roomService'
import { pageTransition } from '../../utils/motion'

// Clé localStorage : on se souvient du nom d'invité d'une visite à l'autre.
const GUEST_NAME_KEY = 'sc_guest_name'
const NAME_MIN = 2
const NAME_MAX = 20

function readSavedName() {
  try {
    return window.localStorage.getItem(GUEST_NAME_KEY) || ''
  } catch {
    return ''
  }
}

function saveName(name) {
  try {
    window.localStorage.setItem(GUEST_NAME_KEY, name)
  } catch {
    // localStorage indisponible (navigation privée...) : pas grave
  }
}

/*
  OnlineHome — porte d'entrée du multijoueur EN LIGNE.
  ---------------------------------------------------------------------------
  Deux actions : créer un salon (on devient l'hôte) ou en rejoindre un via son
  code à 5 chiffres.

  Ouvert aux comptes ET aux invités :
   - un compte joue sous le pseudo de son profil ;
   - un invité choisit d'abord son nom de joueur. Au moment de créer/rejoindre,
     on lui ouvre une session anonyme Supabase (ensureGuestSession) : le serveur
     a besoin d'un auth.uid() pour l'identifier dans le salon.
*/

export default function OnlineHome({ onCreated, onJoined, onBack }) {
  const { user, profile } = useAuth()
  const isGuest = !user

  const [guestName, setGuestName] = useState(readSavedName)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState('') // '' | 'create' | 'join'

  // Vérifie le nom (invité) et prépare la session. Renvoie le nom à transmettre
  // au serveur, undefined pour un compte, ou null si le nom n'est pas valide.
  async function prepare() {
    if (!isGuest) return undefined // un compte garde le pseudo de son profil

    const name = guestName.trim()
    if (name.length < NAME_MIN || name.length > NAME_MAX) {
      setError(`Choisis un nom de joueur (${NAME_MIN} à ${NAME_MAX} caractères).`)
      return null
    }
    saveName(name)
    await ensureGuestSession()
    return name
  }

  async function handleCreate() {
    setError('')
    setLoading('create')
    try {
      const name = await prepare()
      if (name === null) {
        setLoading('')
        return
      }
      const room = await createRoom(name)
      onCreated(room)
    } catch (err) {
      setError(traduireErreur(err))
      setLoading('')
    }
  }

  async function handleJoin(e) {
    e.preventDefault()
    setError('')
    const clean = code.trim()
    if (!/^\d{5}$/.test(clean)) {
      setError('Le code doit faire 5 chiffres.')
      return
    }
    setLoading('join')
    try {
      const name = await prepare()
      if (name === null) {
        setLoading('')
        return
      }
      const room = await joinRoom(clean, name)
      onJoined(room)
    } catch (err) {
      setError(traduireErreur(err))
      setLoading('')
    }
  }

  return (
    <motion.main
      key="online_home"
      {...pageTransition}
      className="relative min-h-screen w-full overflow-hidden px-4 sm:px-10 py-6 sm:py-8"
    >
      <div
        className="pointer-events-none absolute -top-32 -right-32 w-[500px] h-[500px] rounded-full bg-accent-green/15 blur-[120px] animate-drift"
        aria-hidden="true"
      />

      <header className="relative z-10">
        <button onClick={onBack} className="btn-back">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
          Retour
        </button>
      </header>

      <div className="relative z-10 mt-12 sm:mt-20 max-w-2xl">
        <p className="text-[11px] uppercase tracking-[0.3em] text-text-tertiary mb-4">
          Multijoueur{' '}
          <span className="serif-italic normal-case tracking-normal text-text-secondary">
            en ligne
          </span>
        </p>
        <h1 className="font-display font-extrabold leading-[0.9] tracking-[-0.03em] text-[48px] sm:text-[80px]">
          <span className="text-text-primary">Jouez</span>{' '}
          <span className="serif-italic text-accent-green">ensemble.</span>
        </h1>
        <p className="mt-6 max-w-[420px] text-text-secondary leading-relaxed">
          Chacun sur son écran. Crée un salon et partage le code, ou rejoins une
          partie existante.
        </p>

        {/* Identité : champ de nom pour un invité, rappel du pseudo pour un compte */}
        {isGuest ? (
          <div className="mt-12 max-w-[420px]">
            <label
              htmlFor="guest-name"
              className="block text-[10px] uppercase tracking-[0.3em] text-text-tertiary mb-3"
            >
              Ton nom de joueur
            </label>
            <input
              id="guest-name"
              type="text"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value.slice(0, NAME_MAX))}
              placeholder="Ex : Max"
              autoComplete="nickname"
              className="w-full bg-transparent border-b border-white/10 focus:border-accent-green
                         text-text-primary placeholder:text-text-tertiary text-2xl py-2
                         font-display font-bold focus:outline-none transition-colors"
            />
            <p className="mt-3 text-xs text-text-tertiary">
              Sans compte, tes parties ne sont pas enregistrées dans un historique.
            </p>
          </div>
        ) : (
          <p className="mt-12 text-sm text-text-secondary">
            Tu joues en tant que{' '}
            <span className="font-display font-bold text-text-primary">
              {profile?.username || 'toi'}
            </span>
          </p>
        )}

        {/* Créer */}
        <div className="mt-10">
          <button
            onClick={handleCreate}
            disabled={!!loading}
            className="btn-primary bg-accent-green text-bg-primary"
          >
            {loading === 'create' ? 'Création…' : 'Créer un salon'}
          </button>
        </div>

        {/* Séparateur */}
        <div className="my-10 flex items-center gap-4 max-w-[420px]">
          <div className="flex-1 h-px bg-white/10" />
          <span className="text-[10px] uppercase tracking-[0.3em] text-text-tertiary">ou</span>
          <div className="flex-1 h-px bg-white/10" />
        </div>

        {/* Rejoindre */}
        <form onSubmit={handleJoin} className="max-w-[420px]">
          <label className="block text-[10px] uppercase tracking-[0.3em] text-text-tertiary mb-3">
            Rejoindre avec un code
          </label>
          <div className="flex items-end gap-4 border-b border-white/10 pb-3 focus-within:border-accent-green transition-colors">
            <input
              type="text"
              inputMode="numeric"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 5))}
              placeholder="• • • • •"
              className="flex-1 bg-transparent text-text-primary placeholder:text-text-tertiary
                         text-3xl tracking-[0.4em] py-2 focus:outline-none font-display font-bold"
            />
            <button
              type="submit"
              disabled={!!loading}
              className="btn-primary bg-accent-green text-bg-primary shrink-0"
            >
              {loading === 'join' ? 'Connexion…' : 'Rejoindre'}
            </button>
          </div>
        </form>

        {error && (
          <p className="mt-6 text-danger text-sm">
            <span className="serif-italic">erreur —</span> {error}
          </p>
        )}
      </div>
    </motion.main>
  )
}

function traduireErreur(err) {
  const msg = err?.message || 'Une erreur est survenue.'
  if (/introuvable/i.test(msg)) return 'Aucun salon avec ce code.'
  if (/déjà commencé/i.test(msg)) return 'Cette partie a déjà commencé.'
  if (/complet/i.test(msg)) return 'Ce salon est complet.'
  if (/anonymous sign-ins are disabled/i.test(msg))
    return 'Le jeu en ligne sans compte est momentanément indisponible.'
  if (/connexion requise/i.test(msg)) return 'Session introuvable, réessaie.'
  return msg
}
