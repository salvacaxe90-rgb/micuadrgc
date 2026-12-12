# Mi cuadrante (PWA)

App web instalable (Android/Chrome) para consultar el cuadrante mensual a partir del PDF "Calendario del efectivo".
El PDF se lee en el propio móvil; los datos se guardan solo en el navegador del dispositivo (localStorage) y nunca se envían a ningún servidor.

Ficheros: index.html, app.js (interfaz), parser.js (lector del PDF), calculos.js (horas/DAS), sw.js (sin conexión y "Compartir"), manifest.webmanifest.

## Uso
1. Abre la web en Chrome (Android) y pulsa "Añadir a pantalla de inicio" / "Instalar aplicación".
2. Pulsa **Subir PDF** (o, ya instalada, comparte el PDF con la app desde Archivos o el correo).
3. En **Ajustes** pon tu jornada semanal y los festivos de tu comunidad y localidad.

## APK para Android
Cada cambio en `main` genera un APK en [Releases](../../releases/latest) (`micuadrante.apk`). La app va dentro del APK y funciona sin conexión.
