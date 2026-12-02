import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useChapters } from '../api/hooks'
import { errorMessage } from '../api/client'
import { Skeleton } from '../components/Skeleton'
import { buttonClass } from '../components/Buttons'
import { words } from '../utils/format'
import useListen from '../listen/useListen'
import ListenBar from '../listen/ListenBar'
import styles from './Reader.module.css'

// pdf.js is big: only load it for PDF drafts
const PdfViewer = lazy(() => import('../components/PdfViewer'))

const SIZES = [16, 18, 20, 22, 25]
const readPref = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback } catch { return fallback } }
const writePref = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* private mode */ } }

export default function Reader() {
    const { slug, draft } = useParams()
    const { data, isLoading, error } = useChapters(slug, draft)

    return (
        <div className={styles.reader}>
            {isLoading && <div className={styles.column}><Skeleton height={32} width="50%" /><Skeleton height={16} /><Skeleton height={16} /><Skeleton height={16} width="80%" /></div>}
            {error && (
                <div className={styles.column}>
                    <Link to={`/projects/${slug}`}>← Back to the project</Link>
                    <p role="alert">{error.response?.status === 404 ? 'That draft doesn’t exist.' : errorMessage(error, 'Couldn’t open this draft.')}</p>
                </div>
            )}
            {data?.format === 'epub' && <EpubReader data={data} slug={slug} draft={draft} />}
            {data?.format === 'pdf' && (
                <>
                    <ReaderBar data={data} slug={slug} />
                    <Suspense fallback={<div className={styles.column}><Skeleton height={600} /></div>}>
                        <PdfViewer url={data.url} positionKey={`read:${slug}/${draft}`} />
                    </Suspense>
                </>
            )}
        </div>
    )
}

function ReaderBar({ data, slug, children }) {
    return (
        <div className={styles.bar}>
            <Link to={`/projects/${slug}`} className={styles.back} aria-label={`Back to ${data.project.title}`}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
                <span className={styles.barTitle}>{data.project.title} <span className={styles.barDraft}>· {data.draft.title}</span></span>
            </Link>
            <div className={styles.barTools}>{children}</div>
        </div>
    )
}

function EpubReader({ data, slug, draft }) {
    const [params, setParams] = useSearchParams()
    const positionKey = `read:${slug}/${draft}`
    const chapters = data.chapters
    const saved = readPref(positionKey, null)
    const fromUrl = params.get('chapter')
    const [index, setIndex] = useState(() => {
        const n = fromUrl != null ? Number(fromUrl) : saved?.chapter ?? 0
        return Number.isInteger(n) && n >= 0 && n < chapters.length ? n : 0
    })
    const [size, setSize] = useState(() => readPref('reader.size', 1))
    const [listening, setListening] = useState(() => params.get('listen') === '1')
    const restoreScroll = useRef(fromUrl == null && saved?.chapter === index ? saved.scroll : 0)
    const contentRef = useRef(null)

    const go = useCallback((n) => {
        if (n < 0 || n >= chapters.length) return
        restoreScroll.current = 0
        setIndex(n)
        setParams({ chapter: String(n) }, { replace: true })
    }, [chapters.length, setParams])

    // Listen: read the chapter aloud; at its end, carry on into the next one
    const listen = useListen({
        contentRef,
        chapterKey: index,
        onChapterEnd: () => {
            if (index >= chapters.length - 1) return false
            go(index + 1)
            return true
        },
    })
    const closeListen = () => { listen.pause(); setListening(false) }

    // Back to where you were in this chapter (once), else the top
    useLayoutEffect(() => {
        const el = document.documentElement
        window.scrollTo(0, restoreScroll.current ? restoreScroll.current * (el.scrollHeight - el.clientHeight) : 0)
        restoreScroll.current = 0
    }, [index])

    // Remember chapter and scroll position
    useEffect(() => {
        let t
        const save = () => {
            const el = document.documentElement
            writePref(positionKey, { chapter: index, scroll: el.scrollHeight > el.clientHeight ? window.scrollY / (el.scrollHeight - el.clientHeight) : 0 })
        }
        const onScroll = () => { clearTimeout(t); t = setTimeout(save, 250) }
        save()
        window.addEventListener('scroll', onScroll, { passive: true })
        return () => { clearTimeout(t); window.removeEventListener('scroll', onScroll) }
    }, [index, positionKey])

    // ← and → turn chapters (not while typing in a field)
    useEffect(() => {
        const onKey = (e) => {
            if (e.target.closest('input, select, textarea') || e.altKey || e.ctrlKey || e.metaKey) return
            if (e.key === 'ArrowRight') go(index + 1)
            if (e.key === 'ArrowLeft') go(index - 1)
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [go, index])

    const changeSize = (delta) => {
        const next = Math.min(SIZES.length - 1, Math.max(0, size + delta))
        setSize(next)
        writePref('reader.size', next)
    }

    const chapter = chapters[index]
    if (!chapter) return <div className={styles.column}><p>This draft has no chapters.</p></div>
    const hasHeading = /^\s*<h[1-6]\b/i.test(chapter.html) || /<h[1-6]\b/i.test(chapter.html.slice(0, 400))

    return (
        <>
            <ReaderBar data={data} slug={slug}>
                <label className={styles.chapterPick}>
                    <span className="sr-only">Chapter</span>
                    <select value={index} onChange={(e) => go(Number(e.target.value))}>
                        {chapters.map((c, i) => <option key={i} value={i}>{c.title}</option>)}
                    </select>
                </label>
                <button type="button" className={`${styles.listenToggle} ${listening ? styles.listenOn : ''}`} aria-pressed={listening}
                    onClick={() => (listening ? closeListen() : setListening(true))}>
                    Listen
                </button>
                <div className={styles.sizes} role="group" aria-label="Text size">
                    <button type="button" onClick={() => changeSize(-1)} disabled={size === 0} aria-label="Smaller text">A−</button>
                    <button type="button" onClick={() => changeSize(1)} disabled={size === SIZES.length - 1} aria-label="Larger text">A+</button>
                </div>
            </ReaderBar>

            <article className={styles.column} style={{ '--reader-size': `${SIZES[size]}px` }} aria-label={chapter.title}>
                <p className={styles.position}>Chapter {index + 1} of {chapters.length} · {words(chapter.words)}</p>
                {!hasHeading && <h2 className={styles.fallbackHeading}>{chapter.title}</h2>}
                <div ref={contentRef} className={`${styles.text} ${listening ? styles.clickable : ''}`} dangerouslySetInnerHTML={{ __html: chapter.html }}
                    onClick={listening ? listen.clickToListen : undefined} />
                <nav className={styles.turns} aria-label="Chapters">
                    <button type="button" className={buttonClass('secondary')} onClick={() => go(index - 1)} disabled={index === 0}>← {index > 0 ? chapters[index - 1].title : 'Previous'}</button>
                    <button type="button" className={buttonClass('primary')} onClick={() => go(index + 1)} disabled={index === chapters.length - 1}>{index < chapters.length - 1 ? chapters[index + 1].title : 'The end'} →</button>
                </nav>
            </article>
            {listening && <ListenBar listen={listen} onClose={closeListen} />}
        </>
    )
}
