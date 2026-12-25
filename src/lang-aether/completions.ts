/**
 * Aether completions for CodeMirror. `aether-lsp` says which names fit; the templates are ours.
 * Without the server: keywords, types, and every name of the file.
 */
import { insertCompletionText, pickedCompletion, snippetCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { syntaxTree } from '@codemirror/language'
import { Facet, type EditorState, type Transaction } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { offsetAt } from '../components/textChanges'
import type { TextEdit } from '../lsp/client/lspConversion'
import { KEYWORDS, DECLARATION_KEYWORDS, SCALAR_TYPES } from './tokenizer'

/** `${1:name}` marks a field to fill in, reached with Tab. */
type Template = { label: string; type: string; detail?: string; boost?: number; template: string }

const TYPE_TEMPLATES: Template[] = [
  { label: 'Vec', type: 'type', detail: 'Vec<T>', template: 'Vec<${1:i32}>' },
  { label: 'Map', type: 'type', detail: 'Map<K, V>', template: 'Map<${1:String}, ${2:i32}>' },
  { label: 'Option', type: 'type', detail: 'Option<T>', template: 'Option<${1:i32}>' },
  { label: 'Result', type: 'type', detail: 'Result<T, E>', template: 'Result<${1:i32}, ${2:i32}>' },
]

const AGENT_TEMPLATES: Template[] = [
  { label: 'Next', type: 'constant', detail: 'go to a node', boost: 2, template: 'Next(Node::${1:Name}, ${2:s})' },
  { label: 'Finish', type: 'constant', detail: 'end the agent', boost: 2, template: 'Finish(${1:s})' },
  { label: 'Fault', type: 'constant', detail: 'go to an error node', template: 'Fault(Node::${1:Name}, ${2:s})' },
  { label: 'Loop', type: 'constant', detail: 'run this node again', template: 'Loop(${1:s})' },
  { label: 'Ok', type: 'constant', detail: 'success', template: 'Ok(${1:value})' },
  { label: 'Err', type: 'constant', detail: 'error', template: 'Err(${1:error})' },
]

/** Only the attributes that the compiler implements. */
const ATTRIBUTE_TEMPLATES: Template[] = [
  { label: '@node', type: 'property', detail: 'agent node', boost: 3, template: '@node(tier = ${1:MID})' },
  { label: '@reducer', type: 'property', detail: 'how branches merge a field', boost: 2, template: '@reducer(${1:sum})' },
  { label: '@budget', type: 'property', detail: 'field that no node may lower', template: '@budget' },
  { label: '@memory', type: 'property', detail: 'where a field is kept', template: '@memory(${1:archival})' },
  { label: '@versioned', type: 'property', detail: 'version of a struct', template: '@versioned(schema_v = ${1:2})' },
  { label: '@migration', type: 'property', detail: 'from one version to the next', template: '@migration(target = ${1:Name}, from_v = ${2:1}, to_v = ${3:2})' },
  { label: '@realtime', type: 'property', detail: 'node without slow storage', template: '@realtime' },
]

const BLOCK_TEMPLATES: Template[] = [
  { label: 'fn main', type: 'text', detail: 'program', boost: 3, template: 'fn main() -> i32 {\n    ${1:return 0}\n}' },
  { label: 'state struct', type: 'text', detail: 'agent state', boost: 3, template: 'state struct ${1:Name} {\n    ${2:count}: ${3:i32},\n}' },
  { label: '@node fn', type: 'text', detail: 'agent node', boost: 3, template: '@node(tier = ${1:MID})\nfn ${2:start}(mut ${4:s}: ${3:Name}) -> Transition {\n    yield Finish(${4:s})\n}' },
  { label: 'parallel_scope block', type: 'text', detail: 'branches in parallel', boost: 2, template: 'parallel_scope {\n    spawn ${1:work}(${2:s}) => ${2:s}.${3:count}\n}' },
  { label: 'struct block', type: 'text', detail: 'data', boost: 1, template: 'struct ${1:Point} {\n    ${2:x}: ${3:i32},\n}' },
  { label: 'enum block', type: 'text', detail: 'choices', boost: 1, template: 'enum ${1:Shape} {\n    ${2:Circle}(${3:f64}),\n    ${4:Empty},\n}' },
  { label: 'trait block', type: 'text', detail: 'interface', template: 'trait ${1:Area} {\n    fn ${2:size}(self) -> ${3:i32}\n}' },
  { label: 'impl block', type: 'text', detail: 'methods of a type', template: 'impl ${1:Point} {\n    fn ${2:size}(self) -> ${3:i32} {\n        ${4:return 1}\n    }\n}' },
  { label: 'match block', type: 'text', detail: 'one arm per case', boost: 1, template: 'match ${1:value} {\n    ${2:Circle(r)} => { ${3} }\n    _ => { ${4} }\n}' },
  { label: 'extern fn', type: 'text', detail: 'C function', template: 'extern fn ${1:name}(${2:x}: ${3:i32}) -> ${4:i32}' },
]

const toCompletion = ({ template, ...completion }: Template): Completion => snippetCompletion(template, completion)

const ATTRIBUTES = ATTRIBUTE_TEMPLATES.map(toCompletion)
const TEMPLATED = [...TYPE_TEMPLATES, ...AGENT_TEMPLATES, ...BLOCK_TEMPLATES].map(toCompletion)
const PLAIN: Completion[] = [
  ...[...KEYWORDS, ...DECLARATION_KEYWORDS].map((label) => ({ label, type: 'keyword', boost: 1 })),
  ...[...SCALAR_TYPES, 'Transition'].map((label) => ({ label, type: 'type' })),
  { label: 'Node', type: 'constant', detail: 'Node::Name', apply: 'Node::' },
  { label: 'true', type: 'constant' },
  { label: 'false', type: 'constant' },
]
const EVERYTHING = [...ATTRIBUTES, ...TEMPLATED, ...PLAIN]
const KNOWN = new Set(EVERYTHING.map((c) => c.label))

const MAX_SCANNED = 200_000

/** Names written elsewhere in the file, except the one being typed. */
function namesInFile(context: CompletionContext, from: number): Completion[] {
  const names = new Set<string>()
  const start = Math.max(0, context.pos - MAX_SCANNED)
  const text = context.state.sliceDoc(start, context.pos + MAX_SCANNED)
  for (const match of text.matchAll(/[A-Za-z_]\w{2,}/g)) {
    if (start + match.index !== from && !KNOWN.has(match[0])) names.add(match[0])
  }
  return [...names].map((label) => ({ label, type: 'variable', boost: -1 }))
}

export function aetherCompletions(context: CompletionContext): CompletionResult | null {
  const place = syntaxTree(context.state).resolveInner(context.pos, -1).name
  if (/comment|string/i.test(place)) return null

  const attribute = context.matchBefore(/@\w*/)
  if (attribute) return { from: attribute.from, options: [...ATTRIBUTES, ...TEMPLATED.filter((c) => c.label.startsWith('@'))], validFor: /^@\w*$/ }

  const word = context.matchBefore(/\w+/)
  if (word && /^\d/.test(word.text)) return null
  const from = word?.from ?? context.pos
  const afterDot = context.state.sliceDoc(Math.max(0, from - 1), from) === '.'
  if (!word && !afterDot && !context.explicit) return null

  const names = namesInFile(context, from)
  return { from, options: afterDot ? names : [...EVERYTHING, ...names], validFor: /^\w*$/ }
}

/** A completion item of the Language Server Protocol. The first digit of `sortText` is a rank, 0 being the nearest. */
export type ServerCompletion = { label: string; kind?: number; detail?: string; sortText?: string; additionalTextEdits?: TextEdit[] }
type AskServer = (state: EditorState, pos: number) => Promise<ServerCompletion[]>

/** Where to ask for completions; the promise is rejected when no server can answer. */
export const aetherCompletionServer = Facet.define<AskServer, AskServer | undefined>({ combine: (values) => values[0] })

const KINDS: Record<number, string> = {
  2: 'method', 3: 'function', 4: 'function', 5: 'property', 6: 'variable', 7: 'type', 8: 'interface', 9: 'namespace',
  10: 'property', 13: 'enum', 14: 'keyword', 19: 'namespace', 20: 'constant', 22: 'class', 25: 'type',
}
const CALLABLE = new Set(['method', 'function', 'constant'])
const TEMPLATE_OF = new Map(TEMPLATED.map((c) => [c.label, c]))

/** Templates of whole declarations fit where one can start, the others where their first word does. */
function fittingTemplates(offered: Set<string>): Completion[] {
  return BLOCK_TEMPLATES.filter(({ label }) => {
    const word = label.startsWith('@') ? 'fn' : label.split(' ')[0]
    return offered.has(word) && (offered.has('struct') || word === 'match' || word === 'parallel_scope')
  }).map(({ label }) => TEMPLATE_OF.get(label)!)
}

function fromServer({ label, kind = 0, detail, sortText }: ServerCompletion, before: string, after: string): Completion {
  const completion: Completion = { label, detail: detail || undefined, type: KINDS[kind], boost: 2 - Number(sortText?.[0] ?? 2) }
  const template = TEMPLATE_OF.get(label)
  if (template) return { ...template, ...completion, detail: completion.detail ?? template.detail, apply: after === '(' ? undefined : template.apply }
  // A node is named, not called: Node::start.
  if (after === '(' || !CALLABLE.has(completion.type ?? '') || (completion.type === 'function' && before === ':' && kind !== 4)) return completion
  const parameters = detail?.match(/\((self(, )?)?(.*)$/)
  if (!parameters) return kind === 4 ? { ...completion, apply: `${label}()` } : completion
  if (parameters[3].startsWith(')')) return { ...completion, apply: `${label}()` }
  return snippetCompletion(`${label}(\${})`, completion)
}

/** Makes `edits`, such as a missing import, in the same step as the completion itself. */
function withEdits(completion: Completion, edits: TextEdit[] | undefined): Completion {
  if (!edits?.length) return completion
  const { apply } = completion
  return {
    ...completion,
    apply: (view: EditorView, chosen: Completion, from: number, to: number) => {
      const { state } = view
      const changes = edits.map(({ range, newText }) => ({ from: offsetAt(state.doc, range.start), to: offsetAt(state.doc, range.end), insert: newText }))
      if (typeof apply !== 'function') {
        const text = insertCompletionText(state, apply ?? completion.label, from, to)
        return view.dispatch(text, { changes, annotations: pickedCompletion.of(chosen) })
      }
      // A template gives its own transaction, with the places to fill in.
      const dispatch = ({ changes: own, newSelection, effects }: Transaction) =>
        view.dispatch({ changes: own, selection: newSelection, effects, userEvent: 'input.complete', scrollIntoView: true }, { changes, annotations: pickedCompletion.of(chosen) })
      apply({ state, dispatch } as unknown as EditorView, chosen, from, to)
    },
  }
}

export async function aetherCompletionSource(context: CompletionContext): Promise<CompletionResult | null> {
  const ask = context.state.facet(aetherCompletionServer)
  // The templates of the attributes begin with the @.
  if (!ask || context.matchBefore(/@\w*/)) return aetherCompletions(context)

  const from = context.matchBefore(/\w+/)?.from ?? context.pos
  const before = context.state.sliceDoc(Math.max(0, from - 1), from)
  if (from === context.pos && !context.explicit && !/[.:"/{]/.test(before)) return null
  let items: ServerCompletion[]
  try {
    items = await ask(context.state, context.pos)
  } catch {
    return aetherCompletions(context)
  }
  if (items.length === 0) return null
  const after = context.state.sliceDoc(context.pos, context.pos + 1)
  const options = items.map((item) => withEdits(fromServer(item, before, after), item.additionalTextEdits))
  return { from, options: [...options, ...fittingTemplates(new Set(items.map((i) => i.label)))], validFor: /^\w*$/ }
}
