import { createReadStream } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { dentroDe } from './anexos.ts';
import { type Banco, chaveDoNome, type Pessoa, VIDA, VIDA_APARELHO, VIDA_ESPERA } from './banco.ts';
import { novoSegredo } from './codigo.ts';
import type { Html } from './html.ts';
import { paginaCodigo, paginaEntrar, paginaErro, paginaLigarCodigo, paginaMural, paginaNota } from './paginas.ts';
import { Recusado, titulo } from './rede.ts';
import { confere, guardar } from './senha.ts';
import { Tentativas } from './tentativas.ts';

export interface Opcoes { banco: Banco; anexos: string; https?: boolean; titulo?: typeof titulo }
class Falha extends Error { constructor(readonly codigo: number, mensagem: string) { super(mensagem); } }

const CABECALHOS = {
  'Content-Security-Policy': "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-store', 'Cross-Origin-Opener-Policy': 'same-origin',
};

async function formulario(req: IncomingMessage): Promise<Record<string, string>> {
  if (!/^application\/x-www-form-urlencoded\b/.test(req.headers['content-type'] ?? '')) throw new Falha(415, 'formato não aceito');
  const partes: Buffer[] = [];
  let total = 0;
  for await (const p of req as AsyncIterable<Buffer>) { if ((total += p.length) > 16 * 1024) throw new Falha(413, 'texto grande demais'); partes.push(p); }
  return Object.assign(Object.create(null), Object.fromEntries(new URLSearchParams(Buffer.concat(partes).toString('utf8'))));
}

