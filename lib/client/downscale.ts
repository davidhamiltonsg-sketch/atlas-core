  // Downscale a screenshot in the browser before sending it to the server action. Phone
  // screenshots are multiple MB; a Server Action request body is capped (~1MB by default), so an
  // un-resized image is rejected BEFORE the action runs — which previously left the modal stuck
  // on "Analysing…" forever. Resizing to a ~1600px JPEG keeps the payload well under the limit
  // and speeds up the vision call.
export async function downscaleScreenshot(file: File, maxEdge = 1600, quality = 0.8): Promise<{ base64: string; mime: string }> {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(r.result as string)
      r.onerror = () => reject(new Error("Could not read the image file"))
      r.readAsDataURL(file)
    })
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error("Could not decode the image"))
      i.src = dataUrl
    })
    const scale = Math.min(1, maxEdge / Math.max(img.width, img.height))
    const ctx = scale < 1 ? document.createElement("canvas").getContext("2d") : null
    if (!ctx) return { base64: dataUrl.split(",")[1], mime: file.type } // already small enough
    ctx.canvas.width = Math.round(img.width * scale)
    ctx.canvas.height = Math.round(img.height * scale)
    ctx.drawImage(img, 0, 0, ctx.canvas.width, ctx.canvas.height)
    return { base64: ctx.canvas.toDataURL("image/jpeg", quality).split(",")[1], mime: "image/jpeg" }
  }
