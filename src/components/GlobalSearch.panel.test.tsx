import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INITIAL_FILES } from '../domain/fileNode'
import { graphragQuery } from '../services/graphrag/graphrag'
import { useEditorStore } from '../state/editorStore'
import { GlobalSearch } from './GlobalSearch'

vi.mock('../services/graphrag/graphrag', () => ({
  graphragQuery: vi.fn(),
}))

beforeEach(() => {
  useEditorStore.setState({
    files: INITIAL_FILES,
    openFiles: ['App.tsx', 'main.tsx'],
    globalSearchOpen: true,
    aiHealth: 'full',
  })
  vi.mocked(graphragQuery).mockResolvedValue([
    { score: 0.85, chunk: { fileId: 'readme.md', text: 'Aether Code intro' } },
  ])
})

describe('GlobalSearch (panneau)', () => {
  it('mode contenu : affiche la ligne et y va', async () => {
    const user = userEvent.setup()
    render(<GlobalSearch />)
    await user.type(screen.getByPlaceholderText(/Search in file contents/), 'Welcome')
    await user.click(await screen.findByRole('button', { name: /App\.tsx.*line \d+.*Welcome/ }))
    const { activeFileId, revealTarget, globalSearchOpen } = useEditorStore.getState()
    expect({ activeFileId, globalSearchOpen }).toEqual({ activeFileId: 'App.tsx', globalSearchOpen: false })
    expect(revealTarget?.line).toBeGreaterThan(0)
  })

  it('respecte les types, les onglets ouverts et la casse, et trouve les fichiers .aether', async () => {
    const file = (id: string, content: string) => ({ id, name: id, type: 'file' as const, content })
    useEditorStore.setState({ files: [file('a.aether', 'Needle'), file('b.md', 'needle')], openFiles: ['b.md'] })
    const user = userEvent.setup()
    render(<GlobalSearch />)
    const names = () => screen.queryAllByRole('button').filter((b) => b.className.includes('search-result-item')).map((b) => b.textContent?.slice(0, 4))
    await user.type(screen.getByPlaceholderText(/Search in file contents/), 'needle')
    await waitFor(() => expect(names()).toEqual(['a.ae', 'b.md']))
    await user.click(screen.getByRole('button', { name: '.aether' }))
    await waitFor(() => expect(names()).toEqual(['a.ae']))
    await user.click(screen.getByRole('button', { name: 'Cc' }))
    await waitFor(() => expect(names()).toEqual([]))
    await user.click(screen.getByRole('button', { name: '.aether' }))
    await waitFor(() => expect(names()).toEqual(['b.md']))
    await user.click(screen.getByRole('button', { name: 'Search mode' }))
    await user.click(screen.getByRole('option', { name: 'Filename' }))
    await user.click(screen.getByRole('button', { name: 'Cc' }))
    await user.clear(screen.getByPlaceholderText(/Search file names/))
    await user.type(screen.getByPlaceholderText(/Search file names/), 'A.AETH')
    await waitFor(() => expect(names()).toEqual(['a.ae']))
  })

  it('mode filename : trouve des fichiers sans worker', async () => {
    const user = userEvent.setup()
    render(<GlobalSearch />)
    await user.click(screen.getByRole('button', { name: 'Search mode' }))
    await user.click(screen.getByRole('option', { name: 'Filename' }))
    await user.type(screen.getByPlaceholderText(/Search file names/), 'readme')
    await waitFor(() => {
      expect(screen.getByText('README.md')).toBeInTheDocument()
    }, { timeout: 4000 })
  })

  it('mode knowledge : utilise graphragQuery', async () => {
    const user = userEvent.setup()
    render(<GlobalSearch />)
    await user.click(screen.getByRole('button', { name: 'Search mode' }))
    await user.click(screen.getByRole('option', { name: 'Knowledge' }))
    await user.type(screen.getByPlaceholderText(/Search knowledge/), 'codebase')
    await waitFor(() => {
      expect(graphragQuery).toHaveBeenCalled()
    }, { timeout: 4000 })
    await waitFor(() => {
      expect(screen.getByText(/Aether Code intro/)).toBeInTheDocument()
    }, { timeout: 4000 })
  })

  it('Escape ferme le panneau', async () => {
    const user = userEvent.setup()
    render(<GlobalSearch />)
    await user.keyboard('{Escape}')
    expect(useEditorStore.getState().globalSearchOpen).toBe(false)
  })

  it('affiche le bandeau dégradé en knowledge + aiHealth degraded', async () => {
    useEditorStore.setState({ aiHealth: 'degraded' })
    const user = userEvent.setup()
    render(<GlobalSearch />)
    await user.click(screen.getByRole('button', { name: 'Search mode' }))
    await user.click(screen.getByRole('option', { name: 'Knowledge' }))
    expect(screen.getByText(/Keyword Mode/)).toBeInTheDocument()
  })
})
