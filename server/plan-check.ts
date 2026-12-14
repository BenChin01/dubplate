// What gets written must be exactly what the owner saw: a plan's key is only its
// outcomes, never the order they arrived in.
import type { PlanItem } from "../shared/types"

/** A plan item reduced to what would be written, in a stable shape. */
function shape(item: PlanItem): [number, string, boolean, [string, unknown][], string | null] {
  const tags = item.tagChanges
    .map((c) => [String(c.field), c.after] as [string, unknown])
    .sort((a, b) => (a[0] === b[0] ? 0 : a[0] < b[0] ? -1 : 1))
  // Only artwork that will actually be written counts; a picture still waiting for a person doesn't.
  const art = item.art && !item.art.waiting ? item.art.after.hash : null
  return [item.trackId, item.toPath, item.blocked, tags, art]
}

/** One stable key for a whole plan: the same plan, however its rows are ordered, keys the same. */
export function planKey(items: PlanItem[]): string {
  return JSON.stringify([...items].sort((a, b) => a.trackId - b.trackId).map(shape))
}

/** True when both plans would write exactly the same thing. */
export function samePlan(a: PlanItem[], b: PlanItem[]): boolean {
  return planKey(a) === planKey(b)
}
