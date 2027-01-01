import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { passoDoCodigo } from './codigo.ts';

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS pessoas (id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE COLLATE NOCASE, senha TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', admin INTEGER NOT NULL DEFAULT 0, saldo INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessoes (marca TEXT PRIMARY KEY, pessoa INTEGER NOT NULL, ate INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS espera_codigo (marca TEXT PRIMARY KEY, pessoa INTEGER NOT NULL, ate INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS aparelhos (marca TEXT PRIMARY KEY, pessoa INTEGER NOT NULL, ate INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS codigos (pessoa INTEGER PRIMARY KEY, segredo TEXT NOT NULL, ligado INTEGER NOT NULL DEFAULT 0, usado INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS notas (id INTEGER PRIMARY KEY, pessoa INTEGER NOT NULL, texto TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS recados (id INTEGER PRIMARY KEY, pessoa INTEGER NOT NULL, texto TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cupons (codigo TEXT PRIMARY KEY, valor INTEGER NOT NULL, usos INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS resgates (codigo TEXT NOT NULL, pessoa INTEGER NOT NULL, PRIMARY KEY (codigo, pessoa));
`;
export interface Pessoa { id: number; nome: string; bio: string; admin: number; saldo: number }
export const VIDA = 7 * 24 * 3600, VIDA_APARELHO = 180 * 24 * 3600, VIDA_ESPERA = 5 * 60;
type Guardado = 'sessoes' | 'espera_codigo' | 'aparelhos';
const marcaDe = (token: string) => createHash('sha256').update(token).digest('hex');
/** Só estes campos a própria pessoa pode mudar. Um campo novo na tabela não entra aqui sozinho. */
const EDITAVEIS = ['bio'] as const;

/** "JOSÉ", "josé" e "José" com espaços a mais são o mesmo nome. O NOCASE do SQLite só entende letras sem acento. */
export const chaveDoNome = (nome: string) => nome.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

export class Banco {
  readonly db: DatabaseSync;
  constructor(caminho = ':memory:', private agora = () => Date.now()) { this.db = new DatabaseSync(caminho); this.db.exec('PRAGMA journal_mode=WAL;' + ESQUEMA); this.db.function('chave_do_nome', { deterministic: true }, (n) => chaveDoNome(String(n))); }

  criarPessoa(nome: string, senha: string): number | null {
    if (this.porNome(nome)) return null;
    try { return Number(this.db.prepare('INSERT INTO pessoas (nome, senha) VALUES (?, ?)').run(nome, senha).lastInsertRowid); } catch (e) {
      if (String((e as Error).message).includes('UNIQUE')) return null;
      throw e;
    }
  }
  porNome(nome: string) { return this.db.prepare('SELECT id, senha FROM pessoas WHERE chave_do_nome(nome) = ? ORDER BY nome = ? DESC LIMIT 1').get(chaveDoNome(nome), nome) as { id: number; senha: string } | undefined; }

  /** O token vai para o navegador e só a marca dele fica no banco: quem copiar o banco não entra na conta de ninguém. */
  private sortear(onde: Guardado, pessoa: number, vida: number): string {
    const token = randomBytes(32).toString('base64url');
    this.db.prepare(`DELETE FROM ${onde} WHERE ate < ?`).run(this.agora());
    this.db.prepare(`INSERT INTO ${onde} (marca, pessoa, ate) VALUES (?, ?, ?)`).run(marcaDe(token), pessoa, this.agora() + vida * 1000);
    return token;
  }
  abrirSessao(pessoa: number): string { return this.sortear('sessoes', pessoa, VIDA); }

  /** Prova que alguém já entrou nesta conta por este navegador. Sozinha, não deixa entrar. */
  lembrarAparelho(pessoa: number): string { return this.sortear('aparelhos', pessoa, VIDA_APARELHO); }
  aparelhoConhecido(token: string | undefined, pessoa: number | undefined): string | null {
    if (!token || pessoa === undefined) return null;
    return this.db.prepare('SELECT 1 FROM aparelhos WHERE marca = ? AND pessoa = ? AND ate > ?').get(marcaDe(token), pessoa, this.agora()) ? marcaDe(token) : null;
  }

  /** Quem acertou a senha e ainda deve o código fica em outra tabela. Nenhuma página olha para ela como sessão. */
  esperarCodigo(pessoa: number): string { return this.sortear('espera_codigo', pessoa, VIDA_ESPERA); }
  esperando(token: string | undefined): number | null {
    if (!token) return null;
    return (this.db.prepare('SELECT pessoa FROM espera_codigo WHERE marca = ? AND ate > ?').get(marcaDe(token), this.agora()) as { pessoa: number } | undefined)?.pessoa ?? null;
  }
  fecharEspera(token: string): void { this.db.prepare('DELETE FROM espera_codigo WHERE marca = ?').run(marcaDe(token)); }

  codigoLigado(pessoa: number): boolean { return !!this.db.prepare('SELECT 1 FROM codigos WHERE pessoa = ? AND ligado = 1').get(pessoa); }
  prepararCodigo(pessoa: number, segredo: string): boolean {
    return this.db.prepare('INSERT INTO codigos (pessoa, segredo) VALUES (?, ?) ON CONFLICT (pessoa) DO UPDATE SET segredo = excluded.segredo, usado = 0 WHERE ligado = 0').run(pessoa, segredo).changes === 1;
  }
  /** Conferir e gastar o código são o mesmo passo: quem viu o código por cima do ombro não consegue usá-lo de novo. */
  usarCodigo(pessoa: number, dado: string, ligar = false): boolean {
    const c = this.db.prepare('SELECT segredo FROM codigos WHERE pessoa = ? AND ligado = ?').get(pessoa, ligar ? 0 : 1) as { segredo: string } | undefined;
    const passo = c && passoDoCodigo(c.segredo, dado, this.agora());
    return !!passo && this.db.prepare('UPDATE codigos SET usado = ?, ligado = 1 WHERE pessoa = ? AND usado < ?').run(passo, pessoa, passo).changes === 1;
  }
  desligarCodigo(pessoa: number): void { this.db.prepare('DELETE FROM codigos WHERE pessoa = ?').run(pessoa); }
  daSessao(token: string | undefined): Pessoa | null {
    if (!token) return null;
    return (this.db.prepare('SELECT p.id, p.nome, p.bio, p.admin, p.saldo FROM sessoes s JOIN pessoas p ON p.id = s.pessoa WHERE s.marca = ? AND s.ate > ?').get(marcaDe(token), this.agora()) as Pessoa | undefined) ?? null;
  }
  fecharSessao(token: string): void { this.db.prepare('DELETE FROM sessoes WHERE marca = ?').run(marcaDe(token)); }

  /** Clique duplo ou página reenviada: se a última nota da pessoa já é esta, não cria outra. */
  criarNota(pessoa: number, texto: string): number {
    const ultima = this.db.prepare('SELECT id, texto FROM notas WHERE pessoa = ? ORDER BY id DESC LIMIT 1').get(pessoa) as { id: number; texto: string } | undefined;
    if (ultima?.texto === texto) return ultima.id;
    return Number(this.db.prepare('INSERT INTO notas (pessoa, texto) VALUES (?, ?)').run(pessoa, texto).lastInsertRowid);
  }
  /** O dono faz parte da consulta, então esquecer de conferir depois não abre a nota de outra pessoa. */
  nota(id: number, pessoa: number) { return this.db.prepare('SELECT id, texto FROM notas WHERE id = ? AND pessoa = ?').get(id, pessoa) as { id: number; texto: string } | undefined; }
  notas(pessoa: number) { return this.db.prepare('SELECT id, texto FROM notas WHERE pessoa = ? ORDER BY id DESC LIMIT 50').all(pessoa) as { id: number; texto: string }[]; }

  criarRecado(pessoa: number, texto: string): void {
    const ultimo = this.db.prepare('SELECT pessoa, texto FROM recados ORDER BY id DESC LIMIT 1').get() as { pessoa: number; texto: string } | undefined;
    if (ultimo?.pessoa === pessoa && ultimo.texto === texto) return;
    this.db.prepare('INSERT INTO recados (pessoa, texto) VALUES (?, ?)').run(pessoa, texto);
  }
  recados(busca = '') {
    return this.db.prepare("SELECT r.id, r.texto, p.nome FROM recados r JOIN pessoas p ON p.id = r.pessoa WHERE r.texto LIKE ? ESCAPE '\\' ORDER BY r.id DESC LIMIT 50")
      .all(`%${busca.replace(/[\\%_]/g, '\\$&')}%`) as { id: number; texto: string; nome: string }[];
  }

  editarPerfil(pessoa: number, campos: Record<string, string>): void {
    for (const c of EDITAVEIS) if (campos[c] !== undefined) this.db.prepare(`UPDATE pessoas SET ${c} = ? WHERE id = ?`).run(campos[c].slice(0, 200), pessoa);
  }

  /** Conferir e gastar são a mesma instrução. Dois pedidos ao mesmo tempo não conseguem usar o mesmo resgate. */
  resgatar(codigo: string, pessoa: number): number | null {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const novo = this.db.prepare('INSERT OR IGNORE INTO resgates (codigo, pessoa) VALUES (?, ?)').run(codigo, pessoa).changes;
      const c = novo && this.db.prepare('UPDATE cupons SET usos = usos - 1 WHERE codigo = ? AND usos > 0 RETURNING valor').get(codigo) as { valor: number } | undefined;
      if (!c) { this.db.exec('ROLLBACK'); return null; }
      this.db.prepare('UPDATE pessoas SET saldo = saldo + ? WHERE id = ?').run(c.valor, pessoa);
      this.db.exec('COMMIT');
      return c.valor;
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
}
