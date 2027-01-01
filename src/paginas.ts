import type { Pessoa } from './banco.ts';
import { html, type Html } from './html.ts';

const casca = (titulo: string, corpo: Html) => html`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${titulo}</title><link rel="stylesheet" href="/estilo.css"></head><body><main>${corpo}</main></body></html>`;

export const paginaErro = (motivo: string) => casca('Não deu certo', html`<h1>Não deu certo</h1><p>${motivo}</p><p><a href="/">Voltar</a></p>`);
export const paginaNota = (texto: string) => casca('Nota', html`<p><a href="/">Voltar</a></p><h1>Nota</h1><p class="texto">${texto}</p>`);

export const paginaEntrar = (aviso = '') => casca('Mural', html`<h1>Mural</h1>${aviso && html`<p class="aviso" role="alert">${aviso}</p>`}
<form method="post" action="/entrar"><h2>Entrar</h2><label>Nome<input name="nome" required autocomplete="username"></label><label>Senha<input name="senha" type="password" required autocomplete="current-password"></label><button>Entrar</button></form>
<form method="post" action="/contas"><h2>Criar conta</h2><label>Nome<input name="nome" required minlength="2" maxlength="40" autocomplete="username"></label><label>Senha, com pelo menos 10 letras<input name="senha" type="password" required minlength="10" autocomplete="new-password"></label><button>Criar conta</button></form>`);

const campoCodigo = html`<label>Código de seis números<input name="codigo" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code"></label>`;

export const paginaCodigo = (aviso = '') => casca('Código', html`<h1>Falta o código</h1>${aviso && html`<p class="aviso" role="alert">${aviso}</p>`}<p>Abra o aplicativo autenticador e digite o código de agora.</p>
<form method="post" action="/entrar/codigo">${campoCodigo}<button>Entrar</button></form><p><a href="/">Voltar</a></p>`);

export const paginaLigarCodigo = (nome: string, segredo: string) => casca('Ligar o código', html`<h1>Ligar o código</h1><p>No aplicativo autenticador, adicione uma conta e digite esta chave. Ela não aparece de novo.</p>
<p class="texto"><b>${segredo.match(/.{4}/g)!.join(' ')}</b></p><p><a href="otpauth://totp/Mural:${encodeURIComponent(nome)}?secret=${segredo}&issuer=Mural">Abrir no autenticador deste aparelho</a></p>
<form method="post" action="/codigo/ligar">${campoCodigo}<button>Ligar</button></form><p><a href="/">Desistir</a></p>`);

export const paginaMural = (eu: Pessoa, notas: { id: number; texto: string }[], recados: { texto: string; nome: string }[], aviso: string, comCodigo: boolean) => casca('Mural', html`
<header><h1>Mural</h1><form method="post" action="/sair"><button class="leve">Sair de ${eu.nome}</button></form></header>${aviso && html`<p class="aviso" role="status">${aviso}</p>`}
<section><h2>Recados de todos</h2><form method="get" action="/"><label>Buscar<input name="q" type="search"></label><button class="leve">Buscar</button></form>
<ul>${recados.map((r) => html`<li><b>${r.nome}</b><p class="texto">${r.texto}</p></li>`)}</ul>
<form method="post" action="/recados"><label>Novo recado<textarea name="texto" required maxlength="1000"></textarea></label><button>Publicar</button></form></section>
<section><h2>Suas notas</h2><p>Só você vê.</p><ul>${notas.map((n) => html`<li><a href="/notas/${n.id}">${n.texto.slice(0, 60)}</a></li>`)}</ul>
<form method="post" action="/notas"><label>Nova nota<textarea name="texto" required maxlength="1000"></textarea></label><button>Guardar</button></form></section>
<section><h2>Sua conta</h2><p>${eu.saldo} pontos</p>
<form method="post" action="/perfil"><label>Sobre você<input name="bio" maxlength="200" value="${eu.bio}"></label><button class="leve">Salvar</button></form>
${comCodigo ? html`<form method="post" action="/codigo/desligar">${campoCodigo}<button class="leve">Desligar o código ao entrar</button></form>` : html`<form method="post" action="/codigo/novo"><button class="leve">Pedir também um código ao entrar</button></form>`}
<form method="post" action="/cupom"><label>Cupom<input name="codigo" required placeholder="BEMVINDA"></label><button class="leve">Usar</button></form>
<form method="post" action="/previa"><label>Ver o título de um site<input name="url" type="url" required placeholder="https://"></label><button class="leve">Ler</button></form>
<p><a href="/anexos/leia-me.txt">Baixar o anexo de exemplo</a></p></section>`);
