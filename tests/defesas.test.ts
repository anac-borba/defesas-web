import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { dentroDe } from '../src/anexos.ts';
import { criarApp } from '../src/app.ts';
import { Banco } from '../src/banco.ts';
import { codigoDe, novoSegredo, passoDoCodigo } from '../src/codigo.ts';
import { html } from '../src/html.ts';
import { interno, Recusado, titulo } from '../src/rede.ts';
import { confere, guardar } from '../src/senha.ts';
import { Tentativas } from '../src/tentativas.ts';

const pasta = mkdtempSync(path.join(tmpdir(), 'defesas-'));
mkdirSync(path.join(pasta, 'anexos/sub'), { recursive: true });
mkdirSync(path.join(pasta, 'anexos-privados'));
writeFileSync(path.join(pasta, 'anexos/ola.txt'), 'público');
writeFileSync(path.join(pasta, 'segredo.txt'), 'segredo');
writeFileSync(path.join(pasta, 'anexos-privados/x.txt'), 'segredo');
symlinkSync(path.join(pasta, 'segredo.txt'), path.join(pasta, 'anexos/atalho.txt'));

const banco = new Banco();
const srv = criarApp({ banco, anexos: path.join(pasta, 'anexos') });
let base = '';
before(async () => { srv.listen(0, '127.0.0.1'); await once(srv, 'listening'); base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`; });
after(() => { srv.closeAllConnections(); srv.close(); });

interface Resposta { codigo: number; texto: string; cabecalhos: http.IncomingHttpHeaders; sessao: string }
/** Pelo módulo http, e não pelo fetch, para poder mandar caminhos e cabeçalhos que um navegador arrumaria. */
function pedir(metodo: string, caminho: string, o: { sessao?: string; corpo?: Record<string, string>; cabecalhos?: Record<string, string | undefined> } = {}): Promise<Resposta> {
  const cabecalhos: Record<string, string | undefined> = { cookie: o.sessao, ...(metodo === 'POST' ? { origin: base, 'content-type': 'application/x-www-form-urlencoded' } : {}), ...o.cabecalhos };
  for (const k of Object.keys(cabecalhos)) if (cabecalhos[k] === undefined) delete cabecalhos[k];
  return new Promise((ok, erro) => http.request(base, { method: metodo, path: caminho, headers: cabecalhos as Record<string, string> }, (r) => {
    let texto = '';
    r.setEncoding('utf8').on('data', (c) => { texto += c; }).on('end', () => ok({ codigo: r.statusCode!, texto, cabecalhos: r.headers, sessao: r.headers['set-cookie']?.[0]?.split(';')[0] ?? '' }));
  }).on('error', erro).end(o.corpo && new URLSearchParams(o.corpo).toString()));
}
const SENHA = 'uma senha comprida';
const conta = async (nome: string) => { const r = await pedir('POST', '/contas', { corpo: { nome, senha: SENHA } }); assert.equal(r.codigo, 303, r.texto); return r.sessao; };

describe('1. texto de pessoas nunca vira código na página', () => {
  const HOSTIL = `<script>alert(1)</script><img src=x onerror="alert(1)">' " &`;
  test('recado, nota, perfil, aviso e nome aparecem como texto', async () => {
    const s = await conta('Xavier');
    await pedir('POST', '/recados', { sessao: s, corpo: { texto: HOSTIL } });
    await pedir('POST', '/perfil', { sessao: s, corpo: { bio: HOSTIL } });
    const nota = await pedir('POST', '/notas', { sessao: s, corpo: { texto: HOSTIL } });
    for (const c of ['/?aviso=' + encodeURIComponent(HOSTIL), nota.cabecalhos.location!]) {
      const { texto } = await pedir('GET', c, { sessao: s });
      assert.ok(!/<script|<img/.test(texto), 'nenhuma etiqueta nova na página');
      assert.ok(texto.includes('&lt;script&gt;'));
      assert.ok(!/value="[^"]*<|value="[^"]*" [a-z]+=/.test(texto), 'nem saída do atributo');
    }
  });
  test('escapar é o padrão, inclusive dentro de listas', () => { assert.equal(html`<b title="${'"x'}">${['<i>', html`<u>`]}</b>`.texto, '<b title="&quot;x">&lt;i&gt;<u></b>'); });
  test('se algo escapar, a política do navegador ainda não roda scripts', async () => {
    const csp = String((await pedir('GET', '/')).cabecalhos['content-security-policy']);
    assert.match(csp, /default-src 'none'/);
    assert.ok(!/script-src|unsafe-inline/.test(csp));
    assert.match(csp, /frame-ancestors 'none'/);
  });
});

