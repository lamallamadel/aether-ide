/** Imports of Aether, TypeScript and JavaScript. */
import { DECLARATION_KEYWORDS, KEYWORDS } from '../../lang-aether/tokenizer'
import { extensionOf, join, relative, rewritePattern, type Pattern } from './paths'

/** As ModuleResolver.cpp does. The standard library is never found here, so it is left alone. */
const aetherImports: Pattern = {
  find: /((?:^|;)[ \t]*import[ \t]+)("[^"\\\n]*"|[A-Za-z_]\w*(?:\.\w+)*)/gm,
  resolve(written, dir, { files }) {
    const quoted = written.startsWith('"')
    const path = quoted ? written.slice(1, -1) : written
    const id = join(dir, path.endsWith('.aether') ? path : `${path.replaceAll('.', '/')}.aether`)
    return id !== null && files.has(id) ? id : null
  },
  // From where the compiler runs: most often the open folder.
  fallback: (written, known) => (written.endsWith('.aether"') ? aetherImports.resolve(written, '', known) : null),
  write(written, dir, target) {
    if (!target.endsWith('.aether') || /["\\]/.test(target)) return []
    const path = relative(dir, target)
    const names = path.slice(0, -'.aether'.length).split('/')
    const usable = (name: string, i: number) =>
      /^[A-Za-z_]\w*$/.test(name) &&
      ((!KEYWORDS.has(name) && !DECLARATION_KEYWORDS.has(name)) || (i > 0 && ['state', 'fn', 'struct'].includes(name)))
    const quoted = `"${path}"`
    // Dots cannot go up a folder.
    return !written.startsWith('"') && names.every(usable) ? [names.join('.'), quoted] : [quoted]
  },
}

const EXTENSIONS = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs', '.json']
/** `./a.js` may mean `a.ts`. */
const COMPILED: Record<string, string[]> = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] }
const withoutExtension = (path: string) => path.replace(/(\.d\.ts|\.[^./]+)$/, '')

const scriptImports: Pattern = {
  find: /(\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)("\.[^"\\\n]*"|'\.[^'\\\n]*')/g,
  resolve(written, dir, { files }) {
    const base = join(dir, written.slice(1, -1))
    if (base === null) return null
    const extension = extensionOf(base)
    const candidates = [
      base,
      ...(COMPILED[extension] ?? []).map((e) => base.slice(0, -extension.length) + e),
      ...EXTENSIONS.map((e) => base + e),
      ...EXTENSIONS.map((e) => `${base ? `${base}/` : ''}index${e}`),
    ]
    return candidates.find((id) => files.has(id)) ?? null
  },
  write(written, dir, target) {
    if (/["'\\]/.test(target)) return []
    const quote = written[0]
    const old = written.slice(1, -1)
    const path = relative(dir, target)
    const full = path.startsWith('../') ? path : `./${path}`
    const extension = extensionOf(old)
    const forms: string[] = []
    if (COMPILED[extension] && COMPILED[extension].includes(extensionOf(target))) forms.push(withoutExtension(full) + extension)
    else if (!EXTENSIONS.includes(extension) && extension !== extensionOf(target)) {
      if (/\/index\.[^/]+$/.test(full) && !/\/index$/.test(old)) forms.push(full.replace(/\/index\.[^/]+$/, ''))
      forms.push(withoutExtension(full))
    }
    return [...forms, full].map((form) => quote + form + quote)
  },
}

export const aether = rewritePattern(aetherImports)
export const script = rewritePattern(scriptImports)
