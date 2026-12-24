# Despliegue automático

Cada cambio que llega a `main` se publica solo en la instancia de Lightsail,
si cumple los criterios de aceptación. Si no, el sitio sigue como estaba y
GitHub avisa por correo.

## Criterios de aceptación

| Momento            | Qué se comprueba                                                                                               | Si falla                       |
| ------------------ | -------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| En GitHub          | Tipos, estilo, pruebas unitarias, prueba del despliegue y compilación                                          | No se toca la instancia        |
| Antes de cambiar   | La versión nueva compila en la instancia y, en otro puerto, responden la base de datos, el inicio y el ingreso | El sitio sigue con la anterior |
| Después de cambiar | Las mismas comprobaciones en el sitio en vivo                                                                  | Vuelve sola a la anterior      |
| Desde afuera       | El dominio público responde                                                                                    | GitHub marca el fallo          |

Los cambios de la base de datos no se aplican solos: el despliegue compara con
la base, se detiene y espera aprobación (ver abajo). Una vez aprobados se
aplican antes de cambiar el sitio y **no se deshacen** si la versión nueva
falla: la anterior sigue en línea con la base ya actualizada.

## Activarlo (una sola vez)

El servicio debe arrancar `.next/standalone/server.js`, no `npm start`. Con pm2:

```bash
cd ~/RESTAURANTE-MIO
pm2 delete tienda
PORT=3000 HOSTNAME=127.0.0.1 pm2 start .next/standalone/server.js --name tienda
pm2 save
```

1. En la consola SSH de Lightsail:

   ```bash
   cd ~/RESTAURANTE-MIO
   git pull --ff-only origin main
   bash scripts/deploy-auto.sh setup
   ```

   Si el servicio no se llama `tienda` o el puerto no es 3000:
   `SERVICE=<nombre> PORT=<puerto> bash scripts/deploy-auto.sh setup`.

2. El script muestra tres variables y una llave. Se copian en GitHub →
   _Settings_ → _Secrets and variables_ → _Actions_. La llave solo sirve para
   desplegar commits de `main`; no abre una terminal.
3. GitHub → _Actions_ → _CI_ → _Run workflow_ en `main`, para probarlo.

## Cambios de la base de datos

Cuando hay archivos de `supabase/migrations` sin aplicar:

1. Confirma que hay un respaldo reciente de la base.
2. _Actions_ → _CI_ → _Run workflow_ en `main`, con la casilla marcada.

La instancia necesita `SUPABASE_DB_URL` en su `.env.local`: sin ese dato no se
puede comparar y no se publica nada.

## Si algo sale mal

- **Ver el detalle:** `cat ~/cerquita-deploy.log` en la instancia. No aparece
  en GitHub porque el repositorio es público.
- **Volver a una versión anterior:** `git revert` del cambio y subirlo a
  `main`. Si el cambio traía archivos en `supabase/migrations` que ya se
  aplicaron, déjalos: sin ellos no se puede comparar la base y no se publica.
  La base de datos no retrocede sola: ver `supabase/rollbacks/`.
- **Apagarlo:** borrar la variable `DEPLOY_HOST` en GitHub.
- **A mano:** `git pull --ff-only origin main && bash scripts/deploy-lightsail.sh`.
