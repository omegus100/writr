// Text to speech with the device's own voices (Web Speech API). Kept behind this small interface so
// the phone app can swap in native text-to-speech later.
//
//   speak(text, { voice, rate, onEnd }) -> a handle; stop() cancels whatever is speaking
//
// One sentence per utterance: highlighting stays exact, and Chrome's habit of going silent in the
// middle of long utterances never comes up.

export const supported = typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window

// Voices load asynchronously in most browsers
export function loadVoices() {
    if (!supported) return Promise.resolve([])
    const now = speechSynthesis.getVoices()
    if (now.length) return Promise.resolve(now)
    return new Promise((resolve) => {
        const done = () => resolve(speechSynthesis.getVoices())
        speechSynthesis.addEventListener('voiceschanged', done, { once: true })
        setTimeout(done, 1500) // some browsers never fire the event
    })
}

// Local voices first (they work offline), then the page's language, then the rest
export function sortVoices(voices, lang = navigator.language || 'en') {
    const base = lang.slice(0, 2).toLowerCase()
    const score = (v) => (v.localService ? 0 : 2) + (v.lang?.toLowerCase().startsWith(base) ? 0 : 1)
    return [...voices].sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name))
}

let generation = 0

export function speak(text, { voice, rate = 1, onEnd, onError } = {}) {
    const mine = ++generation
    const u = new SpeechSynthesisUtterance(text)
    if (voice) { u.voice = voice; u.lang = voice.lang }
    u.rate = rate
    // a cancelled utterance also fires end/error; only the latest one counts
    u.onend = () => { if (mine === generation) onEnd?.() }
    u.onerror = (e) => {
        if (mine !== generation || e.error === 'interrupted' || e.error === 'canceled') return
        onError?.(e)
    }
    speechSynthesis.speak(u)
    return u
}

export function stop() {
    generation++
    if (supported) speechSynthesis.cancel()
}
