# Ciclo de trabajo

Todo cambio en Cerquita se hace en ciclos cortos: un objetivo, criterios de
aceptación escritos antes de programar y pruebas que demuestran que se
cumplieron. Un ciclo cabe en un pull request; si no cabe, se divide.

Un arreglo menor no necesita las siete etapas: basta con decir qué se cambia y
cómo se comprobó. Es menor solo si no toca dinero, datos, permisos, endpoints ni
configuración, y no cambia lo que un usuario puede hacer. Ante la duda, no lo es.

## Las siete etapas

| #   | Etapa                   | Responsable    | Qué se entrega                                               |
| --- | ----------------------- | -------------- | ------------------------------------------------------------ |
| 1   | Requerimiento           | Dueño          | Qué necesita y para qué, en sus palabras                     |
| 2   | Análisis                | Equipo técnico | Veredicto: viable, viable con cambios o no viable, y por qué |
| 3   | Planteamiento           | Equipo técnico | La solución, su fundamento y cómo quedaría                   |
| 4   | Criterios de aceptación | Equipo técnico | Lista verificable de lo que debe cumplirse                   |
| 5   | Aprobación              | Dueño          | Visto bueno. Sin él no se programa                           |
| 6   | Construcción y pruebas  | Equipo técnico | El código y la evidencia de cada criterio                    |
| 7   | Entrega                 | Equipo técnico | El resultado publicado, lo que no se probó y lo que sigue    |

### 2. Análisis

Se revisa el código y los datos reales antes de opinar, y se responde:

- **Problema:** a quién le sirve (cliente, restaurante, domiciliario o Cerquita).
- **Existente:** qué parte ya está hecha y se puede reutilizar.
- **Impacto:** pantallas, endpoints, tablas y roles que toca.
- **Costo:** servicios pagos, comisiones y consumo del servidor.
- **Riesgo:** dinero, datos personales, seguridad o caída del sitio.
- **Alcance:** qué queda fuera de este ciclo.

Si la idea no conviene, se dice, con el motivo y una alternativa.

### 3. Planteamiento

- **Solución:** la más pequeña que resuelve el problema completo.
- **Fundamento:** el patrón, la norma o la documentación oficial que la respalda.
- **Alternativa descartada:** cuál era y por qué no.
- **Cómo quedaría:** flujo paso a paso; en pantallas, también su aspecto en
  celular y en escritorio.
- **Marcha atrás:** cómo se deshace si algo sale mal.

### 4. Criterios de aceptación

Cada criterio describe un comportamiento que se puede comprobar:

> **Dado** un cliente con productos en el carrito, **cuando** la tienda cierra
> antes de que confirme, **entonces** no se crea el pedido y ve el motivo.

Se escriben para el camino normal, los errores, los límites (vacío, máximo, dos
a la vez) y los permisos de cada rol. Frases como «que funcione bien» no son
criterios.

### 6. Construcción y pruebas

Primero la prueba, después el código. Todo endpoint o acción que el ciclo crea o
modifica se prueba con:

- datos válidos;
- datos inválidos o incompletos;
- sin sesión;
- con un rol que no tiene permiso;
- con un recurso de otro usuario o de otra tienda;
- la misma petición repetida, cuando mueve dinero o crea registros.

### Verificar las pruebas

Que las pruebas pasen no demuestra que sirvan. Antes de entregar se comprueba
que cada una:

1. **Falla cuando debe:** se rompe a propósito lo que protege y la prueba lo
   detecta; después se restaura el código.
2. **Mide el criterio:** el resultado esperado sale del criterio de aceptación,
   no se copia de lo que hoy devuelve el código.
3. **Prueba lo real:** no simula justo la parte que debe comprobar.
4. **Es estable:** da el mismo resultado al repetirla, sola y con las demás.

Quien revisa no es quien escribió las pruebas. Una prueba que no cumple se
corrige y el ciclo no avanza hasta que cumpla.

## Cuándo está terminado

- [ ] Cada criterio tiene su evidencia: una prueba, una captura o una medición.
- [ ] Las pruebas nuevas están verificadas: fallan al romper lo que protegen.
- [ ] `npm run typecheck`, `npm run lint`, `npm run test` y `npm run build` pasan.
- [ ] Los flujos afectados pasan en el navegador, en celular y en escritorio, sin
      errores en la consola.
- [ ] Se puede usar con teclado y cumple [ACCESSIBILITY.md](ACCESSIBILITY.md).
- [ ] La documentación explica qué se hizo y por qué, de modo que otra persona
      pueda continuar sin ayuda de una IA.
- [ ] Después de publicar, se comprobó en `cerquita.online`.

Lo que no se pudo probar se informa como «sin probar», nunca como terminado.

## Lo que siempre requiere aprobación expresa

- Cambiar precios, comisiones o cualquier regla de dinero.
- Aplicar cambios a la base de datos real; antes se confirma un respaldo.
- Contratar o activar servicios pagos.
- Enviar mensajes o correos a clientes reales.
- Borrar datos.

## Plantilla

```markdown
# Ciclo: <nombre>

**Requerimiento:**
**Veredicto:** viable | viable con cambios | no viable, porque…
**Fuera de alcance:**

## Planteamiento

Solución, fundamento, alternativa descartada, cómo quedaría y marcha atrás.

## Criterios de aceptación

- [ ] CA1. Dado… cuando… entonces…

## Evidencia

| Criterio | Cómo se comprobó | Falla al romperlo | Resultado |
| -------- | ---------------- | ----------------- | --------- |

## Entrega

Qué quedó publicado, qué no se probó y qué sigue.
```
