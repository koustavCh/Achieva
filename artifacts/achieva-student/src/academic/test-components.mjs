import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import ts from 'typescript'

// Render the actual components without a browser or a development server.
export function loadComponents(exportsByFile = {}) {
  return registerHooks({
    resolve(name, context, next) {
      if (
        context.parentURL?.endsWith('.tsx') &&
        name.startsWith('.') &&
        !/\.(ts|tsx|css)$/.test(name)
      ) {
        name += existsSync(new URL(name + '.tsx', context.parentURL)) ? '.tsx' : '.ts'
      }
      return next(name, context)
    },
    load(url, context, next) {
      if (url.endsWith('.css')) return { shortCircuit: true, format: 'module', source: '' }
      if (!url.endsWith('.tsx')) return next(url, context)
      const file = new URL(url)
      const names = exportsByFile[file.pathname.split('/').at(-1)]
      const tsx = readFileSync(file, 'utf8') + (names ? '\nexport { ' + names + ' }' : '')
      const { outputText } = ts.transpileModule(tsx, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          jsx: ts.JsxEmit.ReactJSX,
          target: ts.ScriptTarget.ES2022,
        },
      })
      return { shortCircuit: true, format: 'module', source: outputText }
    },
  })
}
