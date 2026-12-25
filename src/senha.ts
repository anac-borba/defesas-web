import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const CUSTO = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const derivar = (senha: string, sal: Buffer) => new Promise<Buffer>((ok, erro) => scrypt(senha.normalize('NFC'), sal, 32, CUSTO, (e, k) => (e ? erro(e) : ok(k))));

export async function guardar(senha: string): Promise<string> {
  const sal = randomBytes(16);
  return `${sal.toString('base64url')}.${(await derivar(senha, sal)).toString('base64url')}`;
}

const NINGUEM = guardar(randomBytes(16).toString('hex'));

/** Sem conta, a conta de verdade é feita do mesmo jeito: a demora não pode contar quais nomes existem. */
export async function confere(senha: string, guardada: string | undefined): Promise<boolean> {
  const [sal, chave] = (guardada ?? await NINGUEM).split('.');
  const certa = Buffer.from(chave!, 'base64url'), dada = await derivar(senha, Buffer.from(sal!, 'base64url'));
  return timingSafeEqual(certa, dada) && guardada !== undefined;
}
