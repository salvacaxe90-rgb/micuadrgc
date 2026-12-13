# Mi cuadrante (PWA)

App web instalable (Android/Chrome) para consultar el cuadrante mensual a partir del PDF "Calendario del efectivo".
El PDF se lee en el propio móvil; los datos se guardan solo en el navegador del dispositivo (localStorage) y nunca se envían a ningún servidor.

Ficheros: index.html, app.js (interfaz), parser.js (lector del PDF), foto.js y camara.js (lectura con la cámara), calculos.js (horas/DAS), sw.js (sin conexión y "Compartir"), manifest.webmanifest. `vendor/tesseract/` es el lector de texto (Tesseract.js, Apache 2.0), incluido para que funcione sin conexión.

## Uso
1. Abre la web en Chrome (Android) y pulsa "Añadir a pantalla de inicio" / "Instalar aplicación".
2. Pulsa **Subir PDF** (o, ya instalada, comparte el PDF con la app desde Archivos o el correo).
3. Si no tienes el PDF a mano, pulsa **📷**, apunta a la pantalla del ordenador con el cuadrante abierto y haz la foto. Ajusta las 4 esquinas a la zona de los días, pulsa **Leer cuadrante**, revisa cada día con su recorte y guarda.
4. En **Ajustes** pon tu jornada semanal y los festivos de tu comunidad y localidad.

## APK para Android
Cada cambio en `main` genera un APK en [Releases](../../releases/latest) (`micuadrante.apk`). La app va dentro del APK y funciona sin conexión.
