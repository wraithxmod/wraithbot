# WraithBot

Bot de Discord multifunción en español, al estilo de MEE6: niveles con tarjeta de rango, moderación, AutoMod, bienvenidas con imagen, roles por reacción, comandos personalizados, alertas de Twitch y YouTube, sorteos, encuestas, mensajes temporizados y cumpleaños. El panel web está en un proyecto aparte, **wraithbot-web**, que se conecta a este bot mediante una API protegida con clave.

## 1. Crear el bot en Discord

1. Entra en https://discord.com/developers/applications → **New Application** → ponle nombre y avatar.
2. Pestaña **Bot** → **Reset Token** → copia el token (no lo compartas nunca).
3. En la misma pestaña activa los dos *Privileged Gateway Intents*:
   - **Server Members Intent**
   - **Message Content Intent**
4. Pestaña **OAuth2 → URL Generator**: marca `bot` y `applications.commands`, y en permisos marca **Administrator** (o los que quieras). Abre el enlace generado para invitar al bot a tu servidor.
5. En tu servidor, arrastra el rol del bot **por encima** de los roles que tenga que dar o sancionar.

## 2. Conectar el panel web (opcional)

El panel es otro proyecto (**wraithbot-web**). Para que pueda hablar con el bot:

1. Inventa una clave larga y aleatoria y ponla en `API_KEY` de este `.env`.
2. Pon **la misma clave** en el `.env` de wraithbot-web.
3. La API del bot escucha en el puerto `PORT` (3001 por defecto). La web la busca en `BOT_API_URL`.

Si dejas `API_KEY` vacía, el bot funciona igual pero sin panel.

## 3. Ejecutarlo en tu PC

Necesitas [Node.js 18 o superior](https://nodejs.org).

```bash
npm install
cp .env.example .env     # en Windows: copy .env.example .env
# Edita .env y pega tu DISCORD_TOKEN (y DEV_GUILD_ID para pruebas)
npm start
```

Con `DEV_GUILD_ID` los comandos aparecen al instante en ese servidor. Sin él se registran en todos los servidores y pueden tardar unos minutos la primera vez.

## 4. Alojarlo 24/7 en Render

1. Sube esta carpeta a un repositorio de GitHub (el `.gitignore` ya excluye `.env` y la base de datos).
2. En Render: **New → Blueprint** y elige el repositorio; usará `render.yaml`.
3. Rellena `DISCORD_TOKEN` y `API_KEY` (y las claves de Twitch si las usas).
4. Copia la dirección `https://….onrender.com` del bot: es la `BOT_API_URL` que necesita la web.

El `render.yaml` crea un *Web Service* (el bot más su API) con un disco persistente de 1 GB para que no se pierdan los niveles ni la configuración al redesplegar. Los discos necesitan un plan de pago (Starter); en el plan gratuito los datos se borrarían en cada despliegue.

## 5. Alertas de Twitch

Crea una aplicación en https://dev.twitch.tv/console/apps (URL de redirección: `http://localhost`), copia el *Client ID* y genera un *Client Secret*. Ponlos en `TWITCH_CLIENT_ID` y `TWITCH_CLIENT_SECRET`. YouTube no necesita claves.

## Comandos

| Categoría | Comandos |
|---|---|
| 📈 Niveles | `/rank` `/leaderboard` `/give-xp` `/remove-xp` `/reset-xp` `/levels` (activar, canal, mensaje, recompensas, acumular, sin-xp-canal, sin-xp-rol, xp) |
| 🛡️ Moderación | `/ban` (también temporal) `/unban` `/kick` `/mute` `/unmute` `/warn` `/infractions` `/clearwarns` `/clear` `/slowmode` `/lock` `/unlock` |
| 🤖 AutoMod | `/automod` (palabras prohibidas, invitaciones, enlaces, mayúsculas, spam, menciones, acción, canales/roles ignorados) |
| 👋 Bienvenidas | `/welcome` (canal, mensaje, tarjeta con imagen, MD, test) `/goodbye` `/autorole` |
| 🎫 Tickets | `/ticket-config` (tipo-crear, tipo-editar, tipo-borrar, tipos, panel, logs, max) · `/ticket` (cerrar, reclamar, agregar, quitar, renombrar) |
| 🎭 Roles | `/reactionrole add/remove/list` |
| 📣 Alertas | `/twitch add/remove/list` `/youtube add/remove/list` |
| ✨ Personalizados | `/customcommand add/remove/list` → se usan con prefijo, p. ej. `!redes` |
| ⏰ Temporizados | `/timer add/remove/list` |
| 🎉 Sorteos y encuestas | `/giveaway start/end/reroll` `/poll` |
| ✍️ Mensajes | `/embed crear` y `/embed editar` (formulario, con foto grande y miniatura subidas desde el móvil o el PC, título con enlace y hasta 2 botones con enlace) `/say` |
| 🎂 Cumpleaños | `/birthday set/remove/list/setup` |
| ⚙️ Configuración | `/config ver/prefijo/logs/color` |
| ℹ️ Información | `/help` `/ping` `/avatar` `/userinfo` `/serverinfo` |

### Variables para los mensajes

- Bienvenida / despedida / niveles / cumpleaños: `{user}` (mención), `{username}`, `{user.name}`, `{server}`, `{membercount}`, y `{level}` en niveles.
- Comandos personalizados: lo anterior más `{channel}` y `{args}`.
- Twitch: `{streamer}` `{title}` `{game}` `{link}` · YouTube: `{author}` `{title}` `{link}`.

### Tickets

1. Crea un tipo por cada clase de ticket, cada uno con su categoría y su rol de soporte:
   `/ticket-config tipo-crear nombre:Soporte rol_soporte:@Staff categoria:📩 Soporte emoji:🛠️`
   `/ticket-config tipo-crear nombre:Reportes rol_soporte:@Moderador categoria:🚨 Reportes preguntas:¿A quién reportas? | ¿Qué ha pasado?`
2. Publica el panel: `/ticket-config panel canal:#tickets imagen:(sube una foto) estilo:Botones`
3. Para cambiar dónde se crean los tickets de un tipo: `/ticket-config tipo-editar id:1 categoria:📩 Nueva categoría`
4. Al cerrar, la conversación se guarda como .txt en el canal de `/ticket-config logs` y se envía por MD a quien abrió el ticket.

### Primeros pasos recomendados

```
/config logs canal:#registros
/welcome setup canal:#bienvenida
/autorole add rol:@Miembro
/levels recompensa-add nivel:5 rol:@Activo
/twitch add usuario:wraithxwf canal:#directos mensaje:@everyone 🔴 ¡{streamer} está en directo! {link}
/youtube add canal_youtube:@Wraithxwf canal:#videos
/automod activar estado:True
```

## Estructura

```
src/
  index.js          arranque, eventos y registro de comandos
  db.js             base de datos SQLite y configuración por servidor
  defaults.js       valores por defecto
  cards.js          tarjetas de rango y bienvenida (imágenes)
  commands/         comandos slash por categoría
  modules/          niveles, automod, bienvenidas, alertas, sorteos, tareas periódicas
  api.js            API protegida con clave que usa la página web
assets/fonts/       fuente Poppins (licencia SIL Open Font License)
```
