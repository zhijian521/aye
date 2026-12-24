import { z } from 'zod'

const webOrigin = z.url().refine((value) => {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) && value === url.origin
})

const schema = z.object({
    PORT: z.string().regex(/^\d+$/).default('3100').transform(Number).pipe(z.number().int().min(1).max(65535)),
    AYE_BOOKMARK_DNS_OVER_HTTPS: z.enum(['true', 'false']).default('false'),
    TRUST_LOCAL_PROXY: z.enum(['true', 'false']).default('false'),
    AYE_WEB_ORIGINS: z
        .string()
        .default('')
        .transform((value) =>
            value
                .split(',')
                .map((origin) => origin.trim())
                .filter(Boolean),
        )
        .pipe(z.array(webOrigin)),
    AYE_ANNOUNCEMENT: z.string().trim().max(500).default(''),
    AYE_ADMIN_WRITES: z
        .string()
        .optional()
        .transform((value) => (value === undefined || value.trim() === '' ? {} : JSON.parse(value)))
        .pipe(z.record(z.uuid(), z.array(z.enum(['users', 'invites', 'sessions'])))),
    AYE_NOTE_RECOVERY_KEY: z
        .string()
        .regex(/^(?:[a-fA-F0-9]{64})?$/)
        .optional(),
    AYE_LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info']).default('info'),
})

export function readServerConfig(env: NodeJS.ProcessEnv = process.env) {
    const input = schema.parse(env)
    return {
        port: input.PORT,
        noteRecoveryKey: input.AYE_NOTE_RECOVERY_KEY ? Buffer.from(input.AYE_NOTE_RECOVERY_KEY, 'hex') : undefined,
        announcement: input.AYE_ANNOUNCEMENT,
        adminWrites: input.AYE_ADMIN_WRITES,
        bookmarkDnsOverHttps: input.AYE_BOOKMARK_DNS_OVER_HTTPS === 'true',
        trustProxy: input.TRUST_LOCAL_PROXY === 'true',
        origins: input.AYE_WEB_ORIGINS,
        logLevel: input.AYE_LOG_LEVEL,
    }
}
