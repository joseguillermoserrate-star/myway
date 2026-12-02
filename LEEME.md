# MyWay — Seguimiento de proyectos (Scrum + Tradicional)

App web para el seguimiento de proyectos Scrum y tradicionales: backlog, sprints, tablero Kanban, daily, curva S, línea base, desfases, eventos y conector con Claude.

Todo corre en un solo contenedor (Coolify / Docker):

- **Base de datos:** SQLite en `/data/myway.db` (volumen persistente).
- **Ingreso:** correo y contraseña. "Entrar con Google" es opcional.
- **Conector de Claude:** `https://<tu-dominio>/mcp/<llave>`. Cada persona genera su llave en la app (botón **Claude**).
- **Tareas automáticas** (hora de Bolivia):
  - Foto diaria de avance a las 06:00.
  - Recordatorio del daily y aviso al Scrum Master, a las horas que fija Ajustes → Parámetros.
  - Respaldo a las 02:00 en `/data/respaldos`. Se guardan los últimos 14.
- **Excel:** el administrador descarga toda la información desde el enlace **Excel** de la barra superior.

## Instalar en Coolify

1. **New Resource → Public Repository** con la dirección de este repositorio. Build pack: **Dockerfile**. Puerto: **3000**.
2. **Domains:** `https://myway.kroko.store`
3. **Storages → Add volume:** destino `/data`.
4. **Environment Variables** (ver `.env.ejemplo`):
   - `PUBLIC_URL` = `https://myway.kroko.store`
   - `ADMIN_EMAIL` = tu correo
   - `ADMIN_PASSWORD_INICIAL` = una contraseña temporal. Al primer ingreso se pide cambiarla.
   - Opcional: `SMTP_*` para enviar correos, `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` para "Entrar con Google". En Google Cloud, la URI de redirección es `https://myway.kroko.store/auth/google/callback`.
   - Opcional: `TELEGRAM_BOT_TOKEN` para enviar los avisos de cada proyecto a un grupo de Telegram (ver abajo).
5. **Deploy.** Comprueba que funciona en `https://myway.kroko.store/salud`.

## Primeros pasos

1. Entra con tu correo y la contraseña inicial, y crea tu contraseña definitiva.
2. **Ajustes → Usuarios → + Nuevo usuario.** Luego pulsa **Enlace de acceso** y envíaselo a la persona. Con ese enlace crea su contraseña. Vence en 72 horas y sirve una sola vez. También sirve para restablecer una contraseña olvidada.
3. **Ajustes → Parámetros:** activa el conector de Claude.

## Conector de Claude

Desde Claude se puede hacer casi todo lo que se hace en la web, con los mismos permisos de cada persona: historias, tareas, épicas, sprints, daily, eventos y acuerdos, cronograma, línea base, riesgos, incidencias, costos, lecciones, cierre, equipo, usuarios, áreas, roles, feriados, motivos y parámetros.

- **Solo en la web:** las llaves del conector, los parámetros del conector, el enlace de acceso de los usuarios y la descarga a Excel.
- **Solo administrador o líder del proyecto:** editar, aprobar y asignar historias, y crear, generar, editar, iniciar y cerrar sprints.
- **Eliminar, quitar personas o cerrar un proyecto:** la app no lo hace sin `confirmar: true`. La primera llamada solo devuelve la pregunta "¿Seguro…?", y Claude debe hacérsela a la persona antes de confirmar.
- Límite: 60 llamadas por minuto por llave.

## Proyectos que ya estaban en ejecución (carga histórica)

Para registrar un proyecto que empezó antes de usar MyWay, con su historia real:

1. Crea el proyecto con su **fecha de inicio real**, su equipo, historias o actividades y sprints.
2. Un administrador pulsa **Carga histórica** en la cabecera del proyecto.
3. Congela la línea base indicando **Vigente desde** (por ejemplo, el inicio real).
4. Carga en orden cronológico, cada uno con su **fecha real**: inicio y cierre de sprints, movimientos de historias y reportes de avance.
5. Pulsa **Terminar carga histórica**: se recalculan las fotos diarias de avance.

Todo lo registrado con fecha pasada queda marcado (🕘) y en la auditoría ("registrado el X con fecha Y"). El cumplimiento del daily solo cuenta desde el día en que el proyecto se registró en MyWay. Fuera de la carga histórica, se acepta una fecha real de hasta **Ajustes → Parámetros → Días hábiles hacia atrás** (2 por defecto).

