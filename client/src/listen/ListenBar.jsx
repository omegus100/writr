import React from 'react'
import styles from './ListenBar.module.css'

const RATES = [0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2]
const Icon = ({ d }) => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">{d.map((p) => <path key={p} d={p} />)}</svg>
)
const ICONS = {
    play: ['M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14z'],
    pause: ['M7 5h3v14H7z', 'M14 5h3v14h-3z'],
    back: ['M11 6v12L3 12z', 'M20 6v12l-8-6z'],
    forward: ['M13 6v12l8-6z', 'M4 6v12l8-6z'],
}

// Controls for listening: play/pause, sentence back/forward, speed, voice
export default function ListenBar({ listen, onClose }) {
    if (!listen.supported) {
        return (
            <div className={styles.bar} role="region" aria-label="Listen">
                <span className={styles.status}>This browser can’t read aloud.</span>
                <button type="button" className={styles.close} onClick={onClose}>Close</button>
            </div>
        )
    }
    const local = listen.voices.filter((v) => v.localService)
    const online = listen.voices.filter((v) => !v.localService)
    return (
        <div className={styles.bar} role="region" aria-label="Listen">
            <div className={styles.transport}>
                <button type="button" className={styles.round} onClick={() => listen.skip(-1)} aria-label="Previous sentence"><Icon d={ICONS.back} /></button>
                {listen.playing
                    ? <button type="button" className={`${styles.round} ${styles.main}`} onClick={listen.pause} aria-label="Pause"><Icon d={ICONS.pause} /></button>
                    : <button type="button" className={`${styles.round} ${styles.main}`} onClick={() => listen.play()} aria-label="Listen" disabled={!listen.count}><Icon d={ICONS.play} /></button>}
                <button type="button" className={styles.round} onClick={() => listen.skip(1)} aria-label="Next sentence"><Icon d={ICONS.forward} /></button>
            </div>
            <span className={styles.status} aria-live="polite">
                {listen.error || (listen.count ? `Sentence ${listen.index + 1} of ${listen.count}` : 'Nothing to read in this chapter')}
                <span className={styles.tip}> · click any sentence to start there</span>
            </span>
            <div className={styles.settings}>
                <label>
                    <span className="sr-only">Speed</span>
                    <select value={listen.rate} onChange={(e) => listen.chooseRate(Number(e.target.value))}>
                        {RATES.map((r) => <option key={r} value={r}>{r}×</option>)}
                    </select>
                </label>
                {listen.voices.length > 0 && (
                    <label>
                        <span className="sr-only">Voice</span>
                        <select value={listen.voice?.voiceURI || ''} onChange={(e) => listen.chooseVoice(e.target.value)} className={styles.voice}>
                            {local.length > 0 && <optgroup label="On this device">{local.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name}</option>)}</optgroup>}
                            {online.length > 0 && <optgroup label="Online (needs internet)">{online.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name}</option>)}</optgroup>}
                        </select>
                    </label>
                )}
                <button type="button" className={styles.close} onClick={onClose}>Close</button>
            </div>
        </div>
    )
}