describe('2. busca é dado, não comando do banco', () => {
  test('aspas e comandos são procurados como texto', async () => {
    const s = await conta('Quitéria');
    await pedir('POST', '/recados', { sessao: s, corpo: { texto: "d'água 100%" } });
    const busca = async (q: string) => [...(await pedir('GET', '/?q=' + encodeURIComponent(q), { sessao: s })).texto.matchAll(/<li><b>/g)].length;
    assert.equal(await busca("d'água"), 1);
    assert.equal(await busca("' OR '1'='1"), 0);
    assert.equal(await busca('0%'), 1);
    assert.equal(await busca('_____________________'), 0, '_ e % não são curingas');
  });
});

describe('3. cada pessoa só abre as próprias notas', () => {
  test('a nota de outra pessoa responde igual a uma que não existe', async () => {
    const ana = await conta('Ana'), bia = await conta('Bia');
    const { location } = (await pedir('POST', '/notas', { sessao: ana, corpo: { texto: 'só da Ana' } })).cabecalhos;
    assert.equal((await pedir('GET', location!, { sessao: ana })).codigo, 200);
    const dela = await pedir('GET', location!, { sessao: bia }), nada = await pedir('GET', '/notas/999999', { sessao: bia });
    assert.deepEqual([dela.codigo, dela.texto], [404, nada.texto]);
    assert.equal((await pedir('GET', location!)).codigo, 401);
  });
});

describe('4. outro site não age em nome da pessoa', () => {
  test('pedido de outra origem, ou sem dizer de onde veio, é recusado', async () => {
    const s = await conta('Caio');
    for (const origin of ['https://outro.exemplo', 'null', undefined, base + '.outro.exemplo']) {
      assert.equal((await pedir('POST', '/recados', { sessao: s, corpo: { texto: 'forjado' }, cabecalhos: { origin } })).codigo, 403, String(origin));
    }
    assert.ok(!(await pedir('GET', '/', { sessao: s })).texto.includes('forjado'));
  });
  test('um GET nunca muda nada', async () => { assert.equal((await pedir('GET', '/recados?texto=x', { sessao: await conta('Davi') })).codigo, 404); });
});

describe('5. a sessão não pode ser lida, copiada do banco nem reaproveitada', () => {
  test('cookie fora do alcance de scripts e, com HTTPS, preso a este endereço', async () => {
    const r = await pedir('POST', '/contas', { corpo: { nome: 'Eva', senha: SENHA } });
    assert.match(r.cabecalhos['set-cookie']![0]!, /; HttpOnly; SameSite=Lax/);
    const seguro = criarApp({ banco: new Banco(), anexos: pasta, https: true }).listen(0, '127.0.0.1');
    await once(seguro, 'listening');
    const u = `http://127.0.0.1:${(seguro.address() as AddressInfo).port}`;
    const c = (await fetch(u + '/contas', { method: 'POST', redirect: 'manual', headers: { origin: u }, body: new URLSearchParams({ nome: 'Eva', senha: SENHA }) })).headers.get('set-cookie')!;
    assert.match(c, /^__Host-sessao=.*; Secure$/);
    seguro.close();
  });
  test('o que está no banco não serve como cookie', async () => {
    await conta('Fábio');
    for (const { marca } of banco.db.prepare('SELECT marca FROM sessoes').all() as { marca: string }[]) assert.equal(banco.daSessao(marca), null);
  });
  test('sair vale no servidor, e entrar de novo troca a sessão', async () => {
    const s = await conta('Gil');
    const nova = (await pedir('POST', '/entrar', { sessao: s, corpo: { nome: 'Gil', senha: SENHA } })).sessao;
    assert.notEqual(nova, s);
    assert.equal((await pedir('GET', '/notas/1', { sessao: s })).codigo, 401, 'a sessão antiga morreu');
    await pedir('POST', '/sair', { sessao: nova });
    assert.equal((await pedir('GET', '/notas/1', { sessao: nova })).codigo, 401);
  });
  test('sessão vence', () => {
    let t = 1e12; const b = new Banco(':memory:', () => t), token = b.abrirSessao(b.criarPessoa('x', 'y')!);
    assert.ok(b.daSessao(token));
    t += 8 * 86400_000;
    assert.equal(b.daSessao(token), null);
  });
});

