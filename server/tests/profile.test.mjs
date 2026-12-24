import test from 'node:test'
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'
import { avatarPng, profileInput } from '../dist/modules/account/profile.js'
import { buildApp } from '../dist/app.js'

test('头像只接受定长像素，不接受外链或身份字段', () => {
    const pixels = Buffer.alloc(96 * 96 * 3, 37)
    const valid = { nickname: '读者', avatarRgb: pixels.toString('base64') }
    const parsed = profileInput.parse(valid)
    const bytes = Buffer.from(avatarPng(parsed.avatarRgb).split(',')[1], 'base64')
    assert.equal(bytes.readUInt32BE(16), 96)
    assert.equal(bytes.readUInt32BE(20), 96)
    const raw = inflateSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33)))
    for (let y = 0; y < 96; y++)
        assert.deepEqual(raw.subarray(y * 289 + 1, (y + 1) * 289), pixels.subarray(y * 288, (y + 1) * 288))
    for (const bad of [
        { role: 'admin' },
        { id: 'other' },
        { avatarRgb: 'https://example.invalid/avatar' },
        { nickname: ' ' },
    ]) {
        assert.equal(profileInput.safeParse({ ...valid, ...bad }).success, false)
    }
})

test('匿名不能修改个人资料', async (t) => {
    const app = await buildApp({})
    t.after(() => app.close())
    const result = await app.inject({ method: 'PATCH', url: '/api/v1/me', payload: { nickname: '读者' } })
    assert.equal(result.statusCode, 401)
})
