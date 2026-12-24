import assert from 'node:assert/strict'
import test from 'node:test'
import { openDatabase } from '../dist/db.js'

const base = {
    MYSQL_HOST: 'db.example.invalid',
    MYSQL_DATABASE: 'test',
    MYSQL_USER: 'test',
    MYSQL_PASSWORD: 'test',
}
test('MySQL TLS is verified by default and bypass is scoped to explicit TLS development', async () => {
    for (const [extra, verify] of [
        [{}, true],
        [{ NODE_ENV: 'development', MYSQL_DEV_SKIP_CERT_VERIFY: 'true' }, false],
    ]) {
        const pool = openDatabase({ ...base, ...extra })
        try {
            const ssl = pool.pool.config.connectionConfig.ssl
            assert.equal(ssl.rejectUnauthorized, verify)
            assert.equal(ssl.verifyIdentity, verify)
        } finally {
            await pool.end()
        }
    }
    for (const NODE_ENV of [undefined, 'test', 'production'])
        assert.throws(() => openDatabase({ ...base, NODE_ENV, MYSQL_DEV_SKIP_CERT_VERIFY: 'true' }), /development mode/)
    assert.throws(
        () =>
            openDatabase({
                ...base,
                NODE_ENV: 'development',
                MYSQL_TLS: 'false',
                MYSQL_DEV_SKIP_CERT_VERIFY: 'true',
            }),
        /MySQL TLS/,
    )
    assert.throws(() => openDatabase({ ...base, MYSQL_TLS: 'false' }), /Remote MySQL requires TLS/)
    assert.throws(() => openDatabase({ ...base, MYSQL_HOST: '192.0.2.1' }), /DNS hostname/)
    const local = openDatabase({ ...base, MYSQL_HOST: '127.0.0.1', MYSQL_TLS: 'false' })
    await local.end()
})
