// Executes before the local editor. Data only crosses the bridge in bounded chunks.
if (!Promise.withResolvers) Promise.withResolvers = function () {
  let resolve, reject;
  const promise = new this((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
window.showOpenFilePicker = undefined;
window.showSaveFilePicker = undefined;
let active;
window.proPdfFinish = result => {
  if (active) active.resolve(result);
};
window.saveAndroidFile = async (blob, name) => {
  if (active) throw Error('Finish saving the previous file first.');
  const bridge = window.ProPDFStorage;
  if (!bridge.begin(blob.size)) throw Error('Could not start export. Check available space.');
  active = Promise.withResolvers();
  try {
    for (let at = 0; at < blob.size; at += 131072) {
      const chunk = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(Error('Could not read export data.'));
        reader.readAsDataURL(blob.slice(at, at + 131072));
      });
      if (!bridge.append(chunk)) throw Error('Could not prepare the file. Check available space.');
    }
    if (!bridge.save(name)) throw Error('Incomplete export. Try saving again.');
    const result = await active.promise;
    if (result === 'cancelled') throw Error('Save cancelled. Your edits are still available.');
    if (result !== 'saved') throw Error('Save failed. Choose a different folder.');
    return true;
  } finally {
    bridge.cancel();
    active = undefined;
  }
};
// Office, extracted pages, attachments and flattened redactions use download anchors.
const browserClick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  if (this.protocol !== 'blob:' || !this.download) return browserClick.call(this);
  const name = this.download;
  fetch(this.href).then(r => r.blob()).then(b => window.saveAndroidFile(b, name))
    .catch(e => window.alert(e.message));
};