Otros parámetros nuevos: **aceptación del Product Owner** (la velocidad solo cuenta lo aceptado) y **aviso de acuerdos** por el chat del proyecto (o por correo).

## Avisos en Telegram

1. En Telegram abre **@BotFather**, envía `/newbot`, elige un nombre (por ejemplo "MyWay Avisos") y un usuario terminado en `bot`. Copia el token que te da.
2. En Coolify agrega la variable `TELEGRAM_BOT_TOKEN` con ese token y vuelve a desplegar.
3. Agrega el bot al grupo de Telegram del proyecto y escribe cualquier mensaje en el grupo.
4. En MyWay: proyecto → **Configuración → Avisos en chat → Detectar grupo**, elige el grupo, guarda y pulsa **Enviar mensaje de prueba**.

Se avisa: inicio y cierre de sprints, cambios de alcance, impedimentos del daily, quién no registró el daily y solicitudes de cambio de línea base. Si el envío a Telegram falla, el aviso de daily pendiente al Scrum Master sale por correo.

## Desarrollo

```bash
npm install
ADMIN_EMAIL=yo@empresa.com ADMIN_PASSWORD_INICIAL='ClaveTemporal#1' PUBLIC_URL=http://localhost:3000 npm start
npm test
```

Requiere Node 22.5 o superior (usa `node:sqlite`). La lógica de la app está en `app/`, en los mismos archivos `.gs` y `.html` de la versión Apps Script. `runtime/` los ejecuta en el servidor.

## Tareas, asignación y daily conectados (v3.7.0)

El daily ahora se relaciona con las tareas y las historias del sprint:

- **Tareas de la historia** (el Sprint Backlog): cada tarea tiene responsable, un **segundo responsable en paralelo** y una **fecha programada**.
- **Pestaña Asignar** (Product Owner, Scrum Master o líder): por sprint, muestra la carga de cada persona y permite elegir responsable, segundo responsable y fecha de cada tarea, y agregar tareas nuevas. Cada persona solo puede tomar tareas para sí.
- **Daily:** cada persona ve sus tareas del sprint y marca «Hice» (queda hecha en la historia) y «Haré» (las programadas para hoy o antes aparecen marcadas). El impedimento indica qué historia bloquea y esa historia se marca en el tablero.
- **Ficha de la historia:** «Menciones en el daily» con quién hizo, hará o bloqueó cada tarea.
- **Claude:** `gestionar_tarea` acepta `responsable2` y `fecha_programada`; `registrar_daily` acepta `tareas_hice`, `tareas_hare` y `historia_bloqueada`.

## Avisos por correo que cada persona activa o desactiva

Los correos opcionales (recordatorio de daily pendiente, aviso al Scrum Master de quién falta y acuerdos por vencer) llevan al pie dos enlaces personales: **Dejar de recibir este aviso** y **Administrar mis avisos**. Abren `/avisos?t=<llave>` sin iniciar sesión, donde cada persona activa o desactiva cada aviso o todos a la vez. Los correos también traen la cabecera `List-Unsubscribe` (baja de un clic en Gmail y Outlook). También está en **Mi cuenta → Mis avisos por correo**. Sin ninguna preferencia guardada, todos los avisos están activos. El correo de acceso a la cuenta no se puede desactivar. Requiere `PUBLIC_URL` para armar los enlaces.

## Eliminar un proyecto (administrador)
En **Configuración del proyecto → Eliminar proyecto…** el administrador puede borrar un proyecto con todo su historial (historias, sprints, actividades, línea base, daily, riesgos, costos). Hay que escribir el nombre exacto del proyecto para confirmar y no se puede deshacer. Desde Claude existe `eliminar_proyecto`, que pide `confirmar: true` después de que la persona lo confirme. Si solo se quiere ocultar, basta archivarlo.

## Pendientes por actividad, varias personas y respaldos (v3.9.0)

