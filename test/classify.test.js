const test = require('node:test')
const assert = require('node:assert/strict')
const { compileRules, classifyPath, groupProject, DEFAULT_RULES } = require('../core')

const rules = compileRules()
const cat = (p) => classifyPath(p, rules).category

test('folder and file names map to categories (spec table)', () => {
    assert.equal(cat('Draft 1/Chapter 1.docx'), 'draft')
    assert.equal(cat('v2.docx'), 'draft')
    assert.equal(cat('The Long Road FINAL.docx'), 'draft')
    assert.equal(cat('Revision/book.rtf'), 'draft')
    assert.equal(cat('Outline.docx'), 'outlines')
    assert.equal(cat('stuff/Beat Sheet.txt'), 'outlines')
    assert.equal(cat('Synopsis.pdf'), 'outlines')
    assert.equal(cat('Characters/Mara.docx'), 'characters')
    assert.equal(cat('Cast list.txt'), 'characters')
    assert.equal(cat('Worldbuilding/magic.md'), 'world')
    assert.equal(cat('Places/harbor.docx'), 'world')
    assert.equal(cat('timeline.xlsx'), 'world')
    assert.equal(cat('Deleted scenes/old opening.docx'), 'ideas')
    assert.equal(cat('brainstorm.txt'), 'ideas')
    assert.equal(cat('Research/article.pdf'), 'research')
    assert.equal(cat('map.jpg'), 'research')
    assert.equal(cat('source.url'), 'research')
    assert.equal(cat('whatever.xyz'), 'misc')
})

test('whole words only: "castle" is not "cast", "forecast" is not "cast"', () => {
    assert.equal(cat('castle.docx'), 'misc')
    assert.equal(cat('forecast.txt'), 'misc')
})

test('specific categories win over draft clues', () => {
    assert.equal(cat('Final outline.docx'), 'outlines')
    assert.equal(cat('Cut scenes from draft 2/scene.docx'), 'ideas')
    assert.equal(cat('Draft 2/outline.docx'), 'outlines')
    assert.equal(cat('Draft 2/Characters/Mara.docx'), 'characters')
})

test('notes are guessed as world and flagged; unknowns are flagged for review', () => {
    const notes = classifyPath('Notes/misc thoughts.txt', rules)
    assert.equal(notes.category, 'world')
    assert.equal(notes.flagged, true)
    assert.equal(classifyPath('random.bin', rules).flagged, true)
    assert.equal(classifyPath('Research/a.pdf', rules).flagged, false)
})

test('unreadable word processor files in a draft folder are kept but flagged', () => {
    const c = classifyPath('Draft 1/chapter1.doc', rules)
    assert.equal(c.category, 'misc')
    assert.equal(c.flagged, true)
    assert.match(c.reason, /\.doc/)
})

test('writer-named category folders sort directly, and custom rules work', () => {
    assert.equal(cat('research/x.docx'), 'research')
    assert.equal(cat('ideas/x.docx'), 'ideas')
    const custom = compileRules({ ...DEFAULT_RULES, rules: [{ category: 'magic', words: ['spell'] }, ...DEFAULT_RULES.rules] })
    assert.equal(classifyPath('Spells/fire.md', custom).category, 'magic')
    assert.ok(custom.categories.includes('magic'))
})

const files = (...paths) => paths.map((path) => ({ path }))

test('grouping: a draft folder of chapter files is one draft', () => {
    const g = groupProject(files('Draft 1/Chapter 1.docx', 'Draft 1/Chapter 2.docx', 'Draft 1/Draft 1 - Chapter 3.docx'), rules)
    assert.equal(g.drafts.length, 1)
    assert.equal(g.drafts[0].files.length, 3)
})

test('grouping: a "Drafts" container holds one draft per child', () => {
    const g = groupProject(files('Drafts/Book v1.docx', 'Drafts/Book v2.docx', 'Drafts/v3/ch1.docx', 'Drafts/v3/ch2.docx'), rules)
    assert.deepEqual(g.drafts.map((d) => [d.key, d.files.length]), [['Drafts/Book v1.docx', 1], ['Drafts/Book v2.docx', 1], ['Drafts/v3', 2]])
})

test('grouping: a .scriv folder is one unit and junk files are ignored', () => {
    const g = groupProject(files('Backup.scriv/Backup.scrivx', 'Backup.scriv/Files/Data/X/content.rtf', '.DS_Store', 'Draft 1/~$apter1.docx', 'Draft 1/ch1.docx'), rules)
    assert.equal(g.scrivener.length, 1)
    assert.deepEqual(g.scrivener[0].files.map((f) => f.path), ['Backup.scrivx', 'Files/Data/X/content.rtf'])
    assert.equal(g.ignored.length, 2)
    assert.equal(g.drafts.length, 1)
})

test('Scrivener projects are found by their contents, not only a .scriv name', () => {
    const g = groupProject(files(
        'drafts/Book/Draft 1/Draft 1.scrivx',
        'drafts/Book/Draft 1/Files/Data/AAA/content.rtf',
        'drafts/Book/Draft 1/Settings/ui.ini',
        'drafts/Book/Draft 1/Book One.docx', // saved inside the project folder: a normal file
        'drafts/Book/Draft 1/Draft 1 Backup/project.scrivx', // a backup project nested inside
        'drafts/Book/Draft 1/Draft 1 Backup/Files/Docs/3.rtf',
        'drafts/Book 2/Files/binder.backup', // no .scrivx, only Scrivener's own files
        'drafts/Book 2/Files/Docs/docs.checksum',
        'drafts/Book/Draft 2/Draft 2.scriv/Files/Docs/4.rtf',
    ), rules, { title: 'Book' })
    assert.deepEqual(g.scrivener.map((s) => [s.root, s.title, s.files.length]).sort(), [
        ['drafts/Book 2', 'Book 2', 2],
        ['drafts/Book/Draft 1', 'Draft 1', 3],
        ['drafts/Book/Draft 1/Draft 1 Backup', 'Draft 1 Backup', 2],
        ['drafts/Book/Draft 2/Draft 2.scriv', 'Draft 2', 1],
    ])
    assert.deepEqual(g.drafts.map((d) => d.key), ['drafts/Book/Draft 1'])
    assert.deepEqual(g.drafts[0].files.map((f) => f.path), ['drafts/Book/Draft 1/Book One.docx'])
    assert.equal(g.items.length, 0)
})

test('manuscripts named after the project are drafts; a plural "drafts" folder holds drafts', () => {
    const t = { title: "At Sea's End" }
    assert.equal(classifyPath("At Sea's End.epub", rules, t).category, 'draft')
    assert.equal(classifyPath("(Revised) At Sea's End.pdf", rules, t).category, 'draft')
    assert.equal(classifyPath('Sea chart.pdf', rules, t).category, 'misc')
    assert.equal(classifyPath('drafts/Side Chapters/ch1.docx', rules, t).draftFolder, 'drafts/Side Chapters')
    assert.equal(classifyPath('Draft 1/ch1.docx', rules, t).draftFolder, 'Draft 1')
})
