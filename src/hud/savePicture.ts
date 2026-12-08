/**
 * Save what the game shows as a PNG download (photo mode). Call straight after rendering, in the
 * same frame: the WebGL canvas only keeps its picture until the frame is shown.
 */
export function savePicture(canvas: HTMLCanvasElement, now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const name =
    `lake-travis-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}` +
    `-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}.png`;
  canvas.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }, 'image/png');
  return name;
}
