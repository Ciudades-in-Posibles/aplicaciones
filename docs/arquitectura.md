# Arquitectura local-first

**Fecha:** 2026-10-29 · **Estado:** en prueba

## Organización del código

`src/` se divide por aplicación; las tres vistas salen del mismo build y `src/main.jsx` elige la vista por la ruta (`comun/dominio/rutas.js`).

- `src/comun/`: lo compartido. `dominio/` (lógica pura, sin React ni Firebase, con tests), `local/pantalla.js`, `red/` (`firebase.js`, `mesa.js`, `muro.js`), `estilos/app.css` y `Confirmar.jsx`.
- `src/transmisor/`: la app del teléfono. `App.jsx`, `Entrada.jsx`, `estado.js`, `appcheck.js`, `aparatos/` (Televisor, Antena, Camara, MesaTransmision, Cartas), `local/` (`db.js`, `foto.js`) y `red/transmitir.js`.
- `src/visor/`: `AlAire.jsx`, la vista de solo lectura, y `Rastros.jsx`, el mapa de rastros.
- `src/consola/`: `Consola.jsx` y `red/consola.js`, la administración de la mesa; `red/firebase.js` abre su propia app de Firebase («consola»), para que su sesión de Google no pise la anónima de los equipos. Además: `archivo.js` (Archivo Ucrónico en .zip: `tomas/<canal>-<nombre>/<codigo>-<equipo>.jpg`, `archivo.csv` con BOM y `LEEME.txt`), `Cartas.jsx` + `cartas.css` (impresión de cartas con `window.print()`) y `red/borrar.js` (borrar mesa: respuestas, señales, vecinos, equipos, nombres, pantallas, topes y mesa, en lotes de 450; idempotente).
- `functions/`: el servidor del Transmisor (codebase `aplicaciones`): la callable `transmisorTransmitir`, con su propio `package.json` y sus tests.

Una aplicación importa de `comun/`, nunca de otra aplicación. La norma de redacción de los avisos está en `docs/guia-de-voz.md`.

## En el teléfono (siempre)

IndexedDB (`transmisor`) tiene cuatro almacenes:
- `tomas`: `{id, numero, codigo T-NN, canal, celda?, vecino?, creada, nota, pregunta (siempre vacía), estado, lectura, motivo, imagen}`. La imagen es un data URL JPEG de 960×720 en blanco y negro.
- `ajustes`: equipo, inicio, canal, tira, canales abiertos, contador y vecinos (copia de los de la mesa).
- `cola`: lo que espera señal, `{id, tipo: senal, ref, intentos, siguiente, datos?}`.
- `muro`: copia de las señales de la mesa, para verlas sin señal.

Estados de la toma: `local → en-cola → al-aire`. Si la lectura no pasa el filtro, el estado es `en-cola → rechazada`, y desde ahí la toma puede volver a `local` para editarla o reenviarla. El equipo también puede **sacar del aire** su toma (`al-aire → local`): se borra la señal, con las respuestas que hubiera recibido antes de que se retirara esa función, y la toma vuelve a la mesa de edición con su nota. Si se reenvía, el servidor la vuelve a leer: el teléfono ya no guarda lecturas previas (el campo `lecturaPrevia` de tomas viejas se ignora).

## En red (cuando el equipo se une a la mesa)

La base Firestore es `transmisor`, en el proyecto `ciudades-in-posibles` (nam5):

```
mesas/{CODIGO}                         ← se crea en la Consola: {nombre, abierta, creada}
  nombres/{llave}                      ← nombre único de equipo: {uid}
  equipos/{uid}                        ← {nombre, llave, creado, lecturas}; `lecturas: {ventana, n}` lo escribe solo el servidor (tope por hora)
  pantallas/{uid}                      ← proyección en la vista `/visor`
  topes/mesa                           ← {ventana, n}: tope de lecturas por hora de la mesa; lo escribe solo el servidor
  vecinos/{id}                         ← los crea la Consola: {nombre ≤40, canal 1–9, andar, creado}; su posición no se guarda
  senales/{idToma}                     ← {uid, equipo, canal, canalNombre, lente, codigo, nota, pregunta, descripcion, imagen, creada, hora, celda?, vecino?}
    respuestas/{id}                    ← heredadas: ya no se crean ni se muestran; las reglas aún las permiten
```

La imagen va dentro del documento de la señal (menos de 900 KB), así que no se usa Storage.

