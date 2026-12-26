# Despliegue automático

Cada cambio que llega a `main` se publica solo en la instancia de Lightsail,
si cumple los criterios de aceptación. Si no, el sitio sigue como estaba y
GitHub avisa por correo.

GitHub compila; la instancia no. En cada publicación:

1. GitHub le pide a la instancia sus ajustes `NEXT_PUBLIC_*` y compila con
   ellos. El `.env.local` de la instancia sigue siendo el único lugar donde se
   cambian, y las claves privadas nunca salen de ahí.
2. Compila en una máquina que nunca ve la llave de despliegue: ahí se ejecuta
   código de terceros. El paquete sale cifrado, porque Next guarda dentro claves
   internas de cada compilación, y solo la llave lo abre.
3. Otra máquina, que no ejecuta código del proyecto, lo abre y lo envía.
4. La instancia comprueba que sea ese mismo paquete, lo prueba en
   otro puerto y cambia el sitio.

Si cambias un ajuste `NEXT_PUBLIC_*`, vuelve a publicar con _Actions_ → _CI_ →
_Run workflow_ en `main`: reiniciar el servicio no alcanza. Esas líneas se ven
en los registros públicos de GitHub, así que no les pongas comentarios privados.

## Criterios de aceptación

| Momento            | Qué se comprueba                                                                                       | Si falla                       |
| ------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------ |
| En GitHub          | Tipos, estilo, pruebas unitarias, prueba del despliegue y compilación                                  | No se toca la instancia        |
| Antes de cambiar   | El paquete es el que armó GitHub y, en otro puerto, responden la base de datos, el inicio y el ingreso | El sitio sigue con la anterior |
| Después de cambiar | Las mismas comprobaciones en el sitio en vivo                                                          | Vuelve sola a la anterior      |
| Desde afuera       | El dominio público responde                                                                            | GitHub marca el fallo          |

Los cambios de la base de datos no se aplican solos: el despliegue compara con
la base, se detiene y espera aprobación (ver abajo). Una vez aprobados se
aplican antes de cambiar el sitio y **no se deshacen** si la versión nueva
falla: la anterior sigue en línea con la base ya actualizada.

## Activarlo (una sola vez)

El servicio debe arrancar `.next/standalone/server.js`, no `npm start`. Con pm2:

```bash
cd ~/RESTAURANTE-MIO
pm2 delete cerquita
PORT=3000 HOSTNAME=127.0.0.1 pm2 start .next/standalone/server.js --name cerquita
pm2 save
```

1. En la consola SSH de Lightsail:

   ```bash
   cd ~/RESTAURANTE-MIO
   git pull --ff-only origin main
   bash scripts/deploy-auto.sh setup
   ```

   Si el servicio no se llama `cerquita` o el puerto no es 3000:
   `SERVICE=<nombre> PORT=<puerto> bash scripts/deploy-auto.sh setup`.

2. El script muestra tres variables y una llave. Se copian en GitHub →
   _Settings_ → _Secrets and variables_ → _Actions_. La llave no abre una
   terminal, pero quien la tenga puede ejecutar su propio código en la
   instancia y leer sus claves privadas: solo se guarda como secreto de GitHub.
3. GitHub → _Actions_ → _CI_ → _Run workflow_ en `main`, para probarlo.

## La primera publicación después de este cambio

La instancia todavía tiene el script anterior, que rechaza las órdenes nuevas:
el despliegue falla en _Get the public settings_ y el sitio sigue igual. Una
sola vez, en la instancia:

```bash
cd ~/RESTAURANTE-MIO
git fetch origin main && git merge --ff-only origin/main
```

Después, en GitHub, _Re-run failed jobs_ en la última ejecución de `main`.

## Cambios de la base de datos

Cuando hay archivos de `supabase/migrations` sin aplicar:

1. Confirma que hay un respaldo reciente de la base.
2. _Actions_ → _CI_ → _Run workflow_ en `main`, con la casilla marcada.

