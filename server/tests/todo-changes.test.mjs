import assert from 'node:assert/strict'
import test from 'node:test'
import { differences, mergeFields } from '../dist/modules/project-todos/changes.js'
test('独立字段双向合并，同字段修改保留冲突，删除与位置写入变更流', () => {
    const old = { id: '1', title: '原文', description: '', dueDate: null }
    const a = { ...old, title: '重写' },
        b = { ...old, description: '新说明' }
    assert.deepEqual(mergeFields(old, a, b), mergeFields(old, b, a))
    assert.equal(mergeFields(old, a, { ...old, title: '新标题' }), undefined)
    const other = { ...old, id: '2' }
    assert.deepEqual(
        [...differences([{ id: 'p', tasks: [old, other] }], [{ id: 'p', tasks: [other] }]).values()].map((e) => [
            e.id,
            e.position,
            e.value,
        ]),
        [
            ['2', 0, other],
            ['1', 0, null],
        ],
    )
})
