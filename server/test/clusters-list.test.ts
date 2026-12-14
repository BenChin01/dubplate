// Clusters: what a library's files group into from their own tags, before anything
// is looked up online. Two files naming one album are a cluster of their own, a
// file with no album tag sits in the unknown heap, and a track that's gone missing
// isn't counted at all.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { ExistingTags, Settings } from "../../shared/types"
import { listClusters } from "../clusters-list"
import { openDb, setDb } from "../db"
import { resetJobStateForTests, type JobContext } from "../jobs"
import * as repo from "../repo"
import { scanLibrary } from "../scanner"
import { DEFAULT_SETTINGS } from "../settings"
import { writeMp3 } from "./fixtures"

function settings(): Settings {
  const s = structuredClone(DEFAULT_SETTINGS)
  s.sources = Object.fromEntries(Object.entries(s.sources).map(([k, v]) => [k, { ...v, enabled: false }]))
  s.scrapers = []
  s.safety.readOnly = false
  s.artwork.fetch = false
  return s
}

let dir: string
const ctx = () => ({ job: { id: "j" }, log: () => {}, signal: new AbortController().signal, setTotal: () => {}, tick: () => {}, message: () => {}, tracksChanged: () => {}, filesChanged: () => {}, report: () => {} }) as unknown as JobContext

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dubplate-clusters-"))
  setDb(openDb(":memory:"))
  resetJobStateForTests()
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

/** A library holding two files of one album ("Landlord" by Giggs) and one with no album tag. */
async function scanFolder(): Promise<void> {
  const folder = path.join(dir, "Giggs", "Landlord")
  fs.mkdirSync(folder, { recursive: true })
  for (const f of ["01 - Giggs - Landlord.mp3", "02 - Giggs - Round Here.mp3", "03 - Untitled.mp3"]) writeMp3(path.join(folder, f))
  const lib = repo.addLibrary(dir, "Music")
  await scanLibrary(lib, settings(), ctx())
}

const idOf = (filename: string) => repo.queryTracks({}).items.find((t) => t.filename === filename)!.id
const tag = (filename: string, tags: ExistingTags) => repo.updateTrack(idOf(filename), { tags: { ...repo.getTrack(idOf(filename))!.tags, ...tags } })

describe("clusters", () => {
  it("groups a library's files by what their own tags say", async () => {
    await scanFolder()
    tag("01 - Giggs - Landlord.mp3", { artist: "Giggs", album: "Landlord" })
    tag("02 - Giggs - Round Here.mp3", { artist: "Giggs", album: "Landlord" })
    const clusters = listClusters()
    expect(clusters).toHaveLength(2)
    expect(clusters[0]).toMatchObject({
      libraryId: 1,
      library: "Music",
      kind: "album",
      artist: "Giggs",
      album: "Landlord",
      tracks: 2,
      toApprove: 2,
      approved: 0,
      done: 0,
    })
    expect(clusters[0].key).toMatch(/^album:/)
    expect([...clusters[0].trackIds].sort()).toEqual([idOf("01 - Giggs - Landlord.mp3"), idOf("02 - Giggs - Round Here.mp3")].sort())
    // The file with no album tag is the heap everything else lands in.
    expect(clusters[1]).toMatchObject({ kind: "unknown", artist: null, album: null, tracks: 1, toApprove: 1 })
    expect(clusters[1].trackIds).toEqual([idOf("03 - Untitled.mp3")])
  })

  it("counts each group's tracks as they're approved or cut", async () => {
    await scanFolder()
    tag("01 - Giggs - Landlord.mp3", { artist: "Giggs", album: "Landlord" })
    tag("02 - Giggs - Round Here.mp3", { artist: "Giggs", album: "Landlord" })
    repo.updateTrack(idOf("01 - Giggs - Landlord.mp3"), { status: "approved" })
    repo.updateTrack(idOf("02 - Giggs - Round Here.mp3"), { status: "done" })
    const clusters = listClusters()
    expect(clusters[0]).toMatchObject({ tracks: 2, approved: 1, done: 1, toApprove: 0 })
    expect(clusters[1]).toMatchObject({ tracks: 1, toApprove: 1 })
  })

  it("leaves a missing track out", async () => {
    await scanFolder()
    tag("01 - Giggs - Landlord.mp3", { artist: "Giggs", album: "Landlord" })
    tag("02 - Giggs - Round Here.mp3", { artist: "Giggs", album: "Landlord" })
    repo.updateTrack(idOf("03 - Untitled.mp3"), { missing: true })
    const clusters = listClusters()
    expect(clusters).toHaveLength(1)
    expect(clusters[0]).toMatchObject({ tracks: 2, toApprove: 2 })
    expect([...clusters[0].trackIds].sort()).toEqual([idOf("01 - Giggs - Landlord.mp3"), idOf("02 - Giggs - Round Here.mp3")].sort())
  })
})
