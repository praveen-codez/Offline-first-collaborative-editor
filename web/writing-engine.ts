// The one file that touches harper.js, which calls itself early access. It turns what the engine finds into plain
// values, which can be sent out of a worker. It knows nothing of the page, so tests run it too.
import { createBinaryModuleFromUrl, Dialect, LocalLinter, SuggestionKind } from 'harper.js'
import type { Dialect as English, Finding, Suggestion } from '../core/writing.ts'

const KINDS: Record<SuggestionKind, Suggestion['kind']> = {
  [SuggestionKind.Replace]: 'replace',
  [SuggestionKind.Remove]: 'remove',
  [SuggestionKind.InsertAfter]: 'after',
}

export interface Engine {
  check: (text: string) => Promise<Finding[]>
}

/** `url` is where harper's WebAssembly file lies. Starting takes about half a second. */
export async function startEngine(url: string, english: English): Promise<Engine> {
  const linter = new LocalLinter({ binary: createBinaryModuleFromUrl(url, 'full'), dialect: Dialect[english] })
  await linter.setup()
  return {
    async check(text) {
      const lints = await linter.lint(text, { language: 'plaintext' })
      return lints.map((lint) => {
        const span = lint.span()
        const suggestions = lint.suggestions().map((one) => {
          const suggestion = { kind: KINDS[one.kind()], text: one.get_replacement_text() }
          one.free()
          return suggestion
        })
        const finding = { from: span.start, to: span.end, text: lint.get_problem_text(), kind: lint.lint_kind(), message: lint.message(), suggestions }
        span.free()
        lint.free() // the engine's own memory is not cleared by JavaScript
        return finding
      })
    },
  }
}
