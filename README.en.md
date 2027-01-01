# Web defenses

[![Tests](https://github.com/anac-borba/defesas-web/actions/workflows/testes.yml/badge.svg)](https://github.com/anac-borba/defesas-web/actions/workflows/testes.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6)
![MIT license](https://img.shields.io/badge/license-MIT-555)

*Leia em português: [README.md](README.md)*

A small app for messages and notes, with accounts, coupons, attachments and link previews, built to show **twelve defenses of a web app** with no framework at all: each one in a few lines, with the reason for it and the test that protects it.

What sets this project apart is the proof. `npm run provar` **removes one defense at a time**, in a copy of the code, and requires some test to fail. A security test that has never failed guarantees nothing.

```
30 protections removed, 30 noticed.
```

The command prints its report in Portuguese; the line above is the translation of its last one.

## The twelve defenses

| # | The risk | The defense | Where |
|---|---|---|---|
| 1 | A message turning into code on someone else's page (XSS) | Escaping is the default of the page generator, and the browser policy accepts no script at all | [`html.ts`](src/html.ts), [`app.ts`](src/app.ts) |
| 2 | The search turning into a database command (SQL injection) | Values always kept apart from the command; `%` and `_` are searched as text | [`banco.ts`](src/banco.ts) |
| 3 | Opening someone else's note by changing the number in the address (IDOR) | The owner is part of the query, and the answer is the same as for a note that does not exist | [`banco.ts`](src/banco.ts) |
| 4 | Another site acting on behalf of a signed-in person (CSRF) | Every request that changes something must come from the same origin; with no origin, it is refused | [`app.ts`](src/app.ts) |
| 5 | Stealing or reusing a session | Random token, only its hash in the database, `HttpOnly`, replaced on sign-in and ended on the server on sign-out | [`banco.ts`](src/banco.ts), [`app.ts`](src/app.ts) |
| 6 | Guessing passwords and finding out who has an account | Salted scrypt, a lock after 5 mistakes and the same amount of work when the name does not exist | [`senha.ts`](src/senha.ts), [`tentativas.ts`](src/tentativas.ts) |
| 7 | Using the server to reach the internal network (SSRF) | Checks every IP behind the name, connects to the checked IP and follows no redirects | [`rede.ts`](src/rede.ts) |
| 8 | An attachment leading to another file on the server | Resolves `..` and links before checking that the file is inside the folder | [`anexos.ts`](src/anexos.ts) |
| 9 | Using the same coupon many times at once | Checking and spending in the same transaction, with a unique key per person | [`banco.ts`](src/banco.ts) |
| 10 | Becoming an administrator by sending one extra field | A list of what the person may change, instead of what they may not | [`banco.ts`](src/banco.ts) |
| 11 | Locking someone out by getting their password wrong on purpose | A browser that has signed in to the account before keeps its own count of mistakes. Mistakes from elsewhere lock only unknown browsers | [`app.ts`](src/app.ts), [`banco.ts`](src/banco.ts) |
| 12 | A leaked password being enough to get in | A six-digit code (TOTP), asked for before any session exists, valid once and locked after 5 mistakes | [`codigo.ts`](src/codigo.ts), [`app.ts`](src/app.ts) |

## Running it

It needs Node 22.13 or newer.

```bash
npm install
npm start          # http://localhost:3000, only on your computer
npm test           # the defenses at work
npm run provar     # each defense removed, one test failing
```

The sample coupon is `BEMVINDA`.

## Limits

- The lock after failed attempts lives in memory: it starts over on restart and is not shared between servers. Someone without their usual browser may still have to wait 15 minutes if another person keeps getting their password wrong.
- Creating an account reveals whether a name is taken. Hiding that would require confirmation by email.
- There is no password recovery, and there are no backup codes for a lost authenticator.
- The authenticator key is stored as is. Someone who copies the database can generate codes, but still needs the password.
- This is a study app. In a product, I would use a framework maintained by many people for parts 1, 4 and 5, and keep these tests.

## License

MIT
