const TROCAS: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export class Html { constructor(readonly texto: string) {} }

const valor = (v: unknown): string => {
  if (v instanceof Html) return v.texto;
  if (Array.isArray(v)) return v.map(valor).join('');
  return String(v ?? '').replace(/[&<>"']/g, (c) => TROCAS[c]!);
};

/** Tudo o que entra numa página passa por aqui. Escapar é o padrão; só o que já é Html entra como está. */
export const html = (partes: TemplateStringsArray, ...valores: unknown[]): Html =>
  new Html(partes.reduce((s, p, i) => s + p + (i < valores.length ? valor(valores[i]) : ''), ''));
