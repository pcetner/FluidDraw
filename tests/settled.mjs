/** Wait until the view stands still. The drawing can move aside when the panel opens over the selected part. */
export const settledView = page => page.evaluate(async () => {
  const frame = () => new Promise(requestAnimationFrame);
  for (let still = 0, last = ""; still < 5;) {
    await frame();
    const now = JSON.stringify(window.fluiddraw.view());
    still = now === last ? still+1 : 0;
    last = now;
  }
});
