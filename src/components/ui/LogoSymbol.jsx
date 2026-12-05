/*
  Symbole SoundCheck (barres dégradé vert → violet) utilisé comme logo
  compact dans les en-têtes. Le logo complet (symbole + texte) n'est
  affiché que sur l'accueil.
*/
export default function LogoSymbol({ className = 'h-8 w-8' }) {
  return (
    <img
      src="/logo/soundcheck-symbol.svg"
      alt="SoundCheck"
      className={`shrink-0 ${className}`}
    />
  )
}