La cola de salida (`src/transmisor/red/transmitir.js`) trabaja así:
1. Cada 15 s, al volver la señal y después de cada acción, toma los elementos listos.
2. Para una señal, llama a la callable `transmisorTransmitir` (región `us-central1`, 90 s) con `{mesa, toma: {id, canal, codigo, nota, imagen, creada, abierto?}}`. `abierto` ({nombre, lente}) va solo en los canales 8 y 9; en los otros siete, el nombre y la lente salen del servidor.
3. El servidor responde `{estado: 'al-aire', descripcion}` o `{estado: 'rechazada', motivo}`. Con `al-aire` la toma local pasa a `al-aire` con esa descripción; con `rechazada` (un rostro o algo inadecuado) queda `rechazada` con el motivo y no sube.
4. Errores de la callable:
   - `failed-precondition` (mesa cerrada o inexistente): `estadoEnMesa` confirma; con la mesa cerrada se reintenta cada minuto y el equipo ve un aviso, y si la mesa ya no existe se trata como `fuera`;
   - `permission-denied` (el equipo no está en la mesa): `estadoEnMesa` dice por qué; si la Consola liberó al equipo, el teléfono sale de la mesa, lo que estaba en cola vuelve a la mesa de edición y se descartan los elementos que no sean señales; si la mesa está abierta y el equipo sigue, la toma queda `rechazada`;
   - `resource-exhausted` (el equipo o la mesa pasaron su tope de lecturas por hora): toda la cola se aplaza 5 minutos y el equipo ve el aviso de su tope, como mucho cada 5 minutos: «Llegaron al tope de tomas por hora. Se mandan solas más tarde.» (equipo) o «Se sobrepasó el límite de visualizaciones por hora.» (mesa, `details.tope`);
   - `unauthenticated` (el servidor no pudo verificar el teléfono con App Check): la cola espera junta, con la espera creciente del primer elemento, y el equipo ve «No se pudo verificar este teléfono. Recargar la aplicación.», como mucho cada 5 minutos;
   - `invalid-argument` (la toma no cumple lo que pide el servidor): la toma queda `rechazada` con el mensaje;
   - `internal` (el modelo no respondió) y los de red: reintenta con una espera que se duplica cada vez, hasta 5 minutos.
5. Lo mismo que `fuera` pasa si el muro pierde el permiso.

## Vecinos y rastros

La zona son 399 celdas H3 de resolución 12 (≈ 11 m de lado) alrededor de la Biblioteca El Parque (`zona.js`), cada una con sus etiquetas: `agua`, `orilla`, `arboles`, `prado`, `edificio`, `biblioteca` y `cruce`. Se genera con `npm run zona` (`scripts/zona/generar.mjs` y `geo.json`, datos de OpenStreetMap, ODbL). Quedan fuera las celdas que tocan una vía primaria o secundaria, también las de la biblioteca, y solo entra lo que se recorre a pie desde la biblioteca: la zona queda entera del lado occidental de la Avenida Carrera 5. Las vías terciarias quedan como `cruce`, por donde no anda ningún vecino.

Hasta el 6 nov 2026 la zona era de resolución 11 (168 celdas) y cruzaba la Carrera 5 por una celda de la biblioteca que la tocaba; por eso se rehízo.

Cada vecino tiene un andar (`andares.js`): `quieto`, `rio`, `copas`, `suelo` o `noche`. El andar fija su hábitat, cada cuánto da un paso y el largo del salto. El día del juego empieza a las 6:00 de Bogotá: el vecino sale de su casa (una celda que depende de su id) y en cada paso elige una celda de su hábitat con un azar con semilla `id:día:paso`. Sus rastros son las últimas 10 celdas distintas, cada vez más tenues: es el sendero que dibuja el Visor. `noche` descansa hasta las 17:30. Los cruces parten el hábitat en islas: cada vecino vive en una, y las islas de menos de 20 celdas no se usan.

Lo que la Antena encuentra son las **paradas** (`paradasDelVecino`, desde el 12 nov 2026): el vecino se mueve igual, pero solo deja rastro donde se detiene. Cada andar dice cada cuántos pasos se detiene (`parada`); la casa es la primera parada; una celda a 2 o menos de otra parada viva no deja una nueva, para que dos paradas nunca se encuentren desde el mismo sitio; y quedan vivas las últimas tres. Con «A ras del suelo» las tres quedan a unos 135 m de la biblioteca y hay señal desde la puerta; con «Entre copas», a unos 280 m, y desde la biblioteca casi siempre hay solo estática.

