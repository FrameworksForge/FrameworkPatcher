// Thin JS wrapper around the fp-engine WASM module (pulse-dex C ABI).

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function writeFrames(items) {
  let total = 4;
  const encoded = items.map((s) => encoder.encode(s));
  for (const e of encoded) total += 4 + e.length;
  const buf = new Uint8Array(total);
  const view = new DataView(buf.buffer);
  view.setUint32(0, encoded.length, true);
  let off = 4;
  for (const e of encoded) {
    view.setUint32(off, e.length, true);
    off += 4;
    buf.set(e, off);
    off += e.length;
  }
  return buf;
}

function readFrames(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(0, true);
  const out = [];
  let off = 4;
  for (let i = 0; i < count; i++) {
    const len = view.getUint32(off, true);
    off += 4;
    out.push(decoder.decode(bytes.subarray(off, off + len)));
    off += len;
  }
  return out;
}

export async function loadEngine(wasmBytes) {
  const { instance } = await WebAssembly.instantiate(await wasmBytes, {});
  const ex = instance.exports;
  if (!ex.memory || !ex.fp_alloc || !ex.dex_disassemble) throw new Error("not an fp-engine wasm");

  const heap = () => new Uint8Array(ex.memory.buffer);

  function call(fn, input) {
    const ptr = ex.fp_alloc(input.length);
    heap().set(input, ptr);
    const outPtr = ex[fn](ptr, input.length);
    ex.fp_free(ptr, input.length);
    if (!outPtr) throw new Error(`${fn} failed`);
    // memory may have grown during the call, so read everything fresh
    const view = new DataView(ex.memory.buffer);
    const len = view.getUint32(outPtr, true);
    const out = new Uint8Array(ex.memory.buffer, outPtr + 4, len).slice();
    ex.free_out(outPtr, 4 + len);
    return out;
  }

  return {
    classes(dexBytes) {
      return readFrames(call("dex_classes", dexBytes));
    },
    disassemble(dexBytes) {
      return readFrames(call("dex_disassemble", dexBytes));
    },
    assemble(sources) {
      return call("dex_assemble", writeFrames(sources));
    },
  };
}
