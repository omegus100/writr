import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { buildSentences, sentenceAt, highlight, clearHighlight } from './sentences'
import { supported, loadVoices, sortVoices, speak, stop } from './speech'

const readPref = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }
const writePref = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode */ } }

// Read a chapter aloud, sentence by sentence, highlighting as it goes.
//   contentRef: the element holding the chapter HTML
//   chapterKey: changes when a new chapter is shown (sentences are rebuilt)
//   onChapterEnd(): called after the last sentence; return true if another chapter follows
export default function useListen({ contentRef, chapterKey, onChapterEnd }) {
    const [voices, setVoices] = useState([])
    const [voiceURI, setVoiceURI] = useState(() => readPref('listen.voice', null))
    const [rate, setRate] = useState(() => readPref('listen.rate', 1))
    const [playing, setPlaying] = useState(false)
    const [index, setIndex] = useState(0)
    const [count, setCount] = useState(0)
    const [error, setError] = useState(null)
    const sentences = useRef([])
    const state = useRef({ playing: false, index: 0, continueNext: false })
    const settings = useRef({ rate, voice: null })
    // latest callback, so the playback functions stay stable across renders
    const endRef = useRef(onChapterEnd)
    endRef.current = onChapterEnd

    useEffect(() => {
        loadVoices().then((list) => setVoices(sortVoices(list)))
    }, [])
    const voice = voices.find((v) => v.voiceURI === voiceURI) || voices[0] || null
    settings.current = { rate, voice }

    const speakFrom = useCallback((i) => {
        const list = sentences.current
        if (i >= list.length) {
            clearHighlight()
            state.current.playing = false
            // on to the next chapter, still listening
            if (endRef.current?.()) { state.current.continueNext = true; return }
            setPlaying(false)
            return
        }
        state.current.index = i
        setIndex(i)
        highlight(list[i])
        speak(list[i].text, {
            voice: settings.current.voice,
            rate: settings.current.rate,
            onEnd: () => { if (state.current.playing) speakFrom(i + 1) },
            onError: (e) => { setError(`The voice stopped (${e.error}).`); state.current.playing = false; setPlaying(false) },
        })
    }, [])

    const play = useCallback((from = state.current.index) => {
        if (!supported || !sentences.current.length) return
        setError(null)
        state.current.playing = true
        setPlaying(true)
        speakFrom(Math.max(0, Math.min(from, sentences.current.length - 1)))
    }, [speakFrom])

    const pause = useCallback(() => {
        state.current.playing = false
        setPlaying(false)
        stop()
    }, [])

    const skip = useCallback((delta) => {
        const next = Math.max(0, Math.min(state.current.index + delta, sentences.current.length - 1))
        if (state.current.playing) { stop(); play(next) } else { state.current.index = next; setIndex(next); highlight(sentences.current[next]) }
    }, [play])

    // Rebuild sentences whenever a chapter renders; keep listening if we came from the previous one
    useLayoutEffect(() => {
        sentences.current = buildSentences(contentRef.current)
        setCount(sentences.current.length)
        const carryOn = state.current.continueNext
        state.current.continueNext = false
        state.current.index = 0
        setIndex(0)
        if (carryOn) play(0)
        else clearHighlight()
    }, [chapterKey, contentRef, play])

    // If the chapter's DOM is replaced after that (React can re-apply the HTML), the Ranges would
    // point at detached text and collapse: rebuild them and keep the current sentence highlighted.
    useEffect(() => {
        const root = contentRef.current
        if (!root || typeof MutationObserver === 'undefined') return undefined
        const observer = new MutationObserver(() => {
            sentences.current = buildSentences(root)
            setCount(sentences.current.length)
            if (state.current.playing) highlight(sentences.current[state.current.index])
        })
        observer.observe(root, { childList: true, subtree: true, characterData: true })
        return () => observer.disconnect()
    }, [contentRef, chapterKey])

    // Start from the first sentence on screen (where the reader is), not the chapter's top
    const startHere = useCallback(() => {
        const list = sentences.current
        const visible = list.findIndex((s) => s.range.getBoundingClientRect().bottom > 90)
        play(state.current.index > 0 ? state.current.index : Math.max(0, visible))
    }, [play])

    // Click a sentence to listen from there
    const clickToListen = useCallback((e) => {
        if (e.target.closest('a, button')) return
        const i = sentenceAt(sentences.current, e.clientX, e.clientY)
        if (i < 0) return
        stop()
        play(i)
    }, [play])

    // Speed and voice changes apply from the next sentence; remember them
    const chooseRate = (r) => { setRate(r); writePref('listen.rate', r) }
    const chooseVoice = (uri) => { setVoiceURI(uri); writePref('listen.voice', uri) }

    // Leaving the reader stops the voice
    useEffect(() => () => { stop(); clearHighlight() }, [])

    return { supported, voices, voice, rate, playing, index, count, error, play: startHere, playFrom: play, pause, skip, clickToListen, chooseRate, chooseVoice }
}
