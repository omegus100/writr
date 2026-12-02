import React, { useEffect, useRef } from 'react'
import { useItem } from '../api/hooks'
import { errorMessage } from '../api/client'
import { fileUrl, categoryLabel } from '../utils/format'
import { buttonClass } from './Buttons'
import { Skeleton } from './Skeleton'
import styles from './ItemViewer.module.css'

// A character sheet, world note, outline, research file... shown in a dialog over the project page
export default function ItemViewer({ slug, itemId, onClose }) {
    const ref = useRef(null)
    const { data, isLoading, error } = useItem(slug, itemId)

    useEffect(() => {
        const dialog = ref.current
        if (itemId && dialog && !dialog.open) dialog.showModal()
        if (!itemId && dialog?.open) dialog.close()
    }, [itemId])

    return (
        <dialog ref={ref} className={styles.dialog} onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current.close() }}>
            {itemId && (
                <div className={styles.inner}>
                    <header className={styles.header}>
                        <div>
                            <p className={styles.kicker}>{data ? categoryLabel(data.item.category) : ' '}</p>
                            <h2 className={styles.title}>{data?.item.title || ' '}</h2>
                        </div>
                        <button type="button" className={buttonClass('secondary')} onClick={() => ref.current.close()} aria-label="Close">Close</button>
                    </header>
                    {data?.item.flagged && (
                        <p className={styles.flag}>To review: {data.item.note || 'sorted by a guess'}.</p>
                    )}
                    <div className={styles.body}>
                        {isLoading && <><Skeleton height={16} /><Skeleton height={16} width="80%" /><Skeleton height={16} width="60%" /></>}
                        {error && <p role="alert">{errorMessage(error, 'Couldn’t open this item.')}</p>}
                        {data?.kind === 'text' && (data.html
                            ? <div className={styles.prose} dangerouslySetInnerHTML={{ __html: data.html }} />
                            : <p className={styles.muted}>This item is empty.</p>)}
                        {data?.kind === 'image' && <img className={styles.image} src={fileUrl(data.url)} alt={data.item.title} />}
                        {data?.kind === 'pdf' && <iframe className={styles.pdf} src={fileUrl(data.url)} title={data.item.title} />}
                        {data?.kind === 'file' && <p className={styles.muted}>This file can’t be shown here ({data.item.type || 'unknown type'}).</p>}
                    </div>
                    {data && (
                        <footer className={styles.footer}>
                            <span className={styles.muted}>From {data.item.sourcePath}</span>
                            <a className={buttonClass('secondary')} href={fileUrl(data.url, { download: true })}>Download</a>
                        </footer>
                    )}
                </div>
            )}
        </dialog>
    )
}
