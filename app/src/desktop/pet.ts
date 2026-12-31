import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type {
    PetNotice,
    PetNoticeEvent,
    PetNoticeResponse,
    PetNoticeView,
    PetAction,
    PetDrop,
    PetGaze,
    PetLabels,
    PetMenuView,
    PetShortcut,
} from '../contracts/pet'

export { petShortcuts } from '../contracts/pet'
export type {
    PetActivity,
    PetMenuLabels,
    PetShortcut,
    PetNotice,
    PetNoticeEvent,
    PetNoticeResponse,
    PetNoticeView,
} from '../contracts/pet'

export function configurePet(enabled: boolean, labels: PetLabels) {
    return invoke<void>('configure_pet', { enabled, labels, externalKeys: enabled })
}

export function listenPetActions(receive: (action: PetAction) => void) {
    return listen<PetAction>('pet-action', (event) => receive(event.payload))
}

export function listenMainTray(receive: (hidden: boolean) => void) {
    return listen<boolean>('main-in-tray', (event) => receive(event.payload))
}

export function setPetReminder(notice: PetNotice | null) {
    return invoke<void>('set_pet_reminder', { notice })
}

export function listenPetReminders(receive: (reply: PetNoticeEvent) => void) {
    return listen<PetNoticeEvent>('pet-reminder-action', (event) => receive(event.payload))
}

export const petWindow = {
    reminder: (reply?: PetNoticeResponse) => invoke<PetNoticeView | null>('pet_reminder', reply),
    menu: (keyboard: boolean) => invoke<PetMenuView | null>('show_pet_menu', { keyboard }),
    closeMenu: (action?: PetShortcut) => invoke<void>('show_pet_menu', { keyboard: false, close: true, action }),
    preview: (content: PetDrop) => invoke<void>('preview_pet_drop', { content }),
    gaze: (restart: boolean) => invoke<PetGaze>('pet_gaze', { restart }),
    open: () => invoke<void>('open_pet_main'),
    drag: (offset: number[], finish: boolean) => invoke<void>('move_pet', { offset, finish }),
}
