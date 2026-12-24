# Cerquita — especificación de producto

Este documento es la referencia de qué es Cerquita, para quién y cómo gana
dinero. Cualquier cambio de producto debe poder explicarse desde aquí.

## Qué es

Cerquita es la app de Barranquilla para **pedir y reservar** en los
restaurantes y negocios favoritos del barrio. Debe sentirse tan fácil como las
apps grandes, o más, y ser justa con el comercio.

## Misión

Que pedir y reservar en el barrio sea fácil para el cliente, rentable para el
negocio y digno para quien entrega, con cuentas que cualquiera pueda entender.

## Visión

Ser la app con la que los barrios de Colombia piden y reservan, empezando por
Barranquilla. Crecer ciudad por ciudad con la misma regla: cada parte gana más
de lo que paga, y lo ve antes de aceptar.

## Públicos y promesa

| Público                      | Qué obtiene                                                                                                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Clientes**                 | Pedir a domicilio, para recoger o desde la mesa, y reservar mesa en segundos. Precio de la carta sin recargos ocultos, seguimiento en vivo, favoritos y repetir pedido con un toque. |
| **Empresas**                 | Cuenta corporativa: empleados invitados, presupuesto por persona y por pedido, un solo estado de cuenta mensual a crédito y datos de facturación con NIT.                            |
| **Restaurantes y comercios** | Canal propio con su marca; pedidos y **reservas** en un panel en tiempo real; clientes propios, fidelidad, pedidos de empresas y **anuncios destacados** opcionales; planes claros.  |
| **Domiciliarios**            | Registro, aprobación con documentos, bolsa de entregas, ganancias claras (valor del domicilio + 100 % de la propina) y liquidación periódica.                                        |

## Experiencia

- **Dinámica, con movimiento con propósito:** demo animada de un pedido en
  vivo, selector por público, contadores, carruseles y revelado al hacer
  scroll.
- **Rápida:** el titular principal no tiene animación de entrada (es el LCP).
- **Accesible:** WCAG 2.1 AA; respeta "reducir movimiento" del sistema **y** de
  la app; todo el contenido es visible sin JavaScript.
- **Publicidad veraz (Ley 1480):** nada de cifras ni testimonios inventados; la
  prueba social solo aparece con datos reales; todo anuncio se marca
  "Patrocinado".

## Modelo de negocio

| Fuente              | Cómo se cobra                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------ |
| Comisión por pedido | % del subtotal (0 % en mesa y para fundadores), descontado en la liquidación del comercio. |
| Pago en línea       | 5 % adicional cuando el pedido no es en efectivo, incluidos los corporativos.              |
| Planes              | Mensualidad prorrateada por día en la liquidación. Reservas incluidas en Mediano y VIP.    |
| Anuncios destacados | Precio por día y ubicación, descontado en la liquidación.                                  |

Reglas que protegen el ingreso:

- **Toda deuda se arrastra** a la siguiente liquidación hasta cobrarse.
- El efectivo que recoge un domiciliario se concilia en **su libro**, con tope
  de deuda: por encima del tope no puede tomar pedidos en efectivo.
- Los reembolsos de pedidos en efectivo solo los registra el equipo de
  Cerquita.
- Las empresas compran a crédito con cupo, plazo y bloqueo automático por mora.

## Modelo de ganancias

Estado en diciembre de 2026:

| Regla                                      | Estado                                                       |
| ------------------------------------------ | ------------------------------------------------------------ |
| Comisión, pago en línea, planes y anuncios | En vigor                                                     |
| Tarifa de servicio de $1.500 al cliente    | Aprobada y programada. **Apagada** (en $0) hasta el arranque |
| Tarifa de $500 por entrega al domiciliario | Aprobada y programada. **Apagada** (en $0) hasta el arranque |
| Niveles y recarga del domiciliario         | Diseñados, sin programar. Sus precios se confirman antes     |

Las dos tarifas se encienden en `/admin/tarifas`, después de cumplir las
condiciones del final de esta sección.

**Principio: poco, muchas veces y a la vista.** Cerquita gana un poco de cada
parte en cada pedido. Todo cobro se muestra antes de aceptar.

| Quién paga   | Cuánto                                                                    | Qué recibe a cambio                               |
| ------------ | ------------------------------------------------------------------------- | ------------------------------------------------- |
| Cliente      | Tarifa de servicio de $1.500 en domicilio y para recoger. $0 en mesa      | Seguimiento en vivo, código de entrega y soporte  |
| Restaurante  | 6 % (+5 % en línea), sin cambios. Planes y anuncios opcionales            | Canal propio, sin mensualidad para empezar        |
| Domiciliario | De $500 a $350 por entrega completada según su nivel, nunca de la propina | Pedidos, cobro organizado y liquidación periódica |
| Empresa      | Sin cambios                                                               | Una sola cuenta mensual                           |

### Cómo funcionan las tarifas

- **Servicio:** la paga el cliente en domicilio y para recoger, y la ve antes
  de confirmar. No se cobra en mesa ni en pedidos con cuenta de empresa. No es
  venta del comercio ni entra en su comisión. Si el comercio la recibió en
  efectivo, se descuenta en su liquidación.
