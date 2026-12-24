import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { registerBuiltinExtensions } from '../../extensions/builtin/registerBuiltinExtensions'
import { useEditorStore } from '../../state/editorStore'
import { ExtensionDetailView } from './ExtensionDetailView'
import { ExtensionSidebar } from './ExtensionSidebar'

it('lists only the extensions that exist', async () => {
  await registerBuiltinExtensions()
  render(<ExtensionSidebar />)
  expect(screen.getAllByRole('button').map((b) => b.querySelector('span > span')?.textContent)).toEqual(['Aether Native', 'YAML Native'])
  await userEvent.click(screen.getByRole('button', { name: /YAML/ }))
  expect(useEditorStore.getState().activeFileId).toContain('yaml.native')
  render(<ExtensionDetailView extId="yaml.native" />)
  expect(screen.getByText('.yaml, .yml')).toBeInTheDocument()
})
