// Use browser-native gzip, not zlibjs's Node Buffer path. This function is
// also serialized into the actual worker, so its unit test exercises the same code.
export async function inflateOcrModel(data, maxBytes = 64 * 1024 * 1024) {
  if (!(data instanceof Uint8Array) || data[0] !== 31 || data[1] !== 139)
    throw new Error('Invalid OCR gzip header.');
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new Error('Inflated OCR language model exceeds memory limit.');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!total) throw new Error('Empty OCR language model.');
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}

export function patchOcrWorker(source) {
  const replacements = [
    ['lstmOnly, corePath, logging } } }', 'lstmOnly, corePath, logging, wasmBinary } } }'],
    ['    Core({', '    await Core({\n      ...(wasmBinary ? { wasmBinary } : {}),'],
    ['(data[0] === 31 && data[1] === 139) || (data[1] === 31 && data[0] === 139)', '(data[0] === 31 && data[1] === 139)'],
    ['data = adapter.gunzip(data);', 'data = await (' + inflateOcrModel.toString() + ')(data);']
  ];
  for (const [from,to] of replacements) {
    if (source.split(from).length !== 2) throw new Error('Tesseract worker source changed; review adapter: ' + from);
    source = source.replace(from,to);
  }
  return source;
}
