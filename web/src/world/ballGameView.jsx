import { useRunnerSurface, surfaceStyle } from './runnerSurface.jsx'
import PetCanvas from '../render/PetCanvas'

export default function BallGameView({
  pet,
  enabled,
  playing,
  paused,
  score,
  combo,
  lives,
  time,
  target,
  left,
  top,
  tempo,
  deadline,
  interval,
  ballRef,
  hit,
  fullScreen
}) {
  const view = useRunnerSurface('ball', enabled, playing, () => ({
    pet,
    playing,
    score,
    target,
    left,
    top,
    deadline: deadline.current,
    interval,
    ms: tempo(),
    buttonWidth: ballRef.current?.offsetWidth || 44,
    buttonHeight: ballRef.current?.offsetHeight || 44
  }))
  return (
    <div className={'pet-game card' + (fullScreen ? ' cheia' : '')}>
      <div className="game-hud">
        <strong>{score}/12</strong>
        <span>combo ×{combo}</span>
        <span role="img" aria-label={lives + ' de 3 vidas'}>
          {'●'.repeat(lives)}
          {'○'.repeat(3 - lives)}
        </span>
        <span>{time}s</span>
      </div>
      {!view.ready && (
        <>
          <div className="game-bush bush-a" />
          <div className="game-bush bush-b" />
          <PetCanvas pet={pet} />
        </>
      )}
      {enabled && (
        <canvas
          ref={view.canvas}
          aria-hidden="true"
          style={{ ...surfaceStyle, visibility: view.ready ? 'visible' : 'hidden' }}
        />
      )}
      {playing && (
        <button
          ref={ballRef}
          aria-label="Pegar bolinha"
          className={view.ready ? undefined : 'game-ball'}
          style={{
            left: left + '%',
            top: top + '%',
            ...(view.ready
              ? {
                  position: 'absolute',
                  width: 44,
                  height: 44,
                  zIndex: 4,
                  border: 0,
                  borderRadius: '50%',
                  background: 'transparent',
                  padding: 0
                }
              : {
                  animation: window.matchMedia('(prefers-reduced-motion: reduce)').matches
                    ? 'none'
                    : undefined
                })
          }}
          onClick={hit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.repeat) e.preventDefault()
          }}
        />
      )}
      {playing && combo >= 4 && <div className="game-perfect">Combo! Está ficando rápido.</div>}
      {paused && (
        <div className="runner-overlay" role="status">
          <strong>Bolinha pausada</strong>
        </div>
      )}
    </div>
  )
}