describe('6. adivinhar senha é lento e não revela quem tem conta', () => {
  test('cinco erros bloqueiam o nome, até com a senha certa', async () => {
    await conta('Hugo');
    for (let i = 0; i < 5; i++) assert.equal((await pedir('POST', '/entrar', { corpo: { nome: i % 2 ? 'hugo' : 'HUGO', senha: 'errada' } })).codigo, 401);
    assert.equal((await pedir('POST', '/entrar', { corpo: { nome: 'Hugo', senha: SENHA } })).codigo, 429);
  });
  test('nome que não existe recebe a mesma resposta e leva o mesmo trabalho', async () => {
    await conta('Iara');
    const a = await pedir('POST', '/entrar', { corpo: { nome: 'Iara', senha: 'errada' } }), b = await pedir('POST', '/entrar', { corpo: { nome: 'Ninguém', senha: 'errada' } });
    assert.deepEqual([a.codigo, a.texto], [b.codigo, b.texto]);
    const guardada = await guardar('x'), medir = async (g?: string) => { const t = performance.now(); for (let i = 0; i < 4; i++) await confere('y', g); return performance.now() - t; };
    await medir(guardada); await medir();
    const [com, sem] = [await medir(guardada), await medir()];
    assert.ok(sem > com * 0.4, `${sem.toFixed(0)} ms sem conta, ${com.toFixed(0)} ms com conta`);
  });
  test('a senha guardada muda de pessoa para pessoa e não contém a original', async () => {
    const [a, b] = [await guardar(SENHA), await guardar(SENHA)];
    assert.notEqual(a, b);
    assert.ok(!a.includes(SENHA) && await confere(SENHA, a) && !await confere('outra', a));
  });
  test('o bloqueio termina, e a lista de erros não cresce sem limite', () => {
    let t = 0; const x = new Tentativas(2, () => t);
    x.errou('a'); x.errou('a');
    assert.equal(x.espera('a'), 900);
    t += 900_001;
    assert.equal(x.espera('a'), 0);
    for (let i = 0; i < 12_000; i++) x.errou('k' + i);
    assert.ok((x as unknown as { erros: Map<string, unknown> }).erros.size <= 10_000);
  });
});

describe('7. o servidor não é usado para alcançar a rede interna', () => {
  const pagina = async () => '<title>Olá</title>';
  test('endereços internos são reconhecidos em todas as escritas', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', '::ffff:127.0.0.1', '::ffff:a00:1', '64:ff9b::a00:1', 'fe80::1', 'fd00::1', '2002:7f00:1::', 'nada']) assert.ok(interno(ip), ip);
    for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert.ok(!interno(ip), ip);
  });
  test('recusa o endereço direto, outras formas de escrever e outros protocolos', async () => {
    for (const u of ['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://exemplo.com:8080/', 'http://a:b@exemplo.com/', 'file:///etc/passwd', 'x']) {
      await assert.rejects(titulo(u, async () => ['93.184.215.14'], pagina), Recusado, u);
    }
  });
  test('confere todos os endereços do nome e conecta no que foi conferido', async () => {
    await assert.rejects(titulo('http://site.exemplo/', async () => ['93.184.215.14', '10.0.0.1'], pagina), /não é público/);
    let vezes = 0, usado = '';
    const muda = async () => (vezes++ ? ['127.0.0.1'] : ['93.184.215.14']);
    assert.equal(await titulo('http://site.exemplo/', muda, async (_u, ip) => { usado = ip; return pagina(); }), 'Olá');
    assert.deepEqual([vezes, usado], [1, '93.184.215.14']);
  });
});

describe('8. um anexo não leva a outros arquivos', () => {
  test('pela página', async () => {
    const s = await conta('João');
    const r = await pedir('GET', '/anexos/ola.txt', { sessao: s });
    assert.deepEqual([r.codigo, r.texto, r.cabecalhos['content-disposition']], [200, 'público', "attachment; filename*=UTF-8''ola.txt"]);
    for (const c of ['../segredo.txt', '..%2Fsegredo.txt', 'sub%2F..%2F..%2Fsegredo.txt', '%2Fetc%2Fhostname', 'atalho.txt', '..%2Fanexos-privados%2Fx.txt', 'ola.txt%00', '%E0%A4%A']) {
      const x = await pedir('GET', '/anexos/' + c, { sessao: s });
      assert.ok([400, 404].includes(x.codigo) && !x.texto.includes('segredo'), `${c}: ${x.codigo}`);
    }
  });
  test('uma pasta vizinha com o começo do nome igual não conta como dentro', async () => { assert.equal(await dentroDe(path.join(pasta, 'anexos'), '../anexos-privados/x.txt'), null); });
});

