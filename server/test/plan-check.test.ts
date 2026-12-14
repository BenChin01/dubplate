// written by the job
import { describe, expect, it } from "vitest"
import type { PlanItem } from "../../shared/types"
import { planKey, samePlan } from "../plan-check"

function item(over: Partial<PlanItem> = {}): PlanItem {
  return {
    trackId: 1,
    fromPath: "/library/a.mp3",
    toPath: "/library/01 - A.mp3",
    fromName: "a.mp3",
    toName: "01 - A.mp3",
    fromDir: "",
    toDir: "",
    rename: true,
    tags: {},
    tagChanges: [{ field: "title", before: "a", after: "A" }],
    issues: [],
    blocked: false,
    confidence: 92,
    ...over,
  }
}

const ART = { hash: "abc123", source: "musicbrainz" as const }

describe("planKey", () => {
  it("keys the same plan the same way, whatever order the rows come in", () => {
    const a = item()
    const b = item({ trackId: 2, toPath: "/library/02 - B.mp3", tagChanges: [{ field: "album", before: null, after: "B" }] })
    expect(planKey([a, b])).toBe(planKey([b, a]))
    expect(samePlan([a, b], [b, a])).toBe(true)
  })

  it("spots a different destination", () => {
    expect(samePlan([item()], [item({ toPath: "/library/elsewhere.mp3" })])).toBe(false)
  })

  it("spots a different value to write", () => {
    expect(samePlan([item()], [item({ tagChanges: [{ field: "title", before: "a", after: "A (remaster)" }] })])).toBe(false)
  })

  it("tells artwork that is waiting from artwork that will be written", () => {
    const waiting = item({ art: { waiting: true, replaces: false, before: null, after: ART } })
    const written = item({ art: { waiting: false, replaces: false, before: null, after: ART } })
    expect(samePlan([waiting], [written])).toBe(false)
  })

  it("ignores the values the files already have", () => {
    expect(samePlan([item()], [item({ tagChanges: [{ field: "title", before: "something else entirely", after: "A" }] })])).toBe(true)
  })

  it("ignores the order the tag changes are listed in", () => {
    const one = item({ tagChanges: [{ field: "title", before: null, after: "A" }, { field: "year", before: null, after: 2004 }] })
    const two = item({ tagChanges: [{ field: "year", before: null, after: 2004 }, { field: "title", before: null, after: "A" }] })
    expect(samePlan([one], [two])).toBe(true)
  })
})
