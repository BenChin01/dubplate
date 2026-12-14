// clusters: group a library's files before anything is looked up online, the way
// Picard's "Cluster" does. A folder is not an album - one folder can hold ten
// thousand songs from hundreds of albums - so tracks are grouped by what their
// own tags say: the album artist and album they name, the sets and clash tapes
// that are whole recordings of their own, and everything else in one unknown
// heap. Nothing is lumped together without a clear sign. Tags only,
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

/** A file this long is taken for a whole set, clash or tape side - but only when
 *  nothing on the file itself names the album it belongs to. */
export const SET_MIN_SECONDS = 1200

/** A folder that holds sets and clash tapes rather than album tracks. */
const SET_DIR = /^(sets?|sound ?clash(es)?|tapes?|tape ?packs?)$/i
/** A file named as a side of a set, as a clash or as a live set: "Side A", "Sound Clash", "Live Set". */
const SET_NAME = /\b(side [ab]|sound ?clash|live set)\b/i

/** The album a file names, as written: "" when its album tag is blank or a placeholder. */
function namedAlbum(t: ClusterInput): string {
  const album = (t.tags.album ?? "").trim()
  return !album || isPlaceholder("album", album) ? "" : album
}

const VARIOUS_ALBUM_ARTIST = /^(various(\s+artists)?|va|v\.a\.?)$/i

/** Who a file credits its album to: the albumArtist tag, else the track's own
 *  artist. "" when the file says nothing worth trusting: blank or a placeholder. */
function creditedArtist(t: ClusterInput): string {
  const albumArtist = (t.tags.albumArtist ?? "").trim()
  // A compilation's own credit: "Various Artists" on the albumArtist tag is a real answer.
  if (VARIOUS_ALBUM_ARTIST.test(albumArtist)) return albumArtist
  const who = albumArtist || (t.tags.artist ?? "").trim()
  return !who || isPlaceholder("artist", who) ? "" : who
}

/** Whether a file is a whole recording of its own: kept in a folder of sets, or
 *  named as a side, a clash or a live set - always - or long enough to be one
 *  while nothing on it names an album. */
export function isSetFile(t: ClusterInput): boolean {
  for (const dir of (t.relDir ?? "").split(/[/\\]/)) if (SET_DIR.test(dir)) return true
  if (SET_NAME.test(t.fileName ?? "")) return true
  // Length alone says nothing about which album a file belongs to, so it only
  // makes a set when the file names no album of its own.
  if (typeof t.duration === "number" && t.duration >= SET_MIN_SECONDS) return !namedAlbum(t)
  return false
}

/** An album group on its way to being a Cluster. Everything the group says about
 *  itself "as written" is kept here, so nothing is ever guessed at later. */
interface AlbumGroup {
  /** the cluster's key: "album:" + the album artist + "|" + the album */
  key: string
  /** the album as written on the first track to open the group */
  album: string
  /** the album artist as written on the first track: the file says who, so we know */
  artist: string
  trackIds: number[]
}

/** The last folder name of a relative path, null when there isn't one. */
function lastDir(relDir: string | undefined): string | null {
  let last: string | null = null
  for (const part of (relDir ?? "").split(/[/\\]/)) if (part.trim()) last = part.trim()
  return last
}

const compare = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" })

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

    const album = namedAlbum(t)
    if (album) {
      const who = creditedArtist(t)
      // Nobody trustworthy to credit for it, so it's no one's album: the heap.
      if (!who) {
        unknown.push(t.id)
        continue
      }
      const key = `album:${normArtist(who)}|${normTitle(album)}`
      const group = albums.get(key)
      if (group) group.trackIds.push(t.id)
      else albums.set(key, { key, album, artist: who, trackIds: [t.id] })
      continue
    }

    unknown.push(t.id)
  }

  // Album clusters are only ever keyed by the album artist and the album. Two
  // artists naming one album stay two clusters: a real compilation says
  // "Various Artists" as its album artist, and that already groups it.
  const albumClusters: Cluster[] = [...albums.values()].map((g) => ({
    key: g.key,
    kind: "album" as const,
    artist: g.artist,
    album: g.album,
    trackIds: g.trackIds,
  }))
  albumClusters.sort((a, b) => compare(a.artist ?? "", b.artist ?? "") || compare(a.album ?? "", b.album ?? ""))

  const setClusters = [...sets.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))

  const out: Cluster[] = [...albumClusters, ...setClusters]
  if (unknown.length) out.push({ key: "unknown", kind: "unknown", artist: null, album: null, trackIds: unknown })
  return out
}
