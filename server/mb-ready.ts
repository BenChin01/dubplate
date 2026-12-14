// Albums the owner has saved that MusicBrainz has never heard of: every track of one
// lock approved or cut, and no MusicBrainz release behind that lock. These are the
// albums the bench offers as "Ready to add to MusicBrainz" - one tap to its release
// editor. An album already on MusicBrainz, or with a track still to go, isn't one.

import type { AlbumLock, MbReadyAlbum, TrackStatus } from "../shared/types"
import { getDb, parseJson } from "./db"

type Row = { id: number; status: TrackStatus; album_json: string | null }

export function listMbReady(): MbReadyAlbum[] {
  const rows = getDb()
    .prepare(`SELECT id, status, album_json FROM tracks WHERE missing = 0`)
    .all() as Row[]
  // Every track's status, so an album is only ready when all of its tracks are.
  const status = new Map(rows.map((r) => [r.id, r.status]))
  const cut = (id: number) => {
    const s = status.get(id)
    return s === "approved" || s === "done"
  }
  const groups = new Map<string, { lock: AlbumLock; trackIds: number[] }>()
  for (const r of rows) {
    const lock = parseJson<AlbumLock | null>(r.album_json, null)
    if (!lock) continue
    const ids = [...new Set(lock.trackIds ?? [])]
    if (!ids.length) continue
    // One entry per album, however the locks on its tracks were made.
    const key = ids.slice().sort((a, b) => a - b).join(",")
    if (groups.has(key)) continue
    // Only when every one of the album's tracks has been approved or cut.
    if (!ids.every(cut)) continue
    groups.set(key, { lock, trackIds: ids })
  }
  const out: MbReadyAlbum[] = []
  for (const { lock, trackIds } of groups.values()) {
    // MusicBrainz already knows this one, so there's nothing to add.
    if (lock.release?.source === "musicbrainz") continue
    out.push({
      title: lock.title,
      albumArtist: lock.albumArtist ?? null,
      year: lock.year ?? null,
      trackIds,
      tracks: trackIds.length,
      source: lock.release?.source === "discogs" ? "discogs" : "none",
    })
  }
  return out.sort((a, b) => (a.albumArtist ?? "").localeCompare(b.albumArtist ?? "") || a.title.localeCompare(b.title))
}
