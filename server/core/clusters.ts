// clusters: group a library's files before anything is looked up online, the way
// Picard's "Cluster" does. A folder is not an album - one folder can hold ten
// thousand songs from hundreds of albums - so tracks are grouped by what their
// own tags say: the album they name, the sets and clash tapes that are whole
// recordings of their own, and everything else in one unknown heap. Tags only,
// no database, no network.

import { normArtist, normTitle } from "./normalize"
import { isPlaceholder } from "../../shared/fields"

export interface ClusterInput {
  id: number
  /** the file's folder, relative to the library root, "" when it sits in the root */
  relDir: string
  fileName: string
  /** playing time in seconds, null when the file could not be read */
  duration: number | null
  tags: { artist?: string; albumArtist?: string; album?: string; title?: string }
}

export type ClusterKind = "album" | "set" | "unknown"

export interface Cluster {
  key: string
  kind: ClusterKind
  /** the album artist as written on the first track of the cluster, null when there is none */
  artist: string | null
  /** the album as written on the first track of the cluster */
  album: string | null
  trackIds: number[]
}

/** A file this long is a whole set, clash or tape side, not one of an album's tracks. */
export const SET_MIN_SECONDS = 1200

/** A folder that holds sets and clash tapes rather than album tracks. */
const SET_DIR = /^(sets?|sound ?clash(es)?|tapes?|tape ?packs?)$/i
/** A file named as a side of a set, as a clash or as a live set: "Side A", "Sound Clash", "Live Set". */
const SET_NAME = /\b(side [ab]|sound ?clash|live set)\b/i

/** Whether a file is a whole recording of its own: long enough to be one, kept
 *  in a folder of sets, or named as a side, a clash or a live set. */
export function isSetFile(t: ClusterInput): boolean {
  if (typeof t.duration === "number" && t.duration >= SET_MIN_SECONDS) return true
  for (const dir of (t.relDir ?? "").split(/[/\\]/)) if (SET_DIR.test(dir)) return true
  return SET_NAME.test(t.fileName ?? "")
}

/** An album group on its way to being a Cluster. Everything the group says about
 *  itself "as written" is kept here, so the merge step never has to guess. */
interface AlbumGroup {
  /** the cluster's key: "album:" + the album artist + "|" + the album */
  key: string
  /** the album as written on the first track to open the group */
  album: string
  /** the album artist as written on the first track, null when there is none */
  artist: string | null
  /** normTitle of the album: what the various-artists merge weighs */
  titleKey: string
  /** where the first track sits, relative to the library root */
  relDir: string
  /** at least one track of this group carries an album artist of its own */
  hasAlbumArtist: boolean
  trackIds: number[]
}

/** Album clusters that name the same album in the same folder. */
interface AlbumBucket {
  groups: AlbumGroup[]
  /** the group that opened the bucket, whose album and folder name the merged cluster */
  first: AlbumGroup
}

/** The last folder name of a relative path, null when there isn't one. */
function lastDir(relDir: string | undefined): string | null {
  let last: string | null = null
  for (const part of (relDir ?? "").split(/[/\\]/)) if (part.trim()) last = part.trim()
  return last
}

const compare = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" })

/** Whether these clusters are one various-artists compilation: more than one of
 *  them, no track carrying an album artist of its own, and - the buckets are
 *  gathered by album and folder already - all their tracks in the same folder. */
const isVariousArtists = (groups: AlbumGroup[]) => groups.length > 1 && groups.every((g) => !g.hasAlbumArtist)

export function clusterTracks(tracks: ClusterInput[]): Cluster[] {
  const sets = new Map<string, Cluster>()
  const albums = new Map<string, AlbumGroup>()
  const unknown: number[] = []

  for (const t of tracks) {
    if (isSetFile(t)) {
      // Every set in the same folder is one cluster: they are sides of the same
      // recording, and the folder is the only thing holding them together.
      const key = `set:${t.relDir ?? ""}`
      const group = sets.get(key)
      if (group) group.trackIds.push(t.id)
      else sets.set(key, { key, kind: "set", artist: null, album: lastDir(t.relDir), trackIds: [t.id] })
      continue
    }

    const album = (t.tags.album ?? "").trim()
    if (album && !isPlaceholder("album", album)) {
      const who = (t.tags.albumArtist ?? "").trim() || (t.tags.artist ?? "").trim()
      const titleKey = normTitle(album)
      const key = `album:${normArtist(who)}|${titleKey}`
      const hasAlbumArtist = !!(t.tags.albumArtist ?? "").trim()
      const group = albums.get(key)
      if (group) {
        group.trackIds.push(t.id)
        if (hasAlbumArtist) group.hasAlbumArtist = true
      } else {
        albums.set(key, { key, album, artist: who || null, titleKey, relDir: t.relDir ?? "", hasAlbumArtist, trackIds: [t.id] })
      }
      continue
    }

    unknown.push(t.id)
  }

  const buckets = new Map<string, AlbumBucket>()
  for (const g of albums.values()) {
    const known = buckets.get(`${g.titleKey}\u0000${g.relDir}`)
    if (known) known.groups.push(g)
    else buckets.set(`${g.titleKey}\u0000${g.relDir}`, { groups: [g], first: g })
  }

  const albumClusters: Cluster[] = []
  for (const b of buckets.values()) {
    if (isVariousArtists(b.groups)) {
      // One compilation, no one artist to credit.
      albumClusters.push({
        key: `album:various|${b.first.titleKey}|${b.first.relDir}`,
        kind: "album",
        artist: null,
        album: b.first.album,
        trackIds: b.groups.flatMap((g) => g.trackIds),
      })
      continue
    }
    for (const g of b.groups) albumClusters.push({ key: g.key, kind: "album", artist: g.artist, album: g.album, trackIds: g.trackIds })
  }
  albumClusters.sort((a, b) => compare(a.artist ?? "", b.artist ?? "") || compare(a.album ?? "", b.album ?? ""))

  const setClusters = [...sets.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))

  const out: Cluster[] = [...albumClusters, ...setClusters]
  if (unknown.length) out.push({ key: "unknown", kind: "unknown", artist: null, album: null, trackIds: unknown })
  return out
}