describe('9. um cupom vale uma vez por pessoa e não passa do total', () => {
  test('vinte pedidos ao mesmo tempo rendem um resgate só', async () => {
    banco.db.prepare('INSERT INTO cupons VALUES (?, ?, ?)').run('DOIS', 50, 2);
    const lia = await conta('Lia'), mel = await conta('Mel'), nair = await conta('Nair');
    const usar = (s: string) => pedir('POST', '/cupom', { sessao: s, corpo: { codigo: 'dois' } });
    assert.equal((await Promise.all(Array.from({ length: 20 }, () => usar(lia)))).filter((r) => r.codigo === 303).length, 1);
    assert.equal((await usar(mel)).codigo, 303);
    assert.equal((await usar(nair)).codigo, 409, 'acabou');
    assert.equal(banco.daSessao(lia.split('=')[1])!.saldo, 50);
    assert.equal(banco.daSessao(nair.split('=')[1])!.saldo, 0);
  });
});

describe('10. a pessoa só muda os campos que são dela', () => {
  test('campos a mais no formulário são ignorados', async () => {
    const s = await conta('Olga');
    assert.equal((await pedir('POST', '/perfil', { sessao: s, corpo: { bio: 'oi', admin: '1', saldo: '9999', nome: 'Ana', id: '1', __proto__x: 'x' } })).codigo, 303);
    const { bio, admin, saldo, nome } = banco.daSessao(s.split('=')[1])!;
    assert.deepEqual({ bio, admin, saldo, nome }, { bio: 'oi', admin: 0, saldo: 0, nome: 'Olga' });
  });
});

const cookies = (r: Resposta) => (r.cabecalhos['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; ');
const entrar = (nome: string, senha: string, sessao?: string) => pedir('POST', '/entrar', { sessao, corpo: { nome, senha } });

describe('11. o bloqueio não vira arma contra a dona da conta', () => {
  test('errar a senha de fora tranca os desconhecidos, e não o navegador dela', async () => {
    const r = await pedir('POST', '/contas', { corpo: { nome: 'Rita', senha: SENHA } }), dela = cookies(r);
    assert.match(dela, /aparelho=/);
    for (let i = 0; i < 5; i++) await entrar('Rita', 'errada');
    assert.equal((await entrar('Rita', SENHA)).codigo, 429, 'de um navegador novo, espera');
    assert.equal((await entrar('Rita', SENHA, dela)).codigo, 303, 'do navegador dela, entra');
  });
  test('o navegador conhecido de uma pessoa não ajuda a tentar a senha de outra', async () => {
    const sara = cookies(await pedir('POST', '/contas', { corpo: { nome: 'Sara', senha: SENHA } }));
    await conta('Tina');
    for (let i = 0; i < 5; i++) await entrar('Tina', 'errada');
    assert.equal((await entrar('Tina', SENHA, sara)).codigo, 429);
  });
  test('quem levar o navegador dela também só tem cinco tentativas', async () => {
    const r = cookies(await pedir('POST', '/contas', { corpo: { nome: 'Uiara', senha: SENHA } }));
    for (let i = 0; i < 5; i++) assert.equal((await entrar('Uiara', 'errada', r)).codigo, 401);
    assert.equal((await entrar('Uiara', SENHA, r)).codigo, 429);
  });
});

describe('12. com o código ligado, a senha sozinha não basta', () => {
  const PASSO = 30_000, agora = () => Math.floor(Date.now() / PASSO);
  const ligar = async (nome: string) => {
    const s = await conta(nome), t = (await pedir('POST', '/codigo/novo', { sessao: s })).texto, segredo = /<b>([A-Z2-7 ]+)<\/b>/.exec(t)![1]!.replaceAll(' ', '');
    assert.equal((await pedir('POST', '/codigo/ligar', { sessao: s, corpo: { codigo: codigoDe(segredo, agora() - 1) } })).codigo, 303);
    return { s, segredo };
  };
  const codigo = (espera: string, c: string) => pedir('POST', '/entrar/codigo', { sessao: espera, corpo: { codigo: c } });
  test('os códigos são os da RFC 6238', () => {
    const s = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    assert.deepEqual([59, 1111111109, 2000000000].map((t) => codigoDe(s, Math.floor(t / 30))), ['287082', '081804', '279037']);
    assert.match(novoSegredo(), /^[A-Z2-7]{32}$/);
    const t = 1e12, p = Math.floor(t / PASSO);
    assert.deepEqual([-2, -1, 0, 1, 2].map((n) => passoDoCodigo(s, codigoDe(s, p + n), t) !== null), [false, true, true, true, false]);
  });
  test('depois da senha ainda não há sessão, e o código certo abre', async () => {
    const { segredo } = await ligar('Vera'), r = await entrar('Vera', SENHA), espera = cookies(r);
    assert.equal(r.codigo, 200);
    assert.ok(!/sessao=/.test(espera));
    assert.equal((await pedir('GET', '/notas/1', { sessao: espera })).codigo, 401);
    assert.equal((await pedir('GET', '/notas/1', { sessao: espera.replace('espera=', 'sessao=') })).codigo, 401, 'a espera não serve de sessão');
    const certo = codigoDe(segredo, agora());
    const dentro = await codigo(espera, certo);
    assert.equal(dentro.codigo, 303);
    assert.equal((await pedir('GET', '/', { sessao: dentro.sessao })).texto.includes('Sair de Vera'), true);
    assert.equal((await codigo(cookies(await entrar('Vera', SENHA)), certo)).codigo, 401, 'o mesmo código não vale de novo');
  });
  test('cinco códigos errados bloqueiam, até com o certo', async () => {
    const { segredo } = await ligar('Wanda'), espera = cookies(await entrar('Wanda', SENHA)), certo = codigoDe(segredo, agora()), errado = certo === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) assert.equal((await codigo(espera, errado)).codigo, 401);
    assert.equal((await codigo(espera, certo)).codigo, 429);
  });
  test('desligar também pede o código, e ligado não dá para trocar a chave', async () => {
    const { s, segredo } = await ligar('Yara');
    assert.equal((await pedir('POST', '/codigo/novo', { sessao: s })).codigo, 409);
    assert.equal((await pedir('POST', '/codigo/desligar', { sessao: s, corpo: { codigo: 'abc' } })).codigo, 400);
    assert.equal((await pedir('POST', '/codigo/desligar', { sessao: s, corpo: { codigo: codigoDe(segredo, agora() + 1) } })).codigo, 303);
    assert.equal((await entrar('Yara', SENHA)).codigo, 303);
  });
});

