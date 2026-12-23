// previewKind: decide come mostrare l'anteprima di un file del Drive. Prima solo
// le immagini; ora image/video/audio/pdf/text, con fallback sull'estensione quando
// il MIME è generico (octet-stream, tipico degli upload che perdono il type).
import { describe, it, expect } from 'vitest'
import { previewKind } from '../DrivePage'
import type { DriveEntry } from '../../../lib/drive/manifest'

function e(name: string, mime: string): DriveEntry {
  return { id: 'x', name, folder: '/', size: 0, mime, createdAt: 0, key: '', chunks: [] }
}

describe('previewKind', () => {
  it('dal MIME', () => {
    expect(previewKind(e('a.jpg', 'image/jpeg'))).toBe('image')
    expect(previewKind(e('a.mp4', 'video/mp4'))).toBe('video')
    expect(previewKind(e('a.mp3', 'audio/mpeg'))).toBe('audio')
    expect(previewKind(e('a.pdf', 'application/pdf'))).toBe('pdf')
    expect(previewKind(e('a.txt', 'text/plain'))).toBe('text')
    expect(previewKind(e('a.json', 'application/json'))).toBe('text')
  })

  it('fallback sull\'estensione col MIME generico', () => {
    expect(previewKind(e('clip.mp4', 'application/octet-stream'))).toBe('video')
    expect(previewKind(e('doc.pdf', 'application/octet-stream'))).toBe('pdf')
    expect(previewKind(e('note.md', 'application/octet-stream'))).toBe('text')
    expect(previewKind(e('foto.PNG', ''))).toBe('image') // case-insensitive
  })

  it('null quando non anteprimabile', () => {
    expect(previewKind(e('archivio.zip', 'application/zip'))).toBeNull()
    expect(previewKind(e('binario.bin', 'application/octet-stream'))).toBeNull()
    expect(previewKind(e('senzaext', 'application/octet-stream'))).toBeNull()
    expect(previewKind(e('icon.svg', 'image/svg+xml'))).toBeNull()
    expect(previewKind(e('icon.svg', 'application/octet-stream'))).toBeNull()
  })
})