- **Proyectos tradicionales — lista de pendientes.** Al abrir una actividad del cronograma (clic en la fila) aparece su lista de pendientes con barra de avance, casillas, responsable por pendiente y «ocultar los marcados». Si la actividad tiene pendientes, **no puede reportarse al 100% hasta que todos estén cumplidos**; sin lista, todo funciona como antes.
- **Varias personas por actividad.** Además del responsable, se eligen personas de apoyo (hasta 10). Todas ven la actividad en «Mis actividades», reciben el pendiente en «Mis pendientes» y pueden reportar avance y marcar pendientes.
- **Respaldos en ambos tipos de proyecto.** En cada actividad (Tradicional) y en cada historia (Scrum) hay una sección «Respaldos y documentos»: se pega un **enlace** (Drive, SharePoint, etc.) o se **sube un archivo** (pdf, Office, imágenes, csv, zip… hasta `MAX_ADJUNTO_MB`, 25 por defecto). Quien sube o quien gestiona el plan puede quitarlo; en proyectos cerrados se pueden seguir agregando (miembros y administradores); solo el administrador puede borrarlos en bloque desde la pestaña Cierre («Borrar solo archivos» conserva los enlaces).
- **Dónde quedan los archivos:** `/data/adjuntos` (mismo volumen que la base). **Inclúyelo en el respaldo externo del volumen**: los respaldos diarios de `/data/respaldos` solo copian la base. Los archivos sin registro (por ejemplo de un proyecto eliminado) se borran solos cada madrugada.
- **Seguridad:** extensiones permitidas por lista, firma del archivo verificada, descarga solo con sesión y permiso sobre el proyecto, siempre como adjunto (`nosniff`, sin ejecutarse en el navegador).
- **Claude (conector):** `gestionar_actividad` acepta `co_responsables`; nuevas herramientas `gestionar_pendiente_actividad` y `agregar_respaldo` (enlaces).

## Ajustes de uso (v3.9.1)

Revisión de la experiencia tras las funciones nuevas:
- **Menos pestañas a la vista en Scrum:** Dashboard, Tablero, Backlog, Sprints, Asignar tareas y Daily. «Eventos» y «Línea base y cambios» pasan a «Más».
- **Tarjeta del tablero:** lo primero es «Mover a»; la fecha real queda tras «¿Fue otro día?» y los respaldos en una sección plegable.
- **Celular:** «Asignar tareas» se muestra como tarjetas apiladas (sin desbordar), el menú superior se acomoda en varias filas y el daily oculta la columna «Programada».
- **Actividades:** el texto de ayuda aclara que el clic abre pendientes, personas y respaldos, y la lista de pendientes ya no repite el nombre junto al selector.

## Seguridad (v3.9.2)
- Dependencias: `npm audit fix` corrigió la vulnerabilidad crítica (cross-spawn, solo Windows). Quedan 2 moderadas de `uuid` dentro de `exceljs` (solo la exportación a Excel del administrador; no se expone a usuarios). Arreglarlas exige bajar de versión exceljs, se deja pendiente.
- Cabeceras nuevas: Permissions-Policy, Cross-Origin-Opener-Policy y Cross-Origin-Resource-Policy.
- Respaldos: tope de 40 subidas por hora y persona, y tope total de espacio (`MAX_ADJUNTOS_TOTAL_MB`, 5120 por defecto).
- El mapa de intentos de ingreso se depura solo (no crece sin límite).
- Pruebas: quien no es del proyecto no ve, agrega ni borra respaldos.

## Foto de perfil y estilo nuevo (v3.10.0)
- Barra superior clara, tarjetas más redondeadas y avatar con iniciales junto a «Mi cuenta».
- Foto de perfil en «Mi cuenta»: JPG, PNG o WebP. El navegador la recorta en cuadrado a 256 px y la envía como JPG (esto elimina datos ocultos de la imagen). El servidor solo acepta JPG válido de hasta 300 KB, máximo 10 cambios por hora, la guarda con nombre derivado del correo en `/data/avatares` y la sirve sin ejecutarse, solo a personas con sesión iniciada.
- Incluye `/data/avatares` en las copias del volumen junto con `/data/adjuntos`.

## «Mi día» y menú lateral (v3.11.0)
- Menú lateral fijo: Mi día, Scrum, Tradicional, Lecciones, Claude y Ajustes (solo administradores). Marca dónde estás; en celular pasa a una franja horizontal.
- La barra superior queda para tu nombre, foto, Excel (administradores), Mi cuenta y Salir.
- La pantalla de inicio es «Mi día»: saludo, tus pendientes primero (o «Estás al día»), luego tus proyectos y el resumen por área.

