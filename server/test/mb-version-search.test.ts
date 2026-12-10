// The MusicBrainz source searches by title alone, which hides the exact version a
// file is ("Hold It Down (Osunlade's Diaspora remix)") behind a dozen others.
// These check the source asks for the version by name, puts those hits first and
// still answers as it always did when there's no version, or the version search fails.

import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../sources/http", () => ({
  httpJson: vi.fn(),
  HttpError: class HttpError extends Error {
    status: number
    constructor(status: number, message: string) {
      super(message)
      this.status = status
    }
  },
}))

import { httpJson } from "../sources/http"
import { musicbrainz } from "../sources/catalog"
import type { SourceQuery } from "../sources/types"

const asked = vi.mocked(httpJson)

/** The query the source put in the URL it asked with. */
function queryOf(url: string): string {
  return new URL(url).searchParams.get("query") ?? ""
}

/** Just enough of a MusicBrainz recording to be searched, mapped and ordered. */
function recording(id: string, title: string, extra: Record<string, unknown> = {}) {
  return { id, title, ...extra }
}

function query(over: Partial<SourceQuery> = {}): SourceQuery {
  return {
    artists: ["4hero"],
    artist: "4hero",
    title: "Hold It Down",
    query: "4hero Hold It Down",
    extraQueries: [],
    duration: null,
    descriptiveTitle: false,
    filePath: "/music/4hero - Hold It Down.mp3",
    ...over,
  }
}

/** The adapter only reads `signal` from its context; nothing else is used. */
const ctx = { cfg: undefined, settings: undefined } as never

beforeEach(() => asked.mockReset())

describe("musicbrainz search", () => {
  it("searches the version the file says it is", async () => {
    asked.mockResolvedValue({ recordings: [] })
    await musicbrainz.search(query({ version: "Osunlade's Diaspora Remix" }), ctx)

    expect(asked).toHaveBeenCalledTimes(2)
    const [versionQuery, bareQuery] = asked.mock.calls.map(([url]) => queryOf(url as string))
    expect(versionQuery).toBe(`recording:"Hold It Down" AND artist:"4hero" AND recording:(Osunlade AND Diaspora)`)
    // The bare-title query is exactly what it was before.
    expect(bareQuery).toBe(`recording:"Hold It Down" AND artist:"4hero"`)
  })

  it("escapes and drops what a version search can't use", async () => {
    asked.mockResolvedValue({ recordings: [] })
    await musicbrainz.search(query({ version: "s Version VIP dubplate" }), ctx)

    const versionQuery = queryOf(asked.mock.calls[0][0] as string)
    // "s" and "Version" say nothing; the two real words are still asked for.
    expect(versionQuery).toContain("recording:(VIP AND dubplate)")
  })

  it("asks a one-word version without an AND", async () => {
    asked.mockResolvedValue({ recordings: [] })
    await musicbrainz.search(query({ version: "Diaspora Remix" }), ctx)

    const versionQuery = queryOf(asked.mock.calls[0][0] as string)
    // "Remix" says nothing, leaving one word, so no AND is asked for.
    expect(versionQuery).toBe(`recording:"Hold It Down" AND artist:"4hero" AND recording:(Diaspora)`)
  })

  it("puts the version's hits first and counts a recording once", async () => {
    const wanted = recording("rec-1", "Hold It Down (Osunlade's Diaspora remix)")
    asked.mockResolvedValueOnce({ recordings: [wanted, recording("rec-2", "Hold It Down")] })
    asked.mockResolvedValueOnce({ recordings: [recording("rec-2", "Hold It Down"), recording("rec-3", "Hold It Down (VIP)")] })

    const hits = await musicbrainz.search(query({ version: "Osunlade's Diaspora Remix" }), ctx)

    expect(hits.map((h) => h.externalId)).toEqual(["rec-1", "rec-2", "rec-3"])
  })

  it("asks once, as before, when the reading names no version", async () => {
    asked.mockResolvedValue({ recordings: [] })
    await musicbrainz.search(query(), ctx)

    expect(asked).toHaveBeenCalledTimes(1)
    expect(queryOf(asked.mock.calls[0][0] as string)).toBe(`recording:"Hold It Down" AND artist:"4hero"`)
  })

  it("answers as it did when the version search fails", async () => {
    asked.mockRejectedValueOnce(new Error("too many requests"))
    asked.mockResolvedValueOnce({ recordings: [recording("rec-1", "Hold It Down")] })

    const hits = await musicbrainz.search(query({ version: "Osunlade's Diaspora Remix" }), ctx)

    expect(hits.map((h) => h.externalId)).toEqual(["rec-1"])
    expect(asked).toHaveBeenCalledTimes(2)
  })

  it("is unchanged when the version search finds nothing", async () => {
    asked.mockResolvedValueOnce({ recordings: [] })
    asked.mockResolvedValueOnce({ recordings: [recording("rec-1", "Hold It Down")] })

    const hits = await musicbrainz.search(query({ version: "Dubplate" }), ctx)

    expect(hits.map((h) => h.externalId)).toEqual(["rec-1"])
  })
})
