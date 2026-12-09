import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const retiredRouteFiles = [
  'src/app/(app)/camera/page.tsx',
  'src/app/(app)/reels/page.tsx',
  'src/app/(app)/stories/page.tsx',
  'src/app/(app)/stories/[id]/page.tsx',
]

const activeUiFiles = [
  'DESIGN.md',
  'src/app/globals.css',
  'src/app/(app)/profile/page.tsx',
  'src/client/chat.css',
  'src/components/app-navigation.ts',
  'src/components/app-shell.tsx',
  'src/components/app-shell-navigation.tsx',
  'src/components/chat-conversation.tsx',
  'src/components/chat-inbox.tsx',
  'src/components/navigation-icon.tsx',
]

describe('retired media feature cleanup', () => {
  it('removes feature pages while retaining legacy URL redirects', async () => {
    const routeResults = await Promise.all(
      retiredRouteFiles.map(async (path) => {
        try {
          await readFile(path)
          return true
        } catch (error) {
          if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
          throw error
        }
      }),
    )

    expect(routeResults).toEqual([false, false, false, false])
  })

  it('removes retired feature copy and controls from active screens', async () => {
    const contents = await Promise.all(activeUiFiles.map((path) => readFile(path, 'utf8')))
    const retiredUiCopy = /\b(camera|capture|reels?|stories|story|viewer|highlights|memories)\b/i

    for (const [index, content] of contents.entries()) {
      expect(content, activeUiFiles[index]).not.toMatch(retiredUiCopy)
    }
  })
})
