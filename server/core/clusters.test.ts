import { describe, expect, it } from "vitest"
import { isPlaceholder } from "../../shared/fields"
import { clusterTracks, type ClusterInput } from "./clusters"

let nextId = 1
// Build a track; each call gets a fresh id.
const track = (over: Partial<ClusterInput> & { tags?: ClusterInput["tags"] } = {}): ClusterInput => ({
  id: nextId++,
  relDir: "Albums/UK",
  fileName: "track.mp3",
  duration: 240,
  tags: {},
  ...over,
})

describe("clusterTracks", () => {
  it("does not treat a folder as an album", () => {
    const giggs = [1, 2, 3].map(() => track({ tags: { artist: "Giggs", album: "Landlord" } }))
    const wiley = [1, 2].map(() => track({ tags: { artist: "Wiley", album: "Treddin' on Thin Ice" } }))
    const out = clusterTracks([...giggs, ...wiley])
    expect(out).toHaveLength(2)
    expect(out.every((c) => c.kind === "album")).toBe(true)
    expect(out.find((c) => c.artist === "Giggs")!.trackIds).toEqual(giggs.map((t) => t.id))
    expect(out.find((c) => c.artist === "Wiley")!.trackIds).toHaveLength(2)
  })

  it("joins the same album written with different case and spacing", () => {
    const out = clusterTracks([
      track({ tags: { artist: "Giggs", album: "Landlord" } }),
      track({ tags: { artist: "GIGGS", album: "landlord " } }),
    ])
    expect(out).toHaveLength(1)
    expect(out[0].trackIds).toHaveLength(2)
  })

  it("lets the album artist win over the track artist", () => {
    const out = clusterTracks([
      track({ tags: { artist: "A", albumArtist: "Various DJ", album: "Mix" } }),
      track({ tags: { artist: "B", albumArtist: "Various DJ", album: "Mix" } }),
    ])
    expect(out).toHaveLength(1)
    expect(out[0].artist).toBe("Various DJ")
  })

  it("merges a various-artists compilation in one folder", () => {
    const a = track({ tags: { artist: "A", album: "Garage Classics" } })
    const b = track({ tags: { artist: "B", album: "Garage Classics" } })
    const out = clusterTracks([a, b])
    expect(out).toHaveLength(1)
    expect(out[0].artist).toBeNull()
    expect(out[0].key.startsWith("album:various|")).toBe(true)
    expect(out[0].trackIds).toEqual([a.id, b.id])
  })

  it("does not merge a compilation spread over different folders", () => {
    const out = clusterTracks([
      track({ relDir: "One", tags: { artist: "A", album: "Garage Classics" } }),
      track({ relDir: "Two", tags: { artist: "B", album: "Garage Classics" } }),
    ])
    expect(out).toHaveLength(2)
  })

  it("makes a very long file a set even with an album tag", () => {
    const out = clusterTracks([track({ duration: 3600, tags: { artist: "Giggs", album: "Landlord" } })])
    expect(out).toHaveLength(1)
    expect(out[0].kind).toBe("set")
  })

  it("makes a file in a sound clash folder a set", () => {
    const out = clusterTracks([track({ relDir: "Other/SoundClash/1994", tags: { album: "X" } })])
    expect(out[0].kind).toBe("set")
  })

  it("makes a file named as a side a set", () => {
    const out = clusterTracks([track({ fileName: "Stone Love - Side A.mp3", duration: 300 })])
    expect(out[0].kind).toBe("set")
  })

  it("puts set files from the same folder in one cluster", () => {
    const out = clusterTracks([
      track({ relDir: "Sets/Stone Love", duration: 3000 }),
      track({ relDir: "Sets/Stone Love", duration: 3100 }),
    ])
    expect(out).toHaveLength(1)
    expect(out[0].key).toBe("set:Sets/Stone Love")
    expect(out[0].album).toBe("Stone Love")
    expect(out[0].artist).toBeNull()
    expect(out[0].trackIds).toHaveLength(2)
  })

  it("puts tracks with no album or a placeholder album in the one unknown cluster, last", () => {
    expect(isPlaceholder("album", "Unknown Album")).toBe(true)
    const out = clusterTracks([
      track({ tags: { artist: "X" } }),
      track({ tags: { artist: "Y", album: "Unknown Album" } }),
      track({ tags: { artist: "Giggs", album: "Landlord" } }),
    ])
    const unknown = out.filter((c) => c.kind === "unknown")
    expect(unknown).toHaveLength(1)
    expect(unknown[0].key).toBe("unknown")
    expect(unknown[0].trackIds).toHaveLength(2)
    expect(out[out.length - 1]).toBe(unknown[0])
  })

  it("leaves out the unknown cluster when there are no unknown tracks", () => {
    const out = clusterTracks([track({ tags: { artist: "Giggs", album: "Landlord" } })])
    expect(out.some((c) => c.kind === "unknown")).toBe(false)
  })

  it("orders albums, then sets, then unknown, with albums sorted by artist", () => {
    const out = clusterTracks([
      track({ tags: {} }),
      track({ relDir: "Sets", duration: 3000 }),
      track({ tags: { artist: "Wiley", album: "Playtime Is Over" } }),
      track({ tags: { artist: "giggs", album: "Landlord" } }),
    ])
    expect(out.map((c) => c.kind)).toEqual(["album", "album", "set", "unknown"])
    expect(out[0].artist).toBe("giggs")
    expect(out[1].artist).toBe("Wiley")
  })

  it("puts every input id in exactly one cluster", () => {
    const input = [
      track({ tags: { artist: "A", album: "Garage Classics" } }),
      track({ tags: { artist: "B", album: "Garage Classics" } }),
      track({ tags: { artist: "Giggs", album: "Landlord" } }),
      track({ duration: 4000 }),
      track({ tags: {} }),
      track({ tags: { album: "Unknown Album" } }),
    ]
    const ids = clusterTracks(input).flatMap((c) => c.trackIds)
    expect([...ids].sort((a, b) => a - b)).toEqual(input.map((t) => t.id).sort((a, b) => a - b))
  })
})
