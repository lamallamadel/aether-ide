import { expect, it } from 'vitest'
import { branchOfHead } from './useGitBranch'

it('reads the branch of .git/HEAD', () => {
  expect(branchOfHead('ref: refs/heads/fix/real-features\n')).toBe('fix/real-features')
  expect(branchOfHead(`${'a1'.repeat(20)}\n`)).toBe('a1a1a1a')
  expect(branchOfHead(null)).toBeNull()
  expect(branchOfHead('gitdir: ../x')).toBeNull()
})
