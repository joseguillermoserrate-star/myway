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
