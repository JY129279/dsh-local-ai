// Minimal GGUF metadata reader (no dependencies). Reads the KV section only.
import { promises as fsp } from 'node:fs';

class Reader {
  constructor(fh) { this.fh = fh; this.buf = Buffer.alloc(0); this.pos = 0; this.fpos = 0; }
  async need(n) {
    if (this.buf.length - this.pos >= n) return;
    this.buf = this.buf.subarray(this.pos);
    this.pos = 0;
    while (this.buf.length < n) {
      const chunk = Buffer.alloc(Math.max(1 << 20, n - this.buf.length));
      const { bytesRead } = await this.fh.read(chunk, 0, chunk.length, this.fpos);
      if (!bytesRead) break;
      this.fpos += bytesRead;
      this.buf = Buffer.concat([this.buf, chunk.subarray(0, bytesRead)]);
    }
  }
  async read(n) { await this.need(n); if (this.buf.length - this.pos < n) throw new Error('unexpected EOF'); const b = this.buf.subarray(this.pos, this.pos + n); this.pos += n; return b; }
  async u8() { return (await this.read(1)).readUInt8(0); }
  async i8() { return (await this.read(1)).readInt8(0); }
  async u16() { return (await this.read(2)).readUInt16LE(0); }
  async i16() { return (await this.read(2)).readInt16LE(0); }
  async u32() { return (await this.read(4)).readUInt32LE(0); }
  async i32() { return (await this.read(4)).readInt32LE(0); }
  async f32() { return (await this.read(4)).readFloatLE(0); }
  async u64() { return Number((await this.read(8)).readBigUInt64LE(0)); }
  async i64() { return Number((await this.read(8)).readBigInt64LE(0)); }
  async f64() { return (await this.read(8)).readDoubleLE(0); }
  async str() { const len = await this.u64(); if (len > 64 * 1024 * 1024) throw new Error('string too long'); return (await this.read(len)).toString('utf8'); }
  async skip(n) { let remain = n; while (remain > 0) { const avail = this.buf.length - this.pos; if (avail > 0) { const take = Math.min(avail, remain); this.pos += take; remain -= take; continue; } if (this.buf.length) this.buf = Buffer.alloc(0); this.pos = 0; await this.need(Math.min(remain, 1 << 20)); } }
}
function scalarSize(t) {
  switch (t) {
    case 0: case 1: case 7: return 1;
    case 2: case 3: return 2;
    case 4: case 5: case 6: return 4;
    case 10: case 11: case 12: return 8;
    default: return -1;
  }
}
async function skipValue(r, t) {
  if (t === 8) { const len = await r.u64(); await r.skip(len); return; }
  if (t === 9) { const et = await r.u32(); const cnt = await r.u64(); const sz = scalarSize(et); if (sz > 0) { await r.skip(sz * cnt); return; } for (let i = 0; i < cnt; i++) await skipValue(r, et); return; }
  const sz = scalarSize(t);
  if (sz < 0) throw new Error('unknown gguf value type ' + t);
  await r.skip(sz);
}

/** @returns {Promise<{ok:boolean,error?:string,version?:number,arch?:string,name?:string,contextLength?:number,chatTemplate?:boolean,fileType?:number,quant?:string}>} */
export async function readGgufMeta(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const r = new Reader(fh);
    const magic = await r.read(4);
    if (magic.toString('utf8') !== 'GGUF') return { ok: false, error: 'not GGUF' };
    const version = await r.u32();
    const tensorCount = await r.u64();
    const kvCount = await r.u64();
    const out = { ok: true, version, tensorCount, kvCount };
    for (let i = 0; i < kvCount; i++) {
      if (i > 20000) break;
      const key = await r.str();
      const type = await r.u32();
      if (key === 'general.architecture') { out.arch = type === 8 ? await r.str() : (await skipValue(r, type), undefined); continue; }
      if (key === 'general.name') { out.name = type === 8 ? await r.str() : (await skipValue(r, type), undefined); continue; }
      if (key === 'general.file_type') { out.fileType = type === 4 ? await r.u32() : (await skipValue(r, type), undefined); continue; }
      if (key === 'tokenizer.chat_template') { out.chatTemplate = type === 8 && (await r.str()).length > 0; continue; }
      if (key.endsWith('.context_length')) { out.contextLength = type === 4 ? await r.u32() : (await skipValue(r, type), undefined); continue; }
      if (key === 'general.quantization_version') { await skipValue(r, type); continue; }
      await skipValue(r, type);
    }
    return out;
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    await fh.close().catch(() => {});
  }
}