- **Domiciliario:** se fija al tomar el pedido, nunca supera el valor del
  domicilio y no se cobra en las primeras 20 entregas completadas. Solo aplica
  a los domiciliarios de Cerquita, no a los del propio comercio.
- **Cada pedido conserva los precios con los que nació:** cambiar una comisión
  o una tarifa no toca los pedidos anteriores.
- **Reembolsos:** el cliente recupera todo lo que pagó; el domiciliario
  conserva lo que ganó por la entrega.

### Niveles del domiciliario

Como los planes del comercio: quien más entrega, paga menos por entrega.

| Nivel    | Paga                     | Por entrega | Además                                                        |
| -------- | ------------------------ | ----------- | ------------------------------------------------------------- |
| Bronce   | Nada por adelantado      | $500        | Las primeras 20 entregas no pagan                             |
| Estándar | $20.000 por 50 entregas  | $400        | Soporte prioritario                                           |
| VIP      | $35.000 por 100 entregas | $350        | Soporte prioritario y ve los pedidos nuevos 10 segundos antes |

- **El paquete solo se gasta con entregas completadas y no vence.** Lo que no
  se use se devuelve.
- Se paga por QR o descontado de la liquidación. **Nadie recarga para poder
  trabajar:** Bronce siempre está disponible.
- Ve lo que recibirá, ya descontado, **antes** de tomar el pedido.
- La propina es suya al 100 % en todos los niveles.
- Para VIP: 30 entregas completadas y ninguna deuda vencida.
- Los pedidos mejor pagados **no** se reservan para VIP: dejaría pedidos sin
  tomar y al cliente esperando. La ventaja de 10 segundos se informa a todos.
- El tope de efectivo sube por buen historial, no por pagar un nivel.
- La recarga por QR también sirve para pagar la deuda de efectivo.

### Cuentas de un pedido

Ejemplo: $40.000 de comida, $5.000 de domicilio y $2.000 de propina, con un
domiciliario de Cerquita. Pasarela a 2,65 % + $700 + IVA, por confirmar con el
contrato. Antes de impuestos y gastos.

| Queda para Cerquita | Hoy    | Con tarifa de servicio | Con tarifa y domiciliario |
| ------------------- | ------ | ---------------------- | ------------------------- |
| En efectivo         | $2.400 | $3.900                 | $4.400                    |
| En línea            | $2.085 | $3.538                 | $4.038                    |

El domiciliario en Bronce recibe $6.500 en lugar de $7.000; en VIP, $6.650. El
cliente paga $48.500 en lugar de $47.000.

### Orden de trabajo

1. **Bases:** cada pedido guarda la tarifa con la que nació (listo). Faltan los
   pagos reales en producción y las contraseñas nuevas de las cuentas de
   prueba.
2. **Tarifas:** servicio y domiciliario, editables por el administrador
   (listo, apagado).
3. **Niveles y recarga** del domiciliario.
4. **Escala:** devoluciones desde la pasarela, facturación electrónica propia
   y una segunda ciudad.

### Condiciones antes de cobrar de verdad

- Comercios: aviso de 30 días para cualquier cambio de sus tarifas, y sumar a
  sus términos que la tarifa de servicio recibida en efectivo se descuenta en
  la liquidación.
- Clientes: aceptación de los Términos nuevos (subir `LEGAL_VERSION`).
- Domiciliarios: aviso previo y aceptación, porque hoy se les promete el valor
  completo del domicilio.
- **Seguridad social (Ley 2466 y Decreto 991 de 2026):** queda en espera
  mientras no haya domiciliarios reales. Antes del primero, un abogado define
  la modalidad y se suma el costo a estas cuentas: la plataforma asume el 60 %
  de salud y pensión y toda la ARL.
- Un contador define el IVA de las tarifas y de la comisión.

## Hoja de ruta (Cerquita 2.0)

1. **Que el dinero entre:** reembolsos en efectivo solo por admin, arrastre de
   saldos, envío y propina al comercio que entrega, aprobación de
   domiciliarios, libro y liquidación de domiciliarios con tope de efectivo.
2. **Reservas de mesa:** el cliente reserva fecha, hora y personas; el
   restaurante confirma, rechaza y marca llegada o no llegada desde su panel.
3. **Marketing y movimiento:** home renovada, páginas para cada público
   (`/reservas`, `/repartidores`, `/para-restaurantes`, `/empresas`),
   navegación y footer por público.
4. **Cuentas corporativas:** registro de empresa, aprobación con cupo, equipo
   con presupuestos, pago "Cuenta de empresa" en el checkout, estados de
   cuenta mensuales.
5. **Anuncios pagados:** campañas por ubicación (home, categoría, búsqueda),
   aprobación, cobro en la liquidación y medición de clics.

## Calidad

Cada cambio llega con tests (módulos puros con TDD, migraciones con rollback y
tests de migración o de deriva SQL↔TS), tipos, lint y verificación visual.
Nada se aplica a la base de datos de producción sin aprobación explícita.
