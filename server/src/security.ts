import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
export const username = z
    .string()
    .trim()
    .min(3)
    .max(48)
    .regex(/^[A-Za-z0-9_.-]+$/)
    .transform((s) => s.toLowerCase())
export const password = z.string().min(12).max(128)
export const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export const secret = () => randomBytes(32).toString('base64url')
function derive(pass: string, salt: string) {
    return new Promise<Buffer>((ok, fail) =>
        scrypt(pass, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (err, key) =>
            err ? fail(err) : ok(key),
        ),
    )
}
export async function hashPassword(pass: string) {
    const salt = randomBytes(16).toString('hex')
    return `s1:${salt}:${(await derive(pass, salt)).toString('hex')}`
}
export async function matches(pass: string, hash: string) {
    const [version, salt, key] = hash.split(':')
    return (
        version === 's1' &&
        /^[0-9a-f]{64}$/.test(key) &&
        timingSafeEqual(await derive(pass, salt), Buffer.from(key, 'hex'))
    )
}
export class ApiError extends Error {
    constructor(
        readonly status: number,
        message: string,
        readonly code: string,
    ) {
        super(message)
    }
}