Cada objeto del maletín (`objetos.js`, uno por canal fijo) lleva un QR con `?bot=N` (`urlDeBot`). `App.jsx` lo lee al arrancar junto con `?mesa=`, lo quita de la dirección, lo guarda como ajuste `bot` y abre la Antena, que desde entonces filtra los vecinos por ese canal (`vecinosSeguidos`). Una parada ya registrada por ese teléfono se omite (`paradasRegistradas`: tomas del día con ese vecino y esa celda). En iPhone, la app instalada en la pantalla de inicio no comparte almacenamiento con Safari: el QR abre Safari, así que conviene jugar en el navegador.

En la Antena, la ubicación (`watchPosition`) se vuelve celda en el teléfono. `rastroMasCercano` mide la distancia en celdas: a más de 12 (≈ 225 m) solo hay estática, y a 2 o menos (≈ 40 m, el margen del GPS) aparece el rastro. Al registrarlo, la toma guarda `celda` (la del rastro, no la del equipo) y `vecino`. Esos dos campos viajan a la callable y el servidor los valida (la celda tiene que estar en `functions/src/zona.js` y el vecino tiene que ser un id válido) antes de escribirlos en la señal.

El mapa de rastros del Visor puede llevar un fondo, que se elige en la leyenda o con la tecla M y se guarda en `localStorage` (`transmisor-rastros-fondo`):
- **Dibujado**: parque, prado, arbolado, agua, edificios, vías con su nombre y senderos peatonales, de `src/visor/mapaBase.js`. Lo genera `npm run zona` a partir de `scripts/zona/geo.json` (OSM, ODbL), recortado a la zona más ≈ 90 m. No pide nada a la red.
- **OSM**: teselas de `tile.openstreetmap.org` en zoom 18 (unas 56 por pantalla), en gris, con la atribución «© colaboradores de OpenStreetMap». Es la única petición del Visor a un servidor ajeno. La política de uso de OSM pide poco tráfico, atribución visible y nada de descargas masivas, y una pantalla de proyección cumple. Sin red, las teselas no cargan y el mapa de rastros sigue funcionando.

Con cualquier fondo, los hexágonos se vuelven translúcidos. `teselas()` y `trazo()` (`src/comun/dominio/mapa.js`) son lógica pura, con tests.

## En el servidor

`functions/` es el codebase `aplicaciones` del proyecto (el sitio tiene el suyo, `default`). `transmisorTransmitir` es una callable v2 en `us-central1`, con el secreto `OPENROUTER_API_KEY`, 90 s y 512 MiB. Para cada llamada:
1. Exige sesión y App Check (`EXIGIR_APP_CHECK` en `functions/index.js`, desde diciembre de 2026; vale `true` salvo en el emulador, donde el modo local no tiene clave de reCAPTCHA; en las partidas de noviembre, 108 de 108 llamadas ya traían token). Sin token, la función responde `unauthenticated`: el teléfono deja la toma en cola y avisa que recarguen la aplicación. Para volver al modo monitor, `false` y publicar la función. Nunca se exige App Check en Firestore.
2. Valida la entrada con los mismos límites que las reglas: canal entero de 1 a 9, nota de hasta 280 caracteres, imagen JPEG en data URL de menos de 900000 caracteres, id de toma de 8 a 64 caracteres. El rastro es opcional y va completo: una celda de la zona y un vecino.
3. Comprueba que la mesa existe y está abierta, y que quien llama es un equipo de esa mesa. El nombre del equipo sale de su documento.
4. Si la señal con ese id ya existe, responde `al-aire` con su descripción, sin volver a leer.
5. Cuenta la lectura en los dos topes dentro de una transacción: el del equipo (`lecturas.ventana` es la hora y `lecturas.n` las lecturas de esa hora, 60 por hora) y el de la mesa (`topes/mesa`, 600 por hora). Si uno niega, ninguno cuenta (ver Seguridad).
6. Lee la toma con el LLM (OpenRouter) con el prompt de `functions/src/lectura.js`, que revisa también los textos del equipo (ver Seguridad). Con `LECTURA_FALSA=1` (en `functions/.env.local`, ignorado por git) devuelve una lectura falsa válida, sin red.
7. Si pasa el filtro, escribe la señal con el Admin SDK, con el id de la toma, `pregunta: ''`, `hora` del servidor y `creada` acotada a esa hora, así nunca queda en el futuro.

`functions/src/canales.js` y `functions/src/zona.js` son copias exactas de sus pares en `src/comun/dominio/`; un test lo comprueba byte a byte.

