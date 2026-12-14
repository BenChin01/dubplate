// What the album screen's "Write these changes" promised is what gets written: each
// file is re-checked just before it is written, and left alone if it changed.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { Settings, Track } from "../../shared/types"
import { openDb, setDb } from "../db"
import { buildPlan, executePlan } from "../executor"
import type { JobContext } from "../jobs"
import * as repo from "../repo"
import { scanLibrary } from "../scanner"
import { DEFAULT_SETTINGS } from "../settings"
import { readManagedTags } from "../tagger"
import { writeMp3 } from "./fixtures"

let dir: string

function ctx(warns?: string[]): JobContext {
  const job = { id: "t", kind: "scan", status: "running", label: "t", total: 0, done: 0, failed: 0, message: null, createdAt: "", startedAt: null, finishedAt: null } as JobContext["job"]
  return {
    job,
    signal: new AbortController().signal,
    setTotal: (n) => void (job.total = n),
    tick: (ok = true) => void (ok ? job.done++ : job.failed++),
    message: () => {},
    log: (level, message) => {
      if (level === "warn") warns?.push(message)
    },
    tracksChanged: () => {},
    filesChanged: () => {},
    report: () => {},
  }
}

const settings: Settings = structuredClone({ ...DEFAULT_SETTINGS, safety: { readOnly: false } })

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dubplate-recheck-"))
  setDb(openDb(":memory:"))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

/** Two approved tracks, and the plan the album screen would have shown. */
async function approvedPair(): Promise<Track[]> {
  writeMp3(path.join(dir, "tenor saw - ring the alarm.mp3"))
  writeMp3(path.join(dir, "sister nancy - bam bam.mp3"))
  const lib = repo.addLibrary(dir, "Test")
  await scanLibrary(lib, settings, ctx())
  expect(repo.queryTracks({}).items).toHaveLength(2)
  for (const t of repo.queryTracks({}).items) {
    const tenor = t.filename.startsWith("tenor")
    repo.updateTrack(t.id, {
      final: { artists: [tenor ? "Tenor Saw" : "Sister Nancy"], featuring: [], title: tenor ? "Ring The Alarm" : "Bam Bam" },
      status: "approved",
    })
  }
  return repo.getTracks(repo.queryTrackIds({}))
}

const rowsFor = (trackId: number) => repo.listOperations(undefined, 5000).filter((o) => o.trackId === trackId)

describe("re-checking each file before it's written", () => {
  it("leaves a file alone when it changed on disk during the job", async () => {
    const plan = buildPlan(await approvedPair(), settings)
    expect(plan.every((p) => !p.blocked)).toBe(true)
    const alarm = plan.find((p) => p.fromName.startsWith("tenor"))!
    const bam = plan.find((p) => p.fromName.startsWith("sister"))!
    // Somebody edits the file after the owner approved the plan; what must survive is that edited file.
    fs.appendFileSync(alarm.fromPath, "edited")
    const bytes = fs.readFileSync(alarm.fromPath)
    const tags = readManagedTags(alarm.fromPath)
    const warns: string[] = []
    await executePlan(plan, settings, { dryRun: false, expect: plan }, ctx(warns))
    expect(fs.readFileSync(alarm.fromPath).equals(bytes)).toBe(true)
    expect(readManagedTags(alarm.fromPath)).toEqual(tags)
    expect(rowsFor(alarm.trackId)).toEqual([])
    expect(repo.getTrack(alarm.trackId)!.status).not.toBe("done")
    // The other file is written as usual.
    expect(fs.existsSync(bam.toPath)).toBe(true)
    expect(repo.getTrack(bam.trackId)!.status).toBe("done")
    expect(readManagedTags(bam.toPath)).toMatchObject({ title: "Bam Bam" })
    expect(warns.join("\n")).toContain(`Skipped ${alarm.fromName}`)
  })

  it("leaves a file alone when its track changed in the database during the job", async () => {
    const plan = buildPlan(await approvedPair(), settings)
    const alarm = plan.find((p) => p.fromName.startsWith("tenor"))!
    const bam = plan.find((p) => p.fromName.startsWith("sister"))!
    // The album was corrected after the plan was approved, so the file it would
    // become is no longer what the owner saw.
    repo.updateTrack(alarm.trackId, { final: { ...repo.getTrack(alarm.trackId)!.final!, title: "Ring The Alarm (Edit)" } })
    const warns: string[] = []
    await executePlan(plan, settings, { dryRun: false, expect: plan }, ctx(warns))
    expect(fs.existsSync(alarm.fromPath)).toBe(true)
    expect(fs.existsSync(alarm.toPath)).toBe(false)
    expect(rowsFor(alarm.trackId)).toEqual([])
    expect(repo.getTrack(alarm.trackId)!.status).not.toBe("done")
    expect(fs.existsSync(bam.toPath)).toBe(true)
    expect(repo.getTrack(bam.trackId)!.status).toBe("done")
    expect(warns.join("\n")).toContain(`Skipped ${alarm.fromName}`)
  })

  it("writes everything when there was nothing to re-check against", async () => {
    const plan = buildPlan(await approvedPair(), settings)
    const warns: string[] = []
    await executePlan(plan, settings, { dryRun: false }, ctx(warns))
    for (const p of plan) expect(fs.existsSync(p.toPath)).toBe(true)
    expect(warns.join("\n")).not.toContain("Skipped")
  })

  it("writes both files when nothing changed since the plan was approved", async () => {
    const plan = buildPlan(await approvedPair(), settings)
    const warns: string[] = []
    await executePlan(plan, settings, { dryRun: false, expect: plan }, ctx(warns))
    for (const p of plan) {
      expect(fs.existsSync(p.toPath)).toBe(true)
      expect(repo.getTrack(p.trackId)!.status).toBe("done")
    }
    expect(warns.join("\n")).not.toContain("Skipped")
  })

  it("skips a track that isn't on the approved list", async () => {
    const plan = buildPlan(await approvedPair(), settings)
    const alarm = plan.find((p) => p.fromName.startsWith("tenor"))!
    const bam = plan.find((p) => p.fromName.startsWith("sister"))!
    const bytes = fs.readFileSync(alarm.fromPath)
    const warns: string[] = []
    await executePlan(plan, settings, { dryRun: false, expect: [bam] }, ctx(warns))
    expect(fs.existsSync(alarm.fromPath)).toBe(true)
    expect(fs.readFileSync(alarm.fromPath).equals(bytes)).toBe(true)
    expect(fs.existsSync(alarm.toPath)).toBe(false)
    expect(rowsFor(alarm.trackId)).toEqual([])
    expect(repo.getTrack(alarm.trackId)!.status).not.toBe("done")
    expect(fs.existsSync(bam.toPath)).toBe(true)
    expect(repo.getTrack(bam.trackId)!.status).toBe("done")
    expect(warns.join("\n")).toContain(`Skipped ${alarm.fromName}`)
  })
})
