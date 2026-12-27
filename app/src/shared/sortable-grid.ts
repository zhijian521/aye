import { KeyboardSensor, PointerActivationConstraints, PointerSensor } from '@dnd-kit/dom'
import { SortableKeyboardPlugin } from '@dnd-kit/dom/sortable'
import type { DragDropProviderProps } from '@dnd-kit/vue'
import { useSortable, type UseSortableInput } from '@dnd-kit/vue/sortable'

// 首页图标和角色名册只在指定区域长按拾取，空格与方向键用于键盘排序。
export const gridHoldDelay = 300
const keyboard = KeyboardSensor.configure({
    keyboardCodes: {
        start: ['Space'],
        cancel: ['Escape'],
        end: ['Space', 'Tab'],
        up: ['ArrowUp'],
        down: ['ArrowDown'],
        left: ['ArrowLeft'],
        right: ['ArrowRight'],
    },
})
const pointer = PointerSensor.configure({
    activationConstraints: [new PointerActivationConstraints.Delay({ value: gridHoldDelay, tolerance: 8 })],
})
export const gridSensors: DragDropProviderProps['sensors'] = (defaults) => [
    ...defaults.filter((sensor) => sensor !== KeyboardSensor && sensor !== PointerSensor),
    keyboard,
    pointer,
]

export function useSortableGridItem(input: UseSortableInput) {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    return useSortable({
        ...input,
        transition: reduceMotion ? undefined : { duration: 300, easing: 'cubic-bezier(0.25, 1, 0.5, 1)' },
        plugins: [SortableKeyboardPlugin],
    })
}
