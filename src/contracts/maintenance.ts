type ViewBounds = Pick<DOMRectReadOnly, 'x' | 'y' | 'width' | 'height'>

export interface MaintenanceViewer {
  show(bounds: ViewBounds, close: ViewBounds): Promise<void>
  hide(): Promise<void>
  focus(): Promise<void>
  onKeyboard(handler: (action: 'dismiss' | 'return-focus') => void): Promise<() => void>
  openExternal(): Promise<void>
}
