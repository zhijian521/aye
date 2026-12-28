import { createServer } from 'node:http'
import { once } from 'node:events'
export const mockKey = 'fixture-loopback'
export async function mockModel(handle) {
    let n = 0
    const server = createServer(async (req, res) => {
        try {
            if (
                req.method !== 'POST' ||
                req.url !== '/v1/responses' ||
                req.headers.authorization !== 'Bearer ' + mockKey
            ) {
                res.writeHead(404).end()
                return
            }
            const bufs = []
            for await (const b of req) bufs.push(b)
            const body = JSON.parse(Buffer.concat(bufs))
            const count = ++n
            const item = await handle(body, count)
            if (res.destroyed) return
            const response = { id: 'resp_' + count, object: 'response', created_at: 1, model: 'fixture', output: [] }
            res.writeHead(200, { 'Content-Type': 'text/event-stream' })
            const send = (type, data) =>
                res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n')
            send('response.created', { response: { ...response, status: 'in_progress' } })
            const output = item.tool
                ? {
                      id: 'fc_' + count,
                      type: 'function_call',
                      call_id: 'call_' + count,
                      name: item.tool,
                      arguments: JSON.stringify(item.args),
                      status: 'completed',
                  }
                : {
                      id: 'output_' + count,
                      type: 'message',
                      role: 'assistant',
                      content: [{ type: 'output_text', text: item.text, annotations: [] }],
                      status: 'completed',
                  }
            send('response.output_item.added', {
                output_index: 0,
                item: { ...output, ...(item.tool ? { arguments: '' } : { content: [] }), status: 'in_progress' },
            })
            if (item.tool) {
                send('response.function_call_arguments.delta', {
                    output_index: 0,
                    item_id: output.id,
                    delta: output.arguments,
                })
                send('response.function_call_arguments.done', {
                    output_index: 0,
                    item_id: output.id,
                    arguments: output.arguments,
                })
            } else {
                send('response.content_part.added', {
                    output_index: 0,
                    content_index: 0,
                    item_id: output.id,
                    part: { type: 'output_text', text: '', annotations: [] },
                })
                send('response.output_text.delta', {
                    output_index: 0,
                    content_index: 0,
                    item_id: output.id,
                    delta: item.text,
                })
                send('response.output_text.done', {
                    output_index: 0,
                    content_index: 0,
                    item_id: output.id,
                    text: item.text,
                })
                send('response.content_part.done', {
                    output_index: 0,
                    content_index: 0,
                    item_id: output.id,
                    part: output.content[0],
                })
            }
            send('response.output_item.done', { output_index: 0, item: output })
            send('response.completed', {
                response: {
                    ...response,
                    status: 'completed',
                    output: [output],
                    usage: { input_tokens: 29, output_tokens: 13, total_tokens: 42 },
                },
            })
            res.end()
        } catch (e) {
            console.error('fixture', e.message)
            if (!res.headersSent) res.writeHead(400)
            res.end()
        }
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    return {
        baseURL: 'http://127.0.0.1:' + server.address().port + '/v1',
        count: () => n,
        close: () => {
            server.closeAllConnections()
            server.close()
        },
    }
}
export function config(baseURL, options = {}) {
    return {
        autoupdate: false,
        share: 'disabled',
        instructions: [],
        enabled_providers: ['aye'],
        model: 'aye/fixture',
        small_model: 'aye/fixture',
        provider: {
            aye: {
                npm: '@ai-sdk/openai',
                name: 'Aye P0',
                options: { baseURL, apiKey: mockKey },
                models: {
                    fixture: {
                        id: 'fixture',
                        name: 'Fixture',
                        limit: { context: 64000, output: 4096 },
                        options: { store: false },
                    },
                },
            },
        },
        agent: {
            title: { disable: true },
            summary: { disable: true },
            manager: {
                mode: 'primary',
                description: 'Coordinate the fixture',
                prompt: 'P0_MANAGER',
                permission: { '*': 'deny', task: 'allow' },
            },
            developer: {
                mode: 'subagent',
                description: 'Fix arithmetic in the fixture',
                prompt: 'P0_DEVELOPER',
                permission: { '*': 'deny', read: 'allow', edit: 'allow' },
            },
            review: {
                mode: 'subagent',
                description: 'Review one arithmetic function',
                prompt: 'P0_REVIEW',
                permission: { '*': 'deny', read: 'allow' },
            },
            tester: {
                mode: 'subagent',
                description: 'Run the fixture test',
                prompt: 'P0_TESTER',
                permission: { '*': 'deny', shell: 'ask' },
            },
        },
        default_agent: 'manager',
        permission: { '*': 'deny' },
        lsp: false,
        formatter: false,
        compaction: { auto: false, prune: false },
        ...options,
    }
}
