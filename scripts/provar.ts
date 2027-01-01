import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Um teste de segurança que nunca falhou não prova nada. Este script tira uma proteção por vez,
 * numa cópia temporária do código, e exige que os testes percebam.
 */
const RETIRADAS: { defesa: string; arquivo: string; de: string; para: string }[] = [
  { defesa: '1. escapar textos', arquivo: 'html.ts', de: "replace(/[&<>\"']/g, (c) => TROCAS[c]!)", para: "replace(/&/g, '&')" },
  { defesa: '1. política do navegador', arquivo: 'app.ts', de: "default-src 'none'; style-src 'self'", para: "script-src 'unsafe-inline'; style-src 'self'" },
  { defesa: '2. valores separados do SQL', arquivo: 'banco.ts', de: `"SELECT r.id, r.texto, p.nome FROM recados r JOIN pessoas p ON p.id = r.pessoa WHERE r.texto LIKE ? ESCAPE '\\\\' ORDER BY r.id DESC LIMIT 50"`, para: "`SELECT r.id, r.texto, p.nome FROM recados r JOIN pessoas p ON p.id = r.pessoa WHERE r.texto LIKE '%${busca.replace(/%/g, '')}%' AND ? != '' ORDER BY r.id DESC LIMIT 50`" },
  { defesa: '2. curingas da busca', arquivo: 'banco.ts', de: "busca.replace(/[\\\\%_]/g, '\\\\$&')", para: 'busca' },
  { defesa: '3. dono dentro da consulta', arquivo: 'banco.ts', de: 'WHERE id = ? AND pessoa = ?', para: 'WHERE id = ? OR pessoa = -?' },
  { defesa: '4. origem do pedido', arquivo: 'app.ts', de: "req.method === 'POST' && !mesmaOrigem(req)", para: 'false' },
  { defesa: '4. pedido sem origem', arquivo: 'app.ts', de: 'if (!origin || !host) return false;', para: 'if (!origin || !host) return true;' },
  { defesa: '5. cookie longe dos scripts', arquivo: 'app.ts', de: ' HttpOnly;', para: '' },
  { defesa: '5. só a marca da sessão no banco', arquivo: 'banco.ts', de: "createHash('sha256').update(token).digest('hex')", para: 'token' },
  { defesa: '5. troca da sessão ao entrar', arquivo: 'app.ts', de: 'if (antiga) banco.fecharSessao(antiga);', para: '' },
  { defesa: '5. prazo da sessão', arquivo: 'banco.ts', de: 's.ate > ?', para: '? > 0' },
  { defesa: '6. limite de tentativas', arquivo: 'app.ts', de: 'if (espera) throw new Falha(429, `muitas tentativas', para: 'if (false) throw new Falha(429, `muitas tentativas' },
  { defesa: '6. mesmo trabalho sem conta', arquivo: 'senha.ts', de: '  const [sal, chave]', para: '  if (guardada === undefined) return false;\n  const [sal, chave]' },
  { defesa: '6. sal por pessoa', arquivo: 'senha.ts', de: 'const sal = randomBytes(16);', para: 'const sal = Buffer.alloc(16);' },
  { defesa: '7. todos os endereços do nome', arquivo: 'rede.ts', de: 'ips.some(interno)', para: 'interno(ips[0]!)' },
  { defesa: '7. rede interna', arquivo: 'rede.ts', de: '|| ips.some(interno)', para: '' },
  { defesa: '7. IPv6', arquivo: 'rede.ts', de: "!PUBLICOS_V6.check(ip, 'ipv6') || EXCECOES_V6.check(ip, 'ipv6')", para: "ip === '::1'" },
  { defesa: '8. dentro da pasta', arquivo: 'anexos.ts', de: 'alvo?.startsWith(raiz + path.sep) ? alvo : null', para: 'alvo' },
  { defesa: '8. pasta vizinha', arquivo: 'anexos.ts', de: 'raiz + path.sep', para: 'raiz' },
  { defesa: '8. atalhos', arquivo: 'anexos.ts', de: 'await realpath(path.resolve(raiz, nome)).catch(() => null)', para: 'path.resolve(raiz, nome)' },
  { defesa: '9. um resgate por pessoa', arquivo: 'banco.ts', de: "const novo = this.db.prepare('INSERT OR IGNORE INTO resgates (codigo, pessoa) VALUES (?, ?)').run(codigo, pessoa).changes;", para: 'const novo = 1;' },
  { defesa: '9. total de usos', arquivo: 'banco.ts', de: ' AND usos > 0', para: '' },
  { defesa: '11. aparelho conhecido tem a própria conta de erros', arquivo: 'app.ts', de: 'conhecido ? [porAparelho, conhecido]', para: 'false ? [porAparelho, conhecido!]' },
  { defesa: '11. aparelho de uma pessoa não serve para outra', arquivo: 'banco.ts', de: 'FROM aparelhos WHERE marca = ? AND pessoa = ? AND', para: 'FROM aparelhos WHERE marca = ? AND pessoa <> -? AND' },
  { defesa: '11. aparelho conhecido também tem limite', arquivo: 'app.ts', de: 'porAparelho = new Tentativas(5)', para: 'porAparelho = new Tentativas(5000)' },
  { defesa: '12. código pedido antes da sessão', arquivo: 'app.ts', de: 'if (banco.codigoLigado(p!.id)) return', para: 'if (false) return' },
  { defesa: '12. código vale uma vez', arquivo: 'banco.ts', de: 'AND usado < ?', para: 'AND usado <> -?' },
  { defesa: '12. limite de códigos errados', arquivo: 'app.ts', de: "porCodigo.errou(String(pessoa));", para: '' },
  { defesa: '12. código só do momento', arquivo: 'codigo.ts', de: '[atual - 1, atual, atual + 1]', para: '[...Array(20).keys()].map((n) => atual - n)' },
  { defesa: '10. lista de campos', arquivo: 'banco.ts', de: "['bio'] as const", para: "['bio', 'admin', 'saldo'] as const" },
];

