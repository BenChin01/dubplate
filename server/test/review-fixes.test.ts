// written by the job
// Two things the review turned up: a folder whose tracks only share someone else's
// compilation is never put on it (unless a person names that option by hand), and
// the clusters listing reads the tracks only when the tracks change.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Candidate, ReleaseInfo, Settings, Track } from "../../shared/types"
import { albumOptions, proposeAlbum } from "../albums"
import { listClusters } from "../clusters-list"
import { openDb, setDb } from "../db"
import { resetJobStateForTests, type JobContext } from "../jobs"
import { scoreAndSave } from "../pipeline"
import { recordFolder } from "../positions"
import * as repo from "../repo"
import { scanLibrary } from "../scanner"
import { DEFAULT_SETTINGS } from "../settings"
import { writeMp3 } from "./fixtures"

const ALBUM = "ba41a7ba-1033-4e5f-bdf8-1a55551d0802"
const ALBUM_B = "3c3c3c3c-4d4d-5e5e-6f6f-707070707070"
const SINGLE = "11111111-2222-3333-4444-555555555555"
const COMP = "99999999-8888-7777-6666-555555555555"

const rel = (id: string, title: string, kind: ReleaseInfo["kind"], extra: Partial<ReleaseInfo> = {}): ReleaseInfo => ({
  source: "musicbrainz",
  title,
  kind,
  own: true,
  id,
  artist: "Dizzee Rascal",
  status: "Official",
  date: "2003-07-21",
  ...extra,
})
/** A label sampler: not the artist's own, so it ranks like a compilation. */
const COMPILATION = rel(COMP, "Grime Classics", "compilation", { own: false, artist: "Various Artists" })

const mbHit = (title: string, recording: string, releases: ReleaseInfo[]): Candidate => ({
  source: "musicbrainz",
  sourceLabel: "MusicBrainz",
  artist: "Dizzee Rascal",
  artists: ["Dizzee Rascal"],
  title,
  album: releases[0]?.title,
  url: `https://musicbrainz.org/recording/${recording}`,
  externalId: recording,
  ids: { mbRecordingId: recording, mbReleaseId: releases[0]?.id, mbArtistIds: ["dizzee"] },
  sourceScore: 1,
  releases: releases.map((r) => ({ ...r, recordingId: recording })),
})

/** The compilation in full, as MusicBrainz would answer for it. */
const COMP_BODY = {
  id: COMP,
  title: "Grime Classics",
  date: "2003-07-21",
  status: "Official",
  country: "UK",
  barcode: "5099902688704",
  "artist-credit": [{ name: "Various Artists" }],
  "release-group": { id: "11111111-2222-3333-4444-555555555550", "primary-type": "Album", "secondary-types": ["Compilation"] },
  "label-info": [{ "catalog-number": "CLASS1", label: { name: "Some Label" } }],
  "cover-art-archive": { front: false },
  media: [
    {
      position: 1,
      format: "CD",
      tracks: [
        { number: "1", position: 1, title: "Sittin Here", length: 200000, "artist-credit": [{ name: "Dizzee Rascal" }] },
        { number: "2", position: 2, title: "Meaningless", length: 210000, "artist-credit": [{ name: "Dizzee Rascal" }] },
        { number: "3", position: 3, title: "I Luv U", length: 190000, "artist-credit": [{ name: "Dizzee Rascal" }] },
      ],
    },
  ],
}

/** Everything 404s except the compilation release, which is served in full. */
function stub() {
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input)
    return url.includes(`/release/${COMP}`)
      ? new Response(JSON.stringify(COMP_BODY), { status: 200, headers: { "content-type": "application/json" } })
      : new Response("{}", { status: 404 })
  })
}

function settings(): Settings {
  const s = structuredClone(DEFAULT_SETTINGS)
  s.sources = Object.fromEntries(Object.entries(s.sources).map(([k, v]) => [k, { ...v, enabled: k === "musicbrainz" }]))
  s.scrapers = []
  s.safety.readOnly = false
  s.artwork.fetch = false
  return s
}

const ctx = () => ({ job: { id: "j" }, log: () => {}, signal: new AbortController().signal, setTotal: () => {}, tick: () => {}, message: () => {}, tracksChanged: () => {}, filesChanged: () => {}, report: () => {} }) as unknown as JobContext

/** ID3v2.3's length: four bytes, seven bits each. */
const synchsafe = (n: number) => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f])

