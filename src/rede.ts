import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

const INTERNOS = new BlockList();
for (const [rede, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) INTERNOS.addSubnet(rede, bits, 'ipv4');
const PUBLICOS_V6 = new BlockList();
PUBLICOS_V6.addSubnet('2000::', 3, 'ipv6');
const EXCECOES_V6 = new BlockList();
for (const [rede, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) EXCECOES_V6.addSubnet(rede, bits, 'ipv6');

/** No IPv6 a regra é ao contrário: só passa o que é público, porque há muitas formas de escrever um endereço interno. */
export const interno = (ip: string): boolean =>
  isIP(ip) === 4 ? INTERNOS.check(ip, 'ipv4') : isIP(ip) === 6 ? !PUBLICOS_V6.check(ip, 'ipv6') || EXCECOES_V6.check(ip, 'ipv6') : true;

export class Recusado extends Error {}
export type Resolver = (nome: string) => Promise<string[]>;
export type Baixar = (url: URL, ip: string) => Promise<string>;
const resolverDns: Resolver = async (nome) => (await lookup(nome, { all: true })).map((e) => e.address);

const LIMITE = 256 * 1024;
/** Conecta no endereço já conferido. Resolver o nome de novo aqui deixaria ele mudar entre a conferência e a conexão. */
const baixarPagina: Baixar = (url, ip) => new Promise((ok, erro) => {
  const familia = isIP(ip);
  const p = (url.protocol === 'https:' ? https : http).get(url, {
    timeout: 5000, headers: { 'User-Agent': 'defesas-web' },
    lookup: (_n, o, volta) => (o.all ? (volta as unknown as (e: null, l: object[]) => void)(null, [{ address: ip, family: familia }]) : volta(null, ip, familia)),
  }, (r) => {
    if (r.statusCode !== 200) { r.destroy(); erro(new Recusado(`o site respondeu ${r.statusCode}`)); return; }
    let t = '';
    r.setEncoding('utf8').on('data', (c: string) => { t += c; if (t.length > LIMITE) { r.destroy(); ok(t); } }).on('end', () => ok(t)).on('error', erro);
  });
  p.on('timeout', () => p.destroy(new Recusado('o site demorou demais'))).on('error', erro);
});

/** Lê o título de um site que a pessoa indicou, sem deixar o servidor ser usado para alcançar a rede interna. */
export async function titulo(endereco: string, resolver: Resolver = resolverDns, baixar: Baixar = baixarPagina): Promise<string> {
  let url: URL;
  try { url = new URL(endereco); } catch { throw new Recusado('endereço inválido'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password) throw new Recusado('só endereços http e https comuns');
  const nome = url.hostname.replace(/^\[|\]$/g, '');
  const ips = isIP(nome) ? [nome] : await resolver(nome).catch(() => { throw new Recusado('não achei esse site'); });
  if (!ips.length || ips.some(interno)) throw new Recusado('esse endereço não é público');
  const pagina = await baixar(url, ips[0]!);
  return (/<title[^>]*>([^<]{0,200})/i.exec(pagina)?.[1] ?? '').trim() || url.hostname;
}