const raiz = path.resolve(import.meta.dirname, '..');
const testar = (pasta: string) => new Promise<{ passou: boolean; quais: string[] }>((ok) => {
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--test', '--test-reporter=tap', 'tests/defesas.test.ts'], { cwd: pasta });
  let t = '';
  p.stdout.on('data', (d) => { t += d; });
  p.on('close', (c) => ok({ passou: c === 0, quais: [...t.matchAll(/^\s+not ok \d+ - (.*)$/gm)].map((m) => m[1]!) }));
});

if (!(await testar(raiz)).passou) { console.error('Os testes já falham com todas as defesas ligadas. Conserte isso primeiro.'); process.exit(1); }
let escaparam = 0;
for (const { defesa, arquivo, de, para } of RETIRADAS) {
  const pasta = mkdtempSync(path.join(tmpdir(), 'provar-'));
  try {
    for (const p of ['src', 'tests', 'package.json']) cpSync(path.join(raiz, p), path.join(pasta, p), { recursive: true });
    symlinkSync(path.join(raiz, 'node_modules'), path.join(pasta, 'node_modules'));
    const alvo = path.join(pasta, 'src', arquivo), codigo = readFileSync(alvo, 'utf8');
    if (codigo.split(de).length !== 2) throw new Error(`“${defesa}”: o trecho mudou em ${arquivo}; atualize scripts/provar.ts`);
    writeFileSync(alvo, codigo.replace(de, () => para));
    const { passou, quais } = await testar(pasta);
    if (passou) escaparam++;
    console.log(passou ? `ESCAPOU  ${defesa}` : `ok       ${defesa} → ${quais[0] ?? 'o app nem abriu'}`);
  } finally { rmSync(pasta, { recursive: true, force: true }); }
}
console.log(escaparam ? `\n${escaparam} defesas podem sumir sem nenhum teste reclamar.` : `\n${RETIRADAS.length} proteções retiradas, ${RETIRADAS.length} percebidas.`);
process.exitCode = escaparam ? 1 : 0;
