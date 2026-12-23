import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { PetAction, PetDrop, PetLabels } from '../contracts/pet'

export function configurePet(enabled: boolean, labels: PetLabels) {
  return invoke<void>('configure_pet', { enabled, labels })
}

export function listenPetActions(receive: (action: PetAction) => void) {
  return listen<PetAction>('pet-action', event => receive(event.payload))
}

export const petWindow = {
  menu: (keyboard: boolean) => invoke<void>('show_pet_menu', { keyboard }),
  preview: (content: PetDrop) => invoke<void>('preview_pet_drop', { content }),
  gaze: () => invoke<[x: number, y: number, idle: boolean, dock: -1 | 0 | 1]>('pet_gaze'),
  open: () => invoke<void>('open_pet_main'),
  drag: (offset: number[], finish: boolean) => invoke<void>('move_pet', { offset, finish }),
}
