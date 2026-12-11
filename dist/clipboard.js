const gifType = "image/gif";
const webGifType = `web ${gifType}`;

function embeddedGif(gif) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Blob([
      `<img src="${reader.result}" alt="Animated retro terminal message">`,
    ], { type: "text/html" }));
    reader.onerror = () => reject(new Error("Could not prepare the GIF for the clipboard."));
    reader.readAsDataURL(gif);
  });
}

export async function copyGif(gifPromise) {
  const pendingGif = Promise.resolve(gifPromise);
  const clipboard = globalThis.navigator?.clipboard;
  const Item = globalThis.ClipboardItem;
  if (!clipboard?.write || typeof Item !== "function") {
    void pendingGif.catch(() => {});
    throw new Error("This browser does not support copying GIFs to the clipboard.");
  }

  const gif = pendingGif.then((file) => {
    if (!(file instanceof Blob) || !file.size || file.type !== gifType) {
      throw new Error("Could not prepare the GIF for the clipboard.");
    }
    return file;
  });
  const html = gif.then(embeddedGif);
  const write = async () => {
    const contents = {};
    if (Item.supports?.(gifType)) contents[gifType] = gif;
    if (Item.supports?.(webGifType)) contents[webGifType] = gif;
    contents["text/html"] = html;
    return clipboard.write([new Item(contents, { presentationStyle: "inline" })]);
  };

  // Begin the write in the click gesture and observe the encoding promise even
  // if access is denied before the browser reads the promised representations.
  await Promise.all([write(), html]);
}
