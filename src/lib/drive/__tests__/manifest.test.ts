// Il manifest È il filesystem del Drive: un bug nelle operazioni = file persi o
// cartelle sbagliate. Copre add/remove/rename/move, listFolder (file + sottocartelle),
// ricerca, normalizzazione path, validazione e roundtrip cifrato. Tutto puro.
import { describe, it, expect, beforeAll } from 'vitest'
import {
  emptyManifest, addEntry, removeEntry, renameEntry, moveEntry, listFolder, searchFiles,
  normFolder, totalBytes, validateManifest, encryptManifest, decryptManifest,
  renameFolder, folderEntries, allFolders, addShare, removeShare, type DriveEntry,
} from '../manifest'
import { generateFileKey } from '../../crypto/blobCrypto'

function entry(over: Partial<DriveEntry>): DriveEntry {
  return {
    id: 'id1', name: 'file.txt', folder: '/', size: 100,
    mime: 'text/plain', createdAt: 1, key: 'k',
    chunks: [{ sha256: 'a'.repeat(64), size: 100 }], ...over,
  }
}

describe('normFolder', () => {
  it('normalizza slash', () => {
    expect(normFolder('')).toBe('/')
    expect(normFolder('/')).toBe('/')
    expect(normFolder('foto')).toBe('/foto')
    expect(normFolder('/foto/')).toBe('/foto')
    expect(normFolder('foto//2024/')).toBe('/foto/2024')
  })
})

describe('operazioni manifest (pure)', () => {
  it('addEntry aggiunge e normalizza la cartella', () => {
    const m = addEntry(emptyManifest(), entry({ folder: 'foto/' }))
    expect(m.files).toHaveLength(1)
    expect(m.files[0].folder).toBe('/foto')
  })
  it('addEntry sostituisce per id (no duplicati)', () => {
    let m = addEntry(emptyManifest(), entry({ id: 'x', name: 'a' }))
    m = addEntry(m, entry({ id: 'x', name: 'b' }))
    expect(m.files).toHaveLength(1)
    expect(m.files[0].name).toBe('b')
  })
  it('removeEntry', () => {
    let m = addEntry(emptyManifest(), entry({ id: 'x' }))
    m = removeEntry(m, 'x')
    expect(m.files).toHaveLength(0)
  })
  it('renameEntry / moveEntry', () => {
    let m = addEntry(emptyManifest(), entry({ id: 'x', name: 'a', folder: '/' }))
    m = renameEntry(m, 'x', 'nuovo.txt')
    m = moveEntry(m, 'x', 'docs')
    expect(m.files[0].name).toBe('nuovo.txt')
    expect(m.files[0].folder).toBe('/docs')
  })
  it('totalBytes somma i chunk cifrati (anche multi-chunk)', () => {
    let m = addEntry(emptyManifest(), entry({ id: 'a', chunks: [{ sha256: 'a'.repeat(64), size: 100 }] }))
    m = addEntry(m, entry({ id: 'b', chunks: [{ sha256: 'b'.repeat(64), size: 200 }, { sha256: 'c'.repeat(64), size: 50 }] }))
    expect(totalBytes(m)).toBe(350)
  })
})

describe('listFolder', () => {
  it('file diretti + sottocartelle immediate', () => {
    let m = emptyManifest()
    m = addEntry(m, entry({ id: '1', name: 'root.txt', folder: '/' }))
    m = addEntry(m, entry({ id: '2', name: 'a.jpg', folder: '/foto' }))
    m = addEntry(m, entry({ id: '3', name: 'b.jpg', folder: '/foto/2024' }))
    m = addEntry(m, entry({ id: '4', name: 'c.pdf', folder: '/docs' }))

    const root = listFolder(m, '/')
    expect(root.files.map((f) => f.name)).toEqual(['root.txt'])
    expect(root.subfolders).toEqual(['docs', 'foto'])

    const foto = listFolder(m, '/foto')
    expect(foto.files.map((f) => f.name)).toEqual(['a.jpg'])
    expect(foto.subfolders).toEqual(['2024'])
  })
})

