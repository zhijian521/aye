import { h } from 'vue'

function workspaceIcon(path: string) {
    return () =>
        h(
            'svg',
            {
                viewBox: '0 0 24 24',
                width: '1em',
                height: '1em',
                fill: 'none',
                stroke: 'currentColor',
                'stroke-width': 'var(--zj-icon-stroke-width, 1.8)',
                'stroke-linejoin': 'round',
                'stroke-linecap': 'round',
                'aria-hidden': 'true',
            },
            [h('path', { d: path })],
        )
}

export const ConversationIcon = workspaceIcon(
    'M21 14a4 4 0 0 1-4 4H9l-5 3v-4.2a4 4 0 0 1-1-2.8V8a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z',
)
export const AssistantIcon = workspaceIcon(
    'M11 3l2.2 6.8L20 12l-6.8 2.2L11 21l-2.2-6.8L2 12l6.8-2.2ZM19 2v5m-2.5-2.5h5',
)