## Logo (v3.12.0)
- El logo de MyWay aparece en la barra superior, en la pantalla de ingreso, como favicon, ícono para celular (se puede «instalar» en la pantalla de inicio) y en la pantalla de carga.
- Pantalla de carga: la cinta del logo se dibuja de izquierda a derecha mientras se abre la app. Durante el uso, la barra fina de carga tiene los colores del logo.
- Imágenes en `app/img/` (logo-completo, marca, íconos de 32/180/192/512 px). Son públicas a propósito, para que se vean antes de iniciar sesión; solo se sirven las de una lista fija.

## Eliminar usuarios (v3.13.0, solo administradores)
- En Ajustes → Usuarios, el botón «Eliminar» revisa primero si la persona tiene historial (proyectos, avances, tareas, registros de auditoría).
- Sin historial: se elimina sin más, previa confirmación.
- Con historial: la app avisa dónde aparece y ofrece eliminar de todos modos. Sus registros se conservan con su correo. Se recomienda desactivar en su lugar.
- Siempre se bloquea eliminarse a uno mismo.
- Se borran sus llaves del conector (dejan de funcionar al instante) y sus preferencias de avisos. Sus credenciales de acceso quedan en la base, pero no sirven sin una cuenta activa en la app.

## Usabilidad: resumen diario, vista simple y daily rápido (v3.14.0)
- **Resumen diario por correo:** de lunes a viernes (hora en Ajustes → Parámetros → Avisos, 8:00 por defecto). Un solo correo por persona, solo si tiene pendientes: actividades vencidas, por vencer (2 días hábiles), atrasadas o sin reportar; historias vencidas; acuerdos; aprobaciones; incidencias y riesgos. Cada fila trae un botón que abre el proyecto en la sección exacta. Cada persona puede apagarlo desde el pie del correo; el administrador puede apagarlo para todos. No se envía a quien está ausente.
- **Enlaces directos:** `/?p=PRY-0001&tab=avance` abre el proyecto en esa pestaña. Si no hay sesión, después de ingresar lleva al mismo lugar. Solo se aceptan destinos internos.
- **Vista simple según el rol:** quien solo ejecuta y reporta (por ejemplo, rol Equipo o Stakeholder) ve las pestañas que usa. Lo demás está en «Más → Ver todas las secciones».
- **Daily en un paso:** desde «Mi día», con lo que la persona dijo que haría ya precargado.
- «Mi día» marca las actividades vencidas y por vencer.
- El botón «Entrar con Google» solo aparece si están configurados el ID y el secreto.

## Menos correos (v3.14.1)
- **Corrige el correo diario:** todas las personas recibían el resumen de la primera de la lista (la app no cambiaba de usuario entre un envío y otro). Ahora cada persona recibe el suyo, una sola vez: cada envío se reclama con una marca en la base, aunque haya dos procesos durante un redespliegue.
- **Un solo interruptor:** Ajustes → Parámetros → Avisos → «Enviar avisos por correo».
  - Encendido: cada persona recibe como máximo un correo al día (8:00, lunes a viernes) con sus pendientes, solo si tiene alguno.
  - Apagado: no sale ningún correo de avisos; todo se ve en la app («Mi día») y en el grupo de Telegram o Google Chat del proyecto.
- Ya no hay correos sueltos de «Daily pendiente», «Daily sin registrar» ni «Acuerdos por cumplir»: esos avisos van solo al grupo del proyecto.
- Se quitó el ajuste viejo «Enviar un solo correo resumen diario» (no hacía nada) y la hora del recordatorio de daily por correo.
- Cada persona puede apagar su correo diario desde el enlace al pie del correo.
- Los correos de cuenta (enlace de acceso, contraseña) siguen llegando siempre.

## Mejoras visuales (v3.15.0)
- El contenido usa todo el ancho junto al menú lateral (sin espacio vacío a la izquierda).
- Los nombres se encuentran aunque el correo se haya guardado con otras mayúsculas o espacios; los correos de usuarios nuevos se guardan en minúsculas.
- Fotos de perfil en el tablero y en el equipo del proyecto (iniciales si no hay foto).
- El aviso de costo va dentro del diagnóstico del dashboard, no en una franja aparte.
- Barra superior: solo la foto, con un menú (Mi cuenta y foto, Excel para administradores, Salir).
- «Mi día»: lista compacta de tus proyectos activos con semáforo y avance, en lugar de las tarjetas grandes.
- Íconos de línea en el menú lateral.

