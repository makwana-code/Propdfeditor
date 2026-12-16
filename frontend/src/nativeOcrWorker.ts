// Desktop-only Tesseract v6 transport: local assets, no IndexedDB or worker binary fetch.
type Progress = (stage: string) => void;
type Pending = { id: string; action: string; resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
export async function createNativeOcrWorker(language: string, progress: Progress = () => {}) {
  const languages = [...new Set(language.split('+'))];
  if (!languages.length || languages.some(code => !['eng','hin','guj'].includes(code))) throw new Error('Unsupported offline OCR language.');
  const localAsset = (relativePath: string) => new URL('./tesseract/' + relativePath, window.location.href).toString();
  const readAsset = async (relativePath: string, maxBytes: number) => {
    const response = await fetch(localAsset(relativePath), { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Cannot load local OCR asset: ' + relativePath + ' (' + response.status + ')');
    const data = new Uint8Array(await response.arrayBuffer());
    if (!data.length || data.length > maxBytes) throw new Error('Invalid local OCR asset size: ' + relativePath);
    return data;
  };
  progress('loading local recognition assets');
  const core = 'core/tesseract-core-lstm.wasm';
  const wasmBinary = await readAsset(core, 64 * 1024 * 1024);
  const models = await Promise.all(languages.map(async code => ({ code, data: await readAsset('lang/' + code + '.traineddata.gz', 32 * 1024 * 1024) })));
  const worker = new Worker(localAsset('worker.min.js'));
  let pending: Pending | undefined;
  let closed = false, sequence = 0;
  const terminate = async () => {
    if (closed) return;
    closed = true; worker.terminate();
    if (pending) { const p = pending; pending = undefined; clearTimeout(p.timer); p.reject(new Error('Offline OCR worker terminated during ' + p.action)); }
  };
  const fail = (error: Error) => {
    if (pending) { const p = pending; pending = undefined; clearTimeout(p.timer); p.reject(error); }
    void terminate();
  };
  worker.onerror = event => { event.preventDefault(); fail(new Error('OCR worker error: ' + (event.message || 'unknown error'))); };
  worker.onmessageerror = () => fail(new Error('OCR worker returned an unreadable message.'));
  worker.onmessage = event => {
    const message = event.data;
    if (!pending || message.jobId !== pending.id) return;
    if (message.status === 'progress') {
      const data = message.data;
      if (data?.status) progress(String(data.status) + (Number.isFinite(data.progress) ? ' ' + Math.round(data.progress * 100) + '%' : ''));
      return;
    }
    if (message.status !== 'resolve' && message.status !== 'reject') return;
    const p = pending; pending = undefined; clearTimeout(p.timer);
    if (message.status === 'reject') { p.reject(new Error('OCR ' + p.action + ': ' + String(message.data))); void terminate(); }
    else p.resolve({ data: message.data });
  };
  const request = (action: string, payload: unknown, transfer: Transferable[] = []) => new Promise<any>((resolve, reject) => {
    if (closed || pending) { reject(new Error('Offline OCR worker is closed or busy.')); return; }
    const id = 'native-ocr-' + (++sequence);
    const timer = setTimeout(() => fail(new Error('Offline OCR timed out during ' + action + '.')), 60000);
    pending = { id, action, resolve, reject, timer };
    try { worker.postMessage({ workerId:'native-ocr', jobId:id, action, payload }, transfer); }
    catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
  });
  try {
    await request('load', { options: { lstmOnly:true, corePath:localAsset(core + '.js'), logging:false, wasmBinary } }, [wasmBinary.buffer]);
    await request('loadLanguage', { langs:models, options:{cacheMethod:'none',gzip:true,lstmOnly:true} }, models.map(model => model.data.buffer));
    await request('initialize', { langs:language, oem:1, config:{} });
    return {
      setParameters: (params: Record<string,string>) => request('setParameters',{params}),
      async recognize(image: string, options: Record<string,unknown>, output: Record<string,boolean>) {
        if (!image.startsWith('data:image/png;base64,')) throw new Error('OCR requires a locally rendered PNG.');
        const bytes = new Uint8Array(await (await fetch(image)).arrayBuffer());
        if (!bytes.length || bytes.length > 40 * 1024 * 1024) throw new Error('OCR image exceeds the local safety limit.');
        return request('recognize', { image:bytes, options, output }, [bytes.buffer]);
      },
      terminate
    };
  } catch (error) { await terminate(); throw error; }
}
