import { describe, expect, it } from "vitest"
import type { AiParse, Candidate } from "../../shared/types"
import { scoreTrack, type ScoreInput } from "./confidence"
import { sameKindAs, versionKinds, versionParts } from "./normalize"
import { parseFilename } from "./filename-parser"

const thresholds = { autoThreshold: 90, reviewThreshold: 60, parseOnlyMax: 75 }
const weights = { musicbrainz: 1, discogs: 0.95, itunes: 0.85, deezer: 0.8, lastfm: 0.6, bandcamp: 0.75, acoustid: 1.3 }

function ai(partial: Partial<AiParse>): AiParse {
  return {
    artists: [],
    featuring: [],
    title: "",
    confidence: 0.9,
    reasoning: "test",
    alternatives: [],
    searchQueries: [],
    provider: "test",
    model: "test-model",
    ...partial,
  }
}

function cand(source: Candidate["source"], artist: string, title: string, extra: Partial<Candidate> = {}): Candidate {
  return { source, sourceLabel: source, artist, title, ...extra }
}

function input(over: Partial<ScoreInput>): ScoreInput {
  return { heuristic: null, ai: null, tags: {}, candidates: [], duration: null, weights, thresholds, ...over }
}

describe("scoreTrack", () => {
  it("auto-matches when several sources agree with the reading", () => {
    const d = scoreTrack(
      input({
        heuristic: parseFilename("03 - skepta - shutdown.mp3"),
        ai: ai({ artists: ["Skepta"], title: "Shutdown", confidence: 0.95 }),
        duration: 180,
        candidates: [
          cand("musicbrainz", "Skepta", "Shutdown", { duration: 181 }),
          cand("itunes", "Skepta", "Shutdown"),
          cand("deezer", "Skepta", "Shutdown"),
          cand("deezer", "Skepta", "That's Not Me"),
        ],
      })
    )
    expect(d.status).toBe("matched")
    expect(d.confidence).toBeGreaterThanOrEqual(90)
    expect(d.basis).toBe("sources")
    expect(d.artist).toBe("Skepta")
    expect(d.title).toBe("Shutdown")
    expect(d.clusters[0].sources).toEqual(expect.arrayContaining(["musicbrainz", "itunes", "deezer"]))
  })

  it("takes the riddim a riddim database gives, unless the reading already names one", () => {
    const tune = (riddim?: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Ring The Alarm", riddim }),
          weights: { ...weights, riddimguide: 0.75, reggaefever: 0.8 },
          candidates: [cand("musicbrainz", "Tenor Saw", "Ring The Alarm"), cand("riddimguide", "Tenor Saw", "Ring The Alarm", { riddim: "Stalag", label: "Techniques", year: 1985 })],
        })
      )
    expect(tune()).toMatchObject({ riddim: "Stalag", label: "Techniques", year: 1985 })
    expect(tune("Stalag 17").riddim).toBe("Stalag 17")
  })

  it("uses the source spelling but keeps the file's version", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["chronixx"], title: "here comes trouble", version: "Dubplate" }),
        candidates: [cand("musicbrainz", "Chronixx", "Here Comes Trouble"), cand("itunes", "Chronixx", "Here Comes Trouble")],
      })
    )
    expect(d.artists).toEqual(["Chronixx"])
    expect(d.title).toBe("Here Comes Trouble")
    expect(d.version).toBe("Dubplate")
  })

  it("caps parse-only readings below the auto threshold", () => {
    const d = scoreTrack(
      input({
        heuristic: parseFilename("12_buju_banton_vs_beenie_man_live_93_dubplate.mp3"),
        ai: ai({ artists: ["Buju Banton", "Beenie Man"], relation: "vs", title: "Live Clash", year: 1993, version: "Dubplate", confidence: 0.85 }),
      })
    )
    expect(d.confidence).toBeLessThanOrEqual(75)
    expect(d.status).not.toBe("matched")
    expect(d.warnings.join(" ")).toMatch(/No source confirmation/)
  })

  it("flags conflicts when strong clusters disagree", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Ring the Alarm", confidence: 0.6, alternatives: [{ artists: ["Tenor Saw"], title: "Fever" }] }),
        candidates: [
          cand("musicbrainz", "Tenor Saw", "Ring the Alarm"),
          cand("itunes", "Tenor Saw", "Ring the Alarm"),
          cand("discogs", "Tenor Saw", "Fever"),
          cand("deezer", "Tenor Saw", "Fever"),
        ],
      })
    )
    expect(d.status).toBe("conflict")
    expect(d.warnings.join(" ")).toMatch(/disagree/)
  })

  it("matches Title - Artist filenames via the swapped orientation", () => {
    const d = scoreTrack(
      input({
        heuristic: parseFilename("Murder She Wrote - Chaka Demus & Pliers.mp3"),
        candidates: [cand("musicbrainz", "Chaka Demus & Pliers", "Murder She Wrote"), cand("itunes", "Chaka Demus & Pliers", "Murder She Wrote")],
      })
    )
    expect(d.clusters.length).toBeGreaterThan(0)
    expect(d.clusters[0].relevance).toBeGreaterThan(0.8)
  })

  it("trusts an audio fingerprint over a useless filename", () => {
    const d = scoreTrack(
      input({
        heuristic: parseFilename("track 07.mp3"),
        candidates: [cand("acoustid", "Super Cat", "Ghetto Red Hot", { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    expect(d.basis).toBe("sources")
    expect(d.artists).toEqual(["Super Cat"])
    expect(d.factors.some((f) => f.key === "fingerprint")).toBe(true)
  })

  it("keeps duos credited as one act intact when respelling", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["chaka demus & pliers"], title: "murder she wrote" }),
        candidates: [cand("musicbrainz", "Chaka Demus & Pliers", "Murder She Wrote"), cand("itunes", "Chaka Demus & Pliers", "Murder She Wrote")],
      })
    )
    expect(d.artists).toEqual(["Chaka Demus & Pliers"])
  })

  it("respells each clash artist from the source credit", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["buju banton", "beenie man"], relation: "vs", title: "Murderer" }),
        candidates: [cand("musicbrainz", "Buju Banton", "Murderer"), cand("itunes", "Buju Banton", "Murderer")],
      })
    )
    expect(d.artists).toEqual(["Buju Banton", "beenie man"])
  })

  it("ignores irrelevant hits", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Kano"], title: "P's and Q's" }),
        candidates: [cand("itunes", "Taylor Swift", "Shake It Off")],
      })
    )
    expect(d.clusters).toHaveLength(0)
  })

  it("takes a fingerprint's version credit only when it is the same kind", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Missing", version: "Remix" }),
        context: { filename: "Missing (Remix).mp3", folders: [], preferOwnRelease: false },
        candidates: [cand("acoustid", "Tenor Saw", "Missing (Live at Wembley)", { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    expect(d.title).not.toMatch(/Live at Wembley/i)
  })

  it("drops a source's other version when the file names the original", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Track", version: "Original Mix" }),
        context: { filename: "Track (Original Mix).mp3", folders: [], preferOwnRelease: false },
        candidates: [cand("acoustid", "Tenor Saw", "Track (Radio Edit)", { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    expect(d.title).not.toMatch(/Radio Edit/)
  })

  it("sends a cut version part to the review list, never the matched list", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Missing", version: "Remix", confidence: 0.95 }),
        context: { filename: "Missing (Calibre Remix).mp3", folders: [], preferOwnRelease: false },
        duration: 180,
        candidates: [
          cand("musicbrainz", "Tenor Saw", "Missing (Radio Edit)"),
          cand("discogs", "Tenor Saw", "Missing (Radio Edit)"),
          cand("acoustid", "Tenor Saw", "Missing (Radio Edit)", { fingerprint: true, sourceScore: 0.97, duration: 180 }),
        ],
      })
    )
    expect(d.status).toBe("review")
    expect(d.warnings.find((w) => w.startsWith('Took "(Radio Edit)" out'))).toBeDefined()
  })

  it("leaves the status alone when the source's title has nothing cut out of it", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Missing (Calibre Remix)", version: "Remix", confidence: 0.95 }),
        context: { filename: "Missing (Calibre Remix).mp3", folders: [], preferOwnRelease: false },
        duration: 180,
        candidates: [
          cand("musicbrainz", "Tenor Saw", "Missing (Calibre Remix)"),
          cand("discogs", "Tenor Saw", "Missing (Calibre Remix)"),
          cand("acoustid", "Tenor Saw", "Missing (Calibre Remix)", { fingerprint: true, sourceScore: 0.97, duration: 180 }),
        ],
      })
    )
    expect(d.status).toBe("matched")
    expect(d.warnings.some((w) => w.startsWith("Took \"("))).toBe(false)
  })

  it("keeps a fingerprint's version credit of the same kind", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Missing", version: "Remix" }),
        context: { filename: "Missing (Remix).mp3", folders: [], preferOwnRelease: false },
        candidates: [cand("acoustid", "Tenor Saw", "Missing (Calibre Remix)", { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    expect(d.title).toMatch(/Calibre Remix/)
  })

  // The strict live rule keeps an uncertain bracket as the song's own words, so versionMatch can never
  // see a clash in it: a hit that says "live" there is flagged for a look, never auto-matched on.
  it("flags a hit that may be a live recording the file never named", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Song" }),
        context: { filename: "Song (Calibre Remix).mp3", folders: [], preferOwnRelease: false },
        candidates: [cand("acoustid", "Tenor Saw", "Song (Live in Paris)", { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("flags a hit whose live words are the song's own, where the two can't be told apart", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Song" }),
        context: { filename: "Song (Calibre Remix).mp3", folders: [], preferOwnRelease: false },
        candidates: [cand("acoustid", "Tenor Saw", "Song (Where We Live)", { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("leaves a file that says live itself alone", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Song", version: "Live in Paris" }),
        context: { filename: "Song (Live in Paris).mp3", folders: [], preferOwnRelease: false },
        candidates: [cand("acoustid", "Tenor Saw", "Song (Live in Paris)", { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    // Review, not matched: the scoring from before this change already sends this fixture to review (checked against
    // commit 43c2288). What this test is about is the missing "may be a live recording" warning below.
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).not.toMatch(/may be a live recording/)
  })

  it("leaves a hit with no live bracket alone", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Song" }),
        context: { filename: "Song (Calibre Remix).mp3", folders: [], preferOwnRelease: false },
        candidates: [cand("acoustid", "Tenor Saw", "Song (Radio Edit)", { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    expect(d.status).toBe("matched")
    expect(d.warnings.join(" ")).not.toMatch(/may be a live recording/)
  })

  // ---- a possible live recording is never auto-matched silently ----
  it("sends a cut version part with no audio behind it to review", () => {
    // Control first: the very same input, only the sources name the file's own version. It has to
    // auto-match, so the review below is the cut's doing and not a low score.
    const scored = (titles: [Candidate["source"], string][]) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Missing", version: "Remix", confidence: 0.95 }),
          context: { filename: "Missing (Remix).mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: titles.map(([source, title]) => cand(source, "Tenor Saw", title, { duration: 181 })),
        })
      )
    expect(scored([["musicbrainz", "Missing (Remix)"], ["discogs", "Missing (Remix)"], ["itunes", "Missing (Remix)"]]).status).toBe("matched")
    const d = scored([["musicbrainz", "Missing (Radio Edit)"], ["discogs", "Missing (Radio Edit)"], ["itunes", "Missing (Radio Edit)"]])
    expect(d.status).toBe("review")
    expect(d.warnings.find((w) => w.startsWith('Took "(Radio Edit)" out'))).toBeDefined()
  })

  it("flags a hit naming a live place the file never named", () => {
    // Control first: the same hit under the file's own title must auto-match.
    const scored = (titles: string[]) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
          context: { filename: "Song (Live in London).mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: titles.map((title) => cand("acoustid", "Tenor Saw", title, { fingerprint: true, sourceScore: 0.97, duration: 181 })),
        })
      )
    expect(scored(["Song"]).status).toBe("matched")
    const d = scored(["Song (Live in Paris)"])
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("sees the live words inside a nested bracket", () => {
    // Control first: the same hit under the file's own title must auto-match.
    const scored = (titles: string[]) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
          context: { filename: "Song.mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: titles.map((title) => cand("acoustid", "Tenor Saw", title, { fingerprint: true, sourceScore: 0.97, duration: 181 })),
        })
      )
    expect(scored(["Song"]).status).toBe("matched")
    const d = scored(["Song ([1998] Live in Paris)"])
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("sees the live words inside a nested bracket when the file names a version of its own", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
        context: { filename: "Song (Live in London).mp3", folders: [], preferOwnRelease: false },
        duration: 180,
        candidates: [cand("acoustid", "Tenor Saw", "Song ([1998] Live in Paris)", { fingerprint: true, sourceScore: 0.97, duration: 181 })],
      })
    )
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("flags a hit after a dash that names another version as a clash, not a maybe-live", () => {
    // versionParts reads "Live in Paris" after a dash as a version part, so versionMatch sees this as
    // a clash with the file's own "(Calibre Remix)" - the audio warning, not the live one.
    const scored = (title: string) => scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Song", version: "Calibre Remix", confidence: 0.95 }),
        context: { filename: "Song (Calibre Remix).mp3", folders: [], preferOwnRelease: false },
        duration: 180,
        candidates: [cand("acoustid", "Tenor Saw", title, { fingerprint: true, sourceScore: 0.97, duration: 181 })],
      })
    )
    expect(scored("Song").status).toBe("matched")
    const d = scored("Song - Live in Paris")
    expect(d.status).toBe("review")
    expect(d.warnings.find((w) => w.startsWith('The audio matches "Song - Live in Paris"'))).toBeDefined()
    expect(d.warnings.join(" ")).not.toMatch(/may be a live recording/)
  })

  it.each([
    { artist: "Live", title: "Lightning Crashes", filename: "Lightning Crashes - Live.mp3" },
    { artist: "Hole", title: "Violet", filename: "Violet - Live Through This.mp3" },
    { artist: "Live", title: "Lightning Crashes", filename: "Lightning Crashes (Live) - Bonus.mp3" },
    { artist: "Hole", title: "Violet", filename: "Ultraviolet (Live).mp3" },
  ])("reviews a live hit that $filename does not identify as its title", ({ artist, title, filename }) => {
    const scored = (hitTitle: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: [artist], title, confidence: 0.95 }),
          context: { filename, folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [cand("acoustid", artist, hitTitle, { fingerprint: true, sourceScore: 1, duration: 181 })],
        })
      )
    expect(scored(title).status).toBe("matched")
    const d = scored(`${title} (Live)`)
    expect(d.confidence).toBeGreaterThanOrEqual(thresholds.autoThreshold)
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it.each([
    { plainTitle: "Song", tag: "Song - Livewire", hit: "Song - Live" },
    { plainTitle: "Violet", tag: "Ultraviolet (Live)", hit: "Violet (Live)" },
    { plainTitle: "Violet", tag: "Violet - Live Through This", hit: "Violet - Live" },
    { plainTitle: "Violet", tag: "𝟛Violet (Live)", hit: "Violet (Live)" },
    { plainTitle: "Violet", tag: "İViolet (Live)", hit: "Violet (Live)" },
    { plainTitle: "Song", tag: "Side A: Song – LIVE\tin Paris (1994)", hit: "Song - Live in Paris" },
  ])("reviews $hit when the title tag is $tag", ({ plainTitle, tag, hit }) => {
    const scored = (title: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: plainTitle, confidence: 0.95 }),
          tags: { title: tag },
          context: { filename: `${plainTitle}.mp3`, folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [cand("acoustid", "Tenor Saw", title, { fingerprint: true, sourceScore: 1, duration: 181 })],
        })
      )
    expect(scored(plainTitle).status).toBe("matched")
    const d = scored(hit)
    expect(d.confidence).toBeGreaterThanOrEqual(thresholds.autoThreshold)
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it.each([
    { artist: "Live", title: "Lightning Crashes (Live)", filename: "03 - Live - Lightning Crashes (Live).mp3", tags: {} },
    { artist: "Tenor Saw", title: "Song (Live in Paris)", filename: "Song.mp3", tags: { title: "Song (Live in Paris)" } },
    { artist: "Hole", title: "Violet - Live", filename: "03_VIOLET  —  LIVE.mp3", tags: {} },
    { artist: "Tenor Saw", title: "Song - Live in Paris", filename: "Song.mp3", tags: { title: "Side A: Song – LIVE\tin Paris" } },
    { artist: "Tenor Saw", title: "Song - Live in Paris", filename: "Song—Live in Paris.mp3", tags: {} },
    { artist: "Tenor Saw", title: "Café (Live)", filename: "Cafe\u0301 (Live).mp3", tags: {} },
    { artist: "Hole", title: "Violet (Live)", filename: "03.Violet (Live).mp3", tags: {} },
  ])("accepts the live title $title from the filename or title tag", ({ artist, title, filename, tags }) => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: [artist], title, confidence: 0.95 }),
        context: { filename, folders: [], preferOwnRelease: false },
        tags,
        candidates: [cand("acoustid", artist, title, { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    expect(d.basis).toBe("sources")
    expect(d.warnings.join(" ")).not.toMatch(/may be a live recording/)
  })

  it("flags text sources alone naming a live recording the file never named", () => {
    // Control first: the same three sources naming the file's own title must auto-match.
    const scored = (title: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
          context: { filename: "Song.mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [
            cand("musicbrainz", "Tenor Saw", title, { duration: 181 }),
            cand("discogs", "Tenor Saw", title, { duration: 181 }),
            cand("itunes", "Tenor Saw", title, { duration: 181 }),
          ],
        })
      )
    expect(scored("Song").status).toBe("matched")
    const d = scored("Song (Live in Paris)")
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("does not flag a hit saying the very live place the file named", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Song", version: "Live in Paris" }),
        context: { filename: "Song (Live in Paris).mp3", folders: [], preferOwnRelease: false },
        candidates: [cand("acoustid", "Tenor Saw", "Song (Live in Paris)", { fingerprint: true, sourceScore: 0.97 })],
      })
    )
    expect(d.warnings.join(" ")).not.toMatch(/may be a live recording/)
  })

  // ---- any "live" wording in a source's title the file doesn't say the same way is Dee's to look at ----
  it("flags a live place after a dash the file never named", () => {
    const scored = (title: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
          context: { filename: "Song.mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [cand("acoustid", "Tenor Saw", title, { fingerprint: true, sourceScore: 0.97, duration: 181 })],
        })
      )
    expect(scored("Song").status).toBe("matched")
    const d = scored("Song - Live in Paris")
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/The audio matches "Song - Live in Paris", which may be a live recording/)
  })

  it("flags a live place after a dash where the file names a live one of its own", () => {
    const scored = (title: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
          context: { filename: "Song (Live in London).mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [cand("acoustid", "Tenor Saw", title, { fingerprint: true, sourceScore: 0.97, duration: 181 })],
        })
      )
    expect(scored("Song").status).toBe("matched")
    const d = scored("Song - Live in Paris")
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("reads every segment a dash splits, not only the last one", () => {
    const scored = (title: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
          context: { filename: "Song.mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [cand("acoustid", "Tenor Saw", title, { fingerprint: true, sourceScore: 0.97, duration: 181 })],
        })
      )
    expect(scored("Song").status).toBe("matched")
    const d = scored("Song - Live in Paris - 2011 Remaster")
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("reads an em dash as well", () => {
    const scored = (title: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
          context: { filename: "Song.mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [cand("acoustid", "Tenor Saw", title, { fingerprint: true, sourceScore: 0.97, duration: 181 })],
        })
      )
    expect(scored("Song").status).toBe("matched")
    const d = scored("Song — Live in Paris")
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("flags a counted live part the file never named", () => {
    const scored = (title: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
          context: { filename: "Song.mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [cand("acoustid", "Tenor Saw", title, { fingerprint: true, sourceScore: 0.97, duration: 181 })],
        })
      )
    expect(scored("Song").status).toBe("matched")
    const d = scored("Song (Live)")
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("leaves a counted live part the file itself named alone", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
        context: { filename: "Song (Live).mp3", folders: [], preferOwnRelease: false },
        duration: 180,
        candidates: [cand("acoustid", "Tenor Saw", "Song (Live)", { fingerprint: true, sourceScore: 0.97, duration: 181 })],
      })
    )
    expect(d.warnings.join(" ")).not.toMatch(/may be a live recording/)
  })

  it("takes the AI's bracket as the AI's, not the file's own words", () => {
    const scored = (aiTitle: string, hitTitle: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: aiTitle, confidence: 0.95 }),
          context: { filename: "Song.mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [cand("acoustid", "Tenor Saw", hitTitle, { fingerprint: true, sourceScore: 0.97, duration: 181 })],
        })
      )
    expect(scored("Song", "Song").status).toBe("matched")
    const d = scored("Song (Live in Paris)", "Song (Live in Paris)")
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("blames a source's title, not the audio, when only text sources name a live recording", () => {
    const scored = (title: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
          context: { filename: "Song.mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [
            cand("musicbrainz", "Tenor Saw", title, { duration: 181 }),
            cand("discogs", "Tenor Saw", title, { duration: 181 }),
            cand("itunes", "Tenor Saw", title, { duration: 181 }),
          ],
        })
      )
    expect(scored("Song").status).toBe("matched")
    const d = scored("Song (Live in Paris)")
    expect(d.status).toBe("review")
    expect(d.warnings.filter((w) => w.includes("may be a live recording"))).toHaveLength(1)
    expect(d.warnings.find((w) => w.includes("may be a live recording"))!.startsWith("A source's title")).toBe(true)
    expect(d.warnings.some((w) => w.startsWith("The audio matches"))).toBe(false)
  })

  // ---- one rule, no parsing: the whole word "live" in a hit's words against the file's own words ----
  it("sees the live words through an em dash with no spaces around it", () => {
    const scored = (title: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
          context: { filename: "Song.mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [cand("acoustid", "Tenor Saw", title, { fingerprint: true, sourceScore: 0.97, duration: 181 })],
        })
      )
    expect(scored("Song").status).toBe("matched")
    const d = scored("Song—Live in Paris")
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("sees the live words whichever end of a hit's title they are at", () => {
    const scored = (title: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
          context: { filename: "Song.mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [cand("acoustid", "Tenor Saw", title, { fingerprint: true, sourceScore: 0.97, duration: 181 })],
        })
      )
    expect(scored("Song").status).toBe("matched")
    const d = scored("Live in Paris — Song")
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("sees the live words inside an unclosed bracket", () => {
    const scored = (title: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
          context: { filename: "Song.mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [cand("acoustid", "Tenor Saw", title, { fingerprint: true, sourceScore: 0.97, duration: 181 })],
        })
      )
    expect(scored("Song").status).toBe("matched")
    const d = scored("Song (Part 1 (Live)")
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("flags an act called Live whose live words the file never says the same way", () => {
    const scored = (title: string) =>
      scoreTrack(
        input({
          ai: ai({ artists: ["Live"], title: "Lightning Crashes", confidence: 0.95 }),
          context: { filename: "03 - Live - Lightning Crashes.mp3", folders: [], preferOwnRelease: false },
          duration: 180,
          candidates: [cand("acoustid", "Live", title, { fingerprint: true, sourceScore: 0.97, duration: 181 })],
        })
      )
    expect(scored("Lightning Crashes").status).toBe("matched")
    const d = scored("Lightning Crashes (Live)")
    expect(d.status).toBe("review")
    expect(d.warnings.join(" ")).toMatch(/may be a live recording/)
  })

  it("takes a live place the file's own name says as saying the same", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
        context: { filename: "Song (Live in Paris).mp3", folders: [], preferOwnRelease: false },
        duration: 180,
        candidates: [cand("acoustid", "Tenor Saw", "Song (Live in Paris)", { fingerprint: true, sourceScore: 0.97, duration: 181 })],
      })
    )
    expect(d.warnings.join(" ")).not.toMatch(/may be a live recording/)
  })

  it("takes a live place the file's title tag says as saying the same", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
        tags: { title: "Song - Live in Paris" },
        context: { filename: "Song.mp3", folders: [], preferOwnRelease: false },
        duration: 180,
        candidates: [cand("acoustid", "Tenor Saw", "Song - Live in Paris", { fingerprint: true, sourceScore: 0.97, duration: 181 })],
      })
    )
    expect(d.warnings.join(" ")).not.toMatch(/may be a live recording/)
  })

  it("never checks a release a person pinned", () => {
    const d = scoreTrack(
      input({
        ai: ai({ artists: ["Tenor Saw"], title: "Song", confidence: 0.95 }),
        context: { filename: "Song.mp3", folders: [], preferOwnRelease: false },
        duration: 180,
        candidates: [cand("discogs", "Tenor Saw", "Song (Live in Paris)", { pinned: true })],
      })
    )
    expect(d.warnings.join(" ")).not.toMatch(/may be a live recording/)
  })
})

