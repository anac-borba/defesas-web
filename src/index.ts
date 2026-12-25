import { mkdirSync, writeFileSync } from 'node:fs';
import { criarApp } from './app.ts';
import { Banco } from './banco.ts';

mkdirSync('dados/anexos', { recursive: true });
writeFileSync('dados/anexos/leia-me.txt', 'Este arquivo pode ser baixado. O banco, que fica uma pasta acima, não.\n');
const banco = new Banco('dados/mural.db');
banco.db.prepare('INSERT OR IGNORE INTO cupons (codigo, valor, usos) VALUES (?, ?, ?)').run('BEMVINDA', 50, 100);
const porta = Number(process.env.PORT ?? 3000);
criarApp({ banco, anexos: 'dados/anexos', https: process.env.HTTPS === '1' }).listen(porta, '127.0.0.1', () => console.log(`Abra http://localhost:${porta}`));
