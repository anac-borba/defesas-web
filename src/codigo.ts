import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const LETRAS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', PASSO = 30_000;

export function novoSegredo(): string {
  let bits = '';
  for (const b of randomBytes(20)) bits += b.toString(2).padStart(8, '0');
  return bits.match(/.{5}/g)!.map((x) => LETRAS[parseInt(x, 2)]).join('');
}

/** O código de seis números dos aplicativos autenticadores, pela RFC 6238. */
export function codigoDe(segredo: string, passo: number): string {
  const bits = [...segredo].map((c) => LETRAS.indexOf(c).toString(2).padStart(5, '0')).join('');
  const chave = Buffer.from(bits.match(/.{8}/g)!.map((x) => parseInt(x, 2))), conta = Buffer.alloc(8);
  conta.writeBigUInt64BE(BigInt(passo));
  const h = createHmac('sha1', chave).update(conta).digest(), i = h[19]! & 15;
  return String((h.readUInt32BE(i) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Aceita o código de agora, o anterior e o próximo, e devolve qual foi, para ele não valer de novo. */
export function passoDoCodigo(segredo: string, dado: string, agora = Date.now()): number | null {
  if (!/^\d{6}$/.test(dado)) return null;
  const atual = Math.floor(agora / PASSO);
  return [atual - 1, atual, atual + 1].filter((p) => timingSafeEqual(Buffer.from(codigoDe(segredo, p)), Buffer.from(dado))).at(-1) ?? null;
}
