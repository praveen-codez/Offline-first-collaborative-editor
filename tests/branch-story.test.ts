import { expect, test } from 'vitest'
import { commitsOf } from '../core/commits.ts'
import { textOf } from '../core/doc.ts'
import { graphOf } from '../core/graph.ts'
import { OwnerPolicy } from '../core/policy.ts'
import { BranchStory } from '../web/branch-story.ts'
import { unexplained } from './unexplained.ts'

/** The demo's branch story, up to the preview. */
async function upToPreview() {
  const story = await BranchStory.create()
  story.startBranch()
  expect([...story.edits()]).toHaveLength(4)
  const preview = story.startMerge()
  const policy = new OwnerPolicy(preview.doc, story.owner.docId)
  return { story, preview, clashes: () => policy.clashes() }
}
const text = (page: { doc: Parameters<typeof textOf>[0] }) => textOf(page.doc).toString()

test('the time clashes, the rest fits together, and nothing is lost', async () => {
  const { story, preview, clashes } = await upToPreview()
  const [clash, ...more] = await clashes()
  expect(more).toEqual([])
  expect(clash!.versions.map((version) => version.text).sort()).toEqual(['6', '7'])
  expect(await story.merge()).toBe(false) // not before the choice
  expect(text(story.main)).toBe('The boat race starts at 6.\nMeet near the old bridge.\nBring water and hats.')

  await preview.recorder.pick(async () => (await clashes())[0], '7', story.owner)
  expect(await story.merge()).toBe(true)
  expect(text(story.main)).toBe('The boat race starts at 7.\nMeet near the market.\nBring water and hats.')
  expect(story.check()).toMatchObject({ problems: [], sameText: true })
  expect(story.check().edits).toBeGreaterThan(5)
  expect(unexplained(story.main.doc)).toEqual([])
})

test('the graph has a branch that leaves main and comes back', async () => {
  const { story, preview, clashes } = await upToPreview()
  expect(graphOf(story.commits()).lanes).toBe(2) // while main does not have the branch's commit yet
  expect(commitsOf(story.main.doc)).toHaveLength(2)
  await preview.recorder.pick(async () => (await clashes())[0], '6', story.owner)
  await story.merge()
  const { dots, lines } = graphOf(story.commits())
  expect(dots.map(({ lane }) => lane).sort()).toEqual([0, 0, 0, 1])
  expect(lines).toHaveLength(4)
})

test('the check notices an edit that is not in main', async () => {
  const { story } = await upToPreview()
  expect(story.check().problems).toContain('main is missing an edit') // Ravi's, as nothing is merged yet
})