/** O navegador diz de onde veio o pedido, e outra página não consegue mentir sobre isso. Sem essa informação, não passa. */
function mesmaOrigem(req: IncomingMessage): boolean {
  const { origin, host } = req.headers;
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

const biscoito = (req: IncomingMessage, nome: string) => req.headers.cookie?.split(';').map((c) => c.trim()).find((c) => c.startsWith(nome + '='))?.slice(nome.length + 1);

export function criarApp({ banco, anexos, https = false, titulo: ler = titulo }: Opcoes) {
  const porNome = new Tentativas(5), porAparelho = new Tentativas(5), porCodigo = new Tentativas(5), porEndereco = new Tentativas(30);
  /** Com HTTPS, o prefixo __Host- impede que outro subdomínio troque a sessão. */
  const prefixo = https ? '__Host-' : '', NOME = prefixo + 'sessao', APARELHO = prefixo + 'aparelho', ESPERA = prefixo + 'espera';
  const cookie = (token: string, vida: number, nome = NOME) => `${nome}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${vida}${https ? '; Secure' : ''}`;

  const mandar = (res: ServerResponse, codigo: number, pagina: Html, extra: Record<string, string | string[]> = {}) => { res.writeHead(codigo, { 'Content-Type': 'text/html; charset=utf-8', ...CABECALHOS, ...extra }); res.end(pagina.texto); };
  const ir = (res: ServerResponse, para: string, extra: Record<string, string | string[]> = {}) => { res.writeHead(303, { ...CABECALHOS, Location: para, ...extra }); res.end(); };

  function abrir(req: IncomingMessage, res: ServerResponse, pessoa: number) {
    const antiga = biscoito(req, NOME);
    if (antiga) banco.fecharSessao(antiga);
    const novos = [cookie(banco.abrirSessao(pessoa), VIDA)];
    if (!banco.aparelhoConhecido(biscoito(req, APARELHO), pessoa)) novos.push(cookie(banco.lembrarAparelho(pessoa), VIDA_APARELHO, APARELHO));
    ir(res, '/', { 'Set-Cookie': novos });
  }

  /** Quem já entrou por este navegador tem a própria conta de erros. Errar a senha de fora tranca os desconhecidos, e não a dona. */
  async function entrar(req: IncomingMessage, res: ServerResponse) {
    const f = await formulario(req), nome = (f.nome ?? '').trim().slice(0, 40), ip = req.socket.remoteAddress ?? '', chave = chaveDoNome(nome);
    const p = banco.porNome(nome), conhecido = banco.aparelhoConhecido(biscoito(req, APARELHO), p?.id);
    const [erros, quem] = conhecido ? [porAparelho, conhecido] : [porNome, chave];
    const espera = Math.max(erros.espera(quem), porEndereco.espera(ip));
    if (espera) throw new Falha(429, `muitas tentativas; espere ${Math.ceil(espera / 60)} min`);
    if (!(await confere((f.senha ?? '').slice(0, 200), p?.senha))) {
      erros.errou(quem); porEndereco.errou(ip);
      return mandar(res, 401, paginaEntrar('Nome ou senha incorretos.'));
    }
    erros.acertou(quem);
    if (banco.codigoLigado(p!.id)) return mandar(res, 200, paginaCodigo(), { 'Set-Cookie': cookie(banco.esperarCodigo(p!.id), VIDA_ESPERA, ESPERA) });
    abrir(req, res, p!.id);
  }

  async function entrarComCodigo(req: IncomingMessage, res: ServerResponse) {
    const token = biscoito(req, ESPERA), pessoa = banco.esperando(token);
    if (pessoa === null) return mandar(res, 401, paginaEntrar('O tempo para o código acabou. Entre de novo.'));
    const espera = porCodigo.espera(String(pessoa));
    if (espera) throw new Falha(429, `muitos códigos errados; espere ${Math.ceil(espera / 60)} min`);
    if (!banco.usarCodigo(pessoa, ((await formulario(req)).codigo ?? '').trim())) {
      porCodigo.errou(String(pessoa));
      return mandar(res, 401, paginaCodigo('Esse código não vale ou já foi usado.'));
    }
    porCodigo.acertou(String(pessoa));
    banco.fecharEspera(token!);
    abrir(req, res, pessoa);
  }

  async function criarConta(req: IncomingMessage, res: ServerResponse) {
    const f = await formulario(req), nome = (f.nome ?? '').normalize('NFC').replace(/\s+/g, ' ').trim(), senha = f.senha ?? '';
    if (!/^[\p{L}\p{N} ._-]{2,40}$/u.test(nome) || !/[\p{L}\p{N}]/u.test(nome) || senha.length < 10 || senha.length > 200) return mandar(res, 400, paginaEntrar('Use um nome de 2 a 40 letras e uma senha de pelo menos 10.'));
    const id = banco.criarPessoa(nome, await guardar(senha));
    if (id === null) return mandar(res, 409, paginaEntrar('Esse nome já está em uso.'));
    abrir(req, res, id);
  }

  async function comPessoa(req: IncomingMessage, res: ServerResponse, url: URL, eu: Pessoa) {
    const rota = `${req.method} ${url.pathname}`;
    if (rota === 'GET /') return mandar(res, 200, paginaMural(eu, banco.notas(eu.id), banco.recados(url.searchParams.get('q') ?? ''), url.searchParams.get('aviso') ?? '', banco.codigoLigado(eu.id)));
    if (rota === 'POST /sair') { banco.fecharSessao(biscoito(req, NOME)!); return ir(res, '/', { 'Set-Cookie': cookie('', 0) }); }
    if (rota === 'POST /recados' || rota === 'POST /notas') {
      const texto = ((await formulario(req)).texto ?? '').trim().slice(0, 1000);
      if (!/[\p{L}\p{N}\p{P}\p{S}]/u.test(texto)) throw new Falha(400, 'escreva alguma coisa');
      if (rota === 'POST /recados') { banco.criarRecado(eu.id, texto); return ir(res, '/'); }
      return ir(res, `/notas/${banco.criarNota(eu.id, texto)}`);
    }
    if (rota === 'POST /codigo/novo') {
      const segredo = novoSegredo();
      if (!banco.prepararCodigo(eu.id, segredo)) throw new Falha(409, 'o código já está ligado');
      return mandar(res, 200, paginaLigarCodigo(eu.nome, segredo));
    }
    if (rota === 'POST /codigo/ligar' || rota === 'POST /codigo/desligar') {
      const ligar = rota.endsWith('/ligar');
      if (porCodigo.espera(String(eu.id))) throw new Falha(429, 'muitos códigos errados; espere um pouco');
      if (!banco.usarCodigo(eu.id, ((await formulario(req)).codigo ?? '').trim(), ligar)) { porCodigo.errou(String(eu.id)); throw new Falha(400, 'esse código não vale ou já foi usado'); }
      if (!ligar) banco.desligarCodigo(eu.id);
      return ir(res, `/?aviso=${encodeURIComponent(ligar ? 'Código ligado. Ele será pedido na próxima vez que você entrar.' : 'Código desligado.')}`);
    }
    if (rota === 'POST /perfil') { banco.editarPerfil(eu.id, await formulario(req)); return ir(res, '/'); }
    if (rota === 'POST /cupom') {
      const v = banco.resgatar(((await formulario(req)).codigo ?? '').trim().toUpperCase(), eu.id);
      if (v === null) throw new Falha(409, 'esse cupom não vale ou já foi usado');
      return ir(res, `/?aviso=${encodeURIComponent(`Cupom de ${v} pontos usado.`)}`);
    }
    if (rota === 'POST /previa') return ir(res, `/?aviso=${encodeURIComponent('Título: ' + await ler((await formulario(req)).url ?? ''))}`);
    const n = /^GET \/notas\/(\d{1,15})$/.exec(rota);
    if (n) { const nota = banco.nota(Number(n[1]), eu.id); if (nota) return mandar(res, 200, paginaNota(nota.texto)); }
    if (rota.startsWith('GET /anexos/')) {
      const alvo = await dentroDe(anexos, decodeURIComponent(url.pathname.slice('/anexos/'.length)));
      if (alvo) {
        res.writeHead(200, { ...CABECALHOS, 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(alvo))}` });
        return void createReadStream(alvo).on('error', () => res.destroy()).pipe(res);
      }
    }
    throw new Falha(404, 'não achei essa página');
  }

  return createServer(async (req, res) => {
    try {
      if (!URL.canParse(req.url ?? '', 'http://app')) throw new Falha(400, 'endereço inválido');
      const url = new URL(req.url!, 'http://app');
      if (req.method === 'GET' && url.pathname === '/estilo.css') { res.writeHead(200, { ...CABECALHOS, 'Content-Type': 'text/css; charset=utf-8' }); return void createReadStream(new URL('./estilo.css', import.meta.url)).pipe(res); }
      if (req.method !== 'GET' && req.method !== 'POST') throw new Falha(405, 'método não aceito');
      if (req.method === 'POST' && !mesmaOrigem(req)) throw new Falha(403, 'este pedido veio de outro site');
      if (req.method === 'POST' && url.pathname === '/entrar') return await entrar(req, res);
      if (req.method === 'POST' && url.pathname === '/entrar/codigo') return await entrarComCodigo(req, res);
      if (req.method === 'POST' && url.pathname === '/contas') return await criarConta(req, res);
      const eu = banco.daSessao(biscoito(req, NOME));
      if (!eu) return mandar(res, url.pathname === '/' ? 200 : 401, paginaEntrar());
      await comPessoa(req, res, url, eu);
    } catch (e) {
      if (res.headersSent) return void res.destroy();
      const codigo = e instanceof Falha ? e.codigo : e instanceof Recusado || e instanceof URIError ? 400 : 500;
      if (codigo === 500) console.error(e);
      mandar(res, codigo, paginaErro(codigo === 500 ? 'algo deu errado aqui' : e instanceof URIError ? 'endereço inválido' : (e as Error).message));
    }
  });
}
