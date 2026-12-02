import React from 'react'
import { coverColor } from '../utils/format'
import styles from './ProjectCover.module.css'

// Projects have no cover art, so each gets a typographic cover in a color picked from its title
export default function ProjectCover({ title, size = 'md' }) {
    return (
        <span className={`${styles.cover} ${styles[size]}`} style={{ background: coverColor(title) }} aria-hidden="true">
            <span className={styles.rule} />
            <span className={styles.title}>{title}</span>
            <span className={styles.rule} />
        </span>
    )
}
