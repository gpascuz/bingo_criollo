# BINGO CRIOLLO — Bingo Familiar Argentino (90 Bolillas · 100% Offline)

Aplicación **100% offline en red local** (Wi-Fi o Zona Wi-Fi / Hotspot) para jugar al tradicional **Bingo familiar argentino de 90 números**.  
Un **único celular Android** instala la app y funciona como **servidor central + bolillero con voz femenina argentina**; el resto de la familia entra desde su navegador escaneando el QR, **sin descargar ni instalar nada**.

---

## Características principales

- **100% Offline**: sin internet, sin CDNs ni dependencias externas. Funciona en el Wi-Fi de casa o activando la **Zona Wi-Fi (Hotspot)** del celular servidor.
- **Sin límite de jugadores**: pueden conectarse tantos familiares y amigos como quieran; el pozo de cartones se expande automáticamente por series de 6 cartones únicos.
- **Cartones auténticos de 90 bolillas (hasta 6 por jugador)**:
  - Formato clásico 3×9 con 15 números (5 por fila, 1 a 3 por columna en sus decenas 1–9, 10–19, …, 80–90).
  - **Elección automática**: `+1`, `+2`, `+3` al azar, *Completar hasta 6*, o **Serie completa de 6 cartones** (los 90 números completos sin repetir).
  - **Búsqueda en cartones libres**: exploración paginada y buscador por número de cartón (`#042`) únicamente entre cartones aún no asignados.
  - **Filtro por números favoritos**: escribí o tocá los números que querés en tu cartón (fechas, cábalas) para filtrar los cartones libres que los contienen, o generá al instante un cartón oficial libre con esa combinación.
- **Marcado automático en tiempo real**: cada bolilla que sale se marca sola con ficha roja en los cartones de todos los jugadores, con alertas de *¡A 1 de Línea!*, *¡LÍNEA!* y *¡BINGO!*.
- **Sorteo Manual o Automático**:
  - Botón grande **Sacar Bolilla** (o barra espaciadora) para sorteo manual.
  - **Sorteo Automático** con velocidad configurable (`3s`, `4.5s`, `6s`, `8s`, `10s`) y pausa automática opcional al cantarse **Línea** o **Bingo**.
- **Voz Femenina con Acento Argentino 100% Offline**:
  - Pack completo de 185 audios embebidos en voz femenina rioplatense (`es-AR`), con dos estilos intercambiables:
    - **Criolla (con apodos tradicionales)**: ej. *"¡El veintidós! El loco"*, *"¡El quince! La niña bonita"*, *"¡El cuarenta y ocho! El muerto que habla"*.
    - **Clásica (solo número)**: ej. *"¡El veintidós!"*.
  - Botón de repetir bolilla, alertas habladas de *Línea* y *Bingo*, y respaldo nativo `TextToSpeech` `es-AR` en Android.
- **Modo Pantalla TV**: proyectá el bolillero y el tablero 1–90 en una Smart TV (`http://<IP>:3000/bolillero?tv=1` o HTTPS `https://<IP>:3443/bolillero?tv=1`).

---

## Modo Celular Servidor (APK Android vía GitHub Actions)

Solo **un celular Android** necesita instalar `BingoCriollo.apk`. Al abrir la app:
1. Muestra el splashscreen de **Bingo Criollo** e inicia el panel del servidor local.
2. Tocá **Iniciar servidor** → aparece un **código QR grande** y la dirección local.
3. Tocá **Abrir Bolillero (Sortear con voz)** en ese mismo celular (o también **Jugar acá** si el anfitrión quiere jugar con sus propios cartones).
4. Los demás familiares escanean el QR con la cámara de su celular y entran directo al navegador sin instalar nada.

### Cómo compilar y descargar `BingoCriollo.apk` desde GitHub
1. Subí este repositorio a GitHub (`git init`, `git add .`, `git commit -m "Bingo Criollo"`, `git push` a `main`).
2. Abrí la pestaña **Actions** en GitHub: el workflow **Build Android APK** ([build-apk.yml](.github/workflows/build-apk.yml)) corre los tests y genera el artifact **`BingoCriollo-APK`** (`BingoCriollo.apk`).
3. Descargá `BingoCriollo.apk` en el celular anfitrión e instalalo habilitando *"Instalar apps desconocidas"*.
4. *(Opcional)* Al crear un tag `v1.0.0`, GitHub crea automáticamente un **Release** con `BingoCriollo.apk`.

---

## Modo Servidor en PC / Notebook (Node.js)

También podés correr el mismo servidor en una PC con Node.js 18+:

```bash
npm install
npm start
```

> En Windows PowerShell, si está restringida la ejecución de scripts, usá `npm.cmd install` y `node server.js`.

- **Jugadores (celulares)**: `http://<TU_IP_LOCAL>:3000`
- **Bolillero / Anfitrión**: `http://<TU_IP_LOCAL>:3000/bolillero`
- **Smart TV (HTTPS)**: `https://<TU_IP_LOCAL>:3443/bolillero?tv=1`

---

## Tests automatizados

```bash
npm test
```

Verifica la validez matemática de los cartones y series de 90 bolillas, jugadores ilimitados y expansión automática del pozo, límite de 6 cartones por jugador, búsqueda y filtrado por números, sorteo manual/automático, detección automática de Línea y Bingo, endpoints HTTP/QR y los 185 clips de voz argentina offline.
