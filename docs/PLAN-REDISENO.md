# Plan de rediseño de Cerquita

Rama: `feat/rediseno-cerquita`, creada desde `main` (la versión publicada).
Referencia de negocio: [PRODUCTO.md](PRODUCTO.md). Referencia visual: la
portada propuesta en `web/index.html` de la carpeta original.

## La idea

**Cerquita es un marco neutro; el color lo pone cada negocio.** La plataforma
usa blanco, tinta y una sola letra. Un puesto de comida rápida y un restaurante
fino se ven bien en la misma página porque cada uno llega con sus colores.

Tres reglas para no saturar:

1. Un solo campo de color grande por pantalla. El resto es blanco o neutro.
2. El color siempre significa algo: el plan elegido, un negocio o un estado.
3. Los botones de la plataforma son de tinta. El naranja queda para el símbolo.

## Qué regla del negocio cuenta cada sección

| Orden | Sección de la portada     | Regla de PRODUCTO.md que cumple                                   |
| ----- | ------------------------- | ----------------------------------------------------------------- |
| 1     | Portada y buscador        | Pedir y reservar; tan fácil como las apps grandes                 |
| 2     | Negocios                  | Canal propio con su marca; todo anuncio dice "Patrocinado"        |
| 3     | Cómo funciona             | Domicilio, recoger, mesa y reserva                                |
| 4     | El precio                 | Precio de la carta sin recargos ocultos                           |
| 5     | Reservas                  | El restaurante confirma; no se paga por adelantado                |
| 6     | Entrega con código        | Seguimiento en vivo; solo el código del cliente cierra la entrega |
| 7     | Tu carta, con tu carácter | Restaurantes: 0 % en mesa y la comisión que define `lib/plans`    |
| 8     | Empresas y domiciliarios  | Presupuesto y un estado de cuenta; domicilio + 100 % de propina   |
| 9     | Prueba social             | Solo con datos reales y por encima del mínimo ya definido         |

Se unifican las secciones que hoy repiten lo mismo: la barra de confianza, los
beneficios, el selector de públicos y la banda de negocios.

## Etapas

### 1. Base visual

- Letra Archivo con eje de ancho; las letras que eligen las tiendas se conservan.
- Tokens en `app/globals.css`: color, radios, sombras y tamaños.
- Botones, tarjetas, campos y etiquetas compartidos.

Listo cuando: todas las parejas de texto y fondo pasan WCAG AA en las pruebas.

### 2. Portada

- Cinco planes con foto, color y letra propios. Abre en el que corresponde a la
  hora de Barranquilla, calculado en el servidor.
- Tarjetas de negocio con los colores del tema de cada tienda.
- Las secciones de la tabla anterior, con datos reales o marcadas como ejemplo.

Listo cuando: el buscador, la dirección, los favoritos, las categorías y los
anuncios funcionan igual que antes.

### 3. Resto del sitio

- Menú, menú móvil y pie de página.
- Reservas, empresas, restaurantes y domiciliarios.
- Ingreso, registro, cuenta, pago y seguimiento.
- Paneles de comercio, domiciliario y administración: heredan la base, sin
  cambiar flujos.
- La página de cada tienda conserva su tema; solo cambia el marco.

Listo cuando: no queda ninguna pantalla con el estilo anterior.

### 4. Verificación

- Pruebas, tipos, lint y compilación.
- Revisión a 375 px y 1440 px, en claro y oscuro, con teclado y movimiento
  reducido.

## Lo que no cambia

Base de datos, pagos, permisos, comisiones, textos legales y direcciones de las
páginas. No se publica nada sin aprobación.

## Riesgos

- **Fotos de la portada:** son de banco de imágenes. Conviene cambiarlas por
  fotos de negocios reales con su permiso.
- **Contraste de las tiendas:** un comercio puede elegir colores ilegibles. Las
  tarjetas usan el mismo ajuste de lectura que ya usa su página.
- **Carpeta original:** está 131 commits atrás y tiene cambios sin guardar. No
  se toca; hay que decidir aparte qué se rescata de ahí.