La instancia necesita `SUPABASE_DB_URL` en su `.env.local`: sin ese dato no se
puede comparar y no se publica nada.

## Cierre semanal de las tiendas

Cada lunes a las 2:00 de Bogotá la instancia cierra las semanas terminadas (de
lunes a domingo) que falten, de la más antigua a la más reciente, y avisa a los
negocios y a los administradores. Repetirlo no cambia nada ni avisa dos veces.

Se activa una sola vez, en la instancia, con la base de datos ya actualizada:

1. Crea la clave. Queda guardada sin mostrarse:

   ```bash
   cd ~/RESTAURANTE-MIO
   printf '\nCRON_SECRET=%s\n' "$(openssl rand -hex 32)" >> .env.local
   ```

   Para enviar también correos, agrega ahí `RESEND_API_KEY=` con la clave de
   Resend. Sin ella los avisos salen solo en la app.

2. Publica con _Run workflow_ en `main`: la app lee la copia de `.env.local` que
   deja cada publicación.
3. Pruébalo: `bash scripts/cierre-semanal.sh`. Es un cierre real: crea las
   liquidaciones pendientes y envía los avisos.
4. Mira la hora de la instancia con `date`. Si está en UTC, agrega esta línea con
   `crontab -e` (7:00 UTC son las 2:00 en Bogotá):

   ```
   0 7 * * 1 bash $HOME/RESTAURANTE-MIO/scripts/cierre-semanal.sh >> $HOME/cierre-semanal.log 2>&1
   ```

   Si `date` muestra la hora de Colombia, empieza con `0 2 * * 1`. Si el puerto no
   es 3000, escribe `PORT=<puerto>` antes de `bash`.

Si la app corrió el cierre y algo falló, los administradores reciben un aviso
que dice qué faltó: cerrar semanas, avisar a tiendas o enviar correos. Lo que
falte se completa con «Generar liquidaciones» en _Administración_ →
_Liquidaciones_, o el lunes siguiente (los correos no se repiten: el aviso ya
está en la app).

**Nadie recibe aviso si el cierre no llegó a la app**: estaba apagada, la clave
o el puerto no eran los correctos, o el crontab no corrió. Para notarlo, abre
_Liquidaciones_ los lunes: muestra la última semana cerrada y, desde las 3:00,
una alerta si quedó una semana con ventas sin cerrar. La causa está en
`~/cierre-semanal.log`.

## Si algo sale mal

- **Ver el detalle:** `cat ~/cerquita-deploy.log` en la instancia. No aparece
  en GitHub porque el repositorio es público.
- **Volver a una versión anterior:** `git revert` del cambio y subirlo a
  `main`. Si el cambio traía archivos en `supabase/migrations` que ya se
  aplicaron, déjalos: sin ellos no se puede comparar la base y no se publica.
  La base de datos no retrocede sola: ver `supabase/rollbacks/`.
- **Repetir un envío fallido:** _Re-run failed jobs_ sirve durante un día; después
  el paquete se borra y hay que usar _Re-run all jobs_.
- **Si la llave se filtró:** cambiarla no alcanza. Repite "Activarlo" desde el
  paso 1 (la nueva reemplaza a la anterior), cambia todas las claves del
  `.env.local` (Supabase, pagos, correo), borra de `~/.ssh/authorized_keys`
  cualquier llave que no reconozcas y vuelve a publicar con _Run workflow_: el
  sitio sigue con las claves viejas hasta entonces. Ante la duda, crea una
  instancia nueva.
- **Volver a compilar en la instancia:** `git revert -m 1` de la unión de
  `feat/compilar-en-github` en `main` y repetir el paso manual de "La primera
  publicación".
- **Apagarlo:** borrar la variable `DEPLOY_HOST` en GitHub.
- **A mano:** `git pull --ff-only origin main && npm run db:push && bash scripts/deploy-lightsail.sh`.
  Las migraciones van primero: la app nueva falla si la base no las tiene.