## Más fácil de usar y respaldo externo (v3.16.0)
- **Copiar la estructura de otro proyecto** al crear uno nuevo (campo «Copiar la estructura de otro proyecto»):
  - Tradicional: fases, actividades (fechas acomodadas a la nueva fecha de inicio, en días hábiles), pesos, predecesoras y pendientes sin marcar.
  - Scrum: épicas e historias aprobadas del backlog.
  - Nunca copia responsables, avances, sprints, respaldos ni historial. Solo entre proyectos del mismo tipo que la persona puede ver.
- **Actividad más simple:** solo se pide el nombre y las fechas (el fin se sugiere a 7 días). La fase es opcional: si no hay, se crea «General». Personas de apoyo, hito, peso y predecesoras están en «Más opciones».
- **Pantallas vacías con guía** y botón que lleva al lugar (Cronograma, Backlog, Sprints).
- **Errores con solución:** los errores frecuentes dicen qué hacer y, si aplica, tienen un botón que lleva a la pestaña correcta.
- **Alerta de semáforo:** un mensaje al grupo de Telegram o Google Chat cuando el proyecto cambia de color (después de la foto diaria de las 6:00), con el enlace al dashboard. Se apaga en Ajustes → Parámetros → Avisos.
- **Respaldo local completo (en el mismo servidor, siempre activo):**
  - Cada noche a las 2:00: la base (`/data/respaldos/myway-<fecha>.db`) y las fotos de perfil (`/data/respaldos/fotos-<fecha>.tar.gz`). Se conservan `BACKUP_DAYS` días (14 por defecto).
  - **Papelera de adjuntos:** un archivo de respaldo que se quita (por una persona, por la limpieza del administrador o porque se borró su proyecto) no se elimina: pasa a `/data/respaldos/papelera/<fecha>__<archivo>` y se conserva los mismos días. Los adjuntos no se copian cada día porque nunca se modifican.
  - Protege de errores humanos, no de perder el servidor: para eso está el respaldo externo.
- **Respaldo externo cifrado (opcional, para cuando haya otro servidor):** cada día, después del respaldo local de las 2:00, arma la base, `/data/adjuntos` y `/data/avatares`, los comprime, los cifra (AES-256-GCM) y los sube a un almacenamiento compatible con S3 (Cloudflare R2, Backblaze B2, Wasabi, AWS S3). Variables:
  - `RESPALDO_S3_URL` (por ejemplo `https://<cuenta>.r2.cloudflarestorage.com`), `RESPALDO_S3_BUCKET`, `RESPALDO_S3_ACCESS_KEY`, `RESPALDO_S3_SECRET_KEY`
  - `RESPALDO_CLAVE`: clave de cifrado (guárdala fuera del servidor: sin ella no se puede restaurar)
  - Opcionales: `RESPALDO_S3_REGION` (por defecto `auto`), `RESPALDO_S3_PREFIJO` (por defecto `myway/`)
  - El estado del último respaldo externo se ve en `/salud`. La retención se configura en el propio almacenamiento (regla de ciclo de vida).
  - Restaurar: `node scripts/restaurar-respaldo.js <archivo.mwbk> <carpeta>` (también sirve para `fotos-<fecha>.tar.gz`).
  - En el servidor local futuro se puede usar MinIO en el otro servidor como almacenamiento (compatible con S3): mismas variables.

## Días de atraso en Scrum (v3.16.1)
- El dashboard Scrum muestra en «Fin estimado» los días hábiles de atraso (o de adelanto) frente al fin comprometido de la línea base, igual que en Tradicional. Usa el pronóstico con 85% de probabilidad cuando hay al menos 2 sprints cerrados; si no, la proyección simple; si aún no hay datos, indica cuántos sprints faltan para estimar.

## Proyección más prudente (v3.16.2)
- Si el proyecto va atrasado frente al plan, el fin proyectado usa el ritmo más lento entre el reciente (últimos 10 días hábiles) y el de todo el proyecto. Antes se promediaban, y una carga histórica o un día fuerte podían hacer que un proyecto atrasado apareciera "terminando antes".
- Si va detrás del plan pero la proyección da a tiempo, ya no se muestra en verde: dice «llega justo al ritmo actual, pero va atrasado frente al plan».
