# Defesas web

[![Testes](https://github.com/anac-borba/defesas-web/actions/workflows/testes.yml/badge.svg)](https://github.com/anac-borba/defesas-web/actions/workflows/testes.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6)
![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-555)

*Read in English: [README.en.md](README.en.md)*

Um app pequeno de recados e notas, com contas, cupons, anexos e prévia de links, feito para mostrar **doze defesas de um app web** sem framework nenhum: cada uma em poucas linhas, com o motivo e o teste que a protege.

O que diferencia este projeto é a prova. `npm run provar` **tira uma defesa por vez**, numa cópia do código, e exige que algum teste falhe. Um teste de segurança que nunca falhou não garante nada.

```
ok       3. dono dentro da consulta → a nota de outra pessoa responde igual a uma que não existe
ok       7. rede interna → recusa o endereço direto, outras formas de escrever e outros protocolos
…
30 proteções retiradas, 30 percebidas.
```

## As doze defesas

| # | O risco | A defesa | Onde |
|---|---|---|---|
| 1 | Um recado virar código na página de outra pessoa (XSS) | Escapar é o padrão do gerador de páginas, e a política do navegador não aceita script nenhum | [`html.ts`](src/html.ts), [`app.ts`](src/app.ts) |
| 2 | A busca virar comando do banco (injeção de SQL) | Valores sempre separados do comando; `%` e `_` procurados como texto | [`banco.ts`](src/banco.ts) |
| 3 | Abrir a nota de outra pessoa trocando o número no endereço (IDOR) | O dono faz parte da consulta, e a resposta é igual à de uma nota que não existe | [`banco.ts`](src/banco.ts) |
| 4 | Outro site agir em nome de quem está logado (CSRF) | Todo pedido que muda algo precisa vir da mesma origem; sem origem, não passa | [`app.ts`](src/app.ts) |
| 5 | Roubar ou reaproveitar a sessão | Token sorteado, só a marca dele no banco, `HttpOnly`, troca ao entrar e fim no servidor ao sair | [`banco.ts`](src/banco.ts), [`app.ts`](src/app.ts) |
| 6 | Adivinhar senhas e descobrir quem tem conta | scrypt com sal, bloqueio depois de 5 erros e o mesmo trabalho quando o nome não existe | [`senha.ts`](src/senha.ts), [`tentativas.ts`](src/tentativas.ts) |
| 7 | Usar o servidor para alcançar a rede interna (SSRF) | Confere todos os IPs do nome, conecta no IP conferido e não segue redirecionamento | [`rede.ts`](src/rede.ts) |
| 8 | Um anexo levar a outro arquivo do servidor | Resolve `..` e atalhos antes de conferir se está dentro da pasta | [`anexos.ts`](src/anexos.ts) |
| 9 | Usar o mesmo cupom várias vezes ao mesmo tempo | Conferir e gastar na mesma transação, com chave única por pessoa | [`banco.ts`](src/banco.ts) |
| 10 | Virar administradora mandando um campo a mais | Lista do que a pessoa pode mudar, e não do que não pode | [`banco.ts`](src/banco.ts) |
| 11 | Trancar a conta de alguém errando a senha de propósito | O navegador que já entrou na conta tem a própria contagem de erros. Quem erra de fora tranca só os navegadores desconhecidos | [`app.ts`](src/app.ts), [`banco.ts`](src/banco.ts) |
| 12 | Uma senha vazada bastar para entrar | Código de seis números (TOTP), pedido antes de existir sessão, que vale uma vez e bloqueia depois de 5 erros | [`codigo.ts`](src/codigo.ts), [`app.ts`](src/app.ts) |

## Rodar

Precisa do Node 22.13 ou mais novo.

```bash
npm install
npm start          # http://localhost:3000, só no seu computador
npm test           # as defesas funcionando
npm run provar     # cada defesa retirada, um teste falhando
```

O cupom de exemplo é `BEMVINDA`.

## Limites

- O bloqueio por tentativas fica na memória: recomeça ao reiniciar e não é dividido entre servidores. Quem perder o navegador em que costuma entrar ainda pode ter de esperar 15 minutos, se outra pessoa estiver errando a senha dela.
- Criar conta diz se um nome já existe. Para esconder isso, seria preciso confirmar por e-mail.
- Não há recuperação de senha, nem códigos de reserva para quem perder o autenticador.
- A chave do autenticador fica no banco como veio. Quem copiar o banco consegue gerar os códigos, mas ainda precisa da senha.
- É um app de estudo. Num produto, eu usaria um framework mantido por muita gente para as partes 1, 4 e 5, e guardaria estes testes.

## Licença

MIT
