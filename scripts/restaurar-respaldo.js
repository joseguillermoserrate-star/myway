#!/usr/bin/env node
'use strict';
/**
 * Restaura un respaldo externo cifrado de MyWay (.mwbk).
 *   node scripts/restaurar-respaldo.js <archivo.mwbk> <carpeta destino>
 * Pide la clave (RESPALDO_CLAVE) o la toma de esa variable de entorno.
 * Deja en la carpeta: myway.db, adjuntos/ y avatares/. Para volver a operar, copia esos
 * archivos al volumen /data del contenedor (con la app detenida) y vuelve a iniciarla.
 */
const readline = require('readline');
const { restaurar } = require('../runtime/respaldoExterno');
const [archivo, carpeta] = process.argv.slice(2);
if (!archivo || !carpeta) { console.error('Uso: node scripts/restaurar-respaldo.js <archivo.mwbk> <carpeta destino>'); process.exit(1); }
const conClave = clave => restaurar(archivo, clave, carpeta)
  .then(l => { console.log('Restaurados ' + l.length + ' archivos en ' + carpeta); })
  .catch(e => { console.error('No se pudo restaurar: ' + (/auth|decrypt/i.test(e.message) ? 'la clave no es correcta o el archivo está dañado.' : e.message)); process.exit(1); });
if (process.env.RESPALDO_CLAVE) conClave(process.env.RESPALDO_CLAVE);
else { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question('Clave del respaldo: ', c => { rl.close(); conClave(c); }); }
