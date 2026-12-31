self.onmessage = async ({ data: image }: MessageEvent<ImageBitmap>) => {
    try {
        const canvas = new OffscreenCanvas(image.width, image.height)
        const context = canvas.getContext('bitmaprenderer')
        if (!context) throw new Error('canvas-unavailable')
        context.transferFromImageBitmap(image)
        self.postMessage(await canvas.convertToBlob({ type: 'image/png' }))
    } catch {
        self.postMessage(null)
    } finally {
        image.close()
    }
}

export {}
