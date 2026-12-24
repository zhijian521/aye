import { onScopeDispose, shallowReactive } from 'vue'
import { t } from '../../localization'
import type { NoteRecoveryApi } from '../../contracts/notes'
import { maxBodyBytes } from './notes-data'
import { deviceRecoveryKey, IncorrectNotePassword, rememberDevice } from './note-protection'

// Authenticate the entire header, including the suggested unlock duration.
const prefix = 'aye:encrypted-note:'
const encoder = new TextEncoder()
export type UnlockDuration = 'once' | '15' | '30'
export interface NoteKey {
    header: string
    key: CryptoKey
}

export function isEncrypted(markdown: string) {
    return markdown.startsWith(prefix) && /^aye:encrypted-note:\d+:[^:]+:[^:]+:[^:]+:[^:]+(?::[^:]+)*$/.test(markdown)
}

export function defaultDuration(markdown: string): UnlockDuration {
    const minutes = markdown.split(':', 4)[3]
    return minutes === '15' || minutes === '30' ? minutes : 'once'
}

function base64(bytes: Uint8Array) {
    let binary = ''
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return btoa(binary)
}

function decode(value: string) {
    return Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
}

async function derivePinKey(password: string, salt: Uint8Array<ArrayBuffer>) {
    if (!crypto.subtle) throw new Error(t('notes.secureContext'))
    const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
    return crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
    )
}

export async function encryptBody(markdown: string, access: NoteKey) {
    const bytes = encoder.encode(markdown)
    if (new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) !== markdown)
        throw new Error(t('notes.invalidUnicode'))
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const encrypted = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: encoder.encode(access.header) },
        access.key,
        bytes,
    )
    return access.header + base64(iv) + ':' + base64(new Uint8Array(encrypted))
}

export function checkEncryptedSize(markdown: string) {
    if (markdown.length > maxBodyBytes) throw new Error(t('notes.encryptedTooLarge'))
}

export type RecoveryScope = 'device' | 'account' | 'signedOut'

export function protection(sealed: string) {
    const [, , version, , salt, method, ticket] = sealed.split(':', 7)
    const kind = version === '2' && (method === 'account' || method === 'device') ? method : 'unsupported'
    return { kind, id: salt, ticket }
}

function importKey(raw: Uint8Array<ArrayBuffer>) {
    if (raw.length !== 32) throw new Error(t('notes.recoveryInvalid'))
    return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

async function wrap(raw: Uint8Array<ArrayBuffer>, key: CryptoKey, aad: string) {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(aad) }, key, raw)
    return base64(iv) + base64(new Uint8Array(data))
}

async function unwrap(packet: string, key: CryptoKey, aad: string) {
    const raw = await crypto.subtle.decrypt(
        {
            name: 'AES-GCM',
            iv: decode(packet.slice(0, 16)),
            additionalData: encoder.encode(aad),
        },
        key,
        decode(packet.slice(16)),
    )
    return importKey(new Uint8Array(raw))
}

export async function setPassword(markdown: string, password: string, duration: UnlockDuration, api?: NoteRecoveryApi) {
    if (!/^[0-9]{6}$/.test(password)) throw new Error(t('notes.passwordLength'))
    const salt = crypto.getRandomValues(new Uint8Array(16))
    const pin = await derivePinKey(password, salt)
    const escrow = await api?.create()
    if (api && !/^[A-Za-z0-9_-]{80}$/.test(escrow?.ticket ?? '')) throw new Error(t('notes.recoveryInvalid'))
    const ticket = escrow?.ticket ?? crypto.randomUUID()
    const recovery = escrow
        ? await importKey(decode(escrow.key))
        : await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    const raw = crypto.getRandomValues(new Uint8Array(32))
    const context = [prefix + '2', duration, base64(salt), api ? 'account' : 'device', ticket, ''].join(':')
    const header =
        context +
        (await wrap(raw, pin, context + 'pin')) +
        ':' +
        (await wrap(raw, recovery, context + 'recovery')) +
        ':'
    const sealed = await encryptBody(markdown, { header, key: await importKey(raw) })
    checkEncryptedSize(sealed)
    if (!api) await rememberDevice(ticket, recovery)
    return sealed
}