Las reglas (`firestore.rules`):
- Solo los equipos y las pantallas de la mesa leen. Los vecinos los crean, cambian y borran solo la Consola.
- Las señales las escribe solo el servidor (Admin SDK); las reglas no dejan crearlas desde el cliente. Nadie las edita.
- El código de mesa se pide por id; solo la Consola lista las mesas.
- Con `abierta: false` no se unen equipos ni pantallas nuevas, ni se crean señales o respuestas, pero lo que ya está al aire se sigue viendo en los equipos y las pantallas que ya estaban. Si falta el campo, la mesa cuenta como abierta.
- La Consola (`esConsola()`: correo verificado que esté en el campo `correos` del documento `admin/consola`, que ningún cliente lee) crea mesas, cambia `nombre` y `abierta`, lista equipos, nombres, pantallas y topes, y borra señales, respuestas, equipos, nombres y topes. «Borrar mesa» quita también la mesa, al final.

## Seguridad

El código de la mesa es la única llave: quien lo tiene se une como equipo o como pantalla (si la mesa está abierta), y lee equipos, vecinos y señales. Por eso el código de una mesa nueva tiene de 6 a 16 letras mayúsculas o dígitos, y la Consola propone uno de 8 caracteres al azar (sin 0, O, 1, I ni L), que se puede cambiar. Las mesas de 4 o 5 caracteres que ya existen siguen sirviendo para todo lo demás.

Reglas (`firestore.rules`):
- Una pantalla (`mesas/{mesa}/pantallas/{uid}`) solo se crea si la mesa existe, y su `creada` es la hora del servidor.
- Una mesa cerrada no admite pantallas nuevas (Visor o maletín); las que se unieron con la mesa abierta siguen leyendo, también al recargar.
- Una llave de `nombres` cumple `^[a-z0-9-]{2,40}$` y solo se crea junto con el equipo de esa misma sesión: queda una llave por sesión.
- Un equipo se crea con nombre de 2 a 32 caracteres, `llave` de texto y `creado` con la hora del servidor.
- `mesas/{mesa}/topes` lo escribe solo la función; la Consola lo lee y lo borra.

Función (`transmisorTransmitir`):
- Dos topes por hora, en una sola transacción: 60 lecturas por equipo (campo `lecturas`) y 600 por mesa (`mesas/{mesa}/topes/mesa`). Si uno niega, ninguno cuenta.
- El filtro revisa la imagen y también los textos del equipo: la nota, el nombre del equipo y, en los canales abiertos 8 y 9, el nombre y la lente del canal. Esos textos viajan como datos en JSON dentro del mensaje de usuario; el prompt de sistema nunca lleva texto del equipo.
- La respuesta del modelo trae `rostros_reconocibles`, `inadecuada` y `texto_inadecuado`. Si falta cualquiera de los tres booleanos, la toma no sale.
- `src/comun/dominio/lectura.js` es copia del cliente y solo la usan sus pruebas; la que vale es `functions/src/lectura.js`.

Cabeceras (`firebase.json` de cada repo):
- Todos los sitios responden `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY` y `Permissions-Policy`.
- El Transmisor lleva su CSP en `Content-Security-Policy` (firme desde dic 2026, después de una ronda de prueba en producción sin avisos en el Transmisor, el Visor y la Consola). Un origen externo nuevo (otro servicio de Google, otro servidor de teselas) se suma ahí; sin él, el navegador lo bloquea.

Pruebas:
- `test/reglas/` tiene las pruebas de `firestore.rules`. `npm run test:reglas` levanta el emulador de Firestore con el proyecto `demo-transmisor` y necesita Java. No entran en `npm test`.

Aceptado, sin arreglar:
- `get` de `mesas/{código}` responde a cualquier sesión (el cliente lo necesita), así que los códigos cortos viejos se pueden adivinar.
- El nombre visible de un equipo puede repetir el de otro si usa otra llave.

Orden al publicar: primero las reglas y la función (`firestore:transmisor`, `functions:aplicaciones`), después el Hosting del Transmisor. La Consola nueva lista `topes`, y las reglas viejas se lo negarían.

## Retirado

El dictado por voz y la pregunta abierta con sus respuestas ya no están en la app. Se conservan, a propósito:
- el campo `pregunta` de la toma y de la señal, siempre `''`: las tomas viejas guardadas en IndexedDB siguen abriendo y `firestore.rules` lo sigue exigiendo en `senales`;
- los datos heredados en Firestore (preguntas y subcolecciones `respuestas`), que la Consola borra al sacar una señal del aire;
- un elemento viejo de la cola de tipo `respuesta` se descarta sin enviarse.

## Pendiente

- Probar la Antena en el parque con GPS y brújula reales, y ajustar la zona si hace falta.

- Traspaso de la partida a otro teléfono (con un QR).
- Entrevista de 30 s con transcripción.
- Guía de canales (parrilla G1).
