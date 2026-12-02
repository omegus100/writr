import React, { useEffect, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { fileUrl } from '../utils/format'
import { errorMessage } from '../api/client'
import styles from './PdfViewer.module.css'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

// PDF drafts stay PDFs. Pages render as they scroll into view, so a 400-page draft opens fast.
export default function PdfViewer({ url, positionKey }) {
    const [doc, setDoc] = useState(null)
    const [error, setError] = useState(null)
    const [zoom, setZoom] = useState(1)
    const wrapRef = useRef(null)

    useEffect(() => {
        let cancelled = false
        const task = pdfjs.getDocument({ url: fileUrl(url), isEvalSupported: false })
        task.promise.then((d) => { if (!cancelled) setDoc(d) }, (err) => { if (!cancelled) setError(err) })
        return () => { cancelled = true; task.destroy() }
    }, [url])

    // back to the page you were on
    useEffect(() => {
        if (!doc) return
        let page = 1
        try { page = JSON.parse(localStorage.getItem(positionKey))?.page || 1 } catch { /* none */ }
        if (page > 1) requestAnimationFrame(() => document.getElementById(`pdf-page-${page}`)?.scrollIntoView())
    }, [doc, positionKey])

    if (error) return <p role="alert">{errorMessage(error, 'Couldn’t open this PDF.')}</p>
    if (!doc) return <p className={styles.muted}>Opening the PDF…</p>

    return (
        <div className={styles.viewer}>
            <div className={styles.tools}>
                <span className={styles.muted}>{doc.numPages} pages</span>
                <div className={styles.zoom} role="group" aria-label="Zoom">
                    <button type="button" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(1)))} aria-label="Zoom out">−</button>
                    <span>{Math.round(zoom * 100)}%</span>
                    <button type="button" onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.2).toFixed(1)))} aria-label="Zoom in">+</button>
                </div>
                <a href={fileUrl(url, { download: true })} className={styles.download}>Download</a>
            </div>
            <div ref={wrapRef} className={styles.pages}>
                {Array.from({ length: doc.numPages }, (_, i) => <Page key={i} doc={doc} number={i + 1} zoom={zoom} positionKey={positionKey} />)}
            </div>
        </div>
    )
}

function Page({ doc, number, zoom, positionKey }) {
    const holder = useRef(null)
    const canvasRef = useRef(null)
    const [visible, setVisible] = useState(false)
    const [ratio, setRatio] = useState(1.294) // US Letter until the real size is known

    useEffect(() => {
        const io = new IntersectionObserver(([entry]) => {
            if (entry.isIntersecting) {
                setVisible(true)
                try { localStorage.setItem(positionKey, JSON.stringify({ page: number })) } catch { /* private mode */ }
            }
        }, { rootMargin: '600px 0px' })
        io.observe(holder.current)
        return () => io.disconnect()
    }, [number, positionKey])

    useEffect(() => {
        if (!visible) return
        let task
        let cancelled = false
        doc.getPage(number).then((page) => {
            if (cancelled) return
            const base = page.getViewport({ scale: 1 })
            setRatio(base.height / base.width)
            const width = holder.current.clientWidth
            const dpr = window.devicePixelRatio || 1
            const viewport = page.getViewport({ scale: (width / base.width) * dpr })
            const canvas = canvasRef.current
            canvas.width = viewport.width
            canvas.height = viewport.height
            task = page.render({ canvas, viewport })
            task.promise.catch(() => {})
        })
        return () => { cancelled = true; task?.cancel() }
    }, [visible, doc, number, zoom])

    return (
        <div ref={holder} id={`pdf-page-${number}`} className={styles.page} style={{ width: `${zoom * 100}%`, aspectRatio: `1 / ${ratio}` }}>
            <canvas ref={canvasRef} className={styles.canvas} aria-label={`Page ${number}`} />
        </div>
    )
}
