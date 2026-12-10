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
  AYE_LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info']).default('info'),
})

export function readServerConfig(env: NodeJS.ProcessEnv = process.env) {
  const input = schema.parse(env)
  return {
    port: input.PORT,
    bookmarkDnsOverHttps: input.AYE_BOOKMARK_DNS_OVER_HTTPS === 'true',
    trustProxy: input.TRUST_LOCAL_PROXY === 'true',
    origins: input.AYE_WEB_ORIGINS,
    logLevel: input.AYE_LOG_LEVEL,
  }
}
