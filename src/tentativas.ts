const JANELA = 15 * 60_000;

/** Conta erros por chave (nome e endereço) e bloqueia por 15 minutos. Guarda pouco, para não virar um jeito de encher a memória. */
export class Tentativas {
  private erros = new Map<string, { n: number; ate: number }>();
  constructor(private maximo: number, private agora = () => Date.now()) {}

  espera(chave: string): number {
    const e = this.erros.get(chave);
    return e && e.n >= this.maximo && e.ate > this.agora() ? Math.ceil((e.ate - this.agora()) / 1000) : 0;
  }
  errou(chave: string): void {
    const e = this.erros.get(chave), vale = e && e.ate > this.agora();
    this.erros.delete(chave);
    this.erros.set(chave, { n: (vale ? e.n : 0) + 1, ate: this.agora() + JANELA });
    if (this.erros.size > 10_000) this.erros.delete(this.erros.keys().next().value!);
  }
  acertou(chave: string): void { this.erros.delete(chave); }
}
