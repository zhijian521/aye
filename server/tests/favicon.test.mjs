import assert from 'node:assert/strict'
import test from 'node:test'
import { iconHostname, publicDnsAnswers } from '../dist/modules/bookmarks/favicon.js'
import { readServerConfig } from '../dist/platform/config.js'

test('bookmark icon DNS accepts only public records of the requested address family', () => {
    const answer = (type, entries) => entries.map((data) => ({ type, data }))
    const dns = {
        Status: 0,
        Answer: [
            ...answer(1, [
                '172.66.0.227',
                '127.0.0.1',
                '10.1.2.3',
                '169.254.169.254',
                '198.18.0.1',
                '192.0.2.1',
                'invalid',
                '2606:4700::1111',
            ]),
            ...answer(28, [
                '2606:4700::1111',
                '::1',
                '::ffff:127.0.0.1',
                '64:ff9b::a00:1',
                'fd00::1',
                'fe80::1',
                '2001:db8::1',
                '2002::1',
                '3fff::1',
                '2606:4700::1111%5',
            ]),
            { type: 5, data: 'alias.example.com.' },
            null,
        ],
    }
    assert.deepEqual(publicDnsAnswers(dns, 1), ['172.66.0.227'])
    assert.deepEqual(publicDnsAnswers(dns, 28), ['2606:4700::1111'])
    assert.deepEqual(publicDnsAnswers({ Status: 0, Answer: {} }, 1), [])
    assert.deepEqual(publicDnsAnswers({ Status: 3, Answer: answer(1, ['172.66.0.227']) }, 1), [])
    assert.equal(iconHostname('xn--mes358aby2apfg.com'), true)
    for (const host of ['127.0.0.1', '[::1]', 'example.com:444', 'internal.local', 'example.com/login'])
        assert.equal(iconHostname(host), false)
})

test('bookmark icon DNS over HTTPS is opt-in', () => {
    assert.equal(readServerConfig({}).bookmarkDnsOverHttps, false)
    assert.equal(readServerConfig({ AYE_BOOKMARK_DNS_OVER_HTTPS: 'true' }).bookmarkDnsOverHttps, true)
})