test('pedidos malformados recebem uma resposta curta, sem detalhes do servidor', async () => {
  const s = await conta('Pedro');
  assert.equal((await pedir('POST', '/recados', { sessao: s, corpo: { texto: 'x'.repeat(20_000) } })).codigo, 413);
  assert.equal((await pedir('POST', '/recados', { sessao: s, cabecalhos: { 'content-type': 'application/json' } })).codigo, 415);
  assert.equal((await pedir('DELETE', '/')).codigo, 405);
  const r = await pedir('GET', '//', {});
  assert.ok(r.codigo < 500 && !/node:|at /.test(r.texto));
});

describe('dados repetidos, vazios ou invisíveis não entram', () => {
  test('o mesmo nome com outra caixa, acento montado ou espaços a mais já está em uso', async () => {
    await conta('Conceição Lima');
    for (const nome of ['CONCEIÇÃO LIMA', 'conceição lima', 'Conceição  Lima', 'Conceição Lima'.normalize('NFD')]) assert.equal((await pedir('POST', '/contas', { corpo: { nome, senha: SENHA } })).codigo, 409, nome);
    assert.equal((await pedir('POST', '/entrar', { corpo: { nome: 'CONCEIÇÃO  lima', senha: SENHA } })).codigo, 303);
  });
  test('nome só de pontos e recado sem nada visível são recusados', async () => {
    assert.equal((await pedir('POST', '/contas', { corpo: { nome: '...', senha: SENHA } })).codigo, 400);
    const s = await conta('Vazia');
    for (const texto of ['', '   ', '\0', '\u200b']) assert.equal((await pedir('POST', '/recados', { sessao: s, corpo: { texto } })).codigo, 400);
  });
  test('clique duplo publica e guarda uma vez só', async () => {
    const s = await conta('Apressada');
    const envios = await Promise.all([1, 2, 3].map(() => pedir('POST', '/notas', { sessao: s, corpo: { texto: 'uma vez só' } })));
    assert.equal(new Set(envios.map((r) => r.cabecalhos.location)).size, 1);
    await Promise.all([1, 2, 3].map(() => pedir('POST', '/recados', { sessao: s, corpo: { texto: 'recado único' } })));
    assert.equal(banco.recados('recado único').length, 1);
  });
});
