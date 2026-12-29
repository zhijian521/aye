import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { parseArgs } from 'node:util'

const root = new URL('../../', import.meta.url)
const readJson = (path) => JSON.parse(readFileSync(new URL(path, root), 'utf8'))
const releases = readJson('app/src-tauri/src/agent/opencode/releases.json')
const client = readJson('app/src-tauri/tauri.conf.json').version
const week = 7 * 24 * 60 * 60

function signedArtifact(key, versions, durationHours) {
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('The signing key must be Ed25519.')
    if (!Number.isInteger(durationHours) || durationHours < 1 || durationHours * 3600 > week) {
        throw new Error('Validity must be between 1 and 168 hours.')
    }
    if (new Set(versions).size !== versions.length) throw new Error('Duplicate release version.')
    const allowed = versions.map((version) => {
        const release = releases.find((entry) => entry.version === version)
        if (!release) throw new Error(`Version ${version} is not pinned in this build.`)
        return release
    })
    const issuedAt = Math.floor(Date.now() / 1000)
    const payload = Buffer.from(
        JSON.stringify({
            kind: 'aye/opencode-downloads/v1',
            client,
            platform: 'windows-x64',
            issuedAt,
            expiresAt: issuedAt + durationHours * 3600,
            releases: allowed,
        }),
    )
    const publicKey = createPublicKey(key).export({ format: 'jwk' })
    return {
        key: Buffer.from(publicKey.x, 'base64url').toString('base64'),
        envelope: {
            payload: payload.toString('base64'),
            signature: sign(null, payload, key).toString('base64'),
        },
    }
}

function check(file, key, url, online = false) {
    if (process.platform !== 'win32' || process.arch !== 'x64') {
        throw new Error('Preflight requires Windows x64.')
    }
    const run = spawnSync(
        'cargo',
        [
            'test',
            '--manifest-path',
            'app/src-tauri/Cargo.toml',
            '--release',
            '--locked',
            online ? 'opencode_signed_manifest_online' : 'opencode_signed_manifest_artifact',
            '--',
            '--ignored',
            '--test-threads=1',
        ],
        {
            cwd: root,
            stdio: 'inherit',
            env: {
                ...process.env,
                AYE_PREFLIGHT_MANIFEST_FILE: resolve(file),
                AYE_PREFLIGHT_MANIFEST_KEY: key,
                AYE_PREFLIGHT_MANIFEST_URL: url,
            },
        },
    )
    if (run.error) throw run.error
    if (run.status !== 0) {
        throw new Error(online ? 'Aye could not verify the deployed manifest.' : 'Aye rejected the signed artifact.')
    }
}

function main(mode, args) {
    const { values } = parseArgs({
        args,
        options: {
            key: { type: 'string' },
            output: { type: 'string' },
            version: { type: 'string', multiple: true, default: [] },
            'valid-hours': { type: 'string', default: '168' },
            'withdraw-all': { type: 'boolean' },
            manifest: { type: 'string' },
            'public-key': { type: 'string' },
            url: { type: 'string' },
        },
    })
    if (mode === 'sign' && values.key && values.output) {
        if (Boolean(values.version.length) === Boolean(values['withdraw-all'])) {
            throw new Error('Pass one or more --version options, or explicitly pass --withdraw-all.')
        }
        const artifact = signedArtifact(
            createPrivateKey(readFileSync(values.key)),
            values.version,
            Number(values['valid-hours']),
        )
        writeFileSync(values.output, JSON.stringify(artifact.envelope) + '\n', { flag: 'wx' })
        process.stdout.write(artifact.key + '\n')
    } else if (['check', 'check-online'].includes(mode) && values.manifest && values['public-key'] && values.url) {
        check(values.manifest, values['public-key'], values.url, mode === 'check-online')
    } else if (mode === 'self-test' && args.length === 0) {
        const temp = mkdtempSync(join(tmpdir(), 'aye-release-manifest-'))
        const path = join(temp, 'manifest.json')
        try {
            const { privateKey } = generateKeyPairSync('ed25519')
            const artifact = signedArtifact(
                privateKey,
                releases.map(({ version }) => version),
                1,
            )
            writeFileSync(path, JSON.stringify(artifact.envelope))
            check(path, artifact.key, 'https://example.test/opencode/downloads.json')
        } finally {
            rmSync(path, { force: true })
            rmdirSync(temp)
        }
    } else {
        throw new Error(
            'Use sign --key --output (--version or --withdraw-all), (check or check-online) --manifest --public-key --url, or self-test.',
        )
    }
}

try {
    main(process.argv[2], process.argv.slice(3))
} catch (error) {
    process.stderr.write(error.message + '\n')
    process.exitCode = 1
}
