import { realpath } from 'node:fs/promises';
import path from 'node:path';

/** Devolve o caminho só se o arquivo estiver mesmo dentro da pasta, depois de resolver `..` e atalhos. */
export async function dentroDe(pasta: string, nome: string): Promise<string | null> {
  if (!nome || nome.includes('\0')) return null;
  const raiz = await realpath(pasta);
  const alvo = await realpath(path.resolve(raiz, nome)).catch(() => null);
  return alvo?.startsWith(raiz + path.sep) ? alvo : null;
}
