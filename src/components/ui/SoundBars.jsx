import { useEffect, useRef } from 'react'

/*
  SoundBars — visualiseur aux couleurs du logo SoundCheck.
  ---------------------------------------------------------------------------
  Six barres arrondies, du vert au violet comme le symbole du logo.
   - analyser fourni : chaque barre suit une bande de fréquences, des basses
     (à gauche) vers les aigus. Les hauteurs sont écrites directement dans le
     DOM à chaque image, sans passer par le state React (60 rendus/s sinon) ;
   - pas d'analyser (son impossible à analyser, mode Otaku) : animation CSS ;
   - active = false : les barres reprennent la forme du logo, immobiles.
*/

// Couleur de chaque barre : dégradé du logo (#1DB954 → #A855F7) découpé en 6.
const BAR_COLORS = ['#1DB954', '#39A575', '#559195', '#707DB6', '#8C69D6', '#A855F7']
// Forme du symbole du logo (hauteur de chaque barre, en %).
const LOGO_HEIGHTS = [55, 38, 21, 45, 71, 100]
// Bandes de l'analyseur (32 au total, ~690 Hz chacune) : resserrées dans les
// graves et médiums, là où se trouve l'essentiel de l'énergie d'un morceau.
const BAR_BINS = [1, 2, 4, 6, 9, 13]

export default function SoundBars({ analyser = null, active = true, className = 'h-14 sm:h-16' }) {
  const barsRef = useRef([])
  const reactive = active && !!analyser

  useEffect(() => {
    if (!reactive) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const data = new Uint8Array(analyser.frequencyBinCount)
    let frame
    const draw = () => {
      analyser.getByteFrequencyData(data)
      barsRef.current.forEach((bar, i) => {
        // Puissance 1.6 : écarte les niveaux moyens, les barres bougent davantage.
        if (bar) bar.style.height = `${14 + Math.pow(data[BAR_BINS[i]] / 255, 1.6) * 86}%`
      })
      frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [reactive, analyser])

  return (
    <div className={`flex items-end gap-1 sm:gap-1.5 ${className}`} aria-hidden="true">
      {BAR_COLORS.map((color, i) => (
        <span
          key={i}
          ref={(el) => (barsRef.current[i] = el)}
          className={`w-2 sm:w-2.5 rounded-full ${active && !analyser ? 'bar-visualizer' : ''}`}
          style={{
            backgroundColor: color,
            ...(reactive
              ? { height: '14%' }
              : active
                ? { animationDelay: `${i * 0.12}s` }
                : { height: `${LOGO_HEIGHTS[i]}%`, transition: 'height 0.4s ease' }),
          }}
        />
      ))}
    </div>
  )
}