describe('operazioni cartella', () => {
  function tree() {
    let m = emptyManifest()
    m = addEntry(m, entry({ id: '1', name: 'a.jpg', folder: '/foto' }))
    m = addEntry(m, entry({ id: '2', name: 'b.jpg', folder: '/foto/2024' }))
    m = addEntry(m, entry({ id: '3', name: 'c.pdf', folder: '/docs' }))
    return m
  }
  it('folderEntries include i discendenti', () => {
    expect(folderEntries(tree(), '/foto').map((f) => f.id).sort()).toEqual(['1', '2'])
    expect(folderEntries(tree(), '/docs').map((f) => f.id)).toEqual(['3'])
  })
  it('renameFolder riscrive il prefisso su tutti i discendenti', () => {
    const m = renameFolder(tree(), '/foto', 'immagini')
    expect(m.files.find((f) => f.id === '1')?.folder).toBe('/immagini')
    expect(m.files.find((f) => f.id === '2')?.folder).toBe('/immagini/2024')
    expect(m.files.find((f) => f.id === '3')?.folder).toBe('/docs')
  })
  it('renameFolder non tocca la root', () => {
    const m = tree()
    expect(renameFolder(m, '/', 'x')).toBe(m)
  })
  it('allFolders elenca le cartelle con gli antenati', () => {
    expect(allFolders(tree())).toEqual(['/', '/docs', '/foto', '/foto/2024'])
  })
})

describe('condivisioni (shares)', () => {
  const ref = { sha: 'd'.repeat(64), entryId: '1', name: 'f', server: 'https://s', createdAt: 1 }
  it('addShare/removeShare e sostituzione per sha', () => {
    let m = addShare(emptyManifest(), ref)
    expect(m.shares).toHaveLength(1)
    m = addShare(m, { ...ref, name: 'aggiornato' })
    expect(m.shares).toHaveLength(1)
    expect(m.shares[0].name).toBe('aggiornato')
    m = removeShare(m, ref.sha)
    expect(m.shares).toHaveLength(0)
  })
  it('le operazioni sui file preservano le shares', () => {
    let m = addShare(emptyManifest(), ref)
    m = addEntry(m, entry({ id: 'z' }))
    expect(m.shares).toHaveLength(1)
    m = removeEntry(m, 'z')
    expect(m.shares).toHaveLength(1)
  })
  it('validateManifest normalizza le shares e tollera la loro assenza', () => {
    expect(validateManifest({ v: 2, files: [], shares: [ref] })?.shares).toHaveLength(1)
    expect(validateManifest({ v: 2, files: [] })?.shares).toEqual([])
  })
})

describe('searchFiles', () => {
  it('match sul nome, case-insensitive', () => {
    let m = emptyManifest()
    m = addEntry(m, entry({ id: '1', name: 'Foto vacanza.jpg' }))
    m = addEntry(m, entry({ id: '2', name: 'nota.txt' }))
    expect(searchFiles(m, 'foto').map((f) => f.id)).toEqual(['1'])
    expect(searchFiles(m, '')).toEqual([])
  })
})

describe('validateManifest', () => {
  it('valido', () => {
    const m = addEntry(emptyManifest(), entry({}))
    expect(validateManifest(m)?.files).toHaveLength(1)
  })
  it('versione/forma errata -> null', () => {
    expect(validateManifest({ v: 99, files: [] })).toBeNull()
    expect(validateManifest({ v: 1, files: [{ id: 'x' }] })).toBeNull() // entry incompleta
    expect(validateManifest(null)).toBeNull()
  })
  it('normalizza una entry legacy v1 (singolo sha256) in un chunk', () => {
    const legacy = { v: 1, updatedAt: 1, files: [{ id: 'x', name: 'f', folder: '/', sha256: 'a'.repeat(64), size: 42, mime: 'text/plain', createdAt: 1, key: 'k' }] }
    const m = validateManifest(legacy)
    expect(m?.v).toBe(2)
    expect(m?.files[0].chunks).toEqual([{ sha256: 'a'.repeat(64), size: 42 }])
    expect(totalBytes(m!)).toBe(42)
  })
})

describe('encrypt/decrypt manifest', () => {
  let key: CryptoKey
  beforeAll(async () => { key = await generateFileKey() })
  it('roundtrip', async () => {
    const m = addEntry(emptyManifest(), entry({ id: 'x' }))
    const back = await decryptManifest(await encryptManifest(m, key), key)
    expect(back).toEqual(m)
  })
})