describe("versionParts", () => {
  // The live test is a positive one now: a part is a live credit only when it is one of the exact
  // shapes in normalize.ts. Cutting a real song word out of a title is the worst outcome, so
  // anything that does not fit is the song's own words.
  it("finds a live version only in the exact shapes the rule allows", () => {
    // A.
    expect(versionParts("Song (Live)").map((p) => p.text)).toEqual(["Live"])
    expect(versionParts("Song (Live Version)").map((p) => p.text)).toEqual(["Live Version"])
    // B.
    expect(versionParts("Song (Live at the Lyceum)").map((p) => p.text)).toEqual(["Live at the Lyceum"])
    expect(versionParts("Song (Live @ Wembley)").map((p) => p.text)).toEqual(["Live @ Wembley"])
    expect(versionParts("Song (Live à Paris)").map((p) => p.text)).toEqual(["Live à Paris"])
    // C.
    expect(versionParts("Song (Live in Concert)").map((p) => p.text)).toEqual(["Live in Concert"])
    expect(versionParts("Song (Live, 1975)").map((p) => p.text)).toEqual(["Live, 1975"])
    expect(versionParts("Song (Live 1994)").map((p) => p.text)).toEqual(["Live 1994"])
    expect(versionParts("Song (Live - 1994)").map((p) => p.text)).toEqual(["Live - 1994"])
    expect(versionParts("Song (Live in 1994)").map((p) => p.text)).toEqual(["Live in 1994"])
    // E.
    expect(versionParts("Song (Recorded Live)").map((p) => p.text)).toEqual(["Recorded Live"])
    expect(versionParts("Song (1994 Live)").map((p) => p.text)).toEqual(["1994 Live"])
    expect(versionParts("Song (Recorded Live Version)").map((p) => p.text)).toEqual(["Recorded Live Version"])
  })

  it("reads a capital-letters first word that is not a year as the song's own words", () => {
    // "Recorded" and a year (19xx or 20xx) still name a live credit however they are cased; a
    // capital-letters station name is not accepted any more: "(BBC Live)" is an accepted miss.
    expect(versionParts("SONG (WE LIVE)")).toEqual([])
    expect(versionParts("SONG (THEY LIVE)")).toEqual([])
    expect(versionParts("Song (BBC Live)").map((p) => p.text)).toEqual([])
    expect(versionParts("SONG (RECORDED LIVE)").map((p) => p.text)).toEqual(["RECORDED LIVE"])
  })

  it("leaves live the song is talking about alone", () => {
    expect(versionParts("Song (Live a Little)")).toEqual([])
    expect(versionParts("Song (Live A Little)")).toEqual([])
    expect(versionParts("Song (Live a Lie)")).toEqual([])
    expect(versionParts("Song (Live in Peace)")).toEqual([])
    expect(versionParts("Song (Live in Harmony)")).toEqual([])
    expect(versionParts("Song (Live in Me!)")).toEqual([])
    expect(versionParts("Song (Live on Forever!)")).toEqual([])
    expect(versionParts("Song (Live from the Heart)")).toEqual([])
    expect(versionParts("Song (Live, Laugh, Love)")).toEqual([])
    expect(versionParts("Song (Live-Wire)")).toEqual([])
    expect(versionParts("Song (Baby, Live On!)")).toEqual([])
    expect(versionParts("Song (Let Love Live)")).toEqual([])
    expect(versionParts("Song (Where Dreams Live)")).toEqual([])
    expect(versionParts("Song (Live On!)")).toEqual([])
    expect(versionParts("Song (Live & Learn)")).toEqual([])
    expect(versionParts("Song (Live, Baby, Live)")).toEqual([])
    expect(versionParts("Song (Long Live the King)")).toEqual([])
    expect(versionParts("Song (Where We Live)")).toEqual([])
    expect(versionParts("Song (Let Me Live)")).toEqual([])
  })

  // Accepted misses: these no longer count as live credits under the stricter rule. Missing a
  // credit is acceptable; cutting a song word out of a title is not.
  it("accepts missing a live credit when the part does not fit an exact shape", () => {
    expect(versionParts("Song (Wembley Live)")).toEqual([])
    expect(versionParts("Song (Part I - Live)")).toEqual([])
    expect(versionParts("Song (Pt. I, Live)")).toEqual([])
    expect(versionParts("Song (Live in Paris)")).toEqual([])
    expect(versionParts("Song (Live from Brixton)")).toEqual([])
    expect(versionParts("Song (Live: Wembley)")).toEqual([])
    expect(versionParts("SONG (LIVE ON EARTH)")).toEqual([])
    expect(versionParts("Song (Live on LOVE)")).toEqual([])
    expect(versionParts("Song (Live on 100)")).toEqual([])
    expect(versionParts("Song (WE Live)")).toEqual([])
    expect(versionParts("Song (Live 1000 Years)")).toEqual([])
    expect(versionParts("Song (Live 2000 Lives)")).toEqual([])
    expect(versionParts("Song (Live in 3000)")).toEqual([])
    expect(versionParts("Song (Live at Your Own Pace)")).toEqual([])
    // Accepted misses now that the station shape is gone: "(Live on KEXP)" and "(BBC Live)".
    expect(versionParts("Song (Live on KEXP)")).toEqual([])
    expect(versionParts("Song (BBC Live)")).toEqual([])
    expect(versionParts("Song (Live on BBC)")).toEqual([])
    expect(versionParts("Song (MTV Live)")).toEqual([])
  })

  it("reads a re-issue that also names the recording it is", () => {
    // "original" and "mix" are generic words and "2011 remastered" is a re-issue, so the words on
    // their own say nothing - but the part still says which recording this is.
    expect(versionParts("Missing - Original Mix, 2011 Remastered Version").map((p) => p.text)).toEqual(["Original Mix, 2011 Remastered Version"])
    expect(versionParts("Missing (Original Mix, 2011 Remastered Version)").map((p) => p.text)).toEqual(["Original Mix, 2011 Remastered Version"])
    // A part that only says it was re-issued names no version.
    expect(versionParts("Missing (2017 Remastered Version)")).toEqual([])
    expect(versionParts("Missing - 2011 Remastered Version")).toEqual([])
    expect(versionParts("Missing (2024 Remaster)")).toEqual([])
  })
})

