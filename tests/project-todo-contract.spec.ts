import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

import type { ProjectBoard, ProjectTodoCommand } from '../src/contracts/project-todos'
import { saveLocalProjectBoard } from '../src/features/project-todos/local-project-todos'

const contract = JSON.parse(readFileSync(new URL('../server/tests/fixtures/project-todo-commands.json', import.meta.url), 'utf8')) as {
  initial: ProjectBoard
  steps: {
    name: string; revision: number; command: ProjectTodoCommand; nextRevision: number
    status?: 'conflict'; error?: { message: string }
  }[]
  finalProjects: ProjectBoard['projects']
}

test('local todo writes follow the shared command contract', () => {
  const board = structuredClone(contract.initial)
  for (const step of contract.steps) {
    const before = structuredClone(board)
    if (step.error) expect(() => saveLocalProjectBoard(board, step.revision, step.command), step.name).toThrow(step.error.message)
    else {
      const result = saveLocalProjectBoard(board, step.revision, step.command)
      expect(result.status, step.name).toBe(step.status ?? 'saved')
      expect(result.board.revision, step.name).toBe(step.nextRevision)
    }
    if (step.nextRevision === before.revision) expect(board, step.name).toEqual(before)
  }
  expect(board.projects).toEqual(contract.finalProjects)
})