export async function decryptBody(sealed: string, access: NoteKey) {
    try {
        if (!sealed.startsWith(access.header)) throw new Error()
        const [nonce, ciphertext, extra] = sealed.slice(access.header.length).split(':')
        if (!nonce || nonce.length !== 16 || !ciphertext || extra !== undefined) throw new Error()
        const plaintext = await crypto.subtle.decrypt(
            {
                name: 'AES-GCM',
                iv: decode(nonce),
                additionalData: encoder.encode(access.header),
            },
            access.key,
            decode(ciphertext),
        )
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(plaintext)
    } catch {
        throw new Error(t('notes.unlockFailed'))
    }
}

export async function unlockBody(sealed: string, password: string, recovery?: 'device' | NoteRecoveryApi) {
    if (!crypto.subtle) throw new Error(t('notes.secureContext'))
    const { id, kind, ticket } = protection(sealed)
    if (kind === 'unsupported') throw new Error(t('notes.unsupportedEncryption'))
    if (!/^[A-Za-z0-9+/]{22}==$/.test(id ?? '')) throw new Error(t('notes.unlockFailed'))
    if (!recovery && !/^[0-9]{6}$/.test(password)) throw new Error(t('notes.passwordLength'))
    let recoveryKey: CryptoKey | undefined
    if (recovery) {
        if (recovery === 'device' && kind === 'device') recoveryKey = await deviceRecoveryKey(ticket)
        else if (recovery !== 'device' && kind === 'account')
            recoveryKey = await importKey(decode((await recovery.open(ticket, password)).key))
        else throw new Error(t('notes.recoveryInvalid'))
    }
    try {
        const parts = sealed.split(':')
        const context = parts.slice(0, 7).join(':') + ':'
        const key = recoveryKey
            ? await unwrap(parts[8], recoveryKey, context + 'recovery')
            : await unwrap(parts[7], await derivePinKey(password, decode(id)), context + 'pin')
        const access = { header: parts.slice(0, 9).join(':') + ':', key }
        return { access, markdown: await decryptBody(sealed, access) }
    } catch {
        throw new IncorrectNotePassword(t('notes.unlockFailed'))
    }
}

// A grant lives only in this window and workspace. A timer alone can run late after sleep.
export function createNoteAccess() {
    const grants = shallowReactive(new Map<string, { access: NoteKey; until: number; timer?: number }>())
    function lock(id: string) {
        clearTimeout(grants.get(id)?.timer)
        grants.delete(id)
    }
    function clear() {
        for (const id of grants.keys()) lock(id)
    }
    function get(id: string) {
        const grant = grants.get(id)
        if (grant?.until && Date.now() >= grant.until) {
            lock(id)
            return
        }
        return grant?.access
    }
    function allow(id: string, access: NoteKey, duration: UnlockDuration) {
        lock(id)
        const ms = duration === 'once' ? 0 : Number(duration) * 60000
        grants.set(id, {
            access,
            until: ms ? Date.now() + ms : 0,
            timer: ms ? window.setTimeout(() => lock(id), ms) : undefined,
        })
    }
    function leave(id: string) {
        if (!grants.get(id)?.until) lock(id)
    }
    function expire() {
        for (const id of grants.keys()) get(id)
    }
    window.addEventListener('focus', expire)
    document.addEventListener('visibilitychange', expire)
    window.addEventListener('pagehide', clear)
    onScopeDispose(() => {
        clear()
        window.removeEventListener('focus', expire)
        document.removeEventListener('visibilitychange', expire)
        window.removeEventListener('pagehide', clear)
    })
    return { get, allow, leave, lock, clear }
}