describe("versionKinds and sameKindAs", () => {
  it("names the kinds of version a text says", () => {
    expect([...versionKinds("Remix")].sort()).toEqual(["remix"].sort())
    expect([...versionKinds("Calibre Remix")].sort()).toEqual(["remix"].sort())
    expect([...versionKinds("Mix")].sort()).toEqual(["mix"].sort())
    expect([...versionKinds("Mixes")].sort()).toEqual(["mix"].sort())
    expect([...versionKinds("Original Mix")].sort()).toEqual(["mix", "original"].sort())
    expect([...versionKinds("Original Version")].sort()).toEqual(["original"].sort())
    expect([...versionKinds("Live Mix")].sort()).toEqual(["live", "mix"].sort())
    expect([...versionKinds("Live at Wembley")].sort()).toEqual(["live"].sort())
    expect([...versionKinds("Calibre Re-Edit Dubplate VIP")].sort()).toEqual(["dub", "reedit", "vip"].sort())
  })

  it("agrees only when every part names exactly the same kinds", () => {
    expect(sameKindAs("Remix", "Missing (Calibre Remix)")).toBe(true)
    expect(sameKindAs("Remix", "Missing (Original Mix)")).toBe(false)
    expect(sameKindAs("Remix", "Missing (Radio Mix)")).toBe(false)
    expect(sameKindAs("Remix", "Missing (Live Mix)")).toBe(false)
    expect(sameKindAs("Remix", "Missing (Instrumental Mix)")).toBe(false)
    expect(sameKindAs("Remix", "Missing (Calibre Remix Edit)")).toBe(false)
    expect(sameKindAs("Remix", "Missing (Original Mix, 2011 Remastered Version)")).toBe(false)
    expect(sameKindAs("Edit", "Missing (Live Edit)")).toBe(false)
    expect(sameKindAs("Remix", "Missing (Live at Wembley)")).toBe(false)
    expect(sameKindAs("Remix", "Missing")).toBe(false)
    expect(sameKindAs("Version", "Missing (Calibre Remix)")).toBe(false)
  })
})