/** A valid mp3 carrying the given ID3v2.3 text frames. */
function writeTaggedMp3(file: string, frames: [id: string, value: string][]) {
  writeMp3(file)
  const body = frames.map(([id, value]) => {
    const text = Buffer.from(value, "ascii")
    const frame = Buffer.concat([Buffer.from(id, "ascii"), Buffer.alloc(4), Buffer.from([0, 0]), Buffer.from([0]), text])
    frame.writeUInt32BE(text.length + 1, 4)
    return frame
  })
  const header = Buffer.concat([Buffer.from("ID3", "ascii"), Buffer.from([3, 0, 0]), synchsafe(body.reduce((n, f) => n + f.length, 0))])
  fs.writeFileSync(file, Buffer.concat([header, ...body, fs.readFileSync(file)]))
}

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dubplate-review-"))
  setDb(openDb(":memory:"))
  resetJobStateForTests()
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

interface Song {
  name: string
  title: string
  releases: ReleaseInfo[]
}

/** A folder of one artist's songs, each track decided on its own from its own hits. */
async function folderOf(songs: Song[], folderName = "Boy In Da Corner (2003)"): Promise<Track[]> {
  const folder = path.join(dir, "Dizzee Rascal", folderName)
  fs.mkdirSync(folder, { recursive: true })
  for (const s of songs) writeMp3(path.join(folder, s.name))
  const lib = repo.addLibrary(dir, "Music")
  await scanLibrary(lib, settings(), ctx())
  for (const [i, row] of repo.queryTracks({ sort: "filename", dir: "asc" }).items.entries()) {
    repo.updateTrack(row.id, { candidates: [mbHit(songs[i].title, `rec-${i + 1}`, songs[i].releases)] })
    scoreAndSave(repo.getTrack(row.id)!, settings())
  }
  return repo.queryTracks({ sort: "filename", dir: "asc" }).items.map((t) => repo.getTrack(t.id)!)
}

/**
 * Three of one artist's songs, each on a release of its own *and* on a label
 * sampler: the sampler is the only release they have in common.
 */
const threeSongs: Song[] = [
  { name: "01 - Dizzee Rascal - Sittin Here.mp3", title: "Sittin Here", releases: [rel(ALBUM, "Boy in da Corner", "album"), COMPILATION] },
  { name: "02 - Dizzee Rascal - Meaningless.mp3", title: "Meaningless", releases: [rel(ALBUM_B, "Meaningless", "album"), COMPILATION] },
  { name: "03 - Dizzee Rascal - I Luv U.mp3", title: "I Luv U", releases: [rel(SINGLE, "Stop Dat", "single", { date: "2003-05-01" }), COMPILATION] },
]

describe("a folder whose only shared release is someone else's compilation", () => {
  it("proposes no release when nobody has chosen an option", async () => {
    stub()
    const tracks = await folderOf(threeSongs)
    const { options } = albumOptions(tracks, recordFolder(tracks[0].relDir))
    expect(options[0]).toMatchObject({ key: "grime classics", covers: 3, compilation: true })
    const proposal = await proposeAlbum(tracks.map((t) => t.id), settings())
    expect(proposal.chosen).toBeNull()
    expect(proposal.release).toBeNull()
    expect(proposal.fields.title).toBe("")
    expect(proposal.matches.every((m) => m.index === null)).toBe(true)
    // Still offered - the Albums page lets a person choose it by hand.
    expect(proposal.options.some((o) => o.compilation)).toBe(true)
  })

  it("puts the folder on the compilation when a person names that option", async () => {
    stub()
    const tracks = await folderOf(threeSongs)
    const { options } = albumOptions(tracks, recordFolder(tracks[0].relDir))
    const key = options.find((o) => o.compilation)?.key
    expect(key).toBe("grime classics")
    const proposal = await proposeAlbum(tracks.map((t) => t.id), settings(), { option: key })
    expect(proposal.chosen).toBe(key)
    expect(proposal.release?.id).toBe(COMP)
    expect(proposal.fields.title).toBe("Grime Classics")
  })
})

describe("listClusters", () => {
  it("reads the tracks only when they change", async () => {
    stub()
    await folderOf(threeSongs)
    const first = listClusters()
    // Untagged files: one unknown heap.
    expect(first.map((c) => c.tracks)).toEqual([3])
    expect(listClusters()).toEqual(first)
    // Two tagged files in another folder of the same library.
    const more = path.join(dir, "Dizzee Rascal", "Boy in da Corner (2003)")
    fs.mkdirSync(more, { recursive: true })
    for (const name of ["04 - Dizzee Rascal - 2003.mp3", "05 - Dizzee Rascal - Hypa Hypa.mp3"]) {
      writeTaggedMp3(path.join(more, name), [["TPE1", "Dizzee Rascal"], ["TALB", "Boy in da Corner"]])
    }
    await scanLibrary(repo.listLibraries()[0], settings(), ctx())
    const after = listClusters()
    expect(after).not.toEqual(first)
    expect(after.find((c) => c.album === "Boy in da Corner")?.tracks).toBe(2)
    expect(listClusters()).toEqual(after)
  })
})
