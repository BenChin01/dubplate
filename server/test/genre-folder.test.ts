// The owner's collection is already sorted into folders named after the genres
// (".../Albums/UK/UK Grime/Wiley/…"): a song in one of those folders takes that
// genre - one genre per song, ahead of the sources, the AI and the file's tags.
import { describe, expect, it } from "vitest"
import { STARTER_GENRE_RULES } from "../../shared/genres"
import type { Decision, GenreRule, Settings } from "../../shared/types"
import { canonicalGenre } from "../genres"
import { DEFAULT_SETTINGS } from "../settings"

/** What canonicalGenre reads off a track: its own bits, and the folder it sits in. */
type Trackish = Parameters<typeof canonicalGenre>[0]

function settings(rules: GenreRule[], enabled = true): Settings {
  return { ...DEFAULT_SETTINGS, canonicalGenres: { enabled, overwrite: false, rules } }
}

function track(relDir: string, extra: Partial<Trackish> = {}): Trackish {
  return { relDir, final: null, ai: null, tags: {}, escalation: null, filename: "01 Tune.mp3", ...extra }
}

/** The genres the sources handed back, as they worded them. */
function decided(sourceGenres: string[]): Decision {
  return {
    artists: [],
    featuring: [],
    artist: "",
    title: "",
    confidence: 0,
    status: "unmatched",
    basis: "heuristic",
    factors: [],
    clusters: [],
    warnings: [],
    sourceGenres,
  }
}

describe("the folder a song sits in", () => {
  it("is its genre, whatever the sources say", () => {
    const s = settings(STARTER_GENRE_RULES)
    const cg = canonicalGenre(track("Albums/UK/UK Grime/Wiley"), decided(["hip hop"]), s)
    expect(cg?.genre).toBe("UK Grime")
    expect(cg?.from).toMatch(/your folder/)
    // A Windows path reads the same way.
    expect(canonicalGenre(track("Albums\\UK\\UK Grime\\Wiley"), null, s)?.genre).toBe("UK Grime")
  })

  it("matches a folder spelled with a space to a hyphenated genre", () => {
    const cg = canonicalGenre(track("Albums/US/Hip Hop/Nas"), null, settings(STARTER_GENRE_RULES))
    expect(cg?.genre).toBe("Hip-Hop")
    expect(cg?.from).toMatch(/your folder/)
  })

  it("leaves the song to the sources when the folder names nothing", () => {
    const cg = canonicalGenre(track("Albums/House Genres"), decided(["jungle"]), settings(STARTER_GENRE_RULES))
    expect(cg?.genre).toBe("Jungle")
    expect(cg?.from).toMatch(/the sources/)
  })

  it("gives way to a genre a person picked", () => {
    const t = track("Albums/UK/UK Grime/Wiley", { final: { artists: [], featuring: [], title: "01 Tune", genre: "Jungle" } })
    const cg = canonicalGenre(t, decided(["grime"]), settings(STARTER_GENRE_RULES))
    expect(cg?.genre).toBe("Jungle")
    expect(cg?.from).toBe("your choice")
  })

  it("says nothing at all when canonical genres are off", () => {
    expect(canonicalGenre(track("Albums/UK/UK Grime/Wiley"), decided(["grime"]), settings([], false))).toBeNull()
  })
})
